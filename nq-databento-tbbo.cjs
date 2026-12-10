'use strict';

/**
 * Databento TBBO (Trades + Top-of-Book BBO) -> NinjaTrader 40-Range Volumetric Bar Converter.
 * Supports:
 *   - Databento TBBO CSV (.csv, .csv.zst, .csv.gz)
 *   - Databento Binary DBN v2/v3 TBBO (rtype=1) & Trades (rtype=0) (.dbn, .dbn.zst)
 *
 * Outputs standard NQ-YYYYMMDD-local-bars.json files consumed directly by BrainStandaloneHost.exe.
 */

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const readline = require('node:readline');

const TICK_SIZE = 0.25;
const RANGE_TICKS = 40;
const FIXED_PRICE_SCALE = 1e9;
const UNDEF_PRICE = 9223372036854775807n; // INT64_MAX in DBN

function toTick(price) {
  return Math.round(price / TICK_SIZE);
}

function sessionDateOf(epochMs) {
  // CME Globex session rolls at 18:00 EST (23:00 UTC); advance 1 hour to align to UTC date
  const d = new Date(epochMs + 3600000);
  const dow = d.getUTCDay(); // 0=Sun, 6=Sat
  if (dow === 6) d.setUTCDate(d.getUTCDate() + 2);
  else if (dow === 0) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

function parseTimestampMs(raw) {
  if (!raw) return NaN;
  const s = raw.trim();
  if (/^\d{16,20}$/.test(s)) {
    // Nanoseconds epoch
    return Number(BigInt(s) / 1000000n);
  }
  if (/^\d{13}$/.test(s)) return Number(s);
  if (/^\d{10}(\.\d+)?$/.test(s)) return Math.floor(Number(s) * 1000);
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? ms : NaN;
}

function parsePrice(raw) {
  if (raw == null || raw === '') return 0;
  const s = String(raw).trim();
  if (!s || s === 'nan' || s === 'NaN' || s === '9223372036854775807') return 0;
  const n = Number(s);
  if (!Number.isFinite(n) || n <= 0) return 0;
  // Detect fixed-point 1e9 integers (e.g. 25120250000000 -> 25120.25)
  return n > 1e7 ? n / FIXED_PRICE_SCALE : n;
}

function isOutrightNqSymbol(sym) {
  if (!sym) return true;
  if (sym.includes('-') || sym.includes(':')) return false; // ignore calendar spreads
  return /^(NQ|MNQ)[FGHJKMNQUVXZ]\d{1,2}$/i.test(sym.trim());
}

class Range40VolumetricBuilder {
  constructor(rangeTicks = RANGE_TICKS, tickSize = TICK_SIZE) {
    this.rangeTicks = rangeTicks;
    this.tickSize = tickSize;
    this.sessions = new Map(); // sessionDate -> rows[]
    this.currentSession = null;
    this.bar = null;
    this.totalTrades = 0;
    this.totalVolume = 0;
    this.skippedTrades = 0;
  }

  _flushBar() {
    if (!this.bar || !this.currentSession) return;
    const b = this.bar;
    const fp = Array.from(b.levels.entries())
      .sort((a, c) => a[0] - c[0])
      .map(([tick, arr]) => [tick - b.low, arr[0], arr[1], arr[2]]);
    let rows = this.sessions.get(this.currentSession);
    if (!rows) {
      rows = [];
      this.sessions.set(this.currentSession, rows);
    }
    rows.push([
      b.timeMs,
      +(b.open * this.tickSize).toFixed(2),
      +(b.high * this.tickSize).toFixed(2),
      +(b.low * this.tickSize).toFixed(2),
      +(b.close * this.tickSize).toFixed(2),
      b.volume,
      b.delta,
      b.trades,
      fp,
      b.maxDelta,
      b.minDelta
    ]);
    this.bar = null;
  }

  /**
   * @param {number} epochMs
   * @param {number} price
   * @param {number} size
   * @param {'B'|'A'|'N'|''} aggressorSide - Databento side: 'B'=Buyer initiated (Ask), 'A'=Seller initiated (Bid)
   * @param {number} bidPx
   * @param {number} askPx
   */
  addTrade(epochMs, price, size, aggressorSide, bidPx, askPx) {
    if (!Number.isFinite(epochMs) || !(price > 0) || !(size > 0)) {
      this.skippedTrades++;
      return;
    }
    const priceTick = Math.round(price / this.tickSize);
    const sd = sessionDateOf(epochMs);
    if (this.currentSession !== sd) {
      this._flushBar();
      this.currentSession = sd;
    }

    // Classify trade side (1 = Ask/Buy, -1 = Bid/Sell, 0 = Unclassified)
    // Prefer BBO when valid (matches NT8 Tick Replay / RawTickRangeBuilder), fallback to Databento aggressor side
    let side = 0;
    if (askPx > 0 && bidPx > 0 && askPx >= bidPx) {
      if (price >= askPx - 1e-9) side = 1;
      else if (price <= bidPx + 1e-9) side = -1;
    }
    if (side === 0) {
      if (aggressorSide === 'B' || aggressorSide === 'b') side = 1;
      else if (aggressorSide === 'A' || aggressorSide === 'a') side = -1;
    }

    if (this.bar && Math.max(this.bar.high, priceTick) - Math.min(this.bar.low, priceTick) > this.rangeTicks) {
      const dir = priceTick > this.bar.high ? 1 : -1;
      let boundary = dir > 0 ? this.bar.low + this.rangeTicks : this.bar.high - this.rangeTicks;
      if (this.bar.close !== boundary) {
        if (boundary > this.bar.high) this.bar.high = boundary;
        if (boundary < this.bar.low) this.bar.low = boundary;
        this.bar.close = boundary;
        this.bar.timeMs = epochMs;
      }
      this._flushBar();
      while ((priceTick - boundary) * dir > 0) {
        const openT = boundary + dir;
        const closeT = openT + dir * Math.min(this.rangeTicks, (priceTick - openT) * dir);
        this.bar = this._newBar(openT, epochMs);
        if (closeT > this.bar.high) this.bar.high = closeT;
        if (closeT < this.bar.low) this.bar.low = closeT;
        this.bar.close = closeT;
        boundary = closeT;
        if (closeT !== priceTick) this._flushBar();
      }
    }
    if (!this.bar) {
      this.bar = this._newBar(priceTick, epochMs);
    } else {
      if (priceTick > this.bar.high) this.bar.high = priceTick;
      if (priceTick < this.bar.low) this.bar.low = priceTick;
      this.bar.close = priceTick;
      this.bar.timeMs = epochMs;
    }

    const b = this.bar;
    b.volume += size;
    b.trades += 1;
    let lvl = b.levels.get(priceTick);
    if (!lvl) {
      lvl = [0, 0, 0]; // [bid, unclass, ask]
      b.levels.set(priceTick, lvl);
    }
    if (side > 0) {
      lvl[2] += size;
      b.delta += size;
    } else if (side < 0) {
      lvl[0] += size;
      b.delta -= size;
    } else {
      lvl[1] += size;
    }
    if (b.delta > b.maxDelta) b.maxDelta = b.delta;
    if (b.delta < b.minDelta) b.minDelta = b.delta;

    this.totalTrades++;
    this.totalVolume += size;
  }

  _newBar(openTick, timeMs) {
    return {
      open: openTick,
      high: openTick,
      low: openTick,
      close: openTick,
      volume: 0,
      delta: 0,
      trades: 0,
      maxDelta: 0,
      minDelta: 0,
      timeMs,
      levels: new Map()
    };
  }

  finish() {
    this._flushBar();
    return this.sessions;
  }
}

function createInputStream(filePath) {
  const lower = filePath.toLowerCase();
  const raw = fs.createReadStream(filePath);
  if (lower.endsWith('.zst')) {
    if (typeof zlib.createZstdDecompress !== 'function') {
      throw new Error('Node.js zstd decompression not available in this runtime.');
    }
    return raw.pipe(zlib.createZstdDecompress());
  }
  if (lower.endsWith('.gz')) {
    return raw.pipe(zlib.createGunzip());
  }
  return raw;
}

function splitCsvRow(line) {
  // Fast comma split (Databento TBBO CSV has no quoted commas)
  return line.split(',');
}

async function parseDatabentoCsv(filePath, options = {}) {
  const builder = new Range40VolumetricBuilder(options.rangeTicks || RANGE_TICKS, options.tickSize || TICK_SIZE);
  const wantedSymbol = options.symbol ? options.symbol.trim().toUpperCase() : null;
  const symbolCounts = new Map();
  let chosenSymbol = wantedSymbol;

  const stream = createInputStream(filePath);
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });

  let cols = null;
  let iTs = -1, iPrice = -1, iSize = -1, iSide = -1, iAction = -1, iBid = -1, iAsk = -1, iSym = -1;

  for await (const rawLine of rl) {
    const line = rawLine.trim();
    if (!line) continue;
    if (!cols) {
      cols = splitCsvRow(line).map(c => c.trim().toLowerCase());
      iTs = cols.findIndex(c => c === 'ts_event' || c === 'ts_recv' || c === 'timestamp' || c === 'time');
      iPrice = cols.findIndex(c => c === 'price' || c === 'px' || c === 'last');
      iSize = cols.findIndex(c => c === 'size' || c === 'qty' || c === 'volume');
      iSide = cols.findIndex(c => c === 'side');
      iAction = cols.findIndex(c => c === 'action');
      iBid = cols.findIndex(c => c === 'bid_px_00' || c === 'bid_px' || c === 'bid');
      iAsk = cols.findIndex(c => c === 'ask_px_00' || c === 'ask_px' || c === 'ask');
      iSym = cols.findIndex(c => c === 'symbol' || c === 'raw_symbol');
      if (iTs < 0 || iPrice < 0 || iSize < 0) {
        throw new Error(`Unrecognized Databento CSV header. Required ts_event/price/size, got: ${cols.join(', ')}`);
      }
      continue;
    }

    const parts = splitCsvRow(line);
    if (iAction >= 0 && parts[iAction] && parts[iAction].trim() !== 'T') continue;

    if (iSym >= 0 && parts[iSym]) {
      const sym = parts[iSym].trim().toUpperCase();
      if (wantedSymbol) {
        if (sym !== wantedSymbol) continue;
      } else {
        if (!isOutrightNqSymbol(sym)) continue;
        if (!chosenSymbol) chosenSymbol = sym;
        else if (sym !== chosenSymbol) {
          symbolCounts.set(sym, (symbolCounts.get(sym) || 0) + 1);
          continue;
        }
      }
      symbolCounts.set(sym, (symbolCounts.get(sym) || 0) + 1);
    }

    const epochMs = parseTimestampMs(parts[iTs]);
    const price = parsePrice(parts[iPrice]);
    const size = parseInt(parts[iSize], 10);
    const side = iSide >= 0 && parts[iSide] ? parts[iSide].trim() : '';
    const bidPx = iBid >= 0 ? parsePrice(parts[iBid]) : 0;
    const askPx = iAsk >= 0 ? parsePrice(parts[iAsk]) : 0;

    builder.addTrade(epochMs, price, size, side, bidPx, askPx);
  }

  return {
    sessions: builder.finish(),
    totalTrades: builder.totalTrades,
    totalVolume: builder.totalVolume,
    skippedTrades: builder.skippedTrades,
    symbol: chosenSymbol || wantedSymbol || 'NQ',
    seenSymbols: Object.fromEntries(symbolCounts)
  };
}

function readDbnMetadata(buf, headerEnd, wantedSymbol) {
  if (buf.toString('ascii', 0, 3) !== 'DBN') {
    throw new Error('Not a valid Databento DBN binary file.');
  }
  const version = buf[3];
  const dataset = buf.toString('ascii', 8, 24).split('\0')[0];
  const schema = buf.readUInt16LE(24);
  const symbolSize = version >= 3 ? buf.readUInt16LE(53) : 22;
  const startNs = buf.readBigUInt64LE(26);
  const startDate = new Date(Number(startNs / 1000000n));
  const dayInt = Number(startDate.toISOString().slice(0, 10).replaceAll('-', ''));

  const ids = new Map(); // instrumentId -> symbol
  try {
    let cursor = version >= 3 ? (112 + buf.readUInt32LE(108)) : (100 + buf.readUInt32LE(96));
    const readCount = () => {
      if (cursor + 4 > headerEnd) return 0;
      const v = buf.readUInt32LE(cursor);
      cursor += 4;
      return v;
    };
    const readSym = () => {
      const s = buf.toString('ascii', cursor, Math.min(headerEnd, cursor + symbolSize)).split('\0')[0];
      cursor += symbolSize;
      return s;
    };
    for (let list = 0; list < 3; list++) {
      const n = readCount();
      cursor += n * symbolSize;
    }
    const mappings = readCount();
    for (let i = 0; i < mappings && cursor < headerEnd; i++) {
      const name = readSym();
      const intervals = readCount();
      for (let j = 0; j < intervals && cursor + 8 + symbolSize <= headerEnd; j++) {
        const sDate = buf.readUInt32LE(cursor);
        const eDate = buf.readUInt32LE(cursor + 4);
        cursor += 8;
        const mapped = readSym();
        if (sDate <= dayInt && dayInt < eDate) {
          if (/^\d+$/.test(mapped)) ids.set(Number(mapped), name);
          else if (/^\d+$/.test(name)) ids.set(Number(name), mapped);
        }
      }
    }
  } catch {
    // Metadata mappings are optional when only 1 instrument exists
  }

  let targetId = null;
  let targetSym = wantedSymbol || null;
  if (wantedSymbol) {
    const up = wantedSymbol.toUpperCase();
    for (const [id, sym] of ids.entries()) {
      if (sym.toUpperCase() === up) {
        targetId = id;
        targetSym = sym;
        break;
      }
    }
  } else {
    for (const [id, sym] of ids.entries()) {
      if (isOutrightNqSymbol(sym)) {
        targetId = id;
        targetSym = sym;
        break;
      }
    }
  }
  return { version, dataset, schema, targetId, targetSym, allSymbols: Object.fromEntries(ids) };
}

async function parseDatabentoDbn(filePath, options = {}) {
  const builder = new Range40VolumetricBuilder(options.rangeTicks || RANGE_TICKS, options.tickSize || TICK_SIZE);
  const stream = createInputStream(filePath);
  let tail = Buffer.alloc(0);
  let meta = null;
  let autoId = null;

  for await (const chunk of stream) {
    const data = tail.length ? Buffer.concat([tail, chunk]) : chunk;
    let p = 0;
    if (!meta) {
      if (data.length < 8) { tail = data; continue; }
      const metaLen = data.readUInt32LE(4) + 8;
      if (data.length < metaLen) { tail = data; continue; }
      meta = readDbnMetadata(data, metaLen, options.symbol);
      p = metaLen;
    }

    while (p + 4 <= data.length) {
      const length = data[p] * 4;
      if (length < 16) throw new Error(`Invalid DBN record length: ${length}`);
      if (p + length > data.length) break;
      const off = p;
      p += length;

      const rtype = data[off + 1];
      const instrumentId = data.readUInt32LE(off + 4);
      if (meta.targetId != null && instrumentId !== meta.targetId) continue;

      // rtype 1 = MBP-1 / TBBO (80 bytes), rtype 0 = Trades (48 bytes), rtype 160 = MBO (56 bytes)
      if (rtype === 1 && length >= 80) {
        const action = data[off + 36]; // 'T' = 84
        if (action !== 84) continue;
        if (meta.targetId == null) {
          if (autoId == null) autoId = instrumentId;
          else if (instrumentId !== autoId) continue;
        }
        const tsEventNs = data.readBigUInt64LE(off + 8);
        const rawPx = data.readBigInt64LE(off + 16);
        if (rawPx === UNDEF_PRICE) continue;
        const size = data.readUInt32LE(off + 24);
        const side = String.fromCharCode(data[off + 37]);
        // Level 0 bid/ask in Mbp1Msg starts at offset 48 (BidAskPair: bid_px(8), ask_px(8), bid_sz(4), ask_sz(4), bid_ct(4), ask_ct(4))
        const rawBid = data.readBigInt64LE(off + 48);
        const rawAsk = data.readBigInt64LE(off + 56);
        const price = Number(rawPx) / FIXED_PRICE_SCALE;
        const bidPx = rawBid === UNDEF_PRICE ? 0 : Number(rawBid) / FIXED_PRICE_SCALE;
        const askPx = rawAsk === UNDEF_PRICE ? 0 : Number(rawAsk) / FIXED_PRICE_SCALE;
        builder.addTrade(Number(tsEventNs / 1000000n), price, size, side, bidPx, askPx);
      } else if (rtype === 0 && length >= 48) {
        const action = data[off + 36];
        if (action !== 84) continue;
        if (meta.targetId == null) {
          if (autoId == null) autoId = instrumentId;
          else if (instrumentId !== autoId) continue;
        }
        const tsEventNs = data.readBigUInt64LE(off + 8);
        const rawPx = data.readBigInt64LE(off + 16);
        if (rawPx === UNDEF_PRICE) continue;
        const size = data.readUInt32LE(off + 24);
        const side = String.fromCharCode(data[off + 37]);
        builder.addTrade(Number(tsEventNs / 1000000n), Number(rawPx) / FIXED_PRICE_SCALE, size, side, 0, 0);
      } else if (rtype === 160 && length === 56) {
        // MBO trade record (same layout as extract-dbn-trades.cjs)
        if (data[off + 38] !== 84) continue;
        if (meta.targetId == null) {
          if (autoId == null) autoId = instrumentId;
          else if (instrumentId !== autoId) continue;
        }
        const tsEventNs = data.readBigUInt64LE(off + 8);
        const rawPx = data.readBigInt64LE(off + 24);
        if (rawPx === UNDEF_PRICE) continue;
        const size = data.readUInt32LE(off + 32);
        const side = String.fromCharCode(data[off + 39]);
        builder.addTrade(Number(tsEventNs / 1000000n), Number(rawPx) / FIXED_PRICE_SCALE, size, side, 0, 0);
      }
    }
    tail = data.subarray(p);
  }

  return {
    sessions: builder.finish(),
    totalTrades: builder.totalTrades,
    totalVolume: builder.totalVolume,
    skippedTrades: builder.skippedTrades,
    symbol: meta?.targetSym || options.symbol || 'NQ',
    seenSymbols: meta?.allSymbols || {}
  };
}

async function convertDatabentoToRangeBars(inputPath, outDir, options = {}) {
  if (!fs.existsSync(inputPath)) {
    throw new Error(`Input file not found: ${inputPath}`);
  }
  const lower = inputPath.toLowerCase();
  const isDbn = lower.endsWith('.dbn') || lower.endsWith('.dbn.zst');
  const result = isDbn
    ? await parseDatabentoDbn(inputPath, options)
    : await parseDatabentoCsv(inputPath, options);

  fs.mkdirSync(outDir, { recursive: true });
  const written = [];
  for (const [sessionDate, rows] of result.sessions.entries()) {
    if (!rows.length) continue;
    const compactDate = sessionDate.replaceAll('-', '');
    const outFile = path.join(outDir, `NQ-${compactDate}-local-bars.json`);
    const payload = {
      date: sessionDate,
      source: 'databento-tbbo',
      symbol: result.symbol,
      rangeTicks: options.rangeTicks || RANGE_TICKS,
      columns: ['epochMs', 'open', 'high', 'low', 'close', 'volume', 'delta', 'trades', 'footprint', 'maxDelta', 'minDelta'],
      rows
    };
    fs.writeFileSync(outFile, JSON.stringify(payload));
    written.push({
      date: sessionDate,
      bars: rows.length,
      file: outFile
    });
  }

  return {
    inputPath,
    format: isDbn ? 'dbn' : 'csv',
    symbol: result.symbol,
    totalTrades: result.totalTrades,
    totalVolume: result.totalVolume,
    skippedTrades: result.skippedTrades,
    sessions: written
  };
}

module.exports = {
  Range40VolumetricBuilder,
  convertDatabentoToRangeBars,
  parseDatabentoCsv,
  parseDatabentoDbn,
  sessionDateOf
};

if (require.main === module) {
  const args = process.argv.slice(2);
  const input = args[0];
  if (!input) {
    console.error('Usage: node nq-databento-tbbo.cjs <tbbo.csv|.csv.zst|.dbn|.dbn.zst> [--out-dir <dir>] [--symbol NQZ6]');
    process.exit(1);
  }
  let outDir = __dirname;
  let symbol = null;
  for (let i = 1; i < args.length; i++) {
    if (args[i] === '--out-dir') outDir = args[++i];
    else if (args[i] === '--symbol') symbol = args[++i];
  }
  convertDatabentoToRangeBars(input, outDir, { symbol })
    .then(res => console.log(JSON.stringify(res, null, 2)))
    .catch(err => { console.error(err.message || err); process.exit(1); });
}
