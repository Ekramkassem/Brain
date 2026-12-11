'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
const { loadConfig } = require('../config.cjs');
const { startHttpServer } = require('../server.cjs');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const BRAIN_URL = process.env.BRAIN_BASE_URL || `http://127.0.0.1:${process.env.BRAIN_PORT || process.env.PORT || '3000'}`;

function parseToolPayload(result) {
  assert.ok(result && Array.isArray(result.content) && result.content.length > 0, 'Tool result must have content');
  const txt = result.content[0].text;
  const parsed = JSON.parse(txt);
  if (result.structuredContent) {
    assert.deepEqual(parsed, result.structuredContent);
  }
  return { parsed, chars: txt.length };
}

test('Config security guardrails enforce remote auth policy', () => {
  assert.throws(
    () => loadConfig({ transport: 'http', httpHost: '0.0.0.0', allowRemote: false }, {}),
    /Refusing to bind MCP HTTP server/
  );
  assert.throws(
    () => loadConfig({ transport: 'http', httpHost: '0.0.0.0', allowRemote: true, authToken: 'short' }, {}),
    /at least 24 characters/
  );
  const validRemote = loadConfig({
    transport: 'http',
    httpHost: '0.0.0.0',
    allowRemote: true,
    authToken: '0123456789abcdef0123456789abcdef'
  }, {});
  assert.equal(validRemote.allowRemote, true);
  assert.equal(validRemote.transport, 'http');
});

test('STDIO transport: all 17 tools, real BRAIN integration, quant checks, confirmation gate, and async jobs', async t => {
  const client = new Client({ name: 'brain-mcp-test-client', version: '1.0.0' });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(REPO_ROOT, 'mcp', 'index.cjs'), '--transport', 'stdio', '--brain-url', BRAIN_URL],
    cwd: REPO_ROOT,
    env: { ...process.env, BRAIN_BASE_URL: BRAIN_URL }
  });

  await client.connect(transport);
  t.after(async () => {
    await client.close().catch(() => {});
  });

  // 1. Verify all 17 tools are registered with concise descriptions
  const listed = await client.listTools();
  const names = new Set(listed.tools.map(x => x.name));
  const expectedTools = [
    'brain_get_status',
    'brain_list_sessions',
    'brain_get_session',
    'brain_get_signal_catalog',
    'brain_inspect_bar',
    'brain_analyze_orderflow',
    'brain_get_chart_data',
    'brain_run_backtest',
    'brain_test_custom_strategy',
    'brain_discover_signal_combinations',
    'brain_optimize_strategy',
    'brain_compare_results',
    'brain_get_research_report',
    'brain_export_report',
    'brain_get_databento_status',
    'brain_get_job_status',
    'brain_cancel_job'
  ];
  for (const name of expectedTools) {
    assert.ok(names.has(name), `Missing expected MCP tool: ${name}`);
  }
  for (const tool of listed.tools) {
    assert.ok((tool.description || '').length <= 260, `Tool ${tool.name} description too verbose for 32K local LLM`);
  }

  // 2. brain_get_status
  const statusRes = parseToolPayload(await client.callTool({ name: 'brain_get_status', arguments: {} }));
  assert.equal(statusRes.parsed.ok, true);
  assert.equal(statusRes.parsed.backend.ok, true);
  assert.equal(statusRes.parsed.mcp.liveOrderExecutionEnabled, false);
  assert.ok(statusRes.parsed.sessionsCount >= 1, 'Expected at least 1 historical session');

  // 3. brain_list_sessions
  const sessListRes = parseToolPayload(await client.callTool({
    name: 'brain_list_sessions',
    arguments: { page: 0, pageSize: 10, onlyCached: true }
  }));
  assert.equal(sessListRes.parsed.ok, true);
  assert.ok(sessListRes.parsed.sessions.length >= 1);
  const sampleDate = sessListRes.parsed.sessions[0].date;

  // 4. brain_get_session
  const sessRes = parseToolPayload(await client.callTool({
    name: 'brain_get_session',
    arguments: { date: sampleDate, includeFills: true, fillsPageSize: 5 }
  }));
  assert.equal(sessRes.parsed.ok, true);
  assert.equal(sessRes.parsed.session.date, sampleDate);
  assert.ok(sessRes.parsed.session.bars > 10);
  assert.ok(sessRes.chars < 24000, 'Session summary must remain compact');

  // 5. brain_get_signal_catalog
  const catRes = parseToolPayload(await client.callTool({
    name: 'brain_get_signal_catalog',
    arguments: { category: 'all', includeIndicatorSchema: true, schemaLimit: 10 }
  }));
  assert.equal(catRes.parsed.ok, true);
  assert.ok(catRes.parsed.triggers.length >= 15);
  assert.ok(catRes.parsed.contexts.length >= 30);
  assert.ok(catRes.parsed.zones.length >= 5);
  assert.ok(catRes.parsed.indicatorSchema.brainParamsCount > 50);

  // 6. brain_inspect_bar
  const barRes = parseToolPayload(await client.callTool({
    name: 'brain_inspect_bar',
    arguments: { date: sampleDate, localIndex: 50, includeFootprintLevels: true }
  }));
  assert.equal(barRes.parsed.ok, true);
  assert.equal(barRes.parsed.bar.date, sampleDate);
  assert.ok(barRes.parsed.bar.ohlc);
  assert.ok(barRes.parsed.footprint);

  // 7. brain_analyze_orderflow
  const ofRes = parseToolPayload(await client.callTool({
    name: 'brain_analyze_orderflow',
    arguments: { date: sampleDate, lastNBars: 100, topN: 5 }
  }));
  assert.equal(ofRes.parsed.ok, true);
  assert.equal(ofRes.parsed.analysis.window.analyzedBars, 100);
  assert.ok(ofRes.parsed.analysis.topExtremeDeltaBars.length <= 5);

  // 8. brain_get_chart_data (paginated + custom signal evaluation)
  const chartRes = parseToolPayload(await client.callTool({
    name: 'brain_get_chart_data',
    arguments: {
      date: sampleDate,
      startIndex: 20,
      limit: 25,
      includeFootprintPoc: true,
      signalDefs: [{
        id: 'test_sig_1',
        label: 'Fast Tape Test',
        triggerMode: 'any',
        include: ['Fast tape'],
        stop: 12,
        target: 22
      }]
    }
  }));
  assert.equal(chartRes.parsed.ok, true);
  assert.equal(chartRes.parsed.returned, 25);
  assert.ok(chartRes.parsed.customSignals.matches.test_sig_1);

  // 9. brain_run_backtest (detail mode + friction sensitivity + IS/OOS split)
  const btRes = parseToolPayload(await client.callTool({
    name: 'brain_run_backtest',
    arguments: {
      mode: 'detail',
      comboId: 'All accepted',
      stop: 12,
      target: 22,
      horizon: '15m',
      extraSlippageTicks: 1,
      commissionPerRoundTurnUsd: 6.0,
      includeTrades: true,
      tradesPage: 0,
      tradesPageSize: 5
    }
  }));
  assert.equal(btRes.parsed.ok, true);
  assert.ok(btRes.parsed.quant.summary.trades > 0);
  assert.ok(btRes.parsed.quant.frictionAdjusted, 'Expected friction-adjusted metrics');
  assert.ok(btRes.parsed.quant.frictionAdjusted.netPts < btRes.parsed.quant.summary.netPts, 'Extra slippage/commission must reduce netPts');
  assert.ok(Array.isArray(btRes.parsed.quant.split.trainDays));
  assert.ok(Array.isArray(btRes.parsed.quant.diagnostics.lookAheadNotes));
  assert.ok(btRes.parsed.trades.items.length <= 5);

  // 10. brain_test_custom_strategy
  const customRes = parseToolPayload(await client.callTool({
    name: 'brain_test_custom_strategy',
    arguments: {
      name: 'Fast Tape + Agreeing Delta',
      triggerMode: 'any',
      include: ['Fast tape', 'Agreeing delta'],
      horizon: '15m',
      slTpMode: 'custom',
      customStop: 14,
      customTarget: 26,
      extraSlippageTicks: 1
    }
  }));
  assert.equal(customRes.parsed.ok, true);
  assert.equal(customRes.parsed.strategy.name, 'Fast Tape + Agreeing Delta');
  assert.ok(Array.isArray(customRes.parsed.riskComparison));

  // 11. brain_discover_signal_combinations
  const discRes = parseToolPayload(await client.callTool({
    name: 'brain_discover_signal_combinations',
    arguments: { mode: 'recommend', horizon: '15m', minTrades: 15, minPf: 1.1, limit: 6 }
  }));
  assert.equal(discRes.parsed.ok, true);
  assert.ok(discRes.parsed.items.length <= 6);
  assert.ok(discRes.parsed.overfittingWarning);

  // 12. brain_optimize_strategy
  const optRes = parseToolPayload(await client.callTool({
    name: 'brain_optimize_strategy',
    arguments: {
      triggerMode: 'any',
      include: ['Fast tape'],
      horizon: '15m',
      minTrades: 15,
      includeSlTpAndRiskGrid: false
    }
  }));
  assert.equal(optRes.parsed.ok, true);
  assert.ok(Array.isArray(optRes.parsed.suggestedAddOns));
  assert.ok(optRes.parsed.overfittingCaution);

  // 13. brain_compare_results
  const cmpRes = parseToolPayload(await client.callTool({
    name: 'brain_compare_results',
    arguments: {
      strategies: [
        { name: 'Base 12/22', kind: 'combo', comboId: 'All accepted', stop: 12, target: 22 },
        { name: 'Fast Tape 14/26', kind: 'custom', triggerMode: 'any', include: ['Fast tape'], stop: 14, target: 26 }
      ],
      extraSlippageTicks: 1,
      rankBy: 'expectancyPts'
    }
  }));
  assert.equal(cmpRes.parsed.ok, true);
  assert.equal(cmpRes.parsed.comparedCount, 2);
  assert.ok(cmpRes.parsed.leader);

  // 14. brain_get_research_report
  const repRes = parseToolPayload(await client.callTool({
    name: 'brain_get_research_report',
    arguments: { topCombosLimit: 5, includeSignalSamples: false }
  }));
  assert.equal(repRes.parsed.ok, true);
  assert.ok(repRes.parsed.datasetSummary.sessionsCount >= 1);

  // 15. brain_export_report confirmation gate (dry-run without confirm:true)
  const expDryRes = parseToolPayload(await client.callTool({
    name: 'brain_export_report',
    arguments: { date: sampleDate, confirm: false }
  }));
  assert.equal(expDryRes.parsed.ok, true);
  assert.equal(expDryRes.parsed.dryRun, true);
  assert.equal(expDryRes.parsed.confirmationRequired, true);

  // 16. brain_get_databento_status (secret-safe, no paid downloads)
  const dbRes = parseToolPayload(await client.callTool({
    name: 'brain_get_databento_status',
    arguments: {}
  }));
  assert.equal(dbRes.parsed.ok, true);
  assert.equal(dbRes.parsed.localImporterAvailable, true);
  assert.equal(dbRes.parsed.paidRemoteDownloads.supported, false);

  // 17. Async job lifecycle (enqueue -> poll -> completed)
  const asyncStart = parseToolPayload(await client.callTool({
    name: 'brain_run_backtest',
    arguments: { mode: 'detail', comboId: 'All accepted', stop: 12, target: 22, async: true }
  }));
  assert.equal(asyncStart.parsed.ok, true);
  assert.equal(asyncStart.parsed.async, true);
  const jobId = asyncStart.parsed.jobId;
  assert.ok(jobId);

  let finalJob = null;
  for (let attempt = 0; attempt < 40; attempt++) {
    const poll = parseToolPayload(await client.callTool({
      name: 'brain_get_job_status',
      arguments: { jobId, includeResult: true }
    }));
    if (poll.parsed.status === 'completed' || poll.parsed.status === 'failed') {
      finalJob = poll.parsed;
      break;
    }
    await new Promise(r => setTimeout(r, 100));
  }
  assert.ok(finalJob, 'Async job did not complete in time');
  assert.equal(finalJob.status, 'completed');
  assert.ok(finalJob.result.quant.summary.trades > 0);

  // Cancel already-completed job returns clean structured response
  const cancelRes = parseToolPayload(await client.callTool({
    name: 'brain_cancel_job',
    arguments: { jobId }
  }));
  assert.equal(cancelRes.parsed.ok, false);
  assert.equal(cancelRes.parsed.status, 'completed');

  // Strict input validation check (invalid date format rejected)
  const badDateCall = await client.callTool({
    name: 'brain_get_session',
    arguments: { date: 'not-a-date' }
  });
  assert.equal(badDateCall.isError, true, 'Invalid date must be rejected by Zod schema');
});

test('Streamable HTTP transport: Bearer auth enforcement, health endpoint, and MCP tool execution', async t => {
  const token = 'test-bearer-token-for-brain-mcp-32-chars';
  const cfg = loadConfig({
    transport: 'http',
    brainUrl: BRAIN_URL,
    httpHost: '127.0.0.1',
    httpPort: 0, // ephemeral OS-assigned port for test isolation
    httpPath: '/mcp',
    authToken: token
  }, {});
  // Override ephemeral port cleanly (loadConfig clamps min 1, so set 0 directly for test)
  cfg.httpPort = 0;

  const httpSrv = await startHttpServer(cfg);
  t.after(async () => {
    await httpSrv.close();
  });

  // 1. Health endpoint works
  const healthResp = await fetch(`http://127.0.0.1:${httpSrv.port}/health`);
  assert.equal(healthResp.status, 200);
  const healthJson = await healthResp.json();
  assert.equal(healthJson.ok, true);
  assert.equal(healthJson.server, 'brain-mcp');

  // 2. Unauthenticated MCP POST is rejected with 401
  const unauthResp = await fetch(httpSrv.endpointUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })
  });
  assert.equal(unauthResp.status, 401);

  // 3. Authenticated Streamable HTTP client connects and executes brain_get_status
  const httpClient = new Client({ name: 'brain-mcp-http-test', version: '1.0.0' });
  const httpTransport = new StreamableHTTPClientTransport(new URL(httpSrv.endpointUrl), {
    requestInit: {
      headers: {
        Authorization: `Bearer ${token}`
      }
    }
  });
  await httpClient.connect(httpTransport);
  t.after(async () => {
    await httpClient.close().catch(() => {});
  });

  const tools = await httpClient.listTools();
  assert.equal(tools.tools.length, 17);

  const statusRes = parseToolPayload(await httpClient.callTool({ name: 'brain_get_status', arguments: {} }));
  assert.equal(statusRes.parsed.ok, true);
  assert.equal(statusRes.parsed.backend.ok, true);
});
