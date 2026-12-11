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

  const CUSTOM_IND_KEY = 'ofb_customIndicators_v1';
  const loadSavedCustomIndicators = () => {
    try {
      const v = JSON.parse(localStorage.getItem(CUSTOM_IND_KEY) || '[]');
      return Array.isArray(v) ? v : [];
    } catch { return []; }
  };

  const THEMES = {
    'voltrex-aurora': {
      id: 'voltrex-aurora',
      name: 'Voltrex Aurora',
      canvas: {
        bg: '#090e22',
        bgGradTop: '#0d1430',
        bgGradBot: '#070b1a',
        bgGlow1: 'rgba(67, 97, 238, 0.22)',
        bgGlow2: 'rgba(192, 72, 224, 0.17)',
        panelBg: '#0f1631',
        gridH: 'rgba(148, 163, 224, 0.065)',
        gridV: 'rgba(148, 163, 224, 0.045)',
        axisBorder: 'rgba(255, 255, 255, 0.08)',
        axisText: '#8f9bbf',
        bull: '#10b981',
        bullTop: '#4ade80',
        bullBot: '#059669',
        bear: '#f43f5e',
        bearTop: '#fb7185',
        bearBot: '#e11d48',
        candleGlow: true,
        roundedCandles: true,
        accent: '#7c6cff',
        footerBg: 'rgba(12, 17, 38, 0.85)',
        stripBg: 'rgba(11, 16, 36, 0.82)',
        cvdBg: 'rgba(9, 13, 30, 0.86)',
        domBg: 'rgba(10, 15, 34, 0.82)',
        crosshair: 'rgba(226, 232, 255, 0.36)',
        tagBg: '#ffffff',
        tagText: '#0b0f1e',
        axisPillBg: '#ffffff',
        axisPillText: '#0b0f1e',
        tooltipBg: 'rgba(15, 21, 46, 0.92)',
        tooltipBorder: 'rgba(255, 255, 255, 0.14)'
      }
    },
    'tv-dark': {
      id: 'tv-dark',
      name: 'TradingView Dark Pro',
      canvas: {
        bg: '#131722', panelBg: '#1e222d', gridH: '#1e222d', gridV: '#1b1f2a',
        axisBorder: '#2a2e39', axisText: '#787b86', bull: '#089981', bullTop: '#16b89d', bullBot: '#089981',
        bear: '#f23645', bearTop: '#ff5c6a', bearBot: '#dc2636', roundedCandles: true,
        accent: '#2962ff', footerBg: '#161a25', stripBg: '#171b26', cvdBg: '#131722',
        domBg: '#161a25', crosshair: '#787b86', tagBg: '#2962ff', tooltipBg: 'rgba(24,28,39,0.95)'
      }
    },
    'atas-obsidian': {
      id: 'atas-obsidian',
      name: 'ATAS Obsidian',
      canvas: {
        bg: '#0b0e14', panelBg: '#121721', gridH: '#151c28', gridV: '#121823',
        axisBorder: '#222c3e', axisText: '#7b8ea8', bull: '#22c55e', bullTop: '#4ade80', bullBot: '#16a34a',
        bear: '#ef4444', bearTop: '#f87171', bearBot: '#dc2626', roundedCandles: true,
        accent: '#38bdf8', footerBg: '#0e131c', stripBg: '#0f141e', cvdBg: '#0b0e14',
        domBg: '#0e131c', crosshair: '#7b8ea8', tagBg: '#0284c7', tooltipBg: 'rgba(16,21,31,0.96)'
      }
    },
    'quantower-graphite': {
      id: 'quantower-graphite',
      name: 'Quantower Graphite',
      canvas: {
        bg: '#141518', panelBg: '#1c1e23', gridH: '#1f2229', gridV: '#1b1d23',
        axisBorder: '#2e323c', axisText: '#8a909e', bull: '#10b981', bullTop: '#34d399', bullBot: '#059669',
        bear: '#f43f5e', bearTop: '#fb7185', bearBot: '#e11d48', roundedCandles: true,
        accent: '#f59e0b', footerBg: '#17191e', stripBg: '#181a1f', cvdBg: '#141518',
        domBg: '#17191e', crosshair: '#8a909e', tagBg: '#d97706', tooltipBg: 'rgba(26,28,34,0.96)'
      }
    },
    'exocharts-pitch': {
      id: 'exocharts-pitch',
      name: 'Exocharts Pitch',
      canvas: {
        bg: '#05070a', panelBg: '#0d1117', gridH: '#10151d', gridV: '#0d1118',
        axisBorder: '#21262d', axisText: '#8b949e', bull: '#00e676', bullTop: '#69f0ae', bullBot: '#00c853',
        bear: '#ff5252', bearTop: '#ff8a80', bearBot: '#ff1744', roundedCandles: true,
        accent: '#58a6ff', footerBg: '#080b10', stripBg: '#090c11', cvdBg: '#05070a',
        domBg: '#080b10', crosshair: '#8b949e', tagBg: '#1f6feb', tooltipBg: 'rgba(13,17,23,0.97)'
      }
    }
  };

  const STYLE_LABELS = {
    auto: 'Auto FP',
    footprint: 'Bid × Ask',
    delta: 'Delta',
    volume: 'Volume',
    clusters: 'Clusters',
    candles: 'Candles'
  };

  const loadSavedTheme = () => {
    try {
      const t = localStorage.getItem('ofb_theme_v2');
      if (t && THEMES[t]) return t;
    } catch {}
    return 'voltrex-aurora';
  };

  const loadSavedBullBear = () => {
    try {
      const raw = JSON.parse(localStorage.getItem('ofb_bullBearColors_v1') || 'null');
      if (raw && typeof raw.bull === 'string' && typeof raw.bear === 'string') {
        return { bull: raw.bull, bear: raw.bear };
      }
    } catch {}
    return null;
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
    customIndicators: loadSavedCustomIndicators(),
    savedWorkspace: loadSavedWorkspace(),
    chartSignals: loadChartSignals(),
    chartSignalMatches: {},
    customFills: [],
    manualTrades: [],
    ledgerSource: 'all',
    presets: [],
    signalLab: null,
    playTimer: null,
    autoApplyTimer: null,
    selectedBarIdx: 0,
    appMode: 'backtest',
    l2Enabled: true,
    activeLabNav: null,
    theme: loadSavedTheme(),
    customBullBear: loadSavedBullBear(),
    rightDrawerPane: 'indicators',
    rightDrawerOpen: false,
    rightDrawerPinned: false,
    legendRowsCollapsed: false,
    priceAlerts: [],
    lastCheckedAlertIdx: -1
  };

  const chart = new window.BrainFootprintChart($('brainCanvas'), {
    onFrameChange: (idx, frame) => {
      const prevFrame = state.session?.frames?.[state.lastCheckedAlertIdx];
      state.selectedBarIdx = idx;
      updateScrubberUI(idx);
      updateHudAndOhlc(frame);
      updateBottomDock(frame);
      renderChartLegend(frame);
      if (idx !== state.lastCheckedAlertIdx && frame) {
        checkPriceAlerts(prevFrame, frame);
        state.lastCheckedAlertIdx = idx;
      }
    },
    onHoverBar: (idx, frame) => {
      updateHudAndOhlc(frame);
      renderChartLegend(frame);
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
      openRightDrawer('indicators');
      if (!state.configuredIndicators.includes(indId)) state.configuredIndicators.push(indId);
      selectConfiguredIndicator(indId);
      setTimeout(() => chart.requestDraw(), 30);
    },
    onRemoveIndicator: layerName => {
      const item = INDICATOR_CATALOG.find(x => x.layer === layerName);
      if (item) removeConfiguredIndicator(item.id);
      else setLayerEnabled(layerName, false);
    },
    onDrawingStateChange: uiState => {
      renderDrawingRail(uiState);
      renderDrawingStyleBar(uiState);
      renderObjectTree();
    },
    onEditDrawingText: (drawing, pos) => {
      openInlineTextEditor(drawing, pos);
    },
    onContextMenu: ctx => {
      openChartContextMenu(ctx);
    },
    onReplayCut: (idx, frame) => {
      handleReplayCut(idx, frame);
    },
    onAvwapAnchorPick: (uid, idx, frame) => {
      handleAvwapAnchorPick(uid, idx, frame);
    }
  });
  window.brainChart = chart;

  function showToast(message, kind = 'info') {
    const stack = $('toastStack');
    if (!stack) return;
    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    el.textContent = String(message || '');
    stack.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 180ms ease';
      setTimeout(() => el.remove(), 200);
    }, 3000);
  }

  function setStatus(text, kind = 'ok') {
    const t = $('engineStatusText');
    if (t) t.textContent = text;
    const dot = $('engineStatus')?.querySelector('.dot');
    if (dot) dot.className = 'dot ' + kind;
  }

  async function api(url, opts = {}) {
    const res = await (window.ofbFetch || fetch)(url, {
      headers: { 'Content-Type': 'application/json' },
      ...opts
    });
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      throw new Error(`Invalid JSON from ${url} (HTTP ${res.status})`);
    }
    if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
    return data;
  }

  function setChartStyleUI(style) {
    const s = STYLE_LABELS[style] ? style : 'auto';
    document.querySelectorAll('[data-style]').forEach(b => b.classList.toggle('active', b.dataset.style === s));
    const lbl = $('styleMenuLabel');
    if (lbl) lbl.textContent = STYLE_LABELS[s];
    chart.setChartStyle(s);
  }

  function saveWorkspaceDefault() {
    const payload = {
      theme: state.theme,
      themeVersion: 2,
      customBullBear: state.customBullBear ? { ...state.customBullBear } : null,
      fpHeatmapPalette: chart.visualOpts.fpHeatmapPalette || 'bookmap',
      fpHeatmapOpacity: chart.visualOpts.fpHeatmapOpacity ?? 0.85,
      heatmapConfig: {
        l2Enabled: Boolean(chart.layers.liveDepthShading),
        scaleMode: chart.visualOpts.hmScaleMode || 'auto',
        upperCutoff: chart.visualOpts.hmUpperCutoff ?? 45,
        upperPct: chart.visualOpts.hmUpperPct ?? 96,
        lowerCutoffPct: chart.visualOpts.hmLowerCutoffPct ?? 22,
        contrast: chart.visualOpts.hmContrast ?? 1.35,
        tickGroup: chart.visualOpts.hmTickGroup ?? 0
      },
      chartStyle: chart.chartStyle || 'auto',
      layers: { ...chart.layers },
      configuredIndicators: [...state.configuredIndicators],
      l2Enabled: Boolean(state.l2Enabled),
      rightDrawerPinned: Boolean(state.rightDrawerPinned),
      legendRowsCollapsed: Boolean(state.legendRowsCollapsed),
      cvdPanelHeight: chart.cvdPanelHeight,
      stripHeight: chart.stripHeight,
      modifiedSettings: { ...state.modifiedSettings },
      cvdModifiedSettings: { ...state.cvdModifiedSettings }
    };
    state.savedWorkspace = payload;
    try {
      localStorage.setItem('ofb_savedWorkspace_v1', JSON.stringify(payload));
      localStorage.setItem('ofb_configuredIndicators', JSON.stringify(payload.configuredIndicators));
      localStorage.setItem('ofb_theme_v2', state.theme);
      persistFpHeatmapPrefs();
      if (payload.customBullBear) {
        localStorage.setItem('ofb_bullBearColors_v1', JSON.stringify(payload.customBullBear));
      } else {
        localStorage.removeItem('ofb_bullBearColors_v1');
      }
    } catch {}
    const btn = $('btnSaveWorkspace');
    if (btn) {
      btn.classList.add('active');
      setTimeout(() => btn.classList.remove('active'), 1400);
    }
    showToast('Workspace theme, colors, layers & settings saved', 'ok');
    setStatus('Workspace saved', 'ok');
  }

  function applySavedWorkspaceUI() {
    const sw = state.savedWorkspace;
    // Full-bleed default: keep floating HUD off on fresh workspaces unless explicitly saved on
    chart.layers.hud = false;
    $('brainHud')?.classList.add('hidden');

    if (sw?.customBullBear?.bull && sw?.customBullBear?.bear && !state.customBullBear) {
      state.customBullBear = { bull: sw.customBullBear.bull, bear: sw.customBullBear.bear };
    }

    if (sw?.themeVersion >= 2 && sw?.theme && THEMES[sw.theme]) {
      applyTheme(sw.theme, false);
    } else {
      applyTheme(state.theme, false);
    }
    try {
      const savedHeat = JSON.parse(localStorage.getItem('ofb_fpHeatmap_v1') || 'null');
      if (savedHeat && typeof savedHeat === 'object') {
        chart.setHeatmapOptions(savedHeat);
        if (typeof savedHeat.enabled === 'boolean') chart.setLayer('fpHeatmap', savedHeat.enabled);
        if (typeof savedHeat.l2Enabled === 'boolean') chart.setLayer('liveDepthShading', savedHeat.l2Enabled);
      }
    } catch {}
    if (sw?.fpHeatmapPalette) {
      chart.setFootprintHeatmapPalette(sw.fpHeatmapPalette);
    }
    if (Number.isFinite(Number(sw?.fpHeatmapOpacity))) {
      chart.setFootprintHeatmapOpacity(Number(sw.fpHeatmapOpacity));
    }
    if (sw?.heatmapConfig && typeof sw.heatmapConfig === 'object') {
      chart.setHeatmapOptions(sw.heatmapConfig);
      if (typeof sw.heatmapConfig.l2Enabled === 'boolean') {
        chart.setLayer('liveDepthShading', sw.heatmapConfig.l2Enabled);
      }
    }
    try {
      const savedMtf = JSON.parse(localStorage.getItem('ofb_mtfProfileOpts_v1') || 'null');
      if (savedMtf && typeof savedMtf === 'object') {
        chart.setMtfProfileOpts(savedMtf);
      }
    } catch {}
    if (!sw) {
      syncFpHeatmapUI();
      syncMtfProfilesUI();
      return;
    }

    if (sw.chartStyle) {
      setChartStyleUI(sw.chartStyle);
    }
    if (sw.layers && typeof sw.layers === 'object') {
      Object.entries(sw.layers).forEach(([k, v]) => {
        chart.setLayer(k, Boolean(v));
      });
      syncLayersMenuUI();
    }
    syncFpHeatmapUI();
    syncMtfProfilesUI();
    if (typeof sw.rightDrawerPinned === 'boolean') {
      state.rightDrawerPinned = sw.rightDrawerPinned;
      $('rightSideDrawer')?.classList.toggle('pinned', sw.rightDrawerPinned);
      $('btnPinRightDrawer')?.classList.toggle('active', sw.rightDrawerPinned);
    }
    if (typeof sw.legendRowsCollapsed === 'boolean') {
      state.legendRowsCollapsed = sw.legendRowsCollapsed;
      $('chartLegendRows')?.classList.toggle('collapsed', sw.legendRowsCollapsed);
      if ($('btnToggleLegendRows')) $('btnToggleLegendRows').textContent = sw.legendRowsCollapsed ? '▸' : '▾';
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
    renderChartLegend();
  }

  // ==================== INITIALIZATION ====================
  async function init() {
    document.body.classList.add('mode-backtest');
    setStatus('Loading...', 'busy');
    initThemeSystem();
    bindGlobalEvents();
    initLayersMenu();
    initDrawingToolbar();
    initRightRailAndDrawer();
    initChartLegend();
    initReplayDock();
    initPriceAlerts();
    initContextMenu();
    initCommandPalette();
    initLegendGuideModal();
    initIndicatorsModal();
    makeHudDraggable();
    applySavedWorkspaceUI();
    syncLayersMenuUI();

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
        const def = state.sessions[state.sessions.length - 1].date;
        $('selSession').value = def;
        await loadSession(def);
      } else {
        setStatus('No sessions — import data', 'err');
      }
      if (window.OFB_REMOTE_FALLBACK_REASON) {
        showToast(window.OFB_REMOTE_FALLBACK_REASON, 'warn');
      }
      initLiveStream();
      loadSignalLab().catch(() => {});
    } catch (err) {
      setStatus('Init error', 'err');
      showToast('Init error: ' + err.message, 'err');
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
        });
      }
      syncLayersMenuUI();
      chart.setSession(session, opts);
      state.session = chart.session || session;
      syncPriorSessionContext(date);
      syncMtfProfilesUI();
      state.manualTrades = loadManualTrades(date);
      loadPriceAlertsForSession(date);
      const total = state.session?.frames?.length || 0;
      $('barScrubber').max = Math.max(0, total - 1);
      const startIdx = Math.max(0, total - 1);
      $('barScrubber').value = startIdx;
      state.selectedBarIdx = startIdx;
      state.lastCheckedAlertIdx = startIdx;
      updateScrubberUI(startIdx);
      if (total) {
        updateHudAndOhlc(state.session.frames[startIdx]);
        updateBottomDock(state.session.frames[startIdx]);
        renderChartLegend(state.session.frames[startIdx]);
      }
      updateSessionStatsUI(state.session);
      renderTradeLedger(state.session);
      renderObjectTree();
      renderPriceAlertsUI();
      syncCustomChartSignals(false);
      syncChartTimeframeUI();
      setStatus(`Ready · ${date}`, 'ok');
    } catch (err) {
      setStatus('Error', 'err');
      showToast('Session load error: ' + err.message, 'err');
    }
  }

  function updateSessionStatsUI(session) {
    if (!session) return;
    const fills = getCombinedFills(session, 'all');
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
    const badge = $('quickTradeCount');
    if (badge) {
      badge.textContent = String(fills.length);
      badge.classList.toggle('hidden', fills.length === 0);
    }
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
        <span id="hudBullPct" style="color:var(--bull)">50%</span>
        <div class="hud-pbar"><div id="hudPbarFill" class="hud-pbar-bull" style="width:50%"></div></div>
        <span id="hudBearPct" style="color:var(--bear)">50%</span>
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
    const dc = delta >= 0 ? 'var(--bull)' : 'var(--bear)';
    const mtfHits = frame.mtfContext
      ? [...(frame.mtfContext.bullHits || []).map(x => `+${x}`), ...(frame.mtfContext.bearHits || []).map(x => `-${x}`)].slice(0, 3)
      : [];
    $('chartOhlc').innerHTML =
      `<b>${chart.fmtTime(t)}</b> · #${frame.barIndex} · ` +
      `O <b>${o.toFixed(2)}</b> H <b>${h.toFixed(2)}</b> L <b>${l.toFixed(2)}</b> C <b>${c.toFixed(2)}</b> · ` +
      `Vol <b>${vol}</b> · Δ <b style="color:${dc}">${delta >= 0 ? '+' : ''}${delta}</b> · ` +
      `CVD <b>${frame.cumulativeDelta ?? 0}</b>` +
      (frame.tapeFast ? ` · <span style="color:var(--warn)">FAST ${frame.tapeRatio?.toFixed(1) || ''}x</span>` : '') +
      (mtfHits.length ? ` · <span style="color:#818cf8">MTF ${esc(mtfHits.join(' '))}</span>` : '');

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
    algoEl.style.color = algoTxt.includes('BUYING') ? 'var(--bull)' : algoTxt.includes('SELLING') ? 'var(--bear)' : '';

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
              <td style="color:var(--bear)">${bid}</td>
              <td style="color:var(--bull)">${ask}</td>
              <td style="color:${d >= 0 ? 'var(--bull)' : 'var(--bear)'}">${d >= 0 ? '+' : ''}${d}</td>
              <td>${tot}</td>
              <td class="muted">${un}</td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
    `;

    // 3. Quick Trades List (Engine + Manual Logged Setups)
    const fills = getCombinedFills(state.session, 'all');
    $('quickTradeCount').textContent = String(fills.length);
    $('dock-quicktrades').innerHTML = fills.length ? `
      <table class="nt-table">
        <thead><tr><th>Time</th><th>Src</th><th>Side</th><th>Signal</th><th>Entry</th><th>Exit</th><th>Outcome</th><th>Net Pts</th></tr></thead>
        <tbody>
          ${fills.map((fl, idx) => {
            const side = fl.side ?? fl.direction ?? 0;
            const entry = fl.entryPrice ?? fl.entry ?? 0;
            const exit = fl.exitPrice ?? fl.exit ?? 0;
            const isMan = fl.source === 'manual';
            return `
            <tr data-fill-idx="${idx}">
              <td>${chart.fmtTime(fl.signalTime)}</td>
              <td><span class="ledger-src-tag ${isMan ? 'manual' : ''}">${isMan ? 'MANUAL' : 'ENGINE'}</span></td>
              <td><span class="pill ${side > 0 ? 'bull' : 'bear'}">${side > 0 ? 'LONG' : 'SHORT'}</span></td>
              <td>${esc(fl.name || fl.rule || fl.type || 'Agreement')}</td>
              <td>${Number(entry).toFixed(2)}</td>
              <td>${Number(exit).toFixed(2)}</td>
              <td>${esc(fl.outcome)}</td>
              <td style="color:${fl.net >= 0 ? 'var(--bull)' : 'var(--bear)'};font-weight:600">${fl.net >= 0 ? '+' : ''}${Number(fl.net).toFixed(2)}</td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
    ` : '<div class="muted">No simulated or manual trades in this session.</div>';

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
    if (fill.source === 'manual' && fill.drawingId && chart.drawings) {
      chart.drawings.selectAndFocus(fill.drawingId);
      return;
    }
    const frames = state.session?.frames || [];
    const idx = (fill.barIndex != null && chart.barToLocal?.has(fill.barIndex))
      ? chart.barToLocal.get(fill.barIndex)
      : (fill.localIndex != null && frames[fill.localIndex]?.bar?.[0] === fill.signalTime
        ? fill.localIndex
        : chart._findBarAtTime(fill.signalTime));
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

  // ==================== GRANULAR LAYERS MENU (ALL SIGNALS & PLOTS) ====================
  const LAYER_SECTIONS = [
    {
      id: 'signals',
      title: 'Signals & Markers',
      items: [
        { key: 'agreementStars', label: 'Agreement Stars', tag: '★', color: '#ffdc4b' },
        { key: 'deferredSignals', label: 'Deferred Confirmations', tag: 'DEF', color: '#ffe082' },
        { key: 'tradeBrackets', label: 'Trade Brackets (SL / TP)', tag: 'TP/SL', color: '#56dec3' },
        { key: 'bosChoch', label: 'BOS / CHoCH Structure', tag: 'BOS', color: '#2ae888' },
        { key: 'zoneReactions', label: 'Zone Reactions', tag: 'RXN', color: '#8ecae6' },
        { key: 'stopRuns', label: 'Stop Run Signals', tag: 'STOP', color: '#ffdc4b' },
        { key: 'retest50Signals', label: '50% Retest Entry Signals', tag: '50% IN', color: '#6c9fff' },
        { key: 'sweeps', label: 'Liquidity Sweeps', tag: '⚡', color: '#e9c46a' },
        { key: 'aggSweeps', label: 'Aggressive Sweep Chevrons', tag: '⌃⌃', color: '#ff9f1c' },
        { key: 'earlyAbsorption', label: 'Early Absorption Diamonds', tag: '◆', color: '#2ae888' },
        { key: 'heavyAbsorption', label: 'ATAS Heavy Absorption Bubbles', tag: '●VOL', color: '#ff4500' },
        { key: 'effortSignals', label: 'Deep Effort Signal Pills', tag: 'EFF', color: '#45e4a8' },
        { key: 'effortCvdDots', label: 'Deep Effort CVD Dots', tag: '•CVD', color: '#ffd700' },
        { key: 'analyticalArrows', label: 'Analytical Direction Arrows', tag: '▲▼', color: '#61e0bf' },
        { key: 'icebergs', label: 'Iceberg Order Signals', tag: '❄ ICE', color: '#b088f3' },
        { key: 'heatmapWalls', label: 'Heatmap Wall Absorb / Pull', tag: '▣ WALL', color: '#b388eb' },
        { key: 'zoneMilestones', label: 'Zone Touch & Hold Milestones', tag: '○●', color: '#2ad8ff' },
        { key: 'deepEffortEvents', label: 'Deep Effort Draw Markers', tag: '•▲T', color: '#c9a7ff' },
        { key: 'cvdPriceDots', label: 'CVD Divergence Price Dots', tag: '•DIV', color: '#32cd32' },
        { key: 'customSignals', label: 'Custom Chart Signals', tag: '✨', color: '#00f5d4' }
      ]
    },
    {
      id: 'zones',
      title: 'Zones & HVN',
      items: [
        { key: 'stackZones', label: 'Stacked Imbalance Zones', tag: 'STACK', color: '#18bcbb' },
        { key: 'effortZones', label: 'Deep Effort Zones', tag: 'EFF', color: '#b088f3' },
        { key: 'absorptionZones', label: 'Persistent Absorption Zones', tag: 'ABS', color: '#2deb91' },
        { key: 'retest50Zones', label: 'Auto 50% Retest Zones', tag: '50%', color: '#5fd7ff' },
        { key: 'hvnBands', label: 'ATAS HVN Bands', tag: 'HVN', color: '#ffa500' },
        { key: 'hvnHistograms', label: 'ATAS HVN Histograms', tag: 'HIST', color: '#6495ed' }
      ]
    },
    {
      id: 'levels',
      title: 'Profiles, Levels & Curves',
      items: [
        { key: 'volumeProfile', label: 'Session Volume Profile', tag: 'VP', color: '#5c9bdc' },
        { key: 'deltaProfile', label: 'Session Delta Profile', tag: 'ΔP', color: '#49cba2' },
        { key: 'virginPocs', label: 'Virgin & Historical POCs', tag: 'vPOC', color: '#ffd166' },
        { key: 'devPoc', label: 'Developing POC Curve', tag: 'dPOC', color: '#ffd166' },
        { key: 'devValueArea', label: 'Developing VAH / VAL', tag: 'VA', color: '#8ecae6' },
        { key: 'sessionVwap', label: 'Session VWAP', tag: 'VWAP', color: '#4ed273' },
        { key: 'ema', label: 'Deep Effort EMA20', tag: 'EMA20', color: '#4ed273' },
        { key: 'stopProfile', label: 'Stop Profile Histogram', tag: 'S+/S-', color: '#ffd241' }
      ]
    },
    {
      id: 'footprint',
      title: 'Footprint, Tape & Depth',
      items: [
        { key: 'footprint', label: 'Footprint Bid × Ask Clusters', tag: 'FP', color: '#26c6a0' },
        { key: 'fpHeatmap', label: 'Volume Heatmap Liquidity Overlay', tag: 'HEAT', color: '#f97316' },
        { key: 'imbalance', label: 'Diagonal Bid / Ask Imbalances', tag: 'IMB', color: '#2ea0ff' },
        { key: 'tapeGlow', label: 'Fast Tape Radial Glow', tag: 'TAPE', color: '#ffb83e' },
        { key: 'phaseMarkers', label: 'Session Phase Dividers', tag: 'PHASE', color: '#8aa4c0' },
        { key: 'dom', label: 'Live L2 DOM Ladder', tag: 'DOM', color: '#4bffc3' },
        { key: 'liveDepthShading', label: 'Live L2 Depth Heatmap', tag: 'L2 HM', color: '#f97316' }
      ]
    },
    {
      id: 'panels',
      title: 'Panels, HUD & Drawings',
      items: [
        { key: 'deltaFooter', label: 'Footprint Delta / Vol Footer', tag: 'Δ/V', color: '#66e3c2' },
        { key: 'strip', label: '7-Row Brain Direction Strip', tag: 'STRIP', color: '#5fa8ff' },
        { key: 'cvdPanel', label: 'CVD Divergence Sub-Panel', tag: 'CVD', color: '#32cd32' },
        { key: 'hud', label: 'Floating Brain HUD', tag: 'HUD', color: '#84bfff' },
        { key: 'drawings', label: 'User Chart Drawings', tag: 'DRAW', color: '#ffd166' }
      ]
    }
  ];

  const ALL_LAYER_KEYS = LAYER_SECTIONS.flatMap(sec => sec.items.map(it => it.key));
  const CLEAN_PRICE_KEYS = new Set(['footprint', 'imbalance', 'sessionVwap', 'devPoc', 'virginPocs', 'deltaFooter', 'hud', 'drawings']);

  function syncLayersMenuUI() {
    const body = $('layersMenuBody');
    if (body) {
      body.querySelectorAll('input[data-layer]').forEach(chk => {
        chk.checked = Boolean(chart.layers[chk.dataset.layer]);
      });
      for (const sec of LAYER_SECTIONS) {
        const cntEl = body.querySelector(`[data-sec-count="${sec.id}"]`);
        if (!cntEl) continue;
        const on = sec.items.reduce((acc, it) => acc + (chart.layers[it.key] ? 1 : 0), 0);
        cntEl.textContent = `${on}/${sec.items.length}`;
      }
    }
    const badge = $('layersCount');
    if (badge) {
      const total = ALL_LAYER_KEYS.length;
      const active = ALL_LAYER_KEYS.reduce((acc, k) => acc + (chart.layers[k] ? 1 : 0), 0);
      badge.textContent = `${active}/${total}`;
    }
    $('brainHud')?.classList.toggle('hidden', !chart.layers.hud);
    $('btnToggleHudCard')?.classList.toggle('active', Boolean(chart.layers.hud));
    syncFpHeatmapUI();
    renderChartLegend();
  }

  function applyLayersFilter(query) {
    const body = $('layersMenuBody');
    if (!body) return;
    const q = String(query || '').trim().toLowerCase();
    let visibleItems = 0;
    body.querySelectorAll('.layers-section').forEach(secEl => {
      let secMatches = 0;
      secEl.querySelectorAll('label.layers-item').forEach(rowEl => {
        const hay = rowEl.dataset.search || '';
        const match = !q || hay.includes(q);
        rowEl.style.display = match ? '' : 'none';
        if (match) { secMatches++; visibleItems++; }
      });
      secEl.style.display = secMatches > 0 ? '' : 'none';
    });
    let emptyEl = body.querySelector('.layers-empty');
    if (!visibleItems) {
      if (!emptyEl) {
        emptyEl = document.createElement('div');
        emptyEl.className = 'layers-empty';
        emptyEl.textContent = 'No matching signals or plots';
        body.appendChild(emptyEl);
      }
      emptyEl.style.display = '';
    } else if (emptyEl) {
      emptyEl.style.display = 'none';
    }
  }

  function setMultipleLayers(keys, enabled) {
    for (const k of keys) {
      chart.setLayer(k, enabled);
    }
    syncLayersMenuUI();
    renderConfiguredIndicators();
  }

  function initLayersMenu() {
    const body = $('layersMenuBody');
    if (!body) return;
    body.innerHTML = '';

    for (const sec of LAYER_SECTIONS) {
      const secEl = document.createElement('div');
      secEl.className = 'layers-section';
      secEl.dataset.secId = sec.id;

      const hdr = document.createElement('div');
      hdr.className = 'layers-sec-hdr';
      hdr.innerHTML =
        `<span class="layers-sec-title">${sec.title} <span class="layers-sec-cnt" data-sec-count="${sec.id}"></span></span>` +
        `<span class="layers-sec-actions">` +
          `<button type="button" class="layers-sec-btn" data-sec-all="${sec.id}">All</button>` +
          `<button type="button" class="layers-sec-btn" data-sec-off="${sec.id}">Off</button>` +
        `</span>`;
      secEl.appendChild(hdr);

      for (const it of sec.items) {
        const lbl = document.createElement('label');
        lbl.className = 'layers-item';
        lbl.dataset.search = `${it.label} ${it.tag} ${it.key} ${sec.title}`.toLowerCase();

        const chk = document.createElement('input');
        chk.type = 'checkbox';
        chk.dataset.layer = it.key;
        chk.checked = Boolean(chart.layers[it.key]);
        chk.addEventListener('change', () => {
          chart.setLayer(it.key, chk.checked);
          syncLayersMenuUI();
          renderConfiguredIndicators();
        });

        const dot = document.createElement('span');
        dot.className = 'layer-dot';
        dot.style.background = it.color;

        const name = document.createElement('span');
        name.className = 'layer-name';
        name.textContent = it.label;

        const tag = document.createElement('span');
        tag.className = 'layer-tag';
        tag.textContent = it.tag;

        lbl.append(chk, dot, name, tag);
        secEl.appendChild(lbl);
      }

      hdr.querySelector(`[data-sec-all="${sec.id}"]`)?.addEventListener('click', e => {
        e.stopPropagation();
        setMultipleLayers(sec.items.map(x => x.key), true);
      });
      hdr.querySelector(`[data-sec-off="${sec.id}"]`)?.addEventListener('click', e => {
        e.stopPropagation();
        setMultipleLayers(sec.items.map(x => x.key), false);
      });

      body.appendChild(secEl);
    }

    $('layersSearch')?.addEventListener('input', e => applyLayersFilter(e.target.value));
    $('btnLayersAll')?.addEventListener('click', e => {
      e.stopPropagation();
      setMultipleLayers(ALL_LAYER_KEYS, true);
    });
    $('btnLayersNone')?.addEventListener('click', e => {
      e.stopPropagation();
      setMultipleLayers(ALL_LAYER_KEYS, false);
    });
    $('btnLayersClean')?.addEventListener('click', e => {
      e.stopPropagation();
      for (const k of ALL_LAYER_KEYS) {
        chart.setLayer(k, CLEAN_PRICE_KEYS.has(k));
      }
      syncLayersMenuUI();
      renderConfiguredIndicators();
    });

    syncLayersMenuUI();
  }

  function setLayerEnabled(layerName, enabled) {
    if (!layerName) return;
    chart.setLayer(layerName, enabled);
    syncLayersMenuUI();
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
        syncLayersMenuUI();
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
        syncLayersMenuUI();
        renderConfiguredIndicators();
      } else if (spec.kind === 'optBool') {
        chart.setVisualOpt(spec.key, String(newVal).toLowerCase() === 'true');
        syncLayersMenuUI();
      } else if (spec.kind === 'optNum') {
        chart.setVisualOpt(spec.key, Number(newVal));
      } else if (spec.kind === 'hudCorner') {
        applyHudCorner(newVal);
      } else if (spec.kind === 'hudSession') {
        const show = String(newVal).toLowerCase() === 'true';
        chart.setVisualOpt(spec.key, show);
        syncLayersMenuUI();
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
      const res = await (window.ofbFetch || fetch)('/api/recalculate', {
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
      chart.syncVisualOptsFromSettings(merged);
      chart.syncCvdVisualOpts(state.cvdModifiedSettings);
      syncLayersMenuUI();
      chart.setSession(data.session, { preservePosition: true });
      state.session = chart.session || data.session;
      syncMtfProfilesUI();
      updateSessionStatsUI(state.session);
      renderTradeLedger(state.session);
      const viewFrames = state.session?.frames || [];
      const targetBar = isLive ? viewFrames.length - 1 : Math.min(state.selectedBarIdx, viewFrames.length - 1);
      if (viewFrames[targetBar]) {
        updateHudAndOhlc(viewFrames[targetBar]);
        updateBottomDock(viewFrames[targetBar]);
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
      setStatus('Recalc failed', 'err');
      showToast('Recalculation error: ' + err.message, 'err');
    } finally {
      if (mySeq === recalcSeq) $('recalcOverlay').classList.add('hidden');
    }
  }

  const MANUAL_TRADES_PREFIX = 'ofb_manualTrades_v1::';

  function getSessionStorageKey() {
    return state.session?.date || state.currentDate || 'LIVE';
  }

  function loadManualTrades(dateKey) {
    if (!dateKey) return [];
    try {
      const raw = JSON.parse(localStorage.getItem(MANUAL_TRADES_PREFIX + dateKey) || '[]');
      return Array.isArray(raw) ? raw : [];
    } catch { return []; }
  }

  function saveManualTrades(dateKey, list) {
    if (!dateKey) return;
    try {
      localStorage.setItem(MANUAL_TRADES_PREFIX + dateKey, JSON.stringify(list));
    } catch {}
  }

  function logManualTradeFromDrawing(drawing) {
    if (!chart.drawings || !drawing) return;
    const trade = chart.drawings.buildLedgerTrade(drawing);
    if (!trade) return;
    const key = getSessionStorageKey();
    const list = [...state.manualTrades];
    const existingIdx = list.findIndex(t => t.id === trade.id || (trade.drawingId && t.drawingId === trade.drawingId));
    if (existingIdx >= 0) list[existingIdx] = trade;
    else list.push(trade);
    list.sort((a, b) => (a.signalTime || 0) - (b.signalTime || 0));
    state.manualTrades = list;
    saveManualTrades(key, list);
    updateSessionStatsUI(state.session);
    renderTradeLedger(state.session);
    if (state.session?.frames?.[state.selectedBarIdx]) {
      updateBottomDock(state.session.frames[state.selectedBarIdx]);
    }
    renderDrawingStyleBar(chart.drawings.getUIState());
    chart.requestDraw();
    const sign = trade.net >= 0 ? '+' : '';
    const dSign = trade.netDollars >= 0 ? '+' : '-';
    setStatus(`Logged ${trade.name} · ${trade.outcome} ${sign}${trade.net.toFixed(2)} pts (${dSign}$${Math.abs(trade.netDollars).toFixed(0)})`, 'ok');
  }

  function deleteManualTrade(tradeId) {
    const key = getSessionStorageKey();
    state.manualTrades = state.manualTrades.filter(t => t.id !== tradeId);
    saveManualTrades(key, state.manualTrades);
    if (chart.drawings) {
      for (const d of chart.drawings.drawings) {
        if (d.trade?.loggedTradeId === tradeId) {
          d.trade.loggedTradeId = null;
          chart.drawings._saveSessionDrawings?.();
        }
      }
      renderDrawingStyleBar(chart.drawings.getUIState());
      chart.requestDraw();
    }
    updateSessionStatsUI(state.session);
    renderTradeLedger(state.session);
    if (state.session?.frames?.[state.selectedBarIdx]) {
      updateBottomDock(state.session.frames[state.selectedBarIdx]);
    }
  }

  function getActiveFills(session) {
    const hasActiveCustom = state.chartSignals.some(x => x.enabled !== false);
    return hasActiveCustom ? (state.customFills || []) : (session?.fills || []);
  }

  function getCombinedFills(session, filter = 'all') {
    const engineFills = getActiveFills(session);
    const manualFills = state.manualTrades || [];
    if (filter === 'engine') return engineFills;
    if (filter === 'manual') return manualFills;
    return [...engineFills, ...manualFills].sort((a, b) => (a.signalTime || 0) - (b.signalTime || 0));
  }

  // ==================== TRADE LEDGER ====================
  function renderTradeLedger(session) {
    const manualCountEl = $('ledgerManualCount');
    if (manualCountEl) manualCountEl.textContent = String((state.manualTrades || []).length);

    const fills = getCombinedFills(session, state.ledgerSource || 'all');
    const wins = fills.filter(f => f.net > 0);
    const losses = fills.filter(f => f.net <= 0);
    const grossWin = wins.reduce((a, f) => a + f.net, 0);
    const grossLoss = Math.abs(losses.reduce((a, f) => a + f.net, 0));
    const net = grossWin - grossLoss;
    const netDollars = fills.reduce((a, f) => a + (Number.isFinite(f.netDollars) ? f.netDollars : (Number(f.net) || 0) * 20), 0);
    const pf = grossLoss > 0 ? (grossWin / grossLoss).toFixed(2) : (grossWin > 0 ? '∞' : '0.00');
    const wr = fills.length ? ((wins.length / fills.length) * 100).toFixed(1) : '0.0';

    $('tradeKpis').innerHTML = `
      <div class="kpi-box"><div class="k">Trades</div><div class="v">${fills.length}</div></div>
      <div class="kpi-box"><div class="k">Win Rate</div><div class="v">${wr}%</div></div>
      <div class="kpi-box"><div class="k">Profit Factor</div><div class="v">${pf}</div></div>
      <div class="kpi-box"><div class="k">Net Points</div><div class="v" style="color:${net >= 0 ? 'var(--bull)' : 'var(--bear)'}">${net >= 0 ? '+' : ''}${net.toFixed(2)}</div></div>
      <div class="kpi-box"><div class="k">Est. Net $</div><div class="v" style="color:${netDollars >= 0 ? 'var(--bull)' : 'var(--bear)'}">${netDollars >= 0 ? '+' : '-'}$${Math.abs(netDollars).toLocaleString('en-US', { maximumFractionDigits: 0 })}</div></div>
    `;

    $('tradeLedgerWrap').innerHTML = fills.length ? `
      <table class="nt-table">
        <thead>
          <tr><th>#</th><th>Time</th><th>Source</th><th>Side</th><th>Signal Rule</th><th>Entry</th><th>SL</th><th>TP</th><th>Exit</th><th>Outcome</th><th>MFE</th><th>MAE</th><th>Net Pts</th><th>Net $</th><th>Trace ID</th><th></th></tr>
        </thead>
        <tbody>
          ${fills.map((fl, i) => {
            const side = fl.side ?? fl.direction ?? 0;
            const entry = fl.entryPrice ?? fl.entry ?? 0;
            const stop = fl.stopPrice ?? fl.stop ?? 0;
            const target = fl.targetPrice ?? fl.target ?? 0;
            const exit = fl.exitPrice ?? fl.exit ?? 0;
            const outUp = String(fl.outcome || '').toUpperCase();
            const isMan = fl.source === 'manual';
            const dol = Number.isFinite(fl.netDollars) ? fl.netDollars : (Number(fl.net) || 0) * 20;
            return `
            <tr data-ledger-idx="${i}">
              <td>${i + 1}</td>
              <td>${chart.fmtTime(fl.signalTime)}</td>
              <td><span class="ledger-src-tag ${isMan ? 'manual' : ''}">${isMan ? 'MANUAL' : 'ENGINE'}</span></td>
              <td><span class="pill ${side > 0 ? 'bull' : 'bear'}">${side > 0 ? 'LONG' : 'SHORT'}</span></td>
              <td>${esc(fl.name || fl.rule || fl.type || 'Agreement')}</td>
              <td>${Number(entry).toFixed(2)}</td>
              <td>${Number(stop).toFixed(2)}</td>
              <td>${Number(target).toFixed(2)}</td>
              <td>${Number(exit).toFixed(2)}</td>
              <td><span class="pill ${outUp.includes('TARGET') || outUp === 'TP' ? 'bull' : outUp.includes('STOP') || outUp === 'SL' ? 'bear' : 'warn'}">${esc(fl.outcome)}</span></td>
              <td>+${Number(fl.mfe || 0).toFixed(2)}</td>
              <td>-${Number(fl.mae || 0).toFixed(2)}</td>
              <td style="color:${fl.net >= 0 ? 'var(--bull)' : 'var(--bear)'};font-weight:700">${fl.net >= 0 ? '+' : ''}${Number(fl.net).toFixed(2)}</td>
              <td style="color:${dol >= 0 ? 'var(--bull)' : 'var(--bear)'};font-weight:600">${dol >= 0 ? '+' : '-'}$${Math.abs(dol).toLocaleString('en-US', { maximumFractionDigits: 0 })}</td>
              <td class="muted">${esc(fl.traceId || '')}</td>
              <td>${isMan ? `<button type="button" class="ledger-del-btn" data-del-manual="${esc(fl.id)}" title="Remove manual trade">✕</button>` : ''}</td>
            </tr>
          `; }).join('')}
        </tbody>
      </table>
    ` : '<div class="muted" style="padding:14px">No trades in this filter. Draw a Long or Short Position on the chart and click "Log to Ledger" to record manual setups.</div>';

    $('tradeLedgerWrap').querySelectorAll('tr[data-ledger-idx]').forEach(tr => {
      tr.addEventListener('click', () => focusFillOnChart(fills[Number(tr.dataset.ledgerIdx)]));
    });
    $('tradeLedgerWrap').querySelectorAll('button[data-del-manual]').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        deleteManualTrade(btn.dataset.delManual);
      });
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
        : (trade.barIndex != null && chart.barToLocal?.has(trade.barIndex)
          ? chart.barToLocal.get(trade.barIndex)
          : frames.findIndex(f => f.barIndex === trade.barIndex));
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
    openRightDrawer('indicators');
    await syncCustomChartSignals(false);
    renderConfiguredIndicators();
    updatePropsHeader();
    renderPropertiesDrawer();
    const hits = (state.chartSignalMatches[newDef.id] || []).length;
    showToast(`Plotted "${newDef.label}" (${hits} hits)`, 'ok');
    setStatus(`Plotted "${newDef.label}"`, 'ok');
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
          targetIdx = chart.barToLocal?.has(s.barIndex)
            ? chart.barToLocal.get(s.barIndex)
            : frames.findIndex(f => f.barIndex === s.barIndex);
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
    document.body.classList.toggle('tab-not-chart', tabName !== 'chart');
    if (tabName === 'chart') chart.requestDraw();
    if (tabName === 'research') window.BrainResearchUI?.onShow?.();
  }

  // ==================== LIVE RITHMIC / SIMULATOR STREAMING ====================
  let liveStream = null;
  let liveSeedSession = null;

  function initLiveStream() {
    if (liveStream) liveStream.close();
    liveStream = window.ofbEventSource ? window.ofbEventSource('/api/live/stream') : new EventSource('/api/live/stream');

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
        if (state.appMode !== 'live') setAppMode('live');
        chart.setSession(merged, { preservePosition: false });
        state.session = chart.session || merged;
        if (data.dom !== undefined) chart.setDom(data.dom);
        const viewFrames = state.session?.frames || [];
        $('barScrubber').max = Math.max(0, viewFrames.length - 1);
        updateSessionStatsUI(state.session);
        const last = viewFrames[viewFrames.length - 1];
        if (last) { lastHudKey = ''; updateHudAndOhlc(last); }
        syncCustomChartSignals(false);
        syncChartTimeframeUI();
        setStatus(`Loaded ${merged.frames.length} live bars · Computing C# Brain...`, 'busy');
      } catch {}
    });

    liveStream.addEventListener('tick', e => {
      try {
        const data = JSON.parse(e.data);
        updateLiveTickerUI(data);
        if (state.appMode !== 'live') return;
        if (data.formingFrame) {
          if (!liveSeedSession) switchToLiveView();
          const prevForming = state.session?.frames?.at(-1);
          chart.updateLiveFormingFrame(data.formingFrame);
          state.session = chart.session || state.session;
          checkPriceAlerts(prevForming, chart.session?.frames?.at(-1) || data.formingFrame);
        }
        if (data.dom !== undefined) chart.setDom(data.dom);
        const viewFrames = state.session?.frames || [];
        const total = viewFrames.length || 1;
        const hoveringPast = chart.hoverLocalIdx != null && chart.hoverLocalIdx < total - 1;
        if (!hoveringPast) {
          const activeLast = viewFrames[viewFrames.length - 1];
          if (activeLast) {
            if (data.liveHud) activeLast.hud = { ...(activeLast.hud || {}), ...data.liveHud };
            updateHudAndOhlc(activeLast);
            renderChartLegend(activeLast);
          } else if (data.formingFrame) {
            updateHudAndOhlc(data.formingFrame);
            renderChartLegend(data.formingFrame);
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
        state.session = chart.session || state.session;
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
          mtfProfiles: data.mtfProfiles ?? liveSeedSession.mtfProfiles,
          mtfVpocs: data.mtfVpocs ?? liveSeedSession.mtfVpocs,
          cvdDraws: data.cvdDraws ?? liveSeedSession.cvdDraws,
          fills: data.fills ?? liveSeedSession.fills,
          stopProfile: [...(liveSeedSession.stopProfile || []), ...(data.stopProfileDelta || [])]
        };
        if (state.appMode !== 'live') return;

        const frames = state.session?.frames || [];
        const wasAtEnd = chart.replayIndex >= frames.length - 1 && chart.rightEdgeIndex >= frames.length - 2.5;
        chart.setSession(liveSeedSession, { preservePosition: frames.length > 1 });
        state.session = chart.session || liveSeedSession;
        const viewFrames = state.session?.frames || [];
        if (data.dom !== undefined) chart.setDom(data.dom);
        if (wasAtEnd && viewFrames.length) {
          chart.setReplayIndex(viewFrames.length - 1, true);
        }
        $('barScrubber').max = Math.max(0, viewFrames.length - 1);
        updateSessionStatsUI(state.session);
        renderTradeLedger(state.session);
        const last = viewFrames[viewFrames.length - 1];
        if (last && (chart.hoverLocalIdx == null || chart.hoverLocalIdx >= viewFrames.length - 1)) {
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
        if (state.appMode !== 'live') return;

        const frames = state.session?.frames || [];
        const wasAtEnd = chart.replayIndex >= frames.length - 1 && chart.rightEdgeIndex >= frames.length - 2.5;
        const hasHistory = frames.length > 1;
        chart.setSession(merged, { preservePosition: hasHistory });
        state.session = chart.session || merged;
        const viewFrames = state.session?.frames || [];
        if (data.dom !== undefined) chart.setDom(data.dom);
        if ((wasAtEnd || !hasHistory) && viewFrames.length) {
          chart.setReplayIndex(viewFrames.length - 1, true);
        }
        $('barScrubber').max = Math.max(0, viewFrames.length - 1);
        updateSessionStatsUI(state.session);
        renderTradeLedger(state.session);
        const last = viewFrames[viewFrames.length - 1];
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
      $('replayDock')?.classList.add('hidden');
      $('btnToggleReplay')?.classList.remove('active');
      chart.setReplayCutMode(false);
      $('btnReplayCut')?.classList.remove('active');
      if (liveSeedSession) {
        chart.setSession(liveSeedSession, { preservePosition: false });
        state.session = chart.session || liveSeedSession;
        state.manualTrades = loadManualTrades(liveSeedSession.date || 'LIVE');
        loadPriceAlertsForSession(liveSeedSession.date || 'LIVE');
        updateSessionStatsUI(state.session);
        renderTradeLedger(state.session);
        renderObjectTree();
        renderPriceAlertsUI();
        const last = state.session?.frames?.at(-1);
        if (last) { updateHudAndOhlc(last); updateBottomDock(last); renderChartLegend(last); }
        syncCustomChartSignals(false);
      } else {
        switchToLiveView();
      }
      syncChartTimeframeUI();
    } else {
      chart.setDom(null);
      if (state.currentDate && !opts.skipLoad) loadSession(state.currentDate);
      else syncChartTimeframeUI();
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
    chart.setSession(liveSeedSession, { preservePosition: false });
    state.session = chart.session || liveSeedSession;
    state.manualTrades = loadManualTrades(liveSeedSession.date || 'LIVE');
    loadPriceAlertsForSession(liveSeedSession.date || 'LIVE');
    updateSessionStatsUI(state.session);
    renderTradeLedger(state.session);
    renderObjectTree();
    renderPriceAlertsUI();
    syncChartTimeframeUI();
  }

  function updateLiveStatusUI(st) {
    const dot = $('connDot');
    const txt = $('connBtnText');
    const ticker = $('liveBboTicker');
    const disBtn = $('btnDisconnectLive');
    const isUp = st.status === 'connected' || st.status === 'simulating';

    dot.className = 'dot ' + (isUp ? 'ok' : st.status === 'connecting' ? 'busy' : st.status === 'error' ? 'err' : '');
    txt.textContent = st.status === 'connected'
      ? (st.mode === 'nt8-bridge' ? `NT8: ${st.symbol}` : `Rithmic: ${st.symbol}`)
      : st.status === 'simulating' ? `SIM: ${st.symbol}`
      : st.status === 'connecting' ? 'Connecting...' : 'Feed';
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
      syncLayersMenuUI();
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

    // Inspector Sub-Tabs (scoped to #pane-inspector so #dock-quicktrades stays visible in Trades pane)
    document.querySelectorAll('#pane-inspector .dock-tab').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#pane-inspector .dock-tab').forEach(b => b.classList.toggle('active', b === btn));
        document.querySelectorAll('#pane-inspector .dock-pane').forEach(p => p.classList.toggle('active', p.id === 'dock-' + btn.dataset.dock));
      });
    });

    // Session select & Chart Timeframe (40R / 1m / 5m / 15m / 30m in Cairo)
    $('selSession').addEventListener('change', e => loadSession(e.target.value));
    document.querySelectorAll('#chartTfGroup [data-chart-tf]').forEach(btn => {
      btn.addEventListener('click', () => applyChartTimeframe(btn.dataset.chartTf));
    });
    syncChartTimeframeUI();

    // Chart & Footprint Style Dropdown
    $('btnStyleMenu')?.addEventListener('click', e => {
      e.stopPropagation();
      $('themeMenu')?.classList.add('hidden');
      $('layersMenu')?.classList.add('hidden');
      $('heatmapMenu')?.classList.add('hidden');
      $('profilesMenu')?.classList.add('hidden');
      const menu = $('styleMenu');
      menu?.classList.toggle('hidden');
      positionDropdown(menu);
    });
    document.querySelectorAll('#styleMenu [data-style]').forEach(btn => {
      btn.addEventListener('click', () => {
        setChartStyleUI(btn.dataset.style);
        $('styleMenu')?.classList.add('hidden');
        showToast(`Display mode: ${STYLE_LABELS[btn.dataset.style] || btn.dataset.style}`, 'info');
      });
    });
    $('btnStyleFpHeatmap')?.addEventListener('click', e => {
      e.stopPropagation();
      toggleFootprintHeatmap();
    });
    $('styleFpHeatOpacityRow')?.addEventListener('click', e => {
      e.stopPropagation();
    });
    $('rngFpHeatOpacity')?.addEventListener('input', e => {
      e.stopPropagation();
      const pct = Number(e.target.value);
      applyFpHeatmapOpacity(pct, { save: true, autoEnable: true });
    });

    // Bookmap / Flowsurface NQ Heatmap Dropdown
    $('btnHeatmapMenu')?.addEventListener('click', e => {
      e.stopPropagation();
      $('styleMenu')?.classList.add('hidden');
      $('themeMenu')?.classList.add('hidden');
      $('layersMenu')?.classList.add('hidden');
      $('profilesMenu')?.classList.add('hidden');
      const menu = $('heatmapMenu');
      menu?.classList.toggle('hidden');
      syncFpHeatmapUI();
      positionDropdown(menu);
    });
    $('heatmapMenu')?.addEventListener('click', e => {
      e.stopPropagation();
    });

    // Multi-Timeframe Concurrent Volume & Delta Profiles Dropdown
    $('btnProfilesMenu')?.addEventListener('click', e => {
      e.stopPropagation();
      $('styleMenu')?.classList.add('hidden');
      $('themeMenu')?.classList.add('hidden');
      $('layersMenu')?.classList.add('hidden');
      $('heatmapMenu')?.classList.add('hidden');
      const menu = $('profilesMenu');
      menu?.classList.toggle('hidden');
      syncMtfProfilesUI();
      positionDropdown(menu);
    });
    $('profilesMenu')?.addEventListener('click', e => {
      e.stopPropagation();
    });
    document.querySelectorAll('#mtfTfGrid [data-mtf-tf]').forEach(btn => {
      btn.addEventListener('click', () => {
        const tf = btn.dataset.mtfTf;
        const cur = Boolean(chart.mtfProfileOpts.timeframes?.[tf]);
        chart.setMtfProfileOpts({ enabled: true, timeframes: { [tf]: !cur } });
        persistMtfProfilePrefs();
        syncMtfProfilesUI();
        renderChartLegend();
      });
    });
    document.querySelectorAll('#mtfSessionModeRow [data-mtf-split]').forEach(btn => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.mtfSplit;
        chart.setMtfProfileOpts({ sessionSplitMode: mode });
        persistMtfProfilePrefs();
        syncMtfProfilesUI();
        renderChartLegend();
      });
    });
    $('chkMtfVol')?.addEventListener('change', e => {
      const on = Boolean(e.target.checked);
      chart.setMtfProfileOpts({ showVolume: on });
      chart.setLayer('volumeProfile', on);
      persistMtfProfilePrefs();
      syncMtfProfilesUI();
      syncLayersMenuUI();
    });
    $('chkMtfDelta')?.addEventListener('change', e => {
      const on = Boolean(e.target.checked);
      chart.setMtfProfileOpts({ showDelta: on });
      chart.setLayer('deltaProfile', on);
      persistMtfProfilePrefs();
      syncMtfProfilesUI();
      syncLayersMenuUI();
    });
    $('chkMtfPoc')?.addEventListener('change', e => {
      const on = Boolean(e.target.checked);
      chart.setMtfProfileOpts({ showPoc: on });
      chart.setLayer('pocs', on);
      persistMtfProfilePrefs();
      syncMtfProfilesUI();
      syncLayersMenuUI();
    });
    $('chkMtfVa')?.addEventListener('change', e => {
      const on = Boolean(e.target.checked);
      chart.setMtfProfileOpts({ showVa: on });
      chart.setLayer('devValueArea', on);
      persistMtfProfilePrefs();
      syncMtfProfilesUI();
      syncLayersMenuUI();
    });
    $('chkMtfVpoc')?.addEventListener('change', e => {
      const on = Boolean(e.target.checked);
      chart.setMtfProfileOpts({ showVpoc: on });
      chart.setLayer('virginPocs', on);
      persistMtfProfilePrefs();
      syncMtfProfilesUI();
      syncLayersMenuUI();
    });
    $('rngMtfOpacity')?.addEventListener('input', e => {
      const pct = Number(e.target.value);
      chart.setMtfProfileOpts({ opacity: pct / 100 });
      if ($('mtfOpacityVal')) $('mtfOpacityVal').textContent = `${pct}%`;
      persistMtfProfilePrefs();
    });
    $('rngMtfWidth')?.addEventListener('input', e => {
      const pct = Number(e.target.value);
      chart.setMtfProfileOpts({ inlineWidthPct: pct });
      if ($('mtfWidthVal')) $('mtfWidthVal').textContent = `${pct}%`;
      persistMtfProfilePrefs();
    });
    document.querySelectorAll('#mtfTickGroupRow [data-mtf-ticks]').forEach(btn => {
      btn.addEventListener('click', () => {
        const ticks = Number(btn.dataset.mtfTicks) || 0;
        chart.setMtfProfileOpts({ tickGroup: ticks });
        persistMtfProfilePrefs();
        syncMtfProfilesUI();
      });
    });
    $('chkMtfBrainScoring')?.addEventListener('change', e => {
      const on = Boolean(e.target.checked);
      state.modifiedSettings.UseMultiTfProfileScoring = on;
      applySettingsLive();
      showToast(`BRAIN MTF Profile Scoring ${on ? 'ON' : 'OFF'} — recalculating...`, 'info');
    });
    $('btnMtfRecalc')?.addEventListener('click', () => {
      $('profilesMenu')?.classList.add('hidden');
      applySettingsLive();
    });
    $('chkHmL2')?.addEventListener('change', e => {
      const on = Boolean(e.target.checked);
      chart.setLayer('liveDepthShading', on);
      persistFpHeatmapPrefs();
      syncLayersMenuUI();
      syncFpHeatmapUI();
      showToast(`L2 Depth Heatmap ${on ? 'ON' : 'OFF'}`, 'info');
    });
    $('chkHmFp')?.addEventListener('change', e => {
      const on = Boolean(e.target.checked);
      chart.setLayer('fpHeatmap', on);
      if (on && !chart.layers.footprint) chart.setLayer('footprint', true);
      persistFpHeatmapPrefs();
      syncLayersMenuUI();
      syncFpHeatmapUI();
      showToast(`Footprint Volume Heatmap ${on ? 'ON' : 'OFF'}`, 'info');
    });
    document.querySelectorAll('#hmPaletteGrid [data-heat-pal]').forEach(btn => {
      btn.addEventListener('click', () => {
        applyFpHeatmapPalette(btn.dataset.heatPal, { save: true, autoEnable: true, notify: true });
      });
    });
    document.querySelectorAll('#hmScaleModeRow [data-hm-scale]').forEach(btn => {
      btn.addEventListener('click', () => {
        applyHeatmapOptions({ scaleMode: btn.dataset.hmScale });
      });
    });
    $('rngHmUpperPct')?.addEventListener('input', e => {
      applyHeatmapOptions({ upperPct: Number(e.target.value) });
    });
    $('rngHmUpperCts')?.addEventListener('input', e => {
      applyHeatmapOptions({ upperCutoff: Number(e.target.value) });
    });
    $('rngHmLowerPct')?.addEventListener('input', e => {
      applyHeatmapOptions({ lowerCutoffPct: Number(e.target.value) });
    });
    $('rngHmContrast')?.addEventListener('input', e => {
      applyHeatmapOptions({ contrast: Number(e.target.value) });
    });
    $('rngHmOpacity')?.addEventListener('input', e => {
      applyFpHeatmapOpacity(Number(e.target.value), { save: true, autoEnable: false });
    });
    document.querySelectorAll('#hmTickGroupRow [data-hm-ticks]').forEach(btn => {
      btn.addEventListener('click', () => {
        applyHeatmapOptions({ tickGroup: Number(btn.dataset.hmTicks) });
      });
    });
    const NQ_HEATMAP_PRESETS = {
      'nq-rth': {
        label: 'NQ RTH (Fixed 45 cts)',
        opts: { scaleMode: 'fixed', upperCutoff: 45, lowerCutoffPct: 22, contrast: 1.4, opacity: 0.85, tickGroup: 0 }
      },
      'nq-eth': {
        label: 'NQ ETH / Thin Book (Fixed 20 cts)',
        opts: { scaleMode: 'fixed', upperCutoff: 20, lowerCutoffPct: 18, contrast: 1.6, opacity: 0.85, tickGroup: 0 }
      },
      'adaptive': {
        label: 'Adaptive Auto P96',
        opts: { scaleMode: 'auto', upperPct: 96, lowerCutoffPct: 22, contrast: 1.35, opacity: 0.85, tickGroup: 0 }
      },
      'whales': {
        label: 'Whale Walls Only (50% Floor)',
        opts: { scaleMode: 'auto', upperPct: 97, lowerCutoffPct: 50, contrast: 1.8, opacity: 0.9, tickGroup: 0 }
      }
    };
    document.querySelectorAll('#hmNqPresets [data-hm-preset]').forEach(btn => {
      btn.addEventListener('click', () => {
        const preset = NQ_HEATMAP_PRESETS[btn.dataset.hmPreset];
        if (!preset) return;
        applyHeatmapOptions(preset.opts, { autoEnable: true });
        showToast(`NQ Heatmap Preset: ${preset.label}`, 'info');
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

    // Snapshot, Zen Mode, Command Palette, Save Workspace, Signals
    $('btnSnapshot')?.addEventListener('click', takeChartSnapshot);
    $('btnZenMode')?.addEventListener('click', () => toggleZenMode());
    $('btnExitZen')?.addEventListener('click', () => toggleZenMode(false));
    $('btnCmdPalette')?.addEventListener('click', () => openCommandPalette());
    $('btnSaveWorkspace')?.addEventListener('click', saveWorkspaceDefault);
    $('btnChartSignals')?.addEventListener('click', () => {
      if (state.chartSignals.length) {
        openRightDrawer('indicators');
        state.activeIndicator = 'cs:' + state.chartSignals[0].id;
        renderConfiguredIndicators();
        updatePropsHeader();
        renderPropertiesDrawer();
      } else {
        openChartSignalsModal(null);
      }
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
      if (!csDraftRule) return showToast('Select a saved combination or click "Plot on Chart" from Combination Lab first.', 'warn');
      const def = {
        id: csEditingId || `cs_${Date.now()}`,
        enabled: true,
        name: formatRuleSummary(csDraftRule),
        label: ($('csLabel')?.value || 'CUSTOM').trim().slice(0, 18),
        shape: $('csShape')?.value || 'star',
        size: $('csSize')?.value || 'md',
        bullColor: $('csBullColor')?.value || '#089981',
        bearColor: $('csBearColor')?.value || '#f23645',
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
      showToast(`Plotted "${def.label}" (${(state.chartSignalMatches[def.id] || []).length} hits)`, 'ok');
      setStatus(`Plotted "${def.label}"`, 'ok');
    });
    $('btnLayers').addEventListener('click', e => {
      e.stopPropagation();
      $('styleMenu')?.classList.add('hidden');
      $('themeMenu')?.classList.add('hidden');
      $('heatmapMenu')?.classList.add('hidden');
      $('profilesMenu')?.classList.add('hidden');
      const menu = $('layersMenu');
      const willOpen = menu.classList.contains('hidden');
      menu.classList.toggle('hidden');
      if (willOpen) {
        syncLayersMenuUI();
        positionDropdown(menu);
        setTimeout(() => $('layersSearch')?.focus(), 10);
      }
    });
    document.addEventListener('click', e => {
      const menu = $('layersMenu');
      const btn = $('btnLayers');
      if (menu && !menu.contains(e.target) && (!btn || !btn.contains(e.target))) {
        menu.classList.add('hidden');
      }
      const sm = $('styleMenu');
      const sb = $('btnStyleMenu');
      if (sm && !sm.contains(e.target) && (!sb || !sb.contains(e.target))) {
        sm.classList.add('hidden');
      }
      const tm = $('themeMenu');
      const tb = $('btnThemeMenu');
      if (tm && !tm.contains(e.target) && (!tb || !tb.contains(e.target))) {
        tm.classList.add('hidden');
      }
      const hm = $('heatmapMenu');
      const hb = $('btnHeatmapMenu');
      if (hm && !hm.contains(e.target) && (!hb || !hb.contains(e.target))) {
        hm.classList.add('hidden');
      }
      const pm = $('profilesMenu');
      const pb = $('btnProfilesMenu');
      if (pm && !pm.contains(e.target) && (!pb || !pb.contains(e.target))) {
        pm.classList.add('hidden');
      }
    });

    $('selAddIndicator')?.addEventListener('change', e => {
      if (!e.target.value) return;
      addConfiguredIndicator(e.target.value);
      e.target.value = '';
    });

    // Properties & Right Drawer Toggle
    const toggleProps = () => {
      if (state.rightDrawerOpen && state.rightDrawerPane === 'indicators') closeRightDrawer();
      else openRightDrawer('indicators');
    };
    $('btnToggleProps')?.addEventListener('click', toggleProps);
    $('btnCloseProps')?.addEventListener('click', closeRightDrawer);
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
      syncLayersMenuUI();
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
      const name = await openInputDialog({
        title: 'Save NinjaTrader Preset',
        subtitle: 'Saves all active chart & engine parameters as a reusable .csv preset.',
        defaultValue: `NQ_custom_${state.currentDate || 'preset'}.csv`,
        placeholder: 'NQ_custom_preset.csv',
        confirmLabel: 'Save Preset'
      });
      if (!name) return;
      const merged = { ...state.baseSettings, ...state.modifiedSettings };
      try {
        const res = await api('/api/presets', { method: 'POST', body: JSON.stringify({ name, settings: merged }) });
        const presetRes = await api('/api/presets');
        state.presets = presetRes.presets || [];
        populatePresetsSelector();
        setStatus(`Saved preset ${res.name}`, 'ok');
        showToast(`Saved preset ${res.name}`, 'ok');
      } catch (err) {
        showToast('Save preset failed: ' + err.message, 'err');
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
      if (!filePath) return showToast('Enter the full local path to your Databento TBBO file.', 'warn');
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
      if (!lastFile) return showToast('Enter the full local path to your NinjaTrader .Last.txt file.', 'warn');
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

    // Connections Modal (Remote PC Tunnel + NT8 Bridge + Rithmic)
    const refreshTunnelStatusUI = () => {
      const inp = $('remoteTunnelUrl');
      const stEl = $('remoteTunnelStatus');
      const curBase = window.ofbGetApiBase ? window.ofbGetApiBase() : (window.OFB_API_BASE || '');
      if (inp) inp.value = curBase;
      if (stEl) {
        if (!curBase) {
          stEl.className = 'pill info';
          stEl.textContent = 'Built-in Local Engine';
        } else if (window.ofbIsUsingFallback?.()) {
          stEl.className = 'pill bear';
          stEl.textContent = 'Tunnel Blocked (Fallback Active)';
        } else {
          stEl.className = 'pill bull';
          stEl.textContent = 'Remote PC Connected';
        }
      }
      if (window.OFB_REMOTE_FALLBACK_REASON && $('connLog')) {
        $('connLog').textContent = window.OFB_REMOTE_FALLBACK_REASON + '\nPaste a new Cloudflare Tunnel or ngrok URL above and click Connect Tunnel.';
      }
    };
    const openConn = () => {
      refreshTunnelStatusUI();
      $('connModal').classList.remove('hidden');
    };
    const closeConn = () => $('connModal').classList.add('hidden');
    $('btnConnections').addEventListener('click', openConn);
    $('btnCloseConn').addEventListener('click', closeConn);
    $('connModal').addEventListener('click', e => { if (e.target === $('connModal')) closeConn(); });

    $('btnSaveRemoteTunnel')?.addEventListener('click', async () => {
      const raw = ($('remoteTunnelUrl')?.value || '').trim().replace(/\/+$/, '');
      if (!raw || !/^https?:\/\//i.test(raw)) {
        return showToast('Enter a valid https:// tunnel URL (e.g. https://xxxx.trycloudflare.com)', 'warn');
      }
      $('connLog').textContent = `Testing remote PC tunnel ${raw}...`;
      try {
        const probeUrl = `/_proxy/api/health?__target=${encodeURIComponent(raw)}`;
        const res = await fetch(probeUrl);
        const text = await res.text();
        let data = {};
        try { data = JSON.parse(text); } catch {}
        if (!res.ok || data.remoteUnavailable) {
          const msg = data.error || `HTTP ${res.status}`;
          $('connLog').textContent = `Tunnel check failed: ${msg}`;
          showToast(msg, 'err');
          refreshTunnelStatusUI();
          return;
        }
        window.ofbSetApiBase?.(raw);
        refreshTunnelStatusUI();
        $('connLog').textContent = `Connected to remote PC engine (${data.engine || 'online'}) at ${raw}\nReconnecting live stream...`;
        showToast('Connected to remote PC tunnel — streaming live feed', 'ok');
        liveSeedSession = null;
        initLiveStream();
        try {
          const sessRes = await api('/api/sessions');
          state.sessions = sessRes.sessions || [];
          populateSessionSelector();
        } catch {}
      } catch (err) {
        $('connLog').textContent = `Tunnel check failed: ${err.message}`;
        showToast('Tunnel check failed: ' + err.message, 'err');
      }
    });

    $('btnResetRemoteLocal')?.addEventListener('click', async () => {
      window.ofbSetApiBase?.('local');
      refreshTunnelStatusUI();
      liveSeedSession = null;
      initLiveStream();
      showToast('Switched to built-in local engine', 'info');
    });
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
      if (!user || !password) return showToast('Enter your Rithmic Demo Username and Password.', 'warn');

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
      syncLayersMenuUI();
      $('btnToggleL2').textContent = `L2 DOM: ${next ? 'ON' : 'OFF'}`;
      $('btnToggleL2').classList.toggle('primary', next);
      if (!next) chart.setDom(null);
      try {
        const res = await api('/api/live/l2', { method: 'POST', body: JSON.stringify({ enabled: next }) });
        if (next && res.dom) chart.setDom(res.dom);
      } catch {}
    });

    // Trade Ledger source filter (All / Engine / Manual)
    $('ledgerSourceFilter')?.querySelectorAll('[data-ledger-src]').forEach(btn => {
      btn.addEventListener('click', () => {
        state.ledgerSource = btn.dataset.ledgerSrc || 'all';
        $('ledgerSourceFilter').querySelectorAll('[data-ledger-src]').forEach(b => b.classList.toggle('active', b === btn));
        renderTradeLedger(state.session);
      });
    });

    // Keyboard shortcuts (Pro Terminal + TradingView Drawing Shortcuts)
    window.addEventListener('keydown', e => {
      const k = e.key.toLowerCase();
      const ctrl = e.ctrlKey || e.metaKey;

      // Command Palette (Ctrl+K / Cmd+K) works globally even from inputs
      if (ctrl && k === 'k') {
        e.preventDefault();
        if ($('cmdPaletteModal')?.classList.contains('hidden')) openCommandPalette();
        else closeCommandPalette();
        return;
      }

      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return;

      // Indicators Drawer (Ctrl+I)
      if (ctrl && k === 'i') {
        e.preventDefault();
        toggleProps();
        return;
      }

      // Drawing Undo / Redo
      if (ctrl && k === 'z' && !e.shiftKey && chart.drawings?.undo()) {
        e.preventDefault();
        return;
      }
      if (((ctrl && k === 'y') || (ctrl && e.shiftKey && k === 'z')) && chart.drawings?.redo()) {
        e.preventDefault();
        return;
      }

      // Drawing Delete / Backspace
      if ((e.key === 'Delete' || e.key === 'Backspace') && chart.drawings?.selectedId) {
        e.preventDefault();
        chart.drawings.deleteSelected();
        return;
      }

      // Escape: close dialogs, palette, legend, context menu, popovers/modals, replay cut, zen mode, or cancel drawing
      if (e.key === 'Escape') {
        if (!$('appPromptModal')?.classList.contains('hidden')) { closeInputDialog(null); return; }
        if (!$('cmdPaletteModal')?.classList.contains('hidden')) { closeCommandPalette(); return; }
        if (!$('legendGuideModal')?.classList.contains('hidden')) { closeLegendGuideModal(); return; }
        if (!$('indicatorsModal')?.classList.contains('hidden')) { closeIndicatorsModal(); return; }
        if (chart.avwapAnchorTargetUid) {
          cancelAvwapAnchorPick();
          return;
        }
        closeChartContextMenu();
        closeDrawFlyout();
        $('drawClearPop')?.classList.add('hidden');
        $('styleMenu')?.classList.add('hidden');
        $('themeMenu')?.classList.add('hidden');
        $('layersMenu')?.classList.add('hidden');
        $('heatmapMenu')?.classList.add('hidden');
        $('profilesMenu')?.classList.add('hidden');
        closeInlineTextEditor();
        if (chart.replayCutMode) {
          chart.setReplayCutMode(false);
          $('btnReplayCut')?.classList.remove('active');
          return;
        }
        if (!$('goToModal')?.classList.contains('hidden')) {
          $('goToModal').classList.add('hidden');
          return;
        }
        if (document.body.classList.contains('zen-mode')) {
          toggleZenMode(false);
          return;
        }
        chart.drawings?.cancelDraftOrReset();
        return;
      }

      // Visual Signal, Speed of Tape Legend & Shortcuts (?)
      if (e.key === '?' && !ctrl && !e.altKey) {
        e.preventDefault();
        if ($('legendGuideModal')?.classList.contains('hidden')) openLegendGuideModal();
        else closeLegendGuideModal();
        return;
      }

      // Shift+Key workspace shortcuts
      if (e.shiftKey && !ctrl && !e.altKey) {
        if (k === 'r' && state.appMode === 'backtest') { e.preventDefault(); toggleReplayDock(); return; }
        if (k === 'f') { e.preventDefault(); toggleZenMode(); return; }
      }

      // Alt+Key shortcuts (Go To, Snapshot, Indicators, Drawing Tools)
      if (e.altKey && !ctrl) {
        if (k === 'g') { e.preventDefault(); window._openGoToModal?.(); return; }
        if (k === 's') { e.preventDefault(); takeChartSnapshot(); return; }
        if (k === 'i') { e.preventDefault(); switchTab('chart'); openIndicatorsModal(); return; }
        const altMap = {
          t: 'trendline',
          h: 'hline',
          f: 'fibRetrace',
          r: 'ruler',
          v: 'frvp',
          a: 'avwap',
          l: 'longPos',
          p: 'shortPos'
        };
        if (altMap[k] && chart.drawings) {
          e.preventDefault();
          chart.drawings.setTool(altMap[k]);
          return;
        }
        if (k === 'm' && chart.drawings) {
          e.preventDefault();
          chart.drawings.togglePref('magnet');
          return;
        }
      }

      if (ctrl || e.altKey) return;

      if (e.key === ' ') { e.preventDefault(); toggleReplay(); }
      else if (e.key === 'ArrowRight') { stopReplay(); chart.setReplayIndex(chart.replayIndex + (e.shiftKey ? 10 : 1), true); }
      else if (e.key === 'ArrowLeft') { stopReplay(); chart.setReplayIndex(chart.replayIndex - (e.shiftKey ? 10 : 1), true); }
      else if (e.key === '+' || e.key === '=') { chart.zoom(1.25); }
      else if (e.key === '-') { chart.zoom(0.8); }
      else if (k === 'f') { chart.autoFit(); }
      else if (e.key === 'End') { stopReplay(); chart.setReplayIndex((state.session?.frames?.length || 1) - 1, true); }
      else if (e.key === 'Home') { stopReplay(); chart.setReplayIndex(0, true); }
      else if (!e.shiftKey && k === 'i') {
        e.preventDefault();
        toggleProps();
      } else if (k === 'm') {
        const order = ['auto', 'footprint', 'delta', 'volume', 'clusters', 'candles'];
        const next = order[(order.indexOf(chart.chartStyle) + 1) % order.length];
        setChartStyleUI(next);
        showToast(`Display mode: ${STYLE_LABELS[next]}`, 'info');
      }
    });
  }

  // ==================== LEFT DRAWING RAIL, FLYOUTS & FLOATING STYLE BAR ====================
  let openFlyoutGroupId = null;
  let editingTextDrawingId = null;

  function closeDrawFlyout() {
    openFlyoutGroupId = null;
    $('drawFlyout')?.classList.add('hidden');
  }

  function openDrawFlyout(groupId, anchorEl) {
    const eng = chart.drawings;
    const fly = $('drawFlyout');
    if (!eng || !fly) return;
    const grp = window.ChartDrawingEngine.GROUPS.find(g => g.id === groupId);
    if (!grp || grp.tools.length <= 1) return;

    if (openFlyoutGroupId === groupId && !fly.classList.contains('hidden')) {
      closeDrawFlyout();
      return;
    }

    openFlyoutGroupId = groupId;
    const TOOLS = window.ChartDrawingEngine.TOOLS;
    fly.innerHTML = `
      <div class="draw-flyout-hdr">${esc(grp.label)}</div>
      ${grp.tools.map(tid => {
        const t = TOOLS[tid];
        const isAct = eng.activeTool === tid;
        return `
          <button type="button" class="draw-flyout-item ${isAct ? 'active' : ''}" data-pick-tool="${tid}">
            ${t.icon}
            <span>${esc(t.name)}</span>
            ${t.shortcut ? `<span class="draw-flyout-key">${esc(t.shortcut)}</span>` : ''}
          </button>
        `;
      }).join('')}
    `;

    const railRow = $('drawRail')?.parentElement;
    const topPx = anchorEl && railRow
      ? Math.max(6, anchorEl.getBoundingClientRect().top - railRow.getBoundingClientRect().top)
      : 8;
    fly.style.top = topPx + 'px';
    fly.classList.remove('hidden');

    fly.querySelectorAll('[data-pick-tool]').forEach(btn => {
      btn.addEventListener('click', () => {
        eng.setTool(btn.dataset.pickTool);
        closeDrawFlyout();
      });
    });
  }

  function renderDrawingRail(uiState) {
    const rail = $('drawRail');
    const eng = chart.drawings;
    const CDE = window.ChartDrawingEngine;
    if (!rail || !eng || !CDE) return;
    const st = uiState || eng.getUIState();
    const TOOLS = CDE.TOOLS;
    const ICONS = CDE.ICONS;

    const groupHtml = CDE.GROUPS.map(grp => {
      const multi = grp.tools.length > 1;
      const activeInGroup = grp.tools.includes(st.activeTool);
      const shownToolId = activeInGroup
        ? st.activeTool
        : (st.prefs.lastToolByGroup[grp.id] || grp.tools[0]);
      const tool = TOOLS[shownToolId] || TOOLS[grp.tools[0]];
      const tip = `${tool.name}${tool.shortcut ? ' (' + tool.shortcut + ')' : ''}${multi ? ' — click caret for more' : ''}`;
      return `
        <div class="draw-rail-group" data-group="${grp.id}">
          <button type="button" class="draw-rail-btn ${activeInGroup ? 'active' : ''}" data-rail-group="${grp.id}" data-tool="${tool.id}" title="${esc(tip)}">
            ${tool.icon}
            ${multi ? '<span class="draw-caret" data-caret-group="' + grp.id + '" title="Show ' + esc(grp.label) + '"></span>' : ''}
          </button>
        </div>
      `;
    }).join('');

    rail.innerHTML = `
      ${groupHtml}
      <div class="draw-rail-sep"></div>
      <button type="button" class="draw-rail-btn util-warn ${st.prefs.magnet ? 'active' : ''}" data-util="magnet" title="OHLC Magnet Mode (Alt+M)">${ICONS.magnet}</button>
      <button type="button" class="draw-rail-btn ${st.prefs.stayInDrawing ? 'active' : ''}" data-util="stayInDrawing" title="Stay in Drawing Mode">${ICONS.stay}</button>
      <button type="button" class="draw-rail-btn util-warn ${st.prefs.lockAll ? 'active' : ''}" data-util="lockAll" title="Lock All Drawings">${ICONS.lock}</button>
      <button type="button" class="draw-rail-btn util-danger ${st.prefs.hideAll ? 'active' : ''}" data-util="hideAll" title="${st.prefs.hideAll ? 'Show All Drawings' : 'Hide All Drawings'}">${st.prefs.hideAll ? ICONS.eyeOff : ICONS.eye}</button>
      <div class="draw-rail-sep"></div>
      <button type="button" class="draw-rail-btn" data-action="undo" title="Undo (Ctrl+Z)" ${st.canUndo ? '' : 'disabled'}>${ICONS.undo}</button>
      <button type="button" class="draw-rail-btn" data-action="redo" title="Redo (Ctrl+Y)" ${st.canRedo ? '' : 'disabled'}>${ICONS.redo}</button>
      <button type="button" class="draw-rail-btn" data-action="clear" title="Clear All Drawings on Session" ${st.count ? '' : 'disabled'}>${ICONS.trash}</button>
      ${st.count ? `<span class="draw-count-tag" title="${st.count} drawings saved for this session">${st.count}</span>` : ''}
    `;

    rail.querySelectorAll('[data-rail-group]').forEach(btn => {
      const grpId = btn.dataset.railGroup;
      const grp = CDE.GROUPS.find(g => g.id === grpId);
      const multi = grp && grp.tools.length > 1;
      btn.addEventListener('click', e => {
        e.stopPropagation();
        $('drawClearPop')?.classList.add('hidden');
        if (e.target.closest('[data-caret-group]')) {
          openDrawFlyout(grpId, btn);
          return;
        }
        const toolId = btn.dataset.tool;
        if (multi && eng.activeTool === toolId) {
          openDrawFlyout(grpId, btn);
        } else {
          closeDrawFlyout();
          eng.setTool(toolId);
        }
      });
      if (multi) {
        btn.addEventListener('contextmenu', e => {
          e.preventDefault();
          e.stopPropagation();
          openDrawFlyout(grpId, btn);
        });
      }
    });

    rail.querySelectorAll('[data-util]').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        closeDrawFlyout();
        eng.togglePref(btn.dataset.util);
      });
    });

    rail.querySelectorAll('[data-action]').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        closeDrawFlyout();
        const act = btn.dataset.action;
        if (act === 'undo') eng.undo();
        else if (act === 'redo') eng.redo();
        else if (act === 'clear') {
          $('drawClearPop')?.classList.toggle('hidden');
        }
      });
    });
  }

  function renderDrawingStyleBar(uiState) {
    const bar = $('drawStyleBar');
    const eng = chart.drawings;
    const CDE = window.ChartDrawingEngine;
    if (!bar || !eng || !CDE) return;
    const st = uiState || eng.getUIState();
    const d = st.selectedDrawing;
    if (!d) {
      bar.classList.add('hidden');
      bar.innerHTML = '';
      return;
    }

    const tool = CDE.TOOLS[d.type];
    const isTrade = d.type === 'longPos' || d.type === 'shortPos';
    const hasLineStyle = ['trendline', 'ray', 'extline', 'hline', 'hray', 'vline', 'channel', 'rect', 'arrow', 'avwap'].includes(d.type);
    const hasExtend = ['trendline', 'fibRetrace', 'fibExt', 'frvp', 'rect'].includes(d.type);
    const hasMid = ['channel', 'rect'].includes(d.type);

    let middleHtml = '';
    if (isTrade && d.trade) {
      const frames = state.session?.frames || [];
      const activeIdx = Math.min(frames.length - 1, chart.replayIndex ?? frames.length - 1);
      const m = eng.computeTradeMetrics(d, frames, activeIdx);
      const isLogged = Boolean(d.trade.loggedTradeId && state.manualTrades.some(t => t.id === d.trade.loggedTradeId));
      middleHtml = `
        <button type="button" class="dsb-btn ${d.trade.instrument === 'NQ' ? 'active' : ''}" data-dsb-inst="NQ" title="E-mini Nasdaq ($20/pt, $5/tick)">NQ</button>
        <button type="button" class="dsb-btn ${d.trade.instrument === 'MNQ' ? 'active' : ''}" data-dsb-inst="MNQ" title="Micro E-mini Nasdaq ($2/pt, $0.50/tick)">MNQ</button>
        <label class="dsb-meta">Qty <input type="number" class="nt-input dsb-num" id="dsbContracts" min="1" max="50" value="${d.trade.contracts || 1}"></label>
        <span class="dsb-sep"></span>
        ${m ? `<span class="dsb-meta">R:R <b>${m.rr.toFixed(2)}</b> · Risk <b style="color:var(--bear)">-$${m.riskDollars.toFixed(0)}</b> · Rwd <b style="color:var(--bull)">+$${m.rewardDollars.toFixed(0)}</b></span>` : ''}
        <span class="dsb-sep"></span>
        <button type="button" class="dsb-btn bull" id="btnLogTradeToLedger">${isLogged ? 'Update Ledger' : 'Log to Ledger'}</button>
      `;
    } else {
      const swatches = CDE.COLORS.map(col => `
        <button type="button" class="dsb-swatch ${(d.style?.color || '').toLowerCase() === col.toLowerCase() ? 'active' : ''}" style="background:${col}" data-dsb-color="${col}" title="${col}"></button>
      `).join('');

      const widthBtns = hasLineStyle ? `
        <span class="dsb-sep"></span>
        ${[1, 1.5, 2.5].map((w, idx) => `<button type="button" class="dsb-btn ${Math.abs((d.style?.lineWidth || 1.5) - w) < 0.3 ? 'active' : ''}" data-dsb-width="${w}">${idx + 1}px</button>`).join('')}
        <span class="dsb-sep"></span>
        ${[['solid', 'Solid'], ['dashed', 'Dash'], ['dotted', 'Dot']].map(([val, lbl]) => `<button type="button" class="dsb-btn ${(d.style?.lineStyle || 'solid') === val ? 'active' : ''}" data-dsb-lstyle="${val}">${lbl}</button>`).join('')}
      ` : '';

      const extras = [
        hasExtend ? `<button type="button" class="dsb-btn ${d.style?.extendRight ? 'active' : ''}" data-dsb-toggle="extendRight">Extend R</button>` : '',
        d.type === 'fibRetrace' ? `<button type="button" class="dsb-btn ${d.style?.fibExtended ? 'active' : ''}" data-dsb-toggle="fibExtended">+Ext</button>` : '',
        d.type === 'avwap' ? `<button type="button" class="dsb-btn ${d.style?.showBands !== false ? 'active' : ''}" data-dsb-toggle="showBands">±σ Bands</button>` : '',
        hasMid ? `<button type="button" class="dsb-btn ${d.style?.showMidline !== false ? 'active' : ''}" data-dsb-toggle="showMidline">50% Mid</button>` : '',
        d.type === 'text' ? `<button type="button" class="dsb-btn" id="btnDsbEditText">Edit Text</button>` : ''
      ].filter(Boolean).join('');

      middleHtml = `
        <div class="dsb-swatches">${swatches}</div>
        ${widthBtns}
        ${extras ? `<span class="dsb-sep"></span>${extras}` : ''}
      `;
    }

    bar.innerHTML = `
      <span class="dsb-label">${esc(tool?.short || d.type)}</span>
      ${middleHtml}
      <span class="dsb-sep"></span>
      <button type="button" class="dsb-btn ${d.locked ? 'active' : ''}" id="btnDsbLock" title="Lock / Unlock Drawing">${d.locked ? 'Unlock' : 'Lock'}</button>
      <button type="button" class="dsb-btn" id="btnDsbDup" title="Duplicate Drawing">Clone</button>
      <button type="button" class="dsb-btn danger" id="btnDsbDel" title="Delete Drawing (Del)">Delete</button>
    `;
    bar.classList.remove('hidden');

    bar.querySelectorAll('[data-dsb-color]').forEach(btn => {
      btn.addEventListener('click', () => eng.updateSelectedStyle({ color: btn.dataset.dsbColor }));
    });
    bar.querySelectorAll('[data-dsb-width]').forEach(btn => {
      btn.addEventListener('click', () => eng.updateSelectedStyle({ lineWidth: Number(btn.dataset.dsbWidth) }));
    });
    bar.querySelectorAll('[data-dsb-lstyle]').forEach(btn => {
      btn.addEventListener('click', () => eng.updateSelectedStyle({ lineStyle: btn.dataset.dsbLstyle }));
    });
    bar.querySelectorAll('[data-dsb-toggle]').forEach(btn => {
      const k = btn.dataset.dsbToggle;
      btn.addEventListener('click', () => {
        const cur = k === 'showBands' || k === 'showMidline' ? d.style?.[k] !== false : Boolean(d.style?.[k]);
        eng.updateSelectedStyle({ [k]: !cur });
      });
    });
    bar.querySelectorAll('[data-dsb-inst]').forEach(btn => {
      btn.addEventListener('click', () => eng.updateSelectedTrade({ instrument: btn.dataset.dsbInst }));
    });
    $('dsbContracts')?.addEventListener('change', e => {
      eng.updateSelectedTrade({ contracts: Math.max(1, Math.min(50, Number(e.target.value) || 1)) });
    });
    $('btnLogTradeToLedger')?.addEventListener('click', () => logManualTradeFromDrawing(d));
    $('btnDsbEditText')?.addEventListener('click', () => {
      const pos = eng.worldToScreen(d.points[0]);
      openInlineTextEditor(d, pos);
    });
    $('btnDsbLock')?.addEventListener('click', () => eng.toggleLockSelected());
    $('btnDsbDup')?.addEventListener('click', () => eng.duplicateSelected());
    $('btnDsbDel')?.addEventListener('click', () => eng.deleteSelected());
  }

  function openInlineTextEditor(drawing, pos) {
    const ed = $('drawTextEditor');
    const inp = $('drawTextInput');
    const stage = $('chartStage');
    if (!ed || !inp || !stage || !drawing) return;
    editingTextDrawingId = drawing.id;
    inp.value = drawing.text && drawing.text !== 'Note' ? drawing.text : '';
    const maxL = Math.max(10, stage.clientWidth - 340);
    const maxT = Math.max(10, stage.clientHeight - 48);
    const left = Math.max(10, Math.min(maxL, (pos?.x ?? 120) - 10));
    const top = Math.max(44, Math.min(maxT, (pos?.y ?? 100) - 18));
    ed.style.left = left + 'px';
    ed.style.top = top + 'px';
    ed.classList.remove('hidden');
    setTimeout(() => { inp.focus(); inp.select(); }, 10);
  }

  function closeInlineTextEditor() {
    editingTextDrawingId = null;
    $('drawTextEditor')?.classList.add('hidden');
  }

  function initDrawingToolbar() {
    if (!chart.drawings) return;
    renderDrawingRail(chart.drawings.getUIState());

    document.addEventListener('click', e => {
      if (!e.target.closest('#drawFlyout') && !e.target.closest('#drawRail')) {
        closeDrawFlyout();
      }
      if (!e.target.closest('#drawClearPop') && !e.target.closest('#drawRail')) {
        $('drawClearPop')?.classList.add('hidden');
      }
    });

    $('btnDrawClearCancel')?.addEventListener('click', () => $('drawClearPop')?.classList.add('hidden'));
    $('btnDrawClearConfirm')?.addEventListener('click', () => {
      $('drawClearPop')?.classList.add('hidden');
      chart.drawings?.clearAll();
      setStatus('Cleared all drawings for this session', 'ok');
    });

    const saveText = () => {
      if (!editingTextDrawingId || !chart.drawings) return;
      const val = $('drawTextInput')?.value || '';
      const id = editingTextDrawingId;
      closeInlineTextEditor();
      chart.drawings.updateDrawingText(id, val);
    };
    $('btnDrawTextSave')?.addEventListener('click', saveText);
    $('btnDrawTextCancel')?.addEventListener('click', closeInlineTextEditor);
    $('drawTextInput')?.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); saveText(); }
      else if (e.key === 'Escape') { e.preventDefault(); closeInlineTextEditor(); }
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

  // ==================== 1. MULTI-THEME & PLATFORM BULL/BEAR COLOR SWITCHER ====================
  function hexToRgbaCss(hex, alpha = 0.18) {
    const m = String(hex || '').trim().match(/^#?([0-9a-f]{3}|[0-9a-f]{6})$/i);
    if (!m) return `rgba(16, 185, 129, ${alpha})`;
    let h = m[1];
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  function syncBullBearColorUI(bullHex, bearHex) {
    const b = String(bullHex || '#10b981').toLowerCase();
    const s = String(bearHex || '#f43f5e').toLowerCase();
    if ($('pickBullColor')) $('pickBullColor').value = b;
    if ($('pickBearColor')) $('pickBearColor').value = s;
    if ($('bullHexLabel')) $('bullHexLabel').textContent = b.toUpperCase();
    if ($('bearHexLabel')) $('bearHexLabel').textContent = s.toUpperCase();
    document.querySelectorAll('#bullBearPresets .color-preset-btn').forEach(btn => {
      const match = (btn.dataset.bull || '').toLowerCase() === b && (btn.dataset.bear || '').toLowerCase() === s;
      btn.classList.toggle('active', match);
    });
  }

  function applyBullBearColors(bullHex, bearHex, { save = true, notify = false } = {}) {
    const b = String(bullHex || '').trim();
    const s = String(bearHex || '').trim();
    if (!/^#[0-9a-f]{6}$/i.test(b) || !/^#[0-9a-f]{6}$/i.test(s)) return;
    state.customBullBear = { bull: b, bear: s };
    const rootStyle = document.documentElement.style;
    rootStyle.setProperty('--bull', b);
    rootStyle.setProperty('--bull-dim', hexToRgbaCss(b, 0.18));
    rootStyle.setProperty('--bear', s);
    rootStyle.setProperty('--bear-dim', hexToRgbaCss(s, 0.18));
    chart.setBullBearColors(b, s);
    syncBullBearColorUI(b, s);
    if (save) {
      try { localStorage.setItem('ofb_bullBearColors_v1', JSON.stringify(state.customBullBear)); } catch {}
    }
    if (notify) showToast(`Buy/Bull ${b.toUpperCase()} · Sell/Bear ${s.toUpperCase()}`, 'info');
  }

  function resetBullBearColors(notify = false) {
    state.customBullBear = null;
    const rootStyle = document.documentElement.style;
    rootStyle.removeProperty('--bull');
    rootStyle.removeProperty('--bull-dim');
    rootStyle.removeProperty('--bear');
    rootStyle.removeProperty('--bear-dim');
    try { localStorage.removeItem('ofb_bullBearColors_v1'); } catch {}
    const t = THEMES[state.theme] || THEMES['voltrex-aurora'];
    chart.setTheme(t.canvas);
    syncBullBearColorUI(t.canvas.bull, t.canvas.bear);
    if (notify) showToast(`Reset colors to ${t.name} defaults`, 'info');
  }

  function applyTheme(themeId, notify = false) {
    const t = THEMES[themeId] || THEMES['voltrex-aurora'];
    state.theme = t.id;
    document.documentElement.setAttribute('data-theme', t.id);
    chart.setTheme(t.canvas);
    if (state.customBullBear?.bull && state.customBullBear?.bear) {
      applyBullBearColors(state.customBullBear.bull, state.customBullBear.bear, { save: false, notify: false });
    } else {
      const rootStyle = document.documentElement.style;
      rootStyle.removeProperty('--bull');
      rootStyle.removeProperty('--bull-dim');
      rootStyle.removeProperty('--bear');
      rootStyle.removeProperty('--bear-dim');
      syncBullBearColorUI(t.canvas.bull, t.canvas.bear);
    }
    document.querySelectorAll('#themeMenu [data-theme-pick]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.themePick === t.id);
    });
    try { localStorage.setItem('ofb_theme_v2', t.id); } catch {}
    if (notify) showToast(`Theme: ${t.name}`, 'info');
  }

  function initThemeSystem() {
    $('btnThemeMenu')?.addEventListener('click', e => {
      e.stopPropagation();
      $('styleMenu')?.classList.add('hidden');
      $('layersMenu')?.classList.add('hidden');
      $('heatmapMenu')?.classList.add('hidden');
      $('profilesMenu')?.classList.add('hidden');
      const menu = $('themeMenu');
      menu?.classList.toggle('hidden');
      positionDropdown(menu);
    });
    $('themeMenu')?.addEventListener('click', e => {
      e.stopPropagation();
    });
    document.querySelectorAll('#themeMenu [data-theme-pick]').forEach(btn => {
      btn.addEventListener('click', () => {
        applyTheme(btn.dataset.themePick, true);
      });
    });

    const onColorPick = () => {
      const bullVal = $('pickBullColor')?.value || chart.theme.bull || '#10b981';
      const bearVal = $('pickBearColor')?.value || chart.theme.bear || '#f43f5e';
      applyBullBearColors(bullVal, bearVal, { save: true, notify: false });
    };
    $('pickBullColor')?.addEventListener('input', onColorPick);
    $('pickBearColor')?.addEventListener('input', onColorPick);

    document.querySelectorAll('#bullBearPresets .color-preset-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        applyBullBearColors(btn.dataset.bull, btn.dataset.bear, { save: true, notify: true });
      });
    });

    $('btnResetBullBear')?.addEventListener('click', () => {
      resetBullBearColors(true);
    });

    document.querySelectorAll('#fpHeatmapPaletteRow [data-heat-pal]').forEach(btn => {
      btn.addEventListener('click', () => {
        applyFpHeatmapPalette(btn.dataset.heatPal, { save: true, autoEnable: true, notify: true });
      });
    });
    syncFpHeatmapUI();
  }

  function syncFpHeatmapUI() {
    const fpOn = Boolean(chart.layers.fpHeatmap);
    const l2On = Boolean(chart.layers.liveDepthShading);
    const anyOn = fpOn || l2On;
    const vo = chart.visualOpts;
    const pal = vo.fpHeatmapPalette || 'bookmap';
    const pct = Math.round(Math.max(0.15, Math.min(1, Number(vo.fpHeatmapOpacity) || 0.85)) * 100);
    const scaleMode = vo.hmScaleMode === 'fixed' ? 'fixed' : 'auto';
    const upperPct = Math.round(Number(vo.hmUpperPct) || 96);
    const upperCts = Math.round(Number(vo.hmUpperCutoff) || 45);
    const lowerPct = Math.round(Number(vo.hmLowerCutoffPct) ?? 22);
    const contrast = Number(vo.hmContrast) || 1.35;
    const tickGroup = Number(vo.hmTickGroup) || 0;

    $('btnToggleFpHeat')?.classList.toggle('active', fpOn);
    $('btnStyleFpHeatmap')?.classList.toggle('active', fpOn);
    $('styleFpHeatOpacityRow')?.classList.toggle('dimmed', !anyOn);
    if ($('styleFpHeatState')) $('styleFpHeatState').textContent = fpOn ? 'ON' : 'OFF';
    if ($('themeHeatStatus')) $('themeHeatStatus').textContent = anyOn ? 'ON' : 'OFF';
    if ($('rngFpHeatOpacity')) $('rngFpHeatOpacity').value = String(pct);
    if ($('styleFpHeatOpacityVal')) $('styleFpHeatOpacityVal').textContent = `${pct}%`;

    // Bookmap / Flowsurface Heatmap Dropdown sync
    $('hmActiveDot')?.classList.toggle('on', anyOn);
    if ($('hmMenuStatus')) {
      $('hmMenuStatus').textContent = (l2On && fpOn) ? 'L2 + FP' : l2On ? 'L2 ON' : fpOn ? 'FP ON' : 'OFF';
    }
    if ($('chkHmL2')) $('chkHmL2').checked = l2On;
    if ($('chkHmFp')) $('chkHmFp').checked = fpOn;

    document.querySelectorAll('#fpHeatmapPaletteRow [data-heat-pal], #hmPaletteGrid [data-heat-pal]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.heatPal === pal);
    });
    document.querySelectorAll('#hmScaleModeRow [data-hm-scale]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.hmScale === scaleMode);
    });
    $('hmUpperPctRow')?.classList.toggle('hidden', scaleMode !== 'auto');
    $('hmUpperCtsRow')?.classList.toggle('hidden', scaleMode !== 'fixed');

    if ($('rngHmUpperPct')) $('rngHmUpperPct').value = String(upperPct);
    if ($('hmUpperPctVal')) $('hmUpperPctVal').textContent = `${upperPct}%`;
    if ($('rngHmUpperCts')) $('rngHmUpperCts').value = String(upperCts);
    if ($('hmUpperCtsVal')) $('hmUpperCtsVal').textContent = `${upperCts} cts`;
    if ($('rngHmLowerPct')) $('rngHmLowerPct').value = String(lowerPct);
    if ($('hmLowerPctVal')) $('hmLowerPctVal').textContent = `${lowerPct}%`;
    if ($('rngHmContrast')) $('rngHmContrast').value = contrast.toFixed(2);
    if ($('hmContrastVal')) $('hmContrastVal').textContent = `${contrast.toFixed(2)}×`;
    if ($('rngHmOpacity')) $('rngHmOpacity').value = String(pct);
    if ($('hmOpacityVal')) $('hmOpacityVal').textContent = `${pct}%`;

    document.querySelectorAll('#hmTickGroupRow [data-hm-ticks]').forEach(btn => {
      btn.classList.toggle('active', Number(btn.dataset.hmTicks) === tickGroup);
    });
  }

  function persistFpHeatmapPrefs() {
    try {
      const vo = chart.visualOpts;
      localStorage.setItem('ofb_fpHeatmap_v1', JSON.stringify({
        enabled: Boolean(chart.layers.fpHeatmap),
        l2Enabled: Boolean(chart.layers.liveDepthShading),
        palette: vo.fpHeatmapPalette || 'bookmap',
        opacity: vo.fpHeatmapOpacity ?? 0.85,
        scaleMode: vo.hmScaleMode || 'auto',
        upperCutoff: vo.hmUpperCutoff ?? 45,
        upperPct: vo.hmUpperPct ?? 96,
        lowerCutoffPct: vo.hmLowerCutoffPct ?? 22,
        contrast: vo.hmContrast ?? 1.35,
        tickGroup: vo.hmTickGroup ?? 0
      }));
    } catch {}
  }

  function applyHeatmapOptions(opts = {}, { save = true, autoEnable = false } = {}) {
    chart.setHeatmapOptions(opts);
    if (autoEnable && !chart.layers.liveDepthShading && !chart.layers.fpHeatmap) {
      chart.setLayer('liveDepthShading', true);
      syncLayersMenuUI();
    }
    syncFpHeatmapUI();
    if (save) persistFpHeatmapPrefs();
  }

  function toggleFootprintHeatmap(force, notify = true) {
    const next = typeof force === 'boolean' ? force : !chart.layers.fpHeatmap;
    chart.setLayer('fpHeatmap', next);
    if (next) {
      if (!chart.layers.footprint) chart.setLayer('footprint', true);
      if (state.l2Enabled && !chart.layers.liveDepthShading) chart.setLayer('liveDepthShading', true);
    }
    persistFpHeatmapPrefs();
    syncLayersMenuUI();
    syncFpHeatmapUI();
    if (notify) showToast(`Volume & Liquidity Heatmap ${next ? 'ON' : 'OFF'}`, 'info');
  }

  function applyFpHeatmapPalette(palette, { save = true, autoEnable = false, notify = false } = {}) {
    chart.setFootprintHeatmapPalette(palette);
    if (autoEnable && !chart.layers.fpHeatmap && !chart.layers.liveDepthShading) {
      chart.setLayer('liveDepthShading', true);
      toggleFootprintHeatmap(true, false);
    } else {
      syncFpHeatmapUI();
    }
    if (save) persistFpHeatmapPrefs();
    const names = {
      bookmap: 'Bookmap Classic NQ',
      grayscale: 'Bookmap Grayscale',
      thermal: 'Inferno Plasma',
      icegold: 'Ice-Gold',
      bullbear: 'Bull / Bear Intensity'
    };
    if (notify) showToast(`Heatmap Color Map: ${names[palette] || palette}`, 'info');
  }

  function applyFpHeatmapOpacity(pct, { save = true, autoEnable = false } = {}) {
    const clampedPct = Math.max(15, Math.min(100, Number(pct) || 85));
    chart.setFootprintHeatmapOpacity(clampedPct / 100);
    if (autoEnable && !chart.layers.fpHeatmap && !chart.layers.liveDepthShading) {
      toggleFootprintHeatmap(true, false);
    } else {
      syncFpHeatmapUI();
    }
    if (save) persistFpHeatmapPrefs();
  }

  // ==================== 2. RIGHT ICON RAIL & FLOATING/PINNABLE DRAWER ====================
  const RAIL_TITLES = {
    indicators: 'Indicators & Properties',
    objects: 'Object Tree & Layers',
    inspector: 'Bar & Footprint Inspector',
    alerts: 'Price Alerts',
    trades: 'Session Trades & P&L'
  };

  function openRightDrawer(paneId) {
    const id = RAIL_TITLES[paneId] ? paneId : 'indicators';
    state.rightDrawerPane = id;
    state.rightDrawerOpen = true;
    const drawer = $('rightSideDrawer');
    if (drawer) drawer.classList.remove('collapsed');
    const title = $('rightDrawerTitle');
    if (title) title.textContent = RAIL_TITLES[id];
    document.querySelectorAll('.rail-pane').forEach(p => p.classList.toggle('active', p.id === 'pane-' + id));
    document.querySelectorAll('.right-rail-btn[data-rail]').forEach(b => b.classList.toggle('active', b.dataset.rail === id));
    if (id === 'objects') renderObjectTree();
    if (id === 'alerts') renderPriceAlertsUI();
    if (id === 'inspector' || id === 'trades') {
      const f = state.session?.frames?.[state.selectedBarIdx];
      if (f) updateBottomDock(f);
    }
    if (state.rightDrawerPinned) setTimeout(() => chart.requestDraw(), 30);
  }

  function closeRightDrawer() {
    state.rightDrawerOpen = false;
    $('rightSideDrawer')?.classList.add('collapsed');
    document.querySelectorAll('.right-rail-btn[data-rail]').forEach(b => b.classList.remove('active'));
    if (state.rightDrawerPinned) setTimeout(() => chart.requestDraw(), 30);
  }

  function toggleRightDrawerPin() {
    state.rightDrawerPinned = !state.rightDrawerPinned;
    $('rightSideDrawer')?.classList.toggle('pinned', state.rightDrawerPinned);
    $('btnPinRightDrawer')?.classList.toggle('active', state.rightDrawerPinned);
    setTimeout(() => chart.requestDraw(), 30);
  }

  function initRightRailAndDrawer() {
    document.querySelectorAll('.right-rail-btn[data-rail]').forEach(btn => {
      btn.addEventListener('click', () => {
        const pane = btn.dataset.rail;
        if (state.rightDrawerOpen && state.rightDrawerPane === pane) closeRightDrawer();
        else openRightDrawer(pane);
      });
    });
    $('btnPinRightDrawer')?.addEventListener('click', toggleRightDrawerPin);
    $('btnObjOpenLayers')?.addEventListener('click', e => {
      e.stopPropagation();
      $('layersMenu')?.classList.remove('hidden');
      syncLayersMenuUI();
    });
    $('btnObjPresetAll')?.addEventListener('click', () => setMultipleLayers(ALL_LAYER_KEYS, true));
    $('btnObjPresetNone')?.addEventListener('click', () => setMultipleLayers(ALL_LAYER_KEYS, false));
    $('btnObjPresetClean')?.addEventListener('click', () => {
      for (const k of ALL_LAYER_KEYS) chart.setLayer(k, CLEAN_PRICE_KEYS.has(k));
      syncLayersMenuUI();
      renderConfiguredIndicators();
    });
    $('btnObjAddAlert')?.addEventListener('click', () => {
      openRightDrawer('alerts');
      const curPx = state.session?.frames?.[state.selectedBarIdx]?.bar?.[4];
      if ($('alertPriceInput') && Number.isFinite(curPx)) $('alertPriceInput').value = curPx.toFixed(2);
      setTimeout(() => $('alertPriceInput')?.focus(), 20);
    });
  }

  // ==================== 3. COMPACT ON-CHART INDICATOR LEGEND ====================
  const LEGEND_ITEMS = [
    {
      id: 'brain',
      name: 'OrderFlow Brain',
      color: '#2962ff',
      layer: 'agreementStars',
      indId: 'brain',
      val: f => f ? `${f.regimeLabel || f.regime || '—'} · ${f.allowedDir === 1 ? 'LONG' : f.allowedDir === -1 ? 'SHORT' : f.allowedDir === 2 ? 'BOTH' : 'WAIT'}` : ''
    },
    {
      id: 'levels',
      name: 'VWAP · POC · VA',
      color: '#4ed273',
      layer: 'sessionVwap',
      indId: 'brain',
      val: f => {
        const lv = f?.levels;
        if (!lv) return '';
        const vwap = lv[3] > 0 ? lv[3].toFixed(2) : '—';
        const poc = lv[0] > 0 ? lv[0].toFixed(2) : '—';
        return `VWAP ${vwap} · POC ${poc}`;
      }
    },
    {
      id: 'hvn',
      name: 'ATAS HVN & Zones',
      color: '#ffa500',
      layer: 'hvnBands',
      indId: 'hvn',
      val: f => {
        const cnt = getActiveZonesForFrame(f).length;
        return cnt ? `${cnt} active` : 'Idle';
      }
    },
    {
      id: 'mtf',
      name: 'MTF Profiles',
      color: '#818cf8',
      layer: 'volumeProfile',
      indId: 'brain',
      val: f => {
        const sum = chart.getActiveMtfSummary?.(f?.localIndex ?? state.selectedBarIdx);
        if (!sum) return '';
        const parts = [];
        const enabled = chart.mtfProfileOpts?.timeframes || {};
        for (const tf of ['15m', '30m', '1h', '4h', 'RTH', 'ETH']) {
          if (enabled[tf] && sum.activeByTf[tf]?.poc > 0) {
            parts.push(`${tf} ${sum.activeByTf[tf].poc.toFixed(2)}`);
            if (parts.length >= 2) break;
          }
        }
        if (sum.virginCount > 0) parts.push(`${sum.virginCount} vPOC`);
        return parts.join(' · ') || 'Active';
      }
    },
    {
      id: 'cvd',
      name: 'CVD Divergence',
      color: '#32cd32',
      layer: 'cvdPanel',
      indId: 'cvd',
      val: f => f ? `CVD ${f.cumulativeDelta ?? 0}` : ''
    }
  ];

  function persistMtfProfilePrefs() {
    try {
      localStorage.setItem('ofb_mtfProfileOpts_v1', JSON.stringify(chart.mtfProfileOpts));
    } catch {}
  }

  function syncMtfProfilesUI() {
    const opts = chart.mtfProfileOpts || {};
    const tfs = opts.timeframes || {};
    let activeCount = 0;
    document.querySelectorAll('#mtfTfGrid [data-mtf-tf]').forEach(btn => {
      const tf = btn.dataset.mtfTf;
      const on = Boolean(tfs[tf]) && !(opts.sessionSplitMode === 'full' && (tf === 'ETH' || tf === 'RTH'));
      btn.classList.toggle('active', on);
      if (on) activeCount++;
    });
    const cntEl = $('mtfActiveCount');
    if (cntEl) cntEl.textContent = String(activeCount);
    $('btnProfilesMenu')?.classList.toggle('active', activeCount > 0 && Boolean(opts.enabled));

    document.querySelectorAll('#mtfSessionModeRow [data-mtf-split]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.mtfSplit === (opts.sessionSplitMode || 'eth_rth'));
    });
    if ($('chkMtfVol')) $('chkMtfVol').checked = Boolean(opts.showVolume && chart.layers.volumeProfile);
    if ($('chkMtfDelta')) $('chkMtfDelta').checked = Boolean(opts.showDelta && chart.layers.deltaProfile);
    if ($('chkMtfPoc')) $('chkMtfPoc').checked = Boolean(opts.showPoc && chart.layers.pocs);
    if ($('chkMtfVa')) $('chkMtfVa').checked = Boolean(opts.showVa && chart.layers.devValueArea);
    if ($('chkMtfVpoc')) $('chkMtfVpoc').checked = Boolean(opts.showVpoc && chart.layers.virginPocs);

    const opPct = Math.round((Number(opts.opacity) || 0.78) * 100);
    if ($('rngMtfOpacity')) $('rngMtfOpacity').value = String(opPct);
    if ($('mtfOpacityVal')) $('mtfOpacityVal').textContent = `${opPct}%`;

    const wPct = Math.round(Number(opts.inlineWidthPct) || 38);
    if ($('rngMtfWidth')) $('rngMtfWidth').value = String(wPct);
    if ($('mtfWidthVal')) $('mtfWidthVal').textContent = `${wPct}%`;

    const tg = Number(opts.tickGroup) || 0;
    document.querySelectorAll('#mtfTickGroupRow [data-mtf-ticks]').forEach(btn => {
      btn.classList.toggle('active', Number(btn.dataset.mtfTicks) === tg);
    });

    const merged = { ...state.baseSettings, ...state.modifiedSettings };
    const scoringVal = merged.UseMultiTfProfileScoring;
    const scoringOn = scoringVal === undefined ? true : (scoringVal === true || String(scoringVal).toLowerCase() === 'true');
    if ($('chkMtfBrainScoring')) $('chkMtfBrainScoring').checked = scoringOn;

    const hasServerMtf = Array.isArray(state.session?.mtfProfiles) && state.session.mtfProfiles.length > 0;
    $('mtfSynthNote')?.classList.toggle('hidden', !state.session?.frames?.length || hasServerMtf);
  }

  let lastLegendFrame = null;

  function renderChartLegend(frame) {
    if (frame) lastLegendFrame = frame;
    const f = frame || lastLegendFrame || state.session?.frames?.[state.selectedBarIdx];
    const rowsEl = $('chartLegendRows');
    if (!rowsEl) return;

    const eyeSvg = '<svg width="12" height="12" viewBox="0 0 16 16" fill="none"><path d="M1.5 8C3 5 5.3 3.5 8 3.5C10.7 3.5 13 5 14.5 8C13 11 10.7 12.5 8 12.5C5.3 12.5 3 11 1.5 8Z" stroke="currentColor" stroke-width="1.3"/><circle cx="8" cy="8" r="2" stroke="currentColor" stroke-width="1.3"/></svg>';
    const gearSvg = '<svg width="12" height="12" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="2.2" stroke="currentColor" stroke-width="1.3"/><path d="M8 2V3.6M8 12.4V14M2 8H3.6M12.4 8H14M3.7 3.7L4.9 4.9M11.1 11.1L12.3 12.3M12.3 3.7L11.1 4.9M4.9 11.1L3.7 12.3" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg>';
    const rmSvg = '<svg width="11" height="11" viewBox="0 0 16 16" fill="none"><path d="M4 4L12 12M12 4L4 12" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>';

    const coreHtml = LEGEND_ITEMS.map(item => {
      const on = Boolean(chart.layers[item.layer]);
      const val = item.val(f);
      return `
        <div class="legend-row ${on ? '' : 'off'}" data-leg-id="${item.id}">
          <span class="legend-row-dot" style="background:${item.color}"></span>
          <span class="legend-row-name">${esc(item.name)}</span>
          ${val ? `<span class="legend-row-val">${esc(val)}</span>` : ''}
          <span class="legend-row-btns">
            <button type="button" class="legend-row-btn" data-leg-eye="${item.layer}" title="${on ? 'Hide' : 'Show'}">${eyeSvg}</button>
            <button type="button" class="legend-row-btn" data-leg-gear="${item.indId}" title="Configure Settings">${gearSvg}</button>
          </span>
        </div>
      `;
    }).join('');

    const customRows = chart.getIndicatorLegendValues?.(f?.localIndex ?? state.selectedBarIdx) || [];
    const customHtml = customRows.map(row => `
      <div class="legend-row ${row.visible ? '' : 'off'}" data-custom-uid="${esc(row.uid)}">
        <span class="legend-row-dot" style="background:${esc(row.color)}"></span>
        <span class="legend-row-name">${esc(row.label)}</span>
        ${row.valueText ? `<span class="legend-row-val mono">${esc(row.valueText)}</span>` : ''}
        <span class="legend-row-btns">
          <button type="button" class="legend-row-btn" data-cust-eye="${esc(row.uid)}" title="${row.visible ? 'Hide' : 'Show'}">${eyeSvg}</button>
          <button type="button" class="legend-row-btn" data-cust-gear="${esc(row.uid)}" title="Configure Indicator">${gearSvg}</button>
          <button type="button" class="legend-row-btn" data-cust-rm="${esc(row.uid)}" title="Remove Indicator">${rmSvg}</button>
        </span>
      </div>
    `).join('');

    rowsEl.innerHTML = coreHtml + customHtml;

    rowsEl.querySelectorAll('[data-leg-eye]').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        const layerKey = btn.dataset.legEye;
        const next = !chart.layers[layerKey];
        if (layerKey === 'sessionVwap') {
          setMultipleLayers(['sessionVwap', 'devPoc', 'devValueArea'], next);
        } else if (layerKey === 'hvnBands') {
          setMultipleLayers(['hvnBands', 'hvnHistograms', 'absorptionZones', 'effortZones', 'stackZones'], next);
        } else {
          setLayerEnabled(layerKey, next);
        }
        renderConfiguredIndicators();
      });
    });
    rowsEl.querySelectorAll('[data-leg-gear]').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        openRightDrawer('indicators');
        selectConfiguredIndicator(btn.dataset.legGear);
      });
    });
    rowsEl.querySelectorAll('[data-cust-eye]').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        toggleCustomIndicatorVisibility(btn.dataset.custEye);
      });
    });
    rowsEl.querySelectorAll('[data-cust-gear]').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        openIndicatorsModal(btn.dataset.custGear);
      });
    });
    rowsEl.querySelectorAll('[data-cust-rm]').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        removeCustomIndicator(btn.dataset.custRm);
      });
    });
  }

  function initChartLegend() {
    $('btnToggleLegendRows')?.addEventListener('click', () => {
      state.legendRowsCollapsed = !state.legendRowsCollapsed;
      $('chartLegendRows')?.classList.toggle('collapsed', state.legendRowsCollapsed);
      if ($('btnToggleLegendRows')) $('btnToggleLegendRows').textContent = state.legendRowsCollapsed ? '▸' : '▾';
    });
    $('btnToggleFpHeat')?.addEventListener('click', () => {
      toggleFootprintHeatmap();
    });
    $('btnToggleHudCard')?.addEventListener('click', () => {
      const next = !chart.layers.hud;
      chart.setLayer('hud', next);
      syncLayersMenuUI();
      if (next && state.session?.frames?.[state.selectedBarIdx]) {
        lastHudKey = '';
        updateHudAndOhlc(state.session.frames[state.selectedBarIdx]);
      }
    });
    renderChartLegend();
  }

  // ==================== 4. FLOATING DRAGGABLE BAR REPLAY DOCK + SCISSOR CUT ====================
  function toggleReplayDock(force) {
    const dock = $('replayDock');
    if (!dock) return;
    const willOpen = typeof force === 'boolean' ? force : dock.classList.contains('hidden');
    dock.classList.toggle('hidden', !willOpen);
    $('btnToggleReplay')?.classList.toggle('active', willOpen);
    if (!willOpen) {
      stopReplay();
      chart.setReplayCutMode(false);
      $('btnReplayCut')?.classList.remove('active');
    }
  }

  function handleReplayCut(idx, frame) {
    stopReplay();
    toggleReplayDock(true);
    $('btnReplayCut')?.classList.remove('active');
    state.selectedBarIdx = idx;
    state.lastCheckedAlertIdx = idx;
    updateScrubberUI(idx);
    if (frame) {
      updateHudAndOhlc(frame);
      updateBottomDock(frame);
      renderChartLegend(frame);
      showToast(`Replay cut to ${chart.fmtTime(frame.bar[0])} Cairo (Bar #${frame.barIndex})`, 'ok');
    }
  }

  function initReplayDock() {
    $('btnToggleReplay')?.addEventListener('click', () => toggleReplayDock());
    $('btnCloseReplayDock')?.addEventListener('click', () => toggleReplayDock(false));
    $('btnReplayCut')?.addEventListener('click', () => {
      const next = !chart.replayCutMode;
      chart.setReplayCutMode(next);
      $('btnReplayCut')?.classList.toggle('active', next);
      if (next) showToast('Click any bar on the chart to start Bar Replay from there', 'info');
    });

    // Make replay dock draggable inside #chartStage
    const dock = $('replayDock');
    const handle = $('replayDragHandle');
    if (!dock || !handle) return;
    let drag = null;
    handle.addEventListener('mousedown', e => {
      e.stopPropagation();
      const stageRect = $('chartStage').getBoundingClientRect();
      const dockRect = dock.getBoundingClientRect();
      dock.style.transform = 'none';
      dock.style.bottom = 'auto';
      dock.style.left = (dockRect.left - stageRect.left) + 'px';
      dock.style.top = (dockRect.top - stageRect.top) + 'px';
      drag = { sx: e.clientX, sy: e.clientY, ox: dock.offsetLeft, oy: dock.offsetTop };
    });
    window.addEventListener('mousemove', e => {
      if (!drag) return;
      const stage = $('chartStage');
      const maxX = Math.max(8, stage.clientWidth - dock.offsetWidth - 8);
      const maxY = Math.max(8, stage.clientHeight - dock.offsetHeight - 8);
      dock.style.left = Math.max(8, Math.min(maxX, drag.ox + (e.clientX - drag.sx))) + 'px';
      dock.style.top = Math.max(8, Math.min(maxY, drag.oy + (e.clientY - drag.sy))) + 'px';
    });
    window.addEventListener('mouseup', () => { drag = null; });
  }

  // ==================== 5. PRICE ALERTS SYSTEM (PER-SESSION STORAGE) ====================
  const PRICE_ALERTS_PREFIX = 'ofb_priceAlerts_v1::';

  function loadPriceAlertsForSession(dateKey) {
    if (!dateKey) { state.priceAlerts = []; chart.setPriceAlerts([]); return; }
    try {
      const raw = JSON.parse(localStorage.getItem(PRICE_ALERTS_PREFIX + dateKey) || '[]');
      state.priceAlerts = Array.isArray(raw) ? raw : [];
    } catch {
      state.priceAlerts = [];
    }
    chart.setPriceAlerts(state.priceAlerts);
    updateAlertsBadge();
  }

  function savePriceAlertsForSession() {
    const key = getSessionStorageKey();
    if (!key) return;
    try {
      localStorage.setItem(PRICE_ALERTS_PREFIX + key, JSON.stringify(state.priceAlerts));
    } catch {}
    chart.setPriceAlerts(state.priceAlerts);
    updateAlertsBadge();
    renderPriceAlertsUI();
    renderObjectTree();
  }

  function updateAlertsBadge() {
    const active = state.priceAlerts.filter(a => !a.triggeredAt).length;
    const badge = $('alertsCountBadge');
    if (badge) {
      badge.textContent = String(active);
      badge.classList.toggle('hidden', active === 0);
    }
  }

  function addPriceAlert(price, condition = 'cross', label = '') {
    const p = Math.round(Number(price) * 4) / 4;
    if (!Number.isFinite(p) || p <= 0) {
      showToast('Enter a valid price level for the alert', 'warn');
      return null;
    }
    const alertObj = {
      id: `al_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      price: p,
      condition: condition || 'cross',
      label: String(label || '').trim().slice(0, 40),
      createdAt: Date.now(),
      triggeredAt: null
    };
    state.priceAlerts.unshift(alertObj);
    savePriceAlertsForSession();
    showToast(`Price alert set at ${p.toFixed(2)}`, 'ok');
    return alertObj;
  }

  function deletePriceAlert(id) {
    state.priceAlerts = state.priceAlerts.filter(a => a.id !== id);
    savePriceAlertsForSession();
  }

  function resetPriceAlert(id) {
    const a = state.priceAlerts.find(x => x.id === id);
    if (!a) return;
    a.triggeredAt = null;
    savePriceAlertsForSession();
  }

  function checkPriceAlerts(prevFrame, curFrame) {
    if (!curFrame?.bar || !state.priceAlerts.length) return;
    const lo = Number(curFrame.bar[3]);
    const hi = Number(curFrame.bar[2]);
    const close = Number(curFrame.bar[4]);
    const prevClose = Number(prevFrame?.bar?.[4] ?? curFrame.bar[1]);
    let changed = false;

    for (const a of state.priceAlerts) {
      if (a.triggeredAt) continue;
      const p = Number(a.price);
      let hit = false;
      if (a.condition === 'up') {
        hit = (prevClose < p && hi >= p) || (curFrame.bar[1] < p && close >= p);
      } else if (a.condition === 'down') {
        hit = (prevClose > p && lo <= p) || (curFrame.bar[1] > p && close <= p);
      } else {
        hit = (lo <= p && hi >= p) || (prevClose < p && close >= p) || (prevClose > p && close <= p);
      }
      if (hit) {
        a.triggeredAt = Date.now();
        changed = true;
        playSignalChime(close >= p ? 1 : -1);
        showToast(`Alert triggered: ${p.toFixed(2)}${a.label ? ' — ' + a.label : ''}`, 'warn');
      }
    }
    if (changed) savePriceAlertsForSession();
  }

  function renderPriceAlertsUI() {
    const list = $('alertsList');
    if (!list) return;
    if (!state.priceAlerts.length) {
      list.innerHTML = '<div class="muted small" style="padding:8px 2px">No price alerts on this session. Right-click anywhere on the chart or add one above.</div>';
      return;
    }
    const condLbl = { cross: 'Crossing', up: 'Cross Up', down: 'Cross Down' };
    list.innerHTML = state.priceAlerts.map(a => `
      <div class="obj-row ${a.triggeredAt ? 'triggered' : ''}" data-alert-id="${esc(a.id)}">
        <span class="obj-swatch" style="background:${a.triggeredAt ? 'var(--bull)' : 'var(--warn)'}"></span>
        <div class="obj-main">
          <div class="obj-name mono">${Number(a.price).toFixed(2)}${a.label ? ' · ' + esc(a.label) : ''}</div>
          <div class="obj-meta">${condLbl[a.condition] || 'Crossing'} · ${a.triggeredAt ? 'TRIGGERED' : 'ARMED'}</div>
        </div>
        <div class="obj-acts">
          ${a.triggeredAt ? `<button type="button" class="obj-act-btn" data-al-reset="${esc(a.id)}" title="Re-arm Alert">↻</button>` : ''}
          <button type="button" class="obj-act-btn del" data-al-del="${esc(a.id)}" title="Delete Alert">✕</button>
        </div>
      </div>
    `).join('');

    list.querySelectorAll('[data-al-reset]').forEach(btn => {
      btn.addEventListener('click', e => { e.stopPropagation(); resetPriceAlert(btn.dataset.alReset); });
    });
    list.querySelectorAll('[data-al-del]').forEach(btn => {
      btn.addEventListener('click', e => { e.stopPropagation(); deletePriceAlert(btn.dataset.alDel); });
    });
  }

  function initPriceAlerts() {
    $('btnAddAlertSubmit')?.addEventListener('click', () => {
      const px = $('alertPriceInput')?.value;
      const cond = $('alertCondInput')?.value || 'cross';
      const lbl = $('alertLabelInput')?.value || '';
      if (addPriceAlert(px, cond, lbl)) {
        if ($('alertLabelInput')) $('alertLabelInput').value = '';
      }
    });
    $('alertPriceInput')?.addEventListener('keydown', e => {
      if (e.key === 'Enter') $('btnAddAlertSubmit')?.click();
    });
    $('btnClearTriggeredAlerts')?.addEventListener('click', () => {
      const before = state.priceAlerts.length;
      state.priceAlerts = state.priceAlerts.filter(a => !a.triggeredAt);
      if (state.priceAlerts.length !== before) {
        savePriceAlertsForSession();
        showToast('Cleared triggered alerts', 'info');
      }
    });
  }

  // ==================== 6. OBJECT TREE ====================
  function renderObjectTree() {
    const eng = chart.drawings;
    const drawings = eng?.drawings || [];
    const totalObjs = drawings.length + state.priceAlerts.length;

    const badge = $('objectsCountBadge');
    if (badge) {
      badge.textContent = String(totalObjs);
      badge.classList.toggle('hidden', totalObjs === 0);
    }
    if ($('objDrawCount')) $('objDrawCount').textContent = String(drawings.length);

    const drawEl = $('objectTreeDrawings');
    if (drawEl) {
      if (!drawings.length) {
        drawEl.innerHTML = '<div class="muted small" style="padding:4px 2px">No drawings on this session.</div>';
      } else {
        const TOOLS = window.ChartDrawingEngine?.TOOLS || {};
        drawEl.innerHTML = drawings.map(d => {
          const t = TOOLS[d.type];
          const p0 = d.points?.[0];
          const pxTxt = p0 && Number.isFinite(p0.price) ? p0.price.toFixed(2) : '';
          const col = d.style?.color || (d.type === 'longPos' ? 'var(--bull)' : d.type === 'shortPos' ? 'var(--bear)' : 'var(--accent)');
          const isSel = eng.selectedId === d.id;
          return `
            <div class="obj-row ${isSel ? 'selected' : ''} ${d.hidden ? 'hidden-item' : ''}" data-obj-draw="${esc(d.id)}">
              <span class="obj-swatch" style="background:${esc(col)}"></span>
              <div class="obj-main">
                <div class="obj-name">${esc(d.text || t?.name || d.type)}</div>
                <div class="obj-meta">${esc(t?.short || d.type)}${pxTxt ? ' · ' + pxTxt : ''}${d.locked ? ' · Locked' : ''}</div>
              </div>
              <div class="obj-acts">
                <button type="button" class="obj-act-btn" data-draw-lock="${esc(d.id)}" title="${d.locked ? 'Unlock' : 'Lock'}">${d.locked ? 'U' : 'L'}</button>
                <button type="button" class="obj-act-btn del" data-draw-del="${esc(d.id)}" title="Delete">✕</button>
              </div>
            </div>
          `;
        }).join('');

        drawEl.querySelectorAll('[data-obj-draw]').forEach(row => {
          row.addEventListener('click', () => eng.selectAndFocus(row.dataset.objDraw));
        });
        drawEl.querySelectorAll('[data-draw-lock]').forEach(btn => {
          btn.addEventListener('click', e => {
            e.stopPropagation();
            eng.selectedId = btn.dataset.drawLock;
            eng.toggleLockSelected();
          });
        });
        drawEl.querySelectorAll('[data-draw-del]').forEach(btn => {
          btn.addEventListener('click', e => {
            e.stopPropagation();
            eng.selectedId = btn.dataset.drawDel;
            eng.deleteSelected();
          });
        });
      }
    }

    const alEl = $('objectTreeAlerts');
    if (alEl) {
      if (!state.priceAlerts.length) {
        alEl.innerHTML = '<div class="muted small" style="padding:4px 2px">No price alerts set.</div>';
      } else {
        alEl.innerHTML = state.priceAlerts.map(a => `
          <div class="obj-row ${a.triggeredAt ? 'triggered' : ''}">
            <span class="obj-swatch" style="background:${a.triggeredAt ? 'var(--bull)' : 'var(--warn)'}"></span>
            <div class="obj-main">
              <div class="obj-name mono">${Number(a.price).toFixed(2)}</div>
              <div class="obj-meta">${esc(a.label || (a.triggeredAt ? 'Triggered' : 'Armed'))}</div>
            </div>
            <button type="button" class="obj-act-btn del" data-obj-al-del="${esc(a.id)}" title="Delete">✕</button>
          </div>
        `).join('');
        alEl.querySelectorAll('[data-obj-al-del]').forEach(btn => {
          btn.addEventListener('click', e => { e.stopPropagation(); deletePriceAlert(btn.dataset.objAlDel); });
        });
      }
    }
  }

  // ==================== 7. RIGHT-CLICK CANVAS CONTEXT MENU ====================
  function closeChartContextMenu() {
    $('chartContextMenu')?.classList.add('hidden');
  }

  function openChartContextMenu(ctx) {
    const menu = $('chartContextMenu');
    if (!menu || !ctx) return;
    const px = Number.isFinite(ctx.price) ? ctx.price : null;
    const pxStr = px != null ? px.toFixed(2) : '—';
    const timeStr = ctx.frame?.bar?.[0] ? chart.fmtTime(ctx.frame.bar[0]) : '';

    menu.innerHTML = `
      <div class="ctx-hdr">
        <span>NQ · ${pxStr}</span>
        <span class="muted">${esc(timeStr)}</span>
      </div>
      ${px != null ? `<button type="button" class="ctx-item" data-ctx="alert"><span>Add Price Alert at ${pxStr}</span><span class="ctx-shortcut">Alert</span></button>` : ''}
      ${state.appMode === 'backtest' && ctx.localIdx != null && ctx.localIdx >= 0 ? `<button type="button" class="ctx-item" data-ctx="replayHere"><span>Start Bar Replay Here</span><span class="ctx-shortcut">Cut</span></button>` : ''}
      ${ctx.frame ? `<button type="button" class="ctx-item" data-ctx="analyzeDna"><span>Analyze Bar DNA in Combo Lab</span><span class="ctx-shortcut">DNA</span></button>` : ''}
      <div class="ctx-sep"></div>
      ${px != null ? `<button type="button" class="ctx-item" data-ctx="hline"><span>Draw Horizontal Level at ${pxStr}</span><span class="ctx-shortcut">Alt+H</span></button>` : ''}
      ${px != null ? `<button type="button" class="ctx-item" data-ctx="copyPx"><span>Copy Price (${pxStr})</span><span class="ctx-shortcut">Copy</span></button>` : ''}
      <button type="button" class="ctx-item" data-ctx="snapshot"><span>Take PNG Chart Snapshot</span><span class="ctx-shortcut">Alt+S</span></button>
      <button type="button" class="ctx-item" data-ctx="autofit"><span>Auto-Fit Price Scale</span><span class="ctx-shortcut">F</span></button>
      <button type="button" class="ctx-item" data-ctx="hmSettings"><span>NQ Heatmap Settings</span><span class="ctx-shortcut">Bookmap</span></button>
      <button type="button" class="ctx-item" data-ctx="legendGuide"><span>Signal &amp; Tape Legend</span><span class="ctx-shortcut">?</span></button>
      <div class="ctx-sep"></div>
      <div class="ctx-sub-lbl">Footprint &amp; Heatmap</div>
      <div class="ctx-chip-row">
        ${Object.entries(STYLE_LABELS).map(([k, lbl]) => `<button type="button" class="ctx-chip ${chart.chartStyle === k ? 'active' : ''}" data-ctx-style="${k}">${esc(lbl)}</button>`).join('')}
        <button type="button" class="ctx-chip ${chart.layers.liveDepthShading ? 'active' : ''}" data-ctx="l2Heatmap">L2 Heatmap</button>
        <button type="button" class="ctx-chip ${chart.layers.fpHeatmap ? 'active' : ''}" data-ctx="fpHeatmap">Vol Heatmap</button>
      </div>
      <div class="ctx-sub-lbl">Theme</div>
      <div class="ctx-chip-row">
        ${Object.values(THEMES).map(t => `<button type="button" class="ctx-chip ${state.theme === t.id ? 'active' : ''}" data-ctx-theme="${t.id}">${esc(t.name.split(' ')[0])}</button>`).join('')}
      </div>
    `;

    menu.classList.remove('hidden');
    const mw = menu.offsetWidth || 250;
    const mh = menu.offsetHeight || 310;
    const left = Math.min(window.innerWidth - mw - 10, Math.max(8, ctx.clientX));
    const top = Math.min(window.innerHeight - mh - 10, Math.max(8, ctx.clientY));
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';

    menu.querySelectorAll('[data-ctx]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const act = btn.dataset.ctx;
        closeChartContextMenu();
        if (act === 'alert' && px != null) {
          addPriceAlert(px, 'cross', '');
        } else if (act === 'replayHere' && ctx.localIdx >= 0) {
          chart.setReplayIndex(ctx.localIdx, true);
          handleReplayCut(ctx.localIdx, ctx.frame);
        } else if (act === 'analyzeDna' && ctx.frame && comboBuilder) {
          switchTab('combolab');
          await comboBuilder.init(state.sessions);
          await comboBuilder.inspectBar(state.currentDate, ctx.frame);
        } else if (act === 'hline' && px != null && chart.drawings) {
          const eng = chart.drawings;
          const timeMs = ctx.frame?.bar?.[0] || state.session?.frames?.[state.selectedBarIdx]?.bar?.[0] || Date.now();
          const d = {
            id: `drw_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
            type: 'hline',
            points: [{ time: timeMs, price: px }],
            style: { color: '#2962ff', lineWidth: 1.5, lineStyle: 'solid' },
            locked: false
          };
          eng._pushUndo?.();
          eng.drawings.push(d);
          eng.selectedId = d.id;
          eng._saveSessionDrawings?.();
          eng._notify?.();
          chart.requestDraw();
          showToast(`Horizontal level placed at ${pxStr}`, 'ok');
        } else if (act === 'copyPx' && px != null) {
          try { await navigator.clipboard.writeText(pxStr); } catch {}
          showToast(`Copied ${pxStr}`, 'info');
        } else if (act === 'snapshot') {
          takeChartSnapshot();
        } else if (act === 'autofit') {
          chart.autoFit();
        } else if (act === 'l2Heatmap') {
          const next = !chart.layers.liveDepthShading;
          chart.setLayer('liveDepthShading', next);
          persistFpHeatmapPrefs();
          syncLayersMenuUI();
          syncFpHeatmapUI();
          showToast(`L2 Depth Heatmap ${next ? 'ON' : 'OFF'}`, 'info');
        } else if (act === 'hmSettings') {
          $('styleMenu')?.classList.add('hidden');
          $('themeMenu')?.classList.add('hidden');
          $('layersMenu')?.classList.add('hidden');
          const hm = $('heatmapMenu');
          hm?.classList.remove('hidden');
          syncFpHeatmapUI();
          positionDropdown(hm);
        } else if (act === 'legendGuide') {
          openLegendGuideModal();
        } else if (act === 'fpHeatmap') {
          toggleFootprintHeatmap();
        }
      });
    });

    menu.querySelectorAll('[data-ctx-style]').forEach(btn => {
      btn.addEventListener('click', () => {
        setChartStyleUI(btn.dataset.ctxStyle);
        closeChartContextMenu();
      });
    });
    menu.querySelectorAll('[data-ctx-theme]').forEach(btn => {
      btn.addEventListener('click', () => {
        applyTheme(btn.dataset.ctxTheme, true);
        closeChartContextMenu();
      });
    });
  }

  function initContextMenu() {
    document.addEventListener('click', e => {
      if (!e.target.closest('#chartContextMenu')) closeChartContextMenu();
    });
    window.addEventListener('resize', closeChartContextMenu);
  }

  // ==================== 8. PNG SNAPSHOT & ZEN FULL-SCREEN ====================
  function takeChartSnapshot() {
    const f = state.session?.frames?.[state.selectedBarIdx];
    const dateStr = state.currentDate || 'LIVE';
    const timeStr = f?.bar?.[0] ? chart.fmtTime(f.bar[0]).replace(/:/g, '') : 'snap';
    const dataUrl = chart.exportSnapshotDataUrl({
      instrument: 'NQ · 40R Volumetric',
      sessionDate: `${dateStr} · ${STYLE_LABELS[chart.chartStyle] || 'Auto FP'} · ${THEMES[state.theme]?.name || ''}`
    });
    if (!dataUrl) {
      showToast('Chart not ready for snapshot', 'warn');
      return;
    }
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `OrderFlow-NQ-${dateStr}-${timeStr}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    showToast(`Saved PNG snapshot (${a.download})`, 'ok');
  }

  function toggleZenMode(force) {
    const next = typeof force === 'boolean' ? force : !document.body.classList.contains('zen-mode');
    document.body.classList.toggle('zen-mode', next);
    $('btnExitZen')?.classList.toggle('hidden', !next);
    $('btnZenMode')?.classList.toggle('active', next);
    setTimeout(() => chart.requestDraw(), 30);
  }

  // ==================== 9. COMMAND PALETTE (Ctrl+K / Cmd+K) ====================
  let cmdFiltered = [];
  let cmdSelIdx = 0;

  function buildCommandItems() {
    const items = [];
    // Actions
    items.push(
      { group: 'Actions', title: 'Toggle Floating Bar Replay Dock', sub: 'Shift+R', run: () => { switchTab('chart'); toggleReplayDock(); } },
      { group: 'Actions', title: 'Replay Scissor Cut (Click Chart Bar)', sub: 'Cut', run: () => { switchTab('chart'); toggleReplayDock(true); chart.setReplayCutMode(true); $('btnReplayCut')?.classList.add('active'); showToast('Click any bar on the chart to cut replay', 'info'); } },
      { group: 'Actions', title: 'Take PNG Chart Snapshot', sub: 'Alt+S', run: () => takeChartSnapshot() },
      { group: 'Actions', title: 'Toggle Zen Full-Screen Chart', sub: 'Shift+F', run: () => toggleZenMode() },
      { group: 'Actions', title: 'Go To Date & Time', sub: 'Alt+G', run: () => window._openGoToModal?.() },
      { group: 'Actions', title: 'Auto-Fit Chart Scale', sub: 'F', run: () => chart.autoFit() },
      { group: 'Actions', title: 'Save Workspace Settings as Default', sub: 'Workspace', run: () => saveWorkspaceDefault() },
      { group: 'Actions', title: 'Toggle Floating Brain HUD Overlay', sub: 'HUD', run: () => $('btnToggleHudCard')?.click() }
    );

    // Panels & Tabs
    items.push(
      { group: 'Workspace', title: 'Open Indicators Picker (FVG, VWAP, IB, RSI, Squeeze)', sub: 'Alt+I', run: () => { switchTab('chart'); openIndicatorsModal(); } },
      { group: 'Workspace', title: 'Open NT8 Engine & Signal Properties', sub: 'Ctrl+I', run: () => { switchTab('chart'); openRightDrawer('indicators'); } },
      { group: 'Workspace', title: 'Open Object Tree & Drawings', sub: 'Panel', run: () => { switchTab('chart'); openRightDrawer('objects'); } },
      { group: 'Workspace', title: 'Open Bar & Footprint Inspector', sub: 'Panel', run: () => { switchTab('chart'); openRightDrawer('inspector'); } },
      { group: 'Workspace', title: 'Open Price Alerts Manager', sub: 'Panel', run: () => { switchTab('chart'); openRightDrawer('alerts'); } },
      { group: 'Workspace', title: 'Open Session Trades & P&L', sub: 'Panel', run: () => { switchTab('chart'); openRightDrawer('trades'); } },
      { group: 'Workspace', title: 'Switch Tab: Chart', sub: 'Tab', run: () => switchTab('chart') },
      { group: 'Workspace', title: 'Switch Tab: Signal Lab', sub: 'Tab', run: () => switchTab('signallab') },
      { group: 'Workspace', title: 'Switch Tab: Combo Lab', sub: 'Tab', run: () => switchTab('combolab') },
      { group: 'Workspace', title: 'Switch Tab: Trade Ledger', sub: 'Tab', run: () => switchTab('trades') },
      { group: 'Workspace', title: 'Switch Tab: Data Import', sub: 'Tab', run: () => switchTab('importer') }
    );

    // Quick Chart Timeframes & Indicator Presets in Command Palette
    for (const tf of ['40R', '1m', '5m', '15m', '30m']) {
      items.push({
        group: 'Chart Timeframe',
        title: `Switch Chart Timeframe: ${tf}`,
        sub: chart.chartTimeframe === tf ? 'Active' : (tf === '40R' ? 'Native Volumetric' : 'Africa/Cairo'),
        run: () => { switchTab('chart'); applyChartTimeframe(tf); }
      });
    }
    const eng = window.BrainIndicatorsEngine;
    if (eng?.INDICATOR_PRESETS) {
      for (const pr of eng.INDICATOR_PRESETS) {
        items.push({
          group: 'Indicators',
          title: `Apply Indicator Preset: ${pr.name}`,
          sub: `${pr.items.length} studies`,
          run: () => { switchTab('chart'); applyIndicatorPreset(pr.id); }
        });
      }
    }

    // Footprint Modes & Bookmap/Flowsurface NQ Heatmap
    items.push(
      { group: 'Workspace', title: 'Open Signal, Tape Drive & Keyboard Shortcuts Legend', sub: '?', run: () => openLegendGuideModal() },
      { group: 'Heatmap', title: 'Open NQ Heatmap Settings (Cutoffs, Contrast & Presets)', sub: 'Bookmap', run: () => { switchTab('chart'); $('styleMenu')?.classList.add('hidden'); $('themeMenu')?.classList.add('hidden'); $('layersMenu')?.classList.add('hidden'); $('profilesMenu')?.classList.add('hidden'); const hm = $('heatmapMenu'); hm?.classList.remove('hidden'); syncFpHeatmapUI(); positionDropdown(hm); } },
      { group: 'Profiles', title: 'Open Multi-Timeframe Volume & Delta Profiles', sub: '15m / 30m / 1h / 4h / ETH / RTH', run: () => { switchTab('chart'); $('styleMenu')?.classList.add('hidden'); $('themeMenu')?.classList.add('hidden'); $('layersMenu')?.classList.add('hidden'); $('heatmapMenu')?.classList.add('hidden'); const pm = $('profilesMenu'); pm?.classList.remove('hidden'); syncMtfProfilesUI(); positionDropdown(pm); } },
      { group: 'Heatmap', title: `L2 Depth Heatmap (${chart.layers.liveDepthShading ? 'ON' : 'OFF'})`, sub: 'Orderbook', run: () => { switchTab('chart'); chart.setLayer('liveDepthShading', !chart.layers.liveDepthShading); persistFpHeatmapPrefs(); syncLayersMenuUI(); syncFpHeatmapUI(); } },
      { group: 'Heatmap', title: `Footprint Volume Heatmap (${chart.layers.fpHeatmap ? 'ON' : 'OFF'})`, sub: 'Liquidity Nodes', run: () => { switchTab('chart'); toggleFootprintHeatmap(); } },
      { group: 'Heatmap', title: 'Heatmap LUT: Bookmap Classic NQ', sub: chart.visualOpts.fpHeatmapPalette === 'bookmap' ? 'Active' : 'Bookmap', run: () => { switchTab('chart'); applyFpHeatmapPalette('bookmap', { save: true, autoEnable: true, notify: true }); } },
      { group: 'Heatmap', title: 'Heatmap LUT: Bookmap Grayscale', sub: chart.visualOpts.fpHeatmapPalette === 'grayscale' ? 'Active' : 'Grayscale', run: () => { switchTab('chart'); applyFpHeatmapPalette('grayscale', { save: true, autoEnable: true, notify: true }); } },
      { group: 'Heatmap', title: 'Heatmap LUT: Inferno Plasma', sub: chart.visualOpts.fpHeatmapPalette === 'thermal' ? 'Active' : 'Inferno', run: () => { switchTab('chart'); applyFpHeatmapPalette('thermal', { save: true, autoEnable: true, notify: true }); } },
      { group: 'Heatmap', title: 'Heatmap LUT: Ice-Gold Liquidity', sub: chart.visualOpts.fpHeatmapPalette === 'icegold' ? 'Active' : 'Ice-Gold', run: () => { switchTab('chart'); applyFpHeatmapPalette('icegold', { save: true, autoEnable: true, notify: true }); } },
      { group: 'Heatmap', title: 'Heatmap LUT: Bull / Bear Intensity', sub: chart.visualOpts.fpHeatmapPalette === 'bullbear' ? 'Active' : 'Bull/Bear', run: () => { switchTab('chart'); applyFpHeatmapPalette('bullbear', { save: true, autoEnable: true, notify: true }); } }
    );
    Object.entries(STYLE_LABELS).forEach(([k, lbl]) => {
      items.push({
        group: 'Footprint Mode',
        title: `Chart Style: ${lbl}`,
        sub: chart.chartStyle === k ? 'Active' : k,
        run: () => { switchTab('chart'); setChartStyleUI(k); showToast(`Display mode: ${lbl}`, 'info'); }
      });
    });

    // Themes
    Object.values(THEMES).forEach(t => {
      items.push({
        group: 'Themes',
        title: `Theme: ${t.name}`,
        sub: state.theme === t.id ? 'Active' : t.id,
        run: () => applyTheme(t.id, true)
      });
    });

    // Drawing Tools
    const TOOLS = window.ChartDrawingEngine?.TOOLS || {};
    Object.values(TOOLS).forEach(t => {
      items.push({
        group: 'Drawing Tools',
        title: `Draw: ${t.name}`,
        sub: t.shortcut || 'Tool',
        run: () => { switchTab('chart'); chart.drawings?.setTool(t.id); }
      });
    });

    // Sessions
    for (const s of state.sessions) {
      items.push({
        group: 'Sessions',
        title: `Load Session ${s.date}`,
        sub: `${s.bars || '?'} bars`,
        run: () => { switchTab('chart'); if ($('selSession')) $('selSession').value = s.date; loadSession(s.date); }
      });
    }

    // Layers Presets & All 45 Layers
    items.push(
      { group: 'Layers', title: 'Layers Preset: Show All Signals & Plots', sub: '45/45', run: () => setMultipleLayers(ALL_LAYER_KEYS, true) },
      { group: 'Layers', title: 'Layers Preset: Clean Price Action', sub: 'Minimal', run: () => { for (const k of ALL_LAYER_KEYS) chart.setLayer(k, CLEAN_PRICE_KEYS.has(k)); syncLayersMenuUI(); renderConfiguredIndicators(); } },
      { group: 'Layers', title: 'Layers Preset: Hide All Overlays', sub: '0/45', run: () => setMultipleLayers(ALL_LAYER_KEYS, false) }
    );
    for (const sec of LAYER_SECTIONS) {
      for (const it of sec.items) {
        const isOn = Boolean(chart.layers[it.key]);
        items.push({
          group: 'Layers',
          title: `Toggle Layer: ${it.label}`,
          sub: `${isOn ? 'ON' : 'OFF'} · ${it.tag}`,
          run: () => { setLayerEnabled(it.key, !chart.layers[it.key]); renderConfiguredIndicators(); showToast(`${it.label}: ${chart.layers[it.key] ? 'ON' : 'OFF'}`, 'info'); }
        });
      }
    }

    return items;
  }

  function renderCommandPaletteList(query) {
    const listEl = $('cmdPaletteList');
    if (!listEl) return;
    const q = String(query || '').trim().toLowerCase();
    const all = buildCommandItems();
    cmdFiltered = q
      ? all.filter(it => `${it.group} ${it.title} ${it.sub}`.toLowerCase().includes(q)).slice(0, 40)
      : all.slice(0, 26);
    cmdSelIdx = Math.max(0, Math.min(cmdSelIdx, cmdFiltered.length - 1));

    if (!cmdFiltered.length) {
      listEl.innerHTML = '<div class="muted small" style="padding:16px;text-align:center">No matching commands</div>';
      return;
    }

    let lastGrp = '';
    const html = [];
    cmdFiltered.forEach((it, idx) => {
      if (it.group !== lastGrp) {
        html.push(`<div class="cmd-group-lbl">${esc(it.group)}</div>`);
        lastGrp = it.group;
      }
      html.push(`
        <button type="button" class="cmd-item ${idx === cmdSelIdx ? 'selected' : ''}" data-cmd-idx="${idx}">
          <span>${esc(it.title)}</span>
          <span class="cmd-item-sub">${esc(it.sub)}</span>
        </button>
      `);
    });
    listEl.innerHTML = html.join('');
    listEl.querySelectorAll('[data-cmd-idx]').forEach(btn => {
      btn.addEventListener('click', () => {
        const it = cmdFiltered[Number(btn.dataset.cmdIdx)];
        closeCommandPalette();
        it?.run?.();
      });
    });
    listEl.querySelector('.cmd-item.selected')?.scrollIntoView({ block: 'nearest' });
  }

  function openCommandPalette() {
    const modal = $('cmdPaletteModal');
    const inp = $('cmdPaletteInput');
    if (!modal || !inp) return;
    cmdSelIdx = 0;
    inp.value = '';
    modal.classList.remove('hidden');
    renderCommandPaletteList('');
    setTimeout(() => inp.focus(), 10);
  }

  function closeCommandPalette() {
    $('cmdPaletteModal')?.classList.add('hidden');
  }

  function initCommandPalette() {
    const modal = $('cmdPaletteModal');
    const inp = $('cmdPaletteInput');
    if (!modal || !inp) return;
    modal.addEventListener('click', e => { if (e.target === modal) closeCommandPalette(); });
    inp.addEventListener('input', () => {
      cmdSelIdx = 0;
      renderCommandPaletteList(inp.value);
    });
    inp.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (cmdFiltered.length) { cmdSelIdx = (cmdSelIdx + 1) % cmdFiltered.length; renderCommandPaletteList(inp.value); }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (cmdFiltered.length) { cmdSelIdx = (cmdSelIdx - 1 + cmdFiltered.length) % cmdFiltered.length; renderCommandPaletteList(inp.value); }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const it = cmdFiltered[cmdSelIdx];
        closeCommandPalette();
        it?.run?.();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closeCommandPalette();
      }
    });
  }

  // ==================== 10. VIEWPORT-SAFE DROPDOWNS, INPUT DIALOG & VISUAL LEGEND ====================
  function positionDropdown(menuEl) {
    if (!menuEl || menuEl.classList.contains('hidden')) return;
    menuEl.style.transform = '';
    menuEl.style.maxHeight = '';
    const rect = menuEl.getBoundingClientRect();
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    let dx = 0;
    if (rect.right > vw - 10) dx -= (rect.right - (vw - 10));
    if (rect.left + dx < 10) dx += (10 - (rect.left + dx));
    if (dx !== 0) menuEl.style.transform = `translateX(${Math.round(dx)}px)`;
    const availH = Math.max(200, vh - rect.top - 12);
    if (rect.height > availH) menuEl.style.maxHeight = `${Math.floor(availH)}px`;
  }

  let _promptResolve = null;

  function closeInputDialog(result = null) {
    const modal = $('appPromptModal');
    if (modal) modal.classList.add('hidden');
    if (_promptResolve) {
      const fn = _promptResolve;
      _promptResolve = null;
      fn(result);
    }
  }

  function openInputDialog({ title = 'Enter Name', subtitle = '', defaultValue = '', placeholder = '', confirmLabel = 'Save' } = {}) {
    const modal = $('appPromptModal');
    const titleEl = $('appPromptTitle');
    const subEl = $('appPromptSub');
    const inp = $('appPromptInput');
    const okBtn = $('btnAppPromptOk');
    const cancelBtn = $('btnAppPromptCancel');
    const closeBtn = $('btnAppPromptClose');
    const form = $('appPromptForm');
    if (!modal || !inp || !form) return Promise.resolve(null);

    if (_promptResolve) closeInputDialog(null);
    if (titleEl) titleEl.textContent = title;
    if (subEl) {
      subEl.textContent = subtitle || '';
      subEl.classList.toggle('hidden', !subtitle);
    }
    if (okBtn) okBtn.textContent = confirmLabel;
    inp.value = defaultValue || '';
    inp.placeholder = placeholder || '';
    modal.classList.remove('hidden');

    if (!modal._boundDialog) {
      modal._boundDialog = true;
      form.addEventListener('submit', e => {
        e.preventDefault();
        const val = inp.value.trim();
        closeInputDialog(val || null);
      });
      cancelBtn?.addEventListener('click', () => closeInputDialog(null));
      closeBtn?.addEventListener('click', () => closeInputDialog(null));
      modal.addEventListener('click', e => { if (e.target === modal) closeInputDialog(null); });
      inp.addEventListener('keydown', e => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          closeInputDialog(null);
        }
      });
    }

    return new Promise(resolve => {
      _promptResolve = resolve;
      setTimeout(() => {
        inp.focus();
        inp.select();
      }, 15);
    });
  }
  window.openInputDialog = openInputDialog;

  function openLegendGuideModal() {
    $('legendGuideModal')?.classList.remove('hidden');
  }

  function closeLegendGuideModal() {
    $('legendGuideModal')?.classList.add('hidden');
  }

  function initLegendGuideModal() {
    const modal = $('legendGuideModal');
    $('btnLegendGuide')?.addEventListener('click', () => openLegendGuideModal());
    $('btnCloseLegendGuide')?.addEventListener('click', () => closeLegendGuideModal());
    modal?.addEventListener('click', e => {
      if (e.target === modal) closeLegendGuideModal();
    });
    window.addEventListener('resize', () => {
      ['styleMenu', 'heatmapMenu', 'profilesMenu', 'layersMenu', 'themeMenu'].forEach(id => positionDropdown($(id)));
    });
  }

  // ==================== 11. AI RESEARCH <-> CHART BRIDGE ====================
  window.brainResearchBridge = {
    getCurrentSessionDate() {
      return state.currentDate || state.session?.date || '';
    },
    clearHighlights() {
      chart.clearResearchHighlights?.();
    },
    toast(msg, kind = 'info') {
      showToast(msg, kind);
    },
    async highlightOnChart({ date, bars = [], focusLocalIndex = null } = {}) {
      const targetDate = date || bars[0]?.date || state.currentDate;
      switchTab('chart');
      if (state.appMode === 'live' && targetDate && targetDate !== 'LIVE') {
        setAppMode('backtest');
      }
      if (targetDate && targetDate !== state.currentDate) {
        const sel = $('selSession');
        if (sel) sel.value = targetDate;
        await loadSession(targetDate);
      }
      const list = Array.isArray(bars) ? bars : [];
      chart.setResearchHighlights?.(list);

      const frames = state.session?.frames || [];
      if (frames.length) {
        let idx = Number.isFinite(Number(focusLocalIndex)) ? Number(focusLocalIndex) : -1;
        if (idx < 0 && list.length) {
          const first = list[0];
          if (Number.isFinite(Number(first.localIndex))) idx = Number(first.localIndex);
          else if (first.barIndex != null && chart.barToLocal?.has(first.barIndex)) idx = chart.barToLocal.get(first.barIndex);
        }
        if (idx >= 0 && idx < frames.length) {
          chart.setReplayIndex(frames.length - 1);
          chart.barWidth = Math.max(chart.barWidth || 18, 22);
          chart.rightEdgeIndex = Math.min(frames.length - 1 + 6, idx + 12);
          chart.autoY = true;
          chart.requestDraw();
          updateHudAndOhlc(frames[idx]);
        }
      }
      showToast(`Highlighted ${list.length || 1} AI Research bar${list.length === 1 ? '' : 's'} on ${targetDate || 'chart'}`, 'ok');
    }
  };

  // ==================== 12. INDICATORS PICKER MODAL & PRIOR SESSION SYNC ====================
  let indModalCategory = 'all';
  let indSelectedUid = null;
  const priorSessionSummaryCache = new Map();

  async function syncPriorSessionContext(date) {
    if (!date || date === 'LIVE' || !Array.isArray(state.sessions) || state.sessions.length < 2) {
      chart.setPriorSessionSummary?.(null);
      renderChartLegend();
      return;
    }
    const ordered = [...state.sessions].map(s => s.date).sort();
    const pos = ordered.indexOf(date);
    if (pos <= 0) {
      chart.setPriorSessionSummary?.(null);
      renderChartLegend();
      return;
    }
    const prevDate = ordered[pos - 1];
    if (priorSessionSummaryCache.has(prevDate)) {
      chart.setPriorSessionSummary?.(priorSessionSummaryCache.get(prevDate));
      renderChartLegend();
      return;
    }
    try {
      const prevSess = await api(`/api/session/${encodeURIComponent(prevDate)}`);
      const sum = window.BrainIndicatorsEngine?.summarizePriorSession?.(prevSess) || null;
      priorSessionSummaryCache.set(prevDate, sum);
      if (state.currentDate === date) {
        chart.setPriorSessionSummary?.(sum);
        renderChartLegend();
      }
    } catch {
      chart.setPriorSessionSummary?.(null);
    }
  }

  function persistCustomIndicators() {
    try {
      localStorage.setItem(CUSTOM_IND_KEY, JSON.stringify(state.customIndicators));
    } catch {}
    chart.setCustomIndicators?.(state.customIndicators);
    syncIndicatorsBadge();
    renderChartLegend();
  }

  function syncIndicatorsBadge() {
    const activeCount = state.customIndicators.filter(x => x.enabled && x.visible !== false).length;
    if ($('indActiveBadge')) $('indActiveBadge').textContent = String(activeCount);
    $('btnIndicators')?.classList.toggle('active', activeCount > 0);
    if ($('indStackCount')) $('indStackCount').textContent = String(state.customIndicators.length);
  }

  function addCustomIndicator(id, paramsOverride = {}) {
    const def = window.BrainIndicatorsEngine?.INDICATOR_BY_ID?.get(id);
    if (!def) return null;
    const uid = `${id}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const inst = {
      uid,
      id,
      enabled: true,
      visible: true,
      params: { ...def.defaultParams, ...paramsOverride }
    };
    state.customIndicators.push(inst);
    indSelectedUid = uid;
    persistCustomIndicators();
    renderIndicatorsModal();
    return inst;
  }

  function removeCustomIndicator(uid) {
    state.customIndicators = state.customIndicators.filter(x => x.uid !== uid);
    if (indSelectedUid === uid) {
      indSelectedUid = state.customIndicators[0]?.uid || null;
    }
    persistCustomIndicators();
    renderIndicatorsModal();
  }

  function toggleCustomIndicatorVisibility(uid) {
    const inst = state.customIndicators.find(x => x.uid === uid);
    if (!inst) return;
    inst.visible = inst.visible === false;
    persistCustomIndicators();
    renderIndicatorsModal();
  }

  function applyIndicatorPreset(presetId) {
    const preset = window.BrainIndicatorsEngine?.INDICATOR_PRESETS?.find(p => p.id === presetId);
    if (!preset) return;
    const next = [];
    for (const item of preset.items) {
      const def = window.BrainIndicatorsEngine.INDICATOR_BY_ID.get(item.id);
      if (!def) continue;
      next.push({
        uid: `${item.id}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        id: item.id,
        enabled: true,
        visible: true,
        params: { ...def.defaultParams, ...(item.params || {}) }
      });
    }
    state.customIndicators = next;
    indSelectedUid = next[0]?.uid || null;
    persistCustomIndicators();
    renderIndicatorsModal();
    showToast(`Applied "${preset.name}" indicator preset (${next.length} studies)`, 'ok');
  }

  function startAvwapAnchorPick(uid) {
    const inst = state.customIndicators.find(x => x.uid === uid);
    if (!inst) return;
    closeIndicatorsModal();
    chart.setAvwapAnchorMode?.(uid);
    $('avwapAnchorBanner')?.classList.remove('hidden');
    showToast('Click any candle on the chart to anchor AVWAP (Esc to cancel)', 'info');
  }

  function cancelAvwapAnchorPick() {
    chart.setAvwapAnchorMode?.(null);
    $('avwapAnchorBanner')?.classList.add('hidden');
  }

  function handleAvwapAnchorPick(uid, idx, frame) {
    cancelAvwapAnchorPick();
    const inst = state.customIndicators.find(x => x.uid === uid);
    if (!inst || !frame) return;
    inst.params.anchorMode = 'customBar';
    inst.params.anchorBarIdx = idx;
    inst.params.anchorTimeMs = Number(frame.bar?.[0]) || 0;
    persistCustomIndicators();
    if ($('indicatorsModal') && !$('indicatorsModal').classList.contains('hidden')) {
      renderIndicatorsModal();
    }
    showToast(`Anchored VWAP to bar #${frame.barIndex ?? idx} (${chart.fmtTime(frame.bar?.[0])})`, 'ok');
  }

  function getInstSummaryColor(inst, def) {
    const p = inst.params || def.defaultParams || {};
    return p.color || p.colorBull || p.color1 || p.colorMacd || p.colorAtr || p.colorHigh || p.colorBb || '#38bdf8';
  }

  function renderIndicatorsModal() {
    const eng = window.BrainIndicatorsEngine;
    if (!eng) return;

    // Presets bar
    const presetsEl = $('indPresetsList');
    if (presetsEl) {
      presetsEl.innerHTML = eng.INDICATOR_PRESETS.map(p =>
        `<button type="button" class="ind-preset-btn" data-ind-preset="${esc(p.id)}" title="${esc(p.desc)}">${esc(p.name)}</button>`
      ).join('');
      presetsEl.querySelectorAll('[data-ind-preset]').forEach(btn => {
        btn.addEventListener('click', () => applyIndicatorPreset(btn.dataset.indPreset));
      });
    }

    // Category tabs
    const tabsEl = $('indCategoryTabs');
    if (tabsEl) {
      tabsEl.innerHTML = eng.INDICATOR_CATEGORIES.map(c =>
        `<button type="button" class="ind-cat-tab ${indModalCategory === c.id ? 'active' : ''}" data-ind-cat="${esc(c.id)}">${esc(c.label)}</button>`
      ).join('');
      tabsEl.querySelectorAll('[data-ind-cat]').forEach(btn => {
        btn.addEventListener('click', () => {
          indModalCategory = btn.dataset.indCat;
          renderIndicatorsModal();
        });
      });
    }

    // Catalog cards
    const q = ($('indCatalogSearch')?.value || '').trim().toLowerCase();
    const listEl = $('indCatalogList');
    if (listEl) {
      const items = eng.INDICATOR_CATALOG.filter(def => {
        if (indModalCategory !== 'all' && def.category !== indModalCategory) return false;
        if (!q) return true;
        return `${def.name} ${def.shortName} ${def.desc} ${def.emittedTags.join(' ')}`.toLowerCase().includes(q);
      });
      if (!items.length) {
        listEl.innerHTML = '<div class="muted small" style="padding:18px;text-align:center">No indicators match your filter.</div>';
      } else {
        listEl.innerHTML = items.map(def => {
          const activeMatches = state.customIndicators.filter(x => x.id === def.id);
          const countTxt = activeMatches.length ? ` (${activeMatches.length})` : '';
          return `
            <div class="ind-cat-card">
              <div class="ind-cat-card-info">
                <div class="ind-cat-title-row">
                  <span class="ind-cat-name">${esc(def.name)}</span>
                  <span class="ind-cat-pane-meta">${def.pane === 'subpane' ? 'Sub-Pane' : 'Overlay'}</span>
                </div>
                <div class="ind-cat-desc">${esc(def.desc)}</div>
                <div class="ind-cat-tags">${esc(def.emittedTags.join(' · '))}</div>
              </div>
              <button type="button" class="nt-btn compact ${activeMatches.length ? 'primary' : ''}" data-ind-add="${esc(def.id)}">+ Add${countTxt}</button>
            </div>
          `;
        }).join('');
        listEl.querySelectorAll('[data-ind-add]').forEach(btn => {
          btn.addEventListener('click', () => addCustomIndicator(btn.dataset.indAdd));
        });
      }
    }

    // Active stack
    const stackEl = $('indActiveStack');
    if (stackEl) {
      if (!state.customIndicators.length) {
        stackEl.innerHTML = '<div class="muted small" style="padding:14px;text-align:center;border:1px dashed var(--border);border-radius:8px">No active custom indicators yet. Add one from the catalog or click a preset above.</div>';
      } else {
        if (!indSelectedUid || !state.customIndicators.some(x => x.uid === indSelectedUid)) {
          indSelectedUid = state.customIndicators[0].uid;
        }
        const eyeSvg = '<svg width="12" height="12" viewBox="0 0 16 16" fill="none"><path d="M1.5 8C3 5 5.3 3.5 8 3.5C10.7 3.5 13 5 14.5 8C13 11 10.7 12.5 8 12.5C5.3 12.5 3 11 1.5 8Z" stroke="currentColor" stroke-width="1.3"/><circle cx="8" cy="8" r="2" stroke="currentColor" stroke-width="1.3"/></svg>';
        stackEl.innerHTML = state.customIndicators.map(inst => {
          const def = eng.INDICATOR_BY_ID.get(inst.id);
          if (!def) return '';
          const vis = inst.visible !== false;
          const swCol = getInstSummaryColor(inst, def);
          const tfBadge = (inst.params?.timeframe && inst.params.timeframe !== 'chart')
            ? `<span class="ind-tf-badge">${esc(inst.params.timeframe)}</span>`
            : '';
          return `
            <div class="ind-stack-item ${inst.uid === indSelectedUid ? 'active' : ''} ${vis ? '' : 'hidden-inst'}" data-stack-uid="${esc(inst.uid)}">
              <div class="ind-stack-meta">
                <span class="ind-stack-swatch" style="background:${esc(swCol)}"></span>
                <span class="ind-stack-title">${esc(def.name)}</span>
                ${tfBadge}
                <span class="ind-stack-sub">${def.pane === 'subpane' ? 'Sub-Pane' : 'Overlay'}</span>
              </div>
              <div class="ind-stack-actions">
                <button type="button" class="nt-btn icon-only" data-stack-eye="${esc(inst.uid)}" title="${vis ? 'Hide' : 'Show'}">${eyeSvg}</button>
                <button type="button" class="nt-btn icon-only" data-stack-rm="${esc(inst.uid)}" title="Remove">✕</button>
              </div>
            </div>
          `;
        }).join('');
        stackEl.querySelectorAll('[data-stack-uid]').forEach(el => {
          el.addEventListener('click', () => {
            indSelectedUid = el.dataset.stackUid;
            renderIndicatorsModal();
          });
        });
        stackEl.querySelectorAll('[data-stack-eye]').forEach(btn => {
          btn.addEventListener('click', e => {
            e.stopPropagation();
            toggleCustomIndicatorVisibility(btn.dataset.stackEye);
          });
        });
        stackEl.querySelectorAll('[data-stack-rm]').forEach(btn => {
          btn.addEventListener('click', e => {
            e.stopPropagation();
            removeCustomIndicator(btn.dataset.stackRm);
          });
        });
      }
    }

    // Parameter Inspector
    const inspEl = $('indParamInspector');
    if (inspEl) {
      const inst = state.customIndicators.find(x => x.uid === indSelectedUid);
      const def = inst ? eng.INDICATOR_BY_ID.get(inst.id) : null;
      if (!inst || !def) {
        inspEl.innerHTML = '<div class="muted small">Select an active indicator above to tune its parameters, colors, and signal outputs.</div>';
      } else {
        const fieldsHtml = (def.paramSchema || []).map(p => {
          const val = inst.params[p.key] ?? def.defaultParams[p.key];
          if (p.type === 'bool') {
            return `
              <label class="ind-param-check">
                <input type="checkbox" data-ind-param="${esc(p.key)}" ${val ? 'checked' : ''}>
                <span>${esc(p.label)}</span>
              </label>
            `;
          }
          if (p.type === 'select') {
            const opts = (p.options || []).map(o => `<option value="${esc(o)}" ${String(val) === String(o) ? 'selected' : ''}>${esc(o)}</option>`).join('');
            return `
              <div class="ind-param-field">
                <label>${esc(p.label)}</label>
                <select class="nt-select" data-ind-param="${esc(p.key)}">${opts}</select>
              </div>
            `;
          }
          if (p.type === 'color') {
            return `
              <div class="ind-param-field">
                <label>${esc(p.label)}</label>
                <input type="color" class="nt-input" data-ind-param="${esc(p.key)}" value="${esc(String(val || '#38bdf8'))}">
              </div>
            `;
          }
          return `
            <div class="ind-param-field">
              <label>${esc(p.label)}</label>
              <input type="number" class="nt-input" data-ind-param="${esc(p.key)}" value="${esc(String(val))}" min="${p.min ?? ''}" max="${p.max ?? ''}" step="${p.step ?? 1}">
            </div>
          `;
        }).join('');

        const anchorBtnHtml = inst.id === 'anchoredVwap'
          ? `<button type="button" class="nt-btn compact primary" id="btnIndPickAvwap">Anchor on Chart</button>`
          : '';

        inspEl.innerHTML = `
          <div class="ind-insp-hdr">
            <div>
              <strong style="font-size:12.5px">${esc(def.name)}</strong>
              ${inst.id === 'anchoredVwap' && inst.params.anchorMode === 'customBar' && inst.params.anchorTimeMs ? `<span class="muted small mono" style="margin-left:6px">(${esc(chart.fmtTime(inst.params.anchorTimeMs))})</span>` : ''}
            </div>
            <div style="display:flex;gap:6px">
              ${anchorBtnHtml}
              <button type="button" class="nt-btn compact" id="btnIndResetParams">Reset Defaults</button>
            </div>
          </div>
          <div class="ind-param-grid">${fieldsHtml}</div>
          <div class="ind-insp-signals">
            <span style="color:var(--text-muted)">Combination Lab &amp; MCP Signals:</span> ${esc(def.emittedTags.join(' · '))}
          </div>
        `;

        inspEl.querySelectorAll('[data-ind-param]').forEach(el => {
          const key = el.dataset.indParam;
          const schema = def.paramSchema.find(s => s.key === key);
          const applyVal = () => {
            if (schema?.type === 'bool') inst.params[key] = Boolean(el.checked);
            else if (schema?.type === 'int') inst.params[key] = Math.round(Number(el.value) || def.defaultParams[key]);
            else if (schema?.type === 'float') inst.params[key] = Number(el.value) || def.defaultParams[key];
            else if (schema?.type === 'select' && typeof def.defaultParams[key] === 'number') inst.params[key] = Number(el.value);
            else inst.params[key] = el.value;
            persistCustomIndicators();
            if (schema?.type === 'color') renderIndicatorsModal();
          };
          el.addEventListener(schema?.type === 'color' ? 'input' : 'change', applyVal);
        });

        inspEl.querySelector('#btnIndResetParams')?.addEventListener('click', () => {
          inst.params = { ...def.defaultParams };
          persistCustomIndicators();
          renderIndicatorsModal();
        });
        inspEl.querySelector('#btnIndPickAvwap')?.addEventListener('click', () => startAvwapAnchorPick(inst.uid));
      }
    }
    syncIndicatorsBadge();
  }

  function openIndicatorsModal(focusUid = null) {
    if (focusUid) indSelectedUid = focusUid;
    renderIndicatorsModal();
    $('indicatorsModal')?.classList.remove('hidden');
    setTimeout(() => $('indCatalogSearch')?.focus(), 15);
  }

  function closeIndicatorsModal() {
    $('indicatorsModal')?.classList.add('hidden');
  }

  function syncChartTimeframeUI() {
    const tf = chart.chartTimeframe || '40R';
    document.querySelectorAll('#chartTfGroup [data-chart-tf]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.chartTf === tf);
    });
    const instEl = $('tbInstrument');
    if (instEl) {
      if (state.appMode === 'live') {
        instEl.textContent = `NQ · LIVE ${tf}`;
        instEl.title = `NQ Live Feed · ${tf} Bars (Africa/Cairo)`;
      } else {
        instEl.textContent = `NQ · ${tf}`;
        const rawSrc = state.session?._source || state.session?.coverage?.quoteSource || 'Cached';
        instEl.title = `NQ · ${tf} (${tf === '40R' ? 'Volumetric' : 'Africa/Cairo'}) · ${rawSrc}`;
      }
    }
  }

  function applyChartTimeframe(tf) {
    const next = ['40R', '1m', '5m', '15m', '30m'].includes(tf) ? tf : '40R';
    if (next === chart.chartTimeframe && state.session) {
      syncChartTimeframeUI();
      return;
    }
    const viewSess = chart.setChartTimeframe(next);
    if (chart.session || viewSess) {
      state.session = chart.session || viewSess;
    }
    const frames = state.session?.frames || [];
    const total = frames.length;
    $('barScrubber').max = Math.max(0, total - 1);
    const idx = Math.max(0, Math.min(total - 1, chart.replayIndex ?? (total - 1)));
    state.selectedBarIdx = idx;
    updateScrubberUI(idx);
    if (total && frames[idx]) {
      updateHudAndOhlc(frames[idx]);
      updateBottomDock(frames[idx]);
      renderChartLegend(frames[idx]);
    }
    updateSessionStatsUI(state.session);
    syncChartTimeframeUI();
    showToast(`Chart timeframe: ${next} (${next === '40R' ? 'Native Volumetric' : 'Africa/Cairo'})`, 'info');
  }

  function initIndicatorsModal() {
    chart.setCustomIndicators?.(state.customIndicators);
    syncIndicatorsBadge();
    $('btnIndicators')?.addEventListener('click', () => openIndicatorsModal());
    $('btnCloseIndicators')?.addEventListener('click', () => closeIndicatorsModal());
    $('indicatorsModal')?.addEventListener('click', e => {
      if (e.target === $('indicatorsModal')) closeIndicatorsModal();
    });
    $('indCatalogSearch')?.addEventListener('input', () => renderIndicatorsModal());
    $('btnIndClearAll')?.addEventListener('click', () => {
      state.customIndicators = [];
      indSelectedUid = null;
      persistCustomIndicators();
      renderIndicatorsModal();
    });
    $('btnCancelAvwapAnchor')?.addEventListener('click', () => cancelAvwapAnchorPick());
  }

  init();
  window.BrainResearchUI?.init?.();
})();
