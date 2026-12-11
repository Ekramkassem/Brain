'use strict';

const { spawn } = require('node:child_process');
const { EventEmitter } = require('node:events');
const path = require('node:path');

const SENSITIVE_ENV_KEYS = new Set([
  'BRAIN_RESEARCH_VAULT_KEY',
  'BRAIN_RESEARCH_AUTH_TOKEN',
  'GEMINI_API_KEY',
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'BRAIN_AI_API_KEY',
  'DATABENTO_API_KEY',
  'OPENROUTER_API_KEY',
  'GROQ_API_KEY',
  'CEREBRAS_API_KEY'
]);

const SENSITIVE_PATH_RE = /(\.brain-research|\.vault\.key|providers\.json|\.env($|\.)|id_rsa|id_ed25519|\.codex\/auth\.json)/i;

function validateExecutable(command) {
  const cmd = String(command || '').trim();
  if (!cmd || cmd.length > 512) {
    throw Object.assign(new Error('Agent runtime executable path is required.'), { status: 400 });
  }
  if (/[\0\r\n;|&$`<>]/.test(cmd)) {
    throw Object.assign(new Error('Invalid characters in agent runtime executable path.'), { status: 400 });
  }
  return cmd;
}

function validateArgs(args) {
  if (args == null) return [];
  if (!Array.isArray(args)) {
    throw Object.assign(new Error('Agent runtime args must be an array.'), { status: 400 });
  }
  return args.map(a => {
    const s = String(a ?? '');
    if (/[\0\r\n]/.test(s) || s.length > 512) {
      throw Object.assign(new Error('Invalid control characters in runtime arguments.'), { status: 400 });
    }
    return s;
  });
}

function buildSanitizedChildEnv(extraEnv = {}, { stripProviderSecrets = true, inheritKeys = [] } = {}) {
  const env = { ...process.env };
  if (stripProviderSecrets) {
    const keep = new Set(inheritKeys || []);
    for (const k of SENSITIVE_ENV_KEYS) {
      if (!keep.has(k)) delete env[k];
    }
  }
  if (extraEnv && typeof extraEnv === 'object') {
    for (const [k, v] of Object.entries(extraEnv)) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) continue;
      if (v == null) continue;
      env[k] = String(v);
    }
  }
  return env;
}

function resolveScopedPath(cwd, targetPath) {
  const root = path.resolve(cwd || process.cwd());
  const resolved = path.isAbsolute(targetPath)
    ? path.resolve(targetPath)
    : path.resolve(root, String(targetPath || ''));
  const rel = path.relative(root, resolved);
  const inside = rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  return { root, resolved, inside };
}

function extractTextFromContent(content) {
  if (!content) return '';
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map(extractTextFromContent).filter(Boolean).join('');
  }
  if (typeof content === 'object') {
    if (content.type === 'text' && typeof content.text === 'string') return content.text;
    if (typeof content.text === 'string') return content.text;
    if (content.content) return extractTextFromContent(content.content);
  }
  return '';
}

/**
 * Reusable JSON-RPC 2.0 newline-delimited STDIO Client implementing the
 * Agent Client Protocol (ACP) lifecycle as well as generic newline-delimited
 * JSON-RPC 2.0 transports (such as `codex app-server`).
 *
 * Security invariants:
 * - Always spawns with `shell: false`.
 * - Strips server vault secrets from child environment by default.
 * - Enforces `agentRole`: `'research'` strictly denies fs/terminal capabilities
 *   and permission escalations; `'coding'` confines file paths strictly to `cwd`
 *   and always blocks `.brain-research` / `.env` / credential paths.
 */
class AcpClient extends EventEmitter {
  constructor({
    command,
    args = [],
    cwd = process.cwd(),
    env = {},
    agentRole = 'research', // 'research' | 'coding'
    stripProviderSecrets = true,
    inheritEnvKeys = [],
    requestTimeoutMs = 90_000,
    onPermissionRequest = null
  } = {}) {
    super();
    this.command = validateExecutable(command);
    this.args = validateArgs(args);
    this.cwd = path.resolve(cwd || process.cwd());
    this.extraEnv = env;
    this.agentRole = agentRole === 'coding' ? 'coding' : 'research';
    this.stripProviderSecrets = stripProviderSecrets !== false;
    this.inheritEnvKeys = inheritEnvKeys;
    this.requestTimeoutMs = Math.max(5_000, Number(requestTimeoutMs) || 90_000);
    this.onPermissionRequest = onPermissionRequest;

    this.proc = null;
    this.connected = false;
    this.initialized = false;
    this.nextId = 1;
    this.pending = new Map();
    this.stdoutBuf = '';
    this.stderrLines = [];
    this.serverInfo = null;
    this.serverCapabilities = null;
    this.authMethods = [];
    this.protocolVersion = null;
    this.activeSession = null;
    this.lastError = null;
  }

  getClientCapabilities() {
    if (this.agentRole === 'coding') {
      return {
        fs: {
          readTextFile: true,
          writeTextFile: true
        },
        terminal: false
      };
    }
    return {
      fs: {
        readTextFile: false,
        writeTextFile: false
      },
      terminal: false
    };
  }

  getDiagnostics() {
    return {
      command: this.command,
      args: this.args,
      cwd: this.cwd,
      agentRole: this.agentRole,
      connected: this.connected,
      initialized: this.initialized,
      pid: this.proc?.pid || null,
      protocolVersion: this.protocolVersion,
      serverInfo: this.serverInfo,
      authMethods: this.authMethods,
      lastError: this.lastError,
      stderrTail: this.stderrLines.slice(-15)
    };
  }

  async connect() {
    if (this.proc && this.connected) return;
    await this.close().catch(() => {});

    const childEnv = buildSanitizedChildEnv(this.extraEnv, {
      stripProviderSecrets: this.stripProviderSecrets,
      inheritKeys: this.inheritEnvKeys
    });

    await new Promise((resolve, reject) => {
      let settled = false;
      const proc = spawn(this.command, this.args, {
        cwd: this.cwd,
        env: childEnv,
        shell: false,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe']
      });

      this.proc = proc;
      this.stdoutBuf = '';
      this.stderrLines = [];
      this.lastError = null;

      const onSpawn = () => {
        if (settled) return;
        settled = true;
        this.connected = true;
        resolve();
      };

      const onError = err => {
        this.lastError = err?.message || String(err);
        this.connected = false;
        this._rejectAllPending(new Error(`Runtime process error (${this.command}): ${this.lastError}`));
        if (!settled) {
          settled = true;
          reject(err);
        }
        this.emit('error', err);
      };

      proc.once('spawn', onSpawn);
      proc.on('error', onError);

      proc.stdout.setEncoding('utf8');
      proc.stdout.on('data', chunk => this._handleStdoutChunk(chunk));

      proc.stderr.setEncoding('utf8');
      proc.stderr.on('data', chunk => {
        const lines = String(chunk || '').split(/\r?\n/).filter(Boolean);
        for (const l of lines) {
          this.stderrLines.push(l.slice(0, 500));
          if (this.stderrLines.length > 80) this.stderrLines.shift();
        }
        this.emit('stderr', chunk);
      });

      proc.on('close', (code, sig) => {
        this.connected = false;
        this.initialized = false;
        const msg = `ACP process exited (code=${code ?? 'null'}, signal=${sig ?? 'none'})`;
        this._rejectAllPending(new Error(msg));
        if (!settled) {
          settled = true;
          reject(new Error(msg));
        }
        this.emit('exit', { code, signal: sig });
      });
    });
  }

  _rejectAllPending(err) {
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(err);
      this.pending.delete(id);
    }
  }

  _handleStdoutChunk(chunk) {
    this.stdoutBuf += chunk;
    let nlIdx;
    while ((nlIdx = this.stdoutBuf.indexOf('\n')) !== -1) {
      const rawLine = this.stdoutBuf.slice(0, nlIdx).trim();
      this.stdoutBuf = this.stdoutBuf.slice(nlIdx + 1);
      if (!rawLine) continue;
      let msg;
      try {
        msg = JSON.parse(rawLine);
      } catch {
        this.emit('non_json_stdout', rawLine);
        continue;
      }
      this._dispatchMessage(msg);
    }
  }

  _dispatchMessage(msg) {
    if (!msg || typeof msg !== 'object') return;

    // JSON-RPC Response to one of our outgoing requests
    if (msg.id != null && !msg.method) {
      const pending = this.pending.get(msg.id);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.pending.delete(msg.id);
      if (msg.error) {
        const err = Object.assign(
          new Error(msg.error.message || 'JSON-RPC error'),
          { code: msg.error.code, data: msg.error.data }
        );
        pending.reject(err);
      } else {
        pending.resolve(msg.result);
      }
      return;
    }

    // Incoming Server Request (e.g. session/request_permission, fs/read_text_file)
    if (msg.id != null && msg.method) {
      this._handleIncomingRequest(msg).catch(err => {
        this._writeLine({
          jsonrpc: '2.0',
          id: msg.id,
          error: { code: -32603, message: err?.message || 'Client handler failed' }
        });
      });
      return;
    }

    // Incoming Notification (e.g. session/update, codex item/agentMessage/delta)
    if (msg.method) {
      this.emit('notification', msg);
      this.emit(`notify:${msg.method}`, msg.params || {});
    }
  }

  async _handleIncomingRequest(msg) {
    const { id, method, params = {} } = msg;

    if (method === 'session/request_permission') {
      const outcome = await this._evaluatePermissionRequest(params);
      this._writeLine({
        jsonrpc: '2.0',
        id,
        result: { outcome }
      });
      this.emit('permission_decision', { params, outcome });
      return;
    }

    // Research role NEVER permits fs or terminal calls even if agent asks directly
    if (this.agentRole === 'research') {
      this._writeLine({
        jsonrpc: '2.0',
        id,
        error: {
          code: -32601,
          message: `Capability disabled in research sandbox role: ${method}`
        }
      });
      return;
    }

    // Coding role: guard sensitive paths even if fs capability is negotiated
    if (method === 'fs/read_text_file' || method === 'fs/write_text_file') {
      const fs = require('node:fs');
      const target = params.path || params.uri || '';
      const scoped = resolveScopedPath(this.cwd, target);
      if (!scoped.inside || SENSITIVE_PATH_RE.test(scoped.resolved)) {
        this._writeLine({
          jsonrpc: '2.0',
          id,
          error: { code: -32001, message: 'Access denied outside scoped workspace or sensitive files.' }
        });
        return;
      }
      try {
        if (method === 'fs/read_text_file') {
          const content = fs.readFileSync(scoped.resolved, 'utf8');
          this._writeLine({ jsonrpc: '2.0', id, result: { content } });
        } else {
          fs.mkdirSync(path.dirname(scoped.resolved), { recursive: true });
          fs.writeFileSync(scoped.resolved, String(params.content ?? ''), 'utf8');
          this._writeLine({ jsonrpc: '2.0', id, result: {} });
        }
      } catch (err) {
        this._writeLine({
          jsonrpc: '2.0',
          id,
          error: { code: -32002, message: err.message }
        });
      }
      return;
    }

    this._writeLine({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Unsupported client method: ${method}` }
    });
  }

  async _evaluatePermissionRequest(params) {
    const toolCall = params.toolCall || {};
    const kind = String(toolCall.kind || '').toLowerCase();
    const title = String(toolCall.title || toolCall.name || '').toLowerCase();
    const options = Array.isArray(params.options) ? params.options : [];

    const pickOption = (preferredKinds) => {
      for (const k of preferredKinds) {
        const hit = options.find(o => o.kind === k);
        if (hit) return { outcome: 'selected', optionId: hit.optionId };
      }
      return null;
    };

    // Strict isolation for research role: reject shell/terminal/fs writes/arbitrary mutations
    if (this.agentRole === 'research') {
      const isReadonlyResearch =
        title.startsWith('brain_') ||
        title.includes('brain-mcp') ||
        kind === 'mcp' ||
        (kind === 'other' && title.includes('brain'));
      if (!isReadonlyResearch || /(execute|bash|shell|terminal|edit|write|delete|fs)/i.test(`${kind} ${title}`)) {
        return pickOption(['reject_once', 'reject_always']) || { outcome: 'cancelled' };
      }
      return pickOption(['allow_once', 'allow_always']) || { outcome: 'cancelled' };
    }

    if (typeof this.onPermissionRequest === 'function') {
      const custom = await this.onPermissionRequest(params);
      if (custom) return custom;
    }

    // Coding role default: block dangerous credential/vault targets, allow safe workspace actions once
    if (SENSITIVE_PATH_RE.test(JSON.stringify(toolCall))) {
      return pickOption(['reject_once']) || { outcome: 'cancelled' };
    }
    if (kind === 'execute' || /(rm\s+-rf|curl\s+.*\|)/i.test(title)) {
      return pickOption(['reject_once']) || { outcome: 'cancelled' };
    }
    return pickOption(['allow_once']) || { outcome: 'cancelled' };
  }

  _writeLine(obj) {
    if (!this.proc || !this.proc.stdin || this.proc.stdin.destroyed || !this.connected) {
      throw new Error('ACP child process is not connected.');
    }
    this.proc.stdin.write(JSON.stringify(obj) + '\n');
  }

  rpcNotify(method, params = {}) {
    this._writeLine({
      jsonrpc: '2.0',
      method,
      params
    });
  }

  rpcRequest(method, params = {}, { timeoutMs, signal } = {}) {
    if (!this.connected) {
      return Promise.reject(new Error(`Cannot send "${method}": runtime not connected.`));
    }
    if (signal?.aborted) {
      return Promise.reject(new Error('Request aborted'));
    }

    const id = this.nextId++;
    const effectiveTimeout = Math.max(2_000, Number(timeoutMs) || this.requestTimeoutMs);

    return new Promise((resolve, reject) => {
      const cleanup = () => {
        if (signal && onAbort) signal.removeEventListener('abort', onAbort);
      };

      const timer = setTimeout(() => {
        this.pending.delete(id);
        cleanup();
        reject(new Error(`JSON-RPC request "${method}" timed out after ${effectiveTimeout}ms`));
      }, effectiveTimeout);

      const onAbort = () => {
        clearTimeout(timer);
        this.pending.delete(id);
        cleanup();
        reject(new Error(`JSON-RPC request "${method}" aborted`));
      };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });

      this.pending.set(id, {
        resolve: val => { cleanup(); resolve(val); },
        reject: err => { cleanup(); reject(err); },
        timer
      });

      try {
        this._writeLine({ jsonrpc: '2.0', id, method, params });
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        cleanup();
        reject(err);
      }
    });
  }

  // ==================== ACP LIFECYCLE METHODS ====================

  async initialize({ protocolVersion = 1, clientInfo = { name: 'orderflow-brain-studio', version: '1.0.0' }, signal } = {}) {
    await this.connect();
    const res = await this.rpcRequest('initialize', {
      protocolVersion,
      clientCapabilities: this.getClientCapabilities(),
      clientInfo
    }, { timeoutMs: 20_000, signal });

    this.initialized = true;
    this.protocolVersion = res?.protocolVersion ?? protocolVersion;
    this.serverCapabilities = res?.agentCapabilities || res?.capabilities || {};
    this.serverInfo = res?.agentInfo || res?.serverInfo || null;
    this.authMethods = Array.isArray(res?.authMethods) ? res.authMethods : [];
    return res;
  }

  async authenticate(methodId, params = {}, { signal } = {}) {
    if (!this.initialized) await this.initialize({ signal });
    return this.rpcRequest('authenticate', { methodId, ...params }, { timeoutMs: 25_000, signal });
  }

  async sessionNew({ cwd = this.cwd, mcpServers = [], signal } = {}) {
    if (!this.initialized) await this.initialize({ signal });
    const safeServers = (Array.isArray(mcpServers) ? mcpServers : []).map(s => ({
      name: String(s.name || 'brain-mcp'),
      command: String(s.command || process.execPath),
      args: Array.isArray(s.args) ? s.args.map(String) : [],
      env: Array.isArray(s.env) ? s.env : []
    }));

    const res = await this.rpcRequest('session/new', {
      cwd: path.resolve(cwd || this.cwd),
      mcpServers: safeServers
    }, { timeoutMs: 30_000, signal });

    this.activeSession = {
      sessionId: res?.sessionId,
      models: res?.models || null,
      modes: res?.modes || null,
      configOptions: Array.isArray(res?.configOptions) ? res.configOptions : []
    };
    return this.activeSession;
  }

  async sessionLoad({ sessionId, cwd = this.cwd, mcpServers = [], signal } = {}) {
    if (!this.initialized) await this.initialize({ signal });
    if (!this.serverCapabilities?.loadSession) {
      return this.sessionNew({ cwd, mcpServers, signal });
    }
    const res = await this.rpcRequest('session/load', {
      sessionId,
      cwd: path.resolve(cwd || this.cwd),
      mcpServers: Array.isArray(mcpServers) ? mcpServers : []
    }, { timeoutMs: 30_000, signal });
    this.activeSession = {
      sessionId: res?.sessionId || sessionId,
      models: res?.models || null,
      modes: res?.modes || null,
      configOptions: Array.isArray(res?.configOptions) ? res.configOptions : []
    };
    return this.activeSession;
  }

  async setConfigOption({ sessionId, configId, value, signal } = {}) {
    const sid = sessionId || this.activeSession?.sessionId;
    if (!sid) throw new Error('No active ACP sessionId');
    return this.rpcRequest('session/set_config_option', {
      sessionId: sid,
      configId,
      value
    }, { timeoutMs: 15_000, signal });
  }

  async setModel({ sessionId, modelId, signal } = {}) {
    const sid = sessionId || this.activeSession?.sessionId;
    if (!sid) throw new Error('No active ACP sessionId');
    try {
      return await this.rpcRequest('session/set_config_option', {
        sessionId: sid,
        configId: 'model',
        value: modelId
      }, { timeoutMs: 15_000, signal });
    } catch {
      return this.rpcRequest('session/set_model', {
        sessionId: sid,
        modelId
      }, { timeoutMs: 15_000, signal });
    }
  }

  async prompt({ sessionId, prompt, onUpdate, onToken, signal, timeoutMs = 120_000 } = {}) {
    const sid = sessionId || this.activeSession?.sessionId;
    if (!sid) throw new Error('No active ACP sessionId');

    const promptBlocks = Array.isArray(prompt)
      ? prompt
      : [{ type: 'text', text: String(prompt || '') }];

    let textOut = '';
    let thoughtOut = '';
    const toolCalls = new Map();
    const plans = [];
    let usage = null;

    const handleUpdate = params => {
      if (params?.sessionId && params.sessionId !== sid) return;
      const u = params?.update || params;
      if (!u || typeof u !== 'object') return;
      const kind = u.sessionUpdate || u.type;

      if (kind === 'agent_message_chunk') {
        const chunk = extractTextFromContent(u.content ?? u);
        if (chunk) {
          textOut += chunk;
          if (typeof onToken === 'function') onToken(chunk);
        }
      } else if (kind === 'agent_thought_chunk') {
        const chunk = extractTextFromContent(u.content ?? u);
        if (chunk) thoughtOut += chunk;
      } else if (kind === 'tool_call' || kind === 'tool_call_update') {
        const id = u.toolCallId || u.id || `tc_${toolCalls.size + 1}`;
        const prev = toolCalls.get(id) || { id, name: u.title || u.name || 'tool', status: 'pending' };
        toolCalls.set(id, {
          ...prev,
          title: u.title || prev.title,
          kind: u.kind || prev.kind,
          status: u.status || prev.status,
          rawInput: u.rawInput ?? prev.rawInput,
          rawOutput: u.rawOutput ?? prev.rawOutput
        });
      } else if (kind === 'plan' && Array.isArray(u.entries)) {
        plans.splice(0, plans.length, ...u.entries);
      } else if (kind === 'usage_update' || u.usage) {
        usage = u.usage || u;
      }

      if (typeof onUpdate === 'function') {
        onUpdate(u);
      }
    };

    const onAbort = () => {
      this.cancel(sid).catch(() => {});
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });

    this.on('notify:session/update', handleUpdate);
    try {
      const result = await this.rpcRequest('session/prompt', {
        sessionId: sid,
        prompt: promptBlocks
      }, { timeoutMs, signal });

      return {
        sessionId: sid,
        stopReason: result?.stopReason || 'end_turn',
        usage: result?.usage || usage,
        content: textOut,
        thought: thoughtOut,
        toolCalls: Array.from(toolCalls.values()),
        plans
      };
    } finally {
      this.off('notify:session/update', handleUpdate);
      if (signal) signal.removeEventListener('abort', onAbort);
    }
  }

  async cancel(sessionId) {
    const sid = sessionId || this.activeSession?.sessionId;
    if (!sid || !this.connected) return;
    this.rpcNotify('session/cancel', { sessionId: sid });
  }

  async ping() {
    if (!this.connected || !this.proc) {
      return { ok: false, error: 'Process not running' };
    }
    return { ok: true, pid: this.proc.pid, initialized: this.initialized };
  }

  async close() {
    const proc = this.proc;
    this.proc = null;
    this.connected = false;
    this.initialized = false;
    this.activeSession = null;
    this._rejectAllPending(new Error('ACP client closed'));

    if (!proc || proc.killed) return;
    await new Promise(resolve => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        resolve();
      };
      proc.once('close', finish);
      try {
        proc.kill('SIGTERM');
      } catch {
        finish();
        return;
      }
      setTimeout(() => {
        if (!done) {
          try { proc.kill('SIGKILL'); } catch {}
          finish();
        }
      }, 800);
    });
  }
}

module.exports = {
  AcpClient,
  SENSITIVE_ENV_KEYS,
  validateExecutable,
  validateArgs,
  buildSanitizedChildEnv
};
