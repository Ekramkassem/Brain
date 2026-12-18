'use strict';

const path = require('node:path');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');

const CODING_WORKLOADS = new Set(['interactive_coding', 'dev_assist', 'coding']);
const GATEWAY_TOOL_ALLOWLIST = new Set([
  'code_workspace_allocate',
  'code_artifact_offset',
  'code_artifact_put',
  'code_artifact_seal',
  'code_artifact_read',
  'code_workspace_snapshot',
  'code_workspace_apply'
]);

function parseArgs(raw) {
  if (!raw) return [];
  const parsed = JSON.parse(raw);
  if (!Array.isArray(parsed) || parsed.some(x => typeof x !== 'string')) {
    throw new Error('BRAIN_GATEWAY_MCP_ARGS must be a JSON array of strings.');
  }
  return parsed.slice(0, 32);
}

function parseToolResult(result) {
  if (result?.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = result?.content?.find(x => x.type === 'text')?.text;
  if (typeof text === 'string') {
    try { return JSON.parse(text); } catch { return { ok: !result?.isError, rawText: text }; }
  }
  return { ok: !result?.isError };
}

function buildGatewayEnv(source = process.env) {
  const secretKey = /(API_KEY|ACCESS_TOKEN|AUTH_TOKEN|SECRET|PASSWORD|BRIDGE_KEY|VAULT_KEY)/i;
  return Object.fromEntries(Object.entries(source).filter(([key]) => !secretKey.test(key)));
}

/**
 * Optional local Personal AI Gateway MCP bridge.
 * Only isolated Code Collaboration workspace/artifact tools are exposed.
 * Native code-job tools are deliberately excluded so this bridge never selects
 * or silently invokes a second model; the active BRAIN/ChatGPT model remains unchanged.
 */
class GatewayMcpBridge {
  constructor({
    command = process.env.BRAIN_GATEWAY_MCP_COMMAND || '',
    args = null,
    cwd = process.env.BRAIN_GATEWAY_MCP_CWD || '',
    clientFactory = () => new Client({ name: 'brain-studio-gateway-bridge', version: '1.0.0' }),
    transportFactory = opts => new StdioClientTransport(opts)
  } = {}) {
    this.command = String(command || '').trim();
    this.configError = null;
    try {
      this.args = args || parseArgs(process.env.BRAIN_GATEWAY_MCP_ARGS || '');
    } catch (err) {
      this.args = [];
      this.configError = err?.message || String(err);
    }
    this.cwd = String(cwd || '').trim() || path.resolve(__dirname, '..');
    this.clientFactory = clientFactory;
    this.transportFactory = transportFactory;
    this.enabled = false;
    this.client = null;
    this.transport = null;
    this.connecting = null;
    this.tools = [];
    this.toolNames = new Set();
    this.connectedAt = null;
    this.lastError = null;
  }

  setEnabled(value) {
    this.enabled = Boolean(value);
    if (!this.enabled) this.close().catch(() => {});
    return this.getStatus();
  }

  isAllowedTool(name) {
    return GATEWAY_TOOL_ALLOWLIST.has(String(name || '').trim());
  }

  async ensureConnected() {
    if (!this.enabled) {
      throw Object.assign(new Error('Personal AI Gateway execution is disabled in BRAIN Router settings.'), { status: 403 });
    }
    if (this.configError) {
      throw Object.assign(new Error(this.configError), { status: 503 });
    }
    if (!this.command) {
      throw Object.assign(new Error('Gateway MCP is not configured. Set BRAIN_GATEWAY_MCP_COMMAND and BRAIN_GATEWAY_MCP_ARGS on the Windows backend.'), { status: 503 });
    }
    if (this.client && this.tools.length) return this.tools;
    if (this.connecting) return this.connecting;
    this.connecting = this._connect().finally(() => { this.connecting = null; });
    return this.connecting;
  }

  async _connect() {
    await this.close().catch(() => {});
    const client = this.clientFactory();
    const transport = this.transportFactory({
      command: this.command,
      args: this.args,
      cwd: this.cwd,
      env: buildGatewayEnv(),
      stderr: 'pipe'
    });
    transport.onclose = () => {
      if (this.transport === transport) {
        this.client = null;
        this.transport = null;
        this.tools = [];
        this.toolNames.clear();
      }
    };
    transport.onerror = err => { this.lastError = err?.message || String(err); };

    try {
      await client.connect(transport);
      const listed = await client.listTools();
      const tools = (Array.isArray(listed?.tools) ? listed.tools : [])
        .filter(t => GATEWAY_TOOL_ALLOWLIST.has(t.name))
        .map(t => ({
          name: t.name,
          title: t.title || t.name,
          description: t.description || '',
          inputSchema: t.inputSchema || { type: 'object', properties: {} }
        }));
      this.client = client;
      this.transport = transport;
      this.tools = tools;
      this.toolNames = new Set(tools.map(t => t.name));
      this.connectedAt = Date.now();
      this.lastError = null;
      return tools;
    } catch (err) {
      this.lastError = err?.message || String(err);
      await client.close().catch(() => {});
      throw err;
    }
  }

  async listTools({ workload = 'quant_research' } = {}) {
    if (!this.enabled || !CODING_WORKLOADS.has(workload)) return [];
    try { return (await this.ensureConnected()).slice(); }
    catch (err) {
      this.lastError = err?.message || String(err);
      return [];
    }
  }

  async callTool(name, args = {}, { signal, timeoutMs = 120_000 } = {}) {
    const cleanName = String(name || '').trim();
    if (!GATEWAY_TOOL_ALLOWLIST.has(cleanName)) {
      throw Object.assign(new Error(`Gateway tool "${cleanName}" is not in the isolated Code Collaboration allowlist.`), { status: 403 });
    }
    await this.ensureConnected();
    if (!this.toolNames.has(cleanName)) {
      throw Object.assign(new Error(`Gateway tool "${cleanName}" was not advertised by the connected MCP server.`), { status: 404 });
    }
    if (!args || typeof args !== 'object' || Array.isArray(args)) {
      throw Object.assign(new Error('Gateway tool arguments must be an object.'), { status: 400 });
    }
    const result = await this.client.callTool(
      { name: cleanName, arguments: args },
      undefined,
      { signal, timeout: timeoutMs }
    );
    const data = parseToolResult(result);
    return {
      tool: cleanName,
      ok: !result?.isError && data?.ok !== false,
      elapsedMs: null,
      data
    };
  }

  getStatus() {
    return {
      enabled: this.enabled,
      configured: Boolean(this.command),
      connected: Boolean(this.client && this.tools.length),
      transport: 'stdio (local Gateway V13)',
      toolCount: this.tools.length,
      allowedToolNames: Array.from(GATEWAY_TOOL_ALLOWLIST),
      connectedAt: this.connectedAt,
      lastError: this.lastError || this.configError
    };
  }

  async close() {
    const client = this.client;
    const transport = this.transport;
    this.client = null;
    this.transport = null;
    this.tools = [];
    this.toolNames.clear();
    if (client) await client.close().catch(() => {});
    if (transport?.close) await transport.close().catch(() => {});
  }
}

class ResearchToolBridge {
  constructor({ brainBridge, gatewayBridge }) {
    this.brainBridge = brainBridge;
    this.gatewayBridge = gatewayBridge;
  }

  async listTools({ workload = 'quant_research' } = {}) {
    const brainTools = await this.brainBridge.listTools();
    if (!CODING_WORKLOADS.has(workload)) return brainTools;
    const gatewayTools = await this.gatewayBridge.listTools({ workload });
    return [...brainTools, ...gatewayTools];
  }

  callTool(name, args = {}, opts = {}) {
    if (this.gatewayBridge.isAllowedTool(name)) {
      if (!CODING_WORKLOADS.has(opts.workload)) {
        throw Object.assign(new Error('Personal AI Gateway Code Collaboration tools are restricted to interactive coding workloads.'), { status: 403 });
      }
      return this.gatewayBridge.callTool(name, args, opts);
    }
    return this.brainBridge.callTool(name, args, opts);
  }

  getJobStatus(...args) { return this.brainBridge.getJobStatus(...args); }
  cancelJob(...args) { return this.brainBridge.cancelJob(...args); }
  listTrackedJobs(...args) { return this.brainBridge.listTrackedJobs(...args); }

  getStatus() {
    return { ...this.brainBridge.getStatus(), gateway: this.gatewayBridge.getStatus() };
  }

  async close() {
    await Promise.all([
      this.brainBridge.close().catch(() => {}),
      this.gatewayBridge.close().catch(() => {})
    ]);
  }
}

module.exports = {
  CODING_WORKLOADS,
  GATEWAY_TOOL_ALLOWLIST,
  buildGatewayEnv,
  GatewayMcpBridge,
  ResearchToolBridge
};
