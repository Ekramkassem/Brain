'use strict';

/**
 * BrainResearchUI — Frontend workspace controller for the AI Research tab.
 *
 * Security & Architecture guarantees:
 * - Zero API keys stored or rendered in browser JS (vault lives server-side).
 * - Optional BRAIN_RESEARCH_AUTH_TOKEN is held in JS memory only (never localStorage).
 * - Uses fetch() + ReadableStream SSE parser for POST /api/research/chat/stream so
 *   requests route cleanly through /_proxy/api/* -> Cloudflare Tunnel -> local Windows BRAIN.
 * - All LLM markdown and tool metadata are strictly HTML-escaped before rendering (XSS-safe).
 */
(() => {
  const $ = id => document.getElementById(id);

  const MODE_META = {
    orderflow: {
      label: 'Order-Flow Analysis',
      prompts: [
        'Analyze the active session order flow, dominant regime, net delta, and highlight the 4 strongest absorption or sweep bars.',
        'Inspect the latest session and identify where aggressive buying stalled against passive liquidity.',
        'Summarize CVD divergence and Speed of Tape bursts across the active chart session.',
        'Check BRAIN status, available sessions, and inspect the highest-delta bar on the current chart.'
      ]
    },
    patterns: {
      label: 'Historical Patterns',
      prompts: [
        'Scan available historical sessions and find recurring balance-to-trend transition patterns.',
        'Compare pre-NY vs NY session order-flow behavior across the last 5 sessions.',
        'Identify high-conviction exhaustion reversals where CVD diverged from price at range extremes.',
        'Find sessions with extreme delta anomalies and highlight representative turning-point bars.'
      ]
    },
    combinations: {
      label: 'Signal Combinations',
      prompts: [
        'Discover top-performing multi-signal combinations across all sessions with at least 20 trades and positive OOS net points.',
        'List the BRAIN signal catalog and propose 3 orthogonal signal combinations to test.',
        'Find the best confluence combining Context Brain regime filters with SmartDeepEfforts absorption.',
        'Evaluate top CVD Divergence + Footprint imbalance combinations and rank by OOS profit factor.'
      ]
    },
    backtest: {
      label: 'Strategy Backtesting',
      prompts: [
        'Run a rigorous backtest on the top Signal Lab combo with 0.25 pt commission and 0.25 pt slippage, including IS/OOS breakdown.',
        'Test a custom long/short strategy triggered on CVD BULL★/BEAR★ with SL 16 / TP 28 and 15m horizon.',
        'Audit our top combination for look-ahead bias, sample size sufficiency, and drawdown stability.',
        'Backtest SmartDeepEfforts absorption setups during NY session only with realistic NQ execution costs.'
      ]
    },
    optimize: {
      label: 'Strategy Optimization',
      prompts: [
        'Optimize SL/TP and breakeven parameters for our strongest signal combination prioritizing OOS stability over raw IS profit.',
        'Run an SL/TP sensitivity grid on the active combination and warn if optimal parameters look overfit.',
        'Test whether adding a 50% breakeven rule improves max drawdown without hurting OOS expectancy.',
        'Compare 5m, 15m, and 30m exit horizons on our best-performing NQ combination.'
      ]
    },
    report: {
      label: 'Research Report',
      prompts: [
        'Generate a full institutional quantitative research report on the best-performing NQ signal combination across all sessions.',
        'Write a formal order-flow & backtest report for the active session including bar references and overfitting audit.',
        'Produce an executive comparison report of our recent backtest experiments with recommended next hypotheses.',
        'Export and summarize the latest saved BRAIN backtest report with IS vs OOS risk commentary.'
      ]
    },
    compare: {
      label: 'Compare Experiments',
      workload: 'quant_research',
      prompts: [
        'Compare our top 3 candidate strategies side-by-side by OOS profit factor, expectancy, drawdown, and trade count.',
        'Review experiments stored in memory and rank which hypotheses are supported vs rejected.',
        'Compare conservative SL 12 / TP 20 vs wide SL 20 / TP 40 on the same trigger set.',
        'Benchmark our custom strategies against the top built-in Signal Lab combinations.'
      ]
    },
    dev_assist: {
      label: 'Coding & Engine Assist',
      workload: 'interactive_coding',
      prompts: [
        'Explain how OrderFlowContextBrain scores signals and multi-timeframe POC/VA proximity across app/ and nq-brain-server.cjs.',
        'Inspect brain_get_signal_catalog and propose clean architectural improvements to Signal Lab filtering without duplicating calculations.',
        'Review the NinjaTrader bridge (4191) and MCP tool contracts for edge cases or schema mismatches.',
        'Audit our latest Strategy Backtesting logic in mcp/quant.cjs for potential edge cases.'
      ]
    }
  };

  const RUNTIME_TYPES = new Set(['codex', 'antigravity', 'opencode', 'claude_acp', 'custom_acp']);
  const BILLING_LABELS = {
    local_free: 'Local Free',
    free_tier: 'Free Tier',
    subscription: 'Subscription',
    metered_paid: 'Metered Paid'
  };

  const state = {
    initialized: false,
    loaded: false,
    authToken: '', // In-memory only; never persisted in localStorage
    authRequired: false,
    mode: 'orderflow',
    routingMode: 'free_first',
    routerConfig: null,
    routerStats: null,
    gatewayStatus: null,
    activeProviderId: null,
    providers: [],
    presets: [],
    runtimes: [],
    checkpoints: [],
    mcpStatus: null,
    mcpTools: [],
    skills: [],
    skillsConfig: { autoSelect: true, defaultTokenBudget: 1650, maxPerTurn: 5, includeReferences: true, includeExamples: true, manualPinnedIds: [] },
    skillUsage: { totals: {}, history: [] },
    skillMode: 'auto', // 'auto' | 'manual'
    manualSkillIds: [],
    editingSkillId: null,
    ghBrowseData: null,
    conversations: [],
    activeConversationId: null,
    activeConversation: null,
    experiments: [],
    hypotheses: [],
    reports: [],
    streaming: false,
    activeRunId: null,
    activeJobId: null,
    abortController: null,
    budget: { usedTokens: 0, contextWindow: 32768, utilizationPct: 0 }
  };

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /**
   * Strictly XSS-safe Markdown renderer (escapes all HTML first, then applies formatting).
   */
  function renderSafeMarkdown(rawText) {
    const src = String(rawText || '');
    if (!src.trim()) return '';

    const codeBlocks = [];
    const withPlaceholders = src.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (_m, _lang, code) => {
      const idx = codeBlocks.length;
      codeBlocks.push(`<pre><code>${escapeHtml(code.trimEnd())}</code></pre>`);
      return `\u0000CODEBLOCK_${idx}\u0000`;
    });

    const lines = withPlaceholders.split(/\r?\n/);
    const out = [];
    let inUl = false;
    let inOl = false;
    let tableRows = [];

    const flushLists = () => {
      if (inUl) { out.push('</ul>'); inUl = false; }
      if (inOl) { out.push('</ol>'); inOl = false; }
    };

    const flushTable = () => {
      if (!tableRows.length) return;
      const rows = tableRows.map(r => r.replace(/^\||\|$/g, '').split('|').map(c => c.trim()));
      let html = '<div class="res-table-scroll"><table>';
      rows.forEach((cols, idx) => {
        if (idx === 1 && cols.every(c => /^:?-{2,}:?$/.test(c))) return;
        const tag = idx === 0 ? 'th' : 'td';
        html += '<tr>' + cols.map(c => `<${tag}>${inlineMd(c)}</${tag}>`).join('') + '</tr>';
      });
      html += '</table></div>';
      out.push(html);
      tableRows = [];
    };

    const inlineMd = s => {
      let esc = escapeHtml(s);
      esc = esc.replace(/`([^`]+)`/g, '<code>$1</code>');
      esc = esc.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      esc = esc.replace(/\*([^*]+)\*/g, '<em>$1</em>');
      return esc;
    };

    for (const rawLine of lines) {
      const line = rawLine.trimEnd();
      if (/^\u0000CODEBLOCK_(\d+)\u0000$/.test(line.trim())) {
        flushLists();
        flushTable();
        const idx = Number(line.trim().match(/\d+/)[0]);
        out.push(codeBlocks[idx] || '');
        continue;
      }

      if (/^\|.+\|$/.test(line.trim())) {
        flushLists();
        tableRows.push(line.trim());
        continue;
      } else if (tableRows.length) {
        flushTable();
      }

      if (!line.trim()) {
        flushLists();
        continue;
      }

      const hMatch = line.match(/^(#{1,4})\s+(.+)$/);
      if (hMatch) {
        flushLists();
        const lvl = hMatch[1].length;
        out.push(`<h${lvl}>${inlineMd(hMatch[2])}</h${lvl}>`);
        continue;
      }

      const ulMatch = line.match(/^\s*[-*]\s+(.+)$/);
      if (ulMatch) {
        if (inOl) { out.push('</ol>'); inOl = false; }
        if (!inUl) { out.push('<ul>'); inUl = true; }
        out.push(`<li>${inlineMd(ulMatch[1])}</li>`);
        continue;
      }

      const olMatch = line.match(/^\s*\d+\.\s+(.+)$/);
      if (olMatch) {
        if (inUl) { out.push('</ul>'); inUl = false; }
        if (!inOl) { out.push('<ol>'); inOl = true; }
        out.push(`<li>${inlineMd(olMatch[1])}</li>`);
        continue;
      }

      flushLists();
      out.push(`<p>${inlineMd(line)}</p>`);
    }

    flushLists();
    flushTable();
    return out.join('');
  }

  function authHeaders(extra = {}) {
    const h = { ...extra };
    if (state.authToken) h['Authorization'] = `Bearer ${state.authToken}`;
    return h;
  }

  async function researchApi(path, opts = {}) {
    const res = await fetch(path, {
      ...opts,
      headers: authHeaders({
        ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
        ...(opts.headers || {})
      })
    });
    const text = await res.text();
    let data = {};
    try { data = JSON.parse(text); } catch { data = { error: text }; }
    if (res.status === 401 || data.authRequired) {
      state.authRequired = true;
      $('resAuthBar')?.classList.remove('hidden');
      throw new Error(data.error || 'Research Access Token required.');
    }
    if (!res.ok) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    state.authRequired = false;
    $('resAuthBar')?.classList.add('hidden');
    return data;
  }

  function toast(msg, kind = 'info') {
    window.brainResearchBridge?.toast?.(msg, kind);
  }

  function fmtNum(v, digits = 2) {
    const n = Number(v);
    if (!Number.isFinite(n)) return '—';
    return n.toFixed(digits);
  }

  function fmtSigned(v, digits = 2) {
    const n = Number(v);
    if (!Number.isFinite(n)) return '—';
    return `${n >= 0 ? '+' : ''}${n.toFixed(digits)}`;
  }

  // ==================== RENDERING HELPERS ====================
  function renderQuickPrompts() {
    const wrap = $('resQuickPrompts');
    if (!wrap) return;
    const meta = MODE_META[state.mode] || MODE_META.orderflow;
    wrap.innerHTML = meta.prompts.map((p, i) =>
      `<button type="button" class="res-quick-btn" data-prompt-idx="${i}">${escapeHtml(p)}</button>`
    ).join('');
    wrap.querySelectorAll('.res-quick-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.promptIdx);
        const prompt = meta.prompts[idx];
        if (!prompt) return;
        const inp = $('resInput');
        if (inp) inp.value = prompt;
        sendMessage();
      });
    });
  }

  function renderHeaderMeta() {
    const el = $('resHdrMeta');
    const activeProv = state.providers.find(p => p.id === state.activeProviderId) || state.providers[0];
    const mcp = state.mcpStatus;
    const mcpTxt = mcp?.connected
      ? `brain-mcp: ${mcp.toolCount} tools`
      : 'brain-mcp: connecting...';
    const routeTxt = state.routingMode || state.routerConfig?.mode || 'free_first';
    const provTxt = routeTxt === 'manual' && activeProv
      ? `Manual: ${activeProv.name} (${activeProv.modelId || 'unset'})`
      : `Router: ${routeTxt}`;
    if (el) el.textContent = `${provTxt} · ${mcpTxt}`;

    const modeMeta = MODE_META[state.mode] || MODE_META.orderflow;
    const wl = modeMeta.workload || 'quant_research';
    const mh = $('resModeHint');
    if (mh) mh.textContent = `Mode: ${modeMeta.label} · Workload: ${wl}`;

    const att = $('resAttachedDate');
    if (att) att.textContent = window.brainResearchBridge?.getCurrentSessionDate?.() || 'none';
  }

  function renderBudget(budget) {
    if (budget) state.budget = budget;
    const b = state.budget;
    const usedK = (Number(b.usedTokens || 0) / 1000).toFixed(1);
    const maxK = Math.round((Number(b.contextWindow || 32768)) / 1024);
    const pct = Math.max(0, Math.min(100, Number(b.utilizationPct || 0)));
    const txt = $('resBudgetText');
    const fill = $('resBudgetFill');
    if (txt) txt.textContent = `${usedK}K / ${maxK}K (${pct}%)${b.summarized ? ' · summarized' : ''}`;
    if (fill) {
      fill.style.width = `${pct}%`;
      fill.style.background = pct > 85 ? 'var(--bear)' : pct > 65 ? 'var(--warn)' : 'var(--accent)';
    }
  }

  function renderArtifactHtml(art) {
    if (!art) return '';
    if (art.type === 'backtest') {
      const m = art.metrics || {};
      const net = Number(m.netPts || 0);
      const isNet = art.split?.inSample?.netPts;
      const oosNet = art.split?.outOfSample?.netPts;
      const warnHtml = (art.warnings || []).length
        ? `<div class="muted small" style="margin-top:5px">Flags: ${escapeHtml(art.warnings.join(' · '))}</div>`
        : '';
      return `
        <div class="res-card">
          <div class="res-card-hdr">
            <span class="res-card-title">${escapeHtml(art.title || 'Backtest')}</span>
            <span class="mono small muted">${art.stop != null ? `SL ${art.stop} / TP ${art.target}` : ''} · Risk: ${escapeHtml(art.overfittingRisk || 'n/a')}</span>
          </div>
          <div class="res-kpi-grid">
            <div class="res-kpi"><div class="res-kpi-k">Trades</div><div class="res-kpi-v">${escapeHtml(m.trades ?? 0)}</div></div>
            <div class="res-kpi"><div class="res-kpi-k">Win Rate</div><div class="res-kpi-v">${fmtNum(m.winRatePct, 1)}%</div></div>
            <div class="res-kpi"><div class="res-kpi-k">Profit Factor</div><div class="res-kpi-v ${Number(m.profitFactor) >= 1.2 ? 'pos' : ''}">${fmtNum(m.profitFactor, 2)}</div></div>
            <div class="res-kpi"><div class="res-kpi-k">Net Pts</div><div class="res-kpi-v ${net >= 0 ? 'pos' : 'neg'}">${fmtSigned(net, 2)}</div></div>
            <div class="res-kpi"><div class="res-kpi-k">Expectancy</div><div class="res-kpi-v">${fmtSigned(m.expectancyPts, 2)}</div></div>
            <div class="res-kpi"><div class="res-kpi-k">Max DD</div><div class="res-kpi-v neg">${fmtNum(m.maxDdPts, 2)}</div></div>
          </div>
          ${(isNet != null || oosNet != null) ? `
            <div class="res-split-row">
              <span>IS Net: <b class="${Number(isNet) >= 0 ? 'pos' : 'neg'}">${fmtSigned(isNet, 2)} pts</b></span>
              <span>OOS Net: <b class="${Number(oosNet) >= 0 ? 'pos' : 'neg'}">${fmtSigned(oosNet, 2)} pts</b></span>
            </div>` : ''}
          ${warnHtml}
        </div>
      `;
    }

    if (art.type === 'comparison' && Array.isArray(art.rows)) {
      const body = art.rows.map(r => `
        <tr>
          <td title="${escapeHtml(r.name)}">${escapeHtml(r.name)}</td>
          <td>${escapeHtml(r.trades ?? '—')}</td>
          <td>${fmtNum(r.winRatePct, 1)}%</td>
          <td>${fmtNum(r.profitFactor, 2)}</td>
          <td class="${Number(r.netPts) >= 0 ? 'pos' : 'neg'}">${fmtSigned(r.netPts, 1)}</td>
          <td class="${r.oosNetPts == null ? '' : (Number(r.oosNetPts) >= 0 ? 'pos' : 'neg')}">${r.oosNetPts != null ? fmtSigned(r.oosNetPts, 1) : '—'}</td>
        </tr>
      `).join('');
      return `
        <div class="res-card">
          <div class="res-card-hdr">
            <span class="res-card-title">${escapeHtml(art.title || 'Comparison')}</span>
          </div>
          <div class="res-table-scroll">
            <table class="res-comp-table">
              <thead><tr><th>Candidate</th><th>Tr</th><th>WR</th><th>PF</th><th>Net</th><th>OOS</th></tr></thead>
              <tbody>${body}</tbody>
            </table>
          </div>
        </div>
      `;
    }

    if (art.type === 'orderflow') {
      const s = art.summary || {};
      const sigs = (s.topSignals || []).map(x => typeof x === 'string' ? x : `${x.key || x.name || ''}:${x.count ?? ''}`).join(', ');
      return `
        <div class="res-card">
          <div class="res-card-hdr">
            <span class="res-card-title">${escapeHtml(art.title || 'Order-Flow Snapshot')}</span>
            <span class="mono small muted">${escapeHtml(s.dominantRegime || '')}</span>
          </div>
          <div class="res-kpi-grid">
            <div class="res-kpi"><div class="res-kpi-k">Bars</div><div class="res-kpi-v">${escapeHtml(s.bars ?? '—')}</div></div>
            <div class="res-kpi"><div class="res-kpi-k">Volume</div><div class="res-kpi-v">${escapeHtml(s.totalVolume ?? '—')}</div></div>
            <div class="res-kpi"><div class="res-kpi-k">Net Delta</div><div class="res-kpi-v ${Number(s.netDelta) >= 0 ? 'pos' : 'neg'}">${fmtSigned(s.netDelta, 0)}</div></div>
          </div>
          ${sigs ? `<div class="muted small mono" style="margin-top:6px">Top signals: ${escapeHtml(sigs)}</div>` : ''}
        </div>
      `;
    }
    return '';
  }

  function renderHighlightsStripHtml(highlights, msgId) {
    if (!Array.isArray(highlights) || !highlights.length) return '';
    return `
      <div class="res-hl-strip">
        ${highlights.slice(0, 10).map((h, i) => `
          <button type="button" class="res-hl-btn" data-hl-msg="${escapeHtml(msgId)}" data-hl-idx="${i}" title="${escapeHtml(h.detail || '')}">
            <span>Highlight</span>
            <span>${escapeHtml(h.date || '')} #${escapeHtml(h.localIndex ?? '')}</span>
            <span>${escapeHtml(String(h.label || '').slice(0, 22))}</span>
          </button>
        `).join('')}
      </div>
    `;
  }

  function renderTimelineHtml(events) {
    if (!Array.isArray(events) || !events.length) return '';
    const rows = events.map(ev => `
      <div class="res-tl-row ${ev.status === 'error' ? 'error' : ''}">
        <span class="res-tl-name">${escapeHtml(ev.tool)}</span>
        <span class="res-tl-sum" title="${escapeHtml(ev.summary || '')}">${escapeHtml(ev.summary || ev.status || '')}</span>
        <span class="res-tl-ms">${ev.elapsedMs != null ? `${ev.elapsedMs}ms` : '...'}</span>
      </div>
    `).join('');
    return `
      <details class="res-timeline" ${events.some(e => e.status === 'running') ? 'open' : ''}>
        <summary>MCP Tool Execution Timeline (${events.length} call${events.length === 1 ? '' : 's'})</summary>
        <div class="res-timeline-items">${rows}</div>
      </details>
    `;
  }

  function renderMessages() {
    const msgsWrap = $('resMessages');
    const welcome = $('resWelcome');
    const conv = state.activeConversation;
    const msgs = conv?.messages || [];

    if (welcome) welcome.classList.toggle('hidden', msgs.length > 0);
    if (!msgsWrap) return;

    msgsWrap.innerHTML = msgs.map(m => {
      const isUser = m.role === 'user';
      const bodyHtml = isUser
        ? `<p>${escapeHtml(m.content || '').replace(/\n/g, '<br>')}</p>`
        : renderSafeMarkdown(m.content || '');
      const tlHtml = !isUser ? renderTimelineHtml(m.toolEvents) : '';
      const artHtml = !isUser && (m.artifacts || []).length
        ? `<div class="res-artifacts">${m.artifacts.map(renderArtifactHtml).join('')}</div>`
        : '';
      const hlHtml = !isUser ? renderHighlightsStripHtml(m.chartHighlights, m.id) : '';
      const badgeTxt = !isUser && m.toolCallingMode ? ` · ${m.toolCallingMode}` : '';
      const skillsTxt = !isUser && Array.isArray(m.skillsUsed) && m.skillsUsed.length
        ? `<div class="muted small mono" style="margin-top:6px">Skills: ${escapeHtml(m.skillsUsed.map(s => `${s.id}@${s.version || '1.0.0'}`).join(', '))}</div>`
        : '';

      return `
        <article class="res-msg ${isUser ? 'user' : 'assistant'}" data-msg-id="${escapeHtml(m.id || '')}">
          <div class="res-msg-hdr">
            <span class="res-msg-role">${isUser ? 'You' : 'BRAIN Research Agent'}</span>
            <span class="mono">${escapeHtml(MODE_META[m.mode]?.label || m.mode || '')}${escapeHtml(badgeTxt)}</span>
          </div>
          ${tlHtml}
          <div class="res-msg-body">${bodyHtml}</div>
          ${skillsTxt}
          ${artHtml}
          ${hlHtml}
        </article>
      `;
    }).join('');

    // Wire clickable Highlight on Chart buttons
    msgsWrap.querySelectorAll('.res-hl-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const mid = btn.dataset.hlMsg;
        const idx = Number(btn.dataset.hlIdx);
        const msg = (state.activeConversation?.messages || []).find(x => x.id === mid);
        const hl = msg?.chartHighlights?.[idx];
        if (!hl) return;
        window.brainResearchBridge?.highlightOnChart({
          date: hl.date,
          bars: [hl],
          focusLocalIndex: hl.localIndex
        });
      });
    });

    const scroll = $('resChatScroll');
    if (scroll) scroll.scrollTop = scroll.scrollHeight;

    renderResultsInspector();
  }

  function renderResultsInspector() {
    const conv = state.activeConversation;
    const hls = conv?.chartHighlights || [];
    const arts = conv?.artifacts || [];

    if ($('resHlCount')) $('resHlCount').textContent = String(hls.length);
    if ($('resArtCount')) $('resArtCount').textContent = String(arts.length);

    const hlList = $('resHlList');
    if (hlList) {
      if (!hls.length) {
        hlList.innerHTML = '<div class="muted small">Inspect bars or run order-flow analysis to populate clickable chart markers.</div>';
      } else {
        hlList.innerHTML = hls.slice(0, 20).map((h, i) => `
          <div class="res-list-card">
            <div class="res-list-card-top">
              <span class="res-list-card-title">${escapeHtml(h.label || `Bar #${h.localIndex}`)}</span>
              <button type="button" class="nt-btn compact" data-insp-hl="${i}">Chart</button>
            </div>
            <div class="res-list-card-meta">${escapeHtml(h.date || '')} · #${escapeHtml(h.localIndex ?? '')} ${h.price != null ? `· ${fmtNum(h.price, 2)}` : ''}</div>
            ${h.detail ? `<div class="muted small">${escapeHtml(h.detail)}</div>` : ''}
          </div>
        `).join('');
        hlList.querySelectorAll('[data-insp-hl]').forEach(btn => {
          btn.addEventListener('click', () => {
            const h = hls[Number(btn.dataset.inspHl)];
            if (!h) return;
            window.brainResearchBridge?.highlightOnChart({
              date: h.date,
              bars: [h],
              focusLocalIndex: h.localIndex
            });
          });
        });
      }
    }

    const artList = $('resArtList');
    if (artList) {
      if (!arts.length) {
        artList.innerHTML = '<div class="muted small">Backtest cards and signal combination comparisons appear here automatically.</div>';
      } else {
        artList.innerHTML = arts.slice(0, 12).map(renderArtifactHtml).join('');
      }
    }
  }

  function renderConversationsList() {
    const list = $('resConvList');
    if ($('resConvCount')) $('resConvCount').textContent = String(state.conversations.length);
    if (!list) return;
    if (!state.conversations.length) {
      list.innerHTML = '<div class="muted small res-empty-hint">No sessions yet</div>';
      return;
    }
    list.innerHTML = state.conversations.map(c => `
      <div class="res-conv-item ${c.id === state.activeConversationId ? 'active' : ''}" data-conv-id="${escapeHtml(c.id)}">
        <div style="min-width:0;flex:1">
          <div class="res-conv-title" title="${escapeHtml(c.title)}">${escapeHtml(c.title)}</div>
          <div class="res-conv-meta mono">${escapeHtml(c.mode || 'orderflow')} · ${c.messageCount || 0} msgs</div>
        </div>
        <button type="button" class="res-conv-del" data-del-conv="${escapeHtml(c.id)}" title="Delete conversation">✕</button>
      </div>
    `).join('');

    list.querySelectorAll('.res-conv-item').forEach(row => {
      row.addEventListener('click', e => {
        if (e.target.closest('.res-conv-del')) return;
        loadConversation(row.dataset.convId);
      });
    });
    list.querySelectorAll('.res-conv-del').forEach(btn => {
      btn.addEventListener('click', async e => {
        e.stopPropagation();
        const cid = btn.dataset.delConv;
        try {
          await researchApi(`/api/research/conversations/${encodeURIComponent(cid)}`, { method: 'DELETE' });
          if (state.activeConversationId === cid) {
            state.activeConversationId = null;
            state.activeConversation = null;
            renderMessages();
          }
          await refreshConversations();
        } catch (err) {
          toast(err.message, 'err');
        }
      });
    });
  }

  function renderHypotheses() {
    const list = $('resHypList');
    if (!list) return;
    if (!state.hypotheses.length) {
      list.innerHTML = '<div class="muted small">No hypotheses tracked yet.</div>';
      return;
    }
    list.innerHTML = state.hypotheses.map(h => `
      <div class="res-list-card">
        <div class="res-list-card-top">
          <span class="res-list-card-title">${escapeHtml(h.title)}</span>
          <select class="nt-select compact res-hyp-st" data-hyp-id="${escapeHtml(h.id)}">
            ${['proposed', 'testing', 'supported', 'rejected', 'inconclusive'].map(s =>
              `<option value="${s}" ${h.status === s ? 'selected' : ''}>${s}</option>`
            ).join('')}
          </select>
        </div>
        ${h.statement ? `<div class="small">${escapeHtml(h.statement)}</div>` : ''}
        <div class="res-list-card-top" style="margin-top:2px">
          <button type="button" class="nt-btn compact" data-test-hyp="${escapeHtml(h.id)}">Test in Chat</button>
          <button type="button" class="res-conv-del" data-del-hyp="${escapeHtml(h.id)}" title="Delete">✕</button>
        </div>
      </div>
    `).join('');

    list.querySelectorAll('.res-hyp-st').forEach(sel => {
      sel.addEventListener('change', async () => {
        const h = state.hypotheses.find(x => x.id === sel.dataset.hypId);
        if (!h) return;
        try {
          await researchApi('/api/research/hypotheses', {
            method: 'POST',
            body: JSON.stringify({ ...h, status: sel.value })
          });
          await refreshMemory();
        } catch (err) { toast(err.message, 'err'); }
      });
    });

    list.querySelectorAll('[data-test-hyp]').forEach(btn => {
      btn.addEventListener('click', () => {
        const h = state.hypotheses.find(x => x.id === btn.dataset.testHyp);
        if (!h) return;
        setMode('backtest');
        const inp = $('resInput');
        if (inp) inp.value = `Test research hypothesis "${h.title}": ${h.statement || h.title}. Use realistic NQ commission and slippage and report IS/OOS validation.`;
        inp?.focus();
      });
    });

    list.querySelectorAll('[data-del-hyp]').forEach(btn => {
      btn.addEventListener('click', async () => {
        try {
          await researchApi(`/api/research/hypotheses/${encodeURIComponent(btn.dataset.delHyp)}`, { method: 'DELETE' });
          await refreshMemory();
        } catch (err) { toast(err.message, 'err'); }
      });
    });
  }

  function renderExperiments() {
    const list = $('resExpList');
    if (!list) return;
    if (!state.experiments.length) {
      list.innerHTML = '<div class="muted small">Experiments from backtests, combos, and optimizations are stored automatically.</div>';
      return;
    }
    list.innerHTML = state.experiments.slice(0, 30).map(e => {
      const m = e.metrics || {};
      const net = Number(m.netPts ?? 0);
      return `
        <div class="res-list-card">
          <div class="res-list-card-top">
            <span class="res-list-card-title">${escapeHtml(e.name)}</span>
            <span class="mono small ${net >= 0 ? 'pos' : 'neg'}">${fmtSigned(net, 1)} pts</span>
          </div>
          <div class="res-list-card-meta">
            Tr ${escapeHtml(m.trades ?? '—')} · WR ${fmtNum(m.winRatePct ?? m.wr, 1)}% · PF ${fmtNum(m.profitFactor ?? m.pf, 2)} · Risk ${escapeHtml(e.overfittingRisk || 'n/a')}
          </div>
        </div>
      `;
    }).join('');
  }

  function renderReports() {
    const list = $('resRepList');
    if (!list) return;
    if (!state.reports.length) {
      list.innerHTML = '<div class="muted small">Reports generated in Research Report mode are persisted automatically.</div>';
      return;
    }
    list.innerHTML = state.reports.map(r => `
      <div class="res-list-card">
        <div class="res-list-card-top">
          <span class="res-list-card-title">${escapeHtml(r.title)}</span>
          <div class="res-inline-btns">
            <button type="button" class="nt-btn compact" data-view-rep="${escapeHtml(r.id)}">Open</button>
            <button type="button" class="res-conv-del" data-del-rep="${escapeHtml(r.id)}" title="Delete">✕</button>
          </div>
        </div>
        <div class="res-list-card-meta">${new Date(r.createdAt || Date.now()).toLocaleString()}</div>
      </div>
    `).join('');

    list.querySelectorAll('[data-view-rep]').forEach(btn => {
      btn.addEventListener('click', () => {
        const rep = state.reports.find(x => x.id === btn.dataset.viewRep);
        if (!rep) return;
        $('resRepViewerWrap')?.classList.remove('hidden');
        if ($('resRepViewerTitle')) $('resRepViewerTitle').textContent = rep.title;
        if ($('resRepViewer')) $('resRepViewer').innerHTML = `<div class="res-msg-body">${renderSafeMarkdown(rep.markdown)}</div>`;
      });
    });

    list.querySelectorAll('[data-del-rep]').forEach(btn => {
      btn.addEventListener('click', async () => {
        try {
          await researchApi(`/api/research/reports/${encodeURIComponent(btn.dataset.delRep)}`, { method: 'DELETE' });
          await refreshReports();
        } catch (err) { toast(err.message, 'err'); }
      });
    });
  }

  function toggleProviderFieldVisibility(type) {
    const isRt = RUNTIME_TYPES.has(type);
    $('resHttpFields')?.classList.toggle('hidden', isRt);
    $('resRuntimeFields')?.classList.toggle('hidden', !isRt);
  }

  function applyPresetToForm(presetKey) {
    const preset = state.presets.find(x => x.presetKey === presetKey);
    if (!preset) return;
    const idExists = state.providers.some(p => p.id === preset.presetKey);
    const nextId = idExists ? `${preset.presetKey}-${Date.now().toString(36).slice(-4)}` : preset.presetKey;
    if ($('resProvId')) $('resProvId').value = nextId;
    if ($('resProvPresetKey')) $('resProvPresetKey').value = preset.presetKey;
    if ($('resProvName')) $('resProvName').value = preset.label;
    if ($('resProvType')) $('resProvType').value = preset.type;
    if ($('resProvBilling')) $('resProvBilling').value = preset.billingModel || 'local_free';
    if ($('resProvBaseUrl')) $('resProvBaseUrl').value = preset.baseUrl || '';
    if ($('resProvApiKey')) $('resProvApiKey').value = '';
    if ($('resProvKeyStatus')) {
      $('resProvKeyStatus').textContent = preset.apiKeyEnvVar ? `(env: ${preset.apiKeyEnvVar} or enter key)` : '(not required / not set)';
    }
    if ($('resProvRuntimeCmd')) $('resProvRuntimeCmd').value = '';
    if ($('resProvRuntimeArgs')) $('resProvRuntimeArgs').value = Array.isArray(preset.runtimeArgs) ? preset.runtimeArgs.join(' ') : '';
    if ($('resProvEffort')) $('resProvEffort').value = preset.reasoningEffort || preset.thinkingLevel || 'medium';
    if ($('resProvModel')) $('resProvModel').value = preset.modelId || '';
    if ($('resProvCtx')) $('resProvCtx').value = preset.contextWindow || 32768;
    if ($('resProvMaxOut')) $('resProvMaxOut').value = preset.maxOutputTokens || 2048;
    if ($('resProvTemp')) $('resProvTemp').value = 0.2;
    if ($('resProvToolMode')) $('resProvToolMode').value = preset.toolCallingMode || 'auto';
    if ($('resProvQuality')) $('resProvQuality').value = preset.qualityTier || 'standard';
    if ($('resProvPriority')) $('resProvPriority').value = 75;
    if ($('resProvPriceIn')) $('resProvPriceIn').value = preset.pricing?.inputPer1M ?? 0;
    if ($('resProvPriceOut')) $('resProvPriceOut').value = preset.pricing?.outputPer1M ?? 0;
    const wls = new Set(preset.allowedWorkloads || ['quant_research', 'interactive_coding', 'dev_assist']);
    if ($('chkResWlQuant')) $('chkResWlQuant').checked = wls.has('quant_research');
    if ($('chkResWlCode')) $('chkResWlCode').checked = wls.has('interactive_coding') || wls.has('dev_assist');
    if ($('chkResProvEnabled')) $('chkResProvEnabled').checked = true;
    if ($('chkResProvPaidOk')) $('chkResProvPaidOk').checked = false;
    if ($('resProvHeaders')) $('resProvHeaders').value = '';
    toggleProviderFieldVisibility(preset.type);
    $('resDiscoveredModels')?.classList.add('hidden');
  }

  function renderProvidersUI(selectedId = null) {
    const sel = $('resProvSelect');
    const quick = $('resQuickProvider');
    const presetSel = $('resProvPreset');
    const targetId = selectedId || state.activeProviderId || state.providers[0]?.id || '';

    const optsHtml = state.providers.map(p =>
      `<option value="${escapeHtml(p.id)}" ${p.id === targetId ? 'selected' : ''}>${escapeHtml(p.name)}${p.id === state.activeProviderId ? ' ★' : ''}</option>`
    ).join('');

    if (sel) sel.innerHTML = optsHtml;
    if (quick) {
      quick.innerHTML = state.providers.map(p =>
        `<option value="${escapeHtml(p.id)}" ${p.id === state.activeProviderId ? 'selected' : ''}>${escapeHtml(p.name)}</option>`
      ).join('');
    }
    if (presetSel && state.presets.length) {
      presetSel.innerHTML = '<option value="">Load Preset...</option>' +
        state.presets.map(pr => `<option value="${escapeHtml(pr.presetKey)}">${escapeHtml(pr.label)} [${escapeHtml(BILLING_LABELS[pr.billingModel] || pr.billingModel)}]</option>`).join('');
    }

    const p = state.providers.find(x => x.id === targetId) || state.providers[0];
    if (!p) return;

    if ($('resProvId')) $('resProvId').value = p.id;
    if ($('resProvPresetKey')) $('resProvPresetKey').value = p.presetKey || p.type || '';
    if ($('resProvName')) $('resProvName').value = p.name || '';
    if ($('resProvType')) $('resProvType').value = p.type || 'openai-compatible';
    if ($('resProvBilling')) $('resProvBilling').value = p.billingModel || 'local_free';
    if ($('resProvBaseUrl')) $('resProvBaseUrl').value = p.baseUrl || '';
    if ($('resProvApiKey')) $('resProvApiKey').value = '';
    if ($('resProvKeyStatus')) {
      $('resProvKeyStatus').textContent = p.hasApiKey
        ? `(saved ${p.apiKeyMask} via ${p.apiKeySource})`
        : (p.apiKeyEnvVar ? `(not set · env ${p.apiKeyEnvVar})` : '(not set)');
    }
    if ($('resProvRuntimeCmd')) $('resProvRuntimeCmd').value = p.runtimeCommand || '';
    if ($('resProvRuntimeArgs')) $('resProvRuntimeArgs').value = Array.isArray(p.runtimeArgs) ? p.runtimeArgs.join(' ') : '';
    if ($('resProvEffort')) $('resProvEffort').value = p.reasoningEffort || p.thinkingLevel || 'medium';
    if ($('resProvModel')) $('resProvModel').value = p.modelId || '';
    if ($('resProvCtx')) $('resProvCtx').value = p.contextWindow || 32768;
    if ($('resProvMaxOut')) $('resProvMaxOut').value = p.maxOutputTokens || 2048;
    if ($('resProvTemp')) $('resProvTemp').value = p.temperature ?? 0.2;
    if ($('resProvToolMode')) $('resProvToolMode').value = p.toolCallingMode || 'auto';
    if ($('resProvQuality')) $('resProvQuality').value = p.qualityTier || 'standard';
    if ($('resProvPriority')) $('resProvPriority').value = p.priority ?? 50;
    if ($('resProvPriceIn')) $('resProvPriceIn').value = p.pricing?.inputPer1M ?? 0;
    if ($('resProvPriceOut')) $('resProvPriceOut').value = p.pricing?.outputPer1M ?? 0;
    const wls = new Set(p.allowedWorkloads || ['quant_research', 'interactive_coding', 'dev_assist']);
    if ($('chkResWlQuant')) $('chkResWlQuant').checked = wls.has('quant_research');
    if ($('chkResWlCode')) $('chkResWlCode').checked = wls.has('interactive_coding') || wls.has('dev_assist');
    if ($('chkResProvEnabled')) $('chkResProvEnabled').checked = p.enabled !== false;
    if ($('chkResProvPaidOk')) $('chkResProvPaidOk').checked = Boolean(p.paidFallbackApproved);
    if ($('resProvHeaders')) {
      const h = p.customHeaders && Object.keys(p.customHeaders).length ? JSON.stringify(p.customHeaders, null, 2) : '';
      $('resProvHeaders').value = h;
    }
    toggleProviderFieldVisibility(p.type || 'openai-compatible');
    $('resDiscoveredModels')?.classList.add('hidden');
    renderHeaderMeta();
  }

  function renderRouterUI() {
    const cfg = state.routerConfig;
    if (cfg) {
      state.routingMode = cfg.mode || 'free_first';
      if ($('resQuickRoutingMode')) $('resQuickRoutingMode').value = state.routingMode;
      if ($('resRouterMode')) $('resRouterMode').value = state.routingMode;
      if ($('chkResAllowPaidFallback')) $('chkResAllowPaidFallback').checked = Boolean(cfg.allowPaidFallback);
      if ($('chkResAllowRestricted')) $('chkResAllowRestricted').checked = Boolean(cfg.allowRestrictedRuntime);
      if ($('chkResGatewayEnabled')) $('chkResGatewayEnabled').checked = Boolean(cfg.gatewayEnabled);
      if ($('resRouterCostCap')) $('resRouterCostCap').value = cfg.globalDailyCostLimitUsd ?? 5;
      if ($('resRouterReqCap')) $('resRouterReqCap').value = cfg.globalDailyRequestLimit ?? 0;
    }

    const gw = state.gatewayStatus;
    const gwEl = $('resGatewayStatus');
    if (gwEl) {
      if (!cfg?.gatewayEnabled) gwEl.textContent = 'Gateway execution: disabled';
      else if (!gw?.configured) gwEl.textContent = 'Gateway execution: enabled, but BRAIN_GATEWAY_MCP_COMMAND is not configured';
      else if (gw.connected) gwEl.textContent = `Gateway execution: connected · ${gw.toolCount} isolated tools`;
      else gwEl.textContent = `Gateway execution: enabled · waiting for connection${gw.lastError ? ' · ' + gw.lastError : ''}`;
    }

    const stats = state.routerStats;
    const totalsEl = $('resDailyTotals');
    const wrap = $('resRouterStatsWrap');
    if (totalsEl && stats?.totals) {
      totalsEl.textContent = `${stats.totals.dailyRequests || 0} req · $${Number(stats.totals.dailyCostUsd || 0).toFixed(3)}`;
    }
    if (wrap && stats?.providers) {
      if (!stats.providers.length) {
        wrap.innerHTML = '<div class="muted small">No providers configured.</div>';
      } else {
        const rows = stats.providers.map(r => {
          const inCooldown = r.cooldownRemainingMs > 0;
          const dotCls = !r.enabled ? 'warn' : inCooldown ? 'err' : r.lastError && r.successCount === 0 ? 'warn' : 'ok';
          const toolTxt = r.toolCallScore != null ? `${r.toolCallScore}` : '—';
          const latTxt = r.avgLatencyMs != null ? `${r.avgLatencyMs}ms` : '—';
          const okTxt = r.successRatePct != null ? `${r.successRatePct}%` : '—';
          const stTxt = inCooldown ? `CD ${Math.ceil(r.cooldownRemainingMs / 1000)}s` : (BILLING_LABELS[r.billingModel] || r.billingModel);
          return `
            <tr>
              <td title="${escapeHtml(r.name)} · ${escapeHtml(r.lastError || stTxt)}"><span class="res-status-dot ${dotCls}"></span>${escapeHtml(r.name)}</td>
              <td>${r.dailyRequests || 0}</td>
              <td>${okTxt}</td>
              <td>${latTxt}</td>
              <td>${toolTxt}</td>
              <td>${escapeHtml(stTxt)}</td>
            </tr>
          `;
        }).join('');
        wrap.innerHTML = `
          <table class="res-router-stats-table">
            <thead><tr><th>Provider</th><th>Req</th><th>OK%</th><th>Lat</th><th>Tool</th><th>Tier / St</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        `;
      }
    }
    renderHeaderMeta();
  }

  function renderRuntimesUI() {
    const wrap = $('resRuntimesList');
    if (!wrap) return;
    if (!state.runtimes.length) {
      wrap.innerHTML = '<div class="muted small">Click Re-Scan to inspect installed Codex, Antigravity, OpenCode, and ACP runtimes.</div>';
      return;
    }
    wrap.innerHTML = state.runtimes.map(rt => {
      const dotCls = rt.installed && rt.authenticated ? 'ok' : rt.installed ? 'warn' : 'err';
      const stLabel = rt.installed && rt.authenticated
        ? 'Installed & Ready'
        : rt.installed
          ? 'Installed (Auth needed)'
          : 'Not installed';
      return `
        <div class="res-runtime-card">
          <div class="res-list-card-top">
            <span class="res-list-card-title"><span class="res-status-dot ${dotCls}"></span>${escapeHtml(rt.name)}</span>
            <span class="mono small muted">${escapeHtml(stLabel)}</span>
          </div>
          <div class="res-list-card-meta">
            Tier: ${escapeHtml(BILLING_LABELS[rt.billingModel] || rt.billingModel)} · Workloads: ${escapeHtml((rt.allowedWorkloads || []).join(', '))}
          </div>
          <div class="muted small">${escapeHtml(rt.statusDetail || rt.subscriptionNote || '')}</div>
          <div class="res-runtime-cmds">
            ${rt.binaryPath ? `<div><b>Bin:</b> ${escapeHtml(rt.binaryPath)}${rt.version ? ` (${escapeHtml(rt.version)})` : ''}</div>` : ''}
            ${!rt.installed ? `<div><b>Install:</b> ${escapeHtml(rt.installCommand)}</div>` : ''}
            ${rt.loginCommand ? `<div><b>Login:</b> ${escapeHtml(rt.loginCommand)}</div>` : ''}
          </div>
        </div>
      `;
    }).join('');
  }

  function renderCheckpointsUI() {
    const cps = state.checkpoints || [];
    const bar = $('resCpBar');
    const sum = $('resCpSummary');
    if (bar) {
      if (cps.length && !state.streaming) {
        const latest = cps[0];
        bar.classList.remove('hidden');
        if (sum) {
          sum.textContent = `Paused run (${latest.mode || 'orderflow'} · step ${latest.step || 0}/${latest.maxSteps || 8}): ${String(latest.prompt || '').slice(0, 64)}`;
        }
      } else {
        bar.classList.add('hidden');
      }
    }

    const list = $('resCheckpointsList');
    if (!list) return;
    if (!cps.length) {
      list.innerHTML = '<div class="muted small">No interrupted runs waiting to resume.</div>';
      return;
    }
    list.innerHTML = cps.map(cp => `
      <div class="res-list-card">
        <div class="res-list-card-top">
          <span class="res-list-card-title">${escapeHtml(MODE_META[cp.mode]?.label || cp.mode || 'Run')} · Step ${escapeHtml(cp.step || 0)}/${escapeHtml(cp.maxSteps || 8)}</span>
          <div class="res-inline-btns">
            <button type="button" class="nt-btn primary compact" data-resume-cp="${escapeHtml(cp.runId)}">Resume</button>
            <button type="button" class="res-conv-del" data-del-cp="${escapeHtml(cp.runId)}" title="Dismiss checkpoint">✕</button>
          </div>
        </div>
        <div class="small">${escapeHtml(String(cp.prompt || '').slice(0, 120))}</div>
        <div class="res-list-card-meta">${escapeHtml(cp.status || 'paused')}${cp.error ? ` · ${escapeHtml(cp.error)}` : ''}</div>
      </div>
    `).join('');

    list.querySelectorAll('[data-resume-cp]').forEach(btn => {
      btn.addEventListener('click', () => resumeCheckpointRun(btn.dataset.resumeCp));
    });
    list.querySelectorAll('[data-del-cp]').forEach(btn => {
      btn.addEventListener('click', async () => {
        try {
          await researchApi(`/api/research/checkpoints/${encodeURIComponent(btn.dataset.delCp)}`, { method: 'DELETE' });
          await refreshCheckpoints();
        } catch (err) { toast(err.message, 'err'); }
      });
    });
  }

  function renderMcpTools() {
    if ($('resMcpToolCount')) $('resMcpToolCount').textContent = String(state.mcpTools.length);
    const wrap = $('resMcpToolList');
    if (!wrap) return;
    if (!state.mcpTools.length) {
      wrap.innerHTML = '<div class="muted small">No MCP tools discovered yet.</div>';
      return;
    }
    wrap.innerHTML = state.mcpTools.map(t => `
      <div class="res-list-card">
        <div class="res-list-card-title mono" style="font-size:11.5px;color:var(--accent-text)">${escapeHtml(t.name)}</div>
        <div class="muted small">${escapeHtml(t.description || '')}</div>
      </div>
    `).join('');
  }

  // ==================== SKILLS MANAGER RENDERING ====================
  function renderSkillsSummaryIndicators() {
    const activeSkills = state.skills.filter(s => s.approved && s.enabled);
    const pendingCount = state.skills.filter(s => !s.approved).length;
    const tabBtn = $('btnResTabSkills');
    if (tabBtn) {
      tabBtn.textContent = pendingCount > 0 ? `Skills (${pendingCount})` : 'Skills';
    }
    const line = $('resSkillsLine');
    if (line) {
      const modeLbl = state.skillMode === 'manual'
        ? `Manual (${state.manualSkillIds.length})`
        : (state.skillsConfig?.autoSelect !== false ? 'Auto' : 'Manual');
      line.textContent = pendingCount > 0
        ? `Skills: ${activeSkills.length} active · ${pendingCount} pending approval`
        : `Skills: ${activeSkills.length}/${state.skills.length} active · ${modeLbl}`;
    }
    const cntEl = $('resComposerSkillCount');
    if (cntEl) {
      cntEl.textContent = state.skillMode === 'manual'
        ? `${state.manualSkillIds.length} pin`
        : `${activeSkills.length} on`;
    }
    const modeSel = $('resComposerSkillMode');
    if (modeSel) modeSel.value = state.skillMode;
    $('resComposerManualWrap')?.classList.toggle('hidden', state.skillMode !== 'manual');
  }

  function renderComposerManualSkills() {
    const grid = $('resComposerManualGrid');
    if (!grid) return;
    const approved = state.skills.filter(s => s.approved && s.enabled);
    if (!approved.length) {
      grid.innerHTML = '<div class="muted small">No active approved skills available.</div>';
      return;
    }
    const selectedSet = new Set(state.manualSkillIds);
    grid.innerHTML = approved.map(s => `
      <label title="${escapeHtml(s.description || s.title)}">
        <input type="checkbox" class="res-manual-skill-chk" value="${escapeHtml(s.id)}" ${selectedSet.has(s.id) ? 'checked' : ''}>
        <span>${escapeHtml(s.title || s.id)}</span>
      </label>
    `).join('');

    grid.querySelectorAll('.res-manual-skill-chk').forEach(chk => {
      chk.addEventListener('change', () => {
        const next = new Set(state.manualSkillIds);
        if (chk.checked) next.add(chk.value);
        else next.delete(chk.value);
        state.manualSkillIds = Array.from(next);
        renderSkillsSummaryIndicators();
      });
    });
  }

  function renderSkillsConfigUI() {
    const cfg = state.skillsConfig || {};
    if ($('chkSkillAutoSelect')) $('chkSkillAutoSelect').checked = cfg.autoSelect !== false;
    if ($('resSkillTokenBudget')) $('resSkillTokenBudget').value = cfg.defaultTokenBudget || 1650;
    if ($('resSkillMaxCount')) $('resSkillMaxCount').value = cfg.maxPerTurn || 5;
    if ($('chkSkillRefs')) $('chkSkillRefs').checked = cfg.includeReferences !== false;
    if ($('chkSkillExs')) $('chkSkillExs').checked = cfg.includeExamples !== false;
  }

  function renderSkillsListUI() {
    renderSkillsSummaryIndicators();
    renderComposerManualSkills();
    const wrap = $('resSkillsList');
    if ($('resSkillCount')) $('resSkillCount').textContent = String(state.skills.length);
    if (!wrap) return;

    const q = ($('resSkillSearch')?.value || '').trim().toLowerCase();
    const catFilter = $('resSkillCatFilter')?.value || 'all';
    const statusFilter = $('resSkillStatusFilter')?.value || 'all';

    const filtered = state.skills.filter(s => {
      if (catFilter !== 'all' && (s.category || 'project') !== catFilter) return false;
      if (statusFilter === 'active' && !(s.approved && s.enabled)) return false;
      if (statusFilter === 'pending' && s.approved) return false;
      if (statusFilter === 'disabled' && (s.enabled || !s.approved)) return false;
      if (q) {
        const hay = [s.id, s.title, s.description, s.category, ...(s.tags || []), ...(s.sources || [])].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (!filtered.length) {
      wrap.innerHTML = '<div class="muted small">No skills match the active search or filter criteria.</div>';
      return;
    }

    wrap.innerHTML = filtered.map(s => {
      const cardCls = !s.approved ? 'pending' : (!s.enabled ? 'disabled' : '');
      const statusCls = !s.approved ? 'pending' : (s.enabled ? 'ok' : 'off');
      const statusTxt = !s.approved
        ? 'Pending Approval'
        : (s.enabled ? (s.trustLevel === 'untrusted' ? 'Approved Import' : 'Active') : 'Disabled');
      const depsTxt = (s.dependencies || []).length
        ? `Deps: ${s.dependencies.map(d => d.id).join(', ')}`
        : '';
      const srcTxt = (s.sources || []).length
        ? `Src: ${s.sources.slice(0, 3).join(', ')}`
        : (s.provenance?.repo ? `GitHub: ${s.provenance.owner}/${s.provenance.repo}@${String(s.provenance.commitSha || '').slice(0, 7)}` : '');
      const warnHtml = (s.securityWarnings || []).length
        ? `<div class="res-skill-warn-box">${escapeHtml(s.securityWarnings.join(' · '))}</div>`
        : '';

      return `
        <div class="res-skill-card ${cardCls}">
          <div class="res-list-card-top">
            <span class="res-list-card-title">${escapeHtml(s.title)}</span>
            <span class="res-skill-status-tag ${statusCls}">${escapeHtml(statusTxt)}</span>
          </div>
          <div class="res-list-card-meta">
            ${escapeHtml(s.id)} · ${escapeHtml(s.category || 'project')} · v${escapeHtml(s.version || '1.0.0')} · ~${escapeHtml(s.approxTokens || 0)} tok · uses ${escapeHtml(s.usage?.invocations || 0)}
          </div>
          <div class="muted small">${escapeHtml(s.description || '')}</div>
          ${(depsTxt || srcTxt) ? `<div class="muted small mono">${escapeHtml([depsTxt, srcTxt].filter(Boolean).join(' · '))}</div>` : ''}
          ${warnHtml}
          <div class="res-skill-actions">
            ${!s.approved
              ? `<button type="button" class="nt-btn primary compact" data-approve-skill="${escapeHtml(s.id)}">Approve &amp; Enable</button>`
              : `<button type="button" class="nt-btn compact" data-toggle-skill="${escapeHtml(s.id)}" data-next-en="${s.enabled ? '0' : '1'}">${s.enabled ? 'Disable' : 'Enable'}</button>`
            }
            ${s.sourceType === 'github' ? `<button type="button" class="nt-btn compact" data-check-skill-upd="${escapeHtml(s.id)}">Check Update</button>` : ''}
            ${s.updateAvailable ? `<button type="button" class="nt-btn primary compact" data-apply-skill-upd="${escapeHtml(s.id)}">Apply Update</button>` : ''}
            <button type="button" class="nt-btn compact" data-inspect-skill="${escapeHtml(s.id)}">Inspect / Edit</button>
            ${!s.coreProtected ? `<button type="button" class="nt-btn compact" data-del-skill="${escapeHtml(s.id)}">Delete</button>` : ''}
          </div>
        </div>
      `;
    }).join('');

    wrap.querySelectorAll('[data-approve-skill]').forEach(btn => {
      btn.addEventListener('click', async () => {
        try {
          await researchApi(`/api/research/skills/${encodeURIComponent(btn.dataset.approveSkill)}/approve`, {
            method: 'POST',
            body: JSON.stringify({ enable: true })
          });
          await refreshSkills();
          toast('Imported skill approved and activated', 'ok');
        } catch (err) { toast(err.message, 'err'); }
      });
    });

    wrap.querySelectorAll('[data-toggle-skill]').forEach(btn => {
      btn.addEventListener('click', async () => {
        try {
          await researchApi(`/api/research/skills/${encodeURIComponent(btn.dataset.toggleSkill)}/toggle`, {
            method: 'POST',
            body: JSON.stringify({ enabled: btn.dataset.nextEn === '1' })
          });
          await refreshSkills();
        } catch (err) { toast(err.message, 'err'); }
      });
    });

    wrap.querySelectorAll('[data-check-skill-upd]').forEach(btn => {
      btn.addEventListener('click', async () => {
        try {
          const res = await researchApi(`/api/research/skills/import/${encodeURIComponent(btn.dataset.checkSkillUpd)}/check-update`, {
            method: 'POST',
            body: JSON.stringify({})
          });
          await refreshSkills();
          toast(res.updateAvailable ? `Update available (${String(res.latestCommitSha || '').slice(0, 7)})` : 'Skill is up to date', res.updateAvailable ? 'info' : 'ok');
        } catch (err) { toast(err.message, 'err'); }
      });
    });

    wrap.querySelectorAll('[data-apply-skill-upd]').forEach(btn => {
      btn.addEventListener('click', async () => {
        try {
          await researchApi(`/api/research/skills/import/${encodeURIComponent(btn.dataset.applySkillUpd)}/update`, {
            method: 'POST',
            body: JSON.stringify({})
          });
          await refreshSkills();
          toast('Update staged — review & click Approve to reactivate', 'warn');
        } catch (err) { toast(err.message, 'err'); }
      });
    });

    wrap.querySelectorAll('[data-inspect-skill]').forEach(btn => {
      btn.addEventListener('click', () => openSkillEditor(btn.dataset.inspectSkill));
    });

    wrap.querySelectorAll('[data-del-skill]').forEach(btn => {
      btn.addEventListener('click', async () => {
        try {
          await researchApi(`/api/research/skills/${encodeURIComponent(btn.dataset.delSkill)}`, { method: 'DELETE' });
          await refreshSkills();
          toast('Skill removed', 'info');
        } catch (err) { toast(err.message, 'err'); }
      });
    });
  }

  async function openSkillEditor(skillId = null) {
    const editor = $('resSkillEditorWrap');
    if (!editor) return;
    editor.classList.remove('hidden');

    if (!skillId) {
      state.editingSkillId = null;
      if ($('resSkillEditorHdr')) $('resSkillEditorHdr').textContent = 'Create New Skill';
      if ($('resSkillEditId')) {
        $('resSkillEditId').value = '';
        $('resSkillEditId').readOnly = false;
      }
      if ($('resSkillEditCat')) $('resSkillEditCat').value = 'quant';
      if ($('resSkillDetailMeta')) {
        $('resSkillDetailMeta').textContent = 'Saves to research/skills/<slug>/SKILL.md with YAML frontmatter.';
      }
      if ($('resSkillEditMd')) {
        $('resSkillEditMd').value = [
          '---',
          'name: custom-orderflow-skill',
          'title: Custom Order-Flow Playbook',
          'description: Concise analytical rules for custom research setups.',
          'category: quant',
          'version: 1.0.0',
          'workloads: [quant_research]',
          'modes: [orderflow, backtest]',
          'tags: [custom]',
          'dependencies: [orderflow-context]',
          'priority: 75',
          '---',
          '# Custom Skill Instructions',
          '',
          '1. State exact conditions and bar inspection workflow.',
          '2. Require OOS profit factor stability before promoting setups.'
        ].join('\n');
      }
      return;
    }

    try {
      const res = await researchApi(`/api/research/skills/${encodeURIComponent(skillId)}`);
      const sk = res.skill;
      state.editingSkillId = sk.id;
      if ($('resSkillEditorHdr')) $('resSkillEditorHdr').textContent = `Inspect / Edit: ${sk.title}`;
      if ($('resSkillEditId')) {
        $('resSkillEditId').value = sk.id;
        $('resSkillEditId').readOnly = true;
      }
      if ($('resSkillEditCat')) $('resSkillEditCat').value = sk.category || 'project';
      if ($('resSkillDetailMeta')) {
        const lines = [
          `File: ${sk.file} (${sk.layout}) · Hash: ${String(sk.contentSha256 || '').slice(0, 12)}`,
          `Trust: ${sk.trustLevel} · Approved: ${sk.approved ? 'Yes' : 'NO (Pending)'} · Workloads: ${(sk.workloads || []).join(', ')}`,
          `Modes: ${(sk.modes || []).join(', ')} · Refs: ${(sk.references || []).length} · Examples: ${(sk.examples || []).length}`
        ];
        if (sk.provenance?.repo) {
          lines.push(`GitHub: ${sk.provenance.owner}/${sk.provenance.repo}@${sk.provenance.commitSha} · License: ${sk.provenance.license}`);
        } else if (sk.provenance?.sourcePath) {
          lines.push(`Local Source: ${sk.provenance.sourcePath}`);
        }
        if ((sk.flaggedFiles || []).length) {
          lines.push(`Flagged non-markdown files (ignored): ${sk.flaggedFiles.join(', ')}`);
        }
        $('resSkillDetailMeta').textContent = lines.join('\n');
      }
      if ($('resSkillEditMd')) $('resSkillEditMd').value = sk.rawMarkdown || sk.content || '';
    } catch (err) {
      toast(err.message, 'err');
    }
  }

  function renderGhBrowseResults(data) {
    const wrap = $('resGhBrowseResult');
    if (!wrap) return;
    state.ghBrowseData = data;
    if (!data || !data.repository) {
      wrap.classList.add('hidden');
      wrap.innerHTML = '';
      return;
    }
    wrap.classList.remove('hidden');
    const r = data.repository;
    const cands = data.candidates || [];

    const repoHdr = `
      <div class="res-gh-repo-meta mono">
        <div><b>${escapeHtml(r.owner)}/${escapeHtml(r.repo)}</b> · ref ${escapeHtml(r.ref)} · SHA ${escapeHtml(String(r.commitSha || '').slice(0, 10))}</div>
        <div class="muted">License: ${escapeHtml(r.license || 'Unspecified')} · Found ${cands.length} candidate skill(s)</div>
      </div>
    `;

    if (!cands.length) {
      wrap.innerHTML = repoHdr + '<div class="muted small">No SKILL.md files discovered at this path.</div>';
      return;
    }

    const itemsHtml = cands.map((c, idx) => {
      const depWarn = (c.missingDependencies || []).length
        ? `<div class="muted small">Missing deps: ${escapeHtml(c.missingDependencies.map(d => d.id).join(', '))}</div>`
        : '';
      const secWarn = (c.securityWarnings || []).length
        ? `<div class="res-skill-warn-box">${escapeHtml(c.securityWarnings.join(' · '))}</div>`
        : '';
      const dupTxt = c.duplicateReason ? `Duplicate check: ${c.duplicateReason}` : '';
      return `
        <div class="res-skill-card">
          <label class="res-check-row small">
            <input type="checkbox" class="res-gh-cand-chk" value="${escapeHtml(c.skillPath)}" ${idx === 0 || !c.duplicate ? 'checked' : ''}>
            <span><b>${escapeHtml(c.title || c.suggestedId)}</b> <span class="mono muted">(${escapeHtml(c.skillPath)})</span></span>
          </label>
          <div class="res-list-card-meta">v${escapeHtml(c.version)} · ~${escapeHtml(c.approxTokens)} tok · refs ${c.referenceCount} · ex ${c.exampleCount}</div>
          <div class="muted small">${escapeHtml(c.description || '')}</div>
          ${dupTxt ? `<div class="muted small mono">${escapeHtml(dupTxt)}</div>` : ''}
          ${depWarn}
          ${secWarn}
        </div>
      `;
    }).join('');

    wrap.innerHTML = repoHdr + itemsHtml + `
      <div class="res-prov-actions">
        <button type="button" class="nt-btn primary compact" id="btnImportGhSelected">Import Selected (Staged)</button>
      </div>
    `;

    $('btnImportGhSelected')?.addEventListener('click', async () => {
      const selectedPaths = Array.from(wrap.querySelectorAll('.res-gh-cand-chk:checked')).map(el => el.value);
      if (!selectedPaths.length) return toast('Select at least one skill to import.', 'warn');
      try {
        const res = await researchApi('/api/research/skills/import/github', {
          method: 'POST',
          body: JSON.stringify({
            url: r.url,
            ref: r.commitSha,
            skillPaths: selectedPaths
          })
        });
        await refreshSkills();
        toast(`Staged ${res.imported?.length || 0} skill(s) — click Approve & Enable to activate.`, 'warn');
      } catch (err) { toast(err.message, 'err'); }
    });
  }

  function renderSkillUsageUI() {
    const wrap = $('resSkillUsageList');
    if (!wrap) return;
    const hist = state.skillUsage?.history || [];
    if (!hist.length) {
      wrap.innerHTML = '<div class="muted small">No recorded skill runs yet. Run a research prompt to track invocations.</div>';
      return;
    }
    wrap.innerHTML = hist.slice(0, 20).map(h => `
      <div class="res-list-card">
        <div class="res-list-card-top">
          <span class="res-list-card-title">${escapeHtml(MODE_META[h.mode]?.shortLabel || h.mode)} · ${escapeHtml(h.outcome)}</span>
          <span class="mono small muted">${new Date(h.timestamp || Date.now()).toLocaleTimeString()}</span>
        </div>
        <div class="res-list-card-meta">${escapeHtml((h.skillIds || []).join(', ') || 'none')}</div>
      </div>
    `).join('');
  }

  function collectProviderFormInput() {
    let customHeaders = {};
    const rawH = ($('resProvHeaders')?.value || '').trim();
    if (rawH) {
      try {
        customHeaders = JSON.parse(rawH);
      } catch {
        throw new Error('Custom HTTP Headers must be valid JSON (e.g. {"X-Title":"BRAIN"}).');
      }
    }
    const type = $('resProvType')?.value || 'openai-compatible';
    const allowedWorkloads = [];
    if ($('chkResWlQuant')?.checked) allowedWorkloads.push('quant_research');
    if ($('chkResWlCode')?.checked) allowedWorkloads.push('interactive_coding', 'dev_assist');
    const effort = $('resProvEffort')?.value || 'medium';

    return {
      id: ($('resProvId')?.value || '').trim() || undefined,
      presetKey: ($('resProvPresetKey')?.value || '').trim() || type,
      name: ($('resProvName')?.value || '').trim(),
      type,
      billingModel: $('resProvBilling')?.value || 'local_free',
      baseUrl: ($('resProvBaseUrl')?.value || '').trim(),
      apiKey: ($('resProvApiKey')?.value || '').trim(),
      modelId: ($('resProvModel')?.value || '').trim(),
      contextWindow: Number($('resProvCtx')?.value || 32768),
      maxOutputTokens: Number($('resProvMaxOut')?.value || 2048),
      temperature: Number($('resProvTemp')?.value ?? 0.2),
      toolCallingMode: $('resProvToolMode')?.value || 'auto',
      qualityTier: $('resProvQuality')?.value || 'standard',
      priority: Number($('resProvPriority')?.value || 50),
      pricing: {
        inputPer1M: Math.max(0, Number($('resProvPriceIn')?.value || 0)),
        outputPer1M: Math.max(0, Number($('resProvPriceOut')?.value || 0))
      },
      allowedWorkloads: allowedWorkloads.length ? allowedWorkloads : ['interactive_coding'],
      enabled: $('chkResProvEnabled')?.checked !== false,
      paidFallbackApproved: Boolean($('chkResProvPaidOk')?.checked),
      runtimeCommand: ($('resProvRuntimeCmd')?.value || '').trim(),
      runtimeArgs: ($('resProvRuntimeArgs')?.value || '').trim(),
      reasoningEffort: effort,
      thinkingLevel: effort === 'xhigh' ? 'high' : effort,
      customHeaders
    };
  }

  // ==================== DATA LOADING ====================
  async function refreshRouterState() {
    const [cfgRes, stRes, gwRes] = await Promise.all([
      researchApi('/api/research/router/config'),
      researchApi('/api/research/router/stats'),
      researchApi('/api/research/gateway/status').catch(() => ({ gateway: null }))
    ]);
    state.routerConfig = cfgRes.config;
    state.routerStats = stRes.stats;
    state.gatewayStatus = gwRes.gateway || null;
    renderRouterUI();
  }

  async function refreshRuntimes() {
    const res = await researchApi('/api/research/runtimes');
    state.runtimes = res.runtimes || [];
    renderRuntimesUI();
  }

  async function refreshCheckpoints() {
    const res = await researchApi('/api/research/checkpoints');
    state.checkpoints = res.checkpoints || [];
    renderCheckpointsUI();
  }

  async function refreshSkills() {
    const res = await researchApi('/api/research/skills');
    state.skills = res.skills || [];
    if (res.config) state.skillsConfig = res.config;
    if (res.usage) state.skillUsage = res.usage;
    renderSkillsConfigUI();
    renderSkillsListUI();
    renderSkillUsageUI();
  }

  async function refreshStatusAndTools() {
    const st = await researchApi('/api/research/status');
    state.mcpStatus = st.mcp;
    if (Array.isArray(st.skills)) state.skills = st.skills;
    if (st.skillsConfig) state.skillsConfig = st.skillsConfig;
    if (st.router) state.routerConfig = st.router;
    renderSkillsSummaryIndicators();

    const provRes = await researchApi('/api/research/providers');
    state.activeProviderId = provRes.activeId;
    state.providers = provRes.providers || [];
    state.presets = provRes.presets || [];
    renderProvidersUI(state.activeProviderId);
    renderRouterUI();

    const toolsRes = await researchApi('/api/research/tools').catch(() => ({ tools: [] }));
    state.mcpTools = toolsRes.tools || [];
    renderMcpTools();
    renderHeaderMeta();
  }

  async function refreshConversations() {
    const res = await researchApi('/api/research/conversations');
    state.conversations = res.conversations || [];
    renderConversationsList();
  }

  async function loadConversation(id) {
    try {
      const res = await researchApi(`/api/research/conversations/${encodeURIComponent(id)}`);
      state.activeConversation = res.conversation;
      state.activeConversationId = res.conversation?.id || null;
      if (res.conversation?.mode) setMode(res.conversation.mode, { silent: true });
      if ($('resActiveTitle')) $('resActiveTitle').textContent = res.conversation?.title || 'AI Quantitative Research';
      renderConversationsList();
      renderMessages();
    } catch (err) {
      toast(err.message, 'err');
    }
  }

  async function refreshMemory() {
    const q = ($('resExpSearch')?.value || '').trim();
    const [expRes, hypRes] = await Promise.all([
      researchApi(`/api/research/experiments?search=${encodeURIComponent(q)}`),
      researchApi('/api/research/hypotheses')
    ]);
    state.experiments = expRes.experiments || [];
    state.hypotheses = hypRes.hypotheses || [];
    renderExperiments();
    renderHypotheses();
  }

  async function refreshReports() {
    const res = await researchApi('/api/research/reports');
    state.reports = res.reports || [];
    renderReports();
  }

  async function loadAllData() {
    try {
      await Promise.all([
        refreshStatusAndTools(),
        refreshSkills(),
        refreshRouterState(),
        refreshRuntimes(),
        refreshCheckpoints(),
        refreshConversations(),
        refreshMemory(),
        refreshReports()
      ]);
      state.loaded = true;
    } catch (err) {
      if (!state.authRequired) toast('AI Research init: ' + err.message, 'warn');
    }
  }

  function setMode(mode, { silent = false } = {}) {
    state.mode = MODE_META[mode] ? mode : 'orderflow';
    document.querySelectorAll('.res-mode-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.mode === state.mode);
    });
    renderQuickPrompts();
    renderHeaderMeta();
    if (!silent && state.activeConversation) {
      state.activeConversation.mode = state.mode;
    }
  }

  function switchInspectorTab(tab) {
    document.querySelectorAll('.res-insp-tab').forEach(b => b.classList.toggle('active', b.dataset.insp === tab));
    document.querySelectorAll('.res-insp-pane').forEach(p => p.classList.toggle('active', p.id === `resPane-${tab}`));
  }

  function setStreamingUI(isStreaming) {
    state.streaming = isStreaming;
    $('btnResSend')?.classList.toggle('hidden', isStreaming);
    $('btnResStop')?.classList.toggle('hidden', !isStreaming);
    if (!isStreaming) {
      $('resJobBar')?.classList.add('hidden');
      state.activeRunId = null;
      state.activeJobId = null;
    }
  }

  async function consumeSseStream(url, bodyObj, draftAssistant) {
    setStreamingUI(true);
    $('resCpBar')?.classList.add('hidden');
    const abortController = new AbortController();
    state.abortController = abortController;

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: authHeaders({
          'Content-Type': 'application/json',
          Accept: 'text/event-stream'
        }),
        body: JSON.stringify(bodyObj),
        signal: abortController.signal
      });

      if (res.status === 401) {
        state.authRequired = true;
        $('resAuthBar')?.classList.remove('hidden');
        throw new Error('Authentication required. Unlock with your Research Access Token.');
      }
      if (!res.ok || !res.body) {
        const errTxt = await res.text().catch(() => `HTTP ${res.status}`);
        throw new Error(errTxt.slice(0, 260));
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      const processBlock = block => {
        const lines = block.split(/\r?\n/);
        let evName = 'message';
        let dataStr = '';
        for (const l of lines) {
          if (l.startsWith('event:')) evName = l.slice(6).trim();
          else if (l.startsWith('data:')) dataStr += (dataStr ? '\n' : '') + l.slice(5).trim();
        }
        if (!dataStr) return;
        let payload;
        try { payload = JSON.parse(dataStr); } catch { return; }
        handleSseEvent(evName, payload, draftAssistant);
      };

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split(/\r?\n\r?\n/);
        buffer = parts.pop() || '';
        for (const blk of parts) {
          if (blk.trim()) processBlock(blk);
        }
      }
      if (buffer.trim()) processBlock(buffer);
    } catch (err) {
      if (err.name !== 'AbortError') {
        draftAssistant.content += `\n\n**Error:** ${err.message}`;
        renderMessages();
        toast(err.message, 'err');
      }
    } finally {
      state.abortController = null;
      setStreamingUI(false);
      refreshConversations().catch(() => {});
      refreshMemory().catch(() => {});
      refreshReports().catch(() => {});
      refreshRouterState().catch(() => {});
      refreshCheckpoints().catch(() => {});
      refreshSkills().catch(() => {});
    }
  }

  // ==================== STREAMING SSE CHAT ====================
  async function sendMessage() {
    if (state.streaming) return;
    const inp = $('resInput');
    const text = (inp?.value || '').trim();
    if (!text) return;

    if (!state.activeConversation) {
      state.activeConversation = {
        id: null,
        title: text.slice(0, 64),
        mode: state.mode,
        messages: [],
        artifacts: [],
        chartHighlights: []
      };
    }

    const userMsg = {
      id: `local_u_${Date.now()}`,
      role: 'user',
      content: text,
      mode: state.mode,
      createdAt: Date.now()
    };
    const draftAssistant = {
      id: `local_a_${Date.now()}`,
      role: 'assistant',
      content: '',
      mode: state.mode,
      toolEvents: [],
      artifacts: [],
      chartHighlights: [],
      createdAt: Date.now()
    };

    state.activeConversation.messages.push(userMsg, draftAssistant);
    if (inp) inp.value = '';
    renderMessages();

    const attachChart = $('chkResAttachChart')?.checked;
    const activeSessionDate = attachChart ? (window.brainResearchBridge?.getCurrentSessionDate?.() || null) : null;
    const routingMode = $('resQuickRoutingMode')?.value || state.routingMode || 'free_first';
    const manualSkills = state.skillMode === 'manual' ? [...state.manualSkillIds] : null;

    await consumeSseStream('/api/research/chat/stream', {
      conversationId: state.activeConversationId,
      message: text,
      mode: state.mode,
      routingMode,
      providerId: routingMode === 'manual' ? state.activeProviderId : null,
      skillIds: manualSkills,
      autoSelectSkills: state.skillMode === 'auto' ? (state.skillsConfig?.autoSelect !== false) : false,
      skillTokenBudget: Number(state.skillsConfig?.defaultTokenBudget) || null,
      activeSessionDate
    }, draftAssistant);
  }

  async function resumeCheckpointRun(runId) {
    if (state.streaming || !runId) return;
    const cp = state.checkpoints.find(c => c.runId === runId);
    if (cp?.conversationId && cp.conversationId !== state.activeConversationId) {
      await loadConversation(cp.conversationId).catch(() => {});
    }
    if (!state.activeConversation) {
      state.activeConversation = {
        id: cp?.conversationId || null,
        title: String(cp?.prompt || 'Resumed Run').slice(0, 64),
        mode: cp?.mode || state.mode,
        messages: [],
        artifacts: [],
        chartHighlights: []
      };
    }
    const draftAssistant = {
      id: `local_a_${Date.now()}`,
      role: 'assistant',
      content: '',
      mode: cp?.mode || state.mode,
      toolEvents: Array.isArray(cp?.toolTimeline) ? [...cp.toolTimeline] : [],
      artifacts: Array.isArray(cp?.artifacts) ? [...cp.artifacts] : [],
      chartHighlights: Array.isArray(cp?.chartHighlights) ? [...cp.chartHighlights] : [],
      createdAt: Date.now()
    };
    state.activeConversation.messages.push(draftAssistant);
    renderMessages();

    const routingMode = $('resQuickRoutingMode')?.value || state.routingMode || 'free_first';
    const manualSkills = state.skillMode === 'manual' ? [...state.manualSkillIds] : null;
    await consumeSseStream(`/api/research/runs/${encodeURIComponent(runId)}/resume`, {
      routingMode,
      providerId: routingMode === 'manual' ? state.activeProviderId : null,
      skillIds: manualSkills,
      autoSelectSkills: state.skillMode === 'auto' ? (state.skillsConfig?.autoSelect !== false) : false
    }, draftAssistant);
  }

  function handleSseEvent(eventName, data, draft) {
    if (eventName === 'router_decision') {
      const sel = data.selected;
      if (sel?.name) {
        const el = $('resHdrMeta');
        if (el) {
          el.textContent = `Active Run: ${sel.name} (${sel.modelId || 'default'}) · ${data.mode} · ${data.workload}`;
        }
        if (data.resumedFromStep != null) {
          toast(`Resumed from step ${data.resumedFromStep} using ${sel.name}`, 'info');
        }
      }
      return;
    }

    if (eventName === 'fallback' && data.to) {
      draft.toolEvents.push({
        id: `fb_${Date.now()}`,
        tool: 'model_router_fallback',
        status: 'completed',
        summary: `${data.from?.name || 'primary'} -> ${data.to.name} (${data.reason || 'failover'})`
      });
      renderMessages();
      return;
    }

    if (eventName === 'run_start') {
      state.activeRunId = data.runId;
      state.activeConversationId = data.conversationId;
      if (state.activeConversation) state.activeConversation.id = data.conversationId;
      if (Array.isArray(data.skillsLoaded)) draft.skillsUsed = data.skillsLoaded;
      if (data.budget) renderBudget(data.budget);
      return;
    }

    if (eventName === 'status' && data.message) {
      toast(data.message, 'info');
      return;
    }

    if (eventName === 'token' && typeof data.token === 'string') {
      draft.content += data.token;
      renderMessages();
      return;
    }

    if (eventName === 'tool_start') {
      draft.toolEvents.push({
        id: data.id,
        tool: data.tool,
        status: 'running',
        summary: 'Executing via brain-mcp...'
      });
      renderMessages();
      return;
    }

    if (eventName === 'tool_end') {
      const idx = draft.toolEvents.findIndex(x => x.id === data.id);
      if (idx >= 0) {
        draft.toolEvents[idx] = {
          ...draft.toolEvents[idx],
          status: data.status,
          elapsedMs: data.elapsedMs,
          summary: data.summary
        };
      } else {
        draft.toolEvents.push(data);
      }
      renderMessages();
      return;
    }

    if (eventName === 'job_progress') {
      state.activeJobId = data.jobId;
      const bar = $('resJobBar');
      if (bar) bar.classList.remove('hidden');
      if ($('resJobTitle')) $('resJobTitle').textContent = `${data.tool || 'Research Job'} · ${data.status || 'running'}`;
      if ($('resJobMsg')) $('resJobMsg').textContent = data.message || `Job ${data.jobId}`;
      const pct = Math.max(8, Math.min(100, Number(data.progress || 15)));
      if ($('resJobFill')) $('resJobFill').style.width = `${pct}%`;
      if (data.status === 'completed' || data.status === 'failed' || data.status === 'cancelled') {
        setTimeout(() => $('resJobBar')?.classList.add('hidden'), 1200);
      }
      return;
    }

    if (eventName === 'artifact' && data.artifact) {
      draft.artifacts.push(data.artifact);
      if (state.activeConversation) {
        state.activeConversation.artifacts = [data.artifact, ...(state.activeConversation.artifacts || [])];
      }
      renderMessages();
      return;
    }

    if (eventName === 'highlights' && Array.isArray(data.highlights)) {
      draft.chartHighlights.push(...data.highlights);
      if (state.activeConversation) {
        state.activeConversation.chartHighlights = [...data.highlights, ...(state.activeConversation.chartHighlights || [])];
      }
      renderMessages();
      return;
    }

    if (eventName === 'report_saved' && data.report) {
      toast(`Research report saved: ${data.report.title}`, 'ok');
      return;
    }

    if (eventName === 'done') {
      if (data.message) {
        draft.id = data.message.id || draft.id;
        draft.content = data.message.content || draft.content;
        draft.toolCallingMode = data.message.toolCallingMode || data.toolCallingMode;
        if (Array.isArray(data.message.skillsUsed)) draft.skillsUsed = data.message.skillsUsed;
        if (Array.isArray(data.message.toolEvents) && data.message.toolEvents.length) draft.toolEvents = data.message.toolEvents;
        if (Array.isArray(data.message.artifacts) && data.message.artifacts.length) draft.artifacts = data.message.artifacts;
        if (Array.isArray(data.message.chartHighlights) && data.message.chartHighlights.length) draft.chartHighlights = data.message.chartHighlights;
      }
      if (data.budget) renderBudget(data.budget);
      renderMessages();
      return;
    }

    if (eventName === 'error' && data.error) {
      draft.content += `\n\n**Error:** ${data.error}`;
      renderMessages();
      toast(data.error, 'err');
    }
  }

  async function cancelActiveRun() {
    const runId = state.activeRunId;
    const jobId = state.activeJobId;
    if (runId) {
      researchApi(`/api/research/runs/${encodeURIComponent(runId)}/cancel`, { method: 'POST' }).catch(() => {});
    }
    if (jobId) {
      researchApi(`/api/research/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST' }).catch(() => {});
    }
    state.abortController?.abort();
    setStreamingUI(false);
    toast('Research job cancelled (checkpoint saved)', 'warn');
  }

  // ==================== EVENT WIRING ====================
  function bindEvents() {
    // Research modes
    document.querySelectorAll('.res-mode-btn').forEach(btn => {
      btn.addEventListener('click', () => setMode(btn.dataset.mode));
    });

    // Inspector sub-tabs
    document.querySelectorAll('.res-insp-tab').forEach(btn => {
      btn.addEventListener('click', () => switchInspectorTab(btn.dataset.insp));
    });

    // New conversation
    $('btnResNewChat')?.addEventListener('click', () => {
      state.activeConversationId = null;
      state.activeConversation = null;
      if ($('resActiveTitle')) $('resActiveTitle').textContent = 'AI Quantitative Research';
      renderConversationsList();
      renderMessages();
      $('resInput')?.focus();
    });

    // Quick routing policy switch
    $('resQuickRoutingMode')?.addEventListener('change', async e => {
      const nextMode = e.target.value;
      state.routingMode = nextMode;
      if ($('resRouterMode')) $('resRouterMode').value = nextMode;
      try {
        const res = await researchApi('/api/research/router/config', {
          method: 'POST',
          body: JSON.stringify({ mode: nextMode })
        });
        state.routerConfig = res.config;
        renderRouterUI();
        toast(`Routing policy: ${nextMode}`, 'ok');
      } catch (err) { toast(err.message, 'err'); }
    });

    // Quick provider switch
    $('resQuickProvider')?.addEventListener('change', async e => {
      try {
        const res = await researchApi('/api/research/providers/active', {
          method: 'POST',
          body: JSON.stringify({ id: e.target.value })
        });
        state.activeProviderId = res.activeId;
        state.providers = res.providers || [];
        renderProvidersUI(state.activeProviderId);
        toast('Switched active AI provider', 'ok');
      } catch (err) { toast(err.message, 'err'); }
    });

    $('btnResOpenProviders')?.addEventListener('click', () => switchInspectorTab('providers'));
    $('resSkillsLine')?.addEventListener('click', () => switchInspectorTab('skills'));
    $('btnResManageSkills')?.addEventListener('click', () => switchInspectorTab('skills'));

    // Composer skill selection mode
    $('resComposerSkillMode')?.addEventListener('change', e => {
      state.skillMode = e.target.value === 'manual' ? 'manual' : 'auto';
      renderSkillsSummaryIndicators();
      renderComposerManualSkills();
    });

    $('btnResClearPinnedSkills')?.addEventListener('click', () => {
      state.manualSkillIds = [];
      renderSkillsSummaryIndicators();
      renderComposerManualSkills();
    });

    // Skills Manager controls
    $('resSkillSearch')?.addEventListener('input', () => renderSkillsListUI());
    $('resSkillCatFilter')?.addEventListener('change', () => renderSkillsListUI());
    $('resSkillStatusFilter')?.addEventListener('change', () => renderSkillsListUI());

    $('btnSaveSkillConfig')?.addEventListener('click', async () => {
      try {
        const res = await researchApi('/api/research/skills/config', {
          method: 'POST',
          body: JSON.stringify({
            autoSelect: Boolean($('chkSkillAutoSelect')?.checked),
            defaultTokenBudget: Number($('resSkillTokenBudget')?.value || 1650),
            maxPerTurn: Number($('resSkillMaxCount')?.value || 5),
            includeReferences: Boolean($('chkSkillRefs')?.checked),
            includeExamples: Boolean($('chkSkillExs')?.checked)
          })
        });
        state.skillsConfig = res.config;
        renderSkillsSummaryIndicators();
        toast('Saved Skills policy & token budget', 'ok');
      } catch (err) { toast(err.message, 'err'); }
    });

    $('btnPreviewSkillMatch')?.addEventListener('click', async () => {
      const out = $('resSkillPreviewOut');
      if (out) {
        out.className = 'res-test-out mono small';
        out.textContent = 'Computing matching skills...';
        out.classList.remove('hidden');
      }
      try {
        const activeProv = state.providers.find(p => p.id === state.activeProviderId);
        const res = await researchApi('/api/research/skills/preview-selection', {
          method: 'POST',
          body: JSON.stringify({
            mode: state.mode,
            message: ($('resInput')?.value || '').trim(),
            contextWindow: activeProv?.contextWindow || 32768,
            maxTokens: Number($('resSkillTokenBudget')?.value || 1650),
            manualSkillIds: state.skillMode === 'manual' ? state.manualSkillIds : null,
            autoSelect: state.skillMode === 'auto' ? Boolean($('chkSkillAutoSelect')?.checked) : false
          })
        });
        if (out) {
          const lines = [
            `Budget: ${res.budget?.selectedTokens || 0} / ${res.budget?.budgetTokens || 0} tokens (${res.budget?.utilizationPct || 0}%)`,
            ...(res.selected || []).map(s => `✓ ${s.id} (${s.selectedTokens}t) [${(s.selectionReasons || []).join(', ') || 'matched'}]`),
            ...(res.dependencyIssues || []).map(d => `! Dep ${d.missingDependency} (${d.issue})`),
            ...(res.droppedByBudget || []).map(d => `- Dropped ${d.id} (${d.reason})`)
          ];
          out.className = `res-test-out mono small ${(res.selected || []).length ? 'ok' : ''}`;
          out.textContent = lines.join('\n');
        }
      } catch (err) {
        if (out) {
          out.className = 'res-test-out mono small err';
          out.textContent = `ERROR: ${err.message}`;
        }
      }
    });

    $('btnSkillNew')?.addEventListener('click', () => openSkillEditor(null));
    $('btnCloseSkillEditor')?.addEventListener('click', () => $('resSkillEditorWrap')?.classList.add('hidden'));

    $('btnSaveSkillMd')?.addEventListener('click', async () => {
      const id = ($('resSkillEditId')?.value || '').trim();
      const cat = $('resSkillEditCat')?.value || 'quant';
      const rawMarkdown = $('resSkillEditMd')?.value || '';
      if (!id || !rawMarkdown.trim()) return toast('Skill ID and SKILL.md markdown are required.', 'warn');
      try {
        await researchApi('/api/research/skills', {
          method: 'POST',
          body: JSON.stringify({ id, category: cat, rawMarkdown })
        });
        await refreshSkills();
        toast(`Saved skill ${id}`, 'ok');
      } catch (err) { toast(err.message, 'err'); }
    });

    $('btnSkillToggleImport')?.addEventListener('click', () => $('resSkillImportWrap')?.classList.toggle('hidden'));
    $('btnCloseSkillImport')?.addEventListener('click', () => $('resSkillImportWrap')?.classList.add('hidden'));

    $('btnBrowseGhSkills')?.addEventListener('click', async () => {
      const repoUrl = ($('resGhRepoUrl')?.value || '').trim();
      if (!repoUrl) return toast('Enter a GitHub repository or subdirectory URL.', 'warn');
      const wrap = $('resGhBrowseResult');
      if (wrap) {
        wrap.classList.remove('hidden');
        wrap.innerHTML = '<div class="muted small">Inspecting GitHub repository &amp; commit SHA...</div>';
      }
      try {
        const res = await researchApi('/api/research/skills/import/github/browse', {
          method: 'POST',
          body: JSON.stringify({
            url: repoUrl,
            ref: ($('resGhRef')?.value || '').trim() || null
          })
        });
        renderGhBrowseResults(res);
      } catch (err) {
        if (wrap) wrap.innerHTML = `<div class="res-test-out err mono small">${escapeHtml(err.message)}</div>`;
      }
    });

    $('btnImportLocalSkill')?.addEventListener('click', async () => {
      const fileInp = $('resLocalSkillFile');
      const pathStr = ($('resLocalSkillPath')?.value || '').trim();
      try {
        if (fileInp?.files?.[0]) {
          const f = fileInp.files[0];
          const text = await f.text();
          await researchApi('/api/research/skills/import/local', {
            method: 'POST',
            body: JSON.stringify({ filename: f.name, content: text })
          });
          fileInp.value = '';
        } else if (pathStr) {
          await researchApi('/api/research/skills/import/local', {
            method: 'POST',
            body: JSON.stringify({ sourcePath: pathStr })
          });
          if ($('resLocalSkillPath')) $('resLocalSkillPath').value = '';
        } else {
          return toast('Choose a local .md file or enter a local SKILL.md directory path.', 'warn');
        }
        await refreshSkills();
        toast('Local skill staged — click Approve & Enable to activate.', 'warn');
      } catch (err) { toast(err.message, 'err'); }
    });

    $('btnRefreshSkillUsage')?.addEventListener('click', () => refreshSkills().catch(e => toast(e.message, 'err')));

    // Checkpoints banner buttons
    $('btnResResumeLatest')?.addEventListener('click', () => {
      const latest = state.checkpoints[0];
      if (latest) resumeCheckpointRun(latest.runId);
    });
    $('btnResDismissLatestCp')?.addEventListener('click', async () => {
      const latest = state.checkpoints[0];
      if (!latest) return;
      try {
        await researchApi(`/api/research/checkpoints/${encodeURIComponent(latest.runId)}`, { method: 'DELETE' });
        await refreshCheckpoints();
      } catch (err) { toast(err.message, 'err'); }
    });

    // Native runtimes probe
    $('btnResProbeRuntimes')?.addEventListener('click', async () => {
      try {
        toast('Scanning installed CLIs and ACP runtimes...', 'info');
        const res = await researchApi('/api/research/runtimes/probe', { method: 'POST', body: JSON.stringify({}) });
        state.runtimes = res.runtimes || [];
        renderRuntimesUI();
        toast('Runtime scan complete', 'ok');
      } catch (err) { toast(err.message, 'err'); }
    });

    // Model Router controls
    $('btnResSaveRouter')?.addEventListener('click', async () => {
      try {
        const payload = {
          mode: $('resRouterMode')?.value || 'free_first',
          allowPaidFallback: Boolean($('chkResAllowPaidFallback')?.checked),
          allowRestrictedRuntime: Boolean($('chkResAllowRestricted')?.checked),
          gatewayEnabled: Boolean($('chkResGatewayEnabled')?.checked),
          globalDailyCostLimitUsd: Math.max(0, Number($('resRouterCostCap')?.value || 0)),
          globalDailyRequestLimit: Math.max(0, Number($('resRouterReqCap')?.value || 0))
        };
        const res = await researchApi('/api/research/router/config', {
          method: 'POST',
          body: JSON.stringify(payload)
        });
        state.routerConfig = res.config;
        state.gatewayStatus = res.gateway || state.gatewayStatus;
        renderRouterUI();
        toast(res.config.gatewayEnabled && !state.gatewayStatus?.configured
          ? 'Router saved; configure the local Gateway MCP command on the Windows backend to connect it.'
          : 'Router policy saved', 'ok');
      } catch (err) { toast(err.message, 'err'); }
    });

    $('btnResClearCooldowns')?.addEventListener('click', async () => {
      try {
        const res = await researchApi('/api/research/router/cooldown/clear', { method: 'POST', body: JSON.stringify({}) });
        state.routerStats = res.stats;
        renderRouterUI();
        toast('Cleared all provider cooldowns', 'ok');
      } catch (err) { toast(err.message, 'err'); }
    });

    $('btnResPreviewPlan')?.addEventListener('click', async () => {
      const out = $('resPlanOut');
      if (out) {
        out.className = 'res-test-out mono small';
        out.textContent = 'Computing routing plan...';
        out.classList.remove('hidden');
      }
      try {
        const wl = MODE_META[state.mode]?.workload || 'quant_research';
        const routeMode = $('resRouterMode')?.value || $('resQuickRoutingMode')?.value || state.routingMode || 'free_first';
        const res = await researchApi('/api/research/router/plan', {
          method: 'POST',
          body: JSON.stringify({
            mode: routeMode,
            workload: wl,
            providerId: state.activeProviderId,
            allowPaidFallback: Boolean($('chkResAllowPaidFallback')?.checked),
            allowRestrictedRuntime: Boolean($('chkResAllowRestricted')?.checked)
          })
        });
        const rankedLines = (res.ranked || []).map(r =>
          `#${r.rank} ${r.name} [${r.billingModel}]${r.toolCallScore != null ? ` tool:${r.toolCallScore}` : ''}${r.avgLatencyMs != null ? ` ${r.avgLatencyMs}ms` : ''}`
        );
        const exclLines = (res.excluded || []).slice(0, 6).map(e =>
          `✕ ${e.name}: ${(e.reasons || []).join('; ')}`
        );
        if (out) {
          out.className = `res-test-out mono small ${res.selected ? 'ok' : 'err'}`;
          out.textContent = [
            `Workload: ${res.workload} · Policy: ${res.mode}`,
            `Selected: ${res.selected ? res.selected.name : 'NONE'}`,
            rankedLines.length ? `Ranked:\n  ${rankedLines.join('\n  ')}` : 'Ranked: (none)',
            exclLines.length ? `Excluded:\n  ${exclLines.join('\n  ')}` : ''
          ].filter(Boolean).join('\n');
        }
      } catch (err) {
        if (out) {
          out.className = 'res-test-out mono small err';
          out.textContent = `ERROR: ${err.message}`;
        }
      }
    });

    $('btnResBenchmark')?.addEventListener('click', async () => {
      const out = $('resPlanOut');
      if (out) {
        out.className = 'res-test-out mono small';
        out.textContent = 'Running live tool-calling benchmark across enabled providers...';
        out.classList.remove('hidden');
      }
      try {
        const res = await researchApi('/api/research/router/benchmark', {
          method: 'POST',
          body: JSON.stringify({})
        });
        if (res.stats) {
          state.routerStats = res.stats;
          renderRouterUI();
        }
        const lines = (res.results || []).map(r =>
          `${r.ok ? 'OK' : (r.skipped ? 'SKIP' : 'ERR')} · ${r.name}: score ${r.toolCallScore ?? '—'} (${r.modeDetected}) ${r.latencyMs || 0}ms${r.note ? ` · ${r.note}` : ''}${r.error ? ` · ${r.error}` : ''}`
        );
        if (out) {
          out.className = 'res-test-out mono small ok';
          out.textContent = lines.join('\n') || 'No providers benchmarked.';
        }
      } catch (err) {
        if (out) {
          out.className = 'res-test-out mono small err';
          out.textContent = `Benchmark error: ${err.message}`;
        }
      }
    });

    $('resProvPreset')?.addEventListener('change', e => {
      if (e.target.value) applyPresetToForm(e.target.value);
    });

    $('resProvType')?.addEventListener('change', e => {
      toggleProviderFieldVisibility(e.target.value);
    });

    $('btnResClearHighlights')?.addEventListener('click', () => {
      window.brainResearchBridge?.clearHighlights?.();
      toast('Cleared AI Research chart highlights', 'info');
    });

    $('btnResHighlightAll')?.addEventListener('click', () => {
      const hls = state.activeConversation?.chartHighlights || [];
      if (!hls.length) return toast('No chart highlights in this session yet.', 'warn');
      window.brainResearchBridge?.highlightOnChart({
        date: hls[0].date,
        bars: hls,
        focusLocalIndex: hls[0].localIndex
      });
    });

    // Unlock optional Bearer auth token (memory only)
    $('btnResUnlock')?.addEventListener('click', async () => {
      const tok = ($('resAuthTokenInput')?.value || '').trim();
      if (!tok) return;
      state.authToken = tok;
      if ($('resAuthTokenInput')) $('resAuthTokenInput').value = '';
      await loadAllData();
      if (!state.authRequired) toast('Research backend unlocked', 'ok');
    });

    // Composer send / stop
    $('btnResSend')?.addEventListener('click', () => sendMessage());
    $('btnResStop')?.addEventListener('click', () => cancelActiveRun());
    $('btnResCancelJob')?.addEventListener('click', () => cancelActiveRun());
    $('resInput')?.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendMessage();
      }
    });

    // Hypotheses
    $('btnResToggleHypForm')?.addEventListener('click', () => {
      $('resHypForm')?.classList.toggle('hidden');
    });
    $('resHypForm')?.addEventListener('submit', async e => {
      e.preventDefault();
      try {
        await researchApi('/api/research/hypotheses', {
          method: 'POST',
          body: JSON.stringify({
            title: $('resHypTitle')?.value,
            statement: $('resHypStmt')?.value,
            status: $('resHypStatus')?.value,
            conversationId: state.activeConversationId
          })
        });
        if ($('resHypTitle')) $('resHypTitle').value = '';
        if ($('resHypStmt')) $('resHypStmt').value = '';
        $('resHypForm')?.classList.add('hidden');
        await refreshMemory();
        toast('Hypothesis saved', 'ok');
      } catch (err) { toast(err.message, 'err'); }
    });

    // Experiment search
    let expTimer = null;
    $('resExpSearch')?.addEventListener('input', () => {
      clearTimeout(expTimer);
      expTimer = setTimeout(() => refreshMemory().catch(() => {}), 250);
    });

    // Reports
    $('btnResSaveLastReport')?.addEventListener('click', async () => {
      const msgs = (state.activeConversation?.messages || []).filter(m => m.role === 'assistant' && m.content?.trim());
      const last = msgs[msgs.length - 1];
      if (!last) return toast('No assistant response to save yet.', 'warn');
      try {
        await researchApi('/api/research/reports', {
          method: 'POST',
          body: JSON.stringify({
            title: state.activeConversation?.title || 'Research Report',
            mode: state.mode,
            conversationId: state.activeConversationId,
            markdown: last.content,
            artifacts: last.artifacts || [],
            chartHighlights: last.chartHighlights || []
          })
        });
        await refreshReports();
        toast('Saved report to persistent history', 'ok');
      } catch (err) { toast(err.message, 'err'); }
    });
    $('btnResCloseRepViewer')?.addEventListener('click', () => {
      $('resRepViewerWrap')?.classList.add('hidden');
    });

    // Provider Profile Editor
    $('resProvSelect')?.addEventListener('change', e => {
      renderProvidersUI(e.target.value);
    });

    $('btnResNewProvider')?.addEventListener('click', () => {
      if ($('resProvPreset')) $('resProvPreset').value = '';
      if ($('resProvId')) $('resProvId').value = `custom-${Date.now().toString(36)}`;
      if ($('resProvPresetKey')) $('resProvPresetKey').value = 'openai-compatible';
      if ($('resProvName')) $('resProvName').value = 'Custom OpenAI-Compatible';
      if ($('resProvType')) $('resProvType').value = 'openai-compatible';
      if ($('resProvBilling')) $('resProvBilling').value = 'local_free';
      if ($('resProvBaseUrl')) $('resProvBaseUrl').value = 'http://127.0.0.1:11434/v1';
      if ($('resProvApiKey')) $('resProvApiKey').value = '';
      if ($('resProvKeyStatus')) $('resProvKeyStatus').textContent = '(new profile)';
      if ($('resProvRuntimeCmd')) $('resProvRuntimeCmd').value = '';
      if ($('resProvRuntimeArgs')) $('resProvRuntimeArgs').value = '';
      if ($('resProvEffort')) $('resProvEffort').value = 'medium';
      if ($('resProvModel')) $('resProvModel').value = '';
      if ($('resProvCtx')) $('resProvCtx').value = '32768';
      if ($('resProvMaxOut')) $('resProvMaxOut').value = '2048';
      if ($('resProvTemp')) $('resProvTemp').value = '0.2';
      if ($('resProvToolMode')) $('resProvToolMode').value = 'auto';
      if ($('resProvQuality')) $('resProvQuality').value = 'standard';
      if ($('resProvPriority')) $('resProvPriority').value = '75';
      if ($('resProvPriceIn')) $('resProvPriceIn').value = '0';
      if ($('resProvPriceOut')) $('resProvPriceOut').value = '0';
      if ($('chkResWlQuant')) $('chkResWlQuant').checked = true;
      if ($('chkResWlCode')) $('chkResWlCode').checked = true;
      if ($('chkResProvEnabled')) $('chkResProvEnabled').checked = true;
      if ($('chkResProvPaidOk')) $('chkResProvPaidOk').checked = false;
      if ($('resProvHeaders')) $('resProvHeaders').value = '';
      toggleProviderFieldVisibility('openai-compatible');
    });

    $('btnResDelProvider')?.addEventListener('click', async () => {
      const id = $('resProvId')?.value;
      if (!id) return;
      try {
        const res = await researchApi(`/api/research/providers/${encodeURIComponent(id)}`, { method: 'DELETE' });
        state.activeProviderId = res.activeId;
        state.providers = res.providers || [];
        renderProvidersUI(state.activeProviderId);
        await refreshRouterState().catch(() => {});
        toast('Provider profile deleted', 'info');
      } catch (err) { toast(err.message, 'err'); }
    });

    $('resProvForm')?.addEventListener('submit', async e => {
      e.preventDefault();
      try {
        const input = collectProviderFormInput();
        const res = await researchApi('/api/research/providers', {
          method: 'POST',
          body: JSON.stringify({ ...input, setActive: true })
        });
        state.activeProviderId = res.state.activeId;
        state.providers = res.state.providers || [];
        renderProvidersUI(res.provider.id);
        await refreshRouterState().catch(() => {});
        toast(`Saved & activated ${res.provider.name}`, 'ok');
      } catch (err) { toast(err.message, 'err'); }
    });

    $('btnResTestConn')?.addEventListener('click', async () => {
      const out = $('resTestOut');
      if (out) {
        out.className = 'res-test-out mono small';
        out.textContent = 'Testing connection...';
        out.classList.remove('hidden');
      }
      try {
        const input = collectProviderFormInput();
        const res = await researchApi('/api/research/providers/test', {
          method: 'POST',
          body: JSON.stringify(input)
        });
        if (out) {
          out.className = `res-test-out mono small ${res.ok ? 'ok' : 'err'}`;
          out.textContent = res.ok
            ? `OK (${res.latencyMs}ms) · ${res.note || `Model: ${res.modelId}`}`
            : `FAILED (${res.latencyMs ?? 0}ms) · ${res.error || 'Connection error'}`;
        }
        if (Array.isArray(res.models) && res.models.length) {
          populateDiscoveredModels(res.models);
        }
      } catch (err) {
        if (out) {
          out.className = 'res-test-out mono small err';
          out.textContent = `ERROR: ${err.message}`;
        }
      }
    });

    $('btnResDiscoverModels')?.addEventListener('click', async () => {
      const out = $('resTestOut');
      if (out) {
        out.className = 'res-test-out mono small';
        out.textContent = 'Querying /v1/models...';
        out.classList.remove('hidden');
      }
      try {
        const input = collectProviderFormInput();
        const res = await researchApi('/api/research/providers/models', {
          method: 'POST',
          body: JSON.stringify(input)
        });
        populateDiscoveredModels(res.models || []);
        if (out) {
          out.className = `res-test-out mono small ${res.ok ? 'ok' : 'err'}`;
          out.textContent = res.ok
            ? `Discovered ${(res.models || []).length} models (${res.latencyMs}ms)`
            : (res.note || res.error || 'Discovery failed');
        }
      } catch (err) {
        if (out) {
          out.className = 'res-test-out mono small err';
          out.textContent = `ERROR: ${err.message}`;
        }
      }
    });

    $('resDiscoveredModels')?.addEventListener('change', e => {
      if (e.target.value && $('resProvModel')) {
        $('resProvModel').value = e.target.value;
      }
    });
  }

  function populateDiscoveredModels(models) {
    const sel = $('resDiscoveredModels');
    if (!sel) return;
    if (!models || !models.length) {
      sel.classList.add('hidden');
      return;
    }
    sel.innerHTML = `<option value="">Select discovered model (${models.length})...</option>` +
      models.map(m => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join('');
    sel.classList.remove('hidden');
  }

  window.BrainResearchUI = {
    init() {
      if (state.initialized) return;
      state.initialized = true;
      bindEvents();
      renderQuickPrompts();
      renderHeaderMeta();
    },
    onShow() {
      renderHeaderMeta();
      if (!state.loaded) loadAllData();
      else refreshStatusAndTools().catch(() => {});
    }
  };
})();
