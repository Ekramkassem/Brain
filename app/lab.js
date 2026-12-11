'use strict';

/**
 * BrainComboLab — Unified Multi-Day Combinatorial Strategy Optimizer,
 * PF-Threshold Portfolio Pooler, Trading Plan Builder & Monte Carlo Simulator.
 */
const FILTER_COLUMNS = [
  { key: 'stop', label: 'Stop (pts)', step: '1' },
  { key: 'target', label: 'Target (pts)', step: '1' },
  { key: 'trades', label: 'Trades', step: '1' },
  { key: 'perDay', label: 'Tr / Day', step: '0.1' },
  { key: 'tp', label: 'Targets (TP)', step: '1' },
  { key: 'sl', label: 'Stops (SL)', step: '1' },
  { key: 'timeout', label: 'Timeouts', step: '1' },
  { key: 'wr', label: 'Win %', step: '1' },
  { key: 'pf', label: 'Profit Factor', step: '0.1' },
  { key: 'netPts', label: 'Net Pts', step: '1' },
  { key: 'avgTrade', label: 'Avg / Trade', step: '0.1' },
  { key: 'maxDd', label: 'Max DD (pts)', step: '1' },
  { key: 'trainNet', label: 'Train Net', step: '1' },
  { key: 'valNet', label: 'Val Net', step: '1' }
];

class BrainComboLab {
  constructor(callbacks = {}) {
    this.cb = callbacks;
    this.matrixData = null;
    this.rows = [];
    this.selected = null;
    this.detail = null;
    this.sortBy = 'netPts';
    this.sortDir = 'desc';
    this.page = 0;
    this.pageSize = 60;
    this.tradesPage = 0;
    this.tradesPageSize = 100;
    this.favorites = new Set(this._loadFavorites());
    this.bound = false;
  }

  _loadFavorites() {
    try {
      const v = JSON.parse(localStorage.getItem('ofb_labFavorites') || '[]');
      return Array.isArray(v) ? v : [];
    } catch { return []; }
  }

  _saveFavorites() {
    try { localStorage.setItem('ofb_labFavorites', JSON.stringify(Array.from(this.favorites))); } catch {}
  }

  _favKey(r) {
    return `${r.comboId}|${r.stop}|${r.target}`;
  }

  _el(id) { return document.getElementById(id); }
  _esc(s) { return String(s ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m])); }

  async init(sessions = []) {
    if (!this.bound) {
      this._bindEvents();
      this.bound = true;
    }
    this.populateSessionFilter(sessions);
    await this.runMatrix(0);
  }

  populateSessionFilter(sessions = []) {
    const sel = this._el('labDayFilter');
    if (!sel) return;
    const prev = sel.value || 'ALL';
    sel.innerHTML = `<option value="ALL">All Unified Sessions (${sessions.length})</option>`;
    for (const s of sessions) {
      const d = typeof s === 'string' ? s : s.date;
      if (!d) continue;
      sel.add(new Option(d, d));
    }
    if (Array.from(sel.options).some(o => o.value === prev)) sel.value = prev;
  }

  _syncScopeUi() {
    const scope = this._el('labScope')?.value || 'best';
    const isPort = scope === 'portfolio';
    this._el('labPortfolioPanel')?.classList.toggle('hidden', !isPort);
    const comboInput = this._el('labComboInput');
    if (comboInput) comboInput.disabled = (scope !== 'one' && scope !== 'custom');

    const periodSel = this._el('labPeriod');
    const mergePeriods = isPort && this._el('labPortPeriodMode')?.value === 'merged';
    if (periodSel) periodSel.disabled = mergePeriods;

    const slTpMode = this._el('labPortSlTpMode')?.value || 'fixed';
    if (this._el('labPortStop')) this._el('labPortStop').disabled = slTpMode === 'matched';
    if (this._el('labPortTarget')) this._el('labPortTarget').disabled = slTpMode === 'matched';

    const shared = this._el('labPortAgreement')?.value === 'shared';
    if (this._el('labPortMinVotes')) this._el('labPortMinVotes').disabled = !shared;
  }

  _bindEvents() {
    const rerunFirst = () => {
      this._syncScopeUi();
      this.runMatrix(0);
    };
    ['labDayFilter', 'labPeriod', 'labHorizon', 'labScope', 'labBePct', 'labReverseOnStop'].forEach(id => {
      this._el(id)?.addEventListener('change', rerunFirst);
    });

    this._el('labComboInput')?.addEventListener('change', () => {
      const scope = this._el('labScope')?.value;
      if (scope === 'one' || scope === 'custom') this.runMatrix(0);
    });

    this._el('btnLabRunCustom')?.addEventListener('click', () => {
      const sc = this._el('labScope');
      if (sc) sc.value = 'custom';
      this._syncScopeUi();
      this.runMatrix(0);
    });

    // Portfolio Pool controls
    ['labPortPeriodMode', 'labPortSlTpMode', 'labPortAgreement'].forEach(id => {
      this._el(id)?.addEventListener('change', () => this._syncScopeUi());
    });
    this._el('btnRunPortfolio')?.addEventListener('click', () => {
      const sc = this._el('labScope');
      if (sc) sc.value = 'portfolio';
      this._syncScopeUi();
      this.runMatrix(0);
    });
    this._el('btnExportPortfolioJson')?.addEventListener('click', () => this.exportPortfolioJson());

    // Render compact 14-column Min/Max filter grid
    const fGrid = this._el('labColFiltersGrid');
    if (fGrid && !fGrid.children.length) {
      fGrid.innerHTML = FILTER_COLUMNS.map(c => `
        <div class="lab-fbox">
          <div class="lab-fbox-lbl">${this._esc(c.label)}</div>
          <div class="lab-fbox-pair">
            <input type="number" class="nt-input" data-fcol="${c.key}" data-fbound="min" step="${c.step}" placeholder="Min">
            <input type="number" class="nt-input" data-fcol="${c.key}" data-fbound="max" step="${c.step}" placeholder="Max">
          </div>
        </div>
      `).join('');
      fGrid.querySelectorAll('input[data-fcol]').forEach(inp => {
        inp.addEventListener('keydown', e => {
          if (e.key === 'Enter') this.runMatrix(0);
        });
      });
    }

    const nameInp = this._el('labFilterName');
    const searchInp = this._el('labSearch');
    if (nameInp && searchInp) {
      nameInp.addEventListener('input', () => { searchInp.value = nameInp.value; });
      nameInp.addEventListener('keydown', e => { if (e.key === 'Enter') this.runMatrix(0); });
      searchInp.addEventListener('input', () => { nameInp.value = searchInp.value; });
    }

    // Quick & Advanced Matrix Filters
    let deb = null;
    const debouncedRun = () => {
      clearTimeout(deb);
      deb = setTimeout(() => this.runMatrix(0), 220);
    };
    ['labSearch', 'labMinTrades', 'labMinPf'].forEach(id => {
      this._el(id)?.addEventListener('input', debouncedRun);
    });
    this._el('labHideLosers')?.addEventListener('change', () => this.runMatrix(0));
    this._el('labPositiveRr')?.addEventListener('change', () => this.runMatrix(0));
    this._el('btnApplyLabFilters')?.addEventListener('click', () => this.runMatrix(0));
    this._el('btnResetLabFilters')?.addEventListener('click', () => {
      if (this._el('labSearch')) this._el('labSearch').value = '';
      if (this._el('labFilterName')) this._el('labFilterName').value = '';
      if (this._el('labMinTrades')) this._el('labMinTrades').value = '1';
      if (this._el('labMinPf')) this._el('labMinPf').value = '0';
      if (this._el('labHideLosers')) this._el('labHideLosers').checked = true;
      if (this._el('labPositiveRr')) this._el('labPositiveRr').checked = false;
      this._el('labColFiltersGrid')?.querySelectorAll('input[data-fcol]').forEach(inp => { inp.value = ''; });
      this.runMatrix(0);
    });

    // Pagination
    this._el('btnLabPagePrev')?.addEventListener('click', () => {
      if (this.page > 0) this.runMatrix(this.page - 1);
    });
    this._el('btnLabPageNext')?.addEventListener('click', () => {
      const totalPages = this.matrixData?.totalPages || 1;
      if (this.page + 1 < totalPages) this.runMatrix(this.page + 1);
    });

    // Simulated Trades Pagination
    this._el('btnTradesFirst')?.addEventListener('click', () => {
      this.tradesPage = 0;
      this.renderTradesPage();
    });
    this._el('btnTradesPrev')?.addEventListener('click', () => {
      if (this.tradesPage > 0) { this.tradesPage--; this.renderTradesPage(); }
    });
    this._el('btnTradesNext')?.addEventListener('click', () => {
      const total = this.detail?.tradesList?.length || 0;
      const totalPages = Math.max(1, Math.ceil(total / this.tradesPageSize));
      if (this.tradesPage + 1 < totalPages) { this.tradesPage++; this.renderTradesPage(); }
    });
    this._el('btnTradesLast')?.addEventListener('click', () => {
      const total = this.detail?.tradesList?.length || 0;
      this.tradesPage = Math.max(0, Math.ceil(total / this.tradesPageSize) - 1);
      this.renderTradesPage();
    });

    this._el('btnLabFavSelected')?.addEventListener('click', () => {
      if (!this.selected) return;
      const k = this._favKey(this.selected);
      if (this.favorites.has(k)) this.favorites.delete(k);
      else this.favorites.add(k);
      this._saveFavorites();
      this.renderMatrixTable();
      this._updateSelectedFavBtn();
    });
    this._el('btnCopyPlan')?.addEventListener('click', () => this.copyTradingPlan());
    this._el('btnRunMonteCarlo')?.addEventListener('click', () => this.runMonteCarlo());
    this._syncScopeUi();
  }

  _updateSelectedFavBtn() {
    const btn = this._el('btnLabFavSelected');
    if (!btn || !this.selected) return;
    const on = this.favorites.has(this._favKey(this.selected));
    btn.textContent = on ? '★ Favorited' : '☆ Favorite';
    btn.classList.toggle('active', on);
  }

  _populatePortStopTarget(stops = [], targets = []) {
    const sEl = this._el('labPortStop');
    const tEl = this._el('labPortTarget');
    if (sEl && sEl.options.length === 0 && stops.length) {
      for (const s of stops) sEl.add(new Option(`${s} pts`, String(s)));
      sEl.value = stops.includes(19) ? '19' : String(stops[Math.floor(stops.length / 2)]);
    }
    if (tEl && tEl.options.length === 0 && targets.length) {
      for (const t of targets) tEl.add(new Option(`${t} pts`, String(t)));
      tEl.value = targets.includes(19) ? '19' : String(targets[Math.floor(targets.length / 2)]);
    }
  }

  _buildPayload(page = this.page) {
    return {
      sessionFilter: this._el('labDayFilter')?.value || 'ALL',
      period: Number(this._el('labPeriod')?.value ?? -1),
      horizon: this._el('labHorizon')?.value || '15m',
      scope: this._el('labScope')?.value || 'best',
      comboId: this._el('labComboInput')?.value?.trim() || 'All accepted',
      customStop: Number(this._el('labCustomStop')?.value || 12),
      customTarget: Number(this._el('labCustomTarget')?.value || 22),
      favorites: Array.from(this.favorites),
      // Portfolio Pool options
      minPf: Number(this._el('labPortMinPf')?.value || 1.5),
      periodMode: this._el('labPortPeriodMode')?.value || 'selected',
      minTrades: Number(this._el('labPortMinTrades')?.value || 20),
      slTpMode: this._el('labPortSlTpMode')?.value || 'fixed',
      fixedStop: Number(this._el('labPortStop')?.value || 19),
      fixedTarget: Number(this._el('labPortTarget')?.value || 19),
      signalScope: this._el('labPortAgreement')?.value || 'all',
      minVotes: Number(this._el('labPortMinVotes')?.value || 2),
      bePct: Number(this._el('labBePct')?.value || 0),
      reverseOnStop: Boolean(this._el('labReverseOnStop')?.checked),
      // Server-side filters, sorting, pagination
      filters: this._collectFilters(),
      sortBy: this.sortBy,
      sortDir: this.sortDir,
      page,
      pageSize: this.pageSize
    };
  }

  _collectFilters() {
    const ranges = {};
    let activeCount = 0;
    this._el('labColFiltersGrid')?.querySelectorAll('input[data-fcol]').forEach(inp => {
      const val = inp.value.trim();
      if (val === '') return;
      const col = inp.dataset.fcol;
      const bound = inp.dataset.fbound;
      if (!ranges[col]) ranges[col] = {};
      ranges[col][bound] = Number(val);
      activeCount++;
    });
    const search = (this._el('labSearch')?.value || this._el('labFilterName')?.value || '').trim();
    if (search) activeCount++;
    const badge = this._el('labFilterActiveBadge');
    if (badge) {
      badge.classList.toggle('hidden', activeCount === 0);
      if (activeCount > 0) badge.textContent = `${activeCount} active`;
    }
    return {
      search,
      hideLosers: Boolean(this._el('labHideLosers')?.checked),
      positiveRr: Boolean(this._el('labPositiveRr')?.checked),
      minTrades: this._el('labMinTrades')?.value || '',
      minPf: this._el('labMinPf')?.value || '',
      ranges
    };
  }

  async runMatrix(page = 0) {
    this.page = Math.max(0, page);
    const stEl = this._el('labMatrixStatus');
    if (stEl) stEl.textContent = 'Running combinatorial matrix across all unified sessions...';
    const payload = this._buildPayload(this.page);

    try {
      const res = await (window.ofbFetch || fetch)('/api/lab/matrix', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);

      this.matrixData = data;
      this.rows = data.rows || [];
      this.page = data.page || 0;

      this._populatePortStopTarget(data.stops, data.targets);

      const dl = this._el('labComboDatalist');
      if (dl && dl.options.length === 0 && Array.isArray(data.comboNames)) {
        dl.innerHTML = data.comboNames.map(n => `<option value="${this._esc(n)}"></option>`).join('');
      }

      const scope = payload.scope;
      if (stEl) {
        if (scope === 'portfolio' && data.portfolioDetail) {
          const pd = data.portfolioDetail;
          stEl.textContent =
            `${data.days?.length || 0} sessions · ${(data.totalBars || 0).toLocaleString()} bars · ` +
            `PF ≥ ${payload.minPf} · ${pd.qualifyingGroups} qualifying groups · ` +
            `${pd.eligibleSignals} signals → ${pd.trades} closed trades (${data.elapsedMs || 0}ms)`;
        } else {
          stEl.textContent =
            `${data.days?.length || 0} sessions · ${(data.totalBars || 0).toLocaleString()} bars · ` +
            `${(data.totalCombos || 0).toLocaleString()} combos × ${data.settingsPerCombo || 182} SL/TP = ` +
            `${(data.totalGridCount || 0).toLocaleString()} setups (${data.elapsedMs || 0}ms)`;
        }
      }

      const badge = this._el('labMatrixCountBadge');
      if (badge) {
        badge.textContent = `(${(data.filteredCount || 0).toLocaleString()} matching · Page ${this.page + 1}/${data.totalPages || 1})`;
      }
      if (this._el('labPageInfo')) {
        this._el('labPageInfo').textContent = `Page ${this.page + 1} / ${data.totalPages || 1} (${(data.filteredCount || 0).toLocaleString()} rows)`;
      }
      if (this._el('btnLabPagePrev')) this._el('btnLabPagePrev').disabled = this.page <= 0;
      if (this._el('btnLabPageNext')) this._el('btnLabPageNext').disabled = this.page + 1 >= (data.totalPages || 1);

      this.renderMatrixTable();
      this.renderPortfolioMembers(data.portfolioDetail);

      if (scope === 'portfolio' && data.portfolioDetail) {
        this.selected = this.rows[0] || null;
        this.detail = data.portfolioDetail;
        this._updateSelectedFavBtn();
        this.renderDetail();
      } else if (this.rows.length) {
        if (this.page === 0 || !this.selected) {
          const keep = this.selected && this.rows.find(r => this._favKey(r) === this._favKey(this.selected));
          await this.selectRow(keep || this.rows[0]);
        }
      } else {
        this._renderEmptyDetail();
      }
    } catch (err) {
      if (stEl) stEl.textContent = 'Lab error: ' + err.message;
    }
  }

  renderPortfolioMembers(pd) {
    const wrap = this._el('labPortfolioMembersWrap');
    const cnt = this._el('labPortMemberCount');
    if (!wrap || !cnt) return;
    if (!pd || !Array.isArray(pd.members)) {
      cnt.textContent = '0';
      wrap.innerHTML = '';
      return;
    }
    cnt.textContent = String(pd.members.length);
    wrap.innerHTML = pd.members.length ? `
      <table class="nt-table">
        <thead><tr><th>Combination</th><th>Period</th><th>SL / TP</th><th>Trades</th><th>WR%</th><th>PF</th><th>Net Pts</th><th>Aliases</th></tr></thead>
        <tbody>
          ${pd.members.slice(0, 120).map(m => `<tr>
            <td><b>${this._esc(m.name)}</b></td>
            <td class="muted">${this._esc(m.period)}</td>
            <td class="muted">${m.stop} / ${m.target}</td>
            <td>${m.trades}</td>
            <td>${m.wr}%</td>
            <td style="color:#26c6a0;font-weight:700">${m.pf >= 99 ? '∞' : m.pf.toFixed(2)}</td>
            <td style="color:${m.netPts >= 0 ? '#26c6a0' : '#ef5350'}">${m.netPts >= 0 ? '+' : ''}${m.netPts.toFixed(1)}</td>
            <td class="muted">${m.aliases || 0}</td>
          </tr>`).join('')}
        </tbody>
      </table>
    ` : '<div class="muted" style="padding:10px">No combinations met the Min PF and Min Trades criteria. Lower Min PF or Min Trades.</div>';
  }

  renderMatrixTable() {
    const wrap = this._el('labComboWrap');
    if (!wrap) return;
    if (!this.rows.length) {
      wrap.innerHTML = '<div class="muted" style="padding:12px">No combination setups matched the current filters.</div>';
      return;
    }
    const cols = [
      ['name', 'Combination / Rule'],
      ['stop', 'SL / TP'],
      ['trades', 'Trades'],
      ['perDay', 'Tr/Day'],
      ['wr', 'WR %'],
      ['pf', 'PF'],
      ['maxDd', 'Max DD'],
      ['avgTrade', 'Avg/Tr'],
      ['trainNet', 'Train Net'],
      ['valNet', 'Val Net'],
      ['netPts', 'Total Net']
    ];
    wrap.innerHTML = `
      <table class="nt-table">
        <thead><tr>
          <th>★</th>
          ${cols.map(([k, lbl]) => `<th class="lab-sort" data-sort="${k}">${lbl}${this.sortBy === k ? (this.sortDir === 'desc' ? ' ▼' : ' ▲') : ''}</th>`).join('')}
        </tr></thead>
        <tbody>
          ${this.rows.map((r, idx) => {
            const isSel = this.selected && this._favKey(this.selected) === this._favKey(r);
            const isFav = this.favorites.has(this._favKey(r));
            const netCol = r.netPts >= 0 ? '#26c6a0' : '#ef5350';
            const trCol = r.trainNet >= 0 ? '#26c6a0' : '#ef5350';
            const vaCol = r.valNet >= 0 ? '#26c6a0' : '#ef5350';
            return `<tr data-row-idx="${idx}" class="${isSel ? 'lab-row-sel' : ''}">
              <td><button type="button" class="lab-star-btn ${isFav ? 'on' : ''}" data-fav-idx="${idx}">${isFav ? '★' : '☆'}</button></td>
              <td><b>${this._esc(r.name)}</b></td>
              <td class="muted">${r.stop} / ${r.target}</td>
              <td>${r.trades}</td>
              <td class="muted">${r.perDay ?? '-'}</td>
              <td>${r.wr}%</td>
              <td>${r.pf >= 99 ? '∞' : r.pf.toFixed(2)}</td>
              <td style="color:#ff9d9a">-${Number(r.maxDd || 0).toFixed(1)}</td>
              <td style="color:${trCol}">${r.trainNet >= 0 ? '+' : ''}${r.trainNet.toFixed(1)}</td>
              <td style="color:${vaCol}">${r.valNet >= 0 ? '+' : ''}${r.valNet.toFixed(1)}</td>
              <td style="color:${netCol};font-weight:700">${r.netPts >= 0 ? '+' : ''}${r.netPts.toFixed(2)}</td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
    `;
    wrap.querySelectorAll('th[data-sort]').forEach(th => {
      th.addEventListener('click', () => {
        const k = th.dataset.sort;
        if (this.sortBy === k) this.sortDir = this.sortDir === 'desc' ? 'asc' : 'desc';
        else { this.sortBy = k; this.sortDir = k === 'name' ? 'asc' : 'desc'; }
        this.runMatrix(0);
      });
    });
    wrap.querySelectorAll('button[data-fav-idx]').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        const r = this.rows[Number(btn.dataset.favIdx)];
        if (!r) return;
        const k = this._favKey(r);
        if (this.favorites.has(k)) this.favorites.delete(k);
        else this.favorites.add(k);
        this._saveFavorites();
        this.renderMatrixTable();
        this._updateSelectedFavBtn();
      });
    });
    wrap.querySelectorAll('tr[data-row-idx]').forEach(tr => {
      tr.addEventListener('click', () => {
        const r = this.rows[Number(tr.dataset.rowIdx)];
        if (r) this.selectRow(r);
      });
    });
  }

  async selectRow(row) {
    this.selected = row;
    this._updateSelectedFavBtn();
    this._el('labComboWrap')?.querySelectorAll('tr[data-row-idx]').forEach((tr, idx) => {
      const r = this.rows[idx];
      tr.classList.toggle('lab-row-sel', r && this._favKey(r) === this._favKey(row));
    });

    try {
      const payload = {
        ...this._buildPayload(this.page),
        comboId: row.comboId,
        stop: row.stop,
        target: row.target
      };
      const res = await (window.ofbFetch || fetch)('/api/lab/detail', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const detail = await res.json();
      if (!res.ok) throw new Error(detail.error || `HTTP ${res.status}`);
      this.detail = detail;
      this.renderDetail();
    } catch (err) {
      console.error('[Lab Detail]', err);
    }
  }

  _renderEmptyDetail() {
    if (this._el('labSelectedTitle')) this._el('labSelectedTitle').textContent = 'No Strategy Selected';
    if (this._el('labKpiRow')) this._el('labKpiRow').innerHTML = '';
    if (this._el('labEquitySvg')) this._el('labEquitySvg').innerHTML = '';
    if (this._el('labDdSvg')) this._el('labDdSvg').innerHTML = '';
    if (this._el('labOutcomeRing')) this._el('labOutcomeRing').innerHTML = '';
    if (this._el('labTradesWrap')) this._el('labTradesWrap').innerHTML = '';
  }

  renderDetail() {
    const d = this.detail;
    if (!d) return;
    if (this._el('labSelectedTitle')) {
      this._el('labSelectedTitle').textContent = `${d.combo?.name || d.comboId} · SL ${d.stop} / TP ${d.target}`;
    }

    const wr = d.wr ?? d.winPct ?? 0;
    const maxDd = d.maxDd ?? d.maxDdPts ?? 0;
    const avg = d.avgTrade ?? d.meanPts ?? 0;
    const kpis = [
      ['Net Points', `${d.netPts >= 0 ? '+' : ''}${d.netPts.toFixed(2)} pts`, d.netPts >= 0 ? '#26c6a0' : '#ef5350'],
      ['Win Rate', `${wr}%`, '#e6edf5'],
      ['Trades', `${d.trades}`, '#e6edf5'],
      ['Profit Factor', `${d.pf >= 99 ? '∞' : d.pf.toFixed(2)}`, d.pf >= 1.2 ? '#26c6a0' : '#e6edf5'],
      ['Max Drawdown', `-${Number(maxDd).toFixed(2)} pts`, '#ff9d9a'],
      ['Mean / Trade', `${avg >= 0 ? '+' : ''}${Number(avg).toFixed(2)} pts`, avg >= 0 ? '#26c6a0' : '#ef5350']
    ];
    this._el('labKpiRow').innerHTML = kpis.map(([k, v, col]) =>
      `<div class="kpi-box"><div class="k">${k}</div><div class="v" style="color:${col}">${v}</div></div>`
    ).join('');

    this._renderLineSvg('labEquitySvg', d.equityCurve || [0], '#66e3c2', 'Equity (pts)');
    this._renderLineSvg('labDdSvg', d.drawdownCurve || [0], '#ff9d9a', 'Drawdown (pts)');

    const tot = Math.max(1, d.trades);
    const tpPct = (d.tp / tot) * 100;
    const slPct = tpPct + (d.sl / tot) * 100;
    this._el('labOutcomeRing').innerHTML = `
      <div class="lab-donut" style="--tp-end:${tpPct.toFixed(1)}%;--sl-end:${slPct.toFixed(1)}%"><b>${d.trades}</b></div>
      <div class="lab-donut-legend">
        <div><span class="dot bull"></span> Target: <b>${d.tp}</b> (${tpPct.toFixed(0)}%)</div>
        <div><span class="dot bear"></span> Stop: <b>${d.sl}</b> (${((d.sl / tot) * 100).toFixed(0)}%)</div>
        ${d.be > 0 ? `<div><span class="dot" style="background:#ffd166"></span> Breakeven: <b>${d.be}</b> (${((d.be / tot) * 100).toFixed(0)}%)</div>` : ''}
        <div><span class="dot info"></span> Timeout: <b>${d.timeout}</b> (${((d.timeout / tot) * 100).toFixed(0)}%)</div>
      </div>
    `;

    this._el('labRecipeBox').innerHTML = `
      <div class="lab-recipe-cols">
        <div>
          <div class="lab-subhdr">Entry Conditions</div>
          <ol>${(d.combo?.entryRules || []).map(x => {
            if (x && typeof x === 'object') {
              return `<li><b>${this._esc(x.title)}</b><div class="lab-rule-desc">${this._esc(x.desc)}</div></li>`;
            }
            return `<li>${this._esc(x)}</li>`;
          }).join('')}</ol>
        </div>
        <div>
          <div class="lab-subhdr">Exit Rules (First Hit)</div>
          <ol>${(d.exitRules || []).map(x => `<li>${this._esc(x)}</li>`).join('')}</ol>
        </div>
      </div>
    `;

    this._el('labDayBreakdownWrap').innerHTML = `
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

    const trades = d.tradesList || [];
    this._el('labTradeCount').textContent = String(trades.length);
    this.tradesPage = 0;
    this.renderTradesPage();
  }

  renderTradesPage() {
    const d = this.detail;
    const trades = d?.tradesList || [];
    const tWrap = this._el('labTradesWrap');
    if (!tWrap) return;

    const total = trades.length;
    const totalPages = Math.max(1, Math.ceil(total / this.tradesPageSize));
    this.tradesPage = Math.max(0, Math.min(totalPages - 1, this.tradesPage));
    const start = this.tradesPage * this.tradesPageSize;
    const end = Math.min(total, start + this.tradesPageSize);
    const revSlice = trades.slice().reverse().slice(start, end);

    if (this._el('labTradesPageInfo')) {
      this._el('labTradesPageInfo').textContent = total
        ? `Page ${this.tradesPage + 1} / ${totalPages} (${start + 1}–${end} of ${total})`
        : 'Page 1 / 1';
    }
    if (this._el('btnTradesFirst')) this._el('btnTradesFirst').disabled = this.tradesPage <= 0;
    if (this._el('btnTradesPrev')) this._el('btnTradesPrev').disabled = this.tradesPage <= 0;
    if (this._el('btnTradesNext')) this._el('btnTradesNext').disabled = this.tradesPage + 1 >= totalPages;
    if (this._el('btnTradesLast')) this._el('btnTradesLast').disabled = this.tradesPage + 1 >= totalPages;

    tWrap.innerHTML = revSlice.length ? `
      <table class="nt-table">
        <thead><tr><th>Date</th><th>Entry</th><th>Side</th><th>Entry → Exit</th><th>Outcome</th><th>Net</th><th>Rule</th></tr></thead>
        <tbody>
          ${revSlice.map((t, idx) => `
            <tr data-tidx="${total - 1 - (start + idx)}">
              <td>${this._esc(t.date)}</td>
              <td>${this._esc(t.entryTimeStr)}</td>
              <td><span class="pill ${t.side > 0 ? 'bull' : 'bear'}">${t.side > 0 ? 'LONG' : 'SHORT'}</span></td>
              <td>${t.entryPrice.toFixed(2)} → ${t.exitPrice.toFixed(2)}</td>
              <td><span class="pill ${t.outcome === 'Target' ? 'bull' : t.outcome === 'Stop' ? 'bear' : 'warn'}">${t.outcome}</span></td>
              <td style="color:${t.net >= 0 ? '#26c6a0' : '#ef5350'};font-weight:700">${t.net >= 0 ? '+' : ''}${t.net.toFixed(2)}</td>
              <td class="muted">${this._esc(t.rule)}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    ` : '<div class="muted" style="padding:12px">No trades simulated for this combination.</div>';

    tWrap.querySelectorAll('tr[data-tidx]').forEach(tr => {
      tr.addEventListener('click', () => {
        const tIdx = Number(tr.dataset.tidx);
        const t = trades[tIdx];
        if (t) {
          this.cb.onJumpToTrade?.(t, tIdx, trades, {
            comboId: d.comboId,
            name: d.combo?.name || d.comboId || 'Lab Combo',
            stop: d.stop,
            target: d.target
          });
        }
      });
    });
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

  copyTradingPlan() {
    const d = this.detail;
    if (!d) return;
    const wr = d.wr ?? d.winPct ?? 0;
    const maxDd = d.maxDd ?? d.maxDdPts ?? 0;
    const text = [
      `Trading Plan — ${d.combo?.name || d.comboId}`,
      `Bracket: SL ${d.stop} pts | TP ${d.target} pts`,
      `Performance: ${d.trades} trades | ${wr}% WR | PF ${d.pf} | Net ${d.netPts >= 0 ? '+' : ''}${d.netPts} pts | MaxDD -${maxDd} pts`,
      '',
      'Entry Conditions:',
      ...(d.combo?.entryRules || []).map((r, i) => `${i + 1}. ${typeof r === 'object' ? `${r.title} — ${r.desc}` : r}`),
      '',
      'Exit Rules:',
      ...(d.exitRules || []).map((r, i) => `${i + 1}. ${r}`)
    ].join('\n');
    navigator.clipboard?.writeText(text).catch(() => {});
    const st = this._el('labPlanStatus');
    if (st) { st.textContent = 'Copied Trading Plan!'; setTimeout(() => { st.textContent = ''; }, 2500); }
  }

  exportPortfolioJson() {
    const d = this.detail;
    if (!d) return;
    const blob = new Blob([JSON.stringify(d, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `pf-pool-report-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  runMonteCarlo() {
    const cands = (this.matrixData?.topMcCandidates?.length ? this.matrixData.topMcCandidates : this.rows).slice(0, 15);
    const outEl = this._el('labMcResults');
    if (!outEl) return;
    if (!cands.length) {
      outEl.innerHTML = '<div class="muted">Run the Combination Matrix first.</div>';
      return;
    }

    const goal = Math.max(100, Number(this._el('mcGoal')?.value || 3000));
    const maxDd = Math.max(100, Number(this._el('mcMaxDd')?.value || 2000));
    const dailyLim = Math.max(0, Number(this._el('mcDailyLoss')?.value || 0));
    const consistency = Math.max(0, Math.min(100, Number(this._el('mcConsistency')?.value || 55))) / 100;
    const minDays = Math.max(1, Number(this._el('mcMinDays')?.value || 2));
    const simDays = Math.max(minDays, Number(this._el('mcDays')?.value || 30));
    const ptVal = Number(this._el('mcContract')?.value || 20);
    const trials = Math.max(20, Math.min(2000, Number(this._el('mcTrials')?.value || 200)));

    const detailDayNets = this.detail?.dayBreakdown?.map(b => b.netPts) || [];

    const results = cands.map(row => {
      const useActualDays = this.detail && this.detail.comboId === row.comboId && detailDayNets.length >= 2;
      const wr = Math.max(0.05, Math.min(0.95, (Number(row.wr) || 50) / 100));
      const trPerDay = Math.max(1, Math.round(Number(row.perDay) || 5));
      const winPts = Number(row.target) > 0 ? Number(row.target) - 0.25 : Math.max(1, Number(row.avgTrade) || 10);
      const lossPts = Number(row.stop) > 0 ? Number(row.stop) + 0.25 : 15;

      let pass = 0, fail = 0, open = 0;
      const finals = [];

      for (let t = 0; t < trials; t++) {
        let eq = 0, peak = 0, bestDay = 0, daysTraded = 0, state = 'open';
        for (let d = 0; d < simDays; d++) {
          let dayPts = 0;
          if (useActualDays) {
            dayPts = detailDayNets[Math.floor(Math.random() * detailDayNets.length)];
          } else {
            for (let k = 0; k < trPerDay; k++) {
              dayPts += Math.random() < wr ? winPts : -lossPts;
            }
          }
          const dayUsd = dayPts * ptVal;
          if (dayUsd !== 0) daysTraded++;
          if (dailyLim > 0 && dayUsd <= -dailyLim) { state = 'fail'; break; }
          eq += dayUsd;
          if (eq > peak) peak = eq;
          if ((peak - eq) >= maxDd) { state = 'fail'; break; }
          if (dayUsd > bestDay) bestDay = dayUsd;
          const consOk = consistency <= 0 || eq <= 0 || (bestDay / eq) <= consistency;
          if (eq >= goal && daysTraded >= minDays && consOk) { state = 'pass'; break; }
        }
        finals.push(eq);
        if (state === 'pass') pass++;
        else if (state === 'fail') fail++;
        else open++;
      }
      finals.sort((a, b) => a - b);
      return {
        row,
        passPct: +((pass / trials) * 100).toFixed(1),
        failPct: +((fail / trials) * 100).toFixed(1),
        openPct: +((open / trials) * 100).toFixed(1),
        medianUsd: Math.round(finals[Math.floor(finals.length / 2)] || 0)
      };
    }).sort((a, b) => b.passPct - a.passPct || b.medianUsd - a.medianUsd);

    outEl.innerHTML = results.map(r => `
      <div class="mc-row">
        <div class="mc-lbl"><b>${this._esc(r.row.name)}</b> <span class="muted">(${r.row.stop}/${r.row.target} · Med $${r.medianUsd.toLocaleString()})</span></div>
        <div class="mc-bar">
          <div class="mc-seg pass" style="width:${r.passPct}%" title="Pass ${r.passPct}%">${r.passPct >= 10 ? r.passPct + '%' : ''}</div>
          <div class="mc-seg fail" style="width:${r.failPct}%" title="Fail ${r.failPct}%">${r.failPct >= 10 ? r.failPct + '%' : ''}</div>
          <div class="mc-seg open" style="width:${r.openPct}%" title="Open ${r.openPct}%">${r.openPct >= 10 ? r.openPct + '%' : ''}</div>
        </div>
      </div>
    `).join('');
  }
}

window.BrainComboLab = BrainComboLab;
