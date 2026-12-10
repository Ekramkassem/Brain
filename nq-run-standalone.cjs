const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const readline = require('node:readline');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { readQuotedCsv } = require('./nq-brain-agreement.cjs');
const { outcomes, score, aggregate } = require('./nq-test-tape-absorption.cjs');
const index = require('./NQ-signal-lab-index.json');

const hostExe = path.join(__dirname, 'BrainStandaloneHost', 'bin', 'Release', 'net8.0-windows', 'BrainStandaloneHost.exe');
const profilesDir = path.join(__dirname, 'brain-replay-settings');
const defaultLastFile = path.join(os.homedir(), 'Downloads', 'NQ 12-26.Last.txt');
const sibling = (file, ext) => file.replace(/\.Last\.txt$/i, '.' + ext + '.txt');

function checksum(filenames) {
  const hash = createHash('sha256');
  for (const name of filenames) {
    if (fs.existsSync(name)) hash.update(fs.readFileSync(name));
  }
  return hash.digest('hex');
}

const rulesVersion = checksum([
  'OrderFlowContextBrain.cs',
  'smartDeepEffortsNQ.cs',
  'AtasHeavyAbsorptionNT8.cs',
  'AtasHvnProfileNT8.cs',
  'BrainStandaloneHost/Program.cs',
  'BrainStandaloneHost/RawTickRangeBuilder.cs',
  'BrainStandaloneHost/Shims/NinjaTraderShims.cs',
  'BrainStandaloneHost/Shims/SharpDXShims.cs',
  'nq-run-standalone.cjs'
].map(f => path.join(__dirname, f)));

function terms(name) {
  return name.replace('Fast + acceleration 1.5x', 'Fast acceleration 1.5x').split(' + ');
}

function decodeFeaturesFromHex(hexStr, prior, row, side) {
  const mask = BigInt('0x' + (hexStr || '0'));
  const s = new Set(['All accepted']);
  const audit = side > 0 ? row.bullAudit : row.bearAudit;
  if (audit?.pattern) s.add(audit.pattern);
  if (row.regime) s.add(row.regime);
  const add = (name, cond) => { if (cond) s.add(name); };
  add('EXHAUST', (mask & 0x1n) !== 0n);
  add('Opposing delta', (mask & 0x2n) !== 0n);
  add('Agreeing delta', (mask & 0x4n) !== 0n);
  add('Known L2 target', (mask & 0x8n) !== 0n);
  add('Fast tape', (mask & 0x10n) !== 0n);
  add('Fast + acceleration 1.5x', (mask & 0x20n) !== 0n);
  add('Fast acceleration 1.5x', (mask & 0x20n) !== 0n);
  add('Phase pace 1.8+', (mask & 0x40n) !== 0n);
  add('Fast streak 2+', (mask & 0x80n) !== 0n);
  add('Fast aligned progress', (mask & 0x100n) !== 0n);
  add('Fast directional stall', (mask & 0x200n) !== 0n);
  add('Tape low progress', (mask & 0x400n) !== 0n);
  add('Score 8+', (mask & 0x800n) !== 0n);
  add('CVD points 3+', (mask & 0x1000n) !== 0n);
  add('Brain aligned', (mask & 0x2000n) !== 0n);
  add('Brain opposite', (mask & 0x4000n) !== 0n);
  add('Lightning agrees', (mask & 0x8000n) !== 0n);
  add('Heavy absorption same bar', (mask & 0x10000n) !== 0n);
  add('FailedAuctionDown', (mask & 0x20000n) !== 0n);
  add('FailedAuctionUp', (mask & 0x40000n) !== 0n);
  add('TrendDown', (mask & 0x80000n) !== 0n);
  add('RangeRotation', (mask & 0x100000n) !== 0n);
  add('Zone ProfileVal', (mask & 0x200000n) !== 0n);
  add('Zone ProfilePoc', (mask & 0x400000n) !== 0n);
  add('Zone EFF None', (mask & 0x800000n) !== 0n);
  add('Zone EFF Imbalance', (mask & 0x1000000n) !== 0n);
  add('Zone Imbalance', (mask & 0x2000000n) !== 0n);
  add('Zone Absorption', (mask & 0x4000000n) !== 0n);
  add('Zone Hvn', (mask & 0x8000000n) !== 0n);
  add('Zone VwapBand', (mask & 0x10000000n) !== 0n);
  if (audit?.sources) {
    for (const src of audit.sources.split(',').map(x => x.trim()).filter(x => x && x !== 'None')) {
      s.add('Zone ' + src);
    }
  }
  add('Heavy absorption previous bar', (side > 0 ? prior?.heavyBid : prior?.heavyAsk) > 0);
  add('Tape progress', row.tape?.response === 'Progress');
  add('STOP same bar', Boolean(row._stopNow));
  add('STOP previous bar', Boolean(prior?._stopNow));
  add('STOP then lightning', Boolean(prior?._stopNow) && (mask & 0x8000n) !== 0n);
  add('Lightning previous agrees', Boolean(side > 0 ? prior?._sweepBull : prior?._sweepBear));
  add('Prior fast stall reclaimed', prior?.tape?.fast && prior.tape.response === 'Stall' && prior.tape.dir === -side &&
    (row.close - (prior.high + prior.low) / 2) * side > 0);
  return s;
}

function openLineScanner(file) {
  const fd = fs.openSync(file, 'r');
  const buf = Buffer.allocUnsafe(4 * 1024 * 1024);
  let leftover = '';
  let lines = [];
  let idx = 0;
  let eof = false;
  return {
    next() {
      for (;;) {
        while (idx < lines.length) {
          const line = lines[idx++];
          if (line.length > 0) return line;
        }
        if (eof) return null;
        const n = fs.readSync(fd, buf, 0, buf.length, null);
        if (n === 0) {
          eof = true;
          if (leftover.length > 0) { const last = leftover; leftover = ''; return last; }
          return null;
        }
        const chunk = leftover + buf.toString('utf8', 0, n);
        const parts = chunk.split('\n');
        leftover = parts.pop();
        lines = parts;
        idx = 0;
      }
    },
    close() {
      try { fs.closeSync(fd); } catch {}
    }
  };
}

// Merge the three quote sources into one BBO timeline per session.
// Separate Bid/Ask exports are authoritative inside the window they cover.
// Outside that window (session open before the export begins, or the tail after
// its last quote) the BBO embedded in Last is used. Every segment stays labelled
// so the two sources are never confused.
async function loadQuotesByDate(bidFile, askFile, lastFile, dates) {
  const quotes = new Map(dates.map(d => [d, {
    times: [], bids: [], asks: [],
    sepTimes: [], sepBids: [], sepAsks: [],
    embTimes: [], embBids: [], embAsks: [],
    bidEvents: 0, askEvents: 0,
    sepFrom: null, sepTo: null
  }]));

  const hourCache = new Map();
  const stampTime = stamp => {
    const hKey = stamp.slice(0, 11);
    let hInfo = hourCache.get(hKey);
    if (!hInfo) {
      const hour = +stamp.slice(9, 11);
      const midnight = Date.UTC(+stamp.slice(0, 4), +stamp.slice(4, 6) - 1, +stamp.slice(6, 8));
      hInfo = {
        date: new Date(midnight + (hour === 23 ? 86400000 : 0)).toISOString().slice(0, 10),
        hourMs: midnight + hour * 3600000
      };
      hourCache.set(hKey, hInfo);
    }
    return {
      date: hInfo.date,
      time: hInfo.hourMs + (+stamp.slice(11, 13)) * 60000
        + (+stamp.slice(13, 15)) * 1000 + (+stamp.slice(16, 19))
    };
  };

  const makeSource = (file, type) => {
    const scanner = openLineScanner(file);
    let head = null;
    const advance = () => {
      for (;;) {
        const raw = scanner.next();
        if (raw === null) { head = null; return; }
        let line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
        if (line.charCodeAt(0) === 0xFEFF) line = line.slice(1);
        if (!line.trim()) continue;
        const s1 = line.indexOf(';');
        const s2 = s1 > 0 ? line.indexOf(';', s1 + 1) : -1;
        const stamp = s1 > 0 ? line.slice(0, s1) : '';
        const priceStr = s2 > 0 ? line.slice(s1 + 1, s2) : line.slice(s1 + 1);
        const price = +priceStr;
        if (stamp.length !== 23 || stamp[8] !== ' ' || stamp[15] !== ' ' || !(price > 0)) {
          throw new Error('Invalid ' + type + ' tick at ' + stamp);
        }
        const { date, time } = stampTime(stamp);
        head = { date, time, price: Math.round(price * 4) };
        return;
      }
    };
    return { type, advance, close: () => scanner.close(), get head() { return head; } };
  };

  const bid = makeSource(bidFile, 'Bid');
  const ask = makeSource(askFile, 'Ask');
  try {
    bid.advance();
    ask.advance();
    const current = new Map(dates.map(d => [d, { bid: 0, ask: 0 }]));
    const coverage = new Map(dates.map(d => [d, { from: null, to: null, bidFrom: null, bidTo: null, askFrom: null, askTo: null }]));

    while (bid.head || ask.head) {
      const pick = !bid.head ? ask : !ask.head ? bid : bid.head.time <= ask.head.time ? bid : ask;
      const event = pick.head;
      const store = quotes.get(event.date);
      if (store) {
        const cov = coverage.get(event.date);
        if (cov.from == null || event.time < cov.from) cov.from = event.time;
        if (cov.to == null || event.time > cov.to) cov.to = event.time;
        const side = pick.type === 'Bid' ? 'bid' : 'ask';
        cov[side + 'From'] ??= event.time;
        cov[side + 'To'] = event.time;
        const bbo = current.get(event.date);
        if (pick.type === 'Bid') { bbo.bid = event.price; store.bidEvents++; }
        else { bbo.ask = event.price; store.askEvents++; }
        const len = store.sepTimes.length;
        if (bbo.ask > bbo.bid && bbo.bid > 0 &&
          (len === 0 || store.sepTimes[len - 1] !== event.time || store.sepBids[len - 1] !== bbo.bid || store.sepAsks[len - 1] !== bbo.ask)) {
          store.sepTimes.push(event.time);
          store.sepBids.push(bbo.bid);
          store.sepAsks.push(bbo.ask);
        }
      }
      pick.advance();
    }

    for (const [date, cov] of coverage) {
      const store = quotes.get(date);
      if (store.bidEvents > 0 && store.askEvents > 0 && cov.from != null) {
        store.sepFrom = Math.max(cov.bidFrom, cov.askFrom);
        store.sepTo = Math.min(cov.bidTo, cov.askTo);
        const fT = [], fB = [], fA = [];
        for (let i = 0; i < store.sepTimes.length; i++) {
          const t = store.sepTimes[i];
          if (t >= store.sepFrom && t <= store.sepTo) {
            fT.push(t); fB.push(store.sepBids[i]); fA.push(store.sepAsks[i]);
          }
        }
        store.sepTimes = fT; store.sepBids = fB; store.sepAsks = fA;
      }
    }
  } finally {
    bid.close();
    ask.close();
  }

  // Embedded BBO from Last fills the head/tail (and whole sessions) that the
  // separate exports do not cover. Only BBO changes are stored.
  if (fs.existsSync(lastFile)) {
    const embeddedLast = new Map();
    const scanner = openLineScanner(lastFile);
    try {
      for (let raw = scanner.next(); raw !== null; raw = scanner.next()) {
        let line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
        if (line.charCodeAt(0) === 0xFEFF) line = line.slice(1);
        if (line.length < 24 || line[8] !== ' ') continue;
        const parts = line.split(';');
        const bidPx = +parts[2], askPx = +parts[3];
        if (!(bidPx > 0 && askPx > bidPx)) continue;
        const { date, time } = stampTime(parts[0]);
        const store = quotes.get(date);
        if (!store) continue;
        if (store.sepFrom != null && time >= store.sepFrom && time <= store.sepTo) continue;
        const b = Math.round(bidPx * 4), a = Math.round(askPx * 4);
        const prev = embeddedLast.get(date);
        if (prev && prev.b === b && prev.a === a) continue;
        embeddedLast.set(date, { b, a });
        const len = store.embTimes.length;
        if (len > 0 && store.embTimes[len - 1] === time && store.embBids[len - 1] === b && store.embAsks[len - 1] === a) continue;
        store.embTimes.push(time);
        store.embBids.push(b);
        store.embAsks.push(a);
      }
    } finally {
      scanner.close();
    }
  }

  for (const store of quotes.values()) {
    let i = 0, j = 0;
    while (i < store.sepTimes.length || j < store.embTimes.length) {
      const takeSep = j >= store.embTimes.length
        || (i < store.sepTimes.length && store.sepTimes[i] <= store.embTimes[j]);
      if (takeSep) {
        store.times.push(store.sepTimes[i]);
        store.bids.push(store.sepBids[i]);
        store.asks.push(store.sepAsks[i]);
        i++;
      } else {
        store.times.push(store.embTimes[j]);
        store.bids.push(store.embBids[j]);
        store.asks.push(store.embAsks[j]);
        j++;
      }
    }
    const hasSep = store.sepTimes.length > 0;
    const hasEmb = store.embTimes.length > 0;
    store.source = hasSep && hasEmb ? 'separate-bid-ask+embedded-bbo'
      : hasSep ? 'separate-bid-ask'
      : hasEmb ? 'embedded-last-bbo' : 'unavailable';
    delete store.sepTimes; delete store.sepBids; delete store.sepAsks;
    delete store.embTimes; delete store.embBids; delete store.embAsks;
  }
  return quotes;
}

function atomicWrite(filePath, content) {
  const tmp = filePath + '.' + process.pid + '.tmp';
  try {
    fs.writeFileSync(tmp, content);
    fs.renameSync(tmp, filePath);
  } finally {
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
  }
}

async function main() {
  const args = process.argv.slice(2);
  const lastFile = args[0] || defaultLastFile;
  const bidFile = args[1] || sibling(lastFile, 'Bid');
  const askFile = args[2] || sibling(lastFile, 'Ask');
  if (!fs.existsSync(lastFile)) throw new Error('Raw Last.txt not found: ' + lastFile);
  if (!fs.existsSync(bidFile)) throw new Error('Raw Bid.txt not found: ' + bidFile);
  if (!fs.existsSync(askFile)) throw new Error('Raw Ask.txt not found: ' + askFile);
  if (!fs.existsSync(hostExe)) throw new Error('BrainStandaloneHost.exe not built: ' + hostExe);

  const sessions = index.sessions.filter(day => day.localReplay && day.brainRuns.length);
  const dates = sessions.map(s => s.date);
  console.log('Merging raw Bid/Ask quotes from', bidFile, 'and', askFile, 'for', dates.join(', '), '...');
  const quotesByDate = await loadQuotesByDate(bidFile, askFile, lastFile, dates);

  const html = fs.readFileSync(path.join(__dirname, 'NQ-combination-dashboard.html'), 'utf8');
  const grid = JSON.parse(html.match(/id="grid-data"[^>]*>([^<]*)/)[1]);
  const definitions = grid.groups.map(([name], i) => ({ id: 'board:' + i, name, parts: terms(name), source: 'Brain reference' }));

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-standalone-'));
  const replayDays = {};
  const chartBars = {};
  const replaySignalRows = [];
  const replaySignalCoverage = [];
  const perDayModelRows = new Map();
  const perDayComponentGroups = new Map();
  const layerVerification = [];

  try {
    for (const session of sessions) {
      const profileDate = session.borrowedSettings ?? session.date;
      const settingsFile = path.join(profilesDir, profileDate + '_settings.csv');
      const rulesFile = path.join(profilesDir, profileDate + '_agreement_rules.csv');
      const outJson = path.join(tempDir, session.date + '.json');
      const auditDir = path.join(tempDir, 'audit_' + session.date);

      console.log('Running C# engine for', session.date, '(warmup from 2026-11-25, settings:', profileDate + ')...');
      execFileSync(hostExe, [
        '--ticks-last', lastFile,
        '--ticks-bid', bidFile,
        '--ticks-ask', askFile,
        '--from-date', '2026-11-25',
        '--to-date', session.date,
        '--realtime-from', session.date,
        '--settings', settingsFile,
        '--render-mode', 'signals',
        '--compact',
        '--audit-dir', auditDir,
        '--out', outJson
      ], { stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 });

      const engine = JSON.parse(fs.readFileSync(outJson, 'utf8'));
      fs.rmSync(auditDir, { recursive: true, force: true });
      const bars = engine.bars;
      const barOffset = bars.length ? bars[0].bar : 0;
      const sessionStartBar = bars.find(b => b.sessionDate === session.date)?.bar ?? barOffset;

      // Index markers by bar for fast lookup
      const markersByBar = new Map();
      for (const m of engine.markers) {
        if (m.bar < barOffset) continue;
        if (!markersByBar.has(m.bar)) markersByBar.set(m.bar, []);
        markersByBar.get(m.bar).push(m);
      }

      // Annotate bars with marker flags
      for (const b of bars) {
        const ms = markersByBar.get(b.bar) || [];
        b._stopNow = ms.some(m => m.kind === 'StopRun');
        b._sweepBull = ms.some(m => m.kind === 'Sweep' && m.isBull);
        b._sweepBear = ms.some(m => m.kind === 'Sweep' && !m.isBull);
      }

      // Build Signal Lab model rows + component groups from C# outputs
      const modelRows = [];
      const compGroups = new Map();
      const addComp = (name, time, side, bracket, traceId) => {
        if (!side) return;
        if (!compGroups.has(name)) compGroups.set(name, []);
        compGroups.get(name).push({ time, side, bracket, traceId });
      };

      const frames = [];
      const stopProfileChanges = [];
      const quotes = quotesByDate.get(session.date);

      for (let idx = 0; idx < bars.length; idx++) {
        const b = bars[idx];
        const prior = idx > 0 ? bars[idx - 1] : null;
        const ms = markersByBar.get(b.bar) || [];
        const inSession = b.bar >= sessionStartBar;
        if (Array.isArray(b.stopProfile)) {
          for (const [tick, buy, sell] of b.stopProfile) stopProfileChanges.push([idx, tick, buy, sell]);
        }

        const structEv = b.structureSignal;
        const rxn = b.zoneReactionSignal;
        const prop = b.proposal;
        const def = b.deferred;
        const traceId = `${session.date}:${b.bar}:${b.epochMs}`;

        if (b.tape?.response === 'Progress') addComp('Tape progress', b.epochMs, b.tape.dir, null, traceId);
        if (b.tape?.reclaim) addComp('Tape stall reclaim', b.epochMs, b.tape.reclaim, null, traceId);
        if (b.tape?.response === 'Stall') addComp('Fade tape stall', b.epochMs, -b.tape.dir, null, traceId);
        if (b.earlyAbsSignal) {
          const d = Math.sign(b.earlyAbsSignal);
          addComp('Early absorption', b.epochMs, d, null, traceId);
          if (!b.tape?.fast) addComp('Early absorption + no fast tape', b.epochMs, d, null, traceId);
          if (b.tape?.fast) addComp('Early absorption + fast tape', b.epochMs, d, null, traceId);
          if (b.tape?.response === 'Progress' && b.tape.dir === d) addComp('Early absorption + aligned tape progress', b.epochMs, d, null, traceId);
          if (b.tape?.response === 'Stall' && b.tape.dir === -d) addComp('Early absorption + opposing tape stalls', b.epochMs, d, null, traceId);
          if (prior?.tape?.response === 'Stall' && prior.tape.dir === -d) addComp('Early absorption + prior opposing tape stalls', b.epochMs, d, null, traceId);
          if (b.tape?.reclaim === d) addComp('Early absorption + tape stall reclaim', b.epochMs, d, null, traceId);
        }

        if (b.agreementVotes >= 5) {
          const side = Math.sign(b.effortScore);
          const bracket = { stop: b.proposal?.stop, target: b.proposal?.target, name: b.agreementWinner, votes: b.agreementVotes };
          addComp('Local Brain ★ agreement', b.epochMs, side, bracket, traceId + ':' + side);
          replaySignalRows.push({
            day: session.date, type: 'localStar', time: b.chartTime.slice(0, 19), side,
            votes: b.agreementVotes, reference: b.agreementEntry, stopPrice: b.agreementStop,
            targetPrice: b.agreementTarget, name: b.agreementWinner, traceId
          });
        }
        if (def) {
          const bracket = { stop: def.stop, target: def.target, name: def.rule, votes: def.votes };
          addComp('Local Brain deferred confirmation', b.epochMs, def.dir, bracket, traceId + ':' + def.dir);
          replaySignalRows.push({
            day: session.date, type: 'localDeferred', time: b.chartTime.slice(0, 19), side: def.dir,
            votes: def.votes, reference: def.refPx,
            stopPrice: def.refPx - def.dir * def.stop, targetPrice: def.refPx + def.dir * def.target,
            name: def.rule, origin: def.originTime.slice(0, 19), traceId
          });
        }
        if (b.earlyAbsSignal) {
          replaySignalRows.push({
            day: session.date, type: 'absorption', time: b.chartTime.slice(0, 19),
            side: Math.sign(b.earlyAbsSignal), low: b.low, high: b.high, traceId
          });
        }
        if (b.tape?.fast) {
          replaySignalRows.push({
            day: session.date, type: 'tape', time: b.chartTime.slice(0, 19),
            side: b.tape.dir, name: b.tape.response, ratio: b.tape.ratio, traceId
          });
        }
        if (b.tape?.reclaim) {
          replaySignalRows.push({
            day: session.date, type: 'reclaim', time: b.chartTime.slice(0, 19),
            side: b.tape.reclaim, name: 'Reclaim', ratio: b.tape.ratio, traceId
          });
        }

        // Check C# DeepEfforts eligible candidate for multiday combinations
        const effortSide = Math.sign(b.effortScore);
        if (effortSide !== 0) {
          const audit = effortSide > 0 ? b.bullAudit : b.bearAudit;
          if (audit?.decision === 'Eligible') {
            const hex = effortSide > 0 ? b.bullFeaturesHex : b.bearFeaturesHex;
            const featSet = decodeFeaturesFromHex(hex, prior, b, effortSide);
            const matchedGroups = definitions.filter(d => d.parts.every(t => featSet.has(t))).map(d => 'model:' + d.id);
            modelRows.push({ time: b.epochMs, side: effortSide, groups: matchedGroups, traceId: traceId + ':' + effortSide });
          }
        }

        frames.push({
          barIndex: b.bar,
          localIndex: idx,
          tickRange: [b.firstTickSeq, b.lastTickSeq, b.tickCount],
          traceId,
          bar: [b.epochMs, b.open, b.high, b.low, b.close, b.volume, b.delta],
          levels: [b.poc, b.vah, b.val, b.vwap],
          profileShape: b.profileShape,
          profileExtremes: [b.poorHigh, b.poorLow],
          footprint: b.footprint,
          cumulativeDelta: b.cvd,
          regime: b.regime,
          regimeLabel: b.regimeLabel,
          allowedDir: b.allowedDir,
          structure: b.structureTag,
          effortScore: b.effortScore,
          effortLabel: b.effortLabel,
          effortEma: b.effortEma,
          effortCvd: b.effortCvd,
          analytical: b.analyticalSignal ?? 0,
          heavy: { bid: b.heavyBid, ask: b.heavyAsk, bidTick: b.heavyBidTick * 0.25, askTick: b.heavyAskTick * 0.25 },
          hvn: b.hvnPeak > 0 ? { low: b.hvnLow, high: b.hvnHigh, peak: b.hvnPeak, touched: b.hvnTouched } : null,
          markers: ms.map(m => [m.kind, m.isBull ? 1 : -1, m.price, m.tag || '', m.isStar ? 1 : 0]),
          pattern: { bull: { pattern: b.bullAudit?.pattern ?? null }, bear: { pattern: b.bearAudit?.pattern ?? null } },
          bands: b.bands ?? [],
          event: structEv,
          reaction: rxn,
          context: {
            bull: (b.bullAudit?.sources || '').split(',').map(s => s.trim()).filter(s => s && s !== 'None'),
            bear: (b.bearAudit?.sources || '').split(',').map(s => s.trim()).filter(s => s && s !== 'None')
          },
          speed: b.tape?.tradesPerSec ?? 0,
          tapeFast: Boolean(b.tape?.fast),
          tapeRatio: b.tape?.ratio ?? null,
          tapeDir: b.tape?.dir ?? 0,
          tapeResponse: b.tape?.response ?? null,
          phaseStart: b.sessionPhaseStart ?? null,
          sessionPhase: b.sessionPhase ?? null,
          zoneRead: b.read ?? null,
          eventsText: b.events ?? null,
          directionStrip: b.directionStrip ?? null,
          proposed: prop ? {
            side: prop.dir, votes: prop.votes, name: prop.rule,
            stop: prop.stop, target: prop.target,
            entry: b.agreementEntry || prop.refPx,
            stopPx: b.agreementStop || (prop.refPx - prop.dir * prop.stop),
            targetPx: b.agreementTarget || (prop.refPx + prop.dir * prop.target),
            reasons: prop.reasons, entryReasons: prop.entryReasons, entryContext: prop.entryContext
          } : null,
          deferred: def ? {
            side: def.dir, votes: def.votes, name: def.rule,
            stop: def.stop, target: def.target, originTime: def.originTime,
            entry: def.refPx, reasons: def.reasons, entryContext: def.entryContext
          } : null
        });
      }

      perDayModelRows.set(session.date, modelRows);
      perDayComponentGroups.set(session.date, compGroups);

      // Simulate instant ★ agreement fills AND deferred fills from raw quotes
      // traceId is carried directly through outcomes() -> score() without timestamp re-lookup.
      const fills = [];
      const deferredFills = [];
      if (quotes && quotes.times.length) {
        const starPicks = frames.filter(f => f.proposed?.votes >= 5).map(f =>
          outcomes({ time: f.bar[0], side: f.proposed.side, bracket: f.proposed, traceId: f.traceId }, quotes, quotes.times.at(-1))
        ).filter(Boolean);
        score(starPicks, quotes, null, null, fills);

        const defPicks = frames.filter(f => f.deferred?.votes >= 5).map(f =>
          outcomes({ time: f.bar[0], side: f.deferred.side, bracket: f.deferred, traceId: f.traceId }, quotes, quotes.times.at(-1))
        ).filter(Boolean);
        score(defPicks, quotes, null, null, deferredFills);
      }

      // Filter zones relevant to this session
      const maxBar = bars.at(-1)?.bar ?? 0;
      const filterZones = list => (list || []).filter(z => (z.endBar < 0 || z.endBar >= barOffset) && z.startBar <= maxBar);

      const sessionZones = {
        stack: filterZones(engine.zones.stack),
        effort: filterZones(engine.zones.effort),
        absorption: filterZones(engine.zones.absorption),
        retest50: filterZones(engine.zones.retest50),
        pocs: filterZones(engine.zones.pocs),
        hvn: (engine.hvn?.nodes || []).filter(n => (n.touchBar < 0 || n.touchBar >= barOffset) && n.startBar <= maxBar)
      };

      const latestProfile = engine.profiles?.at(-1) || null;
      const drawEvents = [];
      const fixedText = [];
      for (const ev of engine.drawToolsEvents ?? []) {
        if (ev.Kind === 'TextFixed') {
          if (ev.Text) fixedText.push([ev.Tag ?? '', ev.Text, ev.ColorHex ?? null]);
          continue;
        }
        if (!(ev.Bar >= sessionStartBar)) continue;
        drawEvents.push([ev.Bar, ev.Kind, ev.Price ?? null, ev.Text ?? null, ev.ColorHex ?? null, ev.Tag ?? null]);
      }
      chartBars[session.date] = bars.map(b => [b.epochMs, b.open, b.high, b.low, b.close, b.volume, b.delta]);

      replayDays[session.date] = {
        engine: 'OrderFlowContextBrain.cs + smartDeepEffortsNQ.cs (Standalone C#)',
        barOffset,
        frames,
        fills,
        deferredFills,
        zones: sessionZones,
        profile: latestProfile,
        hvnHistograms: (engine.hvn?.histograms || []).filter(h => h.last >= barOffset),
        stopProfile: stopProfileChanges,
        drawEvents,
        fixedText,
        coverage: {
          Bid: quotes?.bidEvents ?? 0,
          Ask: quotes?.askEvents ?? 0,
          quoteEvents: quotes?.times.length ?? 0,
          quoteChanges: quotes?.times.length ?? 0,
          separateFrom: quotes?.sepFrom ?? null,
          separateTo: quotes?.sepTo ?? null,
          closedBars: frames.length,
          warmupBars: engine.historicalBars,
          model: 'C# host · Bid/Ask/Last streams',
          quoteSource: quotes?.source ?? 'unavailable'
        },
        settingsFrom: profileDate,
        settingsVersion: checksum([settingsFile, rulesFile]),
        rulesVersion,
        signals: {
          candidates: modelRows.length,
          proposals: frames.filter(f => f.proposed).length,
          stars: frames.filter(f => f.proposed?.votes >= 5).length,
          deferred: frames.filter(f => f.deferred).length,
          stopRuns: engine.markers.filter(m => m.bar >= barOffset && m.kind === 'StopRun').length,
          sweeps: engine.markers.filter(m => m.bar >= barOffset && m.kind === 'Sweep').length,
          zoneReactions: engine.markers.filter(m => m.bar >= barOffset && m.kind === 'ZoneReaction').length
        }
      };

      replaySignalCoverage.push({
        day: session.date,
        reference: session.brainRuns.at(-1) ? {
          first: session.brainRuns.at(-1).firstChartTime,
          last: session.brainRuns.at(-1).lastChartTime,
          rows: session.brainRuns.at(-1).rows
        } : null
      });

      layerVerification.push({
        date: session.date,
        bars: frames.length,
        warmupBars: engine.historicalBars,
        signals: replayDays[session.date].signals,
        zones: Object.fromEntries(Object.entries(sessionZones).map(([k, v]) => [k, v.length])),
        fills: fills.length,
        deferredFills: deferredFills.length,
        renderSamples: engine.renderSamples.map(s => ({ bar: s.bar, commands: s.commandCount }))
      });

      console.log(session.date, frames.length, 'bars |', JSON.stringify(replayDays[session.date].signals), '|', fills.length, 'fills |', deferredFills.length, 'defFills');
    }

    // Write NQ-Brain-Local-Replay data
    atomicWrite(path.join(__dirname, 'nq-local-replay-view-data.js'), 'window.brainReplayDays = ' + JSON.stringify(replayDays) + ';\n');

    // Write NQ-replay-signals-data.js
    atomicWrite(path.join(__dirname, 'nq-replay-signals-data.js'), 'window.nqReplaySignals = ' + JSON.stringify({
      coverage: replaySignalCoverage,
      rows: replaySignalRows
    }) + ';\n');

    // Build multiday combinations & trade paths for NQ-combination-dashboard.html
    const groups = new Map(definitions.map(def => [def.id, { ...def, scenarios: {} }]));
    for (const def of definitions) {
      const unavailable = def.parts.some(term => ['Known L2 target', 'Recorded BBO confirmed'].includes(term));
      groups.set('model:' + def.id, { ...def, id: 'model:' + def.id, source: 'Local Brain', unavailable, scenarios: {} });
    }
    for (const map of perDayComponentGroups.values()) {
      for (const name of map.keys()) {
        if (!groups.has('local:' + name)) groups.set('local:' + name, { id: 'local:' + name, name, source: 'Local replay', scenarios: {} });
      }
    }

    const scenarios = [{ id: '5m', hold: 300000 }, { id: '15m', hold: 900000 }];
    const tradePaths = {};

    for (const scenario of scenarios) {
      const prepared = sessions.map(session => {
        const store = quotesByDate.get(session.date);
        const matches = new Map();
        const paths = [];
        const timeLimit = chartBars[session.date].at(-1)[0];

        // Model rows (from C# OrderFlowContextBrain)
        for (const sig of (perDayModelRows.get(session.date) || [])) {
          const bar = outcomes(sig, store, timeLimit, scenario.hold);
          if (!bar) continue;
          bar.pathId = paths.length;
          const { times } = store;
          paths.push([bar.time, bar.side, times[bar.entry], bar.price, times[bar.last], bar.exitValue,
            bar.take.slice(1).map(i => [i, times[i]]), bar.stop.slice(1).map(hit => [hit.i, times[hit.i], hit.move])]);
          for (const id of sig.groups) {
            if (!matches.has(id)) matches.set(id, []);
            matches.get(id).push(bar);
          }
        }

        // Component groups (from C# OrderFlowContextBrain)
        for (const [name, list] of (perDayComponentGroups.get(session.date) || new Map()).entries()) {
          for (const sig of list) {
            const bar = outcomes(sig, store, timeLimit, scenario.hold);
            if (!bar) continue;
            bar.pathId = paths.length;
            const { times } = store;
            paths.push([bar.time, bar.side, times[bar.entry], bar.price, times[bar.last], bar.exitValue,
              bar.take.slice(1).map(i => [i, times[i]]), bar.stop.slice(1).map(hit => [hit.i, times[hit.i], hit.move])]);
            const id = 'local:' + name;
            if (!matches.has(id)) matches.set(id, []);
            matches.get(id).push(bar);
          }
        }

        (tradePaths[scenario.id] ??= {})[session.date] = paths;
        return { date: session.date, store, matches };
      });

      for (const group of groups.values()) {
        if (!prepared.some(day => day.matches.has(group.id))) continue;
        const evaluate = (stop, target) => {
          const stats = prepared.map(day => ({
            date: day.date, ...score(day.matches.get(group.id) ?? [], day.store, stop, target)
          }));
          return { stop, target, days: stats, training: aggregate(stats.slice(0, 4)), validation: aggregate(stats.slice(4)) };
        };
        const settings = [];
        let best = null;
        for (const stop of grid.stops) {
          for (const target of grid.targets) {
            const result = evaluate(stop, target);
            const { training: train, validation: check } = result;
            settings.push([stop, target, train.trades, train.net, check.trades, check.net, ...result.days.flatMap(d => [d.trades, d.net])]);
            if (train.trades >= 20 && train.long >= 5 && train.short >= 5 && (!best || train.average > best.training.average)) best = result;
          }
        }
        group.scenarios[scenario.id] = {
          settings,
          paths: prepared.map(day => (day.matches.get(group.id) ?? []).map(row => row.pathId)),
          baseline: evaluate(12, 19),
          selected: best ? evaluate(best.stop, best.target) : null
        };
      }
    }

    const bundle = {
      days: sessions.map(s => ({
        date: s.date,
        reference: s.brainRuns.at(-1) ? { first: s.brainRuns.at(-1).firstChartTime, last: s.brainRuns.at(-1).lastChartTime } : null,
        hasDepth: false
      })),
      scenarios,
      rowFields: ['stop', 'target', 'trainingTrades', 'trainingNet', 'validationTrades', 'validationNet', 'dailyTradesAndNet'],
      groups: [...groups.values()].filter(g => g.source !== 'Local Brain'),
      trainingDays: sessions.slice(0, 4).map(d => d.date)
    };
    const modeled = [...groups.values()].filter(g => g.source === 'Local Brain');

    atomicWrite(path.join(__dirname, 'nq-multiday-combinations-data.js'),
      'window.nqMultidayCombinations = ' + JSON.stringify(bundle).replaceAll('<', '\\u003c') + ';\n');
    atomicWrite(path.join(__dirname, 'nq-multiday-brain-model-data.js'),
      'window.nqMultidayBrainModel = ' + JSON.stringify(modeled).replaceAll('<', '\\u003c') + ';\n');
    atomicWrite(path.join(__dirname, 'nq-multiday-trade-paths.js'),
      'window.nqMultidayTradePaths = ' + JSON.stringify(tradePaths) + ';\n');
    atomicWrite(path.join(__dirname, 'nq-multiday-chart-bars.js'),
      'window.nqMultidayChartBars = ' + JSON.stringify(chartBars) + ';\n');

    // Write local tape study data
    const studyStops = [6, 8, 10, 12, 16, 19, 22, 26, 30, 35, 40];
    const studyTargets = [4, 6, 8, 12, 15, 19, 22, 26, 30, 35, 40, 45, 50];
    const studyNames = new Set(sessions.flatMap(s => [...(perDayComponentGroups.get(s.date)?.keys() || [])]));
    const studyResults = [];
    for (const name of studyNames) {
      const prep = sessions.map(s => {
        const quotes = quotesByDate.get(s.date);
        const sigs = perDayComponentGroups.get(s.date)?.get(name) ?? [];
        const timeLimit = chartBars[s.date].at(-1)[0];
        return { date: s.date, quotes, signals: sigs.length, rows: sigs.map(sig => outcomes(sig, quotes, timeLimit)).filter(Boolean) };
      });
      const evalStudy = (stop, target, includeFills = false) => {
        const days = prep.map(s => {
          const fills = includeFills ? [] : undefined;
          return { date: s.date, signals: s.signals, pathCount: s.rows.length, ...score(s.rows, s.quotes, stop, target, fills), fills };
        });
        return { stop, target, full: aggregate(days), training: aggregate(days.slice(0, 4)), validation: aggregate(days.slice(4)), days };
      };
      const cands = studyStops.flatMap(st => studyTargets.map(tg => evalStudy(st, tg)));
      const qual = cands.filter(c => c.training.trades >= 20 && c.training.long >= 5 && c.training.short >= 5);
      qual.sort((a, b) => b.training.average - a.training.average || b.training.net - a.training.net);
      const sel = qual[0];
      studyResults.push({
        name,
        fixed: evalStudy(12, 19, true),
        selected: sel ? evalStudy(sel.stop, sel.target, true) : null,
        matched: prep.some(d => d.rows.some(r => r.bracket)) ? evalStudy(null, null, true) : null
      });
    }
    atomicWrite(path.join(__dirname, 'nq-local-tape-study-data.js'), 'window.nqLocalTapeStudy = ' + JSON.stringify({
      method: {
        entries: 'stamped bid/ask on Last trades (C# BrainStandaloneHost)',
        latency: 250, horizon: 300000, feeTicks: 1, adverseSlippageTicks: 1, onePositionAtATime: true,
        train: sessions.slice(0, 4).map(d => d.date), validation: sessions.slice(4).map(d => d.date)
      },
      results: studyResults
    }) + ';\n');

    atomicWrite(path.join(__dirname, 'NQ-standalone-verification.json'), JSON.stringify({
      generatedAt: new Date().toISOString(),
      rulesVersion,
      sessions: layerVerification
    }, null, 2) + '\n');

    console.log('ALL 7 SESSIONS COMPLETED SUCCESSFULLY!');
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

main().catch(err => { console.error(err); process.exitCode = 1; });
