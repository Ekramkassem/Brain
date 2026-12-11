'use strict';

/**
 * BrainCombinationLab — Interactive Combination Builder, Randomizer,
 * Smart Recommender, Bar DNA Reverse-Engineer & Custom Backtester.
 */
class BrainCombinationLab {
  constructor(callbacks = {}) {
    this.cb = callbacks;
    this.catalog = null;
    this.triggerMode = 'any';
    this.selectedTriggers = new Set();
    this.include = new Set();
    this.exclude = new Set();
    this.result = null;
    this.tradesPage = 0;
    this.tradesPageSize = 100;
    this.saved = this._loadSaved();
    this.bound = false;
    this.lastDna = null;
  }

  _el(id) { return document.getElementById(id); }
  _esc(s) { return String(s ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m])); }

  _loadSaved() {
    try {
      const v = JSON.parse(localStorage.getItem('ofb_customCombos_v1') || '[]');
      return Array.isArray(v) ? v : [];
    } catch { return []; }
  }

  _saveSaved() {
    try { localStorage.setItem('ofb_customCombos_v1', JSON.stringify(this.saved)); } catch {}
    if (this._el('clSavedCount')) this._el('clSavedCount').textContent = String(this.saved.length);
  }

  async init(sessions = []) {
    if (!this.bound) {
      this._bindEvents();
      this.bound = true;
    }
    this.populateSessions(sessions);
    if (this._el('clSavedCount')) this._el('clSavedCount').textContent = String(this.saved.length);
    if (!this.catalog) {
      try {
        const res = await (window.ofbFetch || fetch)('/api/lab/catalog');
        if (res.ok) {
          this.catalog = await res.json();
          this.renderBuilderChips();
        }
      } catch {}
    }
  }

  populateSessions(sessions = []) {
    const sel = this._el('clSession');
    if (!sel) return;
    const prev = sel.value || 'ALL';
    sel.innerHTML = `<option value="ALL">All Unified Sessions (${sessions.length})</option>`;
    for (const s of sessions) {
      const d = typeof s === 'string' ? s : s.date;
      if (d) sel.add(new Option(d, d));
    }
    if (Array.from(sel.options).some(o => o.value === prev)) sel.value = prev;
  }

  _bindEvents() {
    this._el('clAnyTrigger')?.addEventListener('change', e => {
      this.triggerMode = e.target.checked ? 'any' : 'selected';
      this.renderBuilderChips();
    });
    this._el('clSlTpMode')?.addEventListener('change', e => {
      const isCust = e.target.value === 'custom';
      if (this._el('clStop')) this._el('clStop').disabled = !isCust;
      if (this._el('clTarget')) this._el('clTarget').disabled = !isCust;
    });
    if (this._el('clStop')) this._el('clStop').disabled = true;
    if (this._el('clTarget')) this._el('clTarget').disabled = true;

    this._el('btnClRun')?.addEventListener('click', () => this.runBacktest());
    this._el('btnClClear')?.addEventListener('click', () => {
      this.triggerMode = 'any';
      if (this._el('clAnyTrigger')) this._el('clAnyTrigger').checked = true;
      this.selectedTriggers.clear();
      this.include.clear();
      this.exclude.clear();
      this.renderBuilderChips();
    });
    this._el('btnClSave')?.addEventListener('click', () => this.saveCurrentCombo());
    this._el('btnClPlotOnChart')?.addEventListener('click', () => {
      this.cb.onPlotOnChart?.(this.getCurrentSpec());
    });
    this._el('btnClRandom')?.addEventListener('click', () => this.runDiscovery('random'));
    this._el('btnClRecommend')?.addEventListener('click', () => this.runDiscovery('recommend'));
    this._el('btnClOptimize')?.addEventListener('click', () => this.runOptimizeAddOns());
    this._el('btnClShowSaved')?.addEventListener('click', () => this.renderSavedList());
    document.querySelectorAll('[data-cl-preset]').forEach(btn => {
      btn.addEventListener('click', () => this.loadStarterPreset(btn.dataset.clPreset));
    });
    this._el('btnClHideDna')?.addEventListener('click', () => this._el('clBarDnaCard')?.classList.add('hidden'));
    this._el('btnClUseBarDna')?.addEventListener('click', () => this.applyBarDna());

    // Trades pagination
    this._el('btnClTradesFirst')?.addEventListener('click', () => { this.tradesPage = 0; this.renderTradesPage(); });
    this._el('btnClTradesPrev')?.addEventListener('click', () => { if (this.tradesPage > 0) { this.tradesPage--; this.renderTradesPage(); } });
    this._el('btnClTradesNext')?.addEventListener('click', () => {
      const total = this.result?.tradesList?.length || 0;
      const tp = Math.max(1, Math.ceil(total / this.tradesPageSize));
      if (this.tradesPage + 1 < tp) { this.tradesPage++; this.renderTradesPage(); }
    });
    this._el('btnClTradesLast')?.addEventListener('click', () => {
      const total = this.result?.tradesList?.length || 0;
      this.tradesPage = Math.max(0, Math.ceil(total / this.tradesPageSize) - 1);
      this.renderTradesPage();
    });
  }

  renderBuilderChips() {
    if (!this.catalog) return;
    const exp = this.catalog.explanations || {};

    const tWrap = this._el('clTriggerChips');
    if (tWrap) {
      tWrap.innerHTML = (this.catalog.triggers || []).map(t => {
        const on = this.selectedTriggers.has(t);
        const indCls = t.startsWith('IND:') ? 'ind-atom' : '';
        return `<button type="button" class="cl-chip ${indCls} ${on ? 'trig' : ''}" data-trig="${this._esc(t)}" title="${this._esc(exp[t] || t)}">${this._esc(t)}</button>`;
      }).join('');
      tWrap.querySelectorAll('button[data-trig]').forEach(btn => {
        btn.addEventListener('click', () => {
          const t = btn.dataset.trig;
          if (this.selectedTriggers.has(t)) this.selectedTriggers.delete(t);
          else {
            this.selectedTriggers.add(t);
            this.triggerMode = 'selected';
            if (this._el('clAnyTrigger')) this._el('clAnyTrigger').checked = false;
          }
          if (!this.selectedTriggers.size) {
            this.triggerMode = 'any';
            if (this._el('clAnyTrigger')) this._el('clAnyTrigger').checked = true;
          }
          this.renderBuilderChips();
        });
      });
    }

    const allConds = [...(this.catalog.contexts || []), ...(this.catalog.zones || [])];
    const iWrap = this._el('clIncludeChips');
    if (iWrap) {
      iWrap.innerHTML = allConds.map(c => {
        const on = this.include.has(c);
        const indCls = c.startsWith('IND:') ? 'ind-atom' : '';
        return `<button type="button" class="cl-chip ${indCls} ${on ? 'inc' : ''}" data-inc="${this._esc(c)}" title="${this._esc(exp[c] || c)}">+ ${this._esc(c)}</button>`;
      }).join('');
      iWrap.querySelectorAll('button[data-inc]').forEach(btn => {
        btn.addEventListener('click', () => {
          const c = btn.dataset.inc;
          if (this.include.has(c)) this.include.delete(c);
          else { this.include.add(c); this.exclude.delete(c); }
          this.renderBuilderChips();
        });
      });
    }

    const eWrap = this._el('clExcludeChips');
    if (eWrap) {
      eWrap.innerHTML = allConds.map(c => {
        const on = this.exclude.has(c);
        const indCls = c.startsWith('IND:') ? 'ind-atom' : '';
        return `<button type="button" class="cl-chip ${indCls} ${on ? 'exc' : ''}" data-exc="${this._esc(c)}" title="${this._esc(exp[c] || c)}">− ${this._esc(c)}</button>`;
      }).join('');
      eWrap.querySelectorAll('button[data-exc]').forEach(btn => {
        btn.addEventListener('click', () => {
          const c = btn.dataset.exc;
          if (this.exclude.has(c)) this.exclude.delete(c);
          else { this.exclude.add(c); this.include.delete(c); }
          this.renderBuilderChips();
        });
      });
    }
  }

  async runBacktest() {
    const st = this._el('clStatus');
    if (st) st.textContent = 'Running custom combination backtest across all unified sessions...';
    const payload = {
      sessionFilter: this._el('clSession')?.value || 'ALL',
      period: Number(this._el('clPeriod')?.value ?? -1),
      horizon: this._el('clHorizon')?.value || '15m',
      sideFilter: Number(this._el('clSide')?.value || 0),
      slTpMode: this._el('clSlTpMode')?.value || 'best',
      customStop: Number(this._el('clStop')?.value || 16),
      customTarget: Number(this._el('clTarget')?.value || 50),
      bePct: Number(this._el('clBePct')?.value || 0),
      reverseOnStop: Boolean(this._el('clReverseOnStop')?.checked),
      triggerMode: this.triggerMode,
      triggerLogic: this._el('clTriggerLogic')?.value || 'any',
      triggers: Array.from(this.selectedTriggers),
      include: Array.from(this.include),
      exclude: Array.from(this.exclude)
    };
    try {
      const res = await (window.ofbFetch || fetch)('/api/lab/custom-test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      this.result = data;
      if (st) st.textContent = `Backtest complete in ${data.elapsedMs || 0}ms · ${data.matchedSignals || 0} matching signals → ${data.trades || 0} closed trades.`;
      this.renderResult();
    } catch (err) {
      if (st) st.textContent = 'Backtest error: ' + err.message;
    }
  }

  renderResult() {
    const d = this.result;
    if (!d) return;
    if (this._el('clResultTitle')) this._el('clResultTitle').textContent = `${d.combo?.name || 'Custom Combo'} · SL ${d.stop} / TP ${d.target}`;
    if (this._el('clMatchedCount')) this._el('clMatchedCount').textContent = `${d.matchedSignals || 0} matching signals`;

    const kpis = [
      ['Net Points', `${d.netPts >= 0 ? '+' : ''}${d.netPts.toFixed(2)} pts`, d.netPts >= 0 ? '#26c6a0' : '#ef5350'],
      ['Win Rate', `${d.wr}%`, '#e6edf5'],
      ['Trades', `${d.trades}`, '#e6edf5'],
      ['Profit Factor', `${d.pf >= 99 ? '∞' : d.pf.toFixed(2)}`, d.pf >= 1.2 ? '#26c6a0' : '#e6edf5'],
      ['Max Drawdown', `-${Number(d.maxDd || 0).toFixed(2)} pts`, '#ff9d9a'],
      ['Avg / Trade', `${d.avgTrade >= 0 ? '+' : ''}${Number(d.avgTrade || 0).toFixed(2)} pts`, d.avgTrade >= 0 ? '#26c6a0' : '#ef5350']
    ];
    this._el('clKpiRow').innerHTML = kpis.map(([k, v, col]) =>
      `<div class="kpi-box"><div class="k">${k}</div><div class="v" style="color:${col}">${v}</div></div>`
    ).join('');

    this._renderLineSvg('clEquitySvg', d.equityCurve || [0], '#66e3c2', 'Equity (pts)');
    this._renderLineSvg('clDdSvg', d.drawdownCurve || [0], '#ff9d9a', 'Drawdown (pts)');

    const tot = Math.max(1, d.trades);
    const tpPct = (d.tp / tot) * 100;
    const slPct = tpPct + (d.sl / tot) * 100;
    this._el('clOutcomeRing').innerHTML = `
      <div class="lab-donut" style="--tp-end:${tpPct.toFixed(1)}%;--sl-end:${slPct.toFixed(1)}%"><b>${d.trades}</b></div>
      <div class="lab-donut-legend">
        <div><span class="dot bull"></span> Target: <b>${d.tp}</b> (${tpPct.toFixed(0)}%)</div>
        <div><span class="dot bear"></span> Stop: <b>${d.sl}</b> (${((d.sl / tot) * 100).toFixed(0)}%)</div>
        ${d.be > 0 ? `<div><span class="dot" style="background:#ffd166"></span> Breakeven: <b>${d.be}</b> (${((d.be / tot) * 100).toFixed(0)}%)</div>` : ''}
        <div><span class="dot info"></span> Timeout: <b>${d.timeout}</b> (${((d.timeout / tot) * 100).toFixed(0)}%)</div>
      </div>
    `;

    this._el('clRecipeBox').innerHTML = `
      <div class="lab-recipe-cols">
        <div>
          <div class="lab-subhdr">Entry Conditions</div>
          <ol>${(d.combo?.entryRules || []).map(x => typeof x === 'object'
            ? `<li><b>${this._esc(x.title)}</b><div class="lab-rule-desc">${this._esc(x.desc)}</div></li>`
            : `<li>${this._esc(x)}</li>`).join('')}</ol>
        </div>
        <div>
          <div class="lab-subhdr">Exit Rules (First Hit)</div>
          <ol>${(d.exitRules || []).map(x => `<li>${this._esc(x)}</li>`).join('')}</ol>
        </div>
      </div>
    `;

    const grid = d.topSlTpGrid || [];
    this._el('clTopSlTpWrap').innerHTML = grid.length ? `
      <table class="nt-table">
        <thead><tr><th>SL / TP</th><th>Trades</th><th>WR%</th><th>PF</th><th>Net Pts</th></tr></thead>
        <tbody>
          ${grid.map(g => `<tr data-sl="${g.stop}" data-tp="${g.target}" style="cursor:pointer">
            <td><b>${g.stop} / ${g.target}</b></td>
            <td>${g.trades}</td>
            <td>${g.wr}%</td>
            <td>${g.pf >= 99 ? '∞' : g.pf.toFixed(2)}</td>
            <td style="color:${g.netPts >= 0 ? '#26c6a0' : '#ef5350'};font-weight:700">${g.netPts >= 0 ? '+' : ''}${g.netPts.toFixed(1)}</td>
          </tr>`).join('')}
        </tbody>
      </table>
    ` : '<div class="muted" style="padding:10px">Custom SL/TP mode active.</div>';

    this._el('clTopSlTpWrap')?.querySelectorAll('tr[data-sl]').forEach(tr => {
      tr.addEventListener('click', () => {
        if (this._el('clSlTpMode')) this._el('clSlTpMode').value = 'custom';
        if (this._el('clStop')) { this._el('clStop').disabled = false; this._el('clStop').value = tr.dataset.sl; }
        if (this._el('clTarget')) { this._el('clTarget').disabled = false; this._el('clTarget').value = tr.dataset.tp; }
        this.runBacktest();
      });
    });

    const rc = d.riskComparison || [];
    const rcWrap = this._el('clRiskCompareWrap');
    if (rcWrap) {
      rcWrap.innerHTML = rc.length ? `
        <table class="nt-table">
          <thead><tr><th>Risk Mode</th><th>Trades</th><th>WR%</th><th>PF</th><th>Max DD</th><th>Net Pts</th></tr></thead>
          <tbody>
            ${rc.map(r => `<tr data-be="${r.bePct}" data-rev="${r.reverseOnStop ? 1 : 0}" style="cursor:pointer">
              <td><b>${this._esc(r.label)}</b></td>
              <td>${r.trades}</td>
              <td>${r.wr}%</td>
              <td style="color:${r.pf >= 1.2 ? '#26c6a0' : '#e6edf5'}">${r.pf >= 99 ? '∞' : r.pf.toFixed(2)}</td>
              <td style="color:#ff9d9a">-${Number(r.maxDd || 0).toFixed(1)}</td>
              <td style="color:${r.netPts >= 0 ? '#26c6a0' : '#ef5350'};font-weight:700">${r.netPts >= 0 ? '+' : ''}${r.netPts.toFixed(2)}</td>
            </tr>`).join('')}
          </tbody>
        </table>
      ` : '';
      rcWrap.querySelectorAll('tr[data-be]').forEach(tr => {
        tr.addEventListener('click', () => {
          if (this._el('clBePct')) this._el('clBePct').value = tr.dataset.be;
          if (this._el('clReverseOnStop')) this._el('clReverseOnStop').checked = tr.dataset.rev === '1';
          this.runBacktest();
        });
      });
    }

    this._el('clDayWrap').innerHTML = `
      <table class="nt-table">
        <thead><tr><th>Date</th><th>Split</th><th>Bars</th><th>Trades</th><th>TP/SL/TO</th><th>Net Pts</th></tr></thead>
        <tbody>
          ${(d.dayBreakdown || []).map(b => `<tr>
            <td>${this._esc(b.date)}</td>
            <td><span class="pill ${b.split === 'Val' ? 'info' : 'warn'}">${b.split}</span></td>
            <td class="muted">${b.bars}</td>
            <td>${b.trades}</td>
            <td class="muted">${b.tp}/${b.sl}/${b.timeout}</td>
            <td style="color:${b.netPts >= 0 ? '#26c6a0' : '#ef5350'};font-weight:700">${b.netPts >= 0 ? '+' : ''}${b.netPts.toFixed(2)}</td>
          </tr>`).join('')}
        </tbody>
      </table>
    `;

    this._el('clTradeCount').textContent = String((d.tradesList || []).length);
    this.tradesPage = 0;
    this.renderTradesPage();
  }

  renderTradesPage() {
    const d = this.result;
    const trades = d?.tradesList || [];
    const tWrap = this._el('clTradesWrap');
    if (!tWrap) return;

    const total = trades.length;
    const tp = Math.max(1, Math.ceil(total / this.tradesPageSize));
    this.tradesPage = Math.max(0, Math.min(tp - 1, this.tradesPage));
    const start = this.tradesPage * this.tradesPageSize;
    const end = Math.min(total, start + this.tradesPageSize);
    const rev = trades.slice().reverse().slice(start, end);

    if (this._el('clTradesPageInfo')) {
      this._el('clTradesPageInfo').textContent = total ? `Page ${this.tradesPage + 1} / ${tp} (${start + 1}–${end} of ${total})` : 'Page 1 / 1';
    }
    if (this._el('btnClTradesFirst')) this._el('btnClTradesFirst').disabled = this.tradesPage <= 0;
    if (this._el('btnClTradesPrev')) this._el('btnClTradesPrev').disabled = this.tradesPage <= 0;
    if (this._el('btnClTradesNext')) this._el('btnClTradesNext').disabled = this.tradesPage + 1 >= tp;
    if (this._el('btnClTradesLast')) this._el('btnClTradesLast').disabled = this.tradesPage + 1 >= tp;

    tWrap.innerHTML = rev.length ? `
      <table class="nt-table">
        <thead><tr><th>Date</th><th>Entry</th><th>Side</th><th>Entry → Exit</th><th>Outcome</th><th>Net</th><th>Rule</th></tr></thead>
        <tbody>
          ${rev.map((t, idx) => `<tr data-tidx="${total - 1 - (start + idx)}">
            <td>${this._esc(t.date)}</td>
            <td>${this._esc(t.entryTimeStr)}</td>
            <td><span class="pill ${t.side > 0 ? 'bull' : 'bear'}">${t.side > 0 ? 'LONG' : 'SHORT'}</span></td>
            <td>${t.entryPrice.toFixed(2)} → ${t.exitPrice.toFixed(2)}</td>
            <td><span class="pill ${t.outcome === 'Target' ? 'bull' : t.outcome === 'Stop' ? 'bear' : 'warn'}">${t.outcome}</span></td>
            <td style="color:${t.net >= 0 ? '#26c6a0' : '#ef5350'};font-weight:700">${t.net >= 0 ? '+' : ''}${t.net.toFixed(2)}</td>
            <td class="muted">${this._esc(t.rule)}</td>
          </tr>`).join('')}
        </tbody>
      </table>
    ` : '<div class="muted" style="padding:12px">No trades simulated.</div>';

    tWrap.querySelectorAll('tr[data-tidx]').forEach(tr => {
      tr.addEventListener('click', () => {
        const tIdx = Number(tr.dataset.tidx);
        const t = trades[tIdx];
        if (t) {
          this.cb.onJumpToTrade?.(t, tIdx, trades, {
            comboId: '__custom__',
            name: d.combo?.name || 'Custom Combo',
            stop: d.stop,
            target: d.target
          });
        }
      });
    });
  }

  async runDiscovery(mode) {
    const wrap = this._el('clDiscoveryWrap');
    if (wrap) wrap.innerHTML = `<span class="muted small">${mode === 'random' ? 'Generating random combinations...' : 'Scanning smart recommendations...'}</span>`;
    try {
      const res = await (window.ofbFetch || fetch)('/api/lab/discover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode, horizon: this._el('clHorizon')?.value || '15m', minTrades: 15 })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      const items = data.items || [];
      wrap.innerHTML = items.length ? items.map((it, idx) => `
        <div class="cl-disc-card" data-didx="${idx}">
          <div style="display:flex;justify-content:space-between;gap:6px;align-items:center">
            <b style="font-size:11.5px">${this._esc(it.name)}</b>
            <span class="pill info">${this._esc(it.badge)}</span>
          </div>
          <div class="muted small">SL ${it.stop} / TP ${it.target} · ${it.trades} tr · ${it.wr}% WR · PF <b>${it.pf}</b> · <span style="color:${it.netPts >= 0 ? '#26c6a0' : '#ef5350'}">${it.netPts >= 0 ? '+' : ''}${it.netPts.toFixed(1)}</span></div>
        </div>
      `).join('') : '<span class="muted small">No setups matched.</span>';

      wrap.querySelectorAll('.cl-disc-card[data-didx]').forEach(card => {
        card.addEventListener('click', () => {
          const it = items[Number(card.dataset.didx)];
          if (!it) return;
          this.loadSpecIntoBuilder(it);
          this.runBacktest();
        });
      });
    } catch (err) {
      if (wrap) wrap.innerHTML = `<span class="muted small">Error: ${this._esc(err.message)}</span>`;
    }
  }

  loadStarterPreset(key) {
    const presets = {
      sniper_abs: { triggerMode: 'selected', triggers: ['Early Absorption'], include: ['Agreeing delta', 'Normal tape'], exclude: ['Brain opposite'] },
      cvd_rev: { triggerMode: 'selected', triggers: ['CVD Div', 'CVD Abs'], include: ['Zone Absorption'], exclude: ['Fast tape'] },
      strip_cons: { triggerMode: 'selected', triggers: ['Strip 5+ Consensus'], include: ['Brain aligned', 'EMA20 aligned'], exclude: [] },
      fade_exhaust: { triggerMode: 'selected', triggers: ['EXHAUST'], include: ['RangeRotation', 'Normal tape'], exclude: ['Fast directional stall'] }
    };
    const p = presets[key];
    if (!p) return;
    this.loadSpecIntoBuilder(p);
    this.runBacktest();
  }

  async runOptimizeAddOns() {
    const wrap = this._el('clDiscoveryWrap');
    if (wrap) wrap.innerHTML = '<span class="muted small">Testing all remaining conditions to find the best add-on...</span>';
    try {
      const res = await (window.ofbFetch || fetch)('/api/lab/optimize-addons', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          horizon: this._el('clHorizon')?.value || '15m',
          sideFilter: Number(this._el('clSide')?.value || 0),
          triggerMode: this.triggerMode,
          triggerLogic: this._el('clTriggerLogic')?.value || 'any',
          triggers: Array.from(this.selectedTriggers),
          include: Array.from(this.include),
          exclude: Array.from(this.exclude),
          minTrades: 15
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      const items = data.items || [];
      wrap.innerHTML = items.length ? items.map((it, idx) => `
        <div class="cl-disc-card" data-oidx="${idx}">
          <div style="display:flex;justify-content:space-between;gap:6px;align-items:center">
            <b style="font-size:11.5px">${this._esc(it.name)}</b>
            <span class="pill bull">${this._esc(it.badge)}</span>
          </div>
          <div class="muted small">SL ${it.stop} / TP ${it.target} · ${it.trades} tr · ${it.wr}% WR · PF <b>${it.pf}</b> · <span style="color:${it.netPts >= 0 ? '#26c6a0' : '#ef5350'}">${it.netPts >= 0 ? '+' : ''}${it.netPts.toFixed(1)}</span></div>
        </div>
      `).join('') : '<span class="muted small">No single add-on improved the current setup.</span>';

      wrap.querySelectorAll('.cl-disc-card[data-oidx]').forEach(card => {
        card.addEventListener('click', () => {
          const it = items[Number(card.dataset.oidx)];
          if (!it) return;
          if (it.action === 'include') { this.include.add(it.tag); this.exclude.delete(it.tag); }
          else { this.exclude.add(it.tag); this.include.delete(it.tag); }
          this.renderBuilderChips();
          this.runBacktest();
        });
      });
    } catch (err) {
      if (wrap) wrap.innerHTML = `<span class="muted small">Error: ${this._esc(err.message)}</span>`;
    }
  }

  loadSpecIntoBuilder(spec) {
    this.triggerMode = spec.triggerMode || (spec.triggers?.length ? 'selected' : 'any');
    if (this._el('clAnyTrigger')) this._el('clAnyTrigger').checked = this.triggerMode === 'any';
    if (this._el('clTriggerLogic')) this._el('clTriggerLogic').value = spec.triggerLogic || 'any';
    if (spec.sessionFilter && this._el('clSession')) this._el('clSession').value = spec.sessionFilter;
    if (spec.period != null && this._el('clPeriod')) this._el('clPeriod').value = String(spec.period);
    if (spec.horizon && this._el('clHorizon')) this._el('clHorizon').value = spec.horizon;
    if (spec.sideFilter != null && this._el('clSide')) this._el('clSide').value = String(spec.sideFilter);
    if (spec.slTpMode && this._el('clSlTpMode')) {
      this._el('clSlTpMode').value = spec.slTpMode;
      const isCust = spec.slTpMode === 'custom';
      if (this._el('clStop')) this._el('clStop').disabled = !isCust;
      if (this._el('clTarget')) this._el('clTarget').disabled = !isCust;
    }
    if (spec.stop != null && this._el('clStop')) this._el('clStop').value = String(spec.stop);
    if (spec.target != null && this._el('clTarget')) this._el('clTarget').value = String(spec.target);
    if (spec.bePct != null && this._el('clBePct')) this._el('clBePct').value = String(spec.bePct);
    if (spec.reverseOnStop != null && this._el('clReverseOnStop')) this._el('clReverseOnStop').checked = Boolean(spec.reverseOnStop);
    this.selectedTriggers = new Set(spec.triggers || []);
    this.include = new Set(spec.include || []);
    this.exclude = new Set(spec.exclude || []);
    this.renderBuilderChips();
  }

  getCurrentSpec() {
    return {
      name: this.result?.combo?.name || 'Custom Signal',
      triggerMode: this.triggerMode,
      triggerLogic: this._el('clTriggerLogic')?.value || 'any',
      period: Number(this._el('clPeriod')?.value ?? -1),
      sideFilter: Number(this._el('clSide')?.value || 0),
      triggers: Array.from(this.selectedTriggers),
      include: Array.from(this.include),
      exclude: Array.from(this.exclude),
      stop: this.result?.stop ?? Number(this._el('clStop')?.value || 16),
      target: this.result?.target ?? Number(this._el('clTarget')?.value || 22),
      bePct: Number(this._el('clBePct')?.value || 0),
      reverseOnStop: Boolean(this._el('clReverseOnStop')?.checked)
    };
  }

  async saveCurrentCombo() {
    const defName = this.result?.combo?.name || 'My Custom Combo';
    const name = typeof window.openInputDialog === 'function'
      ? await window.openInputDialog({
          title: 'Save Custom Combination',
          subtitle: 'Store this setup for quick access and Chart Signal plotting',
          defaultValue: defName,
          confirmLabel: 'Save Combo'
        })
      : defName;
    if (!name) return;
    this.saved.unshift({
      name,
      triggerMode: this.triggerMode,
      triggerLogic: this._el('clTriggerLogic')?.value || 'any',
      sessionFilter: this._el('clSession')?.value || 'ALL',
      period: Number(this._el('clPeriod')?.value ?? -1),
      horizon: this._el('clHorizon')?.value || '15m',
      sideFilter: Number(this._el('clSide')?.value || 0),
      slTpMode: this._el('clSlTpMode')?.value || 'best',
      bePct: Number(this._el('clBePct')?.value || 0),
      reverseOnStop: Boolean(this._el('clReverseOnStop')?.checked),
      triggers: Array.from(this.selectedTriggers),
      include: Array.from(this.include),
      exclude: Array.from(this.exclude),
      stop: this.result?.stop ?? 16,
      target: this.result?.target ?? 50,
      pf: this.result?.pf ?? 0,
      netPts: this.result?.netPts ?? 0,
      trades: this.result?.trades ?? 0,
      wr: this.result?.wr ?? 0
    });
    this._saveSaved();
    this.renderSavedList();
  }

  renderSavedList() {
    const wrap = this._el('clDiscoveryWrap');
    if (!wrap) return;
    wrap.innerHTML = this.saved.length ? this.saved.map((it, idx) => `
      <div class="cl-disc-card" data-sidx="${idx}">
        <div style="display:flex;justify-content:space-between;gap:6px;align-items:center">
          <b style="font-size:11.5px">${this._esc(it.name)}</b>
          <div style="display:flex;gap:4px">
            <button type="button" class="nt-btn compact" data-plot="${idx}" title="Plot on Chart">✨</button>
            <button type="button" class="nt-btn compact" data-del="${idx}" title="Delete">✕</button>
          </div>
        </div>
        <div class="muted small">SL ${it.stop} / TP ${it.target} · ${it.trades} tr · ${it.wr}% WR · PF ${it.pf}</div>
      </div>
    `).join('') : '<span class="muted small">No saved custom combinations yet. Build one and click "Save Combo".</span>';

    wrap.querySelectorAll('button[data-plot]').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        const it = this.saved[Number(btn.dataset.plot)];
        if (it) this.cb.onPlotOnChart?.(it);
      });
    });
    wrap.querySelectorAll('button[data-del]').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        this.saved.splice(Number(btn.dataset.del), 1);
        this._saveSaved();
        this.renderSavedList();
      });
    });
    wrap.querySelectorAll('.cl-disc-card[data-sidx]').forEach(card => {
      card.addEventListener('click', () => {
        const it = this.saved[Number(card.dataset.sidx)];
        if (!it) return;
        this.loadSpecIntoBuilder(it);
        this.runBacktest();
      });
    });
  }

  async inspectBar(date, frame) {
    if (!date || !frame) return;
    try {
      const res = await (window.ofbFetch || fetch)('/api/lab/inspect-bar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          date,
          localIndex: frame.localIndex,
          barIndex: frame.barIndex,
          horizon: this._el('clHorizon')?.value || '15m'
        })
      });
      const dna = await res.json();
      if (!res.ok) throw new Error(dna.error || `HTTP ${res.status}`);
      this.lastDna = dna;
      const card = this._el('clBarDnaCard');
      if (card) card.classList.remove('hidden');
      if (this._el('clDnaTitle')) this._el('clDnaTitle').textContent = `${dna.date} · Bar #${dna.barIndex} (${dna.timeStr} Cairo)`;
      if (this._el('clDnaMeta')) {
        this._el('clDnaMeta').textContent = `Regime: ${dna.regime} · Allowed: ${dna.allowedDir} · Delta: ${dna.ohlc?.delta ?? 0} · CVD: ${dna.cvd}`;
      }
      const all = [
        ...(dna.activeTriggers || []).map(x => ({ tag: x, cls: 'trig' })),
        ...(dna.activeContexts || []).map(x => ({ tag: x, cls: 'inc' })),
        ...(dna.activeZones || []).map(x => ({ tag: x, cls: 'inc' }))
      ];
      if (this._el('clDnaChips')) {
        this._el('clDnaChips').innerHTML = all.length
          ? all.map(x => `<span class="cl-chip ${x.cls}" title="${this._esc(dna.explanations?.[x.tag] || x.tag)}">${this._esc(x.tag)}</span>`).join('')
          : '<span class="muted small">No active triggers or zone tags recorded on this bar.</span>';
      }
    } catch (err) {
      console.error('[Inspect Bar]', err);
    }
  }

  applyBarDna() {
    if (!this.lastDna) return;
    this.selectedTriggers = new Set(this.lastDna.activeTriggers || []);
    this.triggerMode = this.selectedTriggers.size ? 'selected' : 'any';
    if (this._el('clAnyTrigger')) this._el('clAnyTrigger').checked = this.triggerMode === 'any';
    this.include = new Set([...(this.lastDna.activeContexts || []), ...(this.lastDna.activeZones || [])]);
    this.exclude.clear();
    this.renderBuilderChips();
    this.runBacktest();
  }

  _renderLineSvg(id, vals, stroke, title) {
    const el = this._el(id);
    if (!el) return;
    const W = 380, H = 135, pad = 12;
    let lo = Math.min(0, ...vals), hi = Math.max(0, ...vals);
    if (hi - lo < 1) { hi += 1; lo -= 1; }
    const xOf = i => pad + (i / Math.max(1, vals.length - 1)) * (W - pad * 2);
    const yOf = v => pad + ((hi - v) / (hi - lo)) * (H - pad * 2);
    const pts = vals.map((v, i) => `${xOf(i).toFixed(1)},${yOf(v).toFixed(1)}`).join(' ');
    const yZero = yOf(0).toFixed(1);
    el.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
        <line x1="${pad}" y1="${yZero}" x2="${W - pad}" y2="${yZero}" stroke="#2b3d52" stroke-dasharray="3 3"/>
        <polyline fill="none" stroke="${stroke}" stroke-width="2" points="${pts}"/>
        <text x="${pad}" y="11" fill="#8fa6bf" font-size="10">${this._esc(title)} (${vals[vals.length - 1]?.toFixed(1) ?? 0})</text>
      </svg>
    `;
  }
}

window.BrainCombinationLab = BrainCombinationLab;
