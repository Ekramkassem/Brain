'use strict';

(function () {
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

  const INDICATOR_CATALOG = [
    { id: 'brain', name: 'OrderFlowContextBrain', tag: 'Overlay', hasProps: true, layer: null },
    { id: 'cvd', name: 'CVDDivergencePro', tag: 'Sub-Panel', hasProps: true, layer: 'cvdPanel' },
    { id: 'strip', name: 'Brain Direction Strip', tag: '7-Row', hasProps: false, layer: 'strip' },
    { id: 'hvn', name: 'ATAS HVN Bands', tag: 'Overlay', hasProps: false, layer: 'hvn' },
    { id: 'profiles', name: 'Volume & Delta Profiles', tag: 'Overlay', hasProps: false, layer: 'profiles' },
    { id: 'dom', name: 'Live L2 DOM Ladder', tag: 'Right Rail', hasProps: false, layer: 'dom' }
  ];

  const loadConfiguredIndicators = () => {
    try {
      const saved = JSON.parse(localStorage.getItem('ofb_configuredIndicators') || 'null');
      if (Array.isArray(saved) && saved.length) return saved;
    } catch {}
    return INDICATOR_CATALOG.map(x => x.id);
  };

  const loadSavedWorkspace = () => {
    try {
      const v = JSON.parse(localStorage.getItem('ofb_savedWorkspace_v1') || 'null');
      return v && typeof v === 'object' ? v : null;
    } catch { return null; }
  };

  const loadChartSignals = () => {
    try {
      const v = JSON.parse(localStorage.getItem('ofb_chartSignals_v1') || '[]');
      return Array.isArray(v) ? v : [];
    } catch { return []; }
  };

  const state = {
    schema: null,
    sessions: [],
    currentDate: null,
    session: null,
    baseSettings: {},
    modifiedSettings: {},
    cvdModifiedSettings: {},
    activeIndicator: 'brain',
    configuredIndicators: loadConfiguredIndicators(),
    savedWorkspace: loadSavedWorkspace(),
    chartSignals: loadChartSignals(),
    chartSignalMatches: {},
    customFills: [],
    presets: [],
    signalLab: null,
    playTimer: null,
    autoApplyTimer: null,
    selectedBarIdx: 0,
    appMode: 'backtest',
    l2Enabled: true,
    activeLabNav: null
  };

  const chart = new window.BrainFootprintChart($('brainCanvas'), {
    onFrameChange: (idx, frame) => {
      state.selectedBarIdx = idx;
      updateScrubberUI(idx);
      updateHudAndOhlc(frame);
      updateBottomDock(frame);
    },
    onHoverBar: (idx, frame) => {
      updateHudAndOhlc(frame);
    },
    onBarClick: (idx, frame) => {
      state.selectedBarIdx = idx;
      updateBottomDock(frame);
    },
    onBarDoubleClick: async (idx, frame) => {
      if (!frame || !comboBuilder) return;
      state.selectedBarIdx = idx;
      updateHudAndOhlc(frame);
      updateBottomDock(frame);
      switchTab('combolab');
      await comboBuilder.init(state.sessions);
      await comboBuilder.inspectBar(state.currentDate, frame);
    },
    onOpenIndicatorSettings: indId => {
      $('propsDrawer').classList.remove('collapsed');
      if (!state.configuredIndicators.includes(indId)) state.configuredIndicators.push(indId);
      selectConfiguredIndicator(indId);
      setTimeout(() => chart.requestDraw(), 30);
    },
    onRemoveIndicator: layerName => {
      const item = INDICATOR_CATALOG.find(x => x.layer === layerName);
      if (item) removeConfiguredIndicator(item.id);
      else setLayerEnabled(layerName, false);
    }
  });
  window.brainChart = chart;

  function setStatus(text, kind = 'ok') {
    $('engineStatusText').textContent = text;
    const dot = $('engineStatus').querySelector('.dot');
    dot.className = 'dot ' + kind;
  }

  async function api(url, opts = {}) {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json' },
      ...opts
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  function saveWorkspaceDefault() {
    const payload = {
      chartStyle: chart.chartStyle || 'auto',
      layers: { ...chart.layers },
      configuredIndicators: [...state.configuredIndicators],
      l2Enabled: Boolean(state.l2Enabled),
      propsCollapsed: $('propsDrawer')?.classList.contains('collapsed') || false,
      dockCollapsed: $('bottomDock')?.classList.contains('collapsed') || false,
      cvdPanelHeight: chart.cvdPanelHeight,
      stripHeight: chart.stripHeight,
      modifiedSettings: { ...state.modifiedSettings },
      cvdModifiedSettings: { ...state.cvdModifiedSettings }
    };
    state.savedWorkspace = payload;
    try {
      localStorage.setItem('ofb_savedWorkspace_v1', JSON.stringify(payload));
      localStorage.setItem('ofb_configuredIndicators', JSON.stringify(payload.configuredIndicators));
    } catch {}
    const btn = $('btnSaveWorkspace');
    if (btn) {
      btn.textContent = 'Saved ✓';
      btn.classList.add('primary');
      setTimeout(() => {
        btn.textContent = '💾 Save Default';
        btn.classList.remove('primary');
      }, 1800);
    }
    setStatus('Saved workspace UI & indicator settings as default', 'ok');
  }

  function applySavedWorkspaceUI() {
    const sw = state.savedWorkspace;
    if (!sw) return;
    if (sw.chartStyle) {
      document.querySelectorAll('[data-style]').forEach(b => b.classList.toggle('active', b.dataset.style === sw.chartStyle));
      chart.setChartStyle(sw.chartStyle);
    }
    if (sw.layers && typeof sw.layers === 'object') {
      Object.entries(sw.layers).forEach(([k, v]) => {
        chart.setLayer(k, Boolean(v));
        const chk = $('layersMenu')?.querySelector(`input[data-layer="${k}"]`);
        if (chk) chk.checked = Boolean(v);
      });
      if (sw.layers.hud === false) $('brainHud')?.classList.add('hidden');
      else if (sw.layers.hud === true) $('brainHud')?.classList.remove('hidden');
    }
    if (typeof sw.propsCollapsed === 'boolean') {
      $('propsDrawer')?.classList.toggle('collapsed', sw.propsCollapsed);
    }
    if (typeof sw.dockCollapsed === 'boolean') {
      $('bottomDock')?.classList.toggle('collapsed', sw.dockCollapsed);
      if ($('btnToggleDock')) $('btnToggleDock').textContent = sw.dockCollapsed ? '▴' : '▾';
    }
    if (Number.isFinite(sw.cvdPanelHeight) && sw.cvdPanelHeight >= 60) chart.cvdPanelHeight = sw.cvdPanelHeight;
    if (Number.isFinite(sw.stripHeight) && sw.stripHeight >= 40) chart.stripHeight = sw.stripHeight;
    if (sw.cvdModifiedSettings && typeof sw.cvdModifiedSettings === 'object') {
      state.cvdModifiedSettings = { ...sw.cvdModifiedSettings };
      chart.syncCvdVisualOpts(state.cvdModifiedSettings);
    }
    if (typeof sw.l2Enabled === 'boolean') {
      state.l2Enabled = sw.l2Enabled;
      const l2Btn = $('btnToggleL2');
      if (l2Btn) {
        l2Btn.textContent = `L2 DOM: ${sw.l2Enabled ? 'ON' : 'OFF'}`;
        l2Btn.classList.toggle('primary', sw.l2Enabled);
      }
      if (!sw.l2Enabled) chart.setDom(null);
    }
    renderConfiguredIndicators();
  }

  // ==================== INITIALIZATION ====================
  async function init() {
    document.body.classList.add('mode-backtest');
    setStatus('Loading schema & sessions...', 'busy');
    bindGlobalEvents();
    makeHudDraggable();
    applySavedWorkspaceUI();

    try {
      const [schemaRes, sessRes, presetRes] = await Promise.all([
        api('/api/schema'),
        api('/api/sessions'),
        api('/api/presets')
      ]);
      state.schema = schemaRes;
      state.sessions = sessRes.sessions || [];
      state.presets = presetRes.presets || [];

      renderConfiguredIndicators();
      updatePropsHeader();
      populateSessionSelector();
      populatePresetsSelector();

      if (state.sessions.length) {
        // Prefer latest session with bars & cache
        const def = state.sessions[state.sessions.length - 1].date;
        $('selSession').value = def;
        await loadSession(def);
      } else {
        setStatus('No sessions found — import data', 'err');
      }
      initLiveStream();
      // Load Signal Lab lazily in background
      loadSignalLab().catch(() => {});
    } catch (err) {
      setStatus('Init error: ' + err.message, 'err');
      console.error(err);
    }
  }

  function populateSessionSelector() {
    const sel = $('selSession');
    sel.innerHTML = '';
    for (const s of state.sessions) {
      const opt = new Option(
        `${s.date} (${s.bars || '?'} bars · ${s.agreements || 0}★)`,
        s.date
      );
      sel.add(opt);
    }
    // Also populate Signal Lab day filter
    const labDay = $('labDayFilter');
    labDay.innerHTML = '<option value="ALL">All Sessions</option>';
    for (const s of state.sessions) {
      labDay.add(new Option(s.date, s.date));
    }
  }

  function populatePresetsSelector() {
    const sel = $('selPreset');
    sel.innerHTML = '<option value="">Load Preset (.csv)...</option>';
    for (const p of state.presets) {
      sel.add(new Option(p.name, p.name));
    }
  }

  async function loadSession(date, opts = {}) {
    stopReplay();
    setStatus(`Loading ${date}...`, 'busy');
    try {
      const session = await api(`/api/session/${encodeURIComponent(date)}`);
      state.currentDate = date;
      state.session = session;
      state.baseSettings = { ...(session.activeSettings || {}) };
      state.modifiedSettings = { ...(state.savedWorkspace?.modifiedSettings || {}) };
      state.cvdModifiedSettings = { ...(state.savedWorkspace?.cvdModifiedSettings || {}) };
      updateModBadge();
      if (!opts.fastSwitch) renderPropertiesDrawer();

      chart.syncVisualOptsFromSettings({ ...state.baseSettings, ...state.modifiedSettings });
      chart.syncCvdVisualOpts(state.cvdModifiedSettings);
      if (state.savedWorkspace?.layers) {
        Object.entries(state.savedWorkspace.layers).forEach(([k, v]) => {
          chart.setLayer(k, Boolean(v));
          const chk = $('layersMenu')?.querySelector(`input[data-layer="${k}"]`);
          if (chk) chk.checked = Boolean(v);
        });
      }
      chart.setSession(session, opts);
      const total = session.frames?.length || 0;
      $('barScrubber').max = Math.max(0, total - 1);
      const startIdx = Math.max(0, total - 1);
      $('barScrubber').value = startIdx;
      state.selectedBarIdx = startIdx;
      updateScrubberUI(startIdx);
      if (total) {
        updateHudAndOhlc(session.frames[startIdx]);
        updateBottomDock(session.frames[startIdx]);
      }
      updateSessionStatsUI(session);
      renderTradeLedger(session);
      syncCustomChartSignals(false);
      $('tbInstrument').textContent = `NQ · 40R Volumetric · ${session._source || session.coverage?.quoteSource || 'Cached'}`;
      setStatus(`Ready · ${date}`, 'ok');
    } catch (err) {
      setStatus('Error: ' + err.message, 'err');
    }
  }

  function updateSessionStatsUI(session) {
    if (!session) return;
    const fills = getActiveFills(session);
    const net = fills.reduce((a, f) => a + (Number(f.net) || 0), 0);
    const wins = fills.filter(f => (Number(f.net) || 0) > 0).length;
    const wr = fills.length ? ((wins / fills.length) * 100).toFixed(0) : '0';
    let stars = 0;
    for (const f of session.frames || []) if (f.agreement || f.proposed?.votes >= 5) stars++;
    $('tbStats').innerHTML = `
      <span>Bars <b>${(session.frames || []).length}</b></span>
      <span>★ <b>${stars}</b></span>
      <span>Trades <b>${fills.length}</b> (${wr}% WR)</span>
      <span>Net <b class="${net >= 0 ? 'pos' : 'neg'}">${net >= 0 ? '+' : ''}${net.toFixed(2)} pts</b></span>
    `;
    $('quickTradeCount').textContent = String(fills.length);
  }

  function updateScrubberUI(idx) {
    const frames = state.session?.frames || [];
    $('barScrubber').value = idx;
    $('scrubPos').textContent = `${idx + 1} / ${frames.length}`;
    if (frames[idx]) {
      $('scrubCurrentTime').textContent = chart.fmtTime(frames[idx].bar[0]) + ' Cairo';
    }
  }

  let lastHudKey = '';

  function ensureHudDom() {
    const body = $('hudBody');
    if (body.dataset.hudInit === '1') return;
    body.dataset.hudInit = '1';
    body.innerHTML = `
      <div class="hud-pbar-row">
        <span id="hudBullPct" style="color:#26c6a0">50%</span>
        <div class="hud-pbar"><div id="hudPbarFill" class="hud-pbar-bull" style="width:50%"></div></div>
        <span id="hudBearPct" style="color:#ef5350">50%</span>
      </div>
      <div class="hud-row"><span id="hudPhase" class="hud-k">Session</span><span id="hudAlgo" class="hud-v">ALGOS: NEUTRAL</span></div>
      <div class="hud-action-line"><span id="hudDirPill" class="pill warn">WAIT</span><span id="hudActionLine" class="muted" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap"></span></div>
      <div class="hud-3col">
        <div><div class="hud-col-k">Structure</div><div id="hudStruct" class="hud-col-v">—</div></div>
        <div><div class="hud-col-k">Profile</div><div id="hudProfile" class="hud-col-v">—</div></div>
        <div><div class="hud-col-k">Near DOM</div><div id="hudNearDom" class="hud-col-v">0B / 0A</div></div>
      </div>
      <div id="hudBanner" class="hud-banner hidden"></div>
      <div id="hudTargetsWrap" class="hud-targets hidden">
        <div class="hud-tbox up"><span id="hudUpPx">▲ OPEN SKY</span><small id="hudUpSub">NO WALL IN 45pt</small></div>
        <div class="hud-tbox dn"><span id="hudDnPx">▼ OPEN DROP</span><small id="hudDnSub">NO WALL IN 45pt</small></div>
      </div>
      <div id="hudLevelsWrap" class="hud-row hidden"><span class="hud-k">POC / VWAP</span><span id="hudLevelsVal" class="hud-v">— / —</span></div>
      <div id="hudAdv" class="hud-adv hidden"></div>
    `;
  }

  function updateHudAndOhlc(frame) {
    if (!frame) return;
    const hinfo = frame.hud || {};
    const lastPx = Number(frame.bar[4]) || 0;
    const hudKey = [
      frame.barIndex,
      lastPx.toFixed(2),
      frame.bar[5],
      frame.bar[6],
      frame.cumulativeDelta ?? 0,
      state.appMode,
      state.l2Enabled,
      Math.round(hinfo.bullProb ?? -1),
      hinfo.algoText || '',
      hinfo.upTarget || 0,
      hinfo.upLabel || '',
      hinfo.downTarget || 0,
      hinfo.downLabel || '',
      hinfo.bidLvls || 0,
      hinfo.askLvls || 0,
      hinfo.nearBid || 0,
      hinfo.nearAsk || 0,
      hinfo.l2Event || '',
      hinfo.setupBanner || '',
      hinfo.actionBadge || '',
      frame.allowedDir ?? 0,
      frame.regimeLabel || ''
    ].join(':');
    if (hudKey === lastHudKey) return;
    lastHudKey = hudKey;

    const [t, o, h, l, c, vol, delta] = frame.bar;
    const dc = delta >= 0 ? '#26c6a0' : '#ef5350';
    $('chartOhlc').innerHTML =
      `<b>${chart.fmtTime(t)}</b> · Bar #${frame.barIndex} · ` +
      `O <b>${o.toFixed(2)}</b> H <b>${h.toFixed(2)}</b> L <b>${l.toFixed(2)}</b> C <b>${c.toFixed(2)}</b> · ` +
      `Vol <b>${vol}</b> · Δ <b style="color:${dc}">${delta >= 0 ? '+' : ''}${delta}</b> · ` +
      `CVD <b>${frame.cumulativeDelta ?? 0}</b>` +
      (frame.tapeFast ? ` · <span style="color:#f5b942">FAST TAPE ${frame.tapeRatio?.toFixed(1) || ''}x</span>` : '');

    // Update Floating NinjaTrader 8 Brain HUD smoothly in-place (preserves CSS bar transition)
    const hud = $('brainHud');
    hud.classList.toggle('hidden', !chart.layers.hud);
    const regimeText = frame.regimeLabel || frame.regime || '—';

    const hdr = $('hudDragHandle');
    let badgesEl = hdr.querySelector('.hud-badges');
    if (!badgesEl) {
      badgesEl = document.createElement('div');
      badgesEl.className = 'hud-badges';
      hdr.appendChild(badgesEl);
      badgesEl.appendChild($('hudRegime'));
    }
    let gexBadge = badgesEl.querySelector('[data-badge="gex"]');
    let l2Badge = badgesEl.querySelector('[data-badge="l2"]');
    if (!gexBadge || !l2Badge) {
      badgesEl.innerHTML = `<span class="hud-regime" id="hudRegime"></span><span class="hud-mini-badge gex hidden" data-badge="gex">+GEX</span><span class="hud-mini-badge" data-badge="l2"></span>`;
      gexBadge = badgesEl.querySelector('[data-badge="gex"]');
      l2Badge = badgesEl.querySelector('[data-badge="l2"]');
    }
    $('hudRegime').textContent = regimeText;
    gexBadge.classList.toggle('hidden', !hinfo.isPosGex);
    const l2Active = state.appMode === 'live' && state.l2Enabled && hinfo.hasL2;
    l2Badge.className = l2Active ? 'hud-mini-badge l2on' : 'hud-mini-badge';
    l2Badge.textContent = l2Active
      ? `L2 ${hinfo.bidLvls || 0}/${hinfo.askLvls || 0}`
      : `L2 ${state.l2Enabled && state.appMode === 'live' ? 'WAIT' : 'OFF'}`;

    ensureHudDom();
    const bullPct = Math.max(0, Math.min(100, Math.round(hinfo.bullProb ?? (frame.allowedDir === 1 ? 64 : frame.allowedDir === -1 ? 36 : 50))));
    const bearPct = 100 - bullPct;
    $('hudBullPct').textContent = `${bullPct}%`;
    $('hudBearPct').textContent = `${bearPct}%`;
    $('hudPbarFill').style.width = `${bullPct}%`;

    const algoTxt = hinfo.algoText || (frame.tapeResponse ? `Tape ${frame.tapeResponse}` : 'ALGOS: NEUTRAL');
    $('hudPhase').textContent = frame.sessionPhase || 'Session';
    const algoEl = $('hudAlgo');
    algoEl.textContent = algoTxt;
    algoEl.style.color = algoTxt.includes('BUYING') ? '#26c6a0' : algoTxt.includes('SELLING') ? '#ef5350' : '';

    const dirTxt = hinfo.actionBadge || (frame.allowedDir === 2 ? 'BOTH SIDES' : frame.allowedDir === 1 ? 'LONG ONLY' : frame.allowedDir === -1 ? 'SHORT ONLY' : 'WAIT');
    const dirPillCls = frame.allowedDir === 2 ? 'info' : frame.allowedDir === 1 ? 'bull' : frame.allowedDir === -1 ? 'bear' : 'warn';
    const recTxt = hinfo.recProfile === 1 ? 'SniperStrict' : hinfo.recProfile === 2 ? 'Balanced' : '';
    const rawDetail = hinfo.actionDetail || hinfo.actionBadge || '';
    const detailClean = (recTxt && !rawDetail.toLowerCase().includes(recTxt.toLowerCase()))
      ? `${recTxt} · ${rawDetail}`
      : rawDetail;
    const actionLine = detailClean || (frame.effortLabel || 'Monitoring order flow');
    const dirEl = $('hudDirPill');
    dirEl.className = `pill ${dirPillCls}`;
    dirEl.textContent = dirTxt;
    $('hudActionLine').textContent = actionLine;

    const nearDomTxt = (state.appMode === 'live' && state.l2Enabled && (hinfo.nearBid || hinfo.nearAsk))
      ? `${hinfo.nearBid || 0}B / ${hinfo.nearAsk || 0}A`
      : `${frame.heavy?.bid || 0}B / ${frame.heavy?.ask || 0}A`;
    $('hudStruct').textContent = frame.structure || '—';
    $('hudProfile').textContent = frame.profileShape || '—';
    $('hudNearDom').textContent = nearDomTxt;

    const bannerTxt = hinfo.l2Event || hinfo.setupBanner || (frame.stopRunSignal ? `STOP RUN ${frame.stopRunSignal > 0 ? '▲' : '▼'}` : '');
    const bannerEl = $('hudBanner');
    bannerEl.classList.toggle('hidden', !bannerTxt);
    if (bannerTxt) bannerEl.textContent = bannerTxt;

    const showTargets = hinfo.upTarget > 0 || hinfo.downTarget > 0 || (state.appMode === 'live' && hinfo.hasL2);
    $('hudTargetsWrap').classList.toggle('hidden', !showTargets);
    $('hudLevelsWrap').classList.toggle('hidden', showTargets);
    if (showTargets) {
      if (hinfo.upTarget > 0) {
        const upPx = Number(hinfo.upTarget);
        $('hudUpPx').textContent = `▲ ${upPx.toFixed(2)}`;
        $('hudUpSub').textContent = `+${Math.max(0, upPx - lastPx).toFixed(1)}pt · ${hinfo.upLabel || 'Up Target'}`;
      } else {
        $('hudUpPx').textContent = '▲ OPEN SKY';
        $('hudUpSub').textContent = 'NO WALL IN 45pt';
      }
      if (hinfo.downTarget > 0) {
        const dnPx = Number(hinfo.downTarget);
        $('hudDnPx').textContent = `▼ ${dnPx.toFixed(2)}`;
        $('hudDnSub').textContent = `-${Math.max(0, lastPx - dnPx).toFixed(1)}pt · ${hinfo.downLabel || 'Down Target'}`;
      } else {
        $('hudDnPx').textContent = '▼ OPEN DROP';
        $('hudDnSub').textContent = 'NO WALL IN 45pt';
      }
    } else {
      $('hudLevelsVal').textContent = `${frame.levels?.[0]?.toFixed(2) || '—'} / ${frame.levels?.[3]?.toFixed(2) || '—'}`;
    }

    const advEl = $('hudAdv');
    const agr = frame.agreement || (frame.proposed?.votes >= 5 ? frame.proposed : null);
    if (agr) {
      advEl.classList.remove('hidden');
      advEl.style.color = '#ffdc4b';
      advEl.textContent = `★ ${agr.votes} ${(agr.side ?? 1) > 0 ? 'LONG' : 'SHORT'} · ${agr.name}`;
    } else if (frame.deferred) {
      advEl.classList.remove('hidden');
      advEl.style.color = '#ffe082';
      advEl.textContent = `↳ Deferred · ${frame.deferred.name}`;
    } else if (frame.zoneRead || frame.eventsText) {
      advEl.classList.remove('hidden');
      advEl.style.color = '#9dd4ff';
      advEl.textContent = frame.zoneRead || frame.eventsText;
    } else {
      advEl.classList.add('hidden');
    }
  }

  function getActiveZonesForFrame(frame) {
    if (Array.isArray(frame?.bands) && frame.bands.length) {
      return frame.bands.map(b => `${b[0]} (${b[1] > 0 ? 'Bull' : 'Bear'} ${b[3].toFixed(2)}–${b[4].toFixed(2)})`);
    }
    const zones = state.session?.zones;
    if (!zones || !frame) return [];
    const barG = frame.barIndex ?? 0;
    const lo = frame.bar?.[3] ?? 0, hi = frame.bar?.[2] ?? 0;
    const active = [];
    const collect = (arr, name, isClosedFn) => {
      if (!Array.isArray(arr)) return;
      for (const z of arr) {
        if ((z.startBar ?? -1) > barG) continue;
        if (isClosedFn(z) && (z.endBar ?? -1) < barG) continue;
        const touching = hi > 0 && lo > 0 && z.top >= lo && z.bottom <= hi;
        active.push({
          touching,
          text: `${name} (${z.isBull ? 'Bull' : 'Bear'} ${Number(z.bottom).toFixed(2)}–${Number(z.top).toFixed(2)}${touching ? ' ★' : ''})`
        });
      }
    };
    collect(zones.absorption, 'Abs', z => Boolean(z.isFilled) || z.active === false);
    collect(zones.effort, 'Effort', z => (z.endBar ?? -1) >= 0);
    collect(zones.stack, 'Stack', z => (z.endBar ?? -1) >= 0);
    collect(zones.retest50, 'Retest50', z => Boolean(z.isFrozen || z.isTapped || z.isInvalidated) && (z.endBar ?? -1) >= 0);
    active.sort((a, b) => Number(b.touching) - Number(a.touching));
    return active.map(x => x.text);
  }

  function updateBottomDock(frame) {
    if (!frame) return;
    // 1. Trace pane
    const tr = frame.tickRange || [0, 0, 0];
    const allActiveZones = getActiveZonesForFrame(frame);
    const activeZones = allActiveZones.slice(0, 6);
    const markers = (frame.markers || []).map(m => `${m[0]} ${m[1] > 0 ? '▲' : '▼'} @ ${Number(m[2]).toFixed(2)}`).join(', ') || 'None';
    const tickLine = (tr[0] === 0 && tr[1] === 0)
      ? `Vol ${frame.bar?.[5] ?? 0} cts · ${(frame.footprint || []).length} price levels`
      : `Tick Seq: ${tr[0]} → ${tr[1]} (${tr[2]} ticks)`;
    $('dock-trace').innerHTML = `
      <div class="trace-grid">
        <div class="trace-box">
          <h4>1. Tick & Bar Trace</h4>
          <div class="trace-line">Trace ID: <b>${esc(frame.traceId)}</b></div>
          <div class="trace-line">Global Bar: #${frame.barIndex} · Local: #${frame.localIndex}</div>
          <div class="trace-line">${tickLine}</div>
        </div>
        <div class="trace-box">
          <h4>2. Active Engine Zones (${allActiveZones.length})</h4>
          <div class="trace-line">${activeZones.length ? activeZones.map(esc).join('<br>') : 'No active overlapping zones'}</div>
        </div>
        <div class="trace-box">
          <h4>3. OrderFlow & C# Signals</h4>
          <div class="trace-line">Markers: ${esc(markers)}</div>
          <div class="trace-line">Bull Context: ${esc((frame.context?.bull || []).join(', ') || 'None')}</div>
          <div class="trace-line">Bear Context: ${esc((frame.context?.bear || []).join(', ') || 'None')}</div>
        </div>
      </div>
    `;

    // 2. Bar Footprint Table
    const baseLow = frame.bar[3];
    const tickToPx = t => t < 2000 ? baseLow + t * 0.25 : t * 0.25;
    const fp = [...(frame.footprint || [])].sort((a, b) => b[0] - a[0]);
    $('dock-footprint').innerHTML = `
      <table class="nt-table">
        <thead><tr><th>Price</th><th>Bid</th><th>Ask</th><th>Delta</th><th>Total</th><th>Unclass</th></tr></thead>
        <tbody>
          ${fp.map(([tick, bid, un, ask]) => {
            const d = ask - bid;
            const tot = bid + un + ask;
            return `<tr>
              <td>${tickToPx(tick).toFixed(2)}</td>
              <td style="color:#ef9a9a">${bid}</td>
              <td style="color:#80cbc4">${ask}</td>
              <td style="color:${d >= 0 ? '#26c6a0' : '#ef5350'}">${d >= 0 ? '+' : ''}${d}</td>
              <td>${tot}</td>
              <td class="muted">${un}</td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
    `;

    // 3. Quick Trades List
    const fills = state.session?.fills || [];
    $('dock-quicktrades').innerHTML = fills.length ? `
      <table class="nt-table">
        <thead><tr><th>Time</th><th>Side</th><th>Signal</th><th>Entry</th><th>Exit</th><th>Outcome</th><th>Net Pts</th></tr></thead>
        <tbody>
          ${fills.map((fl, idx) => {
            const side = fl.side ?? fl.direction ?? 0;
            const entry = fl.entryPrice ?? fl.entry ?? 0;
            const exit = fl.exitPrice ?? fl.exit ?? 0;
            return `
            <tr data-fill-idx="${idx}">
              <td>${chart.fmtTime(fl.signalTime)}</td>
              <td><span class="pill ${side > 0 ? 'bull' : 'bear'}">${side > 0 ? 'LONG' : 'SHORT'}</span></td>
              <td>${esc(fl.name || fl.rule || fl.type || 'Agreement')}</td>
              <td>${Number(entry).toFixed(2)}</td>
              <td>${Number(exit).toFixed(2)}</td>
              <td>${esc(fl.outcome)}</td>
              <td style="color:${fl.net >= 0 ? '#26c6a0' : '#ef5350'};font-weight:600">${fl.net >= 0 ? '+' : ''}${Number(fl.net).toFixed(2)}</td>
            </tr>
          `; }).join('')}
        </tbody>
      </table>
    ` : '<div class="muted">No simulated bracket trades in this session.</div>';

    $('dock-quicktrades').querySelectorAll('tr[data-fill-idx]').forEach(trEl => {
      trEl.addEventListener('click', () => {
        const fl = fills[Number(trEl.dataset.fillIdx)];
        focusFillOnChart(fl);
      });
    });
  }

  function focusFillOnChart(fill) {
    if (!fill) return;
    switchTab('chart');
    chart.selectedFill = fill;
    const frames = state.session?.frames || [];
    const idx = fill.localIndex != null ? fill.localIndex : chart._findBarAtTime(fill.signalTime);
    if (idx >= 0 && frames[idx]) {
      if (state.appMode === 'live') {
        chart.replayIndex = frames.length - 1;
        chart.rightEdgeIndex = Math.min(frames.length - 1, idx + 18);
        chart.autoY = true;
        chart.requestDraw();
        updateHudAndOhlc(frames[idx]);
        updateBottomDock(frames[idx]);
      } else {
        chart.jumpToIndex(idx, true);
      }
    }
  }

  // ==================== CONFIGURED INDICATORS & PROPERTIES DRAWER (LIVE C#) ====================
  function saveConfiguredIndicators() {
    try { localStorage.setItem('ofb_configuredIndicators', JSON.stringify(state.configuredIndicators)); } catch {}
  }

  function setLayerEnabled(layerName, enabled) {
    if (!layerName) return;
    chart.setLayer(layerName, enabled);
    const chk = $('layersMenu')?.querySelector(`input[data-layer="${layerName}"]`);
    if (chk) chk.checked = enabled;
    if (layerName === 'hud') $('brainHud').classList.toggle('hidden', !enabled);
  }

  function selectConfiguredIndicator(indId) {
    const item = INDICATOR_CATALOG.find(x => x.id === indId);
    if (!item) return;
    if (item.hasProps) state.activeIndicator = indId;
    renderConfiguredIndicators();
    updatePropsHeader();
    renderPropertiesDrawer();
  }

  function removeConfiguredIndicator(indId) {
    if (indId === 'brain') return; // Keep primary OrderFlowContextBrain
    const item = INDICATOR_CATALOG.find(x => x.id === indId);
    state.configuredIndicators = state.configuredIndicators.filter(id => id !== indId);
    saveConfiguredIndicators();
    if (item?.layer) setLayerEnabled(item.layer, false);
    if (state.activeIndicator === indId) state.activeIndicator = 'brain';
    renderConfiguredIndicators();
    updatePropsHeader();
    renderPropertiesDrawer();
  }

  function addConfiguredIndicator(indId) {
    if (String(indId).startsWith('saved:')) {
      const idx = Number(String(indId).slice(6));
      const it = comboBuilder?.saved?.[idx];
      if (it) createAndPlotChartSignal(it);
      return;
    }
    const item = INDICATOR_CATALOG.find(x => x.id === indId);
    if (!item) return;
    if (!state.configuredIndicators.includes(indId)) {
      state.configuredIndicators.push(indId);
      saveConfiguredIndicators();
    }
    if (item.layer) setLayerEnabled(item.layer, true);
    if (item.hasProps) state.activeIndicator = indId;
    renderConfiguredIndicators();
    updatePropsHeader();
    renderPropertiesDrawer();
  }

  function renderConfiguredIndicators() {
    const listEl = $('configuredIndicatorsList');
    const addSel = $('selAddIndicator');
    if (!listEl || !addSel) return;

    listEl.innerHTML = '';
    for (const id of state.configuredIndicators) {
      const item = INDICATOR_CATALOG.find(x => x.id === id);
      if (!item) continue;
      const isVis = item.layer ? Boolean(chart.layers[item.layer]) : true;
      const el = document.createElement('div');
      el.className = 'ind-item' + (state.activeIndicator === id ? ' active' : '') + (!isVis ? ' hidden-layer' : '');
      el.innerHTML = `
        <span class="ind-item-name">${esc(item.name)}<span class="ind-item-tag">${esc(item.tag)}</span></span>
        <span class="ind-item-btns">
          ${item.layer ? `<button class="ind-mini-btn btn-eye" title="Show/Hide">${isVis ? '👁' : '🚫'}</button>` : ''}
          ${id !== 'brain' ? `<button class="ind-mini-btn btn-rm" title="Remove from chart">✕</button>` : ''}
        </span>
      `;
      el.addEventListener('click', e => {
        if (e.target.closest('.btn-eye')) {
          setLayerEnabled(item.layer, !chart.layers[item.layer]);
          renderConfiguredIndicators();
          return;
        }
        if (e.target.closest('.btn-rm')) {
          removeConfiguredIndicator(id);
          return;
        }
        selectConfiguredIndicator(id);
      });
      listEl.appendChild(el);
    }

    // Render each Custom Chart Signal individually right inside Configured Indicators
    for (const sig of state.chartSignals) {
      const csKey = 'cs:' + sig.id;
      const isVis = sig.enabled !== false;
      const hits = (state.chartSignalMatches[sig.id] || []).length;
      const el = document.createElement('div');
      el.className = 'ind-item' + (state.activeIndicator === csKey ? ' active' : '') + (!isVis ? ' hidden-layer' : '');
      el.innerHTML = `
        <span class="ind-item-name" style="display:flex;align-items:center;gap:5px">
          <span class="cs-swatch" style="background:${esc(sig.bullColor || '#00f5d4')}"></span>
          ✨ ${esc(sig.label || sig.name)}<span class="ind-item-tag">${hits} hits</span>
        </span>
        <span class="ind-item-btns">
          <button class="ind-mini-btn btn-eye" title="Show/Hide">${isVis ? '👁' : '🚫'}</button>
          <button class="ind-mini-btn btn-rm" title="Delete custom signal">✕</button>
        </span>
      `;
      el.addEventListener('click', e => {
        if (e.target.closest('.btn-eye')) {
          sig.enabled = !isVis;
          syncCustomChartSignals(false);
          renderConfiguredIndicators();
          return;
        }
        if (e.target.closest('.btn-rm')) {
          state.chartSignals = state.chartSignals.filter(x => x.id !== sig.id);
          if (state.activeIndicator === csKey) state.activeIndicator = 'brain';
          syncCustomChartSignals(false);
          renderConfiguredIndicators();
          updatePropsHeader();
          renderPropertiesDrawer();
          return;
        }
        state.activeIndicator = csKey;
        renderConfiguredIndicators();
        updatePropsHeader();
        renderPropertiesDrawer();
      });
      listEl.appendChild(el);
    }

    addSel.innerHTML = '<option value="">+ Add Indicator / Signal...</option>';
    const missing = INDICATOR_CATALOG.filter(x => !state.configuredIndicators.includes(x.id));
    for (const m of missing) addSel.add(new Option(m.name, m.id));
    const savedCombos = comboBuilder?.saved || [];
    savedCombos.forEach((sc, idx) => {
      addSel.add(new Option(`✨ Signal: ${sc.name}`, `saved:${idx}`));
    });
    addSel.disabled = missing.length === 0 && savedCombos.length === 0;
  }

  function updatePropsHeader() {
    const titleEl = $('propsTitle');
    const subEl = $('propsSub');
    if (String(state.activeIndicator).startsWith('cs:')) {
      const sig = state.chartSignals.find(x => x.id === state.activeIndicator.slice(3));
      if (titleEl) titleEl.textContent = `Custom Signal — ${sig?.label || 'Signal'}`;
      if (subEl) {
        const hits = sig ? (state.chartSignalMatches[sig.id] || []).length : 0;
        subEl.textContent = `${hits} hits on chart · Individual Visual Settings (0ms)`;
      }
      return;
    }
    const isCvd = state.activeIndicator === 'cvd';
    if (titleEl) titleEl.textContent = isCvd ? 'Indicators — CVDDivergencePro' : 'Indicators — OrderFlowContextBrain';
    if (subEl) {
      const cnt = isCvd ? (state.schema?.cvdCount || state.schema?.cvdProperties?.length || 25) : (state.schema?.count || 147);
      subEl.textContent = `${cnt} NT8 Properties · Live C# Sync`;
    }
  }

  function currentPropValue(prop) {
    if (state.activeIndicator === 'cvd') {
      if (prop.name in state.cvdModifiedSettings) return state.cvdModifiedSettings[prop.name];
      return prop.value;
    }
    if (prop.name in state.modifiedSettings) return state.modifiedSettings[prop.name];
    if (prop.name in state.baseSettings) return state.baseSettings[prop.name];
    return prop.value;
  }

  function updateModBadge() {
    const count = Object.keys(state.modifiedSettings).length + Object.keys(state.cvdModifiedSettings).length;
    const badge = $('modCountBadge');
    badge.textContent = String(count);
    badge.classList.toggle('hidden', count === 0);
  }

  function renderCustomSignalProperties(sig) {
    const container = $('propsBody');
    container.innerHTML = '';
    if (!sig) return;

    const updateSig = (key, val, needsEval = false) => {
      sig[key] = val;
      saveChartSignalsToStorage();
      if (needsEval) {
        syncCustomChartSignals(false);
      } else {
        chart.setCustomSignals(state.chartSignals, state.chartSignalMatches);
        renderConfiguredIndicators();
        updatePropsHeader();
      }
      const banner = $('propsDiffBanner');
      if (banner) {
        banner.classList.remove('hidden');
        banner.textContent = `Updated "${sig.label || 'Signal'}" (${key}) instantly (0ms)`;
      }
    };

    const groups = [
      {
        title: '1. Signal Identity & Rule',
        fields: [
          { key: 'label', label: 'Chart Text Label', type: 'text', placeholder: 'e.g. SNIPER CVD' },
          { key: 'enabled', label: 'Enabled on Chart', type: 'bool', evalOnChange: true },
          { key: '_rule', label: 'Active Rule', type: 'readonly', value: formatRuleSummary(sig) }
        ]
      },
      {
        title: '2. Symbol, Shape & Position',
        fields: [
          { key: 'shape', label: 'Marker Shape', type: 'select', options: [
            ['star', 'Star ★'], ['arrow', 'Arrow ▲/▼'], ['diamond', 'Diamond ◆'],
            ['circle', 'Circle ●'], ['triangle', 'Hollow Triangle △/▽'],
            ['square', 'Square ■'], ['cross', 'Cross ✚'], ['badge', 'Pill Badge']
          ]},
          { key: 'customSymbol', label: 'Custom Emoji / Symbol', type: 'text', placeholder: 'Optional: 🎯 ⚡ 🔥 💎' },
          { key: 'sizePx', label: 'Marker Size (px)', type: 'number', min: 5, max: 28, step: 1 },
          { key: 'fontSize', label: 'Label Font Size (px)', type: 'number', min: 8, max: 18, step: 1 },
          { key: 'yOffset', label: 'Vertical Offset (px)', type: 'number', min: 4, max: 100, step: 2 }
        ]
      },
      {
        title: '3. Colors & Visual Glow',
        fields: [
          { key: 'bullColor', label: 'Bull Signal Color', type: 'color' },
          { key: 'bearColor', label: 'Bear Signal Color', type: 'color' },
          { key: 'textColor', label: 'Label Text Color', type: 'color' },
          { key: 'showLabel', label: 'Show Text Label', type: 'bool' },
          { key: 'glowBeam', label: 'Vertical Glow Beam', type: 'bool' },
          { key: 'beamOpacity', label: 'Beam Opacity (%)', type: 'number', min: 4, max: 40, step: 2 },
          { key: 'candleGlow', label: 'Candle Outline Glow', type: 'bool' }
        ]
      },
      {
        title: '4. Auto SL/TP Bracket & Alerts',
        fields: [
          { key: 'showBracket', label: 'Draw Auto SL/TP Bracket', type: 'bool' },
          { key: 'stop', label: 'Bracket Stop (pts)', type: 'number', min: 1, max: 200, step: 1 },
          { key: 'target', label: 'Bracket Target (pts)', type: 'number', min: 1, max: 300, step: 1 },
          { key: 'bracketBars', label: 'Bracket Width (Bars)', type: 'number', min: 2, max: 40, step: 1 },
          { key: 'sound', label: 'Live Audio Alert Chime', type: 'bool' }
        ]
      }
    ];

    for (const grp of groups) {
      const grpEl = document.createElement('div');
      grpEl.className = 'prop-group';
      const hdr = document.createElement('div');
      hdr.className = 'prop-group-hdr';
      hdr.innerHTML = `<span>${esc(grp.title)}</span><span class="muted">${grp.fields.length}</span>`;
      hdr.addEventListener('click', () => grpEl.classList.toggle('closed'));
      grpEl.appendChild(hdr);

      const body = document.createElement('div');
      body.className = 'prop-group-body';

      for (const f of grp.fields) {
        const row = document.createElement('div');
        row.className = 'prop-row';
        const nameEl = document.createElement('div');
        nameEl.className = 'prop-name';
        nameEl.textContent = f.label;
        const wrap = document.createElement('div');
        wrap.className = 'prop-input-wrap';

        if (f.type === 'readonly') {
          const span = document.createElement('div');
          span.style.cssText = 'font-size:10.5px;color:#7ef2d4;word-break:break-word';
          span.textContent = f.value;
          wrap.appendChild(span);
        } else if (f.type === 'bool') {
          const inp = document.createElement('input');
          inp.type = 'checkbox';
          inp.checked = sig[f.key] !== undefined ? Boolean(sig[f.key]) : false;
          inp.addEventListener('change', () => updateSig(f.key, inp.checked, Boolean(f.evalOnChange)));
          wrap.appendChild(inp);
        } else if (f.type === 'select') {
          const sel = document.createElement('select');
          for (const [v, lbl] of f.options) sel.add(new Option(lbl, v));
          sel.value = sig[f.key] || f.options[0][0];
          sel.addEventListener('change', () => updateSig(f.key, sel.value));
          wrap.appendChild(sel);
        } else if (f.type === 'color') {
          const inp = document.createElement('input');
          inp.type = 'color';
          inp.value = sig[f.key] || '#00f5d4';
          inp.addEventListener('input', () => updateSig(f.key, inp.value));
          inp.addEventListener('change', () => updateSig(f.key, inp.value));
          wrap.appendChild(inp);
        } else if (f.type === 'number') {
          const inp = document.createElement('input');
          inp.type = 'number';
          inp.min = f.min; inp.max = f.max; inp.step = f.step || 1;
          inp.value = sig[f.key] ?? f.min;
          inp.addEventListener('input', () => updateSig(f.key, Number(inp.value)));
          wrap.appendChild(inp);
        } else {
          const inp = document.createElement('input');
          inp.type = 'text';
          inp.placeholder = f.placeholder || '';
          inp.value = sig[f.key] ?? '';
          inp.addEventListener('input', () => updateSig(f.key, inp.value));
          wrap.appendChild(inp);
        }
        row.appendChild(nameEl);
        row.appendChild(wrap);
        body.appendChild(row);
      }
      grpEl.appendChild(body);
      container.appendChild(grpEl);
    }

    const actions = document.createElement('div');
    actions.style.cssText = 'padding:10px;display:flex;gap:8px;justify-content:space-between';
    actions.innerHTML = `
      <button class="nt-btn compact" id="btnTestSigChime">🔊 Test Chime</button>
      <button class="nt-btn compact" id="btnDelSigFromProps" style="color:#ff9d9a">Delete Signal</button>
    `;
    container.appendChild(actions);
    actions.querySelector('#btnTestSigChime')?.addEventListener('click', () => playSignalChime(1));
    actions.querySelector('#btnDelSigFromProps')?.addEventListener('click', () => {
      state.chartSignals = state.chartSignals.filter(x => x.id !== sig.id);
      state.activeIndicator = 'brain';
      syncCustomChartSignals(false);
      renderConfiguredIndicators();
      updatePropsHeader();
      renderPropertiesDrawer();
    });
  }

  function renderPropertiesDrawer() {
    if (String(state.activeIndicator).startsWith('cs:')) {
      const sig = state.chartSignals.find(x => x.id === state.activeIndicator.slice(3));
      if (sig) { renderCustomSignalProperties(sig); return; }
      state.activeIndicator = 'brain';
    }
    const isCvd = state.activeIndicator === 'cvd';
    const sourceProps = isCvd ? state.schema?.cvdProperties : state.schema?.properties;
    if (!sourceProps) return;
    const q = $('propsSearch').value.trim().toLowerCase();
    const groups = new Map();
    for (const p of sourceProps) {
      if (q) {
        const hay = `${p.name} ${p.displayName} ${p.groupName} ${p.description}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }
      if (!groups.has(p.groupName)) groups.set(p.groupName, []);
      groups.get(p.groupName).push(p);
    }

    const container = $('propsBody');
    container.innerHTML = '';

    for (const [groupName, props] of groups.entries()) {
      const grpEl = document.createElement('div');
      // Collapse less-frequently used groups by default unless searching
      const defaultOpen = isCvd || q || /Agreement|Stacked|Speed of Tape|Deep Efforts$|Regime|Chart Display/i.test(groupName);
      grpEl.className = 'prop-group' + (defaultOpen ? '' : ' closed');

      const hdr = document.createElement('div');
      hdr.className = 'prop-group-hdr';
      hdr.innerHTML = `<span>${esc(groupName)}</span><span class="muted">${props.length}</span>`;
      hdr.addEventListener('click', () => grpEl.classList.toggle('closed'));
      grpEl.appendChild(hdr);

      const body = document.createElement('div');
      body.className = 'prop-group-body';

      for (const prop of props) {
        const val = currentPropValue(prop);
        const modMap = state.activeIndicator === 'cvd' ? state.cvdModifiedSettings : state.modifiedSettings;
        const isMod = prop.name in modMap;
        const row = document.createElement('div');
        row.className = 'prop-row' + (isMod ? ' modified' : '');
        row.title = `${prop.name}\n${prop.description || ''}`;

        const nameEl = document.createElement('div');
        nameEl.className = 'prop-name';
        nameEl.textContent = prop.displayName || prop.name;

        const wrap = document.createElement('div');
        wrap.className = 'prop-input-wrap';

        let input;
        if (prop.type === 'bool') {
          input = document.createElement('input');
          input.type = 'checkbox';
          input.checked = String(val).toLowerCase() === 'true';
          input.addEventListener('change', () => onPropertyChanged(prop.name, input.checked ? 'True' : 'False', row));
        } else if (prop.type === 'enum') {
          input = document.createElement('select');
          for (const optVal of prop.enumValues || []) {
            input.add(new Option(optVal, optVal));
          }
          input.value = String(val);
          input.addEventListener('change', () => onPropertyChanged(prop.name, input.value, row));
        } else if (prop.type === 'brush') {
          input = document.createElement('input');
          input.type = 'color';
          const hex = /^#[0-9a-fA-F]{6}$/.test(String(val)) ? String(val) : '#2ea0ff';
          input.value = hex;
          input.addEventListener('input', () => onPropertyChanged(prop.name, input.value, row));
          input.addEventListener('change', () => onPropertyChanged(prop.name, input.value, row));
        } else if (prop.type === 'int' || prop.type === 'double') {
          input = document.createElement('input');
          input.type = 'number';
          input.step = prop.type === 'int' ? '1' : '0.1';
          if (prop.min != null) input.min = prop.min;
          if (prop.max != null) input.max = prop.max;
          input.value = val ?? 0;
          input.addEventListener('change', () => onPropertyChanged(prop.name, input.value, row));
        } else {
          input = document.createElement('input');
          input.type = 'text';
          input.value = val ?? '';
          input.addEventListener('change', () => onPropertyChanged(prop.name, input.value, row));
        }

        wrap.appendChild(input);
        row.appendChild(nameEl);
        row.appendChild(wrap);
        body.appendChild(row);
      }

      grpEl.appendChild(body);
      container.appendChild(grpEl);
    }
  }

  const VISUAL_PROP_MAP = {
    DisplayMode: { kind: 'optStr', key: 'displayMode' },
    ShowHud: { kind: 'layer', key: 'hud' },
    ShowBrainDirectionStrip: { kind: 'layer', key: 'strip' },
    ShowAtasFullDom: { kind: 'layer', key: 'dom' },
    ShowSessionVolumeProfiles: { kind: 'layer', key: 'profiles' },
    ShowSessionDeltaProfile: { kind: 'optBool', key: 'showDeltaProfile' },
    ShowDevelopingPoc: { kind: 'optBool', key: 'showDevelopingPoc' },
    ShowHistoricalLevels: { kind: 'layer', key: 'pocs' },
    ShowStopProfile: { kind: 'layer', key: 'stopProfile' },
    ShowAtasHvnBands: { kind: 'optBool', key: 'showHvnBands' },
    ShowAtasHvnHistograms: { kind: 'optBool', key: 'showHvnHistograms' },
    ShowAtasAbsorptionBubbles: { kind: 'optBool', key: 'showAbsorptionBubbles' },
    ShowPersistentZones: { kind: 'optBool', key: 'showPersistentZones' },
    ShowDeepEffortZones: { kind: 'optBool', key: 'showEffortZones' },
    ShowDeepEffortZoneBorders: { kind: 'optBool', key: 'showEffortZoneBorders' },
    ShowDeepEffortSignals: { kind: 'optBool', key: 'showEffortSignals' },
    ShowStackedImbalance: { kind: 'optBool', key: 'showStackedImbalance' },
    ShowStackedImbalanceMilestones: { kind: 'optBool', key: 'showStackedMilestones' },
    ShowAgreementSignal: { kind: 'layer', key: 'agreements' },
    ShowAgreementBracket: { kind: 'optBool', key: 'showAgreementBracket' },
    ShowSweepIcons: { kind: 'optBool', key: 'showSweepIcons' },
    ShowAggSweepChevrons: { kind: 'optBool', key: 'showAggSweepChevrons' },
    ShowChochBosPills: { kind: 'optBool', key: 'showChochBosPills' },
    ShowStopRuns: { kind: 'optBool', key: 'showStopRuns' },
    ShowIcebergs: { kind: 'optBool', key: 'showIcebergs' },
    ShowHeatmapEvents: { kind: 'optBool', key: 'showHeatmapEvents' },
    ShowSessionPhaseMarkers: { kind: 'optBool', key: 'showPhaseMarkers' },
    ShowTapeSpeedMarkers: { kind: 'optBool', key: 'showTapeGlow' },
    ShowLiveDepthShading: { kind: 'optBool', key: 'showLiveDepthShading' },
    ShowDomChanges: { kind: 'optBool', key: 'showDomChanges' },
    DeepEffortShowEma20: { kind: 'layer', key: 'ema' },
    RenderBehindCandles: { kind: 'optBool', key: 'renderBehindCandles' },
    HeatmapRangeTicks: { kind: 'optNum', key: 'heatmapRangeTicks' },
    AtasDomMaxWidthPx: { kind: 'optNum', key: 'domMaxWidthPx' },
    HudCorner: { kind: 'hudCorner' },
    PerformanceMode: { kind: 'optBool', key: 'performanceMode' },
    HideGraphicsDuringPlayback: { kind: 'optBool', key: 'hideGraphicsDuringPlayback' },
    ShowSessionContext: { kind: 'hudSession', key: 'showSessionContext' },
    DeepEffortZoneLimit: { kind: 'optNum', key: 'deepEffortZoneLimit' },
    DeepEffortAskColor: { kind: 'optColor', key: 'deepEffortAskColor' },
    DeepEffortBidColor: { kind: 'optColor', key: 'deepEffortBidColor' },
    DeepEffortAskBorderColor: { kind: 'optColor', key: 'deepEffortAskBorderColor' },
    DeepEffortBidBorderColor: { kind: 'optColor', key: 'deepEffortBidBorderColor' },
    DeepEffortZoneOpacity: { kind: 'optNum', key: 'deepEffortZoneOpacity' },
    DeepEffortZoneLineWidth: { kind: 'optNum', key: 'deepEffortZoneLineWidth' },
    DeepEffortShowScoreLabel: { kind: 'optBool', key: 'deepEffortShowScoreLabel' },
    DeepEffortShowCvdDots: { kind: 'optBool', key: 'deepEffortShowCvdDots' },
    StackedImbalanceStyle: { kind: 'optStr', key: 'stackedImbalanceStyle' },
    StackedImbalanceActiveLimit: { kind: 'optNum', key: 'stackedImbalanceActiveLimit' },
    StackedImbalanceCompletedLimit: { kind: 'optNum', key: 'stackedImbalanceCompletedLimit' },
    StackedImbalanceLookbackBars: { kind: 'optNum', key: 'stackedImbalanceLookbackBars' },
    StackedImbalanceOpacity: { kind: 'optNum', key: 'stackedImbalanceOpacity' },
    AgreementBracketBars: { kind: 'optNum', key: 'agreementBracketBars' },
    EnableZoneReactions: { kind: 'optBool', key: 'enableZoneReactions', hybrid: true },
    EnableAuto50Retest: { kind: 'optBool', key: 'enableAuto50Retest', hybrid: true },
    UseAtasHvn: { kind: 'optBool', key: 'useAtasHvn', hybrid: true },
    UseAtasHeavyAbsorption: { kind: 'optBool', key: 'useAtasHeavyAbsorption', hybrid: true },
    UseDeepEfforts: { kind: 'optBool', key: 'useDeepEfforts', hybrid: true },
    EnableTapeSpeed: { kind: 'optBool', key: 'enableTapeSpeed', hybrid: true }
  };

  function applyHudCorner(corner) {
    const hud = $('brainHud');
    if (!hud) return;
    hud.style.left = 'auto';
    hud.style.right = 'auto';
    hud.style.top = 'auto';
    hud.style.bottom = 'auto';
    hud.style.transform = '';
    const c = String(corner || 'TopLeft');
    if (c === 'TopRight') { hud.style.top = '42px'; hud.style.right = '96px'; }
    else if (c === 'BottomLeft') { hud.style.bottom = '18px'; hud.style.left = '14px'; }
    else if (c === 'BottomRight') { hud.style.bottom = '18px'; hud.style.right = '96px'; }
    else { hud.style.top = '42px'; hud.style.left = '14px'; }
  }

  const CVD_VISUAL_PROP_MAP = {
    ShowZeroLine: { key: 'showZeroLine', type: 'bool' },
    ShowPriceDots: { key: 'showPriceDots', type: 'bool' },
    ShowLabels: { key: 'showLabels', type: 'bool' },
    BullCandleBrush: { key: 'bullColor', type: 'str' },
    BearCandleBrush: { key: 'bearColor', type: 'str' },
    WickBrush: { key: 'wickColor', type: 'str' },
    ShowAutoPatterns: { key: 'showAutoPatterns', type: 'bool' },
    PatternWickRatio: { key: 'patternWickRatio', type: 'num' },
    PatternMinDelta: { key: 'patternMinDelta', type: 'num' }
  };

  function onPropertyChanged(propName, newVal, rowEl) {
    if (state.activeIndicator === 'cvd') {
      state.cvdModifiedSettings[propName] = newVal;
      rowEl.classList.add('modified');
      updateModBadge();
      if (propName in CVD_VISUAL_PROP_MAP) {
        const spec = CVD_VISUAL_PROP_MAP[propName];
        const parsed = spec.type === 'bool'
          ? String(newVal).toLowerCase() === 'true'
          : spec.type === 'num'
            ? Number(newVal)
            : String(newVal);
        chart.setCvdVisualOpt(spec.key, parsed);
        const hasCvdEngineChanges = Object.keys(state.cvdModifiedSettings).some(k => !(k in CVD_VISUAL_PROP_MAP));
        if (!hasCvdEngineChanges) {
          const banner = $('propsDiffBanner');
          banner.classList.remove('hidden');
          banner.textContent = `Updated CVDDivergencePro (${propName}) instantly (0ms)`;
          return;
        }
      }
      if ($('chkAutoApply').checked) {
        clearTimeout(state.autoApplyTimer);
        state.autoApplyTimer = setTimeout(() => applySettingsLive(), 350);
      }
      return;
    }

    state.modifiedSettings[propName] = newVal;
    rowEl.classList.add('modified');
    updateModBadge();

    // Instant 0ms chart update for pure visual display properties
    if (propName in VISUAL_PROP_MAP) {
      const spec = VISUAL_PROP_MAP[propName];
      if (spec.kind === 'layer') {
        const enabled = String(newVal).toLowerCase() === 'true';
        chart.setLayer(spec.key, enabled);
        const chk = $('layersMenu')?.querySelector(`input[data-layer="${spec.key}"]`);
        if (chk) chk.checked = enabled;
        if (spec.key === 'hud') $('brainHud').classList.toggle('hidden', !enabled);
        renderConfiguredIndicators();
      } else if (spec.kind === 'optBool') {
        chart.setVisualOpt(spec.key, String(newVal).toLowerCase() === 'true');
      } else if (spec.kind === 'optNum') {
        chart.setVisualOpt(spec.key, Number(newVal));
      } else if (spec.kind === 'hudCorner') {
        applyHudCorner(newVal);
      } else if (spec.kind === 'hudSession') {
        const show = String(newVal).toLowerCase() === 'true';
        chart.setVisualOpt(spec.key, show);
        const ph = $('hudPhase');
        if (ph) ph.style.display = show ? '' : 'none';
      } else {
        chart.setVisualOpt(spec.key, String(newVal));
      }
      const isPureVisual = k => (k in VISUAL_PROP_MAP) && !VISUAL_PROP_MAP[k].hybrid;
      const hasEngineChanges = Object.keys(state.modifiedSettings).some(k => !isPureVisual(k)) || Object.keys(state.cvdModifiedSettings).length > 0;
      if (!hasEngineChanges && !spec.hybrid) {
        const banner = $('propsDiffBanner');
        banner.classList.remove('hidden');
        banner.textContent = `Updated visual option (${propName}) instantly (0ms)`;
        return;
      }
    }

    if ($('chkAutoApply').checked) {
      clearTimeout(state.autoApplyTimer);
      state.autoApplyTimer = setTimeout(() => applySettingsLive(), 350);
    }
  }

  let recalcController = null;
  let recalcSeq = 0;

  async function applySettingsLive() {
    const isLive = state.appMode === 'live';
    const targetDate = isLive ? 'LIVE' : state.currentDate;
    if (!targetDate) return;

    const prevFills = state.session?.fills || [];
    const prevNet = prevFills.reduce((a, f) => a + (Number(f.net) || 0), 0);
    let prevStars = 0;
    for (const f of state.session?.frames || []) if (f.agreement || f.proposed?.votes >= 5) prevStars++;

    if (recalcController) {
      try { recalcController.abort(); } catch {}
    }
    recalcController = new AbortController();
    const mySeq = ++recalcSeq;

    $('recalcOverlay').classList.remove('hidden');
    $('recalcMessage').textContent = isLive
      ? `Recalculating LIVE session in C# OrderFlowContextBrain...`
      : `Recalculating ${targetDate} in C# OrderFlowContextBrain...`;
    setStatus('Recalculating C# engine...', 'busy');

    try {
      const merged = { ...state.baseSettings, ...state.modifiedSettings };
      const res = await fetch('/api/recalculate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: recalcController.signal,
        body: JSON.stringify({
          date: targetDate,
          mode: state.appMode,
          settings: merged,
          cvdSettings: state.cvdModifiedSettings
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      if (mySeq !== recalcSeq) return;

      lastHudKey = '';
      if (isLive) liveSeedSession = data.session;
      state.session = data.session;
      chart.syncVisualOptsFromSettings(merged);
      chart.syncCvdVisualOpts(state.cvdModifiedSettings);
      chart.setSession(data.session, { preservePosition: true });
      updateSessionStatsUI(data.session);
      renderTradeLedger(data.session);
      const targetBar = isLive ? data.session.frames.length - 1 : Math.min(state.selectedBarIdx, data.session.frames.length - 1);
      if (data.session.frames?.[targetBar]) {
        updateHudAndOhlc(data.session.frames[targetBar]);
        updateBottomDock(data.session.frames[targetBar]);
      }

      const nextFills = data.session.fills || [];
      const nextNet = nextFills.reduce((a, f) => a + (Number(f.net) || 0), 0);
      let nextStars = 0;
      for (const f of data.session.frames || []) if (f.agreement || f.proposed?.votes >= 5) nextStars++;

      const banner = $('propsDiffBanner');
      banner.classList.remove('hidden');
      banner.textContent =
        `Live C# updated in ${(data.elapsedMs / 1000).toFixed(2)}s · ` +
        `★ ${prevStars}→${nextStars} · Trades ${prevFills.length}→${nextFills.length} · ` +
        `Net ${prevNet >= 0 ? '+' : ''}${prevNet.toFixed(1)}→${nextNet >= 0 ? '+' : ''}${nextNet.toFixed(1)} pts`;
      setStatus(`Live C# updated (${(data.elapsedMs / 1000).toFixed(2)}s)`, 'ok');
    } catch (err) {
      if (err.name === 'AbortError') return;
      setStatus('Recalc failed: ' + err.message, 'err');
      alert('Recalculation error:\n' + err.message);
    } finally {
      if (mySeq === recalcSeq) $('recalcOverlay').classList.add('hidden');
    }
  }

  function getActiveFills(session) {
    const hasActiveCustom = state.chartSignals.some(x => x.enabled !== false);
    return hasActiveCustom ? (state.customFills || []) : (session?.fills || []);
  }

  // ==================== TRADE LEDGER ====================
  function renderTradeLedger(session) {
    const fills = getActiveFills(session);
    const wins = fills.filter(f => f.net > 0);
    const losses = fills.filter(f => f.net <= 0);
    const grossWin = wins.reduce((a, f) => a + f.net, 0);
    const grossLoss = Math.abs(losses.reduce((a, f) => a + f.net, 0));
    const net = grossWin - grossLoss;
    const pf = grossLoss > 0 ? (grossWin / grossLoss).toFixed(2) : (grossWin > 0 ? '∞' : '0.00');
    const wr = fills.length ? ((wins.length / fills.length) * 100).toFixed(1) : '0.0';

    $('tradeKpis').innerHTML = `
      <div class="kpi-box"><div class="k">Trades</div><div class="v">${fills.length}</div></div>
      <div class="kpi-box"><div class="k">Win Rate</div><div class="v">${wr}%</div></div>
      <div class="kpi-box"><div class="k">Profit Factor</div><div class="v">${pf}</div></div>
      <div class="kpi-box"><div class="k">Net Points</div><div class="v" style="color:${net >= 0 ? '#26c6a0' : '#ef5350'}">${net >= 0 ? '+' : ''}${net.toFixed(2)}</div></div>
    `;

    $('tradeLedgerWrap').innerHTML = fills.length ? `
      <table class="nt-table">
        <thead>
          <tr><th>#</th><th>Time</th><th>Side</th><th>Signal Rule</th><th>Entry</th><th>SL</th><th>TP</th><th>Exit</th><th>Outcome</th><th>MFE</th><th>MAE</th><th>Net Pts</th><th>Trace ID</th></tr>
        </thead>
        <tbody>
          ${fills.map((fl, i) => {
            const side = fl.side ?? fl.direction ?? 0;
            const entry = fl.entryPrice ?? fl.entry ?? 0;
            const stop = fl.stopPrice ?? fl.stop ?? 0;
            const target = fl.targetPrice ?? fl.target ?? 0;
            const exit = fl.exitPrice ?? fl.exit ?? 0;
            const outUp = String(fl.outcome || '').toUpperCase();
            return `
            <tr data-ledger-idx="${i}">
              <td>${i + 1}</td>
              <td>${chart.fmtTime(fl.signalTime)}</td>
              <td><span class="pill ${side > 0 ? 'bull' : 'bear'}">${side > 0 ? 'LONG' : 'SHORT'}</span></td>
              <td>${esc(fl.name || fl.rule || fl.type || 'Agreement')}</td>
              <td>${Number(entry).toFixed(2)}</td>
              <td>${Number(stop).toFixed(2)}</td>
              <td>${Number(target).toFixed(2)}</td>
              <td>${Number(exit).toFixed(2)}</td>
              <td><span class="pill ${outUp.includes('TARGET') || outUp === 'TP' ? 'bull' : outUp.includes('STOP') || outUp === 'SL' ? 'bear' : 'warn'}">${esc(fl.outcome)}</span></td>
              <td>+${Number(fl.mfe || 0).toFixed(2)}</td>
              <td>-${Number(fl.mae || 0).toFixed(2)}</td>
              <td style="color:${fl.net >= 0 ? '#26c6a0' : '#ef5350'};font-weight:700">${fl.net >= 0 ? '+' : ''}${Number(fl.net).toFixed(2)}</td>
              <td class="muted">${esc(fl.traceId || '')}</td>
            </tr>
          `; }).join('')}
        </tbody>
      </table>
    ` : '<div class="muted" style="padding:14px">No trades in this session.</div>';

    $('tradeLedgerWrap').querySelectorAll('tr[data-ledger-idx]').forEach(tr => {
      tr.addEventListener('click', () => focusFillOnChart(fills[Number(tr.dataset.ledgerIdx)]));
    });
  }

  // ==================== SIGNAL LAB ====================
  function updateLabJumpOption() {
    const nav = state.activeLabNav;
    const sel = $('selJumpType');
    if (!sel || !nav?.trades?.length) return;
    let opt = sel.querySelector('option[value="labCombo"]');
    if (!opt) {
      opt = document.createElement('option');
      opt.value = 'labCombo';
      sel.insertBefore(opt, sel.firstChild);
    }
    const rawName = nav.name || 'Lab Combo';
    const shortName = rawName.length > 22 ? rawName.slice(0, 21) + '…' : rawName;
    opt.textContent = `🧪 ${shortName} (${nav.index + 1}/${nav.trades.length})`;
    sel.title = `${rawName} · SL ${nav.stop ?? '-'} / TP ${nav.target ?? '-'} · Trade ${nav.index + 1} of ${nav.trades.length}`;
    sel.value = 'labCombo';
  }

  let labJumpSeq = 0;

  async function focusLabTradeAt(tradeIdx, opts = {}) {
    const nav = state.activeLabNav;
    if (!nav?.trades?.length) return;
    if (tradeIdx < 0 || tradeIdx >= nav.trades.length) return;
    const mySeq = ++labJumpSeq;
    nav.index = tradeIdx;
    const trade = nav.trades[tradeIdx];
    updateLabJumpOption();
    switchTab('chart');

    const findTradeIdx = () => {
      const frames = state.session?.frames || [];
      let i = trade.localIndex != null && frames[trade.localIndex]?.bar?.[0] === trade.signalTime
        ? trade.localIndex
        : frames.findIndex(f => f.barIndex === trade.barIndex);
      if (i < 0 && trade.signalTime) i = chart._findBarAtTime(trade.signalTime);
      return i;
    };

    let needLoad = trade.date && (trade.date !== state.currentDate || !state.session?.frames?.length);
    if (!needLoad && findTradeIdx() < 0 && trade.date) needLoad = true;

    if (trade.date) $('selSession').value = trade.date;
    if (state.appMode !== 'backtest') {
      state.currentDate = trade.date || state.currentDate;
      setAppMode('backtest', { skipLoad: true });
    }
    if (needLoad) {
      $('selSession').value = trade.date;
      await loadSession(trade.date, { fastSwitch: true });
      if (mySeq !== labJumpSeq) return;
    }
    chart.selectedFill = trade;
    const idx = findTradeIdx();
    if (idx >= 0) chart.jumpToIndex(idx, Boolean(opts.zoom));
    else chart.requestDraw();
    const sideStr = trade.side > 0 ? 'LONG' : 'SHORT';
    const netStr = `${trade.net >= 0 ? '+' : ''}${Number(trade.net || 0).toFixed(2)} pts`;
    setStatus(`Lab ${nav.index + 1}/${nav.trades.length} · ${trade.date || ''} ${trade.entryTimeStr || ''} · ${sideStr} · ${trade.outcome || ''} (${netStr})`, 'ok');
  }

  const handleLabJumpToTrade = async (trade, tradeIdx, tradesList, meta) => {
    if (!trade) return;
    state.activeLabNav = {
      comboId: meta?.comboId,
      name: meta?.name || trade.rule || 'Lab Combo',
      stop: meta?.stop,
      target: meta?.target,
      trades: Array.isArray(tradesList) && tradesList.length ? tradesList : [trade],
      index: Number.isInteger(tradeIdx) && tradeIdx >= 0 ? tradeIdx : 0
    };
    await focusLabTradeAt(state.activeLabNav.index);
  };

  const comboLab = window.BrainComboLab ? new window.BrainComboLab({
    onJumpToTrade: handleLabJumpToTrade
  }) : null;

  const CS_PALETTE = [
    ['#00f5d4', '#ff4d6d'],
    ['#ffd166', '#fb7185'],
    ['#a78bfa', '#f97316'],
    ['#38bdf8', '#f43f5e'],
    ['#4ade80', '#e879f9']
  ];

  async function createAndPlotChartSignal(spec) {
    if (!spec) return;
    const [bullDef, bearDef] = CS_PALETTE[state.chartSignals.length % CS_PALETTE.length];
    const cleanLabel = String(spec.name || 'CUSTOM').replace(/\s+/g, ' ').trim().slice(0, 16);
    const newDef = {
      id: `cs_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      enabled: true,
      name: formatRuleSummary(spec),
      label: cleanLabel,
      shape: ['star', 'diamond', 'arrow', 'circle', 'badge'][state.chartSignals.length % 5],
      customSymbol: '',
      sizePx: 10,
      fontSize: 10,
      yOffset: 22,
      bullColor: bullDef,
      bearColor: bearDef,
      textColor: '#08121b',
      showLabel: true,
      glowBeam: true,
      beamOpacity: 12,
      candleGlow: true,
      sound: true,
      showBracket: false,
      stop: Number(spec.stop) || 16,
      target: Number(spec.target) || 22,
      bracketBars: 6,
      triggerMode: spec.triggerMode || 'any',
      triggerLogic: spec.triggerLogic || 'any',
      triggers: [...(spec.triggers || [])],
      include: [...(spec.include || [])],
      exclude: [...(spec.exclude || [])],
      sideFilter: Number(spec.sideFilter || 0),
      period: spec.period != null ? Number(spec.period) : -1
    };
    state.chartSignals.unshift(newDef);
    state.activeIndicator = 'cs:' + newDef.id;
    switchTab('chart');
    $('propsDrawer')?.classList.remove('collapsed');
    await syncCustomChartSignals(false);
    renderConfiguredIndicators();
    updatePropsHeader();
    renderPropertiesDrawer();
    const hits = (state.chartSignalMatches[newDef.id] || []).length;
    setStatus(`Plotted "${newDef.label}" (${hits} hits) — customize in Indicators panel`, 'ok');
    setTimeout(() => chart.requestDraw(), 30);
  }

  const comboBuilder = window.BrainCombinationLab ? new window.BrainCombinationLab({
    onJumpToTrade: handleLabJumpToTrade,
    onPlotOnChart: spec => createAndPlotChartSignal(spec)
  }) : null;

  // ==================== CHART SIGNAL CREATOR ====================
  let csEditingId = null;
  let csDraftRule = null;
  let csLastAlertKey = new Set();

  function saveChartSignalsToStorage() {
    try { localStorage.setItem('ofb_chartSignals_v1', JSON.stringify(state.chartSignals)); } catch {}
    const activeCnt = state.chartSignals.filter(x => x.enabled !== false).length;
    const badge = $('chartSigBadge');
    if (badge) {
      badge.classList.toggle('hidden', activeCnt === 0);
      badge.textContent = String(activeCnt);
    }
  }

  function playSignalChime(side) {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(side > 0 ? 740 : 480, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(side > 0 ? 1040 : 340, ctx.currentTime + 0.14);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.23);
    } catch {}
  }

  async function syncCustomChartSignals(isLiveUpdate = false) {
    saveChartSignalsToStorage();
    const activeDefs = state.chartSignals.filter(x => x.enabled !== false);
    if (!activeDefs.length) {
      state.chartSignalMatches = {};
      state.customFills = [];
      chart.setCustomSignals([], {});
      updateSessionStatsUI(state.session);
      renderTradeLedger(state.session);
      return;
    }
    try {
      const res = await api('/api/chart/signals', {
        method: 'POST',
        body: JSON.stringify({
          date: state.appMode === 'live' ? 'LIVE' : state.currentDate,
          mode: state.appMode,
          defs: activeDefs
        })
      });
      const matches = res.matches || {};
      state.chartSignalMatches = matches;
      state.customFills = res.customFills || [];
      chart.setCustomSignals(state.chartSignals, matches);
      updateSessionStatsUI(state.session);
      renderTradeLedger(state.session);

      if (isLiveUpdate) {
        for (const def of activeDefs) {
          if (!def.sound) continue;
          const list = matches[def.id] || [];
          const last = list[list.length - 1];
          if (!last) continue;
          const k = `${def.id}:${last.barIndex}:${last.side}`;
          if (!csLastAlertKey.has(k)) {
            csLastAlertKey.add(k);
            playSignalChime(last.side);
          }
        }
      }
      if (!$('chartSignalsModal')?.classList.contains('hidden')) renderChartSignalsList();
      renderConfiguredIndicators();
      if (String(state.activeIndicator).startsWith('cs:')) updatePropsHeader();
    } catch {}
  }

  function formatRuleSummary(spec) {
    if (!spec) return 'No rule selected — load a saved combo or click "Plot on Chart" in Combination Lab.';
    const parts = [];
    if (spec.triggerMode === 'selected' && spec.triggers?.length) {
      parts.push(spec.triggers.join(spec.triggerLogic === 'all' ? ' + ' : ' | '));
    } else {
      parts.push('Any Trigger');
    }
    if (spec.include?.length) parts.push(...spec.include);
    if (spec.exclude?.length) parts.push(...spec.exclude.map(x => `NOT ${x}`));
    return parts.join(' + ');
  }

  function populateCsSavedDropdown() {
    const sel = $('csFromSaved');
    if (!sel) return;
    sel.innerHTML = '<option value="">— Pick a Saved Combination —</option>';
    const saved = comboBuilder?.saved || [];
    saved.forEach((it, idx) => {
      sel.add(new Option(`${it.name} (SL ${it.stop}/TP ${it.target})`, String(idx)));
    });
  }

  function loadDefIntoCsForm(def) {
    csEditingId = def?.id || null;
    csDraftRule = def ? {
      triggerMode: def.triggerMode || 'any',
      triggerLogic: def.triggerLogic || 'any',
      triggers: [...(def.triggers || [])],
      include: [...(def.include || [])],
      exclude: [...(def.exclude || [])],
      sideFilter: Number(def.sideFilter || 0),
      period: def.period != null ? Number(def.period) : -1
    } : null;

    if ($('csRuleSummary')) $('csRuleSummary').textContent = formatRuleSummary(csDraftRule);
    if ($('csLabel')) $('csLabel').value = def?.label || (def?.name ? def.name.slice(0, 16) : '');
    if ($('csShape')) $('csShape').value = def?.shape || 'star';
    if ($('csSize')) $('csSize').value = def?.size || 'md';
    if ($('csBullColor')) $('csBullColor').value = def?.bullColor || '#00f5d4';
    if ($('csBearColor')) $('csBearColor').value = def?.bearColor || '#ff4d6d';
    if ($('csShowLabel')) $('csShowLabel').checked = def ? def.showLabel !== false : true;
    if ($('csGlowBeam')) $('csGlowBeam').checked = def ? Boolean(def.glowBeam) : true;
    if ($('csCandleGlow')) $('csCandleGlow').checked = def ? Boolean(def.candleGlow) : true;
    if ($('csSound')) $('csSound').checked = def ? Boolean(def.sound) : true;
    if ($('csShowBracket')) $('csShowBracket').checked = def ? Boolean(def.showBracket) : false;
    if ($('csStop')) $('csStop').value = String(def?.stop ?? 16);
    if ($('csTarget')) $('csTarget').value = String(def?.target ?? 22);
  }

  function renderChartSignalsList() {
    const wrap = $('csList');
    if (!wrap) return;
    if (!state.chartSignals.length) {
      wrap.innerHTML = '<div class="muted small" style="padding:8px">No custom chart signals yet. Select a saved combo or click "Plot on Chart" in Combination Lab.</div>';
      return;
    }
    wrap.innerHTML = state.chartSignals.map(s => {
      const cnt = (state.chartSignalMatches[s.id] || []).length;
      return `
        <div class="cs-item ${csEditingId === s.id ? 'active' : ''}" data-csid="${esc(s.id)}">
          <div style="display:flex;align-items:center;gap:6px;min-width:0">
            <input type="checkbox" data-cstoggle="${esc(s.id)}" ${s.enabled !== false ? 'checked' : ''}>
            <span class="cs-swatch" style="background:${esc(s.bullColor || '#00f5d4')}"></span>
            <div style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
              <b style="font-size:11.5px">${esc(s.label || s.name)}</b>
              <div class="muted" style="font-size:10px">${cnt} hits · ${esc(s.shape || 'star')}</div>
            </div>
          </div>
          <button type="button" class="nt-btn compact" data-csdel="${esc(s.id)}" title="Delete">✕</button>
        </div>
      `;
    }).join('');

    wrap.querySelectorAll('input[data-cstoggle]').forEach(chk => {
      chk.addEventListener('click', e => e.stopPropagation());
      chk.addEventListener('change', () => {
        const item = state.chartSignals.find(x => x.id === chk.dataset.cstoggle);
        if (item) { item.enabled = chk.checked; syncCustomChartSignals(false); }
      });
    });
    wrap.querySelectorAll('button[data-csdel]').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        state.chartSignals = state.chartSignals.filter(x => x.id !== btn.dataset.csdel);
        if (csEditingId === btn.dataset.csdel) loadDefIntoCsForm(null);
        renderChartSignalsList();
        syncCustomChartSignals(false);
      });
    });
    wrap.querySelectorAll('.cs-item[data-csid]').forEach(el => {
      el.addEventListener('click', () => {
        const item = state.chartSignals.find(x => x.id === el.dataset.csid);
        if (item) { loadDefIntoCsForm(item); renderChartSignalsList(); }
      });
    });
  }

  function openChartSignalsModal(prefillSpec = null) {
    populateCsSavedDropdown();
    if (prefillSpec) {
      loadDefIntoCsForm({ ...prefillSpec, id: null, label: (prefillSpec.name || 'CUSTOM').slice(0, 16) });
    } else if (!csDraftRule && state.chartSignals.length) {
      loadDefIntoCsForm(state.chartSignals[0]);
    }
    renderChartSignalsList();
    $('chartSignalsModal')?.classList.remove('hidden');
  }

  async function loadSignalLab() {
    state.signalLab = await api('/api/signallab');
    renderSignalLab();
    if (comboLab) await comboLab.init(state.sessions);
    if (comboBuilder) await comboBuilder.init(state.sessions);
  }

  function renderSignalLab() {
    const lab = state.signalLab;
    if (!lab) return;
    const q = ($('labSearch')?.value || '').trim().toLowerCase();
    const dayF = $('labDayFilter')?.value || 'ALL';
    const typeF = $('labTypeFilter')?.value || 'ALL';

    // Traceable Raw Signals table (Matrix + Overview + Monte Carlo are handled by BrainComboLab)
    const sigs = (lab.signals || []).filter(s => {
      if (dayF !== 'ALL' && s.day !== dayF) return false;
      if (typeF !== 'ALL' && s.type !== typeF) return false;
      if (q && !JSON.stringify(s).toLowerCase().includes(q)) return false;
      return true;
    });
    if ($('labSignalCount')) $('labSignalCount').textContent = String(sigs.length);

    if ($('labSignalsWrap')) {
      $('labSignalsWrap').innerHTML = `
        <table class="nt-table">
          <thead><tr><th>Session</th><th>Time</th><th>Type</th><th>Side</th><th>Rule / Detail</th><th>Trace ID</th></tr></thead>
          <tbody>
            ${sigs.slice(0, 400).map((s, idx) => `
              <tr data-sig-idx="${idx}">
                <td>${esc(s.day)}</td>
                <td>${esc((s.time || '').slice(11, 19) || s.time)}</td>
                <td><span class="pill warn">${esc(s.type)}</span></td>
                <td><span class="pill ${s.side > 0 ? 'bull' : 'bear'}">${s.side > 0 ? 'LONG' : 'SHORT'}</span></td>
                <td>${esc(s.name || (s.ratio ? `${Number(s.ratio).toFixed(1)}x` : ''))}</td>
                <td class="muted">${esc(s.traceId || '')}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      `;
    }

    $('labSignalsWrap')?.querySelectorAll('tr[data-sig-idx]').forEach(tr => {
      tr.addEventListener('click', async () => {
        const s = sigs[Number(tr.dataset.sigIdx)];
        if (!s) return;
        switchTab('chart');
        if (state.appMode !== 'backtest') {
          state.appMode = 'backtest';
          document.body.classList.remove('mode-live');
          document.body.classList.add('mode-backtest');
          $('btnModeLive').classList.remove('active');
          $('btnModeBacktest').classList.add('active');
          chart.setDom(null);
        }
        if (s.day && (s.day !== state.currentDate || !state.session?.frames?.length)) {
          $('selSession').value = s.day;
          await loadSession(s.day);
        } else if (state.currentDate && state.session?.date !== state.currentDate) {
          await loadSession(state.currentDate);
        }
        // Locate exact bar by traceId or timestamp
        const frames = state.session?.frames || [];
        let targetIdx = -1;
        if (s.traceId) {
          targetIdx = frames.findIndex(f => f.traceId === s.traceId || s.traceId.startsWith(f.traceId));
        }
        if (targetIdx < 0 && s.barIndex != null) {
          targetIdx = frames.findIndex(f => f.barIndex === s.barIndex);
        }
        if (targetIdx < 0 && s.time) {
          const ms = Date.parse(s.time + '+02:00');
          if (Number.isFinite(ms)) targetIdx = chart._findBarAtTime(ms);
        }
        if (targetIdx >= 0) chart.jumpToIndex(targetIdx, true);
      });
    });
  }

  // ==================== REPLAY & EVENT NAVIGATION ====================
  function stopReplay() {
    if (state.playTimer) {
      clearInterval(state.playTimer);
      state.playTimer = null;
    }
    chart.isPlaying = false;
    $('btnPlay').textContent = '▶';
    if (chart.visualOpts.hideGraphicsDuringPlayback) chart.requestDraw();
  }

  function toggleReplay() {
    if (state.playTimer) {
      stopReplay();
      return;
    }
    const frames = state.session?.frames || [];
    if (!frames.length) return;
    if (chart.replayIndex >= frames.length - 1) chart.setReplayIndex(0, true);
    const fps = Number($('selSpeed').value) || 6;
    chart.isPlaying = true;
    $('btnPlay').textContent = '⏸';
    state.playTimer = setInterval(() => {
      if (chart.replayIndex >= frames.length - 1) {
        stopReplay();
        return;
      }
      chart.setReplayIndex(chart.replayIndex + 1, true);
    }, Math.max(20, Math.round(1000 / fps)));
  }

  async function jumpEvent(direction) {
    const type = $('selJumpType').value;
    if (type === 'labCombo' && state.activeLabNav?.trades?.length) {
      const nextIdx = state.activeLabNav.index + direction;
      if (nextIdx < 0 || nextIdx >= state.activeLabNav.trades.length) {
        setStatus(`${direction > 0 ? 'Last' : 'First'} trade of ${state.activeLabNav.name} (${state.activeLabNav.index + 1}/${state.activeLabNav.trades.length})`, 'ok');
        return;
      }
      await focusLabTradeAt(nextIdx);
      return;
    }
    const frames = state.session?.frames || [];
    if (!frames.length) return;
    const match = f => {
      if (type === 'agreement') return Boolean(f.agreement) || (f.proposed?.votes >= 5);
      if (type === 'deferred') return Boolean(f.deferred);
      if (type === 'earlyAbs') return Boolean(f.earlyAbsSignal) || (f.markers || []).some(m => m[0] === 'EarlyAbsorption');
      if (type === 'stopRun') return Boolean(f.stopRunSignal) || (f.markers || []).some(m => m[0] === 'StopRun');
      if (type === 'retest50') return Boolean(f.retest50Signal) || (f.markers || []).some(m => m[0] === 'Retest50Entry');
      if (type === 'tapeFast') return Boolean(f.tapeFast);
      if (type === 'bos') return (f.markers || []).some(m => m[0] === 'Bos' || m[0] === 'Choch') || Boolean(f.event);
      return false;
    };
    const start = state.selectedBarIdx;
    for (let i = start + direction; i >= 0 && i < frames.length; i += direction) {
      if (match(frames[i])) {
        chart.jumpToIndex(i, true);
        return;
      }
    }
    setStatus(`No ${direction > 0 ? 'next' : 'previous'} ${type} event in session`, 'ok');
  }

  // ==================== UI BINDINGS ====================
  function switchTab(tabName) {
    document.querySelectorAll('.nt-tab').forEach(b => b.classList.toggle('active', b.dataset.tab === tabName));
    document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.id === 'tab-' + tabName));
    $('chartToolbar').classList.toggle('hidden', tabName !== 'chart');
    if (tabName === 'chart') chart.requestDraw();
  }

  // ==================== LIVE RITHMIC / SIMULATOR STREAMING ====================
  let liveStream = null;
  let liveSeedSession = null;

  function initLiveStream() {
    if (liveStream) liveStream.close();
    liveStream = new EventSource('/api/live/stream');

    liveStream.addEventListener('status', e => {
      try { updateLiveStatusUI(JSON.parse(e.data)); } catch {}
    });

    liveStream.addEventListener('histBars', e => {
      try {
        const data = JSON.parse(e.data);
        if (!data.session?.frames) return;
        const merged = { ...data.session, frames: [...data.session.frames] };
        if (data.formingFrame) merged.frames.push(data.formingFrame);
        liveSeedSession = merged;
        if (data.dom !== undefined) chart.setDom(data.dom);
        if (state.appMode !== 'live') setAppMode('live');
        state.session = merged;
        chart.setSession(merged, { preservePosition: false });
        $('barScrubber').max = Math.max(0, merged.frames.length - 1);
        updateSessionStatsUI(merged);
        const last = merged.frames[merged.frames.length - 1];
        if (last) { lastHudKey = ''; updateHudAndOhlc(last); }
        syncCustomChartSignals(false);
        setStatus(`Loaded ${merged.frames.length} live bars · Computing C# Brain...`, 'busy');
      } catch {}
    });

    liveStream.addEventListener('tick', e => {
      try {
        const data = JSON.parse(e.data);
        updateLiveTickerUI(data);
        if (state.appMode !== 'live') return;
        if (data.dom !== undefined) chart.setDom(data.dom);
        if (data.formingFrame) {
          if (!liveSeedSession) switchToLiveView();
          chart.updateLiveFormingFrame(data.formingFrame);
        }
        const total = state.session?.frames?.length || 1;
        const hoveringPast = chart.hoverLocalIdx != null && chart.hoverLocalIdx < total - 1;
        if (!hoveringPast) {
          if (data.formingFrame) {
            updateHudAndOhlc(data.formingFrame);
          } else if (data.liveHud && state.session?.frames?.length) {
            const last = state.session.frames[state.session.frames.length - 1];
            if (last) {
              last.hud = { ...(last.hud || {}), ...data.liveHud };
              updateHudAndOhlc(last);
            }
          }
        }
      } catch {}
    });

    liveStream.addEventListener('barClose', e => {
      try {
        const data = JSON.parse(e.data);
        $('connLog').textContent = `Live Bar Closed #${data.closedBars} · Recalculating OrderFlowContextBrain...`;
        if (state.appMode !== 'live') return;
        if (!liveSeedSession) switchToLiveView();
        chart.appendLiveClosedFrames(data.closedFrames, data.formingFrame);
        $('barScrubber').max = Math.max(0, (state.session?.frames?.length || 1) - 1);
      } catch {}
    });

    liveStream.addEventListener('barEngineDelta', e => {
      try {
        const data = JSON.parse(e.data);
        if (!liveSeedSession?.frames) return;
        const baseFrames = liveSeedSession.frames.filter(f => !f.isForming);
        for (const nf of data.newFrames || []) {
          const tMs = nf.bar?.[0];
          let matchIdx = baseFrames.findIndex(x => x.barIndex === nf.barIndex && x.bar?.[0] === tMs);
          if (matchIdx < 0) matchIdx = baseFrames.findIndex(x => x.bar?.[0] === tMs && Math.abs((x.bar?.[4] || 0) - (nf.bar?.[4] || 0)) < 0.01);
          if (matchIdx >= 0) {
            const old = baseFrames[matchIdx];
            baseFrames[matchIdx] = (nf.footprint?.length || !old.footprint?.length) ? nf : { ...nf, footprint: old.footprint };
          } else {
            nf.localIndex = baseFrames.length;
            baseFrames.push(nf);
          }
        }
        if (data.formingFrame) baseFrames.push(data.formingFrame);
        liveSeedSession = {
          ...liveSeedSession,
          frames: baseFrames,
          zones: data.zones ?? liveSeedSession.zones,
          hvn: data.hvn !== undefined ? data.hvn : liveSeedSession.hvn,
          profiles: data.profiles ?? liveSeedSession.profiles,
          cvdDraws: data.cvdDraws ?? liveSeedSession.cvdDraws,
          fills: data.fills ?? liveSeedSession.fills,
          stopProfile: [...(liveSeedSession.stopProfile || []), ...(data.stopProfileDelta || [])]
        };
        if (data.dom !== undefined) chart.setDom(data.dom);
        if (state.appMode !== 'live') return;

        const frames = state.session?.frames || [];
        const wasAtEnd = chart.replayIndex >= frames.length - 1 && chart.rightEdgeIndex >= frames.length - 2.5;
        state.session = liveSeedSession;
        chart.setSession(liveSeedSession, { preservePosition: frames.length > 1 });
        if (wasAtEnd) {
          chart.setReplayIndex(liveSeedSession.frames.length - 1, true);
        }
        $('barScrubber').max = Math.max(0, liveSeedSession.frames.length - 1);
        updateSessionStatsUI(liveSeedSession);
        renderTradeLedger(liveSeedSession);
        const last = liveSeedSession.frames[liveSeedSession.frames.length - 1];
        if (last && (chart.hoverLocalIdx == null || chart.hoverLocalIdx >= liveSeedSession.frames.length - 1)) {
          updateHudAndOhlc(last);
          updateBottomDock(last);
        }
        setStatus(`Live C# Engine (${data.elapsedMs || 0}ms)`, 'ok');
      } catch {}
    });

    liveStream.addEventListener('engineUpdate', e => {
      try {
        const data = JSON.parse(e.data);
        if (!data.session?.frames) return;
        const fpByTime = new Map();
        const extraClosed = [];
        const lastEngineTime = data.session.frames.at(-1)?.bar?.[0] || 0;
        for (const f of liveSeedSession?.frames || []) {
          if (f?.bar?.[0] != null && f.footprint?.length) fpByTime.set(f.bar[0], f.footprint);
          if (f && !f.isForming && (f.bar?.[0] || 0) > lastEngineTime) extraClosed.push(f);
        }
        const mergedFrames = data.session.frames.map(f => (f.footprint ? f : { ...f, footprint: fpByTime.get(f.bar?.[0]) || [] }));
        for (const ef of extraClosed) mergedFrames.push(ef);
        const merged = { ...data.session, frames: mergedFrames };
        if (data.formingFrame) merged.frames.push(data.formingFrame);
        liveSeedSession = merged;
        if (data.dom !== undefined) chart.setDom(data.dom);
        if (state.appMode !== 'live') return;

        const frames = state.session?.frames || [];
        const wasAtEnd = chart.replayIndex >= frames.length - 1 && chart.rightEdgeIndex >= frames.length - 2.5;
        state.session = merged;
        const hasHistory = frames.length > 1;
        chart.setSession(merged, { preservePosition: hasHistory });
        if (wasAtEnd || !hasHistory) {
          chart.setReplayIndex(merged.frames.length - 1, true);
        }
        $('barScrubber').max = Math.max(0, merged.frames.length - 1);
        updateSessionStatsUI(merged);
        renderTradeLedger(merged);
        const last = merged.frames[merged.frames.length - 1];
        if (last) { updateHudAndOhlc(last); updateBottomDock(last); }
        syncCustomChartSignals(true);
        setStatus(`Live C# Engine updated (${merged.elapsedMs || 0}ms)`, 'ok');
      } catch {}
    });
  }

  function setAppMode(mode, opts = {}) {
    if (mode !== 'live' && mode !== 'backtest') return;
    state.appMode = mode;
    document.body.classList.toggle('mode-live', mode === 'live');
    document.body.classList.toggle('mode-backtest', mode === 'backtest');
    $('btnModeLive').classList.toggle('active', mode === 'live');
    $('btnModeBacktest').classList.toggle('active', mode === 'backtest');

    if (mode === 'live') {
      stopReplay();
      if (liveSeedSession) {
        state.session = liveSeedSession;
        chart.setSession(liveSeedSession, { preservePosition: false });
        updateSessionStatsUI(liveSeedSession);
        renderTradeLedger(liveSeedSession);
        const last = liveSeedSession.frames?.at(-1);
        if (last) { updateHudAndOhlc(last); updateBottomDock(last); }
        syncCustomChartSignals(false);
      } else {
        switchToLiveView();
      }
      $('tbInstrument').textContent = 'NQ · LIVE 40R Volumetric';
    } else {
      chart.setDom(null);
      if (state.currentDate && !opts.skipLoad) loadSession(state.currentDate);
    }
    chart.requestDraw();
  }

  function switchToLiveView() {
    if (state.appMode !== 'live') setAppMode('live');
    if (!liveSeedSession) {
      liveSeedSession = {
        date: 'LIVE',
        _source: 'Live Feed',
        frames: [],
        zones: {},
        profiles: [],
        stopProfile: [],
        fills: []
      };
    }
    state.session = liveSeedSession;
    chart.setSession(liveSeedSession, { preservePosition: false });
    $('tbInstrument').textContent = 'NQ · LIVE 40R Volumetric';
  }

  function updateLiveStatusUI(st) {
    const dot = $('connDot');
    const txt = $('connBtnText');
    const ticker = $('liveBboTicker');
    const disBtn = $('btnDisconnectLive');
    const isUp = st.status === 'connected' || st.status === 'simulating';

    dot.className = 'dot ' + (isUp ? 'ok' : st.status === 'connecting' ? 'busy' : st.status === 'error' ? 'err' : '');
    txt.textContent = st.status === 'connected'
      ? (st.mode === 'nt8-bridge' ? `NT8 Live: ${st.symbol}` : `Rithmic: ${st.symbol}`)
      : st.status === 'simulating' ? `SIM: ${st.symbol}`
      : st.status === 'connecting' ? 'Connecting...' : 'Connections';
    ticker.classList.toggle('hidden', !isUp);
    disBtn.classList.toggle('hidden', !isUp && st.status !== 'connecting');

    const bridgeBadge = $('nt8BridgeBadge');
    if (bridgeBadge) {
      if (st.mode === 'nt8-bridge' && st.status === 'connected') {
        bridgeBadge.className = 'pill bull';
        bridgeBadge.textContent = `Connected: ${st.symbol} · ${st.closedBars} bars`;
      } else {
        bridgeBadge.className = 'pill warn';
        bridgeBadge.textContent = `Listening on 127.0.0.1:${st.bridgePort || 4191}`;
      }
    }

    if (st.status === 'connected') {
      $('connLog').textContent = st.mode === 'nt8-bridge'
        ? `NinjaTrader 8 Bridge CONNECTED · ${st.symbol}\nClosed 40R bars: ${st.closedBars} · Live Ticks: ${st.tickCount}`
        : `Connected to ${st.systemName} (${st.gateway}) · ${st.symbol}.${st.exchange}\nClosed 40R bars: ${st.closedBars} · Ticks: ${st.tickCount}`;
    } else if (st.status === 'simulating') {
      $('connLog').textContent = `Live Simulator active (${st.symbol}) · Closed 40R bars: ${st.closedBars} · Ticks: ${st.tickCount}`;
    } else if (st.status === 'error') {
      $('connLog').textContent = `ERROR: ${st.lastError || 'Connection error'}`;
    } else if (st.status === 'disconnected') {
      liveSeedSession = null;
      $('connLog').textContent = `NT8 Bridge listening on 127.0.0.1:${st.bridgePort || 4191} · Waiting for NinjaTrader chart or Simulator.`;
    }
    if (st.l2Enabled != null) {
      state.l2Enabled = Boolean(st.l2Enabled);
      chart.setLayer('dom', state.l2Enabled);
      const domChk = $('layersMenu')?.querySelector('input[data-layer="dom"]');
      if (domChk) domChk.checked = state.l2Enabled;
      const l2Btn = $('btnToggleL2');
      if (l2Btn) {
        l2Btn.textContent = `L2 DOM: ${state.l2Enabled ? 'ON' : 'OFF'}`;
        l2Btn.classList.toggle('primary', state.l2Enabled);
      }
      if (!state.l2Enabled) chart.setDom(null);
    }
    if (isUp && state.appMode !== 'live' && !liveSeedSession) {
      setAppMode('live');
    }
    updateLiveTickerUI(st);
  }

  function updateLiveTickerUI(st) {
    if (!st) return;
    if (st.symbol) $('bboSym').textContent = st.symbol;
    if (st.bid > 0) $('bboBid').textContent = Number(st.bid).toFixed(2);
    if (st.ask > 0) $('bboAsk').textContent = Number(st.ask).toFixed(2);
    if (st.lastPrice > 0) $('bboLast').textContent = Number(st.lastPrice).toFixed(2);
    if (st.ticksPerSec != null) $('bboRate').textContent = `${st.ticksPerSec} t/s`;
  }

  function bindGlobalEvents() {
    // Workspace Tabs
    document.querySelectorAll('.nt-tab').forEach(btn => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    $('btnAnalyzeBarInLab')?.addEventListener('click', async () => {
      const frame = state.session?.frames?.[state.selectedBarIdx];
      if (!frame || !comboBuilder) return;
      switchTab('combolab');
      await comboBuilder.init(state.sessions);
      await comboBuilder.inspectBar(state.currentDate, frame);
    });

    // Bottom Dock Tabs
    document.querySelectorAll('.dock-tab').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.dock-tab').forEach(b => b.classList.toggle('active', b === btn));
        document.querySelectorAll('.dock-pane').forEach(p => p.classList.toggle('active', p.id === 'dock-' + btn.dataset.dock));
      });
    });
    $('btnToggleDock').addEventListener('click', () => {
      const dock = $('bottomDock');
      dock.classList.toggle('collapsed');
      $('btnToggleDock').textContent = dock.classList.contains('collapsed') ? '▴' : '▾';
      setTimeout(() => chart.requestDraw(), 30);
    });

    // Session select
    $('selSession').addEventListener('change', e => loadSession(e.target.value));

    // Chart style segmented buttons
    document.querySelectorAll('[data-style]').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('[data-style]').forEach(b => b.classList.toggle('active', b === btn));
        chart.setChartStyle(btn.dataset.style);
      });
    });

    // Replay transport
    $('btnPlay').addEventListener('click', toggleReplay);
    $('btnStepBack').addEventListener('click', () => { stopReplay(); chart.setReplayIndex(chart.replayIndex - 1, true); });
    $('btnStepFwd').addEventListener('click', () => { stopReplay(); chart.setReplayIndex(chart.replayIndex + 1, true); });
    $('btnLiveEnd').addEventListener('click', () => {
      stopReplay();
      const total = state.session?.frames?.length || 1;
      chart.setReplayIndex(total - 1, true);
    });
    $('barScrubber').addEventListener('input', e => {
      stopReplay();
      chart.setReplayIndex(Number(e.target.value), true);
    });

    // Event navigation
    $('selJumpType').addEventListener('change', () => {
      if ($('selJumpType').value === 'labCombo' && state.activeLabNav?.trades?.length) {
        focusLabTradeAt(state.activeLabNav.index);
      }
    });
    $('btnPrevEvent').addEventListener('click', () => jumpEvent(-1));
    $('btnNextEvent').addEventListener('click', () => jumpEvent(1));

    // Zoom & Fit
    $('btnZoomIn').addEventListener('click', () => chart.zoom(1.25));
    $('btnZoomOut').addEventListener('click', () => chart.zoom(0.8));
    $('btnAutoFit').addEventListener('click', () => chart.autoFit());

    // Layers dropdown
    $('btnSaveWorkspace')?.addEventListener('click', saveWorkspaceDefault);
    $('btnChartSignals')?.addEventListener('click', () => {
      $('propsDrawer')?.classList.remove('collapsed');
      if (state.chartSignals.length) {
        state.activeIndicator = 'cs:' + state.chartSignals[0].id;
        renderConfiguredIndicators();
        updatePropsHeader();
        renderPropertiesDrawer();
      } else {
        openChartSignalsModal(null);
      }
      setTimeout(() => chart.requestDraw(), 30);
    });

    // TradingView-style Go To Date & Time
    const closeGoTo = () => $('goToModal')?.classList.add('hidden');
    const openGoToModal = () => {
      const sel = $('goToDate');
      if (sel) {
        sel.innerHTML = '';
        for (const s of state.sessions) sel.add(new Option(`${s.date} (${s.bars || '?'} bars)`, s.date));
        if (state.currentDate && Array.from(sel.options).some(o => o.value === state.currentDate)) sel.value = state.currentDate;
      }
      const curFrame = state.session?.frames?.[state.selectedBarIdx];
      if ($('goToTime') && curFrame?.bar?.[0]) {
        const hhmm = chart.fmtTime(curFrame.bar[0]).slice(0, 5);
        if (/^\d{2}:\d{2}$/.test(hhmm)) $('goToTime').value = hhmm;
      }
      $('goToModal')?.classList.remove('hidden');
      setTimeout(() => $('goToTime')?.focus(), 20);
    };
    const executeGoTo = async () => {
      const date = $('goToDate')?.value || state.currentDate;
      const timeStr = ($('goToTime')?.value || '16:30').trim();
      closeGoTo();
      if (!date) return;
      switchTab('chart');
      const needLoad = date !== state.currentDate || !state.session?.frames?.length;
      if (state.appMode !== 'backtest') {
        state.currentDate = date;
        setAppMode('backtest', { skipLoad: true });
      }
      if (needLoad) {
        $('selSession').value = date;
        await loadSession(date, { fastSwitch: true });
      }
      const frames = state.session?.frames || [];
      if (!frames.length) return;
      const [hh, mm] = timeStr.split(':').map(Number);
      const targetMin = (Number.isFinite(hh) ? hh : 16) * 60 + (Number.isFinite(mm) ? mm : 30);
      let bestIdx = 0, bestDiff = Infinity;
      for (let i = 0; i < frames.length; i++) {
        const t = chart.fmtTime(frames[i].bar[0]); // HH:MM:SS Cairo
        const fh = Number(t.slice(0, 2)), fm = Number(t.slice(3, 5));
        const fMin = fh * 60 + fm;
        const diff = Math.abs(fMin - targetMin);
        if (diff < bestDiff) { bestDiff = diff; bestIdx = i; }
      }
      chart.jumpToIndex(bestIdx, false);
      const hitT = chart.fmtTime(frames[bestIdx].bar[0]);
      setStatus(`Go To → ${date} ${hitT} Cairo (Bar #${frames[bestIdx].barIndex ?? bestIdx})`, 'ok');
    };

    $('btnGoTo')?.addEventListener('click', openGoToModal);
    $('btnCloseGoTo')?.addEventListener('click', closeGoTo);
    $('btnGoToCancel')?.addEventListener('click', closeGoTo);
    $('btnGoToSubmit')?.addEventListener('click', executeGoTo);
    $('goToModal')?.addEventListener('click', e => { if (e.target === $('goToModal')) closeGoTo(); });
    $('goToTime')?.addEventListener('keydown', e => { if (e.key === 'Enter') executeGoTo(); else if (e.key === 'Escape') closeGoTo(); });
    document.querySelectorAll('[data-goto-t]').forEach(btn => {
      btn.addEventListener('click', () => {
        if ($('goToTime')) $('goToTime').value = btn.dataset.gotoT;
        executeGoTo();
      });
    });
    window._openGoToModal = openGoToModal;
    $('btnCloseChartSignals')?.addEventListener('click', () => $('chartSignalsModal')?.classList.add('hidden'));
    $('btnCsNew')?.addEventListener('click', () => { loadDefIntoCsForm(null); renderChartSignalsList(); });
    $('csFromSaved')?.addEventListener('change', e => {
      const idx = Number(e.target.value);
      const it = Number.isInteger(idx) ? comboBuilder?.saved?.[idx] : null;
      if (it) loadDefIntoCsForm({ ...it, id: csEditingId, label: $('csLabel')?.value || it.name.slice(0, 16) });
    });
    $('btnCsSavePlot')?.addEventListener('click', async () => {
      if (!csDraftRule) return alert('Select a saved combination or click "Plot on Chart" from Combination Lab first.');
      const def = {
        id: csEditingId || `cs_${Date.now()}`,
        enabled: true,
        name: formatRuleSummary(csDraftRule),
        label: ($('csLabel')?.value || 'CUSTOM').trim().slice(0, 18),
        shape: $('csShape')?.value || 'star',
        size: $('csSize')?.value || 'md',
        bullColor: $('csBullColor')?.value || '#00f5d4',
        bearColor: $('csBearColor')?.value || '#ff4d6d',
        showLabel: Boolean($('csShowLabel')?.checked),
        glowBeam: Boolean($('csGlowBeam')?.checked),
        candleGlow: Boolean($('csCandleGlow')?.checked),
        sound: Boolean($('csSound')?.checked),
        showBracket: Boolean($('csShowBracket')?.checked),
        stop: Number($('csStop')?.value || 16),
        target: Number($('csTarget')?.value || 22),
        ...csDraftRule
      };
      const existingIdx = state.chartSignals.findIndex(x => x.id === def.id);
      if (existingIdx >= 0) state.chartSignals[existingIdx] = def;
      else state.chartSignals.unshift(def);
      csEditingId = def.id;
      await syncCustomChartSignals(false);
      $('chartSignalsModal')?.classList.add('hidden');
      switchTab('chart');
      setStatus(`Plotted custom signal "${def.label}" (${(state.chartSignalMatches[def.id] || []).length} hits)`, 'ok');
    });
    $('btnLayers').addEventListener('click', e => {
      e.stopPropagation();
      $('layersMenu').classList.toggle('hidden');
    });
    document.addEventListener('click', e => {
      if (!$('layersMenu').contains(e.target) && e.target !== $('btnLayers')) {
        $('layersMenu').classList.add('hidden');
      }
    });
    $('layersMenu').querySelectorAll('input[data-layer]').forEach(chk => {
      chk.addEventListener('change', () => {
        chart.setLayer(chk.dataset.layer, chk.checked);
        if (chk.dataset.layer === 'hud') $('brainHud').classList.toggle('hidden', !chk.checked);
        renderConfiguredIndicators();
      });
    });

    $('selAddIndicator')?.addEventListener('change', e => {
      if (!e.target.value) return;
      addConfiguredIndicator(e.target.value);
      e.target.value = '';
    });

    // Properties Drawer
    const toggleProps = () => {
      $('propsDrawer').classList.toggle('collapsed');
      setTimeout(() => chart.requestDraw(), 30);
    };
    $('btnToggleProps').addEventListener('click', toggleProps);
    $('btnCloseProps').addEventListener('click', toggleProps);
    $('propsSearch').addEventListener('input', () => renderPropertiesDrawer());
    $('btnApplyProps').addEventListener('click', () => applySettingsLive());
    $('btnResetProps').addEventListener('click', () => {
      if (state.activeIndicator === 'cvd') {
        state.cvdModifiedSettings = {};
        chart.syncCvdVisualOpts({ ShowZeroLine: 'True', ShowPriceDots: 'True', ShowLabels: 'True', BullCandleBrush: '#32cd32', BearCandleBrush: '#dc143c', WickBrush: '#c0c0c0', ShowAutoPatterns: 'True', PatternWickRatio: '2.0', PatternMinDelta: '15' });
      } else {
        state.modifiedSettings = {};
        chart.syncVisualOptsFromSettings(state.baseSettings);
      }
      updateModBadge();
      $('propsDiffBanner').classList.add('hidden');
      renderPropertiesDrawer();
      applySettingsLive();
    });

    $('selPreset').addEventListener('change', e => {
      const p = state.presets.find(x => x.name === e.target.value);
      if (!p) return;
      state.modifiedSettings = { ...p.settings };
      updateModBadge();
      chart.syncVisualOptsFromSettings({ ...state.baseSettings, ...p.settings });
      renderPropertiesDrawer();
    });

    $('btnSavePreset').addEventListener('click', async () => {
      const name = prompt('Save NinjaTrader .csv preset name:', `NQ_custom_${state.currentDate || 'preset'}.csv`);
      if (!name) return;
      const merged = { ...state.baseSettings, ...state.modifiedSettings };
      try {
        const res = await api('/api/presets', { method: 'POST', body: JSON.stringify({ name, settings: merged }) });
        const presetRes = await api('/api/presets');
        state.presets = presetRes.presets || [];
        populatePresetsSelector();
        setStatus(`Saved preset ${res.name}`, 'ok');
      } catch (err) {
        alert('Save failed: ' + err.message);
      }
    });

    // Signal Lab filters
    $('labSearch').addEventListener('input', renderSignalLab);
    $('labDayFilter').addEventListener('change', renderSignalLab);
    $('labTypeFilter').addEventListener('change', renderSignalLab);
    $('btnExportReport')?.addEventListener('click', async () => {
      const btn = $('btnExportReport');
      const stEl = $('reportExportStatus');
      btn.disabled = true;
      if (stEl) stEl.textContent = 'Exporting...';
      try {
        const res = await api('/api/reports/export', { method: 'POST', body: JSON.stringify({ date: 'ALL' }) });
        if (stEl) stEl.textContent = `Saved ${res.totalSignals} signals → reports/all-signals-master.csv`;
        const sessRes = await api('/api/sessions');
        state.sessions = sessRes.sessions || [];
        populateSessionSelector();
        await loadSignalLab().catch(() => {});
        setStatus(`Exported ${res.totalSignals} signals to reports/all-signals-master.csv`, 'ok');
      } catch (err) {
        if (stEl) stEl.textContent = 'Export failed: ' + err.message;
      } finally {
        btn.disabled = false;
      }
    });

    // Importer buttons
    $('btnImportDatabento').addEventListener('click', async () => {
      const filePath = $('impDbPath').value.trim();
      const symbol = $('impDbSymbol').value.trim();
      const runEngine = $('impDbRunEngine').checked;
      if (!filePath) return alert('Enter the full local path to your Databento TBBO file.');
      const log = $('impDbLog');
      log.classList.remove('hidden');
      log.textContent = 'Converting Databento TBBO to 40-Range Volumetric bars...';
      setStatus('Importing Databento TBBO...', 'busy');
      try {
        const res = await api('/api/import/databento', {
          method: 'POST',
          body: JSON.stringify({ filePath, symbol, runEngine })
        });
        log.textContent = JSON.stringify(res, null, 2);
        const sessRes = await api('/api/sessions');
        state.sessions = sessRes.sessions || [];
        populateSessionSelector();
        await loadSignalLab().catch(() => {});
        if (res.sessions?.length) {
          const firstDate = res.sessions[0].date;
          $('selSession').value = firstDate;
          await loadSession(firstDate);
        }
        setStatus('Databento TBBO imported!', 'ok');
      } catch (err) {
        log.textContent = 'ERROR: ' + err.message;
        setStatus('Import failed', 'err');
      }
    });

    $('btnImportNt8').addEventListener('click', async () => {
      const lastFile = $('impNtLast').value.trim();
      const bidFile = $('impNtBid').value.trim();
      const askFile = $('impNtAsk').value.trim();
      const fromDate = $('impNtFrom').value.trim();
      const toDate = $('impNtTo').value.trim();
      if (!lastFile) return alert('Enter the full local path to your NinjaTrader .Last.txt file.');
      const log = $('impNtLog');
      log.classList.remove('hidden');
      log.textContent = 'Running C# RawTickRangeBuilder + OrderFlowContextBrain on NT8 tick files...';
      setStatus('Importing NT8 ticks...', 'busy');
      try {
        const res = await api('/api/import/nt8', {
          method: 'POST',
          body: JSON.stringify({ lastFile, bidFile, askFile, fromDate, toDate })
        });
        log.textContent = JSON.stringify(res, null, 2);
        const sessRes = await api('/api/sessions');
        state.sessions = sessRes.sessions || [];
        populateSessionSelector();
        await loadSignalLab().catch(() => {});
        setStatus('NT8 import complete!', 'ok');
      } catch (err) {
        log.textContent = 'ERROR: ' + err.message;
        setStatus('NT8 import failed', 'err');
      }
    });

    // Connections Modal (Rithmic Paper Trading)
    const openConn = () => $('connModal').classList.remove('hidden');
    const closeConn = () => $('connModal').classList.add('hidden');
    $('btnConnections').addEventListener('click', openConn);
    $('btnCloseConn').addEventListener('click', closeConn);
    $('connModal').addEventListener('click', e => { if (e.target === $('connModal')) closeConn(); });
    $('rithGateway').addEventListener('change', e => {
      $('rithCustomUrlRow').classList.toggle('hidden', e.target.value !== 'custom');
    });

    $('btnTestGateway').addEventListener('click', async () => {
      const gateway = $('rithGateway').value;
      const customUrl = $('rithCustomUrl').value.trim();
      $('connLog').textContent = `Testing TLS + R|Protocol handshake against ${gateway}...`;
      try {
        const res = await api('/api/live/test-gateway', {
          method: 'POST',
          body: JSON.stringify({ gateway: gateway === 'custom' ? 'chicago' : gateway, customUrl: gateway === 'custom' ? customUrl : '' })
        });
        $('connLog').textContent = `Gateway reachable (${res.url})\nAvailable Rithmic systems:\n• ${(res.systems || []).join('\n• ')}`;
      } catch (err) {
        $('connLog').textContent = `Gateway test failed: ${err.message}`;
      }
    });

    $('btnConnectRithmic').addEventListener('click', async () => {
      const user = $('rithUser').value.trim();
      const password = $('rithPass').value;
      const systemName = $('rithSystem').value.trim() || 'Rithmic Paper Trading';
      const gateway = $('rithGateway').value;
      const customUrl = gateway === 'custom' ? $('rithCustomUrl').value.trim() : '';
      const symbol = $('rithSymbol').value.trim() || 'NQ';
      const exchange = $('rithExchange').value.trim() || 'CME';
      const appName = $('rithAppName').value.trim() || 'OrderFlowBrainStudio';
      if (!user || !password) return alert('Enter your Rithmic Demo Username and Password.');

      $('connLog').textContent = `Connecting to ${systemName} (${gateway}) and resolving ${symbol}.${exchange}...`;
      setStatus('Connecting Rithmic...', 'busy');
      try {
        switchToLiveView();
        const res = await api('/api/live/connect', {
          method: 'POST',
          body: JSON.stringify({ mode: 'rithmic', user, password, appName, systemName, gateway, customUrl, symbol, exchange })
        });
        $('connLog').textContent = `CONNECTED!\nContract: ${res.contract}.${exchange}\nSystem: ${systemName}\nStreaming live LAST_TRADE + BBO -> 40R Footprint...`;
        setStatus(`Rithmic Live (${res.contract})`, 'ok');
      } catch (err) {
        $('connLog').textContent = `Connection failed: ${err.message}`;
        setStatus('Rithmic error', 'err');
      }
    });

    $('btnConnectSim').addEventListener('click', async () => {
      const symbol = $('rithSymbol').value.trim() || 'NQ';
      const basePrice = state.session?.frames?.at(-1)?.bar?.[4] || 25450;
      $('connLog').textContent = `Starting Live Tick Simulator from ${basePrice.toFixed(2)}...`;
      try {
        switchToLiveView();
        await api('/api/live/connect', {
          method: 'POST',
          body: JSON.stringify({ mode: 'simulator', symbol, basePrice })
        });
        closeConn();
      } catch (err) {
        $('connLog').textContent = `Simulator failed: ${err.message}`;
      }
    });

    $('btnDisconnectLive').addEventListener('click', async () => {
      await api('/api/live/disconnect', { method: 'POST', body: '{}' });
      setStatus('Disconnected live feed', 'ok');
    });

    // Mode Switcher & L2 DOM Toggle
    $('btnModeLive').addEventListener('click', () => setAppMode('live'));
    $('btnModeBacktest').addEventListener('click', () => setAppMode('backtest'));
    $('btnLiveSnapEnd').addEventListener('click', () => {
      const total = state.session?.frames?.length || 1;
      chart.setReplayIndex(total - 1, true);
    });
    $('btnToggleL2').addEventListener('click', async () => {
      const next = !state.l2Enabled;
      state.l2Enabled = next;
      chart.setLayer('dom', next);
      const domChk = $('layersMenu')?.querySelector('input[data-layer="dom"]');
      if (domChk) domChk.checked = next;
      $('btnToggleL2').textContent = `L2 DOM: ${next ? 'ON' : 'OFF'}`;
      $('btnToggleL2').classList.toggle('primary', next);
      if (!next) chart.setDom(null);
      try {
        const res = await api('/api/live/l2', { method: 'POST', body: JSON.stringify({ enabled: next }) });
        if (next && res.dom) chart.setDom(res.dom);
      } catch {}
    });

    // Keyboard shortcuts (NinjaTrader-style)
    window.addEventListener('keydown', e => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return;
      if (e.key === ' ') { e.preventDefault(); toggleReplay(); }
      else if (e.key === 'ArrowRight') { stopReplay(); chart.setReplayIndex(chart.replayIndex + (e.shiftKey ? 10 : 1), true); }
      else if (e.key === 'ArrowLeft') { stopReplay(); chart.setReplayIndex(chart.replayIndex - (e.shiftKey ? 10 : 1), true); }
      else if (e.key === '+' || e.key === '=') { chart.zoom(1.25); }
      else if (e.key === '-') { chart.zoom(0.8); }
      else if (e.key.toLowerCase() === 'f') { chart.autoFit(); }
      else if (e.key === 'End') { stopReplay(); chart.setReplayIndex((state.session?.frames?.length || 1) - 1, true); }
      else if (e.key === 'Home') { stopReplay(); chart.setReplayIndex(0, true); }
      else if (e.altKey && e.key.toLowerCase() === 'g') { e.preventDefault(); window._openGoToModal?.(); }
      else if (e.key === 'Escape' && !$('goToModal')?.classList.contains('hidden')) { $('goToModal').classList.add('hidden'); }
      else if (!e.shiftKey && e.key.toLowerCase() === 'i') {
        e.preventDefault();
        toggleProps();
      } else if (e.key.toLowerCase() === 'm') {
        const order = ['auto', 'footprint', 'candles'];
        const next = order[(order.indexOf(chart.chartStyle) + 1) % order.length];
        document.querySelectorAll('[data-style]').forEach(b => b.classList.toggle('active', b.dataset.style === next));
        chart.setChartStyle(next);
      }
    });
  }

  function makeHudDraggable() {
    const hud = $('brainHud');
    const handle = $('hudDragHandle');
    let drag = null;
    const startDrag = (cx, cy) => {
      drag = { sx: cx, sy: cy, ox: hud.offsetLeft, oy: hud.offsetTop };
    };
    const moveDrag = (cx, cy) => {
      if (!drag) return;
      hud.style.left = Math.max(4, drag.ox + (cx - drag.sx)) + 'px';
      hud.style.top = Math.max(4, drag.oy + (cy - drag.sy)) + 'px';
    };
    handle.addEventListener('mousedown', e => {
      startDrag(e.clientX, e.clientY);
      e.stopPropagation();
    });
    window.addEventListener('mousemove', e => moveDrag(e.clientX, e.clientY));
    window.addEventListener('mouseup', () => { drag = null; });

    handle.addEventListener('touchstart', e => {
      if (e.touches.length !== 1) return;
      startDrag(e.touches[0].clientX, e.touches[0].clientY);
      e.stopPropagation();
    }, { passive: true });
    window.addEventListener('touchmove', e => {
      if (!drag || e.touches.length !== 1) return;
      moveDrag(e.touches[0].clientX, e.touches[0].clientY);
      e.preventDefault();
    }, { passive: false });
    window.addEventListener('touchend', () => { drag = null; });
    window.addEventListener('touchcancel', () => { drag = null; });
  }

  init();
})();
