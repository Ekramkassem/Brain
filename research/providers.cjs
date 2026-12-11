'use strict';

const { validateProviderBaseUrl, RUNTIME_PROVIDER_TYPES } = require('./vault.cjs');
const { probeRuntime, RUNTIME_CATALOG, runNativeRuntimeTurn } = require('./runtimes.cjs');

const DEFAULT_TIMEOUT_MS = 120_000;

function classifyProviderError(err) {
  const status = Number(err?.status || 0);
  const msg = String(err?.message || '').toLowerCase();
  const isRateLimit = status === 429 || /rate limit|too many requests|quota exceeded|resource_exhausted|tokens per min|requests per min/.test(msg);
  const isAuthError = status === 401 || status === 403 || /invalid api key|unauthorized|forbidden|authentication/.test(msg);
  const isNetworkError = /fetch failed|econnrefused|enotfound|etimedout|econnreset|socket hang up|timed out/.test(msg);
  const isServerError = status >= 500 && status <= 599;
  const retryableFallback = isRateLimit || isNetworkError || isServerError || (status === 404 && !/model/.test(msg));
  return {
    status,
    isRateLimit,
    isAuthError,
    isNetworkError,
    isServerError,
    retryableFallback
  };
}

/**
 * Normalizes OpenAI-compatible base URL so endpoints resolve reliably whether user
 * entered `https://host/v1` or `https://host`.
 */
function buildOpenAiUrl(baseUrl, suffix) {
  const clean = validateProviderBaseUrl(baseUrl).replace(/\/+$/, '');
  if (clean.endsWith('/v1') && suffix.startsWith('/v1/')) {
    return clean + suffix.slice(3);
  }
  return clean + suffix;
}

function buildAuthHeaders(provider) {
  const headers = { ...(provider.customHeaders || {}) };
  if (provider.type === 'anthropic') {
    if (provider.apiKey) headers['x-api-key'] = provider.apiKey;
    if (!headers['anthropic-version']) headers['anthropic-version'] = '2023-06-01';
  } else if (provider.type === 'openai' || provider.type === 'openai-compatible') {
    if (provider.apiKey && !headers['Authorization'] && !headers['authorization']) {
      headers['Authorization'] = `Bearer ${provider.apiKey}`;
    }
  }
  return headers;
}

function safeJsonParse(str, fallback = {}) {
  if (typeof str !== 'string') return str && typeof str === 'object' ? str : fallback;
  const trimmed = str.trim();
  if (!trimmed) return fallback;
  try {
    return JSON.parse(trimmed);
  } catch {
    return fallback;
  }
}

/**
 * Strictly validates structured JSON tool calls emitted by models that do not
 * support native OpenAI/Gemini/Anthropic function calling.
 * ONLY tool names present in `allowedToolNames` are permitted.
 */
function extractStructuredToolCalls(text, allowedToolNames) {
  if (!text || typeof text !== 'string') return { toolCalls: [], cleanedText: '' };
  const allowed = allowedToolNames instanceof Set ? allowedToolNames : new Set(allowedToolNames || []);
  const calls = [];
  const consumedRanges = [];

  // Match fenced json / tool_call blocks first
  const fenceRe = /```(?:json|tool_call|tool)?\s*([\s\S]*?)```/gi;
  let m;
  while ((m = fenceRe.exec(text)) !== null) {
    const parsed = tryParseToolEnvelope(m[1], allowed);
    if (parsed.length) {
      calls.push(...parsed);
      consumedRanges.push([m.index, m.index + m[0].length]);
    }
  }

  // Fallback: check if the entire response (trimmed) is a single JSON tool call envelope
  if (!calls.length) {
    const trimmed = text.trim();
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      const parsed = tryParseToolEnvelope(trimmed, allowed);
      if (parsed.length) {
        calls.push(...parsed);
        consumedRanges.push([0, text.length]);
      }
    }
  }

  // Remove consumed JSON blocks from display text
  let cleanedText = text;
  if (consumedRanges.length) {
    let out = '';
    let cursor = 0;
    for (const [start, end] of consumedRanges) {
      out += text.slice(cursor, start);
      cursor = end;
    }
    out += text.slice(cursor);
    cleanedText = out.trim();
  }

  return { toolCalls: calls, cleanedText };
}

function tryParseToolEnvelope(rawJson, allowed) {
  let obj;
  try {
    obj = JSON.parse(rawJson.trim());
  } catch {
    return [];
  }
  if (!obj || typeof obj !== 'object') return [];

  const rawList = Array.isArray(obj.tool_calls)
    ? obj.tool_calls
    : (obj.tool || obj.name)
      ? [obj]
      : [];

  const valid = [];
  for (let i = 0; i < rawList.length && valid.length < 6; i++) {
    const item = rawList[i];
    if (!item || typeof item !== 'object') continue;
    const name = String(item.tool || item.name || item.function?.name || '').trim();
    if (!name || !allowed.has(name)) continue;
    let args = item.arguments ?? item.args ?? item.input ?? item.function?.arguments ?? {};
    if (typeof args === 'string') args = safeJsonParse(args, {});
    if (!args || typeof args !== 'object' || Array.isArray(args)) args = {};
    valid.push({
      id: `json_call_${Date.now().toString(36)}_${i}`,
      name,
      arguments: args
    });
  }
  return valid;
}

/**
 * Formats MCP tools into OpenAI tool definitions (compact for 32K models).
 */
function toOpenAiTools(mcpTools) {
  return (mcpTools || []).map(t => ({
    type: 'function',
    function: {
      name: t.name,
      description: String(t.description || '').slice(0, 220),
      parameters: t.inputSchema || { type: 'object', properties: {} }
    }
  }));
}

/**
 * Formats MCP tools into Anthropic tool definitions.
 */
function toAnthropicTools(mcpTools) {
  return (mcpTools || []).map(t => ({
    name: t.name,
    description: String(t.description || '').slice(0, 220),
    input_schema: t.inputSchema || { type: 'object', properties: {} }
  }));
}

/**
 * Cleans JSON schema for Gemini functionDeclarations (removes unsupported top-level keys).
 */
function sanitizeSchemaForGemini(schema) {
  if (!schema || typeof schema !== 'object') return { type: 'object', properties: {} };
  const out = {};
  if (schema.type) out.type = Array.isArray(schema.type) ? schema.type.find(x => x !== 'null') || 'string' : schema.type;
  if (schema.description) out.description = String(schema.description).slice(0, 200);
  if (Array.isArray(schema.enum)) out.enum = schema.enum;
  if (schema.properties && typeof schema.properties === 'object') {
    out.properties = {};
    for (const [k, v] of Object.entries(schema.properties)) {
      out.properties[k] = sanitizeSchemaForGemini(v);
    }
  }
  if (Array.isArray(schema.required) && schema.required.length) out.required = schema.required;
  if (schema.items) out.items = sanitizeSchemaForGemini(schema.items);
  return out;
}

function toGeminiTools(mcpTools) {
  return [{
    functionDeclarations: (mcpTools || []).map(t => ({
      name: t.name,
      description: String(t.description || '').slice(0, 220),
      parameters: sanitizeSchemaForGemini(t.inputSchema)
    }))
  }];
}

/**
 * Discovers models using `/v1/models` (OpenAI-compatible / OpenAI / Anthropic) or Gemini SDK.
 */
async function discoverModels(provider, { signal } = {}) {
  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('Model discovery timed out')), 15_000);
  const onAbort = () => controller.abort(signal.reason);
  if (signal) signal.addEventListener('abort', onAbort, { once: true });

  try {
    if (RUNTIME_PROVIDER_TYPES.has(provider.type)) {
      const probe = await probeRuntime(provider.type, { customCommand: provider.runtimeCommand || '' });
      const models = Array.isArray(probe.defaultModels) ? probe.defaultModels : [];
      return {
        ok: probe.installed,
        latencyMs: Date.now() - start,
        models,
        note: probe.statusDetail
      };
    }

    if (provider.type === 'gemini') {
      if (!provider.apiKey) {
        return {
          ok: false,
          latencyMs: Date.now() - start,
          models: ['gemini-4-hydrogen', 'gemini-4-neon', 'gemini-3-flash-preview', 'gemini-3.1-pro-preview'],
          note: 'GEMINI_API_KEY not configured; showing current Gemini models.'
        };
      }
      const url = `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(provider.apiKey)}`;
      const res = await fetch(url, {
        headers: { 'User-Agent': 'aistudio-build', ...(provider.customHeaders || {}) },
        signal: controller.signal
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new Error(`Gemini models API returned HTTP ${res.status}: ${body.slice(0, 180)}`);
      }
      const data = await res.json();
      const models = (data.models || [])
        .filter(m => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
        .map(m => String(m.name || '').replace(/^models\//, ''))
        .filter(m => m && !/^gemini-(1\.0|1\.5|2\.0)/i.test(m));
      const unique = Array.from(new Set(['gemini-4-hydrogen', ...models])).slice(0, 60);
      return { ok: true, latencyMs: Date.now() - start, models: unique };
    }

    if (provider.type === 'anthropic') {
      const url = buildOpenAiUrl(provider.baseUrl || 'https://api.anthropic.com/v1', '/v1/models');
      const res = await fetch(url, {
        headers: buildAuthHeaders(provider),
        signal: controller.signal
      });
      if (!res.ok) {
        return {
          ok: false,
          latencyMs: Date.now() - start,
          models: ['claude-3-7-sonnet-latest', 'claude-3-5-sonnet-latest', 'claude-3-5-haiku-latest'],
          note: `Anthropic /models returned HTTP ${res.status}; showing standard Claude models.`
        };
      }
      const data = await res.json();
      const models = (data.data || []).map(m => m.id).filter(Boolean);
      return { ok: true, latencyMs: Date.now() - start, models };
    }

    // OpenAI / OpenAI-compatible (Ollama, LM Studio, llama.cpp, vLLM, Groq, Cerebras, OpenRouter, etc.)
    const url = buildOpenAiUrl(provider.baseUrl, '/v1/models');
    const res = await fetch(url, {
      headers: { Accept: 'application/json', ...buildAuthHeaders(provider) },
      signal: controller.signal
    });
    if (!res.ok) {
      // Ollama fallback `/api/tags`
      if (String(provider.baseUrl || '').includes('11434')) {
        const rootUrl = String(provider.baseUrl).replace(/\/v1\/?$/, '');
        const tagRes = await fetch(`${rootUrl}/api/tags`, { signal: controller.signal }).catch(() => null);
        if (tagRes && tagRes.ok) {
          const tData = await tagRes.json();
          const models = (tData.models || []).map(m => m.name || m.model).filter(Boolean);
          return { ok: true, latencyMs: Date.now() - start, endpoint: `${rootUrl}/api/tags`, models };
        }
      }
      const body = await res.text().catch(() => '');
      throw new Error(`GET ${url} returned HTTP ${res.status}: ${body.slice(0, 180)}`);
    }
    const data = await res.json();
    const list = Array.isArray(data.data) ? data.data : Array.isArray(data.models) ? data.models : [];
    const models = list
      .map(m => (typeof m === 'string' ? m : (m.id || m.name || '')))
      .filter(Boolean)
      .slice(0, 150);
    return {
      ok: true,
      latencyMs: Date.now() - start,
      endpoint: url,
      models
    };
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

/**
 * Tests provider reachability, authentication, and model availability.
 */
async function testConnection(provider, { signal } = {}) {
  const start = Date.now();

  if (RUNTIME_PROVIDER_TYPES.has(provider.type)) {
    const probe = await probeRuntime(provider.type, { customCommand: provider.runtimeCommand || '' });
    return {
      ok: Boolean(probe.installed && (probe.authenticated || provider.type === 'custom_acp' || provider.type === 'opencode')),
      installed: probe.installed,
      authenticated: probe.authenticated,
      latencyMs: Date.now() - start,
      providerType: provider.type,
      binaryPath: probe.binaryPath,
      version: probe.version,
      modelId: provider.modelId || probe.defaultModels?.[0] || '',
      models: probe.defaultModels || [],
      allowedWorkloads: probe.allowedWorkloads,
      note: probe.statusDetail
    };
  }

  const discovery = await discoverModels(provider, { signal }).catch(err => ({
    ok: false,
    error: err.message,
    models: []
  }));

  // If /v1/models succeeded and the model exists or provider is OpenAI-compatible, optionally do a tiny chat probe
  if (provider.type === 'gemini') {
    if (!provider.apiKey) {
      return {
        ok: false,
        latencyMs: Date.now() - start,
        error: 'Gemini API key is not configured (set GEMINI_API_KEY on server or save in vault).',
        models: discovery.models || []
      };
    }
    if (discovery.ok) {
      return {
        ok: true,
        latencyMs: Date.now() - start,
        providerType: provider.type,
        modelId: provider.modelId,
        modelFound: !provider.modelId || discovery.models.includes(provider.modelId),
        nativeToolsSupported: true,
        models: discovery.models
      };
    }
    return {
      ok: false,
      latencyMs: Date.now() - start,
      error: discovery.error || discovery.note || 'Failed to connect to Gemini API.',
      models: discovery.models || []
    };
  }

  if (discovery.ok) {
    const modelFound = !provider.modelId || discovery.models.includes(provider.modelId);
    return {
      ok: true,
      latencyMs: Date.now() - start,
      providerType: provider.type,
      endpoint: discovery.endpoint || provider.baseUrl,
      modelId: provider.modelId || discovery.models[0] || '',
      modelFound,
      discoveredCount: discovery.models.length,
      models: discovery.models,
      toolCallingMode: provider.toolCallingMode || 'auto',
      note: modelFound
        ? `Connected (${discovery.models.length} model${discovery.models.length === 1 ? '' : 's'} discovered).`
        : `Connected, but configured model "${provider.modelId}" was not in /v1/models list.`
    };
  }

  // Some custom OpenAI-compatible endpoints disable /v1/models; fall back to minimal chat ping
  if (provider.type === 'openai-compatible' || provider.type === 'openai') {
    try {
      const url = buildOpenAiUrl(provider.baseUrl, '/v1/chat/completions');
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...buildAuthHeaders(provider)
        },
        body: JSON.stringify({
          model: provider.modelId || 'default',
          messages: [{ role: 'user', content: 'Respond with OK.' }],
          max_tokens: 8,
          temperature: 0
        }),
        signal
      });
      if (res.ok) {
        return {
          ok: true,
          latencyMs: Date.now() - start,
          providerType: provider.type,
          endpoint: url,
          modelId: provider.modelId,
          modelFound: true,
          models: provider.modelId ? [provider.modelId] : [],
          note: 'Chat completions endpoint responded cleanly (/v1/models unavailable).'
        };
      }
      const errTxt = await res.text().catch(() => '');
      return {
        ok: false,
        latencyMs: Date.now() - start,
        error: `Endpoint check failed (HTTP ${res.status}): ${errTxt.slice(0, 220)}`,
        models: []
      };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - start,
        error: err.message || 'Connection failed',
        models: []
      };
    }
  }

  return {
    ok: false,
    latencyMs: Date.now() - start,
    error: discovery.error || discovery.note || 'Connection test failed',
    models: discovery.models || []
  };
}

/**
 * Streams a single LLM turn across OpenAI-compatible, OpenAI, Gemini, Anthropic, or native CLI/ACP runtime.
 * Returns { content, toolCalls, usage, usedMode, finishReason }.
 */
async function streamModelTurn({
  provider,
  systemPrompt,
  messages,
  mcpTools,
  allowedToolNames,
  useNativeTools,
  workload = 'quant_research',
  allowRestrictedOverride = false,
  brainBaseUrl = 'http://127.0.0.1:3000',
  onToken,
  signal
}) {
  if (RUNTIME_PROVIDER_TYPES.has(provider.type)) {
    const lastUser = [...(messages || [])].reverse().find(m => m.role === 'user');
    const runtimeRes = await runNativeRuntimeTurn({
      runtimeId: provider.type,
      command: provider.runtimeCommand || '',
      args: provider.runtimeArgs || [],
      modelId: provider.modelId,
      reasoningEffort: provider.reasoningEffort || 'medium',
      thinkingLevel: provider.thinkingLevel || 'medium',
      workload,
      allowedWorkloads: provider.allowedWorkloads,
      allowRestrictedOverride,
      systemPrompt,
      prompt: lastUser?.content || '',
      brainBaseUrl,
      onToken,
      signal
    });
    const text = runtimeRes.content || '';
    const extracted = extractStructuredToolCalls(text, allowedToolNames);
    return {
      content: extracted.toolCalls.length ? extracted.cleanedText : text,
      toolCalls: extracted.toolCalls,
      usage: runtimeRes.usage || null,
      usedMode: runtimeRes.usedMode || 'native-runtime',
      finishReason: 'stop'
    };
  }
  if (provider.type === 'gemini') {
    return streamGeminiTurn({ provider, systemPrompt, messages, mcpTools, allowedToolNames, useNativeTools, onToken, signal });
  }
  if (provider.type === 'anthropic') {
    return streamAnthropicTurn({ provider, systemPrompt, messages, mcpTools, allowedToolNames, useNativeTools, onToken, signal });
  }
  return streamOpenAiTurn({ provider, systemPrompt, messages, mcpTools, allowedToolNames, useNativeTools, onToken, signal });
}

/**
 * OpenAI & OpenAI-compatible streaming turn (Qwen4-35B-A3B Colab, vLLM, Ollama, OpenAI).
 */
async function streamOpenAiTurn({
  provider,
  systemPrompt,
  messages,
  mcpTools,
  allowedToolNames,
  useNativeTools,
  onToken,
  signal
}) {
  const url = buildOpenAiUrl(provider.baseUrl, '/v1/chat/completions');
  const openAiMsgs = [{ role: 'system', content: systemPrompt }];

  for (const m of messages) {
    if (m.role === 'assistant') {
      const msg = { role: 'assistant', content: m.content || '' };
      if (useNativeTools && Array.isArray(m.toolCalls) && m.toolCalls.length) {
        msg.tool_calls = m.toolCalls.map(tc => ({
          id: tc.id,
          type: 'function',
          function: {
            name: tc.name,
            arguments: typeof tc.arguments === 'string' ? tc.arguments : JSON.stringify(tc.arguments || {})
          }
        }));
      }
      openAiMsgs.push(msg);
    } else if (m.role === 'tool') {
      if (useNativeTools) {
        openAiMsgs.push({
          role: 'tool',
          tool_call_id: m.toolCallId || 'call_0',
          name: m.toolName || 'tool',
          content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content)
        });
      } else {
        openAiMsgs.push({
          role: 'user',
          content: `[TOOL RESULT: ${m.toolName}]\n${typeof m.content === 'string' ? m.content : JSON.stringify(m.content)}`
        });
      }
    } else {
      openAiMsgs.push({ role: 'user', content: String(m.content || '') });
    }
  }

  const payload = {
    model: provider.modelId,
    messages: openAiMsgs,
    temperature: Number(provider.temperature ?? 0.2),
    max_tokens: Number(provider.maxOutputTokens || 2048),
    stream: true
  };
  if (useNativeTools && mcpTools && mcpTools.length) {
    payload.tools = toOpenAiTools(mcpTools);
    payload.tool_choice = 'auto';
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('LLM request timed out')), DEFAULT_TIMEOUT_MS);
  const onAbort = () => controller.abort(signal.reason);
  if (signal) signal.addEventListener('abort', onAbort, { once: true });

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream, application/json',
        ...buildAuthHeaders(provider)
      },
      body: JSON.stringify(payload),
      signal: controller.signal
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      const err = new Error(`Provider returned HTTP ${res.status}: ${errText.slice(0, 320)}`);
      err.status = res.status;
      err.rawBody = errText;
      err.toolUnsupported = useNativeTools && (res.status === 400 || res.status === 422 || res.status === 501) &&
        /(tool|function|tool_choice|unsupported|not implemented)/i.test(errText);
      throw err;
    }

    const contentType = String(res.headers.get('content-type') || '').toLowerCase();

    // Handle non-streaming JSON response gracefully if a proxy/server ignores stream:true
    if (contentType.includes('application/json') && !contentType.includes('text/event-stream')) {
      const data = await res.json();
      const choice = data.choices?.[0];
      const msg = choice?.message || {};
      const text = msg.content || '';
      if (text && onToken) onToken(text);
      const nativeCalls = (msg.tool_calls || [])
        .filter(tc => tc?.function?.name && allowedToolNames.has(tc.function.name))
        .map((tc, i) => ({
          id: tc.id || `call_${Date.now().toString(36)}_${i}`,
          name: tc.function.name,
          arguments: safeJsonParse(tc.function.arguments, {})
        }));
      if (nativeCalls.length) {
        return { content: text, toolCalls: nativeCalls, usage: data.usage || null, usedMode: 'native', finishReason: choice?.finish_reason || 'tool_calls' };
      }
      const extracted = extractStructuredToolCalls(text, allowedToolNames);
      return {
        content: extracted.toolCalls.length ? extracted.cleanedText : text,
        toolCalls: extracted.toolCalls,
        usage: data.usage || null,
        usedMode: extracted.toolCalls.length ? 'json-fallback' : (useNativeTools ? 'native' : 'json-fallback'),
        finishReason: choice?.finish_reason || 'stop'
      };
    }

    // Stream SSE chunks
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let content = '';
    let finishReason = 'stop';
    let usage = null;
    const toolCallMap = new Map();

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || line.startsWith(':')) continue;
        if (!line.startsWith('data:')) continue;
        const dataStr = line.slice(5).trim();
        if (dataStr === '[DONE]') continue;

        let chunk;
        try {
          chunk = JSON.parse(dataStr);
        } catch {
          continue;
        }
        if (chunk.usage) usage = chunk.usage;
        const choice = chunk.choices?.[0];
        if (!choice) continue;
        if (choice.finish_reason) finishReason = choice.finish_reason;
        const delta = choice.delta || {};

        if (typeof delta.content === 'string' && delta.content.length > 0) {
          content += delta.content;
          if (onToken) onToken(delta.content);
        }

        if (Array.isArray(delta.tool_calls)) {
          for (const tc of delta.tool_calls) {
            const idx = tc.index ?? 0;
            if (!toolCallMap.has(idx)) {
              toolCallMap.set(idx, {
                id: tc.id || `call_${Date.now().toString(36)}_${idx}`,
                name: '',
                argumentsStr: ''
              });
            }
            const acc = toolCallMap.get(idx);
            if (tc.id) acc.id = tc.id;
            if (tc.function?.name) acc.name += tc.function.name;
            if (tc.function?.arguments) acc.argumentsStr += tc.function.arguments;
          }
        }
      }
    }

    const nativeCalls = [];
    for (const acc of toolCallMap.values()) {
      const cleanName = acc.name.trim();
      if (cleanName && allowedToolNames.has(cleanName)) {
        nativeCalls.push({
          id: acc.id,
          name: cleanName,
          arguments: safeJsonParse(acc.argumentsStr, {})
        });
      }
    }

    if (nativeCalls.length) {
      return { content, toolCalls: nativeCalls, usage, usedMode: 'native', finishReason };
    }

    // If model emitted structured JSON tool calls (either json-fallback mode or auto mode)
    const extracted = extractStructuredToolCalls(content, allowedToolNames);
    if (extracted.toolCalls.length) {
      return {
        content: extracted.cleanedText,
        toolCalls: extracted.toolCalls,
        usage,
        usedMode: 'json-fallback',
        finishReason: 'tool_calls'
      };
    }

    return { content, toolCalls: [], usage, usedMode: useNativeTools ? 'native' : 'json-fallback', finishReason };
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

/**
 * Google Gemini streaming turn via official @google/genai SDK (server-side only).
 */
async function streamGeminiTurn({
  provider,
  systemPrompt,
  messages,
  mcpTools,
  allowedToolNames,
  useNativeTools,
  onToken,
  signal
}) {
  if (!provider.apiKey) {
    throw Object.assign(new Error('Gemini API key is missing. Set GEMINI_API_KEY on server or save it in Provider Settings.'), { status: 400 });
  }
  const { GoogleGenAI } = await import('@google/genai');
  const ai = new GoogleGenAI({
    apiKey: provider.apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
        ...(provider.customHeaders || {})
      }
    }
  });

  const contents = [];
  for (const m of messages) {
    if (m.role === 'assistant') {
      const parts = [];
      if (m.content) parts.push({ text: m.content });
      if (useNativeTools && Array.isArray(m.toolCalls)) {
        for (const tc of m.toolCalls) {
          parts.push({ functionCall: { name: tc.name, args: tc.arguments || {} } });
        }
      }
      if (parts.length) contents.push({ role: 'model', parts });
    } else if (m.role === 'tool') {
      if (useNativeTools) {
        const parsed = typeof m.content === 'string' ? safeJsonParse(m.content, { result: m.content }) : m.content;
        contents.push({
          role: 'user',
          parts: [{ functionResponse: { name: m.toolName || 'tool', response: parsed } }]
        });
      } else {
        contents.push({
          role: 'user',
          parts: [{ text: `[TOOL RESULT: ${m.toolName}]\n${typeof m.content === 'string' ? m.content : JSON.stringify(m.content)}` }]
        });
      }
    } else {
      contents.push({ role: 'user', parts: [{ text: String(m.content || '') }] });
    }
  }

  const config = {
    systemInstruction: systemPrompt,
    temperature: Number(provider.temperature ?? 0.2),
    maxOutputTokens: Number(provider.maxOutputTokens || 2048)
  };
  if (useNativeTools && mcpTools && mcpTools.length) {
    config.tools = toGeminiTools(mcpTools);
  }

  const stream = await ai.models.generateContentStream({
    model: provider.modelId || 'gemini-4-hydrogen',
    contents,
    config
  });

  let content = '';
  const nativeCalls = [];
  let callCounter = 0;

  for await (const chunk of stream) {
    if (signal?.aborted) {
      throw new Error('Request cancelled by user');
    }
    const textPart = typeof chunk.text === 'string' ? chunk.text : '';
    if (textPart) {
      content += textPart;
      if (onToken) onToken(textPart);
    }
    const fcs = chunk.functionCalls || [];
    for (const fc of fcs) {
      if (fc?.name && allowedToolNames.has(fc.name)) {
        nativeCalls.push({
          id: `gem_call_${Date.now().toString(36)}_${callCounter++}`,
          name: fc.name,
          arguments: fc.args && typeof fc.args === 'object' ? fc.args : {}
        });
      }
    }
  }

  if (nativeCalls.length) {
    return { content, toolCalls: nativeCalls, usage: null, usedMode: 'native', finishReason: 'tool_calls' };
  }
  const extracted = extractStructuredToolCalls(content, allowedToolNames);
  if (extracted.toolCalls.length) {
    return {
      content: extracted.cleanedText,
      toolCalls: extracted.toolCalls,
      usage: null,
      usedMode: 'json-fallback',
      finishReason: 'tool_calls'
    };
  }
  return { content, toolCalls: [], usage: null, usedMode: useNativeTools ? 'native' : 'json-fallback', finishReason: 'stop' };
}

/**
 * Anthropic Claude streaming turn (/v1/messages).
 */
async function streamAnthropicTurn({
  provider,
  systemPrompt,
  messages,
  mcpTools,
  allowedToolNames,
  useNativeTools,
  onToken,
  signal
}) {
  if (!provider.apiKey) {
    throw Object.assign(new Error('Anthropic API key is missing. Set ANTHROPIC_API_KEY on server or save it in Provider Settings.'), { status: 400 });
  }
  const url = buildOpenAiUrl(provider.baseUrl || 'https://api.anthropic.com/v1', '/v1/messages');
  const anthMsgs = [];

  for (const m of messages) {
    if (m.role === 'assistant') {
      const blocks = [];
      if (m.content) blocks.push({ type: 'text', text: m.content });
      if (useNativeTools && Array.isArray(m.toolCalls)) {
        for (const tc of m.toolCalls) {
          blocks.push({ type: 'tool_use', id: tc.id, name: tc.name, input: tc.arguments || {} });
        }
      }
      if (blocks.length) anthMsgs.push({ role: 'assistant', content: blocks });
    } else if (m.role === 'tool') {
      if (useNativeTools) {
        anthMsgs.push({
          role: 'user',
          content: [{
            type: 'tool_result',
            tool_use_id: m.toolCallId || 'tool_0',
            content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content)
          }]
        });
      } else {
        anthMsgs.push({
          role: 'user',
          content: `[TOOL RESULT: ${m.toolName}]\n${typeof m.content === 'string' ? m.content : JSON.stringify(m.content)}`
        });
      }
    } else {
      anthMsgs.push({ role: 'user', content: String(m.content || '') });
    }
  }

  const payload = {
    model: provider.modelId || 'claude-3-7-sonnet-latest',
    system: systemPrompt,
    messages: anthMsgs,
    max_tokens: Number(provider.maxOutputTokens || 2048),
    temperature: Number(provider.temperature ?? 0.2),
    stream: true
  };
  if (useNativeTools && mcpTools && mcpTools.length) {
    payload.tools = toAnthropicTools(mcpTools);
  }

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...buildAuthHeaders(provider)
    },
    body: JSON.stringify(payload),
    signal
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw Object.assign(new Error(`Anthropic API returned HTTP ${res.status}: ${errText.slice(0, 300)}`), { status: res.status });
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let content = '';
  const blocks = new Map();

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || '';
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith('data:')) continue;
      const dataStr = line.slice(5).trim();
      let ev;
      try { ev = JSON.parse(dataStr); } catch { continue; }
      if (ev.type === 'content_block_start' && ev.content_block?.type === 'tool_use') {
        blocks.set(ev.index, {
          id: ev.content_block.id,
          name: ev.content_block.name,
          inputJson: ''
        });
      } else if (ev.type === 'content_block_delta') {
        if (ev.delta?.type === 'text_delta' && ev.delta.text) {
          content += ev.delta.text;
          if (onToken) onToken(ev.delta.text);
        } else if (ev.delta?.type === 'input_json_delta' && blocks.has(ev.index)) {
          blocks.get(ev.index).inputJson += ev.delta.partial_json || '';
        }
      }
    }
  }

  const nativeCalls = [];
  for (const b of blocks.values()) {
    if (b.name && allowedToolNames.has(b.name)) {
      nativeCalls.push({
        id: b.id,
        name: b.name,
        arguments: safeJsonParse(b.inputJson, {})
      });
    }
  }
  if (nativeCalls.length) {
    return { content, toolCalls: nativeCalls, usage: null, usedMode: 'native', finishReason: 'tool_calls' };
  }
  const extracted = extractStructuredToolCalls(content, allowedToolNames);
  return {
    content: extracted.toolCalls.length ? extracted.cleanedText : content,
    toolCalls: extracted.toolCalls,
    usage: null,
    usedMode: extracted.toolCalls.length ? 'json-fallback' : (useNativeTools ? 'native' : 'json-fallback'),
    finishReason: 'stop'
  };
}

module.exports = {
  discoverModels,
  testConnection,
  streamModelTurn,
  extractStructuredToolCalls,
  classifyProviderError,
  buildOpenAiUrl
};
