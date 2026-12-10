// Builds Brain-Output-Inventory.md from the two original indicator sources.
// Calculation always runs in the C# host (the original sources are compiled in).
// The remaining columns describe how far each output is wired into the replay chart.
const fs = require('node:fs');

const sources = ['OrderFlowContextBrain.cs', 'smartDeepEffortsNQ.cs'];
const Y = 'yes', P = 'partial', N = 'no', L2 = 'n/a (L2)';

// name: [calculation, timing, text, color, position, settings, chart display, evidence]
const status = {
  // --- agreement / signals ---
  DrawAgreementSignals: [Y, Y, P, P, Y, Y, P, 'proposals+deferred per bar, star and bracket lines; original entry pills not byte-identical'],
  // --- generic drawing helpers ---
  DrawArea: [Y, Y, P, P, Y, Y, P, 'rect/line/ellipse commands captured when OnRender runs (signals-mode samples)'],
  // --- direction strip ---
  DrawDirectionStrip: [Y, Y, Y, Y, Y, Y, Y, 'seven-row PRICE/CVD/TAPE/DOM/LIQ/BRAIN/NEXT strip drawn per bar'],
  DrawDirectionStripHover: [Y, Y, P, P, Y, Y, Y, 'per-row tooltip from the exported DirectionStrip notes'],
  // --- deep efforts ---
  DrawDeepEffortZones: [Y, Y, P, Y, Y, Y, Y, 'effort bands drawn from live zone state'],
  DrawDeepEffortStudies: [Y, Y, P, Y, Y, Y, Y, 'CVD dots drawn per bar; EMA20 line obeys DeepEffortShowEma20, which is False in all seven session settings (so correctly absent)'],
  DrawDeepEffortSignals: [Y, Y, Y, Y, Y, Y, Y, 'effort signal pills with label and score'],
  DrawTapeGlowAndPhaseStarts: [Y, Y, N, P, N, Y, P, 'phase-start tags drawn; tape speed/response in HUD; radial tape glow not reproduced'],
  DrawPhaseStart: [Y, Y, Y, Y, Y, Y, Y, 'phase-start tag and guide line at the engine phase bar'],
  // --- HVN ---
  DrawAtasHvn: [Y, Y, P, Y, Y, Y, Y, 'HVN histograms and POC rows drawn from exported nodes'],
  DrawBubble: [Y, Y, P, Y, Y, Y, Y, 'absorption bubble callouts at heavy bid/ask tick'],
  // --- levels & profiles ---
  DrawAnalyticalLevels: [Y, Y, Y, Y, Y, Y, Y, 'developing POC/VAH/VAL/VWAP lines plus analytical signal arrows'],
  DrawSessionVolumeProfiles: [Y, Y, P, Y, Y, Y, Y, 'POC/VAH/VAL per bar plus session volume histogram'],
  DrawHistoricalAndSessionLevels: [Y, Y, P, Y, Y, Y, Y, 'session POC/VAH/VAL plus historical POC lines'],
  // --- L2 / depth ---
  DrawLiveDepthShading: [L2, L2, N, N, N, Y, L2, 'needs Level 2 depth feed'],
  DrawDomChanges: [L2, L2, N, N, N, Y, L2, 'needs Level 2 depth feed'],
  DrawAtasFullDomLadder: [L2, L2, N, N, N, Y, L2, 'needs Level 2 depth feed'],
  DrawStopProfileHistogram: [Y, Y, P, Y, Y, Y, Y, 'trade-tick stop profile (OnMarketData trades only; not L2)'],
  // --- zones ---
  DrawRetest50Zones: [Y, Y, P, Y, Y, Y, Y, 'retest bands per bar + lifecycle list'],
  DrawPersistentZones: [Y, Y, P, Y, Y, Y, Y, 'absorption bands per bar + lifecycle list'],
  DrawStackedImbalanceZones: [Y, Y, P, Y, Y, Y, Y, 'stack bands + Stack/Touch/Hold/Invalidated list'],
  DrawZoneMilestones: [Y, Y, N, Y, Y, Y, Y, 'touch ring and hold dot at zone center'],
  // --- markers ---
  DrawVectorMarkersAndPills: [Y, Y, Y, Y, Y, Y, Y, 'all marker kinds drawn with their vector shape and pill'],
  DrawVectorLightning: [Y, Y, Y, Y, Y, Y, Y, 'lightning glyph for Sweep/AggressiveSweep'],
  DrawVectorDiamond: [Y, Y, Y, Y, Y, Y, Y, 'diamond glyph for ZoneReaction/Choch/EarlyAbsorption'],
  DrawVectorChevron: [Y, Y, Y, Y, Y, Y, Y, 'double-chevron glyph for AggressiveSweep'],
  // --- HUD ---
  DrawHudFallback: [Y, Y, P, P, P, Y, P, 'replay HUD shows regime/structure/delta/CVD/tape/effort/votes'],
  DrawPremiumHud: [Y, Y, P, P, P, Y, P, 'original panel layout not byte-identical; data fields shown'],
  // --- marker kinds ---
  Bos: [Y, Y, Y, Y, Y, Y, Y, 'pill at bar/price'],
  Choch: [Y, Y, Y, Y, Y, Y, Y, 'pill at bar/price'],
  Sweep: [Y, Y, Y, Y, Y, Y, Y, 'lightning glyph at bar/price'],
  AggressiveSweep: [Y, Y, Y, Y, Y, Y, Y, 'chevron glyph at bar/price'],
  ZoneReaction: [Y, Y, Y, Y, Y, Y, Y, 'pill at bar/price'],
  EarlyAbsorption: [Y, Y, Y, Y, Y, Y, Y, 'diamond glyph at bar/price'],
  Retest50Entry: [Y, Y, Y, Y, Y, Y, Y, 'pill at bar/price'],
  StopRun: [Y, Y, Y, Y, Y, Y, Y, 'pill at bar/price'],
  Iceberg: [L2, L2, N, N, N, Y, L2, 'needs Level 2 depth'],
  HeatmapWallAbsorb: [L2, L2, N, N, N, Y, L2, 'needs Level 2 depth'],
  HeatmapWallPull: [L2, L2, N, N, N, Y, L2, 'needs Level 2 depth'],
  // --- smartDeepEffortsNQ Draw.* calls ---
  // Hosted mode routes the same signal through HostedSignalLabel (drawn as effort pills),
  // so the raw Draw.* events are normally empty; the event layer still renders them if present.
  'Draw.TriangleUp': [Y, Y, P, P, Y, Y, P, 'event layer ready; hosted mode exposes arrows as effort pills instead'],
  'Draw.TriangleDown': [Y, Y, P, P, Y, Y, P, 'event layer ready; hosted mode exposes arrows as effort pills instead'],
  'Draw.Text': [Y, Y, P, P, Y, Y, P, 'event layer ready; hosted mode exposes text as effort pills instead'],
  'Draw.TextFixed': [Y, Y, P, P, P, Y, P, 'fixed text layer ready; hosted mode only emits the error message'],
  'Draw.Dot': [Y, Y, P, P, Y, Y, P, 'event layer ready; hosted mode exposes dots as effort pills instead']
};

const lines = [];
const push = s => lines.push(s);
const cell = v => String(v).replaceAll('|', '\\|');
const row = (name, src, at, s) => {
  const tested = s[6] === L2 ? 'n/a (L2)'
    : (s[6] === Y || s[6] === P) ? 'browser smoke (7 sessions); no NT8 parity'
    : 'none';
  return `| ${cell(name)} | ${src}:${at} | ${s.slice(0, 7).join(' | ')} | ${tested} | ${cell(s[7])} |`;
};

push('# Brain Output Inventory');
push('');
push('Generated by `nq-build-output-inventory.cjs` from `OrderFlowContextBrain.cs` and `smartDeepEffortsNQ.cs`.');
push('Calculation and timing run inside `BrainStandaloneHost`, which compiles both original sources unchanged.');
push('The other columns describe the replay chart (`NQ-Brain-Local-Replay.html`). `n/a (L2)` means the output needs Level 2 depth data, which is not present in the exports.');
push('Stop Profile is not a Level 2 output: `DrawStopProfileHistogram` reads `_stopProfileBuy/_stopProfileSell`, which are filled from trade ticks in `OnMarketData`, so it is implemented from the exports.');
push('Quotes: separate Bid/Ask exports are authoritative inside the window they cover; the BBO embedded in Last is replayed as synthetic Bid/Ask for the head/tail they do not cover (11-27 before 00:00, 12-02 after 16:11, and the five sessions with no separate export).');
push('');
push('Legend: **yes** implemented, **partial** implemented with a documented gap, **no** not implemented, **n/a (L2)** unavailable without depth data.');
push('');

const summary = { yes: 0, partial: 0, no: 0, l2: 0 };
for (const s of Object.values(status)) {
  const display = s[6];
  if (display === L2) summary.l2++;
  else if (display === Y) summary.yes++;
  else if (display === P) summary.partial++;
  else summary.no++;
}
push(`Summary of chart display: ${summary.yes} fully drawn, ${summary.partial} partial, ${summary.no} missing, ${summary.l2} blocked on Level 2.`);
push('');
push('## Items');
push('');
push('| Output | Source | Calc | Timing | Text | Color | Position | Settings | Chart display | Tested | Evidence / gap |');
push('|---|---|---|---|---|---|---|---|---|---|---|');

const seen = new Set();
for (const file of sources) {
  const text = fs.readFileSync(file, 'utf8');
  const linesOf = text.split(/\r?\n/);
  // Draw method definitions
  linesOf.forEach((line, i) => {
    const m = line.match(/(?:private|internal|public|protected)?\s*(?:void|override void)\s+(Draw[A-Za-z0-9_]+)\s*\(/);
    if (m && status[m[1]] && !seen.has(m[1])) { seen.add(m[1]); push(row(m[1], file, i + 1, status[m[1]])); }
  });
  // MarkerKind uses
  linesOf.forEach((line, i) => {
    for (const m of line.matchAll(/MarkerKind\.([A-Za-z0-9_]+)/g)) {
      const name = m[1];
      if (seen.has('kind:' + name)) continue;
      seen.add('kind:' + name);
      if (status[name]) push(row(name + ' (marker)', file, i + 1, status[name]));
    }
  });
  // Draw.* calls
  linesOf.forEach((line, i) => {
    for (const m of line.matchAll(/\bDraw\.([A-Za-z0-9_]+)\s*\(/g)) {
      const key = 'Draw.' + m[1];
      if (seen.has(key)) continue;
      seen.add(key);
      if (status[key]) push(row(key, file, i + 1, status[key]));
    }
  });
}
push('');
push('## Not in the table');
push('');
push('- `OnRender` internals beyond the listed Draw methods (raw Direct2D primitives): rect/line/ring/dot/text/geometry/stroked-rect commands are recorded by the shim; `renderSamples` keeps only the first 40 commands per sample in signals mode, so the replay chart uses the structured per-bar data for most layers.');
push('- Market-depth outputs (DOM ladder, heatmap, wall markers, icebergs) are marked `n/a (L2)`; the exports contain trades and quotes only.');
push('- Sound alerts and NinjaTrader UI hover events are outside the replay scope; the direction-strip hover is re-implemented in the browser.');
push('');
push('## How the chart layers were tested');
push('');
push('- `nq-test-host-replay-view.cjs` checks the saved view data structurally: every frame has bar/levels/context/pattern/bands/footprint/analytical, zone and fill indices resolve to frames, zone tops are above bottoms, and every session declares `coverage.quoteSource`.');
push('- `nq-test-reference-parity.cjs` compares NT8 window bar counts, the 8,609-bar 2026-11-25 record field by field, the 277/277 stack event bars, and the saved signal counts.');
push('- The seven-day engine output was produced twice and compared byte for byte (excluding audit paths); the run is deterministic.');
push('- The chart was opened in the in-app browser for all seven sessions with the console checked for errors; every layer above renders from the saved data, and hover is exercised on bars and on the direction strip.');
push('- Reference gaps are listed per row in the evidence column. A layer marked **yes** means it is drawn from original-source data, not that it matches NinjaTrader pixel for pixel.');
fs.writeFileSync('Brain-Output-Inventory.md', lines.join('\n') + '\n');
console.log('wrote Brain-Output-Inventory.md', summary);
