'use strict';

const crypto = require('node:crypto');
const { ProviderVault } = require('./vault.cjs');
const { ResearchMemoryStore } = require('./memory.cjs');
const { BrainMcpBridge } = require('./mcp-bridge.cjs');
const { GatewayMcpBridge, ResearchToolBridge } = require('./gateway-bridge.cjs');
const { discoverModels, testConnection } = require('./providers.cjs');
const {
  listSkills,
  getSkill,
  selectSkillsForTask,
  getSkillsConfig,
  updateSkillsConfig,
  createOrUpdateSkill,
  toggleSkill,
  approveSkill,
  deleteSkill,
  getSkillUsageReport,
  getSkillRetrievalManifest
} = require('./skills-loader.cjs');
const {
  browseGitHubRepo,
  importFromGitHub,
  checkGitHubUpdate,
  applyGitHubUpdate,
  importFromLocal
} = require('./skills-importer.cjs');
const { RESEARCH_MODES, ResearchAgentRuntime } = require('./agent.cjs');
const { ModelRouter } = require('./router.cjs');
const { probeAllRuntimes, probeRuntime } = require('./runtimes.cjs');

let singleton = null;

function getResearchServices(serverPort = 3000) {
  const brainBaseUrl = `http://127.0.0.1:${serverPort}`;
  if (!singleton) {
    const vault = new ProviderVault();
    const memoryStore = new ResearchMemoryStore();
    const brainMcpBridge = new BrainMcpBridge({ brainBaseUrl });
    const gatewayBridge = new GatewayMcpBridge();
    const router = new ModelRouter({ vault });
    gatewayBridge.setEnabled(router.getConfig().gatewayEnabled);
    const mcpBridge = new ResearchToolBridge({ brainBridge: brainMcpBridge, gatewayBridge });
    const agent = new ResearchAgentRuntime({ vault, memoryStore, mcpBridge, router });
    singleton = { vault, memoryStore, brainMcpBridge, gatewayBridge, mcpBridge, router, agent };
  } else {
    singleton.brainMcpBridge.setBrainBaseUrl(brainBaseUrl);
    singleton.gatewayBridge.setEnabled(singleton.router.getConfig().gatewayEnabled);
  }
  return singleton;
}

async function shutdownResearchBridge() {
  if (singleton?.mcpBridge) {
    await singleton.mcpBridge.close().catch(() => {});
  }
}

function timingSafeTokenEquals(a, b) {
  const ba = Buffer.from(String(a || ''), 'utf8');
  const bb = Buffer.from(String(b || ''), 'utf8');
  if (ba.length === 0 || ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

/**
 * Optional Bearer authentication for `/api/research/*` routes.
 * When `BRAIN_RESEARCH_AUTH_TOKEN` is configured on the Windows backend,
 * every `/api/research/*` request must present a matching Bearer token.
 */
function checkResearchAuth(req) {
  const required = String(process.env.BRAIN_RESEARCH_AUTH_TOKEN || '').trim();
  if (!required) return { ok: true, authEnabled: false };

  const header = String(req.headers['authorization'] || '').trim();
  const match = header.match(/^Bearer\s+(.+)$/i);
  const supplied = match ? match[1].trim() : String(req.headers['x-brain-research-token'] || '').trim();

  if (!supplied || !timingSafeTokenEquals(supplied, required)) {
    return { ok: false, authEnabled: true };
  }
  return { ok: true, authEnabled: true };
}

function writeJson(res, status, obj, { authEnabled = false } = {}) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  };
  if (!authEnabled) {
    headers['Access-Control-Allow-Origin'] = '*';
  }
  res.writeHead(status, headers);
  res.end(JSON.stringify(obj));
}

function readJsonBody(req, maxBytes = 1024 * 512) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', chunk => {
      size += chunk.length;
      if (size > maxBytes) {
        req.destroy();
        reject(Object.assign(new Error('Request payload too large'), { status: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error('Invalid JSON body'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function writeSseEvent(res, eventName, payload) {
  if (res.writableEnded || res.destroyed) return;
  res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
}

/**
 * Handles all `/api/research/*` routes on the BRAIN backend.
 * Returns `true` if the route was handled, `false` otherwise.
 */
async function handleResearchRoute(req, res, url, { serverPort = 3000 } = {}) {
  if (!url.pathname.startsWith('/api/research')) return false;

  const auth = checkResearchAuth(req);
  if (!auth.ok) {
    writeJson(res, 401, {
      ok: false,
      authRequired: true,
      error: 'Authentication required. Supply Authorization: Bearer <BRAIN_RESEARCH_AUTH_TOKEN>.'
    }, { authEnabled: true });
    return true;
  }

  const { vault, memoryStore, mcpBridge, gatewayBridge, router, agent } = getResearchServices(serverPort);
  const subPath = url.pathname.slice('/api/research'.length) || '/';
  const method = req.method || 'GET';

  try {
    // 1. GET /api/research/status
    if (subPath === '/status' && method === 'GET') {
      await mcpBridge.ensureConnected().catch(() => {});
      const providers = vault.listPublic();
      const activeProvider = providers.providers.find(p => p.id === providers.activeId) || null;
      writeJson(res, 200, {
        ok: true,
        authEnabled: auth.authEnabled,
        mcp: mcpBridge.getStatus(),
        activeProvider,
        router: router.getConfig(),
        modes: Object.values(RESEARCH_MODES).map(m => ({
          id: m.id,
          label: m.label,
          shortLabel: m.shortLabel,
          workload: m.workload || 'quant_research'
        })),
        skills: listSkills({ includeContent: false }).map(s => ({
          id: s.id,
          title: s.title,
          category: s.category,
          version: s.version,
          approved: s.approved,
          enabled: s.enabled,
          trustLevel: s.trustLevel,
          approxTokens: s.approxTokens
        })),
        skillsConfig: getSkillsConfig(),
        counts: {
          conversations: memoryStore.conversations.length,
          experiments: memoryStore.experiments.length,
          hypotheses: memoryStore.hypotheses.length,
          reports: memoryStore.reports.length,
          checkpoints: memoryStore.listCheckpoints().length,
          activeRuns: agent.getActiveRuns().length
        }
      }, { authEnabled: auth.authEnabled });
      return true;
    }

    // 2. GET /api/research/tools
    if (subPath === '/tools' && method === 'GET') {
      const tools = await mcpBridge.listTools();
      writeJson(res, 200, { ok: true, count: tools.length, tools }, { authEnabled: auth.authEnabled });
      return true;
    }

    // 3. Skills Management, Dynamic Selection, Config, Approval & Import Routes
    if (subPath === '/skills' && method === 'GET') {
      const skills = listSkills({ includeContent: false });
      const config = getSkillsConfig();
      const usage = getSkillUsageReport(40);
      writeJson(res, 200, {
        ok: true,
        skills,
        config,
        usage,
        pendingApprovalCount: skills.filter(s => !s.approved).length
      }, { authEnabled: auth.authEnabled });
      return true;
    }

    if (subPath === '/skills' && method === 'POST') {
      const body = await readJsonBody(req);
      const skill = createOrUpdateSkill(body);
      writeJson(res, 200, { ok: true, skill }, { authEnabled: auth.authEnabled });
      return true;
    }

    if (subPath === '/skills/config' && method === 'POST') {
      const body = await readJsonBody(req);
      const config = updateSkillsConfig(body);
      writeJson(res, 200, { ok: true, config }, { authEnabled: auth.authEnabled });
      return true;
    }

    if (subPath === '/skills/usage' && method === 'GET') {
      const limit = Number(url.searchParams.get('limit') || 50);
      writeJson(res, 200, { ok: true, usage: getSkillUsageReport(limit) }, { authEnabled: auth.authEnabled });
      return true;
    }

    if (subPath === '/skills/manifest' && method === 'GET') {
      writeJson(res, 200, { ok: true, manifest: getSkillRetrievalManifest() }, { authEnabled: auth.authEnabled });
      return true;
    }

    if (subPath === '/skills/preview-selection' && method === 'POST') {
      const body = await readJsonBody(req);
      const modeDef = RESEARCH_MODES[body.mode] || RESEARCH_MODES.orderflow;
      const sel = selectSkillsForTask({
        message: body.message || '',
        mode: modeDef.id,
        workload: body.workload || modeDef.workload || 'quant_research',
        contextWindow: Number(body.contextWindow) || 32768,
        maxTokens: body.maxTokens != null ? Number(body.maxTokens) : null,
        manualSkillIds: Array.isArray(body.manualSkillIds) ? body.manualSkillIds : null,
        autoSelect: body.autoSelect !== undefined ? Boolean(body.autoSelect) : null
      });
      writeJson(res, 200, {
        ok: true,
        selected: sel.selected.map(s => ({
          id: s.id,
          title: s.title,
          category: s.category,
          version: s.version,
          trustLevel: s.trustLevel,
          selectedTokens: s.selectedTokens,
          score: s.score,
          selectionReasons: s.selectionReasons,
          dependencies: s.dependencies
        })),
        droppedByBudget: sel.droppedByBudget,
        excluded: sel.excluded,
        dependencyIssues: sel.dependencyIssues,
        budget: sel.budget
      }, { authEnabled: auth.authEnabled });
      return true;
    }

    if (subPath === '/skills/import/github/browse' && method === 'POST') {
      const body = await readJsonBody(req);
      const out = await browseGitHubRepo({ url: body.url, ref: body.ref || null });
      writeJson(res, 200, out, { authEnabled: auth.authEnabled });
      return true;
    }

    if (subPath === '/skills/import/github' && method === 'POST') {
      const body = await readJsonBody(req);
      const out = await importFromGitHub({
        url: body.url,
        ref: body.ref || null,
        skillPaths: Array.isArray(body.skillPaths) ? body.skillPaths : []
      });
      writeJson(res, 200, out, { authEnabled: auth.authEnabled });
      return true;
    }

    if (subPath === '/skills/import/local' && method === 'POST') {
      const body = await readJsonBody(req);
      const out = importFromLocal(body);
      writeJson(res, 200, out, { authEnabled: auth.authEnabled });
      return true;
    }

    const skillImportUpdateCheckMatch = subPath.match(/^\/skills\/import\/([^/]+)\/check-update$/);
    if (skillImportUpdateCheckMatch && method === 'POST') {
      const out = await checkGitHubUpdate(decodeURIComponent(skillImportUpdateCheckMatch[1]));
      writeJson(res, 200, out, { authEnabled: auth.authEnabled });
      return true;
    }

    const skillImportUpdateApplyMatch = subPath.match(/^\/skills\/import\/([^/]+)\/update$/);
    if (skillImportUpdateApplyMatch && method === 'POST') {
      const out = await applyGitHubUpdate(decodeURIComponent(skillImportUpdateApplyMatch[1]));
      writeJson(res, 200, out, { authEnabled: auth.authEnabled });
      return true;
    }

    const skillToggleMatch = subPath.match(/^\/skills\/([^/]+)\/toggle$/);
    if (skillToggleMatch && method === 'POST') {
      const body = await readJsonBody(req);
      const skill = toggleSkill(decodeURIComponent(skillToggleMatch[1]), Boolean(body.enabled));
      writeJson(res, 200, { ok: true, skill }, { authEnabled: auth.authEnabled });
      return true;
    }

    const skillApproveMatch = subPath.match(/^\/skills\/([^/]+)\/approve$/);
    if (skillApproveMatch && method === 'POST') {
      const body = await readJsonBody(req);
      const skill = approveSkill(decodeURIComponent(skillApproveMatch[1]), {
        enable: body.enable !== false
      });
      writeJson(res, 200, { ok: true, skill }, { authEnabled: auth.authEnabled });
      return true;
    }

    const skillItemMatch = subPath.match(/^\/skills\/([^/]+)$/);
    if (skillItemMatch) {
      const sid = decodeURIComponent(skillItemMatch[1]);
      if (method === 'GET') {
        const skill = getSkill(sid);
        if (!skill) {
          writeJson(res, 404, { ok: false, error: `Skill "${sid}" not found.` }, { authEnabled: auth.authEnabled });
          return true;
        }
        writeJson(res, 200, { ok: true, skill }, { authEnabled: auth.authEnabled });
        return true;
      }
      if (method === 'DELETE') {
        const deleted = deleteSkill(sid);
        writeJson(res, 200, { ok: true, deleted }, { authEnabled: auth.authEnabled });
        return true;
      }
    }

    // 4. Providers CRUD + Test + Model Discovery
    if (subPath === '/providers' && method === 'GET') {
      writeJson(res, 200, { ok: true, ...vault.listPublic() }, { authEnabled: auth.authEnabled });
      return true;
    }

    if (subPath === '/providers' && method === 'POST') {
      const body = await readJsonBody(req);
      const out = vault.upsertProvider(body);
      writeJson(res, 200, { ok: true, ...out }, { authEnabled: auth.authEnabled });
      return true;
    }

    if (subPath === '/providers/active' && method === 'POST') {
      const body = await readJsonBody(req);
      const state = vault.setActive(body.id);
      writeJson(res, 200, { ok: true, ...state }, { authEnabled: auth.authEnabled });
      return true;
    }

    if (subPath === '/providers/test' && method === 'POST') {
      const body = await readJsonBody(req);
      const resolved = vault.resolveForTest(body);
      const result = await testConnection(resolved);
      writeJson(res, 200, result, { authEnabled: auth.authEnabled });
      return true;
    }

    if (subPath === '/providers/models' && method === 'POST') {
      const body = await readJsonBody(req);
      const resolved = vault.resolveForTest(body);
      const result = await discoverModels(resolved);
      writeJson(res, 200, result, { authEnabled: auth.authEnabled });
      return true;
    }

    const delProvMatch = subPath.match(/^\/providers\/([^/]+)$/);
    if (delProvMatch && method === 'DELETE') {
      const state = vault.deleteProvider(decodeURIComponent(delProvMatch[1]));
      writeJson(res, 200, { ok: true, ...state }, { authEnabled: auth.authEnabled });
      return true;
    }

    // 5. Conversations
    if (subPath === '/conversations' && method === 'GET') {
      writeJson(res, 200, { ok: true, conversations: memoryStore.listConversations() }, { authEnabled: auth.authEnabled });
      return true;
    }

    if (subPath === '/conversations' && method === 'POST') {
      const body = await readJsonBody(req);
      const conv = memoryStore.createConversation(body);
      writeJson(res, 200, { ok: true, conversation: conv }, { authEnabled: auth.authEnabled });
      return true;
    }

    const convMatch = subPath.match(/^\/conversations\/([^/]+)$/);
    if (convMatch) {
      const cid = decodeURIComponent(convMatch[1]);
      if (method === 'GET') {
        const conv = memoryStore.getConversation(cid);
        if (!conv) {
          writeJson(res, 404, { ok: false, error: 'Conversation not found' }, { authEnabled: auth.authEnabled });
          return true;
        }
        writeJson(res, 200, { ok: true, conversation: conv }, { authEnabled: auth.authEnabled });
        return true;
      }
      if (method === 'DELETE') {
        const deleted = memoryStore.deleteConversation(cid);
        writeJson(res, 200, { ok: true, deleted }, { authEnabled: auth.authEnabled });
        return true;
      }
    }

    // 6. Streaming Chat Endpoint (POST /api/research/chat/stream -> SSE)
    if (subPath === '/chat/stream' && method === 'POST') {
      const body = await readJsonBody(req);

      const sseHeaders = {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no'
      };
      if (!auth.authEnabled) {
        sseHeaders['Access-Control-Allow-Origin'] = '*';
      }
      res.writeHead(200, sseHeaders);
      res.flushHeaders?.();

      const reqAbort = new AbortController();
      req.on('close', () => {
        if (!res.writableEnded) reqAbort.abort(new Error('Client closed SSE stream'));
      });

      const keepAlive = setInterval(() => {
        if (!res.writableEnded && !res.destroyed) res.write(': ping\n\n');
      }, 15_000);

      try {
        await agent.runChatTurn({
          conversationId: body.conversationId || null,
          message: body.message,
          mode: body.mode || 'orderflow',
          workload: body.workload || null,
          providerId: body.providerId || null,
          routingMode: body.routingMode || null,
          allowPaidFallback: body.allowPaidFallback !== undefined ? Boolean(body.allowPaidFallback) : null,
          allowRestrictedRuntime: body.allowRestrictedRuntime !== undefined ? Boolean(body.allowRestrictedRuntime) : null,
          skillIds: Array.isArray(body.skillIds) ? body.skillIds : null,
          autoSelectSkills: body.autoSelectSkills !== undefined ? Boolean(body.autoSelectSkills) : null,
          skillTokenBudget: body.skillTokenBudget != null ? Number(body.skillTokenBudget) : null,
          activeSessionDate: body.activeSessionDate || null,
          maxSteps: Number(body.maxSteps) || 8,
          externalSignal: reqAbort.signal,
          emit: (eventName, data) => writeSseEvent(res, eventName, data)
        });
      } catch (err) {
        writeSseEvent(res, 'error', { error: err.message || 'Chat execution failed' });
      } finally {
        clearInterval(keepAlive);
        if (!res.writableEnded) res.end();
      }
      return true;
    }

    // 6B. Resume Checkpointed Run (POST /api/research/runs/:runId/resume -> SSE)
    const resumeRunMatch = subPath.match(/^\/runs\/([^/]+)\/resume$/);
    if (resumeRunMatch && method === 'POST') {
      const runId = decodeURIComponent(resumeRunMatch[1]);
      const body = await readJsonBody(req);
      const sseHeaders = {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no'
      };
      if (!auth.authEnabled) sseHeaders['Access-Control-Allow-Origin'] = '*';
      res.writeHead(200, sseHeaders);
      res.flushHeaders?.();

      const reqAbort = new AbortController();
      req.on('close', () => {
        if (!res.writableEnded) reqAbort.abort(new Error('Client closed SSE stream'));
      });
      const keepAlive = setInterval(() => {
        if (!res.writableEnded && !res.destroyed) res.write(': ping\n\n');
      }, 15_000);

      try {
        await agent.resumeCheckpoint(runId, {
          providerId: body.providerId || null,
          routingMode: body.routingMode || null,
          allowPaidFallback: body.allowPaidFallback !== undefined ? Boolean(body.allowPaidFallback) : null,
          allowRestrictedRuntime: body.allowRestrictedRuntime !== undefined ? Boolean(body.allowRestrictedRuntime) : null,
          skillIds: Array.isArray(body.skillIds) ? body.skillIds : null,
          autoSelectSkills: body.autoSelectSkills !== undefined ? Boolean(body.autoSelectSkills) : null,
          skillTokenBudget: body.skillTokenBudget != null ? Number(body.skillTokenBudget) : null,
          externalSignal: reqAbort.signal,
          emit: (eventName, data) => writeSseEvent(res, eventName, data)
        });
      } catch (err) {
        writeSseEvent(res, 'error', { error: err.message || 'Checkpoint resume failed' });
      } finally {
        clearInterval(keepAlive);
        if (!res.writableEnded) res.end();
      }
      return true;
    }

    // 7. Native Agent Runtimes Detection & Probing
    if (subPath === '/runtimes' && method === 'GET') {
      const customPaths = {};
      for (const p of vault.listAllResolved()) {
        if (p.runtimeCommand) customPaths[p.type] = p.runtimeCommand;
      }
      const runtimes = await probeAllRuntimes(customPaths);
      writeJson(res, 200, { ok: true, runtimes }, { authEnabled: auth.authEnabled });
      return true;
    }

    if (subPath === '/runtimes/probe' && method === 'POST') {
      const body = await readJsonBody(req);
      if (body.runtimeId) {
        const rt = await probeRuntime(body.runtimeId, { customCommand: body.customCommand || '' });
        writeJson(res, 200, { ok: true, runtime: rt }, { authEnabled: auth.authEnabled });
      } else {
        const runtimes = await probeAllRuntimes(body.customPaths || {});
        writeJson(res, 200, { ok: true, runtimes }, { authEnabled: auth.authEnabled });
      }
      return true;
    }

    // 7B. Intelligent Model Router Config, Plan, Stats, Cooldowns & Benchmarks
    if (subPath === '/router/config' && method === 'GET') {
      writeJson(res, 200, { ok: true, config: router.getConfig() }, { authEnabled: auth.authEnabled });
      return true;
    }

    if (subPath === '/router/config' && method === 'POST') {
      const body = await readJsonBody(req);
      const config = router.updateConfig(body);
      gatewayBridge.setEnabled(config.gatewayEnabled);
      writeJson(res, 200, { ok: true, config, gateway: gatewayBridge.getStatus() }, { authEnabled: auth.authEnabled });
      return true;
    }

    if (subPath === '/gateway/status' && method === 'GET') {
      writeJson(res, 200, { ok: true, gateway: gatewayBridge.getStatus() }, { authEnabled: auth.authEnabled });
      return true;
    }

    if (subPath === '/router/stats' && method === 'GET') {
      writeJson(res, 200, { ok: true, stats: router.getStatsSnapshot() }, { authEnabled: auth.authEnabled });
      return true;
    }

    if (subPath === '/router/cooldown/clear' && method === 'POST') {
      const body = await readJsonBody(req);
      const stats = router.clearCooldown(body.providerId || null);
      writeJson(res, 200, { ok: true, stats }, { authEnabled: auth.authEnabled });
      return true;
    }

    if (subPath === '/router/plan' && method === 'POST') {
      const body = await readJsonBody(req);
      const runtimeStatusMap = await router.refreshRuntimeCache(false).catch(() => null);
      const plan = router.selectPlan({
        workload: body.workload || 'quant_research',
        mode: body.mode || null,
        manualProviderId: body.providerId || null,
        estimatedTokens: Number(body.estimatedTokens || 4000),
        allowPaidFallback: body.allowPaidFallback !== undefined ? Boolean(body.allowPaidFallback) : null,
        allowRestrictedRuntime: body.allowRestrictedRuntime !== undefined ? Boolean(body.allowRestrictedRuntime) : null,
        runtimeStatusMap
      });
      writeJson(res, 200, {
        ok: true,
        mode: plan.mode,
        workload: plan.workload,
        allowPaidFallback: plan.allowPaidFallback,
        allowRestrictedRuntime: plan.allowRestrictedRuntime,
        selected: plan.selected ? { id: plan.selected.id, name: plan.selected.name, modelId: plan.selected.modelId, billingModel: plan.selected.billingModel } : null,
        ranked: plan.ranked,
        excluded: plan.excluded
      }, { authEnabled: auth.authEnabled });
      return true;
    }

    if (subPath === '/router/benchmark' && method === 'POST') {
      const body = await readJsonBody(req);
      const results = await router.benchmarkProviders({ providerIds: body.providerIds || null });
      writeJson(res, 200, { ok: true, results, stats: router.getStatsSnapshot() }, { authEnabled: auth.authEnabled });
      return true;
    }

    // 7C. Resumable Checkpoints
    if (subPath === '/checkpoints' && method === 'GET') {
      writeJson(res, 200, { ok: true, checkpoints: memoryStore.listCheckpoints() }, { authEnabled: auth.authEnabled });
      return true;
    }

    const delCpMatch = subPath.match(/^\/checkpoints\/([^/]+)$/);
    if (delCpMatch && method === 'DELETE') {
      const deleted = memoryStore.deleteCheckpoint(decodeURIComponent(delCpMatch[1]));
      writeJson(res, 200, { ok: true, deleted }, { authEnabled: auth.authEnabled });
      return true;
    }

    // 7D. Active Runs & Job Cancellation
    const cancelRunMatch = subPath.match(/^\/runs\/([^/]+)\/cancel$/);
    if (cancelRunMatch && method === 'POST') {
      const result = await agent.cancelRun(decodeURIComponent(cancelRunMatch[1]));
      writeJson(res, 200, result, { authEnabled: auth.authEnabled });
      return true;
    }

    if (subPath === '/jobs' && method === 'GET') {
      writeJson(res, 200, {
        ok: true,
        activeRuns: agent.getActiveRuns(),
        jobs: mcpBridge.listTrackedJobs()
      }, { authEnabled: auth.authEnabled });
      return true;
    }

    const cancelJobMatch = subPath.match(/^\/jobs\/([^/]+)\/cancel$/);
    if (cancelJobMatch && method === 'POST') {
      const result = await mcpBridge.cancelJob(decodeURIComponent(cancelJobMatch[1]));
      writeJson(res, 200, { ok: true, result }, { authEnabled: auth.authEnabled });
      return true;
    }

    // 8. Experiments Memory
    if (subPath === '/experiments' && method === 'GET') {
      const search = url.searchParams.get('search') || '';
      const limit = Number(url.searchParams.get('limit') || 40);
      writeJson(res, 200, {
        ok: true,
        experiments: memoryStore.listExperiments({ search, limit })
      }, { authEnabled: auth.authEnabled });
      return true;
    }

    const delExpMatch = subPath.match(/^\/experiments\/([^/]+)$/);
    if (delExpMatch && method === 'DELETE') {
      const deleted = memoryStore.deleteExperiment(decodeURIComponent(delExpMatch[1]));
      writeJson(res, 200, { ok: true, deleted }, { authEnabled: auth.authEnabled });
      return true;
    }

    // 9. Hypotheses Tracker
    if (subPath === '/hypotheses' && method === 'GET') {
      writeJson(res, 200, { ok: true, hypotheses: memoryStore.listHypotheses() }, { authEnabled: auth.authEnabled });
      return true;
    }

    if (subPath === '/hypotheses' && method === 'POST') {
      const body = await readJsonBody(req);
      const hypothesis = memoryStore.upsertHypothesis(body);
      writeJson(res, 200, { ok: true, hypothesis }, { authEnabled: auth.authEnabled });
      return true;
    }

    const delHypMatch = subPath.match(/^\/hypotheses\/([^/]+)$/);
    if (delHypMatch && method === 'DELETE') {
      const deleted = memoryStore.deleteHypothesis(decodeURIComponent(delHypMatch[1]));
      writeJson(res, 200, { ok: true, deleted }, { authEnabled: auth.authEnabled });
      return true;
    }

    // 10. Persistent Reports
    if (subPath === '/reports' && method === 'GET') {
      writeJson(res, 200, { ok: true, reports: memoryStore.listReports() }, { authEnabled: auth.authEnabled });
      return true;
    }

    if (subPath === '/reports' && method === 'POST') {
      const body = await readJsonBody(req);
      const report = memoryStore.saveReport(body);
      writeJson(res, 200, { ok: true, report }, { authEnabled: auth.authEnabled });
      return true;
    }

    const delRepMatch = subPath.match(/^\/reports\/([^/]+)$/);
    if (delRepMatch && method === 'DELETE') {
      const deleted = memoryStore.deleteReport(decodeURIComponent(delRepMatch[1]));
      writeJson(res, 200, { ok: true, deleted }, { authEnabled: auth.authEnabled });
      return true;
    }

    writeJson(res, 404, { ok: false, error: `Unknown research API route: ${method} ${url.pathname}` }, { authEnabled: auth.authEnabled });
    return true;
  } catch (err) {
    const status = Number(err?.status) || 500;
    writeJson(res, status, { ok: false, error: err?.message || 'Internal research API error' }, { authEnabled: auth.authEnabled });
    return true;
  }
}

module.exports = {
  handleResearchRoute,
  getResearchServices,
  shutdownResearchBridge
};
