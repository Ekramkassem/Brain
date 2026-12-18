'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  GatewayMcpBridge,
  ResearchToolBridge,
  GATEWAY_TOOL_ALLOWLIST,
  buildGatewayEnv
} = require('../gateway-bridge.cjs');

function fakeClient() {
  const calls = [];
  return {
    calls,
    async connect() {},
    async listTools() {
      return { tools: [
        { name: 'code_workspace_allocate', description: 'Allocate isolated workspace', inputSchema: { type: 'object', properties: { workspace_id: { type: 'string' } } } },
        { name: 'code_artifact_put', description: 'Upload staged artifact bytes', inputSchema: { type: 'object', properties: {} } },
        { name: 'code_job_prepare', description: 'Prepare a model-backed coding job', inputSchema: { type: 'object', properties: {} } },
        { name: 'gateway_host_terminal_submit', description: 'Run a terminal command', inputSchema: { type: 'object', properties: {} } }
      ] };
    },
    async callTool(input) {
      calls.push(input);
      return { structuredContent: { ok: true, accepted: input.name } };
    },
    async close() {}
  };
}

test('Gateway bridge is opt-in and never connects for quantitative workloads', async () => {
  let clientCreated = 0;
  const bridge = new GatewayMcpBridge({
    command: 'python',
    clientFactory: () => { clientCreated += 1; return fakeClient(); },
    transportFactory: () => ({ close: async () => {} })
  });

  assert.equal((await bridge.listTools({ workload: 'quant_research' })).length, 0);
  assert.equal((await bridge.listTools({ workload: 'interactive_coding' })).length, 0);
  assert.equal(clientCreated, 0);
  assert.equal(bridge.getStatus().enabled, false);
  await assert.rejects(() => bridge.ensureConnected(), /disabled/i);
  await bridge.close();
});

test('Malformed optional Gateway configuration fails closed without breaking BRAIN startup', async () => {
  const previous = process.env.BRAIN_GATEWAY_MCP_ARGS;
  process.env.BRAIN_GATEWAY_MCP_ARGS = 'not-json';
  let bridge;
  try {
    bridge = new GatewayMcpBridge({ command: 'python' });
  } finally {
    if (previous === undefined) delete process.env.BRAIN_GATEWAY_MCP_ARGS;
    else process.env.BRAIN_GATEWAY_MCP_ARGS = previous;
  }
  assert.match(bridge.getStatus().lastError, /JSON array/i);
  bridge.setEnabled(true);
  await assert.rejects(
    () => bridge.listTools({ workload: 'interactive_coding' }),
    /JSON array/i
  );
  assert.match(bridge.getStatus().lastError, /JSON array/i);
  await bridge.close();
});

test('Gateway bridge exposes only isolated Code Collaboration tools to coding workloads', async () => {
  const client = fakeClient();
  let transportOptions = null;
  const bridge = new GatewayMcpBridge({
    command: 'python',
    clientFactory: () => client,
    transportFactory: options => { transportOptions = options; return { close: async () => {} }; }
  });
  bridge.setEnabled(true);

  const quantTools = await bridge.listTools({ workload: 'quant_research' });
  assert.deepEqual(quantTools, []);

  const codingTools = await bridge.listTools({ workload: 'interactive_coding' });
  assert.deepEqual(codingTools.map(t => t.name), ['code_workspace_allocate', 'code_artifact_put']);
  assert.equal(codingTools.some(t => t.name.includes('terminal')), false);
  assert.equal(codingTools.some(t => t.name === 'code_job_prepare'), false);
  assert.equal(GATEWAY_TOOL_ALLOWLIST.has('code_job_prepare'), false);
  assert.equal(bridge.getStatus().connected, true);
  assert.equal(transportOptions.env.PATH, process.env.PATH);
  assert.equal(transportOptions.env.OPENAI_API_KEY, undefined);
  assert.equal(transportOptions.env.GEMINI_API_KEY, undefined);
  assert.equal(transportOptions.env.BRIDGE_KEY, undefined);
  assert.equal(buildGatewayEnv({ PATH: 'safe', OPENAI_API_KEY: 'secret', BRAIN_RESEARCH_AUTH_TOKEN: 'token' }).PATH, 'safe');

  await bridge.callTool('code_workspace_allocate', { workspace_id: 'a'.repeat(32) });
  assert.equal(client.calls.length, 1);
  assert.equal(client.calls[0].name, 'code_workspace_allocate');
  await assert.rejects(
    () => bridge.callTool('code_job_prepare', { job_id: 'x' }),
    /allowlist/i
  );
  await bridge.close();
});

test('ResearchToolBridge adds Gateway tools only to coding workload and routes calls by tool name', async () => {
  const brainCalls = [];
  const gatewayCalls = [];
  const brainBridge = {
    async listTools() { return [{ name: 'brain_get_status' }]; },
    async callTool(name) { brainCalls.push(name); return { tool: name, ok: true }; },
    async getJobStatus() { return { ok: true }; },
    async cancelJob() { return { ok: true }; },
    listTrackedJobs() { return []; },
    getStatus() { return { connected: true, toolCount: 17 }; },
    async close() {}
  };
  const gatewayBridge = {
    isAllowedTool: name => name === 'code_workspace_allocate',
    async listTools({ workload }) { return workload === 'interactive_coding' ? [{ name: 'code_workspace_allocate' }] : []; },
    async callTool(name) { gatewayCalls.push(name); return { tool: name, ok: true }; },
    getStatus() { return { enabled: true, connected: true, toolCount: 1 }; },
    async close() {}
  };
  const bridge = new ResearchToolBridge({ brainBridge, gatewayBridge });

  assert.deepEqual((await bridge.listTools({ workload: 'quant_research' })).map(t => t.name), ['brain_get_status']);
  assert.deepEqual((await bridge.listTools({ workload: 'interactive_coding' })).map(t => t.name), ['brain_get_status', 'code_workspace_allocate']);
  await bridge.callTool('brain_get_status', {});
  await assert.rejects(
    () => bridge.callTool('code_workspace_allocate', {}, { workload: 'quant_research' }),
    /restricted to interactive coding/i
  );
  await bridge.callTool('code_workspace_allocate', {}, { workload: 'interactive_coding' });
  assert.deepEqual(brainCalls, ['brain_get_status']);
  assert.deepEqual(gatewayCalls, ['code_workspace_allocate']);
  assert.equal(bridge.getStatus().gateway.connected, true);
  await bridge.close();
});
