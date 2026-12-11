'use strict';

const path = require('node:path');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');

const REPO_ROOT = path.resolve(__dirname, '..');
const MCP_ENTRY = path.join(REPO_ROOT, 'mcp', 'index.cjs');

function parseToolResult(result) {
  if (result?.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = result?.content?.[0]?.text;
  if (typeof text === 'string') {
    try {
      return JSON.parse(text);
    } catch {
      return { ok: !result?.isError, rawText: text };
    }
  }
  return { ok: !result?.isError };
}

class BrainMcpBridge {
  constructor({ brainBaseUrl = 'http://127.0.0.1:3000' } = {}) {
    this.brainBaseUrl = String(brainBaseUrl).replace(/\/+$/, '');
    this.client = null;
    this.transport = null;
    this.connecting = null;
    this.tools = [];
    this.toolNames = new Set();
    this.connectedAt = null;
    this.lastError = null;
    this.trackedJobs = new Map();
  }

  setBrainBaseUrl(url) {
    const next = String(url || '').replace(/\/+$/, '');
    if (next && next !== this.brainBaseUrl) {
      this.brainBaseUrl = next;
    }
  }

  async ensureConnected() {
    if (this.client && this.tools.length > 0) {
      return this.tools;
    }
    if (this.connecting) {
      return this.connecting;
    }
    this.connecting = this._connect().finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  async _connect() {
    await this.close().catch(() => {});
    const client = new Client({
      name: 'brain-studio-research-agent',
      version: '1.0.0'
    });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [MCP_ENTRY, '--transport', 'stdio', '--brain-url', this.brainBaseUrl],
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        BRAIN_BASE_URL: this.brainBaseUrl,
        BRAIN_MCP_TRANSPORT: 'stdio'
      }
    });

    transport.onclose = () => {
      if (this.transport === transport) {
        this.client = null;
        this.transport = null;
      }
    };
    transport.onerror = err => {
      this.lastError = err?.message || String(err);
    };

    try {
      await client.connect(transport);
      const listed = await client.listTools();
      const tools = Array.isArray(listed?.tools) ? listed.tools : [];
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

  async listTools() {
    await this.ensureConnected();
    return this.tools.map(t => ({
      name: t.name,
      title: t.title || t.name,
      description: t.description || '',
      inputSchema: t.inputSchema || { type: 'object', properties: {} }
    }));
  }

  getStatus() {
    return {
      connected: Boolean(this.client && this.tools.length > 0),
      transport: 'stdio (local)',
      brainBaseUrl: this.brainBaseUrl,
      toolCount: this.tools.length,
      toolNames: Array.from(this.toolNames),
      connectedAt: this.connectedAt,
      lastError: this.lastError,
      activeJobs: Array.from(this.trackedJobs.values())
        .filter(j => j.status === 'queued' || j.status === 'running')
        .length
    };
  }

  async callTool(name, args = {}, { signal, timeoutMs = 120_000 } = {}) {
    await this.ensureConnected();
    const cleanName = String(name || '').trim();
    if (!this.toolNames.has(cleanName)) {
      throw Object.assign(
        new Error(`Tool "${cleanName}" is not in the discovered brain-mcp allowlist.`),
        { status: 400 }
      );
    }

    const safeArgs = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
    const started = Date.now();

    const execOnce = async () => {
      const res = await this.client.callTool(
        { name: cleanName, arguments: safeArgs },
        undefined,
        { signal, timeout: timeoutMs }
      );
      const data = parseToolResult(res);
      const isError = Boolean(res?.isError || data?.ok === false);
      return { data, isError };
    };

    let outcome;
    try {
      outcome = await execOnce();
    } catch (err) {
      if (signal?.aborted) throw err;
      // Retry once if the local STDIO subprocess unexpectedly exited
      if (/closed|not connected|EPIPE|broken pipe/i.test(String(err?.message || ''))) {
        await this._connect();
        outcome = await execOnce();
      } else {
        throw err;
      }
    }

    const elapsedMs = Date.now() - started;

    // Track async jobs returned by brain-mcp
    const job = outcome.data?.job || (outcome.data?.jobId ? outcome.data : null);
    if (job?.jobId || job?.id) {
      const jid = job.jobId || job.id;
      this.trackedJobs.set(jid, {
        jobId: jid,
        tool: cleanName,
        status: job.status || 'queued',
        progress: Number(job.progress ?? 0),
        message: job.message || '',
        updatedAt: Date.now()
      });
      // Keep bounded map
      if (this.trackedJobs.size > 50) {
        const oldest = this.trackedJobs.keys().next().value;
        this.trackedJobs.delete(oldest);
      }
    }

    return {
      tool: cleanName,
      ok: !outcome.isError,
      elapsedMs,
      data: outcome.data
    };
  }

  async getJobStatus(jobId, opts = {}) {
    const res = await this.callTool('brain_get_job_status', { jobId }, opts);
    const j = res.data?.job || res.data;
    if (j && jobId) {
      const prev = this.trackedJobs.get(jobId) || { jobId, tool: j.kind || 'async_job' };
      this.trackedJobs.set(jobId, {
        ...prev,
        status: j.status || prev.status,
        progress: Number(j.progress ?? prev.progress ?? 0),
        message: j.message || prev.message || '',
        updatedAt: Date.now()
      });
    }
    return res;
  }

  async cancelJob(jobId) {
    const res = await this.callTool('brain_cancel_job', { jobId }, { timeoutMs: 15_000 });
    const prev = this.trackedJobs.get(jobId);
    if (prev) {
      this.trackedJobs.set(jobId, {
        ...prev,
        status: 'cancelled',
        message: 'Cancelled by user',
        updatedAt: Date.now()
      });
    }
    return res;
  }

  listTrackedJobs() {
    return Array.from(this.trackedJobs.values())
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .slice(0, 30);
  }

  async close() {
    const c = this.client;
    const t = this.transport;
    this.client = null;
    this.transport = null;
    if (c) {
      await c.close().catch(() => {});
    }
    if (t && typeof t.close === 'function') {
      await t.close().catch(() => {});
    }
  }
}

module.exports = {
  BrainMcpBridge
};
