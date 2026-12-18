'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { RESEARCH_DIR, RUNTIME_PROVIDER_TYPES } = require('./vault.cjs');
const { checkWorkloadPolicy, probeAllRuntimes } = require('./runtimes.cjs');
const { streamModelTurn, testConnection, classifyProviderError } = require('./providers.cjs');

const ROUTER_STATE_FILE = path.join(RESEARCH_DIR, 'router-state.json');

const ROUTING_MODES = {
  subscription_first: {
    id: 'subscription_first',
    label: 'Subscription First',
    description: 'Prefer authorized subscriptions first, then local & free tiers; never silently switch to paid APIs.'
  },
  free_first: {
    id: 'free_first',
    label: 'Free & Local First',
    description: 'Prefer local open models & free API tiers first, then subscriptions.'
  },
  quality_first: {
    id: 'quality_first',
    label: 'Quality First',
    description: 'Prefer frontier reasoning & highest tool-calling reliability benchmark scores.'
  },
  speed_first: {
    id: 'speed_first',
    label: 'Speed First',
    description: 'Prefer lowest measured latency & fast-tier providers.'
  },
  cost_optimized: {
    id: 'cost_optimized',
    label: 'Cost Optimized',
    description: 'Prefer $0/local/subscription backends first, then lowest blended $/1M tokens.'
  },
  manual: {
    id: 'manual',
    label: 'Manual Selection',
    description: 'Strictly use the selected active provider without automatic switching.'
  }
};

const QUALITY_RANK = { frontier: 3, strong: 2, standard: 1 };
const SPEED_RANK = { fast: 3, medium: 2, slow: 1 };

function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonSafe(filePath, data) {
  fs.mkdirSync(RESEARCH_DIR, { recursive: true });
  const tmp = filePath + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, filePath);
}

class ModelRouter {
  constructor({ vault }) {
    this.vault = vault;
    this.state = this._load();
    this.runtimeCache = null;
    this.runtimeCacheAt = 0;
  }

  _load() {
    const def = {
      config: {
        mode: 'free_first',
        allowPaidFallback: false,
        allowRestrictedRuntime: false,
        gatewayEnabled: false,
        globalDailyCostLimitUsd: 5.0,
        globalDailyRequestLimit: 0,
        cooldownBaseMs: 30_000,
        maxRetries: 3
      },
      stats: {}
    };
    const raw = readJsonSafe(ROUTER_STATE_FILE, def);
    return {
      config: {
        ...def.config,
        ...(raw.config || {}),
        mode: ROUTING_MODES[raw?.config?.mode] ? raw.config.mode : def.config.mode,
        allowPaidFallback: Boolean(raw?.config?.allowPaidFallback),
        allowRestrictedRuntime: Boolean(raw?.config?.allowRestrictedRuntime),
        gatewayEnabled: Boolean(raw?.config?.gatewayEnabled)
      },
      stats: raw.stats && typeof raw.stats === 'object' ? raw.stats : {}
    };
  }

  _persist() {
    writeJsonSafe(ROUTER_STATE_FILE, this.state);
  }

  _ensureStat(providerId) {
    const day = todayKey();
    const cur = this.state.stats[providerId] || {
      providerId,
      totalRequests: 0,
      successCount: 0,
      errorCount: 0,
      rateLimitHits: 0,
      consecutiveErrors: 0,
      avgLatencyMs: null,
      lastLatencyMs: null,
      lastSuccessAt: null,
      lastErrorAt: null,
      lastError: null,
      cooldownUntil: 0,
      toolCallScore: null,
      toolCallModeDetected: null,
      benchmarkAt: null,
      dayKey: day,
      dailyRequests: 0,
      dailyPromptTokens: 0,
      dailyCompletionTokens: 0,
      dailyCostUsd: 0
    };
    if (cur.dayKey !== day) {
      cur.dayKey = day;
      cur.dailyRequests = 0;
      cur.dailyPromptTokens = 0;
      cur.dailyCompletionTokens = 0;
      cur.dailyCostUsd = 0;
    }
    this.state.stats[providerId] = cur;
    return cur;
  }

  getConfig() {
    return {
      ...this.state.config,
      modes: Object.values(ROUTING_MODES)
    };
  }

  updateConfig(input = {}) {
    const c = this.state.config;
    if (input.mode && ROUTING_MODES[input.mode]) c.mode = input.mode;
    if (input.allowPaidFallback !== undefined) c.allowPaidFallback = Boolean(input.allowPaidFallback);
    if (input.allowRestrictedRuntime !== undefined) c.allowRestrictedRuntime = Boolean(input.allowRestrictedRuntime);
    if (input.gatewayEnabled !== undefined) c.gatewayEnabled = Boolean(input.gatewayEnabled);
    if (input.globalDailyCostLimitUsd !== undefined) {
      c.globalDailyCostLimitUsd = Math.max(0, Number(input.globalDailyCostLimitUsd) || 0);
    }
    if (input.globalDailyRequestLimit !== undefined) {
      c.globalDailyRequestLimit = Math.max(0, Number(input.globalDailyRequestLimit) || 0);
    }
    if (input.maxRetries !== undefined) {
      c.maxRetries = Math.max(1, Math.min(6, Number(input.maxRetries) || 3));
    }
    this._persist();
    return this.getConfig();
  }

  async refreshRuntimeCache(force = false) {
    if (!force && this.runtimeCache && Date.now() - this.runtimeCacheAt < 30_000) {
      return this.runtimeCache;
    }
    const providers = this.vault.listAllResolved();
    const customPaths = {};
    for (const p of providers) {
      if (RUNTIME_PROVIDER_TYPES.has(p.type) && p.runtimeCommand) {
        customPaths[p.type] = p.runtimeCommand;
      }
    }
    const list = await probeAllRuntimes(customPaths);
    const map = {};
    for (const r of list) map[r.id] = r;
    this.runtimeCache = map;
    this.runtimeCacheAt = Date.now();
    return map;
  }

  getStatsSnapshot() {
    const now = Date.now();
    const day = todayKey();
    const providers = this.vault.listAllResolved();
    let totalDailyCost = 0;
    let totalDailyRequests = 0;

    const rows = providers.map(p => {
      const st = this._ensureStat(p.id);
      if (st.dayKey === day) {
        totalDailyCost += st.dailyCostUsd || 0;
        totalDailyRequests += st.dailyRequests || 0;
      }
      const cooldownRemainingMs = st.cooldownUntil > now ? (st.cooldownUntil - now) : 0;
      const successRatePct = st.totalRequests > 0
        ? Math.round((st.successCount / st.totalRequests) * 1000) / 10
        : null;
      return {
        providerId: p.id,
        name: p.name,
        type: p.type,
        modelId: p.modelId,
        billingModel: p.billingModel,
        allowedWorkloads: p.allowedWorkloads,
        paidFallbackApproved: Boolean(p.paidFallbackApproved),
        enabled: p.enabled !== false,
        totalRequests: st.totalRequests,
        successCount: st.successCount,
        errorCount: st.errorCount,
        successRatePct,
        rateLimitHits: st.rateLimitHits,
        avgLatencyMs: st.avgLatencyMs != null ? Math.round(st.avgLatencyMs) : null,
        lastLatencyMs: st.lastLatencyMs,
        toolCallScore: st.toolCallScore,
        toolCallModeDetected: st.toolCallModeDetected,
        benchmarkAt: st.benchmarkAt,
        dailyRequests: st.dailyRequests,
        dailyPromptTokens: st.dailyPromptTokens,
        dailyCompletionTokens: st.dailyCompletionTokens,
        dailyCostUsd: Math.round((st.dailyCostUsd || 0) * 10000) / 10000,
        cooldownRemainingMs,
        lastError: st.lastError,
        lastSuccessAt: st.lastSuccessAt
      };
    });

    return {
      dayKey: day,
      config: this.getConfig(),
      totals: {
        dailyRequests: totalDailyRequests,
        dailyCostUsd: Math.round(totalDailyCost * 10000) / 10000
      },
      providers: rows
    };
  }

  clearCooldown(providerId) {
    if (providerId) {
      const st = this._ensureStat(providerId);
      st.cooldownUntil = 0;
      st.consecutiveErrors = 0;
      st.lastError = null;
    } else {
      for (const k of Object.keys(this.state.stats)) {
        this.state.stats[k].cooldownUntil = 0;
        this.state.stats[k].consecutiveErrors = 0;
      }
    }
    this._persist();
    return this.getStatsSnapshot();
  }

  recordAttempt(provider, { ok, latencyMs = 0, promptTokens = 0, completionTokens = 0, rateLimited = false, error = null } = {}) {
    const st = this._ensureStat(provider.id);
    const now = Date.now();
    st.totalRequests += 1;
    st.dailyRequests += 1;
    st.dailyPromptTokens += Math.max(0, Math.round(promptTokens || 0));
    st.dailyCompletionTokens += Math.max(0, Math.round(completionTokens || 0));

    const pin = Number(provider.pricing?.inputPer1M || 0);
    const pout = Number(provider.pricing?.outputPer1M || 0);
    const callCost = ((promptTokens || 0) / 1_000_000) * pin + ((completionTokens || 0) / 1_000_000) * pout;
    st.dailyCostUsd = Math.round(((st.dailyCostUsd || 0) + callCost) * 1000000) / 1000000;

    if (latencyMs > 0) {
      st.lastLatencyMs = Math.round(latencyMs);
      st.avgLatencyMs = st.avgLatencyMs == null
        ? latencyMs
        : (st.avgLatencyMs * 0.7 + latencyMs * 0.3);
    }

    if (ok) {
      st.successCount += 1;
      st.consecutiveErrors = 0;
      st.cooldownUntil = 0;
      st.lastSuccessAt = now;
      st.lastError = null;
    } else {
      st.errorCount += 1;
      st.consecutiveErrors += 1;
      st.lastErrorAt = now;
      st.lastError = String(error || 'Request failed').slice(0, 260);
      if (rateLimited) st.rateLimitHits += 1;

      const baseMs = this.state.config.cooldownBaseMs || 30_000;
      const mult = Math.pow(2, Math.min(4, Math.max(0, st.consecutiveErrors - 1)));
      const backoffMs = rateLimited ? Math.min(600_000, baseMs * mult) : (st.consecutiveErrors >= 2 ? Math.min(300_000, baseMs * mult) : 0);
      if (backoffMs > 0) {
        st.cooldownUntil = now + backoffMs;
      }
    }

    this._persist();
    return st;
  }

  /**
   * Produces a ranked candidate list and explicit exclusion diagnostics for observability & execution.
   */
  selectPlan({
    workload = 'quant_research',
    mode = null,
    manualProviderId = null,
    estimatedTokens = 4000,
    allowPaidFallback = null,
    allowRestrictedRuntime = null,
    excludeIds = [],
    runtimeStatusMap = null
  } = {}) {
    const cfg = this.state.config;
    const effectiveMode = ROUTING_MODES[mode] ? mode : cfg.mode;
    const paidFallbackEnabled = allowPaidFallback !== null ? Boolean(allowPaidFallback) : Boolean(cfg.allowPaidFallback);
    const restrictedEnabled = allowRestrictedRuntime !== null ? Boolean(allowRestrictedRuntime) : Boolean(cfg.allowRestrictedRuntime);
    const excludeSet = new Set(excludeIds || []);
    const now = Date.now();
    const providers = this.vault.listAllResolved();
    const statsSnap = this.getStatsSnapshot();

    const eligible = [];
    const excluded = [];

    for (const p of providers) {
      const reasons = [];
      const st = this._ensureStat(p.id);
      const isExplicitManualTarget = effectiveMode === 'manual' && (manualProviderId ? p.id === manualProviderId : p.id === this.vault.state.activeId);

      if (excludeSet.has(p.id)) reasons.push('Already attempted in this run');
      if (p.enabled === false && !isExplicitManualTarget) reasons.push('Disabled in profile settings');
      if (effectiveMode === 'manual' && !isExplicitManualTarget) reasons.push('Manual mode pinned to another provider');

      // Workload authorization policy check
      const policy = checkWorkloadPolicy({
        runtimeId: p.type,
        billingModel: p.billingModel,
        allowedWorkloads: p.allowedWorkloads,
        workload,
        allowRestrictedOverride: restrictedEnabled
      });
      if (!policy.allowed) {
        reasons.push(policy.reason);
      }

      // No silent switch to metered paid APIs without explicit opt-in
      if (p.billingModel === 'metered_paid' && !isExplicitManualTarget) {
        const providerApproved = Boolean(p.paidFallbackApproved) || paidFallbackEnabled;
        if (!paidFallbackEnabled || !providerApproved) {
          reasons.push('Metered paid API excluded (silent paid fallback disabled; enable explicit Paid Fallback opt-in to allow)');
        }
      }

      // Context window check
      if (Number(p.contextWindow || 32768) < Number(estimatedTokens || 0)) {
        reasons.push(`Context window (${p.contextWindow}) smaller than estimated prompt (${estimatedTokens})`);
      }

      // Cooldown check
      if (st.cooldownUntil > now && !isExplicitManualTarget) {
        const secs = Math.ceil((st.cooldownUntil - now) / 1000);
        reasons.push(`Cooling down (${secs}s left after ${st.lastError || 'error'})`);
      }

      // Budget checks
      if (p.dailyRequestBudget > 0 && st.dailyRequests >= p.dailyRequestBudget) {
        reasons.push(`Daily request budget reached (${st.dailyRequests}/${p.dailyRequestBudget})`);
      }
      if (p.dailyCostBudgetUsd > 0 && st.dailyCostUsd >= p.dailyCostBudgetUsd) {
        reasons.push(`Daily cost budget reached ($${st.dailyCostUsd.toFixed(4)}/$${p.dailyCostBudgetUsd})`);
      }
      if (p.billingModel === 'metered_paid' && cfg.globalDailyCostLimitUsd > 0 && statsSnap.totals.dailyCostUsd >= cfg.globalDailyCostLimitUsd) {
        reasons.push(`Global daily paid cost cap reached ($${statsSnap.totals.dailyCostUsd.toFixed(4)}/$${cfg.globalDailyCostLimitUsd})`);
      }
      if (cfg.globalDailyRequestLimit > 0 && statsSnap.totals.dailyRequests >= cfg.globalDailyRequestLimit) {
        reasons.push(`Global daily request cap reached (${statsSnap.totals.dailyRequests}/${cfg.globalDailyRequestLimit})`);
      }

      // Credential / runtime installation readiness check
      if ((p.type === 'gemini' || p.type === 'openai' || p.type === 'anthropic' || p.type === 'claude_acp') && !p.apiKey) {
        reasons.push(`Missing API key (${p.apiKeyEnvVar || 'vault'})`);
      } else if (p.type === 'openai-compatible') {
        const base = String(p.baseUrl || '');
        const needsKey = /groq\.com|cerebras\.ai|openrouter\.ai/i.test(base);
        if (needsKey && !p.apiKey) {
          reasons.push(`Missing API key (${p.apiKeyEnvVar || 'vault'})`);
        }
      } else if (RUNTIME_PROVIDER_TYPES.has(p.type) && runtimeStatusMap && runtimeStatusMap[p.type]) {
        const rt = runtimeStatusMap[p.type];
        if (!rt.installed) {
          reasons.push(`${rt.name} CLI not installed locally`);
        } else if ((p.type === 'codex' || p.type === 'antigravity') && !rt.authenticated) {
          reasons.push(`${rt.name} is not signed in (${rt.loginCommand})`);
        }
      }

      if (reasons.length) {
        excluded.push({
          id: p.id,
          name: p.name,
          type: p.type,
          billingModel: p.billingModel,
          reasons
        });
      } else {
        eligible.push({ provider: p, stat: st });
      }
    }

    const scoreCandidate = ({ provider: p, stat: st }) => {
      const qRank = QUALITY_RANK[p.qualityTier] || 1;
      const sRank = SPEED_RANK[p.speedTier] || 1;
      const lat = st.avgLatencyMs != null ? st.avgLatencyMs : (sRank === 3 ? 600 : sRank === 2 ? 1500 : 3200);
      const toolScore = st.toolCallScore != null ? st.toolCallScore : (p.toolCallingMode === 'native' ? 85 : 65);
      const blendedCost = (Number(p.pricing?.inputPer1M || 0) + Number(p.pricing?.outputPer1M || 0) * 2);
      const activeBonus = (manualProviderId ? p.id === manualProviderId : p.id === this.vault.state.activeId) ? 10 : 0;

      if (effectiveMode === 'manual') {
        return p.id === (manualProviderId || this.vault.state.activeId) ? 1e9 : 0;
      }
      if (effectiveMode === 'subscription_first') {
        const tier = p.billingModel === 'subscription' ? 4000 : p.billingModel === 'local_free' ? 3000 : p.billingModel === 'free_tier' ? 2000 : 500;
        return tier + (p.priority || 50) + activeBonus + toolScore * 0.2;
      }
      if (effectiveMode === 'free_first') {
        const tier = p.billingModel === 'local_free' ? 4000 : p.billingModel === 'free_tier' ? 3500 : p.billingModel === 'subscription' ? 2500 : 400;
        return tier + (p.priority || 50) + activeBonus + toolScore * 0.25;
      }
      if (effectiveMode === 'quality_first') {
        const rel = st.totalRequests > 0 ? (st.successCount / st.totalRequests) * 100 : 80;
        return qRank * 1000 + toolScore * 10 + rel * 2 + (p.priority || 50);
      }
      if (effectiveMode === 'speed_first') {
        return sRank * 1000 - lat + (p.priority || 50) * 2;
      }
      if (effectiveMode === 'cost_optimized') {
        const isZeroCost = (p.billingModel === 'local_free' || p.billingModel === 'free_tier' || p.billingModel === 'subscription' || blendedCost === 0);
        if (isZeroCost) return 5000 + (p.priority || 50) + toolScore * 0.2;
        return Math.max(0, 2000 - blendedCost * 25) + (p.priority || 50);
      }
      return (p.priority || 50) + activeBonus;
    };

    eligible.sort((a, b) => scoreCandidate(b) - scoreCandidate(a));

    const ranked = eligible.map((entry, idx) => ({
      rank: idx + 1,
      id: entry.provider.id,
      name: entry.provider.name,
      type: entry.provider.type,
      modelId: entry.provider.modelId,
      billingModel: entry.provider.billingModel,
      allowedWorkloads: entry.provider.allowedWorkloads,
      contextWindow: entry.provider.contextWindow,
      toolCallScore: entry.stat.toolCallScore,
      avgLatencyMs: entry.stat.avgLatencyMs != null ? Math.round(entry.stat.avgLatencyMs) : null
    }));

    return {
      mode: effectiveMode,
      workload,
      allowPaidFallback: paidFallbackEnabled,
      allowRestrictedRuntime: restrictedEnabled,
      selected: eligible[0]?.provider || null,
      candidates: eligible.map(e => e.provider),
      ranked,
      excluded
    };
  }

  /**
   * Executes a tiny real tool-calling benchmark probe across specified/configured
   * providers and stores tool-call capability & latency metrics in router stats.
   */
  async benchmarkProviders({ providerIds = null, signal } = {}) {
    const all = this.vault.listAllResolved();
    const targets = Array.isArray(providerIds) && providerIds.length
      ? all.filter(p => providerIds.includes(p.id))
      : all.filter(p => p.enabled !== false);

    const probeTool = [{
      name: 'brain_get_status',
      description: 'Get live BRAIN engine status.',
      inputSchema: { type: 'object', properties: {} }
    }];

    const results = [];
    for (const p of targets) {
      if (signal?.aborted) break;
      const started = Date.now();
      if (RUNTIME_PROVIDER_TYPES.has(p.type)) {
        const conn = await testConnection(p, { signal }).catch(err => ({ ok: false, error: err.message }));
        const st = this._ensureStat(p.id);
        st.toolCallScore = conn.ok ? 90 : 0;
        st.toolCallModeDetected = conn.ok ? 'native-runtime' : 'unavailable';
        st.benchmarkAt = Date.now();
        if (conn.latencyMs) st.avgLatencyMs = conn.latencyMs;
        results.push({
          providerId: p.id,
          name: p.name,
          ok: conn.ok,
          latencyMs: conn.latencyMs || (Date.now() - started),
          toolCallScore: st.toolCallScore,
          modeDetected: st.toolCallModeDetected,
          note: conn.note || conn.error || ''
        });
        continue;
      }

      if ((p.type === 'gemini' || p.type === 'openai' || p.type === 'anthropic') && !p.apiKey) {
        results.push({
          providerId: p.id,
          name: p.name,
          ok: false,
          skipped: true,
          latencyMs: 0,
          toolCallScore: null,
          modeDetected: 'missing-key',
          note: `Skipped (${p.apiKeyEnvVar || 'API key'} not set)`
        });
        continue;
      }

      try {
        const turn = await streamModelTurn({
          provider: { ...p, maxOutputTokens: Math.min(256, Number(p.maxOutputTokens || 256)), temperature: 0 },
          systemPrompt: 'Call the `brain_get_status` tool right now. Do not answer from memory.',
          messages: [{ role: 'user', content: 'Check BRAIN status using the tool.' }],
          mcpTools: probeTool,
          allowedToolNames: new Set(['brain_get_status']),
          useNativeTools: p.toolCallingMode !== 'json-fallback',
          signal
        });
        const latencyMs = Date.now() - started;
        const called = Array.isArray(turn.toolCalls) && turn.toolCalls.some(c => c.name === 'brain_get_status');
        const score = called
          ? (turn.usedMode === 'native' ? 100 : 80)
          : 35;
        const st = this._ensureStat(p.id);
        st.toolCallScore = score;
        st.toolCallModeDetected = turn.usedMode || (called ? 'native' : 'text-only');
        st.benchmarkAt = Date.now();
        this.recordAttempt(p, { ok: true, latencyMs, promptTokens: 120, completionTokens: 40 });
        results.push({
          providerId: p.id,
          name: p.name,
          ok: true,
          latencyMs,
          toolCallScore: score,
          modeDetected: st.toolCallModeDetected,
          calledTool: called
        });
      } catch (err) {
        const latencyMs = Date.now() - started;
        const cls = classifyProviderError(err);
        const st = this._ensureStat(p.id);
        st.toolCallScore = 0;
        st.toolCallModeDetected = 'error';
        st.benchmarkAt = Date.now();
        this.recordAttempt(p, { ok: false, latencyMs, rateLimited: cls.isRateLimit, error: err.message });
        results.push({
          providerId: p.id,
          name: p.name,
          ok: false,
          latencyMs,
          toolCallScore: 0,
          modeDetected: 'error',
          error: err.message
        });
      }
    }

    this._persist();
    return results;
  }
}

module.exports = {
  ROUTING_MODES,
  ModelRouter
};
