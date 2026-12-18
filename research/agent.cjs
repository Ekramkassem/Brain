'use strict';

const crypto = require('node:crypto');
const { streamModelTurn, classifyProviderError } = require('./providers.cjs');
const { selectSkillsForTask, recordSkillUsage, resolveSkillContextSnapshot } = require('./skills-loader.cjs');
const { ModelRouter } = require('./router.cjs');
const { checkWorkloadPolicy } = require('./runtimes.cjs');

const RESEARCH_MODES = {
  orderflow: {
    id: 'orderflow',
    label: 'Order-Flow Analysis',
    shortLabel: 'Order-Flow',
    directive: 'Analyze NQ 40-Range tape, delta, CVD, footprint absorption, Speed of Tape, and Context Brain regimes using BRAIN tools. Cite exact session dates, bar localIndex values, and prices so key bars can be highlighted on the chart.'
  },
  patterns: {
    id: 'patterns',
    label: 'Historical Patterns',
    shortLabel: 'Patterns',
    directive: 'Discover recurring historical market patterns across sessions (regime transitions, exhaustion reversals, absorption clusters, VA defense). Inspect multiple sessions with paginated queries and verify statistical frequency with BRAIN tools.'
  },
  combinations: {
    id: 'combinations',
    label: 'Signal Combinations',
    shortLabel: 'Combos',
    directive: 'Discover and evaluate multi-signal confluences using brain_get_signal_catalog and brain_discover_signal_combinations. Compare orthogonal signal families and evaluate OOS profit factor, expectancy, drawdown, and sample size.'
  },
  backtest: {
    id: 'backtest',
    label: 'Strategy Backtesting',
    shortLabel: 'Backtest',
    directive: 'Run rigorous backtests with brain_run_backtest or brain_test_custom_strategy including commission and slippage. Report Trades, Win %, Profit Factor, Expectancy, Net Pts, Max DD, IS vs OOS split, and overfitting/look-ahead diagnostics.'
  },
  optimize: {
    id: 'optimize',
    label: 'Strategy Optimization',
    shortLabel: 'Optimize',
    directive: 'Use brain_optimize_strategy to systematically evaluate SL/TP, breakeven, and horizon parameters. Always prioritize OOS stability and drawdown-adjusted performance over raw IS peak returns, and flag overfitting risks.'
  },
  report: {
    id: 'report',
    label: 'Research Report',
    shortLabel: 'Report',
    directive: 'Produce a publication-grade quantitative research report backed exclusively by BRAIN tool outputs: Executive Summary, Hypothesis, Performance Table (with IS/OOS), Order-Flow Anatomy with bar references, Risk Audit, and Next Experiments.'
  },
  compare: {
    id: 'compare',
    label: 'Compare Experiments',
    shortLabel: 'Compare',
    workload: 'quant_research',
    directive: 'Compare historical strategies and prior experiments side-by-side using brain_compare_results and stored experiment memory. Rank candidates objectively on OOS profit factor, expectancy, drawdown, and trade count.'
  },
  dev_assist: {
    id: 'dev_assist',
    label: 'Coding & Engine Assist',
    shortLabel: 'Dev Assist',
    workload: 'interactive_coding',
    directive: 'Assist interactively with OrderFlow Brain Studio codebase, NinjaTrader C# indicators, signal architecture, or strategy debugging. Eligible authorized coding runtimes (Codex CLI, Antigravity ACP, OpenCode) may run in this interactive coding mode.'
  }
};

function estimateTokens(text) {
  if (!text) return 0;
  return Math.ceil(String(text).length / 3.8);
}

function compactJsonForModel(obj, maxChars = 6500) {
  let str;
  try {
    str = JSON.stringify(obj);
  } catch {
    str = String(obj || '');
  }
  if (str.length <= maxChars) return str;
  return str.slice(0, maxChars - 90) + `... [truncated ${str.length - maxChars + 90} chars for 32K context budget; use pagination]`;
}

function buildJsonFallbackToolPrompt(mcpTools) {
  const lines = [
    '## Tool Invocation Protocol (JSON Fallback Mode)',
    'To call one or more BRAIN research tools, respond ONLY with a single fenced ```json block matching:',
    '```json',
    '{"tool_calls":[{"tool":"<exact_tool_name>","arguments":{}}]}',
    '```',
    'Do NOT invent tool names. Only the following tools exist:'
  ];
  for (const t of mcpTools) {
    const req = Array.isArray(t.inputSchema?.required) && t.inputSchema.required.length
      ? ` required:[${t.inputSchema.required.join(',')}]`
      : '';
    const props = t.inputSchema?.properties ? Object.keys(t.inputSchema.properties).slice(0, 10).join(',') : '';
    lines.push(`- ${t.name}: ${String(t.description || '').slice(0, 130)} (args: ${props || 'none'}${req})`);
  }
  lines.push('After receiving [TOOL RESULT: ...], continue calling tools if needed or write your final grounded quantitative analysis.');
  return lines.join('\n');
}

function buildSystemPrompt({ mode, skills, relevantExperiments, activeHypotheses, activeSessionDate, conversationSummary, mcpTools, includeJsonProtocol }) {
  const modeDef = RESEARCH_MODES[mode] || RESEARCH_MODES.orderflow;
  const parts = [
    'You are the BRAIN Quantitative Research Agent inside OrderFlow Brain Studio (NQ 40-Range futures order-flow & quantitative research platform).',
    'STRICT RULES:',
    '1. Every numeric metric (trades, win rate, PF, expectancy, net points, drawdown, IS/OOS split, bar OHLC/delta/CVD/price) MUST come from BRAIN MCP tool outputs. Never fabricate numbers.',
    '2. Never execute or suggest live automated order execution or paid Databento downloads.',
    '3. Keep queries paginated and concise to respect 32K context limits.',
    '4. When referencing chart events, include the exact session date (`YYYY-MM-DD`) and bar `localIndex` so the chart can highlight them.',
    `ACTIVE RESEARCH MODE: ${modeDef.label}`,
    modeDef.directive
  ];

  if (activeSessionDate) {
    parts.push(`ACTIVE CHART SESSION IN UI: ${activeSessionDate} (prefer this date when the user asks about "current chart", "today", or "this session" without specifying another date).`);
  }

  if (skills.length) {
    parts.push('## Loaded Project & Domain Skills\n' + skills.map(s => s.promptContent || s.content).join('\n\n'));
  }

  if (relevantExperiments.length) {
    parts.push('## Relevant Prior Experiments (Memory)\n' + JSON.stringify(relevantExperiments));
  }

  if (activeHypotheses.length) {
    const compactHyps = activeHypotheses.slice(0, 6).map(h => ({
      id: h.id,
      title: h.title,
      status: h.status,
      statement: h.statement.slice(0, 160)
    }));
    parts.push('## Active Research Hypotheses\n' + JSON.stringify(compactHyps));
  }

  if (conversationSummary) {
    parts.push('## Earlier Conversation Summary\n' + conversationSummary);
  }

  if (includeJsonProtocol) {
    parts.push(buildJsonFallbackToolPrompt(mcpTools));
  }

  return parts.join('\n\n');
}

/**
 * Deterministic rolling summarizer so 32K-context models keep long sessions coherent
 * without making extra LLM round-trips or blowing past context limits.
 */
function summarizeOlderMessages(existingSummary, droppedMessages) {
  const bullets = [];
  if (existingSummary) bullets.push(existingSummary.trim());
  for (const m of droppedMessages) {
    if (m.role === 'user') {
      bullets.push(`- User asked: ${String(m.content || '').replace(/\s+/g, ' ').slice(0, 180)}`);
    } else if (m.role === 'assistant') {
      const toolsUsed = Array.isArray(m.toolEvents) && m.toolEvents.length
        ? ` [tools: ${m.toolEvents.map(t => t.tool).join(', ')}]`
        : '';
      const firstLine = String(m.content || '').replace(/\s+/g, ' ').slice(0, 220);
      if (firstLine) bullets.push(`- Agent finding${toolsUsed}: ${firstLine}`);
    }
  }
  const combined = bullets.join('\n');
  // Keep summary under ~2400 chars (~630 tokens)
  return combined.length > 2400 ? combined.slice(combined.length - 2400) : combined;
}

function buildContextBudgetMessages(conv, { systemTokens, contextWindow, maxOutputTokens }) {
  const safeWindow = Math.max(4096, Number(contextWindow) || 32768);
  const reserveOut = Math.min(Math.floor(safeWindow * 0.25), Number(maxOutputTokens) || 2048);
  const availableForHistory = Math.max(1200, Math.floor((safeWindow - reserveOut - systemTokens) * 0.72));

  const rawMsgs = (conv.messages || []).map(m => ({
    role: m.role === 'assistant' ? 'assistant' : 'user',
    content: String(m.content || '')
  }));

  let totalTokens = 0;
  const kept = [];
  for (let i = rawMsgs.length - 1; i >= 0; i--) {
    const t = estimateTokens(rawMsgs[i].content) + 12;
    if (totalTokens + t > availableForHistory && kept.length >= 2) {
      const dropped = (conv.messages || []).slice(0, i + 1);
      conv.summary = summarizeOlderMessages(conv.summary, dropped);
      break;
    }
    totalTokens += t;
    kept.unshift(rawMsgs[i]);
  }

  return {
    messages: kept,
    budget: {
      contextWindow: safeWindow,
      maxOutputTokens: reserveOut,
      systemTokens,
      historyTokens: totalTokens,
      usedTokens: systemTokens + totalTokens,
      utilizationPct: Math.min(100, Math.round(((systemTokens + totalTokens) / safeWindow) * 100)),
      summarized: Boolean(conv.summary)
    }
  };
}

/**
 * Deterministically extracts structured UI artifacts (Backtest cards, Comparison tables,
 * Optimization grids, Order-Flow snapshots) and clickable Chart Highlights from real
 * brain-mcp tool outputs — NEVER from LLM guesses.
 */
function extractArtifactsAndHighlights(toolName, args, data, { mode, conversationId, memoryStore }) {
  const artifacts = [];
  const highlights = [];
  let recordedExperiment = null;

  if (!data || typeof data !== 'object' || data.ok === false) {
    return { artifacts, highlights, recordedExperiment };
  }

  // 1. Backtest / Custom Strategy
  if (toolName === 'brain_run_backtest' || toolName === 'brain_test_custom_strategy') {
    const q = data.quant || {};
    const ov = q.overall || {};
    const strat = data.strategy || {};
    const split = q.split || null;
    const risk = q.diagnostics || {};
    const card = {
      id: `art_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
      type: 'backtest',
      tool: toolName,
      title: strat.name || args?.name || args?.comboId || 'Strategy Backtest',
      stop: strat.stop ?? args?.stop ?? null,
      target: strat.target ?? args?.target ?? null,
      metrics: {
        trades: ov.trades ?? 0,
        winRatePct: ov.winRatePct ?? ov.wr ?? 0,
        profitFactor: ov.profitFactor ?? ov.pf ?? 0,
        expectancyPts: ov.expectancyPts ?? ov.avgPts ?? 0,
        netPts: ov.netPts ?? 0,
        maxDdPts: ov.maxDdPts ?? ov.maxDd ?? 0,
        netUsd: ov.netUsd ?? null
      },
      split: split ? {
        inSample: split.inSample || null,
        outOfSample: split.outOfSample || null
      } : null,
      overfittingRisk: risk.overfittingRisk || 'unknown',
      warnings: Array.isArray(risk.warnings) ? risk.warnings.slice(0, 4) : [],
      topSlTpGrid: Array.isArray(data.topSlTpGrid) ? data.topSlTpGrid.slice(0, 6) : []
    };
    artifacts.push(card);

    // Extract clickable highlights from returned trades if present
    const trades = data.trades?.items || [];
    for (const tr of trades.slice(0, 12)) {
      if (tr.date && (tr.entryBar != null || tr.localIndex != null || tr.barIndex != null)) {
        highlights.push({
          date: tr.date,
          localIndex: tr.localIndex ?? tr.entryBar ?? tr.barIndex,
          price: tr.entryPrice ?? tr.price ?? null,
          side: tr.side ?? 0,
          label: `${card.title.slice(0, 22)} (${tr.outcome || (tr.netPts >= 0 ? 'WIN' : 'LOSS')})`,
          detail: `Entry ${tr.entryPrice ?? ''} · Net ${tr.netPts ?? ''} pts`
        });
      }
    }

    if (memoryStore) {
      recordedExperiment = memoryStore.recordExperiment({
        conversationId,
        tool: toolName,
        mode,
        name: card.title,
        spec: {
          comboId: strat.comboId || args?.comboId || null,
          triggers: args?.triggers || [],
          include: args?.include || [],
          exclude: args?.exclude || [],
          stop: card.stop,
          target: card.target,
          horizon: args?.horizon || null
        },
        metrics: card.metrics,
        split: card.split,
        overfittingRisk: card.overfittingRisk,
        flags: card.warnings,
        tags: [mode, ...(args?.triggers || []), ...(args?.include || [])].filter(Boolean)
      });
    }
  }

  // 2. Discover Signal Combinations
  if (toolName === 'brain_discover_signal_combinations') {
    const rows = (data.combinations || data.items || data.results || []).slice(0, 12).map(c => ({
      id: c.id || c.comboId || c.name,
      name: c.name || c.comboId || c.id,
      trades: c.trades ?? c.quant?.overall?.trades ?? 0,
      winRatePct: c.wr ?? c.winRatePct ?? c.quant?.overall?.winRatePct ?? 0,
      profitFactor: c.pf ?? c.profitFactor ?? c.quant?.overall?.profitFactor ?? 0,
      netPts: c.netPts ?? c.quant?.overall?.netPts ?? 0,
      maxDdPts: c.maxDd ?? c.maxDdPts ?? c.quant?.overall?.maxDdPts ?? 0,
      oosNetPts: c.valNet ?? c.oosNetPts ?? c.quant?.split?.outOfSample?.netPts ?? null,
      stop: c.stop ?? c.bestStop ?? null,
      target: c.target ?? c.bestTarget ?? null
    }));
    if (rows.length) {
      artifacts.push({
        id: `art_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
        type: 'comparison',
        tool: toolName,
        title: `Discovered Signal Combinations (${rows.length})`,
        rows
      });
      if (memoryStore && rows[0]) {
        const top = rows[0];
        recordedExperiment = memoryStore.recordExperiment({
          conversationId,
          tool: toolName,
          mode,
          name: `Combo Top: ${top.name}`,
          spec: { comboId: top.id, stop: top.stop, target: top.target },
          metrics: top,
          overfittingRisk: top.oosNetPts != null && top.oosNetPts < 0 ? 'high' : 'moderate',
          tags: ['combinations', top.name]
        });
      }
    }
  }

  // 3. Compare Results
  if (toolName === 'brain_compare_results') {
    const rows = (data.comparison || data.ranked || data.results || []).slice(0, 12).map(r => ({
      id: r.id || r.name,
      name: r.name || r.strategy || r.comboId || 'Candidate',
      trades: r.trades ?? r.overall?.trades ?? 0,
      winRatePct: r.winRatePct ?? r.wr ?? r.overall?.winRatePct ?? 0,
      profitFactor: r.profitFactor ?? r.pf ?? r.overall?.profitFactor ?? 0,
      netPts: r.netPts ?? r.overall?.netPts ?? 0,
      maxDdPts: r.maxDdPts ?? r.maxDd ?? r.overall?.maxDdPts ?? 0,
      oosNetPts: r.oosNetPts ?? r.split?.outOfSample?.netPts ?? null,
      overfittingRisk: r.overfittingRisk || null
    }));
    if (rows.length) {
      artifacts.push({
        id: `art_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
        type: 'comparison',
        tool: toolName,
        title: `Strategy Comparison (${rows.length} candidates)`,
        rows
      });
    }
  }

  // 4. Optimize Strategy
  if (toolName === 'brain_optimize_strategy') {
    const grid = (data.topCandidates || data.ranked || data.results || []).slice(0, 10).map(g => ({
      name: g.label || `SL ${g.stop} / TP ${g.target}${g.bePct ? ` BE ${g.bePct}%` : ''}`,
      stop: g.stop,
      target: g.target,
      bePct: g.bePct || 0,
      trades: g.trades ?? g.overall?.trades ?? 0,
      winRatePct: g.winRatePct ?? g.wr ?? g.overall?.winRatePct ?? 0,
      profitFactor: g.profitFactor ?? g.pf ?? g.overall?.profitFactor ?? 0,
      netPts: g.netPts ?? g.overall?.netPts ?? 0,
      maxDdPts: g.maxDdPts ?? g.maxDd ?? g.overall?.maxDdPts ?? 0,
      oosNetPts: g.oosNetPts ?? g.valNet ?? g.split?.outOfSample?.netPts ?? null
    }));
    if (grid.length) {
      artifacts.push({
        id: `art_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
        type: 'comparison',
        tool: toolName,
        title: `Optimization Leaderboard (${grid.length})`,
        rows: grid
      });
      if (memoryStore && grid[0]) {
        recordedExperiment = memoryStore.recordExperiment({
          conversationId,
          tool: toolName,
          mode,
          name: `Optimized: ${args?.name || args?.comboId || grid[0].name}`,
          spec: { stop: grid[0].stop, target: grid[0].target, bePct: grid[0].bePct },
          metrics: grid[0],
          overfittingRisk: grid[0].oosNetPts != null && grid[0].oosNetPts <= 0 ? 'high' : 'low',
          tags: ['optimize', args?.comboId || 'custom'].filter(Boolean)
        });
      }
    }
  }

  // 5. Bar Inspection -> Chart Highlight
  if (toolName === 'brain_inspect_bar' && data.bar) {
    const b = data.bar;
    const date = data.date || args?.date;
    if (date && (b.localIndex != null || b.barIndex != null)) {
      highlights.push({
        date,
        localIndex: b.localIndex ?? b.barIndex,
        barIndex: b.barIndex ?? null,
        price: b.close ?? b.c ?? null,
        side: (b.delta ?? b.d ?? 0) >= 0 ? 1 : -1,
        label: `Bar #${b.localIndex ?? b.barIndex} · ${b.time || ''}`.trim(),
        detail: `Close ${b.close ?? b.c ?? ''} · Delta ${b.delta ?? b.d ?? 0} · Vol ${b.volume ?? b.v ?? 0}`
      });
    }
  }

  // 6. Order-Flow Analysis -> Snapshot + Top Notable Bar Highlights
  if (toolName === 'brain_analyze_orderflow') {
    const date = data.date || args?.date;
    const analysis = data.analysis || data;
    artifacts.push({
      id: `art_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`,
      type: 'orderflow',
      tool: toolName,
      title: `Order-Flow Profile · ${date || 'Session'}`,
      date,
      summary: {
        bars: analysis.barsAnalyzed ?? analysis.barCount ?? null,
        totalVolume: analysis.volume?.total ?? analysis.totalVolume ?? null,
        netDelta: analysis.delta?.net ?? analysis.netDelta ?? null,
        dominantRegime: analysis.regimes?.dominant ?? null,
        topSignals: (analysis.topSignals || []).slice(0, 6)
      }
    });
    const notables = analysis.notableBars || analysis.extremeBars || data.notableBars || [];
    for (const nb of notables.slice(0, 8)) {
      if (date && (nb.localIndex != null || nb.barIndex != null)) {
        highlights.push({
          date,
          localIndex: nb.localIndex ?? nb.barIndex,
          barIndex: nb.barIndex ?? null,
          price: nb.close ?? nb.price ?? null,
          side: (nb.delta ?? 0) >= 0 ? 1 : -1,
          label: nb.reason || nb.label || `Notable Bar #${nb.localIndex ?? nb.barIndex}`,
          detail: `Delta ${nb.delta ?? 0} · Vol ${nb.volume ?? 0}`
        });
      }
    }
  }

  // 7. Chart Data -> Highlights for signal bars
  if (toolName === 'brain_get_chart_data') {
    const date = data.date || args?.date;
    const bars = data.bars || data.items || [];
    const sigBars = bars.filter(b => (Array.isArray(b.signals) && b.signals.length) || b.agreementSide);
    for (const b of sigBars.slice(0, 10)) {
      if (date && (b.localIndex != null || b.barIndex != null)) {
        const sigLabel = Array.isArray(b.signals) && b.signals.length
          ? b.signals.slice(0, 2).join(', ')
          : (b.agreementSide > 0 ? 'BRAIN LONG' : 'BRAIN SHORT');
        highlights.push({
          date,
          localIndex: b.localIndex ?? b.barIndex,
          barIndex: b.barIndex ?? null,
          price: b.close ?? b.c ?? null,
          side: b.agreementSide || ((b.delta ?? b.d ?? 0) >= 0 ? 1 : -1),
          label: sigLabel,
          detail: `Bar #${b.localIndex ?? b.barIndex} · Close ${b.close ?? b.c ?? ''}`
        });
      }
    }
  }

  return { artifacts, highlights, recordedExperiment };
}

class ResearchAgentRuntime {
  constructor({ vault, memoryStore, mcpBridge, router = null }) {
    this.vault = vault;
    this.memoryStore = memoryStore;
    this.mcpBridge = mcpBridge;
    this.router = router || new ModelRouter({ vault });
    this.activeRuns = new Map();
  }

  getActiveRuns() {
    return Array.from(this.activeRuns.values()).map(r => ({
      runId: r.runId,
      conversationId: r.conversationId,
      mode: r.mode,
      workload: r.workload,
      startedAt: r.startedAt,
      activeJobId: r.activeJobId
    }));
  }

  async cancelRun(runId) {
    const run = this.activeRuns.get(runId);
    if (!run) return { ok: false, message: 'Run not active or already finished.' };
    run.cancelled = true;
    run.abortController.abort(new Error('Cancelled by user'));
    if (run.activeJobId) {
      await this.mcpBridge.cancelJob(run.activeJobId).catch(() => {});
    }
    return { ok: true, runId, cancelledJobId: run.activeJobId || null };
  }

  /**
   * Resumes a paused / interrupted research run from saved checkpoint state.
   */
  async resumeCheckpoint(runId, opts = {}) {
    const cp = this.memoryStore.getCheckpoint(runId);
    if (!cp) {
      throw Object.assign(new Error(`Checkpoint "${runId}" not found.`), { status: 404 });
    }
    return this.runChatTurn({
      conversationId: cp.conversationId,
      message: cp.prompt,
      mode: opts.mode || cp.mode || 'orderflow',
      providerId: opts.providerId || null,
      routingMode: opts.routingMode || null,
      allowPaidFallback: opts.allowPaidFallback,
      allowRestrictedRuntime: opts.allowRestrictedRuntime,
      skillIds: opts.skillIds ?? cp.skillIds ?? null,
      autoSelectSkills: opts.autoSelectSkills ?? cp.autoSelectSkills ?? null,
      skillTokenBudget: opts.skillTokenBudget ?? cp.skillTokenBudget ?? null,
      activeSessionDate: cp.activeSessionDate || null,
      maxSteps: opts.maxSteps || cp.maxSteps || 8,
      resumeState: cp,
      emit: opts.emit,
      externalSignal: opts.externalSignal
    });
  }

  /**
   * Executes a multi-step streaming research turn and emits structured SSE events via `emit(type, data)`.
   */
  async runChatTurn({
    conversationId,
    message,
    mode = 'orderflow',
    workload = null,
    providerId = null,
    routingMode = null,
    allowPaidFallback = null,
    allowRestrictedRuntime = null,
    skillIds = null,
    autoSelectSkills = null,
    skillTokenBudget = null,
    activeSessionDate,
    maxSteps = 8,
    resumeState = null,
    emit,
    externalSignal
  }) {
    const safeMode = RESEARCH_MODES[mode] ? mode : 'orderflow';
    const modeDef = RESEARCH_MODES[safeMode];
    const effectiveWorkload = workload || modeDef.workload || 'quant_research';
    const userText = String(message || resumeState?.prompt || '').trim();
    if (!userText) {
      throw Object.assign(new Error('Message cannot be empty.'), { status: 400 });
    }

    const effectiveRoutingMode = routingMode || (providerId ? 'manual' : this.router.getConfig().mode);
    const runtimeStatusMap = await this.router.refreshRuntimeCache(false).catch(() => null);
    let plan = this.router.selectPlan({
      workload: effectiveWorkload,
      mode: effectiveRoutingMode,
      manualProviderId: providerId || null,
      estimatedTokens: estimateTokens(userText) + 2200,
      allowPaidFallback,
      allowRestrictedRuntime,
      runtimeStatusMap
    });

    // If caller explicitly passed a providerId in manual mode and it was rejected purely by workload, surface clear policy error
    if (!plan.selected && providerId) {
      const explicit = this.vault.getResolved(providerId);
      if (explicit) {
        const wCheck = checkWorkloadPolicy({
          runtimeId: explicit.type,
          billingModel: explicit.billingModel,
          allowedWorkloads: explicit.allowedWorkloads,
          workload: effectiveWorkload,
          allowRestrictedOverride: Boolean(allowRestrictedRuntime ?? this.router.getConfig().allowRestrictedRuntime)
        });
        if (!wCheck.allowed) {
          throw Object.assign(new Error(wCheck.reason), { status: 403 });
        }
        plan = {
          mode: effectiveRoutingMode,
          workload: effectiveWorkload,
          selected: explicit,
          candidates: [explicit],
          ranked: [{ rank: 1, id: explicit.id, name: explicit.name, type: explicit.type, modelId: explicit.modelId, billingModel: explicit.billingModel }],
          excluded: plan.excluded
        };
      }
    }

    let provider = plan.selected;
    if (!provider) {
      const firstReason = plan.excluded?.[0]?.reasons?.[0] || 'No eligible AI provider matches the routing policy and workload constraints.';
      throw Object.assign(new Error(firstReason), { status: 400 });
    }

    // Load or create conversation
    let conv = conversationId ? this.memoryStore.getConversation(conversationId) : null;
    if (!conv) {
      const title = userText.slice(0, 64) + (userText.length > 64 ? '…' : '');
      conv = this.memoryStore.createConversation({ title, mode: safeMode });
    } else {
      conv.mode = safeMode;
    }

    const runId = resumeState?.runId || `run_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    const abortController = new AbortController();
    const runState = {
      runId,
      conversationId: conv.id,
      mode: safeMode,
      workload: effectiveWorkload,
      startedAt: Date.now(),
      abortController,
      activeJobId: null,
      cancelled: false
    };
    this.activeRuns.set(runId, runState);

    const onExternalAbort = () => {
      if (!runState.cancelled) {
        runState.cancelled = true;
        abortController.abort(new Error('Client disconnected'));
        if (runState.activeJobId) {
          this.mcpBridge.cancelJob(runState.activeJobId).catch(() => {});
        }
      }
    };
    if (externalSignal) externalSignal.addEventListener('abort', onExternalAbort, { once: true });

    const send = (type, data) => {
      if (typeof emit === 'function') emit(type, data);
    };

    let currentStep = Number(resumeState?.step || 0);
    let workingMessages = [];
    const toolTimeline = Array.isArray(resumeState?.toolTimeline) ? [...resumeState.toolTimeline] : [];
    const turnArtifacts = Array.isArray(resumeState?.artifacts) ? [...resumeState.artifacts] : [];
    const turnHighlights = Array.isArray(resumeState?.chartHighlights) ? [...resumeState.chartHighlights] : [];
    const recordedExperiments = [];
    const triedProviderIds = new Set();

    try {
      // Append user message only if this is a fresh turn (not resuming mid-checkpoint)
      if (!resumeState) {
        conv.messages.push({
          id: `msg_${Date.now().toString(36)}_u`,
          role: 'user',
          content: userText,
          mode: safeMode,
          createdAt: Date.now()
        });
        this.memoryStore.saveConversation(conv);
      }

      // Discover all 17 MCP tools via local STDIO bridge
      const mcpTools = await this.mcpBridge.listTools({ workload: effectiveWorkload });
      const allowedToolNames = new Set(mcpTools.map(t => t.name));

      // Dynamically select task-appropriate approved skills + dependencies within token budget
      const selectSkillsForProvider = prov => selectSkillsForTask({
        message: userText,
        mode: safeMode,
        workload: effectiveWorkload,
        contextWindow: prov?.contextWindow || 32768,
        maxTokens: skillTokenBudget,
        manualSkillIds: skillIds,
        autoSelect: autoSelectSkills
      });

      let skillSelection = selectSkillsForProvider(provider);
      let skills = skillSelection.selected;
      let skillSnapshot = resolveSkillContextSnapshot(skillSelection);
      const relevantExperiments = this.memoryStore.retrieveRelevantExperiments(userText, 5);
      const activeHypotheses = this.memoryStore.listHypotheses(8);

      // Determine tool calling mode ('native' vs 'json-fallback')
      let useNativeTools = provider.toolCallingMode !== 'json-fallback';

      const buildPromptAndHistory = () => {
        skillSelection = selectSkillsForProvider(provider);
        skills = skillSelection.selected;
        skillSnapshot = resolveSkillContextSnapshot(skillSelection);
        const systemPrompt = buildSystemPrompt({
          mode: safeMode,
          skills,
          relevantExperiments,
          activeHypotheses,
          activeSessionDate,
          conversationSummary: conv.summary,
          mcpTools,
          includeJsonProtocol: !useNativeTools
        });
        const systemTokens = estimateTokens(systemPrompt) + (useNativeTools ? mcpTools.length * 65 : 0);
        const { messages: historyMsgs, budget } = buildContextBudgetMessages(conv, {
          systemTokens,
          contextWindow: provider.contextWindow,
          maxOutputTokens: provider.maxOutputTokens
        });
        return { systemPrompt, historyMsgs, budget };
      };

      let { systemPrompt, historyMsgs, budget } = buildPromptAndHistory();
      workingMessages = Array.isArray(resumeState?.workingMessages) && resumeState.workingMessages.length
        ? [...resumeState.workingMessages]
        : [...historyMsgs];

      send('router_decision', {
        runId,
        mode: plan.mode,
        workload: effectiveWorkload,
        selected: {
          id: provider.id,
          name: provider.name,
          modelId: provider.modelId,
          billingModel: provider.billingModel
        },
        ranked: plan.ranked.slice(0, 6),
        excludedCount: plan.excluded?.length || 0,
        resumedFromStep: resumeState ? currentStep : null
      });

      send('run_start', {
        runId,
        conversationId: conv.id,
        mode: safeMode,
        workload: effectiveWorkload,
        routingMode: plan.mode,
        provider: {
          id: provider.id,
          name: provider.name,
          modelId: provider.modelId,
          type: provider.type,
          billingModel: provider.billingModel
        },
        toolCount: mcpTools.length,
        skillsLoaded: skillSnapshot,
        skillBudget: skillSelection.budget,
        skillDependencyIssues: skillSelection.dependencyIssues,
        memoryMatches: relevantExperiments.length,
        budget
      });

      let finalAssistantText = '';
      let actualToolMode = useNativeTools ? 'native' : 'json-fallback';
      const maxToolChars = provider.contextWindow <= 32768 ? 5500 : 12000;
      const totalAllowedSteps = Math.max(1, Math.min(10, maxSteps));

      const persistCheckpoint = (status, errMsg = null) => {
        this.memoryStore.saveCheckpoint({
          runId,
          conversationId: conv.id,
          mode: safeMode,
          workload: effectiveWorkload,
          prompt: userText,
          activeSessionDate: activeSessionDate || null,
          step: currentStep,
          maxSteps: totalAllowedSteps,
          lastProviderId: provider?.id || null,
          status,
          error: errMsg,
          workingMessages: workingMessages.slice(-24),
          toolTimeline,
          artifacts: turnArtifacts,
          chartHighlights: turnHighlights
        });
      };

      const executeTurnWithFallback = async (stepIndex, turnMessages, toolsForTurn, allowTools) => {
        let lastErr = null;
        const maxAttempts = effectiveRoutingMode === 'manual' ? 1 : (this.router.getConfig().maxRetries || 3);

        for (let attempt = 0; attempt < maxAttempts; attempt++) {
          if (abortController.signal.aborted) throw new Error('Request cancelled by user');
          const startedAt = Date.now();
          let stepTokens = 0;

          try {
            const res = await streamModelTurn({
              provider,
              systemPrompt,
              messages: turnMessages,
              mcpTools: toolsForTurn,
              allowedToolNames,
              useNativeTools: allowTools && useNativeTools,
              workload: effectiveWorkload,
              allowRestrictedOverride: Boolean(allowRestrictedRuntime ?? this.router.getConfig().allowRestrictedRuntime),
              brainBaseUrl: this.mcpBridge.brainBaseUrl,
              onToken: token => {
                stepTokens += estimateTokens(token);
                send('token', { runId, step: stepIndex, token });
              },
              signal: abortController.signal
            });
            const latencyMs = Date.now() - startedAt;
            const promptTok = res.usage?.prompt_tokens ?? res.usage?.input_tokens ?? estimateTokens(systemPrompt) + estimateTokens(JSON.stringify(turnMessages));
            const compTok = res.usage?.completion_tokens ?? res.usage?.output_tokens ?? Math.max(stepTokens, estimateTokens(res.content || ''));
            this.router.recordAttempt(provider, { ok: true, latencyMs, promptTokens: promptTok, completionTokens: compTok });
            return res;
          } catch (err) {
            if (err.toolUnsupported && provider.toolCallingMode === 'auto' && useNativeTools && allowTools) {
              useNativeTools = false;
              actualToolMode = 'json-fallback';
              send('status', {
                runId,
                message: 'Provider does not support native function calling — switched to validated JSON tool-call mode.'
              });
              ({ systemPrompt } = buildPromptAndHistory());
              attempt--;
              continue;
            }

            const latencyMs = Date.now() - startedAt;
            const cls = classifyProviderError(err);
            this.router.recordAttempt(provider, {
              ok: false,
              latencyMs,
              rateLimited: cls.isRateLimit,
              error: err.message
            });
            lastErr = err;
            triedProviderIds.add(provider.id);

            if (effectiveRoutingMode === 'manual' || !cls.retryableFallback || abortController.signal.aborted) {
              throw err;
            }

            const nextPlan = this.router.selectPlan({
              workload: effectiveWorkload,
              mode: effectiveRoutingMode,
              estimatedTokens: estimateTokens(systemPrompt) + estimateTokens(JSON.stringify(turnMessages)),
              allowPaidFallback,
              allowRestrictedRuntime,
              excludeIds: Array.from(triedProviderIds),
              runtimeStatusMap
            });
            if (!nextPlan.selected) {
              throw err;
            }

            const prevProvider = provider;
            provider = nextPlan.selected;
            useNativeTools = provider.toolCallingMode !== 'json-fallback';
            ({ systemPrompt } = buildPromptAndHistory());
            send('fallback', {
              runId,
              from: { id: prevProvider.id, name: prevProvider.name },
              to: { id: provider.id, name: provider.name, modelId: provider.modelId, billingModel: provider.billingModel },
              reason: err.message
            });
            send('status', {
              runId,
              message: `Fallback from ${prevProvider.name} → ${provider.name} (${cls.isRateLimit ? 'rate limit / quota' : 'provider error'})`
            });
          }
        }
        throw lastErr || new Error('All eligible providers failed.');
      };

      for (let step = currentStep; step < totalAllowedSteps; step++) {
        currentStep = step;
        if (abortController.signal.aborted) {
          persistCheckpoint('paused', 'Cancelled by user');
          break;
        }

        const stepResult = await executeTurnWithFallback(step, workingMessages, mcpTools, true);

        actualToolMode = stepResult.usedMode || actualToolMode;

        // If the model finished without requesting more tools, we have the final response
        if (!stepResult.toolCalls || stepResult.toolCalls.length === 0) {
          finalAssistantText = stepResult.content || finalAssistantText;
          break;
        }

        // Record assistant's tool request turn in working messages
        workingMessages.push({
          role: 'assistant',
          content: stepResult.content || '',
          toolCalls: stepResult.toolCalls
        });

        // Execute each allowlisted MCP tool sequentially
        for (const tc of stepResult.toolCalls) {
          if (abortController.signal.aborted) break;

          const callEvent = {
            id: tc.id,
            step,
            tool: tc.name,
            arguments: tc.arguments || {},
            status: 'running',
            startedAt: Date.now()
          };
          send('tool_start', { runId, ...callEvent });

          let toolOutcome;
          try {
            toolOutcome = await this.mcpBridge.callTool(tc.name, tc.arguments || {}, {
              signal: abortController.signal,
              timeoutMs: 120_000,
              workload: effectiveWorkload
            });

            // Automatic async job monitoring for queued/running MCP jobs
            const returnedJob = toolOutcome.data?.job || (toolOutcome.data?.jobId ? toolOutcome.data : null);
            if (returnedJob?.jobId && (returnedJob.status === 'queued' || returnedJob.status === 'running')) {
              const jobId = returnedJob.jobId;
              runState.activeJobId = jobId;
              send('job_progress', {
                runId,
                jobId,
                tool: tc.name,
                status: returnedJob.status,
                progress: Number(returnedJob.progress ?? 0),
                message: returnedJob.message || 'Async research job queued...'
              });

              const pollDeadline = Date.now() + 180_000;
              while (!abortController.signal.aborted && Date.now() < pollDeadline) {
                await new Promise(r => setTimeout(r, 750));
                if (abortController.signal.aborted) break;
                const pollRes = await this.mcpBridge.getJobStatus(jobId, { signal: abortController.signal });
                const j = pollRes.data?.job || pollRes.data || {};
                send('job_progress', {
                  runId,
                  jobId,
                  tool: tc.name,
                  status: j.status || 'running',
                  progress: Number(j.progress ?? 0),
                  message: j.message || ''
                });
                if (j.status === 'completed' || j.status === 'failed' || j.status === 'cancelled') {
                  if (j.status === 'completed' && j.result) {
                    toolOutcome = {
                      tool: tc.name,
                      ok: true,
                      elapsedMs: Date.now() - callEvent.startedAt,
                      data: j.result
                    };
                  } else {
                    toolOutcome = {
                      tool: tc.name,
                      ok: false,
                      elapsedMs: Date.now() - callEvent.startedAt,
                      data: { ok: false, jobId, status: j.status, error: j.error || j.message || `Job ${j.status}` }
                    };
                  }
                  break;
                }
              }
              runState.activeJobId = null;
            }
          } catch (toolErr) {
            toolOutcome = {
              tool: tc.name,
              ok: false,
              elapsedMs: Date.now() - callEvent.startedAt,
              data: { ok: false, error: toolErr.message || String(toolErr) }
            };
          }

          // Deterministically extract cards, comparison tables, chart highlights, and experiment records
          const extracted = extractArtifactsAndHighlights(tc.name, tc.arguments || {}, toolOutcome.data, {
            mode: safeMode,
            conversationId: conv.id,
            memoryStore: this.memoryStore
          });

          for (const art of extracted.artifacts) {
            turnArtifacts.push(art);
            send('artifact', { runId, artifact: art });
          }
          if (extracted.highlights.length) {
            turnHighlights.push(...extracted.highlights);
            send('highlights', { runId, highlights: extracted.highlights });
          }
          if (extracted.recordedExperiment) {
            recordedExperiments.push(extracted.recordedExperiment);
            send('experiment_recorded', { runId, experiment: extracted.recordedExperiment });
          }

          const finishedEvent = {
            ...callEvent,
            status: toolOutcome.ok ? 'completed' : 'error',
            elapsedMs: toolOutcome.elapsedMs,
            summary: summarizeToolOutcome(tc.name, toolOutcome.data)
          };
          toolTimeline.push(finishedEvent);
          send('tool_end', { runId, ...finishedEvent });

          workingMessages.push({
            role: 'tool',
            toolCallId: tc.id,
            toolName: tc.name,
            content: compactJsonForModel(toolOutcome.data, maxToolChars)
          });
        }

        // Save step checkpoint so multi-step research can resume cleanly after interruption
        persistCheckpoint('running');

        // If we hit the final allowed step after executing tools, ask model once to synthesize
        if (step === totalAllowedSteps - 1 && !abortController.signal.aborted) {
          workingMessages.push({
            role: 'user',
            content: 'Synthesize your final grounded quantitative findings from the tool outputs above. Do not call more tools.'
          });
          const synth = await executeTurnWithFallback(step + 1, workingMessages, [], false);
          finalAssistantText = synth.content || finalAssistantText;
        }
      }

      if (runState.cancelled && !finalAssistantText) {
        finalAssistantText = '_Research run cancelled by user._';
        persistCheckpoint('paused', 'Cancelled by user');
      } else if (!runState.cancelled) {
        this.memoryStore.deleteCheckpoint(runId);
      }

      // Deduplicate highlights by date+localIndex
      const uniqueHighlights = [];
      const hlSeen = new Set();
      for (const h of turnHighlights) {
        const key = `${h.date}:${h.localIndex}`;
        if (!hlSeen.has(key)) {
          hlSeen.add(key);
          uniqueHighlights.push(h);
        }
      }

      const assistantMsg = {
        id: `msg_${Date.now().toString(36)}_a`,
        role: 'assistant',
        content: finalAssistantText,
        mode: safeMode,
        workload: effectiveWorkload,
        providerId: provider.id,
        providerName: provider.name,
        toolCallingMode: actualToolMode,
        toolEvents: toolTimeline,
        skillsUsed: skillSnapshot,
        artifacts: turnArtifacts,
        chartHighlights: uniqueHighlights.slice(0, 24),
        createdAt: Date.now()
      };
      conv.messages.push(assistantMsg);
      conv.artifacts = [...turnArtifacts, ...(conv.artifacts || [])].slice(0, 30);
      conv.chartHighlights = [...uniqueHighlights, ...(conv.chartHighlights || [])].slice(0, 40);
      this.memoryStore.saveConversation(conv);

      recordSkillUsage({
        skillIds: skillSnapshot.map(s => s.id),
        mode: safeMode,
        workload: effectiveWorkload,
        conversationId: conv.id,
        runId,
        outcome: runState.cancelled ? 'cancelled' : 'completed'
      });

      // Auto-save persistent report in report mode
      let savedReport = null;
      if (safeMode === 'report' && !runState.cancelled && finalAssistantText.trim().length > 80) {
        const titleMatch = finalAssistantText.match(/^#\s+(.+)$/m);
        savedReport = this.memoryStore.saveReport({
          title: titleMatch ? titleMatch[1].trim() : `Research Report · ${conv.title}`,
          mode: safeMode,
          conversationId: conv.id,
          markdown: finalAssistantText,
          artifacts: turnArtifacts,
          chartHighlights: uniqueHighlights.slice(0, 24)
        });
        send('report_saved', { runId, report: savedReport });
      }

      send('done', {
        runId,
        conversationId: conv.id,
        cancelled: runState.cancelled,
        toolCallingMode: actualToolMode,
        provider: { id: provider.id, name: provider.name, modelId: provider.modelId, billingModel: provider.billingModel },
        skillsLoaded: skillSnapshot,
        skillBudget: skillSelection.budget,
        message: assistantMsg,
        recordedExperiments,
        savedReport,
        budget
      });

      return {
        runId,
        conversation: conv,
        message: assistantMsg,
        provider,
        skillsLoaded: skillSnapshot,
        recordedExperiments,
        savedReport
      };
    } catch (err) {
      recordSkillUsage({
        skillIds: typeof skillSnapshot !== 'undefined' ? skillSnapshot.map(s => s.id) : [],
        mode: safeMode,
        workload: effectiveWorkload,
        conversationId: conv.id,
        runId,
        outcome: (runState.cancelled || abortController.signal.aborted) ? 'cancelled' : 'error'
      });
      if (runState.cancelled || abortController.signal.aborted) {
        this.memoryStore.saveCheckpoint({
          runId,
          conversationId: conv.id,
          mode: safeMode,
          workload: effectiveWorkload,
          prompt: userText,
          activeSessionDate: activeSessionDate || null,
          step: currentStep,
          maxSteps: Math.max(1, Math.min(10, maxSteps)),
          lastProviderId: provider?.id || null,
          status: 'paused',
          error: 'Cancelled by user',
          workingMessages: workingMessages.slice(-24),
          toolTimeline,
          artifacts: turnArtifacts,
          chartHighlights: turnHighlights
        });
        send('done', {
          runId,
          conversationId: conv.id,
          cancelled: true,
          checkpointSaved: true,
          message: {
            id: `msg_${Date.now().toString(36)}_c`,
            role: 'assistant',
            content: '_Research run cancelled (checkpoint saved — you can resume anytime)._',
            toolEvents: toolTimeline,
            artifacts: turnArtifacts,
            chartHighlights: turnHighlights,
            createdAt: Date.now()
          }
        });
        return { runId, cancelled: true, checkpointSaved: true, conversation: conv };
      }
      this.memoryStore.saveCheckpoint({
        runId,
        conversationId: conv.id,
        mode: safeMode,
        workload: effectiveWorkload,
        prompt: userText,
        activeSessionDate: activeSessionDate || null,
        step: currentStep,
        maxSteps: Math.max(1, Math.min(10, maxSteps)),
        lastProviderId: provider?.id || null,
        status: 'error',
        error: err.message || 'Research agent error',
        workingMessages: workingMessages.slice(-24),
        toolTimeline,
        artifacts: turnArtifacts,
        chartHighlights: turnHighlights
      });
      send('error', { runId, error: err.message || 'Research agent error', checkpointSaved: true });
      throw err;
    } finally {
      this.activeRuns.delete(runId);
      if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

function summarizeToolOutcome(tool, data) {
  if (!data) return 'No data';
  if (data.ok === false) return `Error: ${data.error || 'failed'}`;
  if (tool === 'brain_list_sessions') return `${data.total ?? data.sessions?.length ?? 0} sessions`;
  if (tool === 'brain_get_signal_catalog') return `${data.totalSignals ?? data.signals?.length ?? 0} signals cataloged`;
  if (tool === 'brain_run_backtest' || tool === 'brain_test_custom_strategy') {
    const ov = data.quant?.overall;
    if (ov) return `${ov.trades} trades · WR ${ov.winRatePct ?? ov.wr}% · PF ${ov.profitFactor ?? ov.pf} · Net ${ov.netPts} pts`;
  }
  if (tool === 'brain_discover_signal_combinations') {
    const n = (data.combinations || data.items || data.results || []).length;
    return `${n} combinations ranked`;
  }
  if (tool === 'brain_optimize_strategy') {
    const n = (data.topCandidates || data.ranked || data.results || []).length;
    return `${n} parameter sets ranked`;
  }
  if (tool === 'brain_inspect_bar' && data.bar) {
    return `Bar #${data.bar.localIndex ?? data.bar.barIndex} · Close ${data.bar.close ?? ''} · Δ ${data.bar.delta ?? 0}`;
  }
  if (tool === 'brain_get_chart_data') {
    return `${(data.bars || data.items || []).length} bars returned`;
  }
  return 'Completed';
}

module.exports = {
  RESEARCH_MODES,
  ResearchAgentRuntime,
  extractArtifactsAndHighlights,
  estimateTokens
};
