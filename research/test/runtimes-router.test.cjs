'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { AcpClient } = require('../acp-client.cjs');
const {
  probeAllRuntimes,
  checkWorkloadPolicy,
  runNativeRuntimeTurn
} = require('../runtimes.cjs');
const { ProviderVault, RESEARCH_DIR } = require('../vault.cjs');
const { ResearchMemoryStore } = require('../memory.cjs');
const { ModelRouter } = require('../router.cjs');
const { ResearchAgentRuntime } = require('../agent.cjs');
const { handleResearchRoute } = require('../routes.cjs');

/**
 * Helper to create temporary Node.js stdio mock scripts for ACP and Codex App-Server tests.
 */
function createTempMockScripts() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-acp-test-'));

  const mockAcpPath = path.join(dir, 'mock-acp.cjs');
  fs.writeFileSync(mockAcpPath, `
'use strict';
const readline = require('node:readline');
const rl = readline.createInterface({ input: process.stdin });
function send(obj) { process.stdout.write(JSON.stringify(obj) + '\\n'); }
let cancelled = false;
let permissionResults = [];

rl.on('line', line => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  const { id, method, params } = msg;

  if (method === 'session/cancel') {
    cancelled = true;
    return;
  }
  if (id == null && !method) {
    // response from client to our permission / fs request
    permissionResults.push(msg);
    return;
  }

  if (method === 'initialize') {
    return send({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: 1,
        agentInfo: { name: 'mock-acp-agent', version: '1.0.0' },
        agentCapabilities: { loadSession: true },
        authMethods: [{ id: 'google', name: 'Sign in with Google' }]
      }
    });
  }
  if (method === 'session/new') {
    return send({
      jsonrpc: '2.0',
      id,
      result: {
        sessionId: 'sess_acp_1',
        mcpReceived: (params?.mcpServers || []).map(s => s.name),
        configOptions: [{ id: 'model', currentValue: 'gemini-4-hydrogen' }]
      }
    });
  }
  if (method === 'session/set_config_option' || method === 'session/set_model') {
    return send({ jsonrpc: '2.0', id, result: { ok: true } });
  }
  if (method === 'session/prompt') {
    // Test permission request escalation: ask for bash execute (must be rejected in research role!)
    const permReqId = 'perm_1';
    send({
      jsonrpc: '2.0',
      id: permReqId,
      method: 'session/request_permission',
      params: {
        sessionId: params.sessionId,
        toolCall: { toolCallId: 'tc_exec', title: 'bash execute rm', kind: 'execute' },
        options: [
          { optionId: 'allow_once', name: 'Allow', kind: 'allow_once' },
          { optionId: 'reject_once', name: 'Reject', kind: 'reject_once' }
        ]
      }
    });

    setTimeout(() => {
      if (cancelled) {
        return send({ jsonrpc: '2.0', id, result: { stopReason: 'cancelled' } });
      }
      send({
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          sessionId: params.sessionId,
          update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ACP chunk 1 ' } }
        }
      });
      send({
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          sessionId: params.sessionId,
          update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ACP chunk 2' } }
        }
      });
      send({
        jsonrpc: '2.0',
        id,
        result: {
          stopReason: 'end_turn',
          usage: { input_tokens: 110, output_tokens: 25 }
        }
      });
    }, 30);
    return;
  }
  send({ jsonrpc: '2.0', id, result: {} });
});
`);

  const mockCodexPath = path.join(dir, 'mock-codex.cjs');
  fs.writeFileSync(mockCodexPath, `
'use strict';
const readline = require('node:readline');
const rl = readline.createInterface({ input: process.stdin });
function send(obj) { process.stdout.write(JSON.stringify(obj) + '\\n'); }

rl.on('line', line => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  const { id, method, params } = msg;

  if (method === 'initialize') {
    return send({ jsonrpc: '2.0', id, result: { userAgent: 'mock-codex/1.0' } });
  }
  if (method === 'thread/start') {
    return send({
      jsonrpc: '2.0',
      id,
      result: { thread: { id: 'thr_codex_1', model: params.model, sandbox: params.sandbox } }
    });
  }
  if (method === 'turn/start') {
    send({ jsonrpc: '2.0', id, result: { turn: { id: 'turn_1' } } });
    setTimeout(() => {
      send({ jsonrpc: '2.0', method: 'item/agentMessage/delta', params: { delta: 'Codex ' } });
      send({ jsonrpc: '2.0', method: 'item/agentMessage/delta', params: { delta: 'App-Server OK' } });
      send({ jsonrpc: '2.0', method: 'turn/completed', params: { status: 'completed' } });
    }, 25);
    return;
  }
  if (method === 'turn/interrupt') {
    return send({ jsonrpc: '2.0', id, result: { ok: true } });
  }
  send({ jsonrpc: '2.0', id, result: {} });
});
`);

  return {
    dir,
    mockAcpPath,
    mockCodexPath,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true })
  };
}

/**
 * Helper to start a configurable mock OpenAI-compatible HTTP server (supports 429 simulation + tool calls).
 */
function startMockLlmHttp({ mode = 'ok', delayMs = 0, name = 'MockModel' } = {}) {
  let requests = 0;
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/v1/models' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ object: 'list', data: [{ id: `${name}-model`, object: 'model' }] }));
    }
    if (url.pathname === '/v1/chat/completions' && req.method === 'POST') {
      const chunks = [];
      req.on('data', c => chunks.push(c));
      req.on('end', async () => {
        requests += 1;
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        if (delayMs > 0) await new Promise(r => setTimeout(r, delayMs));

        if (mode === '429') {
          res.writeHead(429, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ error: { message: 'Rate limit exceeded (mock 429)' } }));
        }

        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
        const writeChunk = obj => res.write(`data: ${JSON.stringify(obj)}\n\n`);

        if (mode === 'benchmark_native' && Array.isArray(body.tools) && body.tools.length) {
          writeChunk({
            choices: [{
              index: 0,
              delta: {
                tool_calls: [{
                  index: 0,
                  id: 'call_probe_1',
                  type: 'function',
                  function: { name: body.tools[0].function.name, arguments: '{}' }
                }]
              },
              finish_reason: null
            }]
          });
          writeChunk({ choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] });
        } else if (mode === 'tool_then_pause') {
          const hasTool = (body.messages || []).some(m => m.role === 'tool');
          if (!hasTool) {
            writeChunk({
              choices: [{
                index: 0,
                delta: {
                  tool_calls: [{
                    index: 0,
                    id: 'call_status_1',
                    type: 'function',
                    function: { name: 'brain_get_status', arguments: '{}' }
                  }]
                },
                finish_reason: null
              }]
            });
            writeChunk({ choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] });
          } else {
            writeChunk({ choices: [{ index: 0, delta: { content: `Completed via ${name}` }, finish_reason: null }] });
            writeChunk({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] });
          }
        } else {
          writeChunk({ choices: [{ index: 0, delta: { content: `Reply from ${name}` }, finish_reason: null }] });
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
        baseUrl: `http://127.0.0.1:${port}/v1`,
        getRequests: () => requests,
        close: () => new Promise(r => server.close(r))
      });
    });
  });
}

test('AcpClient handles handshake, permission isolation, workspace path confinement, and streaming chunks', async () => {
  const { mockAcpPath, cleanup } = createTempMockScripts();
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-acp-cwd-'));
  const secretFile = path.join(workDir, '.vault.key');
  fs.writeFileSync(secretFile, 'top-secret');
  const safeFile = path.join(workDir, 'safe.txt');
  fs.writeFileSync(safeFile, 'hello-brain');

  try {
    // 1. Research role rejects execute/bash permission requests & disables fs/terminal
    const resClient = new AcpClient({
      command: process.execPath,
      args: [mockAcpPath],
      cwd: workDir,
      agentRole: 'research',
      stripProviderSecrets: true
    });

    const decisions = [];
    resClient.on('permission_decision', d => decisions.push(d));

    const init = await resClient.initialize();
    assert.equal(init.agentInfo.name, 'mock-acp-agent');
    assert.deepEqual(resClient.getClientCapabilities(), {
      fs: { readTextFile: false, writeTextFile: false },
      terminal: false
    });

    const sess = await resClient.sessionNew({
      mcpServers: [{ name: 'brain-mcp', command: process.execPath, args: ['mcp/index.cjs'] }]
    });
    assert.equal(sess.sessionId, 'sess_acp_1');

    const tokens = [];
    const promptOut = await resClient.prompt({
      sessionId: sess.sessionId,
      prompt: 'Analyze NQ tape',
      onToken: t => tokens.push(t)
    });

    assert.equal(promptOut.content, 'ACP chunk 1 ACP chunk 2');
    assert.equal(tokens.join(''), 'ACP chunk 1 ACP chunk 2');
    assert.equal(decisions.length, 1);
    assert.equal(decisions[0].outcome.optionId, 'reject_once', 'Research role MUST reject execute permission');
    await resClient.close();

    // 2. Coding role confines fs reads to cwd and blocks sensitive files (.vault.key, .. traversal)
    const codeClient = new AcpClient({
      command: process.execPath,
      args: [mockAcpPath],
      cwd: workDir,
      agentRole: 'coding'
    });
    const sentErrors = [];
    const origWrite = codeClient._writeLine.bind(codeClient);
    codeClient._writeLine = obj => {
      if (obj.error) sentErrors.push(obj.error);
      return origWrite(obj);
    };
    await codeClient.initialize();

    await codeClient._handleIncomingRequest({ id: 91, method: 'fs/read_text_file', params: { path: '../outside.txt' } });
    await codeClient._handleIncomingRequest({ id: 92, method: 'fs/read_text_file', params: { path: secretFile } });
    assert.equal(sentErrors.length, 2, 'Outside path & .vault.key must both be blocked');

    await codeClient.close();
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
    cleanup();
  }
});

test('Runtimes catalog enforces workload separation and executes mock Codex App-Server + ACP turns', async () => {
  const { mockAcpPath, mockCodexPath, cleanup } = createTempMockScripts();
  try {
    // Workload policy verification: Codex & Antigravity restricted from autonomous quant_research by default
    const codexQuant = checkWorkloadPolicy({ runtimeId: 'codex', workload: 'quant_research' });
    assert.equal(codexQuant.allowed, false);
    const agyQuant = checkWorkloadPolicy({ runtimeId: 'antigravity', workload: 'quant_research' });
    assert.equal(agyQuant.allowed, false);

    // Both permitted for interactive_coding / dev_assist
    assert.equal(checkWorkloadPolicy({ runtimeId: 'codex', workload: 'interactive_coding' }).allowed, true);
    assert.equal(checkWorkloadPolicy({ runtimeId: 'antigravity', workload: 'dev_assist' }).allowed, true);

    // Probe all runtimes gracefully without throwing even when binaries are absent
    const probed = await probeAllRuntimes();
    assert.ok(probed.some(r => r.id === 'codex'));
    assert.ok(probed.some(r => r.id === 'antigravity'));

    // Blocked turn rejection when workload=quant_research targets codex
    await assert.rejects(
      () => runNativeRuntimeTurn({
        runtimeId: 'codex',
        command: process.execPath,
        args: [mockCodexPath],
        workload: 'quant_research',
        prompt: 'Autonomous scan'
      }),
      err => err.workloadBlocked === true
    );

    // Execute Codex App-Server turn in interactive_coding mode
    const codexTokens = [];
    const codexRes = await runNativeRuntimeTurn({
      runtimeId: 'codex',
      command: process.execPath,
      args: [mockCodexPath],
      workload: 'interactive_coding',
      reasoningEffort: 'high',
      prompt: 'Inspect signal lab C# formulas',
      onToken: t => codexTokens.push(t)
    });
    assert.equal(codexRes.content, 'Codex App-Server OK');
    assert.equal(codexRes.runtimeId, 'codex');

    // Execute Antigravity ACP turn in dev_assist mode
    const agyRes = await runNativeRuntimeTurn({
      runtimeId: 'antigravity',
      command: process.execPath,
      args: [mockAcpPath],
      workload: 'dev_assist',
      thinkingLevel: 'medium',
      prompt: 'Explain chart overlay pipeline'
    });
    assert.equal(agyRes.content, 'ACP chunk 1 ACP chunk 2');
    assert.equal(agyRes.runtimeId, 'antigravity');
  } finally {
    cleanup();
  }
});

test('ModelRouter enforces no silent paid fallback, ranks by mode, fails over on 429, and benchmarks tool calling', async () => {
  const vault = new ProviderVault();
  const srv429 = await startMockLlmHttp({ mode: '429', name: 'Primary429' });
  const srvBackup = await startMockLlmHttp({ mode: 'benchmark_native', name: 'LocalBackup', delayMs: 15 });

  const idPrimary = `test-r-primary-${Date.now()}`;
  const idLocalBackup = `test-r-local-${Date.now()}`;
  const idPaid = `test-r-paid-${Date.now()}`;

  const routerStatePath = path.join(RESEARCH_DIR, 'router-state.json');
  const prevRouterRaw = fs.existsSync(routerStatePath) ? fs.readFileSync(routerStatePath, 'utf8') : null;

  try {
    vault.upsertProvider({
      id: idPrimary,
      name: 'Test Free Tier (429)',
      type: 'openai-compatible',
      billingModel: 'free_tier',
      baseUrl: srv429.baseUrl,
      modelId: 'Primary429-model',
      priority: 95,
      qualityTier: 'strong',
      speedTier: 'fast',
      allowedWorkloads: ['quant_research', 'interactive_coding']
    });
    vault.upsertProvider({
      id: idLocalBackup,
      name: 'Test Local Ollama Backup',
      type: 'openai-compatible',
      billingModel: 'local_free',
      baseUrl: srvBackup.baseUrl,
      modelId: 'LocalBackup-model',
      priority: 80,
      qualityTier: 'strong',
      speedTier: 'medium',
      allowedWorkloads: ['quant_research', 'interactive_coding']
    });
    vault.upsertProvider({
      id: idPaid,
      name: 'Test Metered Paid API',
      type: 'openai',
      billingModel: 'metered_paid',
      baseUrl: srvBackup.baseUrl,
      modelId: 'gpt-4o-mini',
      apiKey: 'sk-test-paid-key-1234',
      priority: 99,
      qualityTier: 'frontier',
      speedTier: 'fast',
      pricing: { inputPer1M: 0.15, outputPer1M: 0.6 },
      paidFallbackApproved: false,
      allowedWorkloads: ['quant_research', 'interactive_coding']
    });

    const router = new ModelRouter({ vault });
    router.updateConfig({ mode: 'free_first', allowPaidFallback: false });

    // 1. Metered paid provider MUST be excluded when allowPaidFallback is false
    const planFree = router.selectPlan({ workload: 'quant_research', mode: 'free_first' });
    const paidExcluded = planFree.excluded.find(e => e.id === idPaid);
    assert.ok(paidExcluded, 'Metered paid API must be excluded without explicit opt-in');
    assert.equal(planFree.selected.id, idLocalBackup, 'local_free beats free_tier in free_first');

    // 2. Quality-first with explicit opt-in still requires per-provider approval or stays blocked unless BOTH enabled
    const planQBlocked = router.selectPlan({ workload: 'quant_research', mode: 'quality_first', allowPaidFallback: false });
    assert.equal(planQBlocked.excluded.some(e => e.id === idPaid), true);

    vault.upsertProvider({ id: idPaid, name: 'Test Metered Paid API', type: 'openai', baseUrl: srvBackup.baseUrl, billingModel: 'metered_paid', paidFallbackApproved: true });
    const planQAllowed = router.selectPlan({ workload: 'quant_research', mode: 'quality_first', allowPaidFallback: true });
    assert.equal(planQAllowed.ranked[0].id, idPaid);

    // 3. Tool-calling benchmark measures native tool support & latency
    const bench = await router.benchmarkProviders({ providerIds: [idPrimary, idLocalBackup] });
    const bFail = bench.find(b => b.providerId === idPrimary);
    const bOk = bench.find(b => b.providerId === idLocalBackup);
    assert.equal(bFail.ok, false);
    assert.equal(bOk.ok, true);
    assert.equal(bOk.toolCallScore, 100);
    assert.equal(bOk.modeDetected, 'native');

    // Primary after error should be in cooldown
    const snap = router.getStatsSnapshot();
    const pStat = snap.providers.find(p => p.providerId === idPrimary);
    assert.ok(pStat.cooldownRemainingMs > 0);
    assert.equal(pStat.rateLimitHits, 1);

    // Clear cooldown restores availability
    router.clearCooldown(idPrimary);
    assert.equal(router.getStatsSnapshot().providers.find(p => p.providerId === idPrimary).cooldownRemainingMs, 0);
  } finally {
    await srv429.close();
    await srvBackup.close();
    try { vault.deleteProvider(idPrimary); } catch {}
    try { vault.deleteProvider(idLocalBackup); } catch {}
    try { vault.deleteProvider(idPaid); } catch {}
    if (prevRouterRaw !== null) fs.writeFileSync(routerStatePath, prevRouterRaw);
    else if (fs.existsSync(routerStatePath)) fs.unlinkSync(routerStatePath);
  }
});

test('Agent runtime performs automatic 429 failover, saves mid-run checkpoint on cancellation, and resumes cleanly', async () => {
  const vault = new ProviderVault();
  const memoryStore = new ResearchMemoryStore();
  const router = new ModelRouter({ vault });
  const srv429 = await startMockLlmHttp({ mode: '429', name: 'FlakyPrimary' });
  const srvOk = await startMockLlmHttp({ mode: 'tool_then_pause', name: 'ReliableFallback' });

  const idFail = `test-agent-429-${Date.now()}`;
  const idOk = `test-agent-ok-${Date.now()}`;
  const routerStatePath = path.join(RESEARCH_DIR, 'router-state.json');
  const prevRouterRaw = fs.existsSync(routerStatePath) ? fs.readFileSync(routerStatePath, 'utf8') : null;

  const fakeMcpBridge = {
    brainBaseUrl: 'http://127.0.0.1:3000',
    listTools: async () => [{ name: 'brain_get_status', description: 'Status', inputSchema: { type: 'object', properties: {} } }],
    callTool: async (name) => ({ tool: name, ok: true, elapsedMs: 5, data: { ok: true, sessionCount: 42 } }),
    cancelJob: async () => ({ ok: true })
  };

  let createdConvId = null;
  let checkpointId = null;

  try {
    vault.upsertProvider({
      id: idFail,
      name: 'Primary 429 Provider',
      type: 'openai-compatible',
      billingModel: 'local_free',
      baseUrl: srv429.baseUrl,
      modelId: 'Flaky-model',
      priority: 100,
      allowedWorkloads: ['quant_research']
    });
    vault.upsertProvider({
      id: idOk,
      name: 'Fallback Local Provider',
      type: 'openai-compatible',
      billingModel: 'local_free',
      baseUrl: srvOk.baseUrl,
      modelId: 'ReliableFallback-model',
      priority: 95,
      allowedWorkloads: ['quant_research']
    });

    router.updateConfig({ mode: 'free_first', allowPaidFallback: false });
    const agent = new ResearchAgentRuntime({ vault, memoryStore, mcpBridge: fakeMcpBridge, router });

    // 1. Failover test: idFail triggers 429 -> router emits fallback SSE -> idOk completes turn
    const events = [];
    const turn = await agent.runChatTurn({
      message: 'Check BRAIN engine status',
      mode: 'orderflow',
      routingMode: 'free_first',
      emit: (ev, data) => events.push({ ev, data })
    });
    createdConvId = turn.conversation.id;
    assert.ok(events.some(e => e.ev === 'router_decision'));
    assert.ok(events.some(e => e.ev === 'fallback' && e.data.to.id === idOk), 'Should emit fallback event to ReliableFallback');
    assert.ok(turn.message.content.includes('Completed via ReliableFallback'));

    // 2. Cancellation & Checkpoint test
    const slowSrv = await startMockLlmHttp({ mode: 'ok', delayMs: 250, name: 'SlowModel' });
    const idSlow = `test-agent-slow-${Date.now()}`;
    vault.upsertProvider({
      id: idSlow,
      name: 'Slow Manual Provider',
      type: 'openai-compatible',
      billingModel: 'local_free',
      baseUrl: slowSrv.baseUrl,
      modelId: 'SlowModel-model',
      allowedWorkloads: ['quant_research']
    });

    const ac = new AbortController();
    setTimeout(() => ac.abort(new Error('user cancel')), 60);
    const cancelRes = await agent.runChatTurn({
      conversationId: createdConvId,
      message: 'Interruptible run prompt',
      mode: 'patterns',
      routingMode: 'manual',
      providerId: idSlow,
      externalSignal: ac.signal
    });
    assert.equal(cancelRes.cancelled, true);
    assert.equal(cancelRes.checkpointSaved, true);
    checkpointId = cancelRes.runId;

    const cps = memoryStore.listCheckpoints();
    assert.ok(cps.some(c => c.runId === checkpointId));

    // 3. Resume checkpoint cleanly using fallback reliable provider
    const resumeEvents = [];
    const resumed = await agent.resumeCheckpoint(checkpointId, {
      routingMode: 'manual',
      providerId: idOk,
      emit: (ev, data) => resumeEvents.push({ ev, data })
    });
    assert.ok(resumed.message.content.includes('Completed via ReliableFallback'));
    assert.equal(memoryStore.getCheckpoint(checkpointId), null, 'Completed resume clears checkpoint');

    await slowSrv.close();
    try { vault.deleteProvider(idSlow); } catch {}
  } finally {
    await srv429.close();
    await srvOk.close();
    if (checkpointId) memoryStore.deleteCheckpoint(checkpointId);
    if (createdConvId) memoryStore.deleteConversation(createdConvId);
    try { vault.deleteProvider(idFail); } catch {}
    try { vault.deleteProvider(idOk); } catch {}
    if (prevRouterRaw !== null) fs.writeFileSync(routerStatePath, prevRouterRaw);
    else if (fs.existsSync(routerStatePath)) fs.unlinkSync(routerStatePath);
  }
});

test('Research HTTP router endpoints expose runtimes, router config/plan/stats, and checkpoints', async () => {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    handleResearchRoute(req, res, url, { serverPort: 3000 });
  });

  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const rtRes = await fetch(`${base}/api/research/runtimes`).then(r => r.json());
    assert.equal(rtRes.ok, true);
    assert.ok(Array.isArray(rtRes.runtimes));
    assert.ok(rtRes.runtimes.some(r => r.id === 'codex'));
    assert.ok(rtRes.runtimes.some(r => r.id === 'antigravity'));

    const cfgRes = await fetch(`${base}/api/research/router/config`).then(r => r.json());
    assert.equal(cfgRes.ok, true);
    assert.ok(cfgRes.config.mode);

    const planRes = await fetch(`${base}/api/research/router/plan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workload: 'quant_research', mode: 'free_first' })
    }).then(r => r.json());
    assert.equal(planRes.ok, true);
    assert.ok(Array.isArray(planRes.ranked));
    assert.ok(Array.isArray(planRes.excluded));

    const statsRes = await fetch(`${base}/api/research/router/stats`).then(r => r.json());
    assert.equal(statsRes.ok, true);
    assert.ok(Array.isArray(statsRes.stats.providers));

    const cpRes = await fetch(`${base}/api/research/checkpoints`).then(r => r.json());
    assert.equal(cpRes.ok, true);
    assert.ok(Array.isArray(cpRes.checkpoints));
  } finally {
    await new Promise(r => server.close(r));
  }
});
