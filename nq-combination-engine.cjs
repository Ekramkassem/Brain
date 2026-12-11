'use strict';

/**
 * Unified Multi-Day Combinatorial Strategy & PF-Pooling Engine for OrderFlow Brain Studio.
 * Normalizes all sessions (NT8 historical exports, Databento TBBO, live-saved sessions)
 * onto a single Africa/Cairo timeline, discovers 1,000+ deduplicated 1/2/3-atom signal
 * combinations, precomputes O(1) exit paths across a 13×14 (182) SL/TP grid, and supports
 * PF-threshold portfolio pooling with shared-signal confluence filtering.
 */

const STOP_GRID = [4, 6, 8, 10, 12, 14, 16, 19, 22, 26, 30, 35, 40];
const TARGET_GRID = [4, 6, 8, 10, 12, 15, 19, 22, 26, 30, 35, 40, 45, 50];
const FEE_PTS = 0.25;
const MAX_COMBOS = 1500;
const indicatorsEngine = require('./app/indicators-engine.js');

const cairoPartsFmt = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Cairo',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false
});

function getCairoMinutes(ms) {
  try {
    const parts = cairoPartsFmt.format(new Date(ms)).split(':');
    return Number(parts[0]) * 60 + Number(parts[1]);
  } catch {
    return 0;
  }
}

function fmtCairoTime(ms) {
  try {
    return cairoPartsFmt.format(new Date(ms));
  } catch {
    return '--:--:--';
  }
}

function getPeriodOfFrame(ms) {
  // 16:30 Cairo = 09:30 NY cash open
  return getCairoMinutes(ms) < (16 * 60 + 30) ? 0 : 1;
}

function horizonMs(horizon) {
  if (horizon === '5m') return 5 * 60 * 1000;
  if (horizon === '15m') return 15 * 60 * 1000;
  if (horizon === '30m') return 30 * 60 * 1000;
  return 0; // 'none' -> SL/TP only until end of session
}

// ==================== DATASET CACHE & SIGNAL EXTRACTION ====================
const datasetCache = new Map();

function buildDatasetFingerprint(sessions, horizon) {
  return sessions.map(s => `${s.date || '?'}:${s.frames?.length || 0}`).join('|') + `::${horizon}`;
}

function addZoneTags(tags, text) {
  if (!text) return;
  const s = String(text).toLowerCase();
  if (s.includes('abs')) tags.add('Zone Absorption');
  if (s.includes('imb') || s.includes('stack')) tags.add('Zone Imbalance');
  if (s.includes('hvn')) tags.add('Zone Hvn');
  if (s.includes('anchored')) tags.add('Zone AnchoredVwap');
  else if (s.includes('vwapband') || s.includes('vwap band')) tags.add('Zone VwapBand');
  else if (s.includes('vwap')) tags.add('Zone Vwap');
  if (s.includes('poc')) tags.add('Zone ProfilePoc');
  if (s.includes('val') || s.includes('vah')) tags.add('Zone ProfileVal');
  if (s.includes('delta')) tags.add('Zone DeltaProfile');
  if (s.includes('wall')) tags.add('WALL');
}

function prepareDataset(sessions, horizon = '15m') {
  const fp = buildDatasetFingerprint(sessions, horizon);
  if (datasetCache.has(fp)) return datasetCache.get(fp);

  const maxMs = horizonMs(horizon);
  const sessionList = [];
  const signals = [];

  let prevSessionSummary = null;

  for (let sIdx = 0; sIdx < sessions.length; sIdx++) {
    const sess = sessions[sIdx];
    const frames = (sess?.frames || []).filter(f => f && !f.isForming && Array.isArray(f.bar));
    const n = frames.length;
    if (n < 10) continue;

    const date = sess.date || frames[0]?.traceId?.split(':')[1] || `Session-${sIdx + 1}`;
    const mySessIdx = sessionList.length;
    sessionList.push({ date, bars: n });

    const indSigRes = indicatorsEngine.computeCanonicalSignalsForSession(frames, { priorSession: prevSessionSummary });
    prevSessionSummary = indicatorsEngine.summarizePriorSession(sess);

    const barToIdx = new Map();
    for (let i = 0; i < n; i++) {
      if (frames[i].barIndex != null) barToIdx.set(frames[i].barIndex, i);
    }

    // Index CVDDivergencePro events by bar
    const cvdAtBar = new Array(n).fill(null);
    for (const d of sess.cvdDraws || []) {
      if (d.onPricePanel || d.kind !== 'Text' || !d.text) continue;
      const i = barToIdx.get(d.bar);
      if (i == null) continue;
      const col = String(d.color || '').toUpperCase();
      const isBull = (d.yPixelOffset || 0) < 0 || col.includes('00FFFF') || col.includes('FFD700');
      const txt = String(d.text).toUpperCase();
      cvdAtBar[i] = {
        dir: isBull ? 1 : -1,
        isDiv: txt.includes('DIV'),
        isAbs: txt.includes('ABS'),
        isSwp: txt.includes('SWP')
      };
    }

    // Per-bar helper flags for fast same-bar / prev-bar lookup
    const heavyDir = new Int8Array(n);
    const stopRunDir = new Int8Array(n);
    const lightningDir = new Int8Array(n);
    const fastStreak = new Uint8Array(n);

    for (let i = 0; i < n; i++) {
      const f = frames[i];
      if (f.heavy) {
        if ((f.heavy.bid || 0) > (f.heavy.ask || 0) && f.heavy.bid > 0) heavyDir[i] = 1;
        else if ((f.heavy.ask || 0) > (f.heavy.bid || 0) && f.heavy.ask > 0) heavyDir[i] = -1;
      }
      if (f.directionStrip?.directions?.length >= 7) {
        const dirs = f.directionStrip.directions;
        let bullVotes = 0, bearVotes = 0;
        for (let r = 0; r < 7; r++) {
          if (dirs[r] > 0) bullVotes++;
          else if (dirs[r] < 0) bearVotes++;
        }
        f._stripBullVotes = bullVotes;
        f._stripBearVotes = bearVotes;
      }
      if (f.stopRunSignal) stopRunDir[i] = f.stopRunSignal > 0 ? 1 : -1;
      for (const [kind, dir] of f.markers || []) {
        if (!dir) continue;
        if (kind === 'StopRun') stopRunDir[i] = dir > 0 ? 1 : -1;
        else if (kind === 'Lightning' || kind === 'FastTape') lightningDir[i] = dir > 0 ? 1 : -1;
      }
      if (f.tapeFast && f.tapeDir) lightningDir[i] = f.tapeDir > 0 ? 1 : -1;
      fastStreak[i] = f.tapeFast ? ((i > 0 ? fastStreak[i - 1] : 0) + 1) : 0;
    }

    const hasNearCvd = (idx, side) => {
      for (let k = Math.max(0, idx - 2); k <= Math.min(n - 1, idx + 2); k++) {
        if (cvdAtBar[k]?.dir === side) return cvdAtBar[k];
      }
      return null;
    };

    for (let i = 0; i < n - 1; i++) {
      const f = frames[i];
      const sides = new Map(); // side -> primary rule label
      const setSide = (dir, ruleName) => {
        if (!dir) return;
        const s = dir > 0 ? 1 : -1;
        if (!sides.has(s)) sides.set(s, ruleName);
      };

      if (f.agreement?.dir || f.agreement?.direction) {
        setSide(f.agreement.dir || f.agreement.direction, '★ Agreement');
      } else if ((f.proposed?.votes || 0) >= 5 && (f.proposed?.dir || f.proposed?.direction)) {
        setSide(f.proposed.dir || f.proposed.direction, '★ Agreement');
      }
      if (f.deferred?.dir || f.deferred?.direction) setSide(f.deferred.dir || f.deferred.direction, 'Deferred');
      if (f.earlyAbsSignal) setSide(f.earlyAbsSignal, 'Early Absorption');
      if (f.reaction) setSide(f.reaction, 'Zone RXN');
      if (f.retest50Signal) setSide(f.retest50Signal, '50% Retest');
      if (f.stopRunSignal) setSide(f.stopRunSignal, 'Stop Run');
      if (f.effortLabel && Math.abs(f.effortScore || 0) >= 6) setSide(f.effortScore > 0 ? 1 : -1, 'Deep Effort');
      if (cvdAtBar[i]) setSide(cvdAtBar[i].dir, cvdAtBar[i].isDiv ? 'CVD Div' : cvdAtBar[i].isAbs ? 'CVD Abs' : 'CVD Sweep');
      if (heavyDir[i]) setSide(heavyDir[i], 'Heavy Absorption');
      if (f._stripBullVotes >= 5) setSide(1, 'Strip 5+ Consensus');
      else if (f._stripBearVotes >= 5) setSide(-1, 'Strip 5+ Consensus');
      if (f.effortLabel && String(f.effortLabel).toUpperCase().includes('A+') && Math.abs(f.effortScore || 0) >= 8) {
        setSide(f.effortScore > 0 ? 1 : -1, 'A+ EXHAUST');
      }
      const openPx = Number(f.bar[1]), closePx = Number(f.bar[4]), barD = Number(f.bar[6] ?? f.delta ?? 0);
      if (closePx > openPx && barD < -35) setSide(1, 'Delta Flip Trap');
      else if (closePx < openPx && barD > 35) setSide(-1, 'Delta Flip Trap');

      for (const [kind, dir] of f.markers || []) {
        if (!dir) continue;
        if (kind === 'EarlyAbsorption') setSide(dir, 'Early Absorption');
        else if (kind === 'ZoneReaction') setSide(dir, 'Zone RXN');
        else if (kind === 'Retest50Entry') setSide(dir, '50% Retest');
        else if (kind === 'StopRun') setSide(dir, 'Stop Run');
        else if (kind === 'Bos' || kind === 'Choch') setSide(dir, 'BOS/CHoCH');
        else if (kind === 'Sweep' || kind === 'AggressiveSweep') setSide(dir, 'SWEEP');
      }

      const coreSides = new Set(sides.keys());
      const indBar = indSigRes.barData[i];
      if (indBar) {
        for (const t of indBar.bullTriggers) setSide(1, t);
        for (const t of indBar.bearTriggers) setSide(-1, t);
      }

      if (!sides.size) continue;

      const entryTime = f.bar[0];
      const entryPrice = Number(f.bar[4]);
      if (!Number.isFinite(entryPrice) || entryPrice <= 0) continue;

      const barDelta = Number(f.bar[6] ?? f.delta ?? 0);
      const allowed = f.allowedDir === 'LongOnly' ? 1 : f.allowedDir === 'ShortOnly' ? -1 : 0;
      const period = getPeriodOfFrame(entryTime);

      // Precompute forward exit bars once per (session, bar) for both sides?
      // Better: per candidate signal (only ~600-2000 signals total across all sessions!)
      for (const [side, primaryRule] of sides.entries()) {
        const tags = new Set();
        if (coreSides.has(side)) tags.add('All accepted');
        tags.add(primaryRule);
        if (indBar) {
          const indTrigs = side > 0 ? indBar.bullTriggers : indBar.bearTriggers;
          const indSideCtx = side > 0 ? indBar.bullTags : indBar.bearTags;
          if (indTrigs.length) tags.add('IND:All Signals');
          for (const t of indTrigs) tags.add(t);
          for (const c of indBar.allTags) tags.add(c);
          for (const c of indSideCtx) tags.add(c);
        }

        if (f.agreement || (f.proposed?.votes || 0) >= 5) tags.add('★ Agreement');
        if (f.deferred) tags.add('Deferred');
        if (f.earlyAbsSignal === side) tags.add('Early Absorption');
        if (f.reaction === side) tags.add('Zone RXN');
        if (f.retest50Signal === side) tags.add('50% Retest');
        if (f.stopRunSignal === side) tags.add('Stop Run');

        let hasExhaust = false;
        if (f.effortLabel && ((f.effortScore || 0) * side > 0)) {
          tags.add('Deep Effort');
          if (String(f.effortLabel).toUpperCase().includes('EXHAUST')) hasExhaust = true;
          if (Math.abs(f.effortScore || 0) >= 8) tags.add('Score 8+');
        }
        for (const [kind, dir, , , isStar] of f.markers || []) {
          if (dir && ((dir > 0 ? 1 : -1) === side)) {
            if (kind === 'ZoneReaction') { tags.add('Zone RXN'); if (isStar) tags.add('★ Strong RXN'); }
            else if (kind === 'EarlyAbsorption') tags.add('Early Absorption');
            else if (kind === 'Retest50Entry') tags.add('50% Retest');
            else if (kind === 'StopRun') tags.add('Stop Run');
            else if (kind === 'Bos' || kind === 'Choch') tags.add('BOS/CHoCH');
            else if (kind === 'Sweep' || kind === 'AggressiveSweep') tags.add('SWEEP');
            else if (String(kind).toUpperCase().includes('EXHAUST')) hasExhaust = true;
          }
        }
        if (hasExhaust) tags.add('EXHAUST');

        const nearCvd = hasNearCvd(i, side);
        if (nearCvd) {
          if (nearCvd.isDiv) tags.add('CVD Div');
          if (nearCvd.isAbs) tags.add('CVD Abs');
          if (nearCvd.isSwp) tags.add('CVD Sweep');
          if (f.reaction === side || f.earlyAbsSignal === side || f.retest50Signal === side) {
            tags.add('ZONE+CVD');
          }
        }
        const cvdMove = i >= 3 ? Math.abs((f.cumulativeDelta || 0) - (frames[i - 3].cumulativeDelta || 0)) : 0;
        if (cvdMove >= 150) tags.add('CVD points 3+');

        if (barDelta * side > 0) tags.add('Agreeing delta');
        else if (barDelta * side < 0) tags.add('Opposing delta');

        if (allowed === 0 || allowed === side) tags.add('Brain aligned');
        if (allowed !== 0 && allowed !== side) tags.add('Brain opposite');

        if (f.regime) {
          const r = String(f.regime);
          if (r === 'RangeRotation' || r === 'TrendUp' || r === 'TrendDown' || r === 'FailedAuctionUp' || r === 'FailedAuctionDown') {
            tags.add(r);
          }
        }

        if (heavyDir[i] === side) tags.add('Heavy absorption same bar');
        if (i > 0 && heavyDir[i - 1] === side) tags.add('Heavy absorption prev bar');

        if (f.tapeFast) {
          tags.add('Fast tape');
          if (fastStreak[i] >= 2) tags.add('Fast streak 2+');
          if (f.tapeDir === side) tags.add('Fast aligned progress');
          else if (f.tapeDir === -side) tags.add('Fast directional stall');
        } else {
          tags.add('Normal tape');
        }
        if (f.tapeResponse && String(f.tapeResponse).toLowerCase().includes('progress')) tags.add('Tape progress');
        if (f.tapeResponse && String(f.tapeResponse).toLowerCase().includes('stall')) tags.add('Tape low progress');

        if (stopRunDir[i] === side) tags.add('STOP same bar');
        if (i > 0 && stopRunDir[i - 1] === side) tags.add('STOP prev bar');
        if (lightningDir[i] === side) tags.add('Lightning agrees');
        if (i > 0 && lightningDir[i - 1] === side) tags.add('Lightning prev agrees');

        addZoneTags(tags, f.zoneRead);
        addZoneTags(tags, f.context);
        addZoneTags(tags, side > 0 ? f.bullAudit : f.bearAudit);
        addZoneTags(tags, f.hud?.wall);

        // New Trigger & Context Tags (Strip, Profile, Structure, Candle/Volume, EMA, HUD)
        if (f._stripBullVotes >= 5 && side === 1) tags.add('Strip 5+ Consensus');
        if (f._stripBearVotes >= 5 && side === -1) tags.add('Strip 5+ Consensus');
        if (f.directionStrip?.directions?.length >= 7) {
          const ds = f.directionStrip.directions;
          if (ds[0] === side) tags.add('Strip PRICE agrees');
          if (ds[1] === side) tags.add('Strip CVD agrees');
          if (ds[2] === side) tags.add('Strip TAPE agrees');
          if (ds[6] === side) tags.add('Strip NEXT agrees');
          const agreeCnt = side === 1 ? (f._stripBullVotes || 0) : (f._stripBearVotes || 0);
          if (agreeCnt >= 4) tags.add('Strip 4+ rows agree');
        }
        if (f.profileShape === 'P-SHAPE') tags.add('Profile P-Shape');
        else if (f.profileShape === 'b-SHAPE') tags.add('Profile b-Shape');
        else if (f.profileShape === 'D-SHAPE') tags.add('Profile D-Shape');

        if (f.structure) {
          const st = String(f.structure).toUpperCase();
          if (st.includes('BOS') && ((st.includes('UP') && side === 1) || (st.includes('DN') && side === -1))) tags.add('Struct BOS aligned');
          if (st.includes('CHOCH') && ((st.includes('UP') && side === 1) || (st.includes('DN') && side === -1))) tags.add('Struct CHoCH aligned');
          if (st.includes('SWEEP') && ((st.includes('BULL') && side === 1) || (st.includes('BEAR') && side === -1))) tags.add('Struct Sweep aligned');
        }
        for (const [kind, dir] of f.markers || []) {
          if (dir && ((dir > 0 ? 1 : -1) === side)) {
            if (kind === 'Bos') tags.add('BOS');
            else if (kind === 'Choch') tags.add('CHoCH');
          }
        }
        if (f.effortLabel && String(f.effortLabel).toUpperCase().includes('A+') && (f.effortScore || 0) * side > 0) {
          tags.add('A+ EXHAUST');
        }
        const oPx = Number(f.bar[1]), cPx = Number(f.bar[4]), vol = Number(f.bar[5] || 0);
        if ((cPx > oPx && side === 1) || (cPx < oPx && side === -1)) tags.add('Close agrees');
        else if ((cPx < oPx && side === 1) || (cPx > oPx && side === -1)) tags.add('Close opposes');
        if (vol >= 200) tags.add('High Volume (200+)');
        else if (vol > 0 && vol <= 60) tags.add('Low Volume (<=60)');
        if (f.effortEma > 0 && ((cPx > f.effortEma && side === 1) || (cPx < f.effortEma && side === -1))) {
          tags.add('EMA20 aligned');
        }
        if (f.hud) {
          if ((side === 1 && (f.hud.bullProb || 0) >= 60) || (side === -1 && (f.hud.bearProb || 0) >= 60)) {
            tags.add('HUD Prob 60%+');
          }
          if (f.hud.cvdTrain) tags.add('CVD Freight Train');
        }
        if ((cPx > oPx && barDelta < -35 && side === 1) || (cPx < oPx && barDelta > 35 && side === -1)) {
          tags.add('Delta Flip Trap');
        }

        // Precompute O(1) stop/target exit bars
        const stopHitBar = new Int32Array(STOP_GRID.length).fill(-1);
        const targetHitBar = new Int32Array(TARGET_GRID.length).fill(-1);
        let timeoutBar = n - 1;
        let maxFav = 0;
        let maxAdv = 0;

        for (let j = i + 1; j < n; j++) {
          const fb = frames[j].bar;
          if (maxMs > 0 && (fb[0] - entryTime) >= maxMs) {
            timeoutBar = j;
            break;
          }
          const hi = Number(fb[2]);
          const lo = Number(fb[3]);
          const adv = side > 0 ? (entryPrice - lo) : (hi - entryPrice);
          const fav = side > 0 ? (hi - entryPrice) : (entryPrice - lo);
          if (adv > maxAdv) maxAdv = adv;
          if (fav > maxFav) maxFav = fav;

          for (let si = 0; si < STOP_GRID.length; si++) {
            if (stopHitBar[si] < 0 && adv >= STOP_GRID[si]) stopHitBar[si] = j;
          }
          for (let ti = 0; ti < TARGET_GRID.length; ti++) {
            if (targetHitBar[ti] < 0 && fav >= TARGET_GRID[ti]) targetHitBar[ti] = j;
          }
          timeoutBar = j;
          // Early exit if all stops & targets already hit
          if (stopHitBar[STOP_GRID.length - 1] >= 0 && targetHitBar[TARGET_GRID.length - 1] >= 0) break;
        }

        const timeoutExitPrice = Number(frames[timeoutBar].bar[4]);
        const timeoutNet = (side > 0 ? (timeoutExitPrice - entryPrice) : (entryPrice - timeoutExitPrice)) - FEE_PTS;

        signals.push({
          idx: signals.length,
          sessionIdx: mySessIdx,
          date,
          localIndex: i,
          barIndex: f.barIndex,
          signalTime: entryTime,
          entryTimeStr: fmtCairoTime(entryTime),
          period,
          side,
          entryPrice,
          rule: primaryRule,
          tags,
          stopHitBar,
          targetHitBar,
          timeoutBar,
          timeoutExitPrice,
          timeoutNet,
          timeoutMae: maxAdv
        });
      }
    }
  }

  // Sort chronologically by signalTime
  signals.sort((a, b) => a.signalTime - b.signalTime || a.sessionIdx - b.sessionIdx || a.localIndex - b.localIndex);
  for (let i = 0; i < signals.length; i++) signals[i].idx = i;

  // Flat typed-array shadow tables for ultra-fast grid evaluation (zero object lookups / allocations)
  const N = signals.length;
  const S = STOP_GRID.length;
  const T = TARGET_GRID.length;
  const sigSession = new Uint16Array(N);
  const sigPeriod = new Int8Array(N);
  const sigLocal = new Int32Array(N);
  const sigTimeoutBar = new Int32Array(N);
  const sigTimeoutNet = new Float64Array(N);
  const sigStopHit = new Int32Array(N * S);
  const sigTargetHit = new Int32Array(N * T);
  for (let i = 0; i < N; i++) {
    const s = signals[i];
    sigSession[i] = s.sessionIdx;
    sigPeriod[i] = s.period;
    sigLocal[i] = s.localIndex;
    sigTimeoutBar[i] = s.timeoutBar;
    sigTimeoutNet[i] = s.timeoutNet;
    sigStopHit.set(s.stopHitBar, i * S);
    sigTargetHit.set(s.targetHitBar, i * T);
  }

  // Build deduplicated 1-atom, 2-atom, and 3-atom combinations
  const combos = buildCombinations(signals);
  const comboMap = new Map(combos.map(c => [c.name, c]));

  const dataset = {
    horizon,
    sessions,
    sessionList,
    totalBars: sessionList.reduce((a, b) => a + b.bars, 0),
    signals,
    combos,
    comboMap,
    sigSession,
    sigPeriod,
    sigLocal,
    sigTimeoutBar,
    sigTimeoutNet,
    sigStopHit,
    sigTargetHit,
    _openUntilScratch: new Int32Array(sessionList.length)
  };

  if (datasetCache.size >= 4) {
    const oldest = datasetCache.keys().next().value;
    datasetCache.delete(oldest);
  }
  datasetCache.set(fp, dataset);
  return dataset;
}

function sigListHash(arr) {
  let h = arr.length;
  for (let i = 0; i < arr.length; i++) {
    h = ((h << 5) - h + arr[i]) | 0;
  }
  return `${arr.length}:${arr[0] ?? -1}:${arr[arr.length - 1] ?? -1}:${h}`;
}

function buildCombinations(signals) {
  const atomBuckets = new Map();
  for (let i = 0; i < signals.length; i++) {
    for (const tag of signals[i].tags) {
      if (!atomBuckets.has(tag)) atomBuckets.set(tag, []);
      atomBuckets.get(tag).push(i);
    }
  }

  const combos = [];
  const seenSigSets = new Set();
  const addCombo = (name, ids) => {
    if (!ids.length) return false;
    const sig = sigListHash(ids);
    if (seenSigSets.has(sig)) return false;
    seenSigSets.add(sig);
    combos.push({
      id: name,
      name,
      sigIds: Int32Array.from(ids),
      signalCount: ids.length
    });
    return true;
  };

  // Always add All accepted first
  if (atomBuckets.has('All accepted')) {
    addCombo('All accepted', atomBuckets.get('All accepted'));
  }

  // Sort single atoms by frequency descending (excluding 'All accepted')
  const atoms = [...atomBuckets.entries()]
    .filter(([tag, ids]) => tag !== 'All accepted' && ids.length >= 5)
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));

  // 1-atom combos
  for (const [tag, ids] of atoms) {
    addCombo(tag, ids);
  }

  // Helper: sorted array intersection
  const intersect = (a, b) => {
    const out = [];
    let ia = 0, ib = 0;
    while (ia < a.length && ib < b.length) {
      if (a[ia] === b[ib]) { out.push(a[ia]); ia++; ib++; }
      else if (a[ia] < b[ib]) ia++;
      else ib++;
    }
    return out;
  };

  // 2-atom combos
  const pairCandidates = [];
  const maxAtoms2 = Math.min(atoms.length, 42);
  for (let i = 0; i < maxAtoms2 && combos.length < MAX_COMBOS; i++) {
    for (let j = i + 1; j < maxAtoms2 && combos.length < MAX_COMBOS; j++) {
      const both = intersect(atoms[i][1], atoms[j][1]);
      if (both.length >= 8) {
        const name = `${atoms[i][0]} + ${atoms[j][0]}`;
        if (addCombo(name, both)) {
          pairCandidates.push([name, both, j]);
        }
      }
    }
  }

  // 3-atom combos from top frequent atoms
  const maxAtoms3 = Math.min(atoms.length, 26);
  for (let p = 0; p < pairCandidates.length && combos.length < MAX_COMBOS; p++) {
    const [pairName, pairIds, lastIdx] = pairCandidates[p];
    for (let k = lastIdx + 1; k < maxAtoms3 && combos.length < MAX_COMBOS; k++) {
      const tri = intersect(pairIds, atoms[k][1]);
      if (tri.length >= 10) {
        addCombo(`${pairName} + ${atoms[k][0]}`, tri);
      }
    }
  }

  return combos;
}

// ==================== FAST EVALUATION ====================
function evalSigIds(dataset, sigIds, si, ti, opts = {}) {
  const {
    period = -1,
    sessionFilter = 'ALL',
    collectTrades = false,
    customStop = null,
    customTarget = null,
    perSignalPlan = null,
    bePct = 0,
    reverseOnStop = false
  } = opts;

  const { signals, sessions, sessionList } = dataset;
  const splitIdx = Math.max(1, Math.ceil(sessionList.length * 0.7));
  const useCustom = si < 0 || ti < 0;
  const fixedStop = useCustom ? customStop : STOP_GRID[si];
  const fixedTarget = useCustom ? customTarget : TARGET_GRID[ti];
  const useBe = Number(bePct) > 0;

  if (!collectTrades && !perSignalPlan && !useBe && !reverseOnStop && !useCustom && dataset.sigSession) {
    const hasSessFilter = Boolean(sessionFilter && sessionFilter !== 'ALL');
    let targetSessIdx = -1;
    if (hasSessFilter) {
      targetSessIdx = sessionList.findIndex(x => x.date === sessionFilter);
      if (targetSessIdx < 0) {
        return {
          stop: fixedStop, target: fixedTarget, si, ti,
          trades: 0, tp: 0, sl: 0, be: 0, timeout: 0,
          wr: 0, pf: 0, netPts: 0, maxDd: 0, avgTrade: 0, perDay: 0, trainNet: 0, valNet: 0
        };
      }
    }
    const sigSession = dataset.sigSession;
    const sigPeriod = dataset.sigPeriod;
    const sigLocal = dataset.sigLocal;
    const sigTimeoutBar = dataset.sigTimeoutBar;
    const sigTimeoutNet = dataset.sigTimeoutNet;
    const sigStopHit = dataset.sigStopHit;
    const sigTargetHit = dataset.sigTargetHit;
    const openUntil = dataset._openUntilScratch;
    openUntil.fill(-1);

    const S = STOP_GRID.length;
    const T = TARGET_GRID.length;
    const stopNet = -fixedStop - FEE_PTS;
    const targetNet = fixedTarget - FEE_PTS;
    const usePeriod = period >= 0;

    let trades = 0, tp = 0, sl = 0, timeout = 0;
    let grossWin = 0, grossLoss = 0, netPts = 0;
    let equity = 0, peak = 0, maxDd = 0;
    let trainNet = 0, valNet = 0;

    if (!usePeriod && !hasSessFilter) {
      for (let idx = 0, len = sigIds.length; idx < len; idx++) {
        const sIdx = sigIds[idx];
        const sessIdx = sigSession[sIdx];
        const loc = sigLocal[sIdx];
        if (loc <= openUntil[sessIdx]) continue;

        const sh = sigStopHit[sIdx * S + si];
        const th = sigTargetHit[sIdx * T + ti];
        let exitBar, net;
        if (sh >= 0 && (th < 0 || sh <= th)) {
          sl++;
          exitBar = sh;
          net = stopNet;
          grossLoss -= stopNet;
        } else if (th >= 0) {
          tp++;
          exitBar = th;
          net = targetNet;
          grossWin += targetNet;
        } else {
          timeout++;
          exitBar = sigTimeoutBar[sIdx];
          net = sigTimeoutNet[sIdx];
          if (net > 0) grossWin += net;
          else grossLoss -= net;
        }
        openUntil[sessIdx] = exitBar;
        trades++;
        netPts += net;
        equity += net;
        if (equity > peak) peak = equity;
        const dd = peak - equity;
        if (dd > maxDd) maxDd = dd;
        if (sessIdx < splitIdx) trainNet += net;
        else valNet += net;
      }
    } else {
      for (let idx = 0, len = sigIds.length; idx < len; idx++) {
        const sIdx = sigIds[idx];
        if (usePeriod && sigPeriod[sIdx] !== period) continue;
        const sessIdx = sigSession[sIdx];
        if (hasSessFilter && sessIdx !== targetSessIdx) continue;
        const loc = sigLocal[sIdx];
        if (loc <= openUntil[sessIdx]) continue;

        const sh = sigStopHit[sIdx * S + si];
        const th = sigTargetHit[sIdx * T + ti];
        let exitBar, net;
        if (sh >= 0 && (th < 0 || sh <= th)) {
          sl++;
          exitBar = sh;
          net = stopNet;
          grossLoss -= stopNet;
        } else if (th >= 0) {
          tp++;
          exitBar = th;
          net = targetNet;
          grossWin += targetNet;
        } else {
          timeout++;
          exitBar = sigTimeoutBar[sIdx];
          net = sigTimeoutNet[sIdx];
          if (net > 0) grossWin += net;
          else grossLoss -= net;
        }
        openUntil[sessIdx] = exitBar;
        trades++;
        netPts += net;
        equity += net;
        if (equity > peak) peak = equity;
        const dd = peak - equity;
        if (dd > maxDd) maxDd = dd;
        if (sessIdx < splitIdx) trainNet += net;
        else valNet += net;
      }
    }

    const pf = grossLoss > 0 ? grossWin / grossLoss : (grossWin > 0 ? 99 : 0);
    const wr = trades > 0 ? (tp / trades) * 100 : 0;
    const activeDays = hasSessFilter ? 1 : Math.max(1, sessionList.length);
    return {
      stop: fixedStop,
      target: fixedTarget,
      si,
      ti,
      trades,
      tp,
      sl,
      be: 0,
      timeout,
      wr: Number(wr.toFixed(1)),
      pf: Number(pf.toFixed(2)),
      netPts: Number(netPts.toFixed(2)),
      maxDd: Number(maxDd.toFixed(2)),
      avgTrade: trades > 0 ? Number((netPts / trades).toFixed(2)) : 0,
      perDay: Number((trades / activeDays).toFixed(1)),
      trainNet: Number(trainNet.toFixed(2)),
      valNet: Number(valNet.toFixed(2))
    };
  }

  const maxMs = horizonMs(dataset.horizon);
  const openUntilBySession = new Int32Array(sessionList.length).fill(-1);

  let trades = 0, tp = 0, sl = 0, be = 0, timeout = 0;
  let grossWin = 0, grossLoss = 0, netPts = 0;
  let equity = 0, peak = 0, maxDd = 0;
  let trainNet = 0, valNet = 0;

  const equityCurve = collectTrades ? [0] : null;
  const drawdownCurve = collectTrades ? [0] : null;
  const tradesList = collectTrades ? [] : null;
  const dailyMap = collectTrades ? new Map() : null;

  const simExact = (frames, startBar, entryTime, entryPrice, side, stopPts, targetPts) => {
    const n = frames.length;
    const beTrigger = useBe ? targetPts * (Number(bePct) / 100) : 0;
    let beArmed = false;
    let exitBar = n - 1;
    let outcome = 'Timeout';
    let exitPrice = entryPrice;
    let net = 0;
    let resolved = false;

    for (let j = startBar + 1; j < n; j++) {
      const fb = frames[j].bar;
      if (maxMs > 0 && (fb[0] - entryTime) >= maxMs) {
        exitBar = j;
        exitPrice = Number(fb[4]);
        net = (side > 0 ? (exitPrice - entryPrice) : (entryPrice - exitPrice)) - FEE_PTS;
        resolved = true;
        break;
      }
      const hi = Number(fb[2]);
      const lo = Number(fb[3]);
      const adv = side > 0 ? (entryPrice - lo) : (hi - entryPrice);
      const fav = side > 0 ? (hi - entryPrice) : (entryPrice - lo);

      if (beArmed) {
        if (adv >= 0) {
          outcome = 'Breakeven';
          exitBar = j;
          exitPrice = entryPrice;
          net = -FEE_PTS;
          resolved = true;
          break;
        }
      } else if (adv >= stopPts) {
        outcome = 'Stop';
        exitBar = j;
        exitPrice = entryPrice - side * stopPts;
        net = -stopPts - FEE_PTS;
        resolved = true;
        break;
      }

      if (fav >= targetPts) {
        outcome = 'Target';
        exitBar = j;
        exitPrice = entryPrice + side * targetPts;
        net = targetPts - FEE_PTS;
        resolved = true;
        break;
      }
      if (useBe && !beArmed && fav >= beTrigger) {
        beArmed = true;
      }
    }
    if (!resolved && n > 0) {
      exitBar = Math.max(startBar, n - 1);
      exitPrice = Number(frames[exitBar].bar[4]);
      net = (side > 0 ? (exitPrice - entryPrice) : (entryPrice - exitPrice)) - FEE_PTS;
    }
    return { outcome, exitBar, exitPrice, net };
  };

  const recordTrade = (s, trSide, trEntry, trStopPts, trTargetPts, trTime, trTimeStr, trBar, trLocal, res, trRule) => {
    openUntilBySession[s.sessionIdx] = res.exitBar;
    trades++;
    if (res.outcome === 'Target') tp++;
    else if (res.outcome === 'Stop') sl++;
    else if (res.outcome === 'Breakeven') be++;
    else timeout++;

    if (res.net > 0) grossWin += res.net;
    else grossLoss += Math.abs(res.net);
    netPts += res.net;
    equity += res.net;
    if (equity > peak) peak = equity;
    const dd = peak - equity;
    if (dd > maxDd) maxDd = dd;

    if (s.sessionIdx < splitIdx) trainNet += res.net;
    else valNet += res.net;

    if (collectTrades) {
      equityCurve.push(Number(equity.toFixed(2)));
      drawdownCurve.push(Number((-dd).toFixed(2)));
      if (!dailyMap.has(s.date)) {
        dailyMap.set(s.date, {
          date: s.date,
          bars: sessionList[s.sessionIdx]?.bars || 0,
          split: s.sessionIdx < splitIdx ? 'Train' : 'Val',
          trades: 0, tp: 0, sl: 0, be: 0, timeout: 0, netPts: 0, tradeNets: []
        });
      }
      const dm = dailyMap.get(s.date);
      dm.trades++;
      if (res.outcome === 'Target') dm.tp++;
      else if (res.outcome === 'Stop') dm.sl++;
      else if (res.outcome === 'Breakeven') dm.be++;
      else dm.timeout++;
      dm.netPts += res.net;
      dm.tradeNets.push(Number(res.net.toFixed(2)));

      tradesList.push({
        date: s.date,
        barIndex: trBar,
        localIndex: trLocal,
        signalTime: trTime,
        entryTimeStr: trTimeStr,
        side: trSide,
        entryPrice: trEntry,
        stopPrice: Number((trEntry - trSide * trStopPts).toFixed(2)),
        targetPrice: Number((trEntry + trSide * trTargetPts).toFixed(2)),
        exitPrice: Number(res.exitPrice.toFixed(2)),
        outcome: res.outcome,
        net: Number(res.net.toFixed(2)),
        rule: trRule
      });
    }
  };

  for (let idx = 0; idx < sigIds.length; idx++) {
    const s = signals[sigIds[idx]];
    if (period >= 0 && s.period !== period) continue;
    if (sessionFilter && sessionFilter !== 'ALL' && s.date !== sessionFilter) continue;
    if (s.localIndex <= openUntilBySession[s.sessionIdx]) continue;

    const sigPlan = perSignalPlan ? perSignalPlan.get(s.idx) : null;
    const useSi = sigPlan ? sigPlan.si : si;
    const useTi = sigPlan ? sigPlan.ti : ti;
    const stopPts = sigPlan ? STOP_GRID[useSi] : fixedStop;
    const targetPts = sigPlan ? TARGET_GRID[useTi] : fixedTarget;

    let res;
    if (useSi >= 0 && useTi >= 0 && !useBe) {
      res = { outcome: 'Timeout', exitBar: s.timeoutBar, exitPrice: s.timeoutExitPrice, net: s.timeoutNet };
      const sh = s.stopHitBar[useSi];
      const th = s.targetHitBar[useTi];
      if (sh >= 0 && (th < 0 || sh <= th)) {
        res = { outcome: 'Stop', exitBar: sh, exitPrice: s.entryPrice - s.side * stopPts, net: -stopPts - FEE_PTS };
      } else if (th >= 0) {
        res = { outcome: 'Target', exitBar: th, exitPrice: s.entryPrice + s.side * targetPts, net: targetPts - FEE_PTS };
      }
    } else {
      const frames = sessions[s.sessionIdx]?.frames || [];
      res = simExact(frames, s.localIndex, s.signalTime, s.entryPrice, s.side, stopPts, targetPts);
    }

    const ruleLabel = sigPlan?.members?.length ? `${s.rule} (${sigPlan.members.length} groups)` : s.rule;
    recordTrade(s, s.side, s.entryPrice, stopPts, targetPts, s.signalTime, s.entryTimeStr, s.barIndex, s.localIndex, res, ruleLabel);

    // Reverse Signal on Stop-Out close-through
    if (reverseOnStop && res.outcome === 'Stop') {
      const frames = sessions[s.sessionIdx]?.frames || [];
      const stopBarFrame = frames[res.exitBar];
      const origFrame = frames[s.localIndex];
      const stopPx = s.entryPrice - s.side * stopPts;
      const closedBeyond = stopBarFrame && (s.side > 0 ? Number(stopBarFrame.bar[4]) < stopPx : Number(stopBarFrame.bar[4]) > stopPx);
      if (closedBeyond && origFrame?.bar) {
        const revSide = -s.side;
        const revLimitPx = s.side > 0 ? Number(origFrame.bar[3]) : Number(origFrame.bar[2]);
        let fillBar = -1;
        const maxSearch = Math.min(frames.length - 1, res.exitBar + 20);
        for (let k = res.exitBar + 1; k <= maxSearch; k++) {
          const kb = frames[k].bar;
          if (revSide < 0 ? Number(kb[2]) >= revLimitPx : Number(kb[3]) <= revLimitPx) {
            fillBar = k;
            break;
          }
        }
        if (fillBar >= 0) {
          const ff = frames[fillBar];
          const revRes = simExact(frames, fillBar, ff.bar[0], revLimitPx, revSide, stopPts, targetPts);
          recordTrade(s, revSide, revLimitPx, stopPts, targetPts, ff.bar[0], fmtCairoTime(ff.bar[0]), ff.barIndex, fillBar, revRes, `↺ Reverse (${s.rule})`);
        }
      }
    }
  }

  const pf = grossLoss > 0 ? grossWin / grossLoss : (grossWin > 0 ? 99 : 0);
  const wr = trades > 0 ? (tp / trades) * 100 : 0;
  const activeDays = sessionFilter && sessionFilter !== 'ALL' ? 1 : Math.max(1, sessionList.length);

  const out = {
    stop: perSignalPlan && opts.slTpMode === 'matched' ? 'Matched' : fixedStop,
    target: perSignalPlan && opts.slTpMode === 'matched' ? 'Matched' : fixedTarget,
    si,
    ti,
    trades,
    tp,
    sl,
    be,
    timeout,
    wr: Number(wr.toFixed(1)),
    pf: Number(pf.toFixed(2)),
    netPts: Number(netPts.toFixed(2)),
    maxDd: Number(maxDd.toFixed(2)),
    avgTrade: trades > 0 ? Number((netPts / trades).toFixed(2)) : 0,
    perDay: Number((trades / activeDays).toFixed(1)),
    trainNet: Number(trainNet.toFixed(2)),
    valNet: Number(valNet.toFixed(2))
  };

  if (collectTrades) {
    out.equityCurve = equityCurve;
    out.drawdownCurve = drawdownCurve;
    out.dayBreakdown = [...dailyMap.values()];
    out.dailyTrades = out.dayBreakdown.map(d => d.tradeNets);
    out.tradesList = tradesList;
  }
  return out;
}

// ==================== PF-THRESHOLD PORTFOLIO POOLING ====================
function evaluatePortfolioPool(dataset, opts = {}) {
  const {
    minPf = 1.5,
    period = -1,
    periodMode = 'selected', // 'selected' | 'merged'
    minTrades = 20,
    slTpMode = 'fixed', // 'fixed' | 'matched'
    fixedStop = 19,
    fixedTarget = 19,
    signalScope = 'all', // 'all' | 'shared'
    minVotes = 2,
    sessionFilter = 'ALL'
  } = opts;

  const { combos, signals } = dataset;
  const periods = periodMode === 'merged' ? [0, 1] : [Number(period)];
  const siFixed = STOP_GRID.indexOf(Number(fixedStop)) >= 0 ? STOP_GRID.indexOf(Number(fixedStop)) : STOP_GRID.indexOf(19);
  const tiFixed = TARGET_GRID.indexOf(Number(fixedTarget)) >= 0 ? TARGET_GRID.indexOf(Number(fixedTarget)) : TARGET_GRID.indexOf(19);
  const reqVotes = signalScope === 'shared' ? Math.max(2, Number(minVotes) || 2) : 1;

  const memberSets = new Map();
  const rankBetter = (a, b) =>
    (b.pf - a.pf) || (b.trades - a.trades) || (b.netPts - a.netPts) || (a.si - b.si) || (a.ti - b.ti);

  for (let c = 0; c < combos.length; c++) {
    const combo = combos[c];
    if (combo.name === 'All accepted') continue;

    for (const ph of periods) {
      // Filter sigIds by period & sessionFilter
      const filtered = [];
      for (let k = 0; k < combo.sigIds.length; k++) {
        const s = signals[combo.sigIds[k]];
        if (ph >= 0 && s.period !== ph) continue;
        if (sessionFilter && sessionFilter !== 'ALL' && s.date !== sessionFilter) continue;
        filtered.push(s.idx);
      }
      if (filtered.length < minTrades) continue;

      const key = `${ph}:${sigListHash(filtered)}`;
      if (memberSets.has(key)) {
        memberSets.get(key).aliases.push(combo.name);
        continue;
      }

      const fArr = Int32Array.from(filtered);
      let best = null;
      for (let si = 0; si < STOP_GRID.length; si++) {
        for (let ti = 0; ti < TARGET_GRID.length; ti++) {
          const r = evalSigIds(dataset, fArr, si, ti, { period: -1, sessionFilter: 'ALL' });
          if (r.trades < minTrades || r.pf < minPf) continue;
          if (!best || rankBetter(best, r) > 0) best = r;
        }
      }
      if (best) {
        memberSets.set(key, {
          ...best,
          name: combo.name,
          aliases: [],
          period: ph,
          sigIds: fArr
        });
      }
    }
  }

  const members = [...memberSets.values()].sort((a, b) => rankBetter(b, a));
  const sigVotes = new Map(); // sigIdx -> { members: [] }

  for (const m of members) {
    for (let k = 0; k < m.sigIds.length; k++) {
      const sIdx = m.sigIds[k];
      if (!sigVotes.has(sIdx)) sigVotes.set(sIdx, []);
      sigVotes.get(sIdx).push(m);
    }
  }

  const pooledSigIds = [];
  const perSignalPlan = new Map();
  for (const [sIdx, matched] of sigVotes.entries()) {
    if (matched.length < reqVotes) continue;
    pooledSigIds.push(sIdx);
    const chosen = slTpMode === 'matched' ? matched[0] : { si: siFixed, ti: tiFixed };
    perSignalPlan.set(sIdx, { si: chosen.si, ti: chosen.ti, members: matched });
  }
  pooledSigIds.sort((a, b) => a - b);

  const pooledArr = Int32Array.from(pooledSigIds);
  const stats = evalSigIds(dataset, pooledArr, siFixed, tiFixed, {
    period: -1,
    sessionFilter: 'ALL',
    collectTrades: true,
    perSignalPlan,
    slTpMode
  });

  const poolName = `${periodMode === 'merged' ? 'Merged Pre-NY+NY Pool' : 'PF Pool'} · PF ≥ ${minPf}${signalScope === 'shared' ? ` · ★ Shared ≥ ${reqVotes}` : ''}`;

  return {
    comboId: '__portfolio__',
    combo: {
      id: '__portfolio__',
      name: poolName,
      group: 'PF Pool',
      entryRules: [
        { title: `PF ≥ ${minPf} & Trades ≥ ${minTrades}`, desc: `اختيار جميع التركيبات الفريدة (عدا All accepted) التي حققت معامل ربح ≥ ${minPf} وعدد صفقات ≥ ${minTrades} (${members.length} مجموعة مؤهلة).` },
        signalScope === 'shared'
          ? { title: `★ Shared Signals ≥ ${reqVotes}`, desc: `تصفية الإشارات المشتركة فقط: يشترط اتفاق ${reqVotes} مجموعات مؤهلة على الأقل على نفس الشمعة والاتجاه.` }
          : { title: 'All Qualifying Signals', desc: 'قبول أي إشارة ظهرت في مجموعة واحدة مؤهلة على الأقل.' },
        slTpMode === 'matched'
          ? { title: 'Strongest Matching Combo SL/TP', desc: 'استخدام وقف الخسارة وهدف الربح الخاصين بأقوى تركيبة مطابقة لكل إشارة.' }
          : { title: `Unified ${STOP_GRID[siFixed]}pt SL / ${TARGET_GRID[tiFixed]}pt TP`, desc: `تطبيق وقف خسارة موحد (${STOP_GRID[siFixed]} نقطة) وهدف ربح موحد (${TARGET_GRID[tiFixed]} نقطة) على جميع الصفقات.` }
      ]
    },
    exitRules: buildExitRules(stats.stop, stats.target, dataset.horizon),
    members: members.map(m => ({
      name: m.name,
      aliases: m.aliases.length,
      period: m.period === 0 ? 'Pre-NY' : m.period === 1 ? 'NY' : 'All',
      stop: STOP_GRID[m.si],
      target: TARGET_GRID[m.ti],
      trades: m.trades,
      wr: m.wr,
      pf: m.pf,
      netPts: m.netPts
    })),
    qualifyingGroups: members.length,
    uniqueSignals: sigVotes.size,
    eligibleSignals: pooledSigIds.length,
    ...stats
  };
}

const ATOM_EXPLANATIONS = {
  'All accepted': 'أي إشارة دخول أساسية مقبولة من محرك OrderFlowContextBrain أو DeepEffort أو CVDDivergencePro عند إغلاق شمعة الـ 40-Range.',
  '★ Agreement': 'إشارة توافق نجمة (★) من Brain عند اجتماع 5 أصوات أو أكثر من الطبقات المؤكدة في نفس الاتجاه.',
  'Deferred': 'تأكيد مؤجل (Deferred Agreement) يظهر على الشمعة التالية بعد تحقق متابعة السعر لإشارة Brain.',
  'Early Absorption': 'امتصاص مبكر (Early Absorption) عند طرف الشمعة يدل على توقف الزخم المعاكس وبداية انعكاس محتمل.',
  'Zone RXN': 'ارتداد/تفاعل السعر (RXN) من منطقة نشطة (Absorption أو Stack أو Effort Zone).',
  '★ Strong RXN': 'تفاعل قوي مميز بنجمة (★ RXN) من منطقة دعم أو مقاومة فعالة.',
  '50% Retest': 'إعادة اختبار السعر لمنتصف (50%) منطقة BOS أو Effort أو Stack نشطة.',
  'Stop Run': 'ضرب ستوبات/سيولة (Stop Run) عند قمة أو قاع ثم ارتداد السعر فوراً في الاتجاه المعاكس.',
  'BOS/CHoCH': 'كسر هيكل سعري (Break of Structure) أو تغير اتجاه الهيكل (Change of Character) على الشارت.',
  'SWEEP': 'سحب سيولة عدواني (Aggressive Sweep) عبر عدة مستويات سعرية متتالية.',
  'Deep Effort': 'إشارة جهد عميق (Deep Effort) من مؤشر smartDeepEffortsNQ بدرجة قوة 6 فأكثر.',
  'EXHAUST': 'إشارة استنزاف (Exhaustion) من Deep Effort تدل على ضعف المشترين أو البائعين عند القمم/القيعان.',
  'Score 8+': 'درجة قوة Deep Effort تساوي 8 من 10 أو أعلى (إشارة عالية القوة).',
  'WALL': 'وجود جدار سيولة واضح (L2 Liquidity Wall) أو حاجز أوامر كبير مسجل في الـ HUD.',
  'ZONE+CVD': 'تزامن تفاعل منطقة (Zone) مع انحراف أو تأكيد من مؤشر CVDDivergencePro خلال ±2 شمعة.',
  'CVD Div': 'انحراف سعري إيجابي/سلبي على مؤشر CVDDivergencePro (السعر يصنع قمة/قاع جديد والـ CVD يخالفه).',
  'CVD Abs': 'امتصاص ظاهر على شموع CVDDivergencePro (A ABS).',
  'CVD Sweep': 'سحب سيولة ظاهر على مؤشر CVDDivergencePro (A+ SWP).',
  'CVD points 3+': 'تحرك صافي الـ CVD بمقدار 150 عقدة فأكثر خلال آخر 3 شموع في اتجاه الصفقة.',
  'Heavy Absorption': 'ظهور فقاعة امتصاص ثقيلة (ATAS Heavy Absorption) عند طرف الشمعة.',
  'Heavy absorption same bar': 'حدوث امتصاص ثقيل (Heavy Absorption) على نفس شمعة الدخول في نفس الاتجاه.',
  'Heavy absorption prev bar': 'حدوث امتصاص ثقيل (Heavy Absorption) على الشمعة السابقة مباشرة في نفس الاتجاه.',
  'Agreeing delta': 'دلتا الشمعة الحالية (Delta) موجبة مع الشراء أو سالبة مع البيع (متوافقة مع اتجاه الصفقة).',
  'Opposing delta': 'دلتا الشمعة الحالية معاكسة لاتجاه الصفقة (امتصاص: مثل شراء بدلتا سالبة عند القاع).',
  'Brain aligned': 'اتجاه الصفقة متوافق مع فلتر الاتجاه المسموح في Brain (AllowedDir = LongOnly/ShortOnly أو Both Sides).',
  'Brain opposite': 'اتجاه الصفقة معاكس لفلتر الاتجاه المسموح في Brain (دخول عكس التيار العام).',
  'RangeRotation': 'حالة السوق الحالية: تذبذب عرضي داخل نطاق (Range / Rotation) — مناسب للارتداد من الحدود.',
  'TrendUp': 'حالة السوق الحالية: اتجاه صاعد (Trend Up).',
  'TrendDown': 'حالة السوق الحالية: اتجاه هابط (Trend Down).',
  'FailedAuctionUp': 'فشل مزاد علوي (Failed Auction Up): كسر صاعد فاشل وعودة السعر للداخل.',
  'FailedAuctionDown': 'فشل مزاد سفلي (Failed Auction Down): كسر هابط فاشل وعودة السعر للداخل.',
  'Fast tape': 'سرعة الشريط (Speed of Tape) سريعة جداً (أعلى من 1.8x من المعدل الطبيعي).',
  'Normal tape': 'سرعة الشريط (Tape) طبيعية وليست متسارعة بشكل مفرط.',
  'Fast streak 2+': 'استمرار سرعة الشريط العالية (Fast Tape) لشمعتين متتاليتين أو أكثر.',
  'Tape progress': 'الشريط السريع يحقق تقدماً فعلياً في السعر (Tape Progress).',
  'Tape low progress': 'الشريط سريع لكن السعر لا يتحرك (امتصاص/توقف — Tape Stall / Low Progress).',
  'Fast aligned progress': 'شريط سريع مع تقدم سعري متوافق مع اتجاه الصفقة.',
  'Fast directional stall': 'شريط سريع في الاتجاه المعاكس لكنه متوقف سعرياً (علامة انعكاس).',
  'STOP same bar': 'إشارة Stop Run على نفس شمعة الدخول.',
  'STOP prev bar': 'إشارة Stop Run على الشمعة السابقة مباشرة.',
  'Lightning agrees': 'ومضة سرعة الشريط (Lightning / Fast Tape) على نفس الشمعة متوافقة مع اتجاه الصفقة.',
  'Lightning prev agrees': 'ومضة سرعة الشريط على الشمعة السابقة متوافقة مع اتجاه الصفقة.',
  'Zone Absorption': 'السعر يتفاعل مع منطقة امتصاص (Absorption Zone).',
  'Zone Imbalance': 'السعر يتفاعل مع منطقة اختلال توازن قطري (Stacked Imbalance Zone).',
  'Zone Hvn': 'السعر عند عقدة حجم عالية (ATAS HVN Band).',
  'Zone Vwap': 'السعر يتفاعل مع خط الـ VWAP للجلسة.',
  'Zone AnchoredVwap': 'السعر يتفاعل مع خط الـ Anchored VWAP (من افتتاح نيويورك).',
  'Zone VwapBand': 'السعر عند أحد نطاقات الانحراف المعياري للـ VWAP.',
  'Zone ProfilePoc': 'السعر عند نقطة التحكم (POC) لبروفايل الحجم.',
  'Zone ProfileVal': 'السعر عند حدود منطقة القيمة (VAH / VAL) لبروفايل الحجم.',
  'Zone DeltaProfile': 'السعر عند مستوى بارز في بروفايل الدلتا (Delta Profile).',
  'BOS': 'كسر هيكل سعري (Break of Structure) في اتجاه الصفقة.',
  'CHoCH': 'تغير اتجاه الهيكل السعري (Change of Character) وبداية انعكاس محتمل.',
  'A+ EXHAUST': 'إشارة استنزاف فائقة القوة (A+ Exhaustion) من Deep Effort.',
  'Delta Flip Trap': 'شمعة إغلاقها عكس دلتها بقوة (مثل شمعة صاعدة بدلتا سالبة > 35) — مصيدة واضحة.',
  'Strip 5+ Consensus': 'إجماع قوي في شريط الاتجاه (5 صفوف أو أكثر من أصل 7 في نفس الاتجاه).',
  'Strip PRICE agrees': 'صف السعر (PRICE) في شريط Brain متفق مع اتجاه الصفقة.',
  'Strip CVD agrees': 'صف الـ CVD في شريط Brain متفق مع اتجاه الصفقة.',
  'Strip TAPE agrees': 'صف الشريط (TAPE) في شريط Brain متفق مع اتجاه الصفقة.',
  'Strip NEXT agrees': 'صف الهدف التالي (NEXT) في شريط Brain متفق مع اتجاه الصفقة.',
  'Strip 4+ rows agree': 'اتفاق 4 صفوف أو أكثر من شريط Brain Direction Strip في نفس الاتجاه.',
  'Profile P-Shape': 'شكل بروفايل الحجم P-Shape (تجمع حجمي علوي — غالباً صعود أو تغطية بيع).',
  'Profile b-Shape': 'شكل بروفايل الحجم b-Shape (تجمع حجمي سفلي — غالباً هبوط أو تصفية شراء).',
  'Profile D-Shape': 'شكل بروفايل الحجم D-Shape (توازن وتوزيع طبيعي داخل نطاق).',
  'Struct BOS aligned': 'هيكل السوق الحالي (BOS UP/DN) متوافق مع اتجاه الصفقة.',
  'Struct CHoCH aligned': 'هيكل السوق الحالي (CHoCH UP/DN) متوافق مع اتجاه الصفقة.',
  'Struct Sweep aligned': 'هيكل السوق الحالي (BULL/BEAR SWEEP) متوافق مع اتجاه الصفقة.',
  'Close agrees': 'إغلاق الشمعة في نفس اتجاه الصفقة (صاعدة للشراء / هابطة للبيع).',
  'Close opposes': 'إغلاق الشمعة عكس اتجاه الصفقة (دخول عكس لون الشمعة عند الامتصاص).',
  'High Volume (200+)': 'حجم تداول مرتفع على الشمعة (200 عقد فأكثر).',
  'Low Volume (<=60)': 'حجم تداول منخفض على الشمعة (60 عقد أو أقل — سيولة خفيفة).',
  'EMA20 aligned': 'السعر فوق متوسط EMA20 للشراء أو تحته للبيع.',
  'HUD Prob 60%+': 'احتمالية الـ HUD للاتجاه المختار 60% فأعلى.',
  'CVD Freight Train': 'اندفاع CVD قوي متواصل (CVD Freight Train Surge).',
  'IND:All Signals': 'أي إشارة دخول جديدة صادرة من مكتبة المؤشرات الكمية والهيكلية (FVG, OB, Sweep, VWAP, IB, ORB, Squeeze, SuperTrend, RSI, MACD).',
  ...indicatorsEngine.IND_ATOM_EXPLANATIONS
};

function describeAtom(atom) {
  return {
    title: atom,
    desc: ATOM_EXPLANATIONS[atom] || `تحقق شرط (${atom}) على شمعة الدخول.`
  };
}

function buildExitRules(stop, target, horizon, bePct = 0, reverseOnStop = false) {
  const rules = [
    `Stop Loss: ${stop === 'Matched' ? 'Strongest matching combo SL' : `${stop} pts adverse excursion`}`,
    `Take Profit: ${target === 'Matched' ? 'Strongest matching combo TP' : `${target} pts favorable excursion`}`
  ];
  if (Number(bePct) > 0) rules.push(`Breakeven: move SL to entry once price reaches ${bePct}% of Target`);
  if (reverseOnStop) rules.push('Reverse Signal: on SL close-through, place opposite limit at opposite side of signal candle');
  if (horizon === '5m') rules.push('Timed exit after 5 minutes if neither SL nor TP is hit');
  else if (horizon === '15m') rules.push('Timed exit after 15 minutes if neither SL nor TP is hit');
  else if (horizon === '30m') rules.push('Timed exit after 30 minutes if neither SL nor TP is hit');
  else rules.push('No timed exit (SL / TP only until end of session)');
  return rules;
}

// ==================== MATRIX & DETAIL ENTRYPOINTS ====================
function applyRowFilters(rows, filters = {}) {
  const q = String(filters.search || '').trim().toLowerCase();
  const minTrades = filters.minTrades != null && filters.minTrades !== '' ? Number(filters.minTrades) : null;
  const minPf = filters.minPf != null && filters.minPf !== '' ? Number(filters.minPf) : null;
  const ranges = filters.ranges && typeof filters.ranges === 'object' ? Object.entries(filters.ranges) : [];

  return rows.filter(r => {
    if (filters.hideLosers && (Number(r.netPts) <= 0 || Number(r.pf) < 1)) return false;
    if (filters.positiveRr && Number(r.stop) > 0 && Number(r.target) > 0 && Number(r.stop) > Number(r.target)) return false;
    if (q && !r.name.toLowerCase().includes(q)) return false;
    if (minTrades != null && r.trades < minTrades) return false;
    if (minPf != null && r.pf < minPf) return false;
    for (const [col, rng] of ranges) {
      if (!rng) continue;
      const val = Number(r[col]);
      if (!Number.isFinite(val)) {
        if (rng.min != null && rng.min !== '') return false;
        if (rng.max != null && rng.max !== '') return false;
        continue;
      }
      if (rng.min != null && rng.min !== '' && val < Number(rng.min)) return false;
      if (rng.max != null && rng.max !== '' && val > Number(rng.max)) return false;
    }
    return true;
  });
}

function sortRows(rows, sortBy = 'netPts', sortDir = 'desc') {
  const dir = sortDir === 'asc' ? 1 : -1;
  const key = ['name', 'stop', 'target', 'trades', 'wr', 'pf', 'netPts', 'maxDd', 'avgTrade', 'perDay', 'trainNet', 'valNet'].includes(sortBy)
    ? sortBy
    : 'netPts';
  rows.sort((a, b) => {
    if (key === 'name') return dir * String(a.name).localeCompare(String(b.name));
    const av = Number(a[key]) || 0;
    const bv = Number(b[key]) || 0;
    if (av !== bv) return dir * (av - bv);
    return (b.pf - a.pf) || (b.netPts - a.netPts);
  });
}

const matrixRowsCache = new Map();
const filteredRowsCache = new Map();

function runLabMatrix(sessions, opts = {}) {
  const {
    sessionFilter = 'ALL',
    period = -1,
    horizon = '15m',
    scope = 'best', // 'best' | 'all' | 'one' | 'portfolio' | 'favorites' | 'custom'
    comboId = 'All accepted',
    customStop = 12,
    customTarget = 22,
    favorites = [],
    filters = {},
    sortBy = 'netPts',
    sortDir = 'desc',
    page = 0,
    pageSize = 60,
    bePct = 0,
    reverseOnStop = false
  } = opts;

  const dataset = prepareDataset(sessions, horizon);
  const { combos, sessionList, totalBars } = dataset;
  const comboNames = combos.map(c => c.name);
  const settingsPerCombo = STOP_GRID.length * TARGET_GRID.length;
  const evalOpts = { period: Number(period), sessionFilter, bePct: Number(bePct) || 0, reverseOnStop: Boolean(reverseOnStop) };
  const datasetFp = buildDatasetFingerprint(sessions, horizon);
  const cacheKey = `${datasetFp}|${scope}|${period}|${sessionFilter}|${evalOpts.bePct}|${evalOpts.reverseOnStop ? 1 : 0}|${scope === 'one' ? comboId : ''}`;

  let rows = [];
  let portfolioDetail = null;
  let totalGridCount = combos.length * settingsPerCombo;

  if ((scope === 'all' || scope === 'best' || scope === 'one') && matrixRowsCache.has(cacheKey)) {
    rows = matrixRowsCache.get(cacheKey);
    if (scope === 'one') totalGridCount = settingsPerCombo;
  } else if (scope === 'portfolio') {
    portfolioDetail = evaluatePortfolioPool(dataset, opts);
    rows = [{
      comboId: portfolioDetail.comboId,
      name: portfolioDetail.combo.name,
      group: 'PF Pool',
      stop: portfolioDetail.stop,
      target: portfolioDetail.target,
      trades: portfolioDetail.trades,
      tp: portfolioDetail.tp,
      sl: portfolioDetail.sl,
      timeout: portfolioDetail.timeout,
      wr: portfolioDetail.wr,
      pf: portfolioDetail.pf,
      netPts: portfolioDetail.netPts,
      maxDd: portfolioDetail.maxDd,
      avgTrade: portfolioDetail.avgTrade,
      perDay: portfolioDetail.perDay,
      trainNet: portfolioDetail.trainNet,
      valNet: portfolioDetail.valNet
    }];
    totalGridCount = combos.length * settingsPerCombo;
  } else if (scope === 'custom') {
    const c = dataset.comboMap.get(comboId) || combos[0];
    if (c) {
      const sVal = Number(customStop) || 12;
      const tVal = Number(customTarget) || 22;
      const r = evalSigIds(dataset, c.sigIds, STOP_GRID.indexOf(sVal), TARGET_GRID.indexOf(tVal), {
        ...evalOpts,
        customStop: sVal,
        customTarget: tVal
      });
      rows.push({ ...r, comboId: c.id, name: c.name, group: 'Custom' });
    }
  } else if (scope === 'one') {
    const c = dataset.comboMap.get(comboId) || combos[0];
    if (c) {
      for (let si = 0; si < STOP_GRID.length; si++) {
        for (let ti = 0; ti < TARGET_GRID.length; ti++) {
          const r = evalSigIds(dataset, c.sigIds, si, ti, evalOpts);
          if (r.trades > 0 && r.pf >= 1) rows.push({ ...r, comboId: c.id, name: c.name, group: 'Combo' });
        }
      }
    }
    totalGridCount = settingsPerCombo;
  } else if (scope === 'favorites') {
    const favSet = new Set(Array.isArray(favorites) ? favorites : []);
    for (const c of combos) {
      for (let si = 0; si < STOP_GRID.length; si++) {
        for (let ti = 0; ti < TARGET_GRID.length; ti++) {
          const fk = `${c.id}|${STOP_GRID[si]}|${TARGET_GRID[ti]}`;
          if (!favSet.has(fk)) continue;
          const r = evalSigIds(dataset, c.sigIds, si, ti, evalOpts);
          if (r.trades > 0) rows.push({ ...r, comboId: c.id, name: c.name, group: 'Favorite' });
        }
      }
    }
  } else if (scope === 'all') {
    const maxCombos = (evalOpts.bePct > 0 || evalOpts.reverseOnStop) ? Math.min(combos.length, 80) : combos.length;
    const step = (evalOpts.bePct > 0 || evalOpts.reverseOnStop) ? 2 : 1;
    for (let ci = 0; ci < maxCombos; ci++) {
      const c = combos[ci];
      for (let si = 0; si < STOP_GRID.length; si += step) {
        for (let ti = 0; ti < TARGET_GRID.length; ti += step) {
          const r = evalSigIds(dataset, c.sigIds, si, ti, evalOpts);
          if (r.trades > 0 && r.pf >= 1) rows.push({ ...r, comboId: c.id, name: c.name, group: 'Combo' });
        }
      }
    }
  } else {
    // 'best' — highest netPts (tie-break PF) per combination, excluding PF < 1
    const maxCombos = (evalOpts.bePct > 0 || evalOpts.reverseOnStop) ? Math.min(combos.length, 120) : combos.length;
    const step = (evalOpts.bePct > 0 || evalOpts.reverseOnStop) ? 2 : 1;
    for (let ci = 0; ci < maxCombos; ci++) {
      const c = combos[ci];
      let best = null;
      for (let si = 0; si < STOP_GRID.length; si += step) {
        for (let ti = 0; ti < TARGET_GRID.length; ti += step) {
          const r = evalSigIds(dataset, c.sigIds, si, ti, evalOpts);
          if (r.trades === 0 || r.pf < 1) continue;
          if (!best || r.netPts > best.netPts || (r.netPts === best.netPts && r.pf > best.pf)) best = r;
        }
      }
      if (best) rows.push({ ...best, comboId: c.id, name: c.name, group: 'Combo' });
    }
  }

  if ((scope === 'all' || scope === 'best' || scope === 'one') && !matrixRowsCache.has(cacheKey)) {
    if (matrixRowsCache.size >= 12) {
      const oldest = matrixRowsCache.keys().next().value;
      matrixRowsCache.delete(oldest);
    }
    matrixRowsCache.set(cacheKey, rows);
  }

  const fKey = `${cacheKey}|${JSON.stringify(filters)}|${sortBy}|${sortDir}`;
  let filtered = filteredRowsCache.get(fKey);
  if (!filtered) {
    filtered = applyRowFilters(rows, filters);
    sortRows(filtered, sortBy, sortDir);
    if (filteredRowsCache.size >= 10) {
      const oldest = filteredRowsCache.keys().next().value;
      filteredRowsCache.delete(oldest);
    }
    filteredRowsCache.set(fKey, filtered);
  }

  const safePageSize = Math.max(10, Math.min(200, Number(pageSize) || 60));
  const totalPages = Math.max(1, Math.ceil(filtered.length / safePageSize));
  const safePage = Math.max(0, Math.min(totalPages - 1, Number(page) || 0));
  const pagedRows = filtered.slice(safePage * safePageSize, (safePage + 1) * safePageSize);

  return {
    days: sessionList,
    totalBars,
    stops: STOP_GRID,
    targets: TARGET_GRID,
    settingsPerCombo,
    totalCombos: combos.length,
    totalGridCount,
    filteredCount: filtered.length,
    page: safePage,
    pageSize: safePageSize,
    totalPages,
    comboNames: safePage === 0 ? comboNames : undefined,
    rows: pagedRows,
    topMcCandidates: safePage === 0 ? filtered.slice(0, 15).map(r => ({
      comboId: r.comboId,
      name: r.name,
      stop: r.stop,
      target: r.target,
      trades: r.trades,
      wr: r.wr,
      pf: r.pf,
      netPts: r.netPts
    })) : undefined,
    portfolioDetail
  };
}

function runLabDetail(sessions, opts = {}) {
  const {
    comboId = 'All accepted',
    stop = 12,
    target = 22,
    sessionFilter = 'ALL',
    period = -1,
    horizon = '15m',
    bePct = 0,
    reverseOnStop = false
  } = opts;

  const dataset = prepareDataset(sessions, horizon);
  if (comboId === '__portfolio__' || opts.scope === 'portfolio') {
    return evaluatePortfolioPool(dataset, opts);
  }

  const combo = dataset.comboMap.get(comboId) || dataset.combos[0];
  if (!combo) {
    return {
      combo: { id: comboId, name: comboId, entryRules: [] },
      exitRules: [],
      trades: 0, tp: 0, sl: 0, timeout: 0, wr: 0, pf: 0, netPts: 0, maxDd: 0,
      equityCurve: [0], drawdownCurve: [0], dayBreakdown: [], dailyTrades: [], tradesList: []
    };
  }

  const sVal = Number(stop) || 12;
  const tVal = Number(target) || 22;
  const detail = evalSigIds(dataset, combo.sigIds, STOP_GRID.indexOf(sVal), TARGET_GRID.indexOf(tVal), {
    period: Number(period),
    sessionFilter,
    collectTrades: true,
    customStop: sVal,
    customTarget: tVal,
    bePct: Number(bePct) || 0,
    reverseOnStop: Boolean(reverseOnStop)
  });

  return {
    comboId: combo.id,
    combo: {
      id: combo.id,
      name: combo.name,
      group: 'Combo',
      entryRules: combo.name.split(' + ').map(describeAtom)
    },
    exitRules: buildExitRules(detail.stop, detail.target, horizon, bePct, reverseOnStop),
    ...detail
  };
}

function getLabCatalog() {
  return {
    triggers: [
      '★ Agreement', 'Deferred', 'Early Absorption', 'Zone RXN', '★ Strong RXN',
      '50% Retest', 'Stop Run', 'BOS/CHoCH', 'BOS', 'CHoCH', 'SWEEP',
      'Deep Effort', 'EXHAUST', 'A+ EXHAUST', 'Score 8+',
      'CVD Div', 'CVD Abs', 'CVD Sweep', 'Heavy Absorption',
      'Delta Flip Trap', 'Strip 5+ Consensus',
      'IND:All Signals',
      ...indicatorsEngine.IND_TRIGGER_ATOMS
    ],
    contexts: [
      'Agreeing delta', 'Opposing delta', 'Close agrees', 'Close opposes',
      'Brain aligned', 'Brain opposite',
      'Strip PRICE agrees', 'Strip CVD agrees', 'Strip TAPE agrees', 'Strip NEXT agrees', 'Strip 4+ rows agree',
      'Normal tape', 'Fast tape', 'Fast streak 2+', 'Tape progress',
      'Tape low progress', 'Fast aligned progress', 'Fast directional stall',
      'RangeRotation', 'TrendUp', 'TrendDown', 'FailedAuctionUp', 'FailedAuctionDown',
      'Profile P-Shape', 'Profile b-Shape', 'Profile D-Shape',
      'Struct BOS aligned', 'Struct CHoCH aligned', 'Struct Sweep aligned',
      'Heavy absorption same bar', 'Heavy absorption prev bar',
      'STOP same bar', 'STOP prev bar', 'Lightning agrees', 'Lightning prev agrees',
      'High Volume (200+)', 'Low Volume (<=60)', 'EMA20 aligned',
      'HUD Prob 60%+', 'CVD points 3+', 'CVD Freight Train', 'WALL', 'ZONE+CVD',
      ...indicatorsEngine.IND_CONTEXT_ATOMS
    ],
    zones: [
      'Zone Absorption', 'Zone Imbalance', 'Zone Hvn', 'Zone Vwap',
      'Zone AnchoredVwap', 'Zone VwapBand', 'Zone ProfilePoc', 'Zone ProfileVal', 'Zone DeltaProfile',
      ...indicatorsEngine.IND_ZONE_ATOMS
    ],
    explanations: ATOM_EXPLANATIONS,
    stops: STOP_GRID,
    targets: TARGET_GRID
  };
}

function filterSignalsBySpec(dataset, opts = {}) {
  const {
    triggerMode = 'any', // 'any' | 'selected'
    triggerLogic = 'any', // 'any' | 'all'
    triggers = [],
    include = [],
    exclude = [],
    sideFilter = 0, // 0 = both, 1 = long, -1 = short
    period = -1,
    sessionFilter = 'ALL'
  } = opts;

  const out = [];
  const signals = dataset.signals;
  for (let i = 0; i < signals.length; i++) {
    const s = signals[i];
    if (period >= 0 && s.period !== Number(period)) continue;
    if (sessionFilter && sessionFilter !== 'ALL' && s.date !== sessionFilter) continue;
    if (sideFilter && s.side !== Number(sideFilter)) continue;

    if (triggerMode === 'selected' && triggers.length > 0) {
      if (triggerLogic === 'all') {
        let ok = true;
        for (const t of triggers) if (!s.tags.has(t)) { ok = false; break; }
        if (!ok) continue;
      } else {
        let ok = false;
        for (const t of triggers) if (s.tags.has(t)) { ok = true; break; }
        if (!ok) continue;
      }
    }

    let incOk = true;
    for (const tag of include) {
      if (!s.tags.has(tag)) { incOk = false; break; }
    }
    if (!incOk) continue;

    let excOk = true;
    for (const tag of exclude) {
      if (s.tags.has(tag)) { excOk = false; break; }
    }
    if (!excOk) continue;

    out.push(i);
  }
  return Int32Array.from(out);
}

function buildCustomComboName(opts = {}) {
  if (opts.name && String(opts.name).trim()) return String(opts.name).trim();
  const parts = [];
  if (opts.triggerMode === 'selected' && opts.triggers?.length) {
    parts.push(opts.triggers.join(opts.triggerLogic === 'all' ? ' + ' : ' | '));
  } else {
    parts.push('Any Trigger');
  }
  if (opts.include?.length) parts.push(...opts.include);
  if (opts.exclude?.length) parts.push(...opts.exclude.map(x => `NOT ${x}`));
  if (Number(opts.sideFilter) === 1) parts.push('LONG Only');
  else if (Number(opts.sideFilter) === -1) parts.push('SHORT Only');
  return parts.join(' + ');
}

function runCustomComboTest(sessions, opts = {}) {
  const {
    horizon = '15m',
    slTpMode = 'best', // 'best' | 'custom'
    customStop = 16,
    customTarget = 50,
    period = -1,
    sessionFilter = 'ALL',
    bePct = 0,
    reverseOnStop = false
  } = opts;

  const dataset = prepareDataset(sessions, horizon);
  const sigIds = filterSignalsBySpec(dataset, opts);
  const comboName = buildCustomComboName(opts);

  const entryRules = [];
  if (opts.triggerMode === 'selected' && opts.triggers?.length) {
    for (const t of opts.triggers) entryRules.push(describeAtom(t));
  } else {
    entryRules.push({
      title: 'Any Trigger',
      desc: 'الدخول على أي إشارة أساسية تصدر من المحرك (Brain / DeepEffort / CVD / Zone) بشرط تحقق شروط السياق أدناه.'
    });
  }
  for (const inc of opts.include || []) entryRules.push(describeAtom(inc));
  for (const exc of opts.exclude || []) {
    entryRules.push({
      title: `NOT ${exc}`,
      desc: `استبعاد ومنع الدخول تماماً إذا كان شرط (${exc}) متحققاً على الشمعة.`
    });
  }
  if (Number(opts.sideFilter) === 1) entryRules.push({ title: 'LONG Only', desc: 'تصفية الصفقات لقبول صفقات الشراء فقط.' });
  if (Number(opts.sideFilter) === -1) entryRules.push({ title: 'SHORT Only', desc: 'تصفية الصفقات لقبول صفقات البيع فقط.' });

  if (!sigIds.length) {
    return {
      comboId: '__custom__',
      combo: { id: '__custom__', name: comboName, entryRules },
      exitRules: buildExitRules(customStop, customTarget, horizon),
      matchedSignals: 0,
      topSlTpGrid: [],
      trades: 0, tp: 0, sl: 0, timeout: 0, wr: 0, pf: 0, netPts: 0, maxDd: 0, avgTrade: 0,
      equityCurve: [0], drawdownCurve: [0], dayBreakdown: [], dailyTrades: [], tradesList: [],
      stop: customStop, target: customTarget
    };
  }

  const topSlTpGrid = [];
  let bestSi = STOP_GRID.indexOf(Number(customStop));
  let bestTi = TARGET_GRID.indexOf(Number(customTarget));

  if (slTpMode === 'best') {
    for (let si = 0; si < STOP_GRID.length; si++) {
      for (let ti = 0; ti < TARGET_GRID.length; ti++) {
        const r = evalSigIds(dataset, sigIds, si, ti, { period: -1, sessionFilter: 'ALL' });
        if (r.trades > 0) topSlTpGrid.push(r);
      }
    }
    topSlTpGrid.sort((a, b) => (b.netPts - a.netPts) || (b.pf - a.pf));
    if (topSlTpGrid.length) {
      bestSi = topSlTpGrid[0].si;
      bestTi = topSlTpGrid[0].ti;
    }
  }

  const sVal = bestSi >= 0 ? STOP_GRID[bestSi] : (Number(customStop) || 16);
  const tVal = bestTi >= 0 ? TARGET_GRID[bestTi] : (Number(customTarget) || 50);
  const detail = evalSigIds(dataset, sigIds, bestSi, bestTi, {
    period: -1,
    sessionFilter: 'ALL',
    collectTrades: true,
    customStop: sVal,
    customTarget: tVal,
    bePct: Number(bePct) || 0,
    reverseOnStop: Boolean(reverseOnStop)
  });

  const riskSpecs = [
    { label: 'Base (No BE / No Rev)', bePct: 0, rev: false },
    { label: 'BE @ 50% TP', bePct: 50, rev: false },
    { label: 'BE @ 70% TP', bePct: 70, rev: false },
    { label: 'BE @ 85% TP', bePct: 85, rev: false },
    { label: 'BE @ 90% TP', bePct: 90, rev: false },
    { label: '↺ Reverse SL', bePct: 0, rev: true },
    { label: 'BE 70% + ↺ Reverse', bePct: 70, rev: true },
    { label: 'BE 85% + ↺ Reverse', bePct: 85, rev: true }
  ];
  const riskComparison = riskSpecs.map(rs => {
    const rr = evalSigIds(dataset, sigIds, bestSi, bestTi, {
      period: -1, sessionFilter: 'ALL', customStop: sVal, customTarget: tVal,
      bePct: rs.bePct, reverseOnStop: rs.rev
    });
    return { label: rs.label, bePct: rs.bePct, reverseOnStop: rs.rev, trades: rr.trades, wr: rr.wr, pf: rr.pf, maxDd: rr.maxDd, netPts: rr.netPts };
  });

  return {
    comboId: '__custom__',
    combo: { id: '__custom__', name: comboName, entryRules },
    exitRules: buildExitRules(detail.stop, detail.target, horizon, bePct, reverseOnStop),
    matchedSignals: sigIds.length,
    topSlTpGrid: topSlTpGrid.slice(0, 12),
    riskComparison,
    ...detail
  };
}

const recommendCache = new Map();

function evalBestComboCellFast(dataset, sigIds, minTrades) {
  const sigSession = dataset.sigSession;
  const sigLocal = dataset.sigLocal;
  const sigTimeoutBar = dataset.sigTimeoutBar;
  const sigTimeoutNet = dataset.sigTimeoutNet;
  const sigStopHit = dataset.sigStopHit;
  const sigTargetHit = dataset.sigTargetHit;
  const openUntil = dataset._openUntilScratch;
  const splitIdx = Math.max(1, Math.ceil(dataset.sessionList.length * 0.7));
  const S = STOP_GRID.length;
  const T = TARGET_GRID.length;
  const sigLen = sigIds.length;

  let bestSi = -1, bestTi = -1;
  let bestPf = -1, bestNet = -Infinity;

  for (let si = 0; si < S; si++) {
    const stopNet = -STOP_GRID[si] - FEE_PTS;
    for (let ti = 0; ti < T; ti++) {
      const targetNet = TARGET_GRID[ti] - FEE_PTS;
      openUntil.fill(-1);
      let trades = 0, grossWin = 0, grossLoss = 0, netPts = 0;
      for (let idx = 0; idx < sigLen; idx++) {
        const sIdx = sigIds[idx];
        const sessIdx = sigSession[sIdx];
        const loc = sigLocal[sIdx];
        if (loc <= openUntil[sessIdx]) continue;

        const sh = sigStopHit[sIdx * S + si];
        const th = sigTargetHit[sIdx * T + ti];
        let exitBar, net;
        if (sh >= 0 && (th < 0 || sh <= th)) {
          exitBar = sh;
          net = stopNet;
          grossLoss -= stopNet;
        } else if (th >= 0) {
          exitBar = th;
          net = targetNet;
          grossWin += targetNet;
        } else {
          exitBar = sigTimeoutBar[sIdx];
          net = sigTimeoutNet[sIdx];
          if (net > 0) grossWin += net;
          else grossLoss -= net;
        }
        openUntil[sessIdx] = exitBar;
        trades++;
        netPts += net;
      }
      if (trades < minTrades) continue;
      const rawPf = grossLoss > 0 ? grossWin / grossLoss : (grossWin > 0 ? 99 : 0);
      const pf = Math.round(rawPf * 100) / 100;
      const roundedNet = Math.round(netPts * 100) / 100;
      if (pf > bestPf || (pf === bestPf && roundedNet > bestNet)) {
        bestPf = pf;
        bestNet = roundedNet;
        bestSi = si;
        bestTi = ti;
      }
    }
  }
  if (bestSi < 0 || bestPf < 1.15) return null;
  return evalSigIds(dataset, sigIds, bestSi, bestTi, {});
}

function runComboDiscovery(sessions, opts = {}) {
  const { mode = 'random', horizon = '15m', minTrades = 15 } = opts;
  const dataset = prepareDataset(sessions, horizon);
  const cat = getLabCatalog();

  if (mode === 'recommend') {
    const recKey = `${buildDatasetFingerprint(sessions, horizon)}|${minTrades}`;
    if (recommendCache.has(recKey)) return recommendCache.get(recKey);
    const recs = [];
    for (let i = 0; i < dataset.combos.length; i++) {
      const c = dataset.combos[i];
      if (c.name === 'All accepted' || c.signalCount < minTrades) continue;
      const best = evalBestComboCellFast(dataset, c.sigIds, minTrades);
      if (best && best.pf >= 1.15) {
        const tag = (best.trainNet > 0 && best.valNet > 0) ? 'Train+Val Consistent'
          : (best.pf >= 1.5 ? 'High PF' : 'High Net');
        recs.push({
          name: c.name,
          badge: tag,
          triggerMode: 'selected',
          triggers: c.name.split(' + ').filter(x => cat.triggers.includes(x)),
          include: c.name.split(' + ').filter(x => !cat.triggers.includes(x)),
          exclude: [],
          ...best
        });
      }
    }
    recs.sort((a, b) => (b.pf - a.pf) || (b.netPts - a.netPts));
    const out = { mode, items: recs.slice(0, 14) };
    if (recommendCache.size >= 8) recommendCache.delete(recommendCache.keys().next().value);
    recommendCache.set(recKey, out);
    return out;
  }

  // Random generator: test up to 35 random combinations and return top 12 valid ones
  const poolCtx = [...cat.contexts, ...cat.zones];
  const items = [];
  const seen = new Set();

  for (let attempt = 0; attempt < 45 && items.length < 12; attempt++) {
    const useTrig = Math.random() < 0.6;
    const triggers = useTrig ? [cat.triggers[Math.floor(Math.random() * cat.triggers.length)]] : [];
    const nInc = 1 + Math.floor(Math.random() * 2);
    const include = [];
    for (let k = 0; k < nInc; k++) {
      const pick = poolCtx[Math.floor(Math.random() * poolCtx.length)];
      if (!include.includes(pick)) include.push(pick);
    }
    const spec = {
      triggerMode: useTrig ? 'selected' : 'any',
      triggerLogic: 'any',
      triggers,
      include,
      exclude: []
    };
    const key = JSON.stringify(spec);
    if (seen.has(key)) continue;
    seen.add(key);

    const sigIds = filterSignalsBySpec(dataset, spec);
    if (sigIds.length < minTrades) continue;

    let best = null;
    for (let si = 0; si < STOP_GRID.length; si += 2) {
      for (let ti = 0; ti < TARGET_GRID.length; ti += 2) {
        const r = evalSigIds(dataset, sigIds, si, ti, {});
        if (r.trades < minTrades) continue;
        if (!best || r.netPts > best.netPts) best = r;
      }
    }
    if (best) {
      items.push({
        name: buildCustomComboName(spec),
        badge: best.pf >= 1.3 ? 'Strong Random' : 'Random',
        ...spec,
        ...best
      });
    }
  }
  items.sort((a, b) => (b.pf - a.pf) || (b.netPts - a.netPts));
  return { mode, items };
}

function inspectChartBar(sessions, opts = {}) {
  const { date, localIndex, barIndex, horizon = '15m' } = opts;
  const dataset = prepareDataset(sessions, horizon);
  const sessIdx = dataset.sessionList.findIndex(s => s.date === date);
  const sess = sessIdx >= 0 ? dataset.sessions[sessIdx] : null;
  const frames = sess?.frames || [];
  let frame = (localIndex != null && frames[localIndex]) ? frames[localIndex] : null;
  if (!frame && barIndex != null) frame = frames.find(f => f.barIndex === barIndex);

  const cat = getLabCatalog();
  const trigSet = new Set(cat.triggers);
  const ctxSet = new Set(cat.contexts);
  const zoneSet = new Set(cat.zones);

  const signalsOnBar = dataset.signals.filter(s =>
    s.date === date && ((localIndex != null && s.localIndex === Number(localIndex)) || (barIndex != null && s.barIndex === Number(barIndex)))
  );

  const activeTriggers = new Set();
  const activeContexts = new Set();
  const activeZones = new Set();

  for (const s of signalsOnBar) {
    for (const tag of s.tags) {
      if (trigSet.has(tag)) activeTriggers.add(tag);
      else if (ctxSet.has(tag)) activeContexts.add(tag);
      else if (zoneSet.has(tag)) activeZones.add(tag);
    }
  }

  if (frame) {
    if (frame.tapeFast) activeContexts.add('Fast tape');
    else activeContexts.add('Normal tape');
    if (frame.regime && ctxSet.has(String(frame.regime))) activeContexts.add(String(frame.regime));
    const tagsTmp = new Set();
    addZoneTags(tagsTmp, frame.zoneRead);
    addZoneTags(tagsTmp, frame.context);
    for (const z of tagsTmp) {
      if (zoneSet.has(z)) activeZones.add(z);
      else if (ctxSet.has(z)) activeContexts.add(z);
    }
    const barPos = frames.indexOf(frame);
    if (barPos >= 0) {
      const priorSummary = sessIdx > 0 ? indicatorsEngine.summarizePriorSession(dataset.sessions[sessIdx - 1]) : null;
      const indSigRes = indicatorsEngine.computeCanonicalSignalsForSession(frames, { priorSession: priorSummary });
      const indBar = indSigRes.barData[barPos];
      if (indBar) {
        for (const t of [...indBar.bullTriggers, ...indBar.bearTriggers]) activeTriggers.add(t);
        for (const c of [...indBar.allTags, ...indBar.bullTags, ...indBar.bearTags]) {
          if (zoneSet.has(c)) activeZones.add(c);
          else activeContexts.add(c);
        }
      }
    }
  }

  return {
    date: date || sess?.date || '',
    localIndex: localIndex ?? null,
    barIndex: frame?.barIndex ?? barIndex ?? null,
    timeStr: frame?.bar?.[0] ? fmtCairoTime(frame.bar[0]) : '--:--:--',
    ohlc: frame?.bar ? { o: frame.bar[1], h: frame.bar[2], l: frame.bar[3], c: frame.bar[4], vol: frame.bar[5], delta: frame.bar[6] ?? frame.delta ?? 0 } : null,
    cvd: frame?.cumulativeDelta ?? 0,
    regime: frame?.regime || 'Unknown',
    allowedDir: frame?.allowedDir || 'BothSides',
    signalsOnBar: signalsOnBar.map(s => ({ side: s.side, rule: s.rule })),
    activeTriggers: [...activeTriggers],
    activeContexts: [...activeContexts],
    activeZones: [...activeZones],
    explanations: ATOM_EXPLANATIONS
  };
}

function runAutoAddOnOptimizer(sessions, opts = {}) {
  const { horizon = '15m', minTrades = 15 } = opts;
  const dataset = prepareDataset(sessions, horizon);
  const cat = getLabCatalog();
  const baseSigIds = filterSignalsBySpec(dataset, opts);
  if (!baseSigIds.length) return { basePf: 0, baseNet: 0, items: [] };

  let baseBest = null;
  for (let si = 0; si < STOP_GRID.length; si += 2) {
    for (let ti = 0; ti < TARGET_GRID.length; ti += 2) {
      const r = evalSigIds(dataset, baseSigIds, si, ti, {});
      if (r.trades > 0 && (!baseBest || r.netPts > baseBest.netPts)) baseBest = r;
    }
  }
  const basePf = baseBest?.pf || 0;
  const baseNet = baseBest?.netPts || 0;

  const used = new Set([...(opts.include || []), ...(opts.exclude || [])]);
  const candidates = [...cat.contexts, ...cat.zones].filter(c => !used.has(c));
  const items = [];

  for (const cand of candidates) {
    for (const action of ['include', 'exclude']) {
      const nextOpts = {
        ...opts,
        include: action === 'include' ? [...(opts.include || []), cand] : (opts.include || []),
        exclude: action === 'exclude' ? [...(opts.exclude || []), cand] : (opts.exclude || [])
      };
      const sigIds = filterSignalsBySpec(dataset, nextOpts);
      if (sigIds.length < minTrades || sigIds.length === baseSigIds.length) continue;

      let best = null;
      for (let si = 0; si < STOP_GRID.length; si += 2) {
        for (let ti = 0; ti < TARGET_GRID.length; ti += 2) {
          const r = evalSigIds(dataset, sigIds, si, ti, {});
          if (r.trades < minTrades) continue;
          if (!best || r.pf > best.pf || (r.pf === best.pf && r.netPts > best.netPts)) best = r;
        }
      }
      if (best && (best.pf > basePf || best.netPts > baseNet)) {
        items.push({
          action,
          tag: cand,
          name: `${action === 'include' ? '+ ' : '− NOT '}${cand}`,
          badge: best.pf > basePf ? `PF +${(best.pf - basePf).toFixed(2)}` : `Net +${(best.netPts - baseNet).toFixed(0)}`,
          ...best
        });
      }
    }
  }

  items.sort((a, b) => (b.pf - a.pf) || (b.netPts - a.netPts));
  return { basePf, baseNet, items: items.slice(0, 8) };
}

function evaluateChartSignals(session, defs = []) {
  if (!session?.frames?.length || !Array.isArray(defs) || !defs.length) {
    return { matches: {}, customFills: [] };
  }
  const dataset = prepareDataset([session], '15m');
  const matches = {};
  const customFills = [];
  for (const def of defs) {
    if (!def || def.enabled === false || !def.id) continue;
    const sigIds = filterSignalsBySpec(dataset, {
      triggerMode: def.triggerMode || 'any',
      triggerLogic: def.triggerLogic || 'any',
      triggers: Array.isArray(def.triggers) ? def.triggers : [],
      include: Array.isArray(def.include) ? def.include : [],
      exclude: Array.isArray(def.exclude) ? def.exclude : [],
      sideFilter: Number(def.sideFilter || 0),
      period: def.period != null ? Number(def.period) : -1,
      sessionFilter: 'ALL'
    });
    const list = [];
    for (let i = 0; i < sigIds.length; i++) {
      const s = dataset.signals[sigIds[i]];
      list.push({
        localIndex: s.localIndex,
        barIndex: s.barIndex,
        signalTime: s.signalTime,
        side: s.side,
        entryPrice: s.entryPrice,
        rule: s.rule
      });
    }
    matches[def.id] = list;

    const sVal = Number(def.stop) || 16;
    const tVal = Number(def.target) || 22;
    const sim = evalSigIds(dataset, sigIds, STOP_GRID.indexOf(sVal), TARGET_GRID.indexOf(tVal), {
      collectTrades: true,
      customStop: sVal,
      customTarget: tVal,
      bePct: Number(def.bePct) || 0,
      reverseOnStop: Boolean(def.reverseOnStop)
    });
    const sigName = def.label || def.name || 'Custom Signal';
    for (const tr of sim.tradesList || []) {
      customFills.push({
        signalTime: tr.signalTime,
        entryTimeStr: tr.entryTimeStr,
        side: tr.side,
        name: sigName,
        rule: tr.rule,
        entryPrice: tr.entryPrice,
        stopPrice: tr.stopPrice,
        targetPrice: tr.targetPrice,
        exitPrice: tr.exitPrice,
        outcome: tr.outcome,
        net: tr.net,
        localIndex: tr.localIndex,
        barIndex: tr.barIndex,
        date: tr.date,
        traceId: sigName
      });
    }
  }
  customFills.sort((a, b) => (a.signalTime || 0) - (b.signalTime || 0));
  return { matches, customFills };
}

module.exports = {
  STOP_GRID,
  TARGET_GRID,
  ATOM_EXPLANATIONS,
  getLabCatalog,
  runLabMatrix,
  runLabDetail,
  runCustomComboTest,
  runComboDiscovery,
  inspectChartBar,
  runAutoAddOnOptimizer,
  evaluateChartSignals
};
