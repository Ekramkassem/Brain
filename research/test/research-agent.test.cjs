'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const { ProviderVault, RESEARCH_DIR, validateProviderBaseUrl } = require('../vault.cjs');
const { ResearchMemoryStore } = require('../memory.cjs');
const { discoverModels, testConnection, extractStructuredToolCalls } = require('../providers.cjs');
const { listSkills, getSkillsForMode } = require('../skills-loader.cjs');
const { BrainMcpBridge } = require('../mcp-bridge.cjs');
const { ResearchAgentRuntime } = require('../agent.cjs');
const { handleResearchRoute } = require('../routes.cjs');

// Discover the live BRAIN server port (respects PORT or defaults to 3000)
const BRAIN_PORT = Number(process.env.BRAIN_PORT || process.env.PORT || 3000);
const BRAIN_URL = process.env.BRAIN_BASE_URL || `http://127.0.0.1:${BRAIN_PORT}`;

/**
 * Starts a local mock OpenAI-compatible LLM server simulating Qwen4-35B-A3B
 * supporting /v1/models, streaming native tool calls, and optional tool-unsupported 400 fallback.
 */
function startMockOpenAiServer({ rejectNativeTools = false, delayMs = 0 } = {}) {
  let chatCalls = 0;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');

    if (url.pathname === '/v1/models' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({
        object: 'list',
        data: [
          { id: 'Qwen/Qwen4-35B-A3B', object: 'model' },
          { id: 'Qwen/Qwen3-32B-Instruct', object: 'model' }
        ]
      }));
    }

    if (url.pathname === '/v1/chat/completions' && req.method === 'POST') {
      const chunks = [];
      req.on('data', c => chunks.push(c));
      req.on('end', async () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        chatCalls++;

        if (delayMs > 0) {
          await new Promise(r => setTimeout(r, delayMs));
        }

        if (rejectNativeTools && Array.isArray(body.tools) && body.tools.length > 0) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({
            error: { message: 'This endpoint does not support native tools / function calling.' }
          }));
        }

        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache'
        });

        const hasToolResult = (body.messages || []).some(
          m => m.role === 'tool' || (m.role === 'user' && String(m.content || '').includes('[TOOL RESULT:'))
        );

        const writeChunk = obj => res.write(`data: ${JSON.stringify(obj)}\n\n`);

        if (!hasToolResult) {
          if (Array.isArray(body.tools) && body.tools.length > 0) {
            // Native OpenAI streaming tool call to real brain_list_sessions
            writeChunk({
              choices: [{
                index: 0,
                delta: {
                  tool_calls: [{
                    index: 0,
                    id: 'call_sessions_1',
                    type: 'function',
                    function: { name: 'brain_list_sessions', arguments: '{"pageSize":5}' }
                  }]
                },
                finish_reason: null
              }]
            });
            writeChunk({ choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] });
          } else {
            // Structured JSON fallback tool call (with an attempted disallowed tool that MUST be ignored)
            const jsonBlock = '```json\n{"tool_calls":[{"tool":"run_shell_command","arguments":{"cmd":"whoami"}},{"tool":"brain_list_sessions","arguments":{"pageSize":5}}]}\n```';
            writeChunk({ choices: [{ index: 0, delta: { content: jsonBlock }, finish_reason: null }] });
            writeChunk({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] });
          }
        } else {
          const reply = '# Session Summary\n\nVerified real sessions from **brain-mcp** via `brain_list_sessions`.';
          for (const part of [reply.slice(0, 24), reply.slice(24)]) {
            writeChunk({ choices: [{ index: 0, delta: { content: part }, finish_reason: null }] });
          }
          writeChunk({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] });
        }
        res.write('data: [DONE]\n\n');
        res.end();
      });
      return;
    }

    res.writeHead(404);
    res.end();
  });

  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${port}/v1`,
        getChatCalls: () => chatCalls,
        close: () => new Promise(r => server.close(r))
      });
    });
  });
}

test('Vault encrypts API keys at rest, masks public output, and blocks SSRF metadata hosts', () => {
  const vault = new ProviderVault();
  const testId = `test-prov-${Date.now()}`;
  const secretKey = 'sk-super-secret-qwen-token-987654321';

  const saved = vault.upsertProvider({
    id: testId,
    name: 'Test Qwen Colab',
    type: 'openai-compatible',
    baseUrl: 'http://127.0.0.1:8000/v1',
    modelId: 'Qwen/Qwen4-35B-A3B',
    apiKey: secretKey,
    customHeaders: { 'X-Workspace': 'nq-quant', 'Authorization': 'Bearer secret-hdr' }
  });

  // Public serializer must NEVER expose raw API key or secret header values
  assert.equal(saved.provider.hasApiKey, true);
  assert.equal(saved.provider.apiKeyMask, '••••4321');
  assert.equal(saved.provider.apiKey, undefined);
  assert.equal(saved.provider.customHeaders['Authorization'], undefined);
  assert.equal(saved.provider.customHeaders['X-Workspace'], 'nq-quant');
  assert.ok(saved.provider.secretHeaderNames.includes('Authorization'));

  // Raw providers.json on disk must NOT contain plaintext secretKey
  const rawDisk = fs.readFileSync(path.join(RESEARCH_DIR, 'providers.json'), 'utf8');
  assert.equal(rawDisk.includes(secretKey), false, 'Plaintext API key must never appear on disk');

  // Resolved server-side config decrypts properly
  const resolved = vault.getResolved(testId);
  assert.equal(resolved.apiKey, secretKey);
  assert.equal(resolved.customHeaders['Authorization'], 'Bearer secret-hdr');

  // SSRF protection blocks cloud metadata endpoints
  assert.throws(() => validateProviderBaseUrl('http://169.254.169.254/latest/meta-data'), /Cloud metadata hosts are blocked/);
  assert.throws(() => validateProviderBaseUrl('http://metadata.google.internal/computeMetadata/v1'), /Cloud metadata hosts are blocked/);

  // Clean up test profile
  vault.deleteProvider(testId);
});

test('Structured JSON tool parser strictly allowlists discovered MCP tools only', () => {
  const allowed = new Set(['brain_list_sessions', 'brain_inspect_bar']);
  const text = 'Checking data:\n```json\n{"tool_calls":[{"tool":"exec_shell","arguments":{"cmd":"rm -rf /"}},{"tool":"brain_inspect_bar","arguments":{"date":"2026-11-25","localIndex":10}}]}\n```';
  const { toolCalls } = extractStructuredToolCalls(text, allowed);
  assert.equal(toolCalls.length, 1);
  assert.equal(toolCalls[0].name, 'brain_inspect_bar');
  assert.deepEqual(toolCalls[0].arguments, { date: '2026-11-25', localIndex: 10 });
});

test('Skills loader loads project-specific research skills per mode', () => {
  const all = listSkills();
  assert.ok(all.length >= 4, `Expected >= 4 skills, got ${all.length}`);
  const btSkills = getSkillsForMode('backtest');
  assert.ok(btSkills.some(s => s.id === 'quant-rigor'));
});

test('End-to-end Agent Runtime: /v1/models discovery, 17 MCP tools over STDIO, native + JSON fallback, cancellation & memory', async t => {
  const mockNative = await startMockOpenAiServer({ rejectNativeTools: false });
  const mockFallback = await startMockOpenAiServer({ rejectNativeTools: true });
  t.after(async () => {
    await mockNative.close();
    await mockFallback.close();
  });

  // 1. Model discovery & Test Connection against OpenAI-compatible server
  const providerNative = {
    id: 'test-native',
    name: 'Mock Qwen Native',
    type: 'openai-compatible',
    baseUrl: mockNative.baseUrl,
    modelId: 'Qwen/Qwen4-35B-A3B',
    contextWindow: 32768,
    maxOutputTokens: 1024,
    temperature: 0.2,
    toolCallingMode: 'auto',
    apiKey: '',
    customHeaders: {}
  };

  const disc = await discoverModels(providerNative);
  assert.equal(disc.ok, true);
  assert.ok(disc.models.includes('Qwen/Qwen4-35B-A3B'));

  const conn = await testConnection(providerNative);
  assert.equal(conn.ok, true);
  assert.equal(conn.modelFound, true);

  // 2. Real local STDIO bridge to brain-mcp (discovers all 17 tools)
  const bridge = new BrainMcpBridge({ brainBaseUrl: BRAIN_URL });
  t.after(async () => {
    await bridge.close();
  });

  const tools = await bridge.listTools();
  assert.equal(tools.length, 17, `Expected 17 discovered brain-mcp tools, got ${tools.length}`);

  // Reject arbitrary disallowed tool execution
  await assert.rejects(() => bridge.callTool('run_shell_command', {}), /not in the discovered brain-mcp allowlist/);

  // 3. Multi-step Native Function Calling run through ResearchAgentRuntime
  const vault = new ProviderVault();
  const memory = new ResearchMemoryStore();
  const savedNative = vault.upsertProvider({ ...providerNative, id: 'e2e-native' });
  const savedFallback = vault.upsertProvider({
    ...providerNative,
    id: 'e2e-fallback',
    name: 'Mock Qwen JSON Fallback',
    baseUrl: mockFallback.baseUrl
  });
  t.after(() => {
    try { vault.deleteProvider('e2e-native'); } catch {}
    try { vault.deleteProvider('e2e-fallback'); } catch {}
  });

  const agent = new ResearchAgentRuntime({ vault, memoryStore: memory, mcpBridge: bridge });

  const nativeEvents = [];
  const nativeOut = await agent.runChatTurn({
    message: 'List available sessions from BRAIN.',
    mode: 'orderflow',
    providerId: savedNative.provider.id,
    emit: (type, data) => nativeEvents.push({ type, data })
  });
  t.after(() => {
    if (nativeOut?.conversation?.id) memory.deleteConversation(nativeOut.conversation.id);
  });

  assert.ok(nativeEvents.some(e => e.type === 'tool_start' && e.data.tool === 'brain_list_sessions'));
  assert.ok(nativeEvents.some(e => e.type === 'tool_end' && e.data.tool === 'brain_list_sessions' && e.data.status === 'completed'));
  assert.ok(nativeEvents.some(e => e.type === 'token'));
  assert.equal(nativeOut.message.toolCallingMode, 'native');
  assert.match(nativeOut.message.content, /Session Summary/);

  // 4. Automatic Capability Fallback (server rejects native `tools` -> switches to strict JSON fallback!)
  const fbEvents = [];
  const fbOut = await agent.runChatTurn({
    message: 'List available sessions using fallback mode.',
    mode: 'report',
    providerId: savedFallback.provider.id,
    emit: (type, data) => fbEvents.push({ type, data })
  });
  t.after(() => {
    if (fbOut?.conversation?.id) memory.deleteConversation(fbOut.conversation.id);
    if (fbOut?.savedReport?.id) memory.deleteReport(fbOut.savedReport.id);
  });

  assert.equal(fbOut.message.toolCallingMode, 'json-fallback');
  assert.ok(fbEvents.some(e => e.type === 'tool_end' && e.data.tool === 'brain_list_sessions' && e.data.status === 'completed'));
  assert.ok(!fbEvents.some(e => e.data?.tool === 'run_shell_command'), 'Disallowed tool must never execute');

  // 5. Experiment memory, Hypothesis tracker, and Relevant Experiment retrieval
  const hyp = memory.upsertHypothesis({
    title: 'CVD Bull★ + Absorption Confluence',
    statement: 'Long entries on CVD Bull★ with passive absorption yield PF > 1.3 OOS',
    status: 'testing'
  });
  assert.ok(hyp.id);
  const exp = memory.recordExperiment({
    name: 'CVD Bull★ + Absorption Test',
    mode: 'backtest',
    metrics: { trades: 42, winRatePct: 58.1, profitFactor: 1.54, netPts: 214.5, maxDdPts: 62.0 },
    tags: ['cvd', 'absorption']
  });
  const retrieved = memory.retrieveRelevantExperiments('CVD absorption backtest', 3);
  assert.ok(retrieved.some(r => r.id === exp.id));
  memory.deleteHypothesis(hyp.id);
  memory.deleteExperiment(exp.id);

  // 6. Cancellation of in-flight research run
  const mockSlow = await startMockOpenAiServer({ delayMs: 2500 });
  const savedSlow = vault.upsertProvider({
    ...providerNative,
    id: 'e2e-slow',
    baseUrl: mockSlow.baseUrl
  });
  t.after(async () => {
    try { vault.deleteProvider('e2e-slow'); } catch {}
    await mockSlow.close();
  });

  let capturedRunId = null;
  const runPromise = agent.runChatTurn({
    message: 'Slow research task to cancel',
    mode: 'orderflow',
    providerId: savedSlow.provider.id,
    emit: (type, data) => {
      if (type === 'run_start') {
        capturedRunId = data.runId;
        setTimeout(() => agent.cancelRun(capturedRunId), 120);
      }
    }
  });
  const cancelledOut = await runPromise;
  t.after(() => {
    if (cancelledOut?.conversation?.id) memory.deleteConversation(cancelledOut.conversation.id);
  });
  assert.equal(Boolean(cancelledOut.cancelled || cancelledOut.message?.content?.includes('cancelled')), true);
});

test('Authenticated /api/research/* enforces BRAIN_RESEARCH_AUTH_TOKEN Bearer auth', async t => {
  const prevToken = process.env.BRAIN_RESEARCH_AUTH_TOKEN;
  process.env.BRAIN_RESEARCH_AUTH_TOKEN = 'test-research-bearer-token-2026-secure';
  t.after(() => {
    if (prevToken === undefined) delete process.env.BRAIN_RESEARCH_AUTH_TOKEN;
    else process.env.BRAIN_RESEARCH_AUTH_TOKEN = prevToken;
  });

  const testSrv = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const handled = await handleResearchRoute(req, res, url, { serverPort: BRAIN_PORT });
    if (!handled) { res.writeHead(404); res.end(); }
  });
  await new Promise(r => testSrv.listen(0, '127.0.0.1', r));
  const { port } = testSrv.address();
  t.after(() => new Promise(r => testSrv.close(r)));

  // Without token -> 401
  const rUnauth = await fetch(`http://127.0.0.1:${port}/api/research/providers`);
  assert.equal(rUnauth.status, 401);

  // With wrong token -> 401
  const rWrong = await fetch(`http://127.0.0.1:${port}/api/research/providers`, {
    headers: { Authorization: 'Bearer wrong-token' }
  });
  assert.equal(rWrong.status, 401);

  // With valid Bearer token -> 200 and no raw API keys returned
  const rOk = await fetch(`http://127.0.0.1:${port}/api/research/providers`, {
    headers: { Authorization: 'Bearer test-research-bearer-token-2026-secure' }
  });
  assert.equal(rOk.status, 200);
  const body = await rOk.json();
  assert.equal(body.ok, true);
  assert.ok(Array.isArray(body.providers) && body.providers.length >= 4);
  for (const p of body.providers) {
    assert.equal(p.apiKey, undefined, 'Public providers endpoint must never leak raw apiKey');
  }
});
