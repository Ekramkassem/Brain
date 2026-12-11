'use strict';

/**
 * Pure-JavaScript fallback for OrderFlowContextBrain + CVDDivergencePro
 * Used automatically when the Windows BrainStandaloneHost.exe binary is unavailable
 * (e.g., Linux/AI Studio runtime). Reuses the repository's existing JS port modules:
 * nq-brain-agreement.cjs, nq-brain-tape.cjs, nq-brain-heavy-absorption.cjs,
 * nq-brain-session-phase.cjs, nq-brain-entry-reasons.cjs, nq-brain-market-structure.cjs,
 * nq-brain-bar-inputs.cjs, nq-brain-regime.cjs, nq-deep-effort-*.cjs, nq-brain-context-zones.cjs.
 */

const fs = require('node:fs');
const path = require('node:path');
const { readTape } = require('./nq-brain-tape.cjs');
const HeavyAbsorption = require('./nq-brain-heavy-absorption.cjs');
const { sessionPhase, phasePace } = require('./nq-brain-session-phase.cjs');
const { EntryReasons, AgreementWatch } = require('./nq-brain-entry-reasons.cjs');
const { SessionProfile, MarketStructure } = require('./nq-brain-market-structure.cjs');
const { barInputs, earlyAbsorption } = require('./nq-brain-bar-inputs.cjs');
const BrainRegime = require('./nq-brain-regime.cjs');
const footprintPatterns = require('./nq-deep-effort-patterns.cjs');
const DeepEffortCvd = require('./nq-deep-effort-cvd.cjs');
const DeepEffortZones = require('./nq-deep-effort-zones.cjs');
const ContextZones = require('./nq-brain-context-zones.cjs');
const DeepEffortCandidates = require('./nq-deep-effort-candidates.cjs');
const { resolveAgreement, loadRules } = require('./nq-brain-agreement.cjs');

// ==================== C# SCHEMA REFLECTION PARSER ====================

const NAMED_BRUSH_HEX = {
  white: '#FFFFFF', black: '#000000', transparent: '#000000',
  lime: '#00FF00', limegreen: '#32CD32', springgreen: '#00FF7F', mediumaquamarine: '#66CDAA',
  mediumseagreen: '#3CB371', seagreen: '#2E8B57', green: '#008000', darkgreen: '#006400',
  forestgreen: '#228B22', teal: '#008080', darkcyan: '#008B8B', cyan: '#00FFFF', aqua: '#00FFFF',
  deepskyblue: '#00BFFF', dodgerblue: '#1E90FF', cornflowerblue: '#6495ED', royalblue: '#4169E1',
  steelblue: '#4682B4', skyblue: '#87CEEB', lightskyblue: '#87CEFA', blue: '#0000FF',
  mediumpurple: '#9370DB', blueviolet: '#8A2BE2', darkviolet: '#9400D3', orchid: '#DA70D6',
  mediumorchid: '#BA55D3', violet: '#EE82EE', magenta: '#FF00FF', fuchsia: '#FF00FF',
  deeppink: '#FF1493', hotpink: '#FF69B4', crimson: '#DC143C', red: '#FF0000',
  orangered: '#FF4500', tomato: '#FF6347', coral: '#FF7F50', indianred: '#CD5C5C',
  salmon: '#FA8072', darkorange: '#FF8C00', orange: '#FFA500', gold: '#FFD700',
  yellow: '#FFFF00', khaki: '#F0E68C', silver: '#C0C0C0', lightgray: '#D3D3D3',
  gray: '#808080', darkgray: '#A9A9A9', dimgray: '#696969', slategray: '#708090',
  turquoise: '#40E0D0', darkturquoise: '#00CED1', aquamarine: '#7FFFD4'
};

function parseBrushLiteral(raw) {
  if (!raw) return '#2EA0FF';
  const s = String(raw).trim();
  const hexMatch = /#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})/.exec(s);
  if (hexMatch) {
    const h = hexMatch[1];
    return '#' + (h.length === 8 ? h.slice(2) : h).toUpperCase();
  }
  const rgbMatch = /Color\.From(?:A)?Rgb\(\s*(?:\d+\s*,\s*)?(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)/.exec(s);
  if (rgbMatch) {
    const hex = n => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0').toUpperCase();
    return `#${hex(rgbMatch[1])}${hex(rgbMatch[2])}${hex(rgbMatch[3])}`;
  }
  const named = /Brushes\.([A-Za-z0-9_]+)/.exec(s);
  if (named) {
    return NAMED_BRUSH_HEX[named[1].toLowerCase()] || '#2EA0FF';
  }
  return '#2EA0FF';
}

function parseCsEnums(code) {
  const enums = new Map();
  const re = /(?:public|internal|private)?\s*enum\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{([^}]*)\}/g;
  let m;
  while ((m = re.exec(code))) {
    const name = m[1];
    const body = m[2]
      .replace(/\/\/[^\n]*/g, '')
      .replace(/\/\*[\s\S]*?\*\//g, '');
    const values = body
      .split(',')
      .map(s => s.trim().split(/\s*=\s*/)[0].trim())
      .filter(s => /^[A-Za-z_][A-Za-z0-9_]*$/.test(s));
    if (values.length) enums.set(name, values);
  }
  return enums;
}

function parseDefaultsFromCode(code) {
  const defaults = new Map();
  const lines = code.split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    const m = /^([A-Z][A-Za-z0-9_]*)\s*=\s*([^;]+);/.exec(line);
    if (m && !defaults.has(m[1])) {
      defaults.set(m[1], m[2].trim());
    }
  }
  return defaults;
}

function parseCSharpProperties(filePath, csvDefaults = {}) {
  if (!fs.existsSync(filePath)) return [];
  const code = fs.readFileSync(filePath, 'utf8');
  const enums = parseCsEnums(code);
  const codeDefaults = parseDefaultsFromCode(code);
  const lines = code.split(/\r?\n/);
  const props = [];
  const seen = new Set();

  let pendingAttrs = [];
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.startsWith('//')) continue;
    if (trimmed.startsWith('[')) {
      pendingAttrs.push(trimmed);
      continue;
    }

    const propMatch = /^public\s+([A-Za-z0-9_.<>?]+)\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{\s*get;\s*set;\s*\}(?:\s*=\s*([^;]+);)?/.exec(trimmed);
    if (propMatch && pendingAttrs.length) {
      const rawType = propMatch[1];
      const name = propMatch[2];
      const inlineDefault = propMatch[3] ? propMatch[3].trim() : null;
      const attrBlock = pendingAttrs.join(' ');
      pendingAttrs = [];

      if (seen.has(name)) continue;
      if (/\[Browsable\(\s*false\s*\)\]/i.test(attrBlock)) continue;
      const hasDisplay = /\[Display\s*\(/.test(attrBlock);
      const hasNsProp = /\[NinjaScriptProperty\]/.test(attrBlock);
      if (!hasDisplay && !hasNsProp) continue;

      let kind = null;
      let enumValues = null;
      const baseType = rawType.split('.').pop();
      if (baseType === 'bool') kind = 'bool';
      else if (baseType === 'int' || baseType === 'long') kind = 'int';
      else if (baseType === 'double' || baseType === 'float') kind = 'double';
      else if (baseType === 'string') kind = 'string';
      else if (baseType === 'Brush' || baseType === 'SolidColorBrush') kind = 'brush';
      else if (enums.has(baseType)) {
        kind = 'enum';
        enumValues = enums.get(baseType);
      } else {
        continue;
      }

      const strAttr = (key) => {
        const m = new RegExp(`\\b${key}\\s*=\\s*"((?:\\\\.|[^"])*)"`).exec(attrBlock);
        return m ? m[1].replace(/\\"/g, '"') : null;
      };
      const numAttr = (key) => {
        const m = new RegExp(`\\b${key}\\s*=\\s*(-?\\d+)`).exec(attrBlock);
        return m ? Number(m[1]) : null;
      };

      const displayName = strAttr('Name') || name;
      const groupName = strAttr('GroupName') || 'Parameters';
      const description = strAttr('Description') || '';
      const order = numAttr('Order') ?? 999;

      let min = null;
      let max = null;
      const rangeMatch = /\[Range\(\s*([^,\)]+)\s*,\s*([^\)]+)\s*\)\]/.exec(attrBlock);
      if (rangeMatch) {
        const parseBound = (s) => {
          const t = s.trim();
          if (/int\.MaxValue/i.test(t)) return 2147483647;
          if (/double\.MaxValue/i.test(t)) return null;
          const n = Number(t.replace(/[fFdDmM]$/, ''));
          return Number.isFinite(n) ? n : null;
        };
        min = parseBound(rangeMatch[1]);
        max = parseBound(rangeMatch[2]);
      }

      const rawVal = csvDefaults[name] !== undefined
        ? csvDefaults[name]
        : (inlineDefault ?? codeDefaults.get(name) ?? null);

      let value;
      if (kind === 'bool') {
        if (rawVal === null || rawVal === undefined) value = false;
        else value = String(rawVal).toLowerCase() === 'true';
      } else if (kind === 'int') {
        const n = rawVal != null ? parseInt(String(rawVal), 10) : 0;
        value = Number.isFinite(n) ? n : 0;
      } else if (kind === 'double') {
        const n = rawVal != null ? parseFloat(String(rawVal).replace(/[fFdDmM]$/, '')) : 0;
        value = Number.isFinite(n) ? n : 0;
      } else if (kind === 'brush') {
        value = parseBrushLiteral(rawVal);
      } else if (kind === 'enum') {
        let ev = rawVal ? String(rawVal).split('.').pop().trim() : '';
        if (!enumValues.includes(ev)) ev = enumValues[0] || '';
        value = ev;
      } else {
        value = rawVal != null ? String(rawVal).replace(/^"|"$/g, '') : '';
      }

      seen.add(name);
      props.push({
        name,
        displayName,
        groupName,
        order,
        description,
        type: kind,
        value,
        enumValues,
        min,
        max
      });
    } else if (!trimmed.startsWith('[')) {
      pendingAttrs = [];
    }
  }

  props.sort((a, b) =>
    a.groupName.localeCompare(b.groupName) ||
    a.order - b.order ||
    a.displayName.localeCompare(b.displayName)
  );
  return props;
}

function getSchemaFromCSharp(rootDir, csvDefaults = {}) {
  const brainProps = parseCSharpProperties(path.join(rootDir, 'OrderFlowContextBrain.cs'), csvDefaults);
  const cvdProps = parseCSharpProperties(path.join(rootDir, 'CVDDivergencePro.cs'), {});
  return {
    indicator: 'OrderFlowContextBrain',
    engineMode: 'js-fallback',
    count: brainProps.length,
    properties: brainProps,
    cvdCount: cvdProps.length,
    cvdProperties: cvdProps
  };
}

// ==================== PURE-JS ENGINE SESSION RUNNER ====================

const regimeFlags = new Map([
  ['FailedAuctionDown', 0x20000n],
  ['FailedAuctionUp', 0x40000n],
  ['TrendDown', 0x80000n],
  ['RangeRotation', 0x100000n]
]);

const sourceFlags = new Map([
  ['ProfileVal', 0x200000n],
  ['ProfilePoc', 0x400000n],
  ['EFF None', 0x800000n],
  ['EFF Imbalance', 0x1000000n],
  ['Imbalance', 0x2000000n],
  ['Absorption', 0x4000000n],
  ['Hvn', 0x8000000n],
  ['VwapBand', 0x10000000n]
]);

function settingsMapToStructureSettings(s) {
  const get = (k, def) => (s && s[k] !== undefined && s[k] !== '' ? s[k] : def);
  const num = (k, def) => {
    const v = Number(get(k, def));
    return Number.isFinite(v) ? v : def;
  };
  const bool = (k, def) => {
    const v = get(k, undefined);
    if (v === undefined) return def;
    return String(v).toLowerCase() === 'true';
  };
  const profile = String(get('DeepEffortSignalProfile', 'Balanced'));
  const preset = { SniperStrict: [140, 2], Balanced: [100, 3], ManualArming: [60, 4] }[profile];

  return {
    stackRatio: num('StackedImbalanceRatio', 3),
    stackLevels: num('StackedImbalanceMinLevels', 3),
    stackVolume: num('StackedImbalanceMinVolume', 20),
    stackDifference: num('StackedImbalanceMinDifference', 15),
    ignoreZero: bool('StackedImbalanceIgnoreZero', true),
    patterns: {
      minDelta: num('DeepEffortMinDeltaThreshold', 90),
      ratio: num('DeepEffortImbalanceRatio', 3),
      printMax: num('DeepEffortExhaustionPrintMax', 5),
      useBrainStack: bool('DeepEffortUseBrainStackDetection', false),
      trap: bool('DeepEffortEnableTrap', true),
      wall: bool('DeepEffortEnableBrickWall', true),
      exhaust: bool('DeepEffortEnableExhaustion', true)
    },
    cvd: {
      spread: num('DeepEffortCvdMinSpread', 35),
      strong: num('DeepEffortCvdStrongSpread', 140),
      macro: num('DeepEffortCvdMacroLookback', 95),
      printMax: num('DeepEffortExhaustionPrintMax', 5),
      absorption: preset?.[0] ?? num('DeepEffortCustomAbsorptionMinCvd', 140),
      sync: preset?.[1] ?? num('DeepEffortCustomCvdSyncBars', 2)
    },
    zones: {
      direct: num('DeepEffortDirectTouchToleranceTicks', 4),
      front: num('DeepEffortFrontRunProximityTicks', 16),
      minAge: num('DeepEffortMinAgeForFrontRunBars', 6),
      grace: num('DeepEffortSweepGraceBars', 3),
      overshoot: num('DeepEffortMaxSweepOvershootTicks', 48),
      extend: bool('DeepEffortExtendZonesInfinitely', true),
      maxTouches: ({ SniperStrict: 2, Balanced: 3, ManualArming: 99 })[profile] ?? num('DeepEffortCustomMaxZoneTouches', 2),
      enableOrigin: bool('DeepEffortEnableZoneOriginCvdDiv', true),
      minSpread: num('DeepEffortZoneOriginMinCvdSpread', 100),
      strong: num('DeepEffortCvdStrongSpread', 140),
      absorption: preset?.[0] ?? num('DeepEffortCustomAbsorptionMinCvd', 140)
    },
    context: {
      vwap: bool('UseEffortVwap', true),
      profile: bool('UseEffortProfile', true),
      delta: bool('UseEffortDeltaProfile', true),
      tape: bool('UseEffortTapeSpeed', false),
      anchor: String(get('VwapAnchor', 'Off')),
      retest: bool('UseEffortRetest50', true),
      hvn: bool('UseAtasHvn', true),
      hvnMinutes: 30
    },
    candidates: {
      mode: String(get('DeepEffortEngineMode', 'SniperAtZone')),
      minCvd: ({ SniperStrict: 2, ManualArming: 1, Balanced: 2 })[profile] ?? num('DeepEffortCustomMinCvdTier', 2),
      emaBias: profile === 'SniperStrict' || (profile === 'Custom' && bool('DeepEffortCustomUseEmaBias', false)),
      strictCooldown: profile === 'SniperStrict' || (profile === 'Custom' && bool('DeepEffortCustomStrictExtremeCooldown', false)),
      requireZone: bool('DeepEffortRequireEffortZone', true),
      requireCvd: bool('DeepEffortRequireCvdDivergence', true),
      override: bool('DeepEffortAllowAPlusExtremeOverride', true),
      extremeStd: num('DeepEffortExtremeVwapStdDev', 1.5),
      minSeconds: num('DeepEffortMinFadeBarSeconds', 3),
      cooldown: num('DeepEffortSameDirCooldownBars', 4),
      minScore: num('DeepEffortsMinScore', 6),
      stack: bool('DeepEffortEnableStacked', true)
    }
  };
}

function findRulesCsvForDate(settingsDir, date) {
  if (!settingsDir || !fs.existsSync(settingsDir)) return null;
  const exact = path.join(settingsDir, `${date}_agreement_rules.csv`);
  if (fs.existsSync(exact)) return exact;
  const files = fs.readdirSync(settingsDir).filter(f => f.endsWith('_agreement_rules.csv')).sort();
  if (files.length) return path.join(settingsDir, files[files.length - 1]);
  return null;
}

function computeLocalBits(bar, tape, heavy, structureRead, patterns, side) {
  let mask = 0n;
  if (tape.fast) {
    mask |= 0x10n;
    if (tape.acceleration >= 1.5) mask |= 0x20n;
    if (tape.streak >= 2) mask |= 0x80n;
    if (tape.response === 'Progress' && tape.direction === side) mask |= 0x100n;
    if (tape.response === 'Stall' && tape.direction === -side) mask |= 0x200n;
  }
  const rate = tape.tradesPerSecond;
  if (tape.phaseRatio >= 1.8) mask |= 0x40n;
  if (rate > 0 && (100 * Math.abs((bar.close - bar.open) * 4)) / Math.max(1, bar.volume) <= 2) mask |= 0x400n;

  const deltaSide = Math.sign(bar.delta);
  const delta = deltaSide === side ? 4n : deltaSide === -side ? 2n : 0n;
  const absorption = (side > 0 ? heavy.heavyBid : heavy.heavyAsk) > 0 ? 0x10000n : 0n;
  const lightning = structureRead.sweep === side ? 0x8000n : 0n;
  const exhaust = (side > 0 ? patterns.bull : patterns.bear).pattern === 'EXHAUST' ? 1n : 0n;
  return mask | delta | absorption | lightning | exhaust;
}

function computeGeneratedFeatures(bar, tape, heavy, structureRead, patterns, candidates, localRegime, side) {
  const key = side > 0 ? 'bull' : 'bear';
  const audit = candidates[key];
  if (!audit) return 0n;
  const sourceBits = (audit.sources || '').split(',').reduce((bits, src) => bits | (sourceFlags.get(src.trim()) ?? 0n), 0n);
  const direction = localRegime.direction;
  const bias = direction === side ? 0x2000n : direction === -side ? 0x4000n : 0n;
  return computeLocalBits(bar, tape, heavy, structureRead, patterns, side) |
    sourceBits |
    bias |
    (regimeFlags.get(localRegime.name) ?? 0n) |
    (audit.score >= 8 ? 0x800n : 0n) |
    (audit.cvdPoints >= 3 ? 0x1000n : 0n);
}

const REGIME_LABELS = {
  TrendUp: 'TREND UP',
  TrendDown: 'TREND DOWN',
  RangeRotation: 'ROTATION',
  FailedAuctionUp: 'FAILED AUC UP',
  FailedAuctionDown: 'FAILED AUC DN'
};

const NY_FMT = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false
});

function getNyParts(epochMs) {
  const parts = NY_FMT.formatToParts(new Date(epochMs));
  let y = 1970, m = 1, d = 1, h = 0, min = 0;
  for (const p of parts) {
    if (p.type === 'year') y = Number(p.value);
    else if (p.type === 'month') m = Number(p.value);
    else if (p.type === 'day') d = Number(p.value);
    else if (p.type === 'hour') h = Number(p.value) % 24;
    else if (p.type === 'minute') min = Number(p.value);
  }
  const pad2 = n => String(n).padStart(2, '0');
  const cal = `${y}-${pad2(m)}-${pad2(d)}`;
  let td = cal;
  if (h >= 18) {
    const next = new Date(Date.UTC(y, m - 1, d + 1));
    td = `${next.getUTCFullYear()}-${pad2(next.getUTCMonth() + 1)}-${pad2(next.getUTCDate())}`;
  }
  return { cal, td, h, min, pad2 };
}

function getMtfBucketId(tf, epochMs) {
  const { cal, td, h, min, pad2 } = getNyParts(epochMs);
  const up = String(tf || '').toUpperCase();
  const mins = h * 60 + min;
  if (up === '15M') return `15m_${cal}_${pad2(h)}${pad2(Math.floor(min / 15) * 15)}`;
  if (up === '30M') return `30m_${cal}_${pad2(h)}${pad2(Math.floor(min / 30) * 30)}`;
  if (up === '1H') return `1h_${cal}_${pad2(h)}`;
  if (up === '4H') return `4h_${cal}_${pad2(Math.floor(h / 4) * 4)}`;
  if (up === 'ETH') return (mins >= 18 * 60 || mins < 9 * 60 + 30) ? `ETH_${td}` : null;
  if (up === 'RTH') return (mins >= 9 * 60 + 30 && mins < 17 * 60) ? `RTH_${td}` : null;
  if (up === 'SESSION') return `SESSION_${td}`;
  return null;
}

function computeMtfBucketVa(volMap, deltaMap, vaPercent = 70) {
  if (!volMap || volMap.size === 0) {
    return { poc: 0, vah: 0, val: 0, totalVolume: 0, netDelta: 0 };
  }
  const sortedKeys = Array.from(volMap.keys()).sort((a, b) => a - b);
  let totalVolume = 0;
  let netDelta = 0;
  let maxVol = -1;
  let pocKey = sortedKeys[0];
  let pocIdx = 0;
  for (let i = 0; i < sortedKeys.length; i++) {
    const k = sortedKeys[i];
    const v = volMap.get(k) || 0;
    totalVolume += v;
    netDelta += deltaMap.get(k) || 0;
    if (v > maxVol) {
      maxVol = v;
      pocKey = k;
      pocIdx = i;
    }
  }
  const target = totalVolume * (Math.max(10, Math.min(99, vaPercent)) / 100);
  let accum = maxVol;
  let lowIdx = pocIdx;
  let highIdx = pocIdx;
  while (accum < target && (lowIdx > 0 || highIdx < sortedKeys.length - 1)) {
    const dn = (lowIdx > 0 ? volMap.get(sortedKeys[lowIdx - 1]) : 0) + (lowIdx > 1 ? volMap.get(sortedKeys[lowIdx - 2]) : 0);
    const up = (highIdx < sortedKeys.length - 1 ? volMap.get(sortedKeys[highIdx + 1]) : 0) + (highIdx < sortedKeys.length - 2 ? volMap.get(sortedKeys[highIdx + 2]) : 0);
    if (up >= dn && highIdx < sortedKeys.length - 1) {
      highIdx++;
      accum += volMap.get(sortedKeys[highIdx]) || 0;
    } else if (lowIdx > 0) {
      lowIdx--;
      accum += volMap.get(sortedKeys[lowIdx]) || 0;
    } else {
      break;
    }
  }
  return {
    poc: pocKey / 4,
    vah: sortedKeys[highIdx] / 4,
    val: sortedKeys[lowIdx] / 4,
    totalVolume,
    netDelta
  };
}

function parseMtfTfList(raw, fallback) {
  const src = (raw && String(raw).trim()) ? String(raw) : fallback;
  const seen = new Set();
  const out = [];
  for (const part of src.split(/[,;\s]+/)) {
    const t = part.trim();
    if (!t) continue;
    const key = t.toUpperCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(t);
    }
  }
  return out;
}

function parseBoolSetting(val, fallback) {
  if (val === undefined || val === null || val === '') return fallback;
  if (typeof val === 'boolean') return val;
  const s = String(val).trim().toLowerCase();
  if (s === 'true' || s === '1' || s === 'yes') return true;
  if (s === 'false' || s === '0' || s === 'no') return false;
  return fallback;
}

class MultiTfProfileTracker {
  constructor(opts = {}) {
    this.enabled = opts.enabled !== false;
    this.timeframes = parseMtfTfList(opts.timeframes, '15m,30m,1h,4h,ETH,RTH,SESSION');
    this.scoringTfs = new Set(parseMtfTfList(opts.scoringTimeframes, '30m,1h,4h,ETH,RTH').map(t => t.toUpperCase()));
    this.vaPercent = Number(opts.vaPercent) || 70;
    this.proximity = Math.max(1, Number(opts.proximityTicks) || 8) * 0.25;
    this.useScoring = opts.useScoring !== false;
    this.voteWeight = Math.max(0, Number(opts.voteWeight ?? 1));
    this.closedProfiles = [];
    this.activeBuckets = new Map();
    this.virginPocs = [];
  }

  snapshotBucket(b, isDeveloping) {
    const rows = Array.from(b.vol.entries())
      .sort((a, c) => a[0] - c[0])
      .map(([tick, vol]) => [tick / 4, vol, b.delta.get(tick) || 0]);
    return {
      tf: b.tf,
      bucketId: b.bucketId,
      startBar: b.startBar,
      endBar: b.endBar,
      startMs: b.startMs,
      endMs: b.endMs,
      isDeveloping,
      poc: b.poc,
      vah: b.vah,
      val: b.val,
      totalVolume: b.totalVolume,
      netDelta: b.netDelta,
      rows
    };
  }

  updateBar(bar, globalBar, prevBar) {
    if (!this.enabled) {
      return { bullHits: [], bearHits: [], bullSources: [], bearSources: [], scoreDelta: 0 };
    }

    // 1. Update causal Virgin POC mitigation BEFORE closing new buckets
    for (const vp of this.virginPocs) {
      if (!vp.isVirgin) continue;
      if (globalBar > vp.startBar && bar.low <= vp.price && bar.high >= vp.price) {
        vp.isVirgin = false;
        vp.filledBar = globalBar;
      }
    }

    // 2. Bucket rollover and tick accumulation
    const lowTick = Math.round(bar.low * 4);
    const hasFp = Array.isArray(bar.footprint) && bar.footprint.length > 0;
    for (const tf of this.timeframes) {
      const bucketId = getMtfBucketId(tf, bar.epochMs);
      let active = this.activeBuckets.get(tf) || null;
      if (active && (!bucketId || active.bucketId !== bucketId)) {
        if (active.vol.size > 0) {
          const stats = computeMtfBucketVa(active.vol, active.delta, this.vaPercent);
          Object.assign(active, stats);
          this.closedProfiles.push(this.snapshotBucket(active, false));
          if (active.poc > 0) {
            const filledNow = bar.low <= active.poc && bar.high >= active.poc;
            this.virginPocs.push({
              tf: active.tf,
              bucketId: active.bucketId,
              price: active.poc,
              startBar: active.endBar,
              filledBar: filledNow ? globalBar : -1,
              isVirgin: !filledNow
            });
          }
        }
        this.activeBuckets.delete(tf);
        active = null;
      }

      if (!bucketId) continue;
      if (!active) {
        active = {
          tf,
          bucketId,
          startBar: globalBar,
          endBar: globalBar,
          startMs: bar.epochMs,
          endMs: bar.epochMs,
          vol: new Map(),
          delta: new Map(),
          poc: 0,
          vah: 0,
          val: 0,
          totalVolume: 0,
          netDelta: 0
        };
        this.activeBuckets.set(tf, active);
      }

      active.endBar = globalBar;
      active.endMs = bar.epochMs;

      if (hasFp) {
        for (const [offset, bid, unknown, ask] of bar.footprint) {
          const tVol = (bid || 0) + (unknown || 0) + (ask || 0);
          if (tVol <= 0) continue;
          const k = lowTick + offset;
          active.vol.set(k, (active.vol.get(k) || 0) + tVol);
          active.delta.set(k, (active.delta.get(k) || 0) + ((ask || 0) - (bid || 0)));
        }
      } else if ((bar.volume || 0) > 0) {
        // Fallback when bar has OHLCV without granular footprint rows
        const midTick = Math.round(((bar.high + bar.low + bar.close) / 3) * 4);
        active.vol.set(midTick, (active.vol.get(midTick) || 0) + bar.volume);
        active.delta.set(midTick, (active.delta.get(midTick) || 0) + (bar.delta || 0));
      }

      const stats = computeMtfBucketVa(active.vol, active.delta, this.vaPercent);
      Object.assign(active, stats);
    }

    // 3. Evaluate MTF profile proximity scoring for BRAIN confluence
    const bullHits = [];
    const bearHits = [];
    const bullSources = new Set();
    const bearSources = new Set();
    if (this.useScoring && prevBar) {
      const seenBull = new Set();
      const seenBear = new Set();
      const prox = this.proximity;
      const testLevel = (tf, kind, level, sourceName) => {
        if (!(level > 0)) return;
        if (bar.low > level + prox || bar.high < level - prox) return;
        const tag = `${tf}:${kind}`;
        if (bar.close >= level && (prevBar.close >= level - prox || bar.close > bar.open) && bar.low <= level + prox) {
          bullSources.add(sourceName);
          if (!seenBull.has(tag)) { seenBull.add(tag); bullHits.push(tag); }
        }
        if (bar.close <= level && (prevBar.close <= level + prox || bar.close < bar.open) && bar.high >= level - prox) {
          bearSources.add(sourceName);
          if (!seenBear.has(tag)) { seenBear.add(tag); bearHits.push(tag); }
        }
      };

      for (const b of this.activeBuckets.values()) {
        if (!this.scoringTfs.has(b.tf.toUpperCase()) || b.endBar <= b.startBar) continue;
        testLevel(b.tf, 'POC', b.poc, 'ProfilePoc');
        testLevel(b.tf, 'VAH', b.vah, 'ProfileVah');
        testLevel(b.tf, 'VAL', b.val, 'ProfileVal');
      }

      const latestClosed = new Map();
      for (let i = this.closedProfiles.length - 1; i >= 0; i--) {
        const cp = this.closedProfiles[i];
        const key = cp.tf.toUpperCase();
        if (this.scoringTfs.has(key) && !latestClosed.has(key)) latestClosed.set(key, cp);
      }
      for (const cp of latestClosed.values()) {
        testLevel(cp.tf, 'pPOC', cp.poc, 'ProfilePoc');
        testLevel(cp.tf, 'pVAH', cp.vah, 'ProfileVah');
        testLevel(cp.tf, 'pVAL', cp.val, 'ProfileVal');
      }

      for (const vp of this.virginPocs) {
        if (!this.scoringTfs.has(vp.tf.toUpperCase())) continue;
        if (vp.isVirgin || vp.filledBar === globalBar) {
          testLevel(vp.tf, 'vPOC', vp.price, 'ProfilePoc');
        }
      }
    }

    return {
      bullHits,
      bearHits,
      bullSources: Array.from(bullSources),
      bearSources: Array.from(bearSources),
      scoreDelta: bullHits.length - bearHits.length
    };
  }

  exportState() {
    const profiles = [...this.closedProfiles];
    for (const active of this.activeBuckets.values()) {
      if (active.vol.size > 0) profiles.push(this.snapshotBucket(active, true));
    }
    return {
      mtfProfiles: profiles,
      mtfVpocs: this.virginPocs.map(vp => ({ ...vp }))
    };
  }
}

function runJsEngineOnBars(date, columns, rows, settingsMap, rules, options = {}) {
  const t0 = Date.now();
  const structureSettings = settingsMapToStructureSettings(settingsMap);
  const minVotes = Math.max(1, Number(settingsMap?.AgreementMinimumVotes) || 5);
  const barOffset = Number(options.barOffset || 0);
  const mtfTracker = new MultiTfProfileTracker({
    enabled: parseBoolSetting(settingsMap?.EnableMultiTfProfiles, true),
    timeframes: settingsMap?.MultiTfTimeframes || '15m,30m,1h,4h,ETH,RTH,SESSION',
    scoringTimeframes: settingsMap?.MultiTfScoringTimeframes || '30m,1h,4h,ETH,RTH',
    vaPercent: Number(settingsMap?.ValueAreaPercent) || 70,
    proximityTicks: Number(settingsMap?.MultiTfProximityTicks) || 8,
    useScoring: parseBoolSetting(settingsMap?.UseMultiTfProfileScoring, true),
    voteWeight: settingsMap?.MultiTfVoteWeight != null ? Number(settingsMap.MultiTfVoteWeight) : 1
  });

  let prevBar = null;
  let prevTape = null;
  const rates = [];
  const phaseRates = new Map();
  const absorption = new HeavyAbsorption();
  const entryReasons = new EntryReasons();
  const profile = new SessionProfile();
  const structure = new MarketStructure(structureSettings);
  const swingCvd = new DeepEffortCvd(structureSettings.cvd);
  const effortZones = new DeepEffortZones(structureSettings.zones);
  const regime = new BrainRegime(options.priorProfile || null, options.priorRegime || null);
  const contextZones = new ContextZones(structureSettings.context, options.priorProfile || null);
  const candidateEngine = new DeepEffortCandidates(structureSettings.candidates);
  const watch = new AgreementWatch();

  const inputState = { typicalPriceVolume: 0, volume: 0, cvd: 0, cvdHistory: [] };
  const history = [];
  const frames = [];

  // Track historical zones so they remain visible on the chart after filling/expiring
  const trackedStacks = new Map();
  const trackedEffort = new Map();
  const trackedAbsorption = new Map();
  const trackedRetest = [];
  const trackedHvnNodes = new Map();
  const sessionVolByTick = new Map();
  const sessionDeltaByTick = new Map();
  const cvdDraws = [];

  let ema20 = null;
  const emaAlpha = 2 / 21;
  let runningCvd = 0;
  let prevSwingLowPx = Infinity;
  let prevSwingLowCvd = 0;
  let prevSwingHighPx = -Infinity;
  let prevSwingHighCvd = 0;

  const colList = Array.isArray(columns) && columns.length
    ? columns
    : ['epochMs', 'open', 'high', 'low', 'close', 'volume', 'delta', 'trades', 'footprint', 'maxDelta', 'minDelta'];

  for (let idx = 0; idx < rows.length; idx++) {
    const raw = rows[idx];
    const bar = {};
    for (let c = 0; c < colList.length; c++) bar[colList[c]] = raw[c];
    if (!Array.isArray(bar.footprint)) bar.footprint = [];
    if (bar.maxDelta == null) bar.maxDelta = Math.max(0, bar.delta || 0);
    if (bar.minDelta == null) bar.minDelta = Math.min(0, bar.delta || 0);

    const globalBar = barOffset + idx;
    const tape = readTape(bar, prevBar, prevTape, rates);
    tape.phase = sessionPhase(bar.epochMs);
    tape.phaseRatio = phasePace(tape.phase, tape.tradesPerSecond, phaseRates);

    const heavy = absorption.add(bar);
    const links = entryReasons.add(bar, heavy);
    const profileLevels = profile.add(bar);
    const structureRead = structure.add(bar);
    const patterns = footprintPatterns(bar, structureSettings.patterns, structureRead);
    const zones = effortZones.add(bar);
    const cvd = swingCvd.add(bar, zones);
    const inputs = barInputs(bar, inputState);
    const early = earlyAbsorption(inputs, history, { lookback: 5, multiplier: 1.25, clusterPercent: 30 });
    const localRegime = regime.add(bar, profileLevels, structure, inputs, history, early);
    const context = contextZones.add(bar, inputs, profileLevels, structure, regime, tape);
    const mtfEval = mtfTracker.updateBar(bar, globalBar, prevBar);
    if (mtfEval.bullSources.length) {
      for (const s of mtfEval.bullSources) {
        if (!context.bull.includes(s)) context.bull.push(s);
      }
    }
    if (mtfEval.bearSources.length) {
      for (const s of mtfEval.bearSources) {
        if (!context.bear.includes(s)) context.bear.push(s);
      }
    }
    const candidates = candidateEngine.add(bar, inputs, zones, context, cvd, patterns);

    history.push(inputs);
    if (history.length > 20) history.shift();

    // Update session profile & delta distribution
    const lowTick = Math.round(bar.low * 4);
    for (const [offset, bid, unknown, ask] of bar.footprint) {
      const k = lowTick + offset;
      sessionVolByTick.set(k, (sessionVolByTick.get(k) || 0) + bid + unknown + ask);
      sessionDeltaByTick.set(k, (sessionDeltaByTick.get(k) || 0) + (ask - bid));
    }

    // Track CVD OHLC candle
    const cvdO = runningCvd;
    const cvdC = runningCvd + (bar.delta || 0);
    const cvdH = Math.max(cvdO, cvdC, cvdO + (bar.maxDelta || 0));
    const cvdL = Math.min(cvdO, cvdC, cvdO + (bar.minDelta || 0));
    runningCvd = cvdC;

    // Track EMA20
    ema20 = ema20 === null ? bar.close : ema20 + emaAlpha * (bar.close - ema20);

    // Track zones for chart overlay rendering
    for (const st of contextZones.stacks || []) {
      const key = `${st.side}:${st.start}:${st.bottom}:${st.top}`;
      if (!trackedStacks.has(key)) {
        trackedStacks.set(key, {
          isBull: st.side > 0,
          bottom: st.bottom,
          top: st.top,
          startBar: barOffset + st.start,
          endBar: -1,
          active: true
        });
      }
    }
    for (const z of trackedStacks.values()) {
      if (z.endBar < 0 && z.startBar < globalBar) {
        const stillActive = (contextZones.stacks || []).some(
          st => (st.side > 0) === z.isBull && st.bottom === z.bottom && st.top === z.top
        );
        if (!stillActive) {
          z.endBar = globalBar;
          z.active = false;
        }
      }
    }

    for (const ez of effortZones.zones || []) {
      const key = `${ez.side}:${ez.start}:${ez.bottom}:${ez.top}`;
      if (!trackedEffort.has(key)) {
        trackedEffort.set(key, {
          isBull: ez.side > 0,
          bottom: ez.bottom,
          top: ez.top,
          startBar: barOffset + ez.start,
          endBar: ez.end != null ? barOffset + ez.end : -1,
          touches: ez.touches || 0
        });
      } else {
        const ref = trackedEffort.get(key);
        ref.touches = ez.touches || ref.touches;
        if (ez.end != null && ref.endBar < 0) ref.endBar = barOffset + ez.end;
      }
    }

    for (const az of regime.zones || []) {
      const key = `${az.side}:${az.start}`;
      if (!trackedAbsorption.has(key)) {
        trackedAbsorption.set(key, {
          isBull: az.side > 0,
          bottom: az.bottom,
          top: az.top,
          startBar: barOffset + Math.max(0, az.start),
          endBar: -1,
          active: true,
          isFilled: false
        });
      } else {
        const ref = trackedAbsorption.get(key);
        ref.bottom = Math.min(ref.bottom, az.bottom);
        ref.top = Math.max(ref.top, az.top);
      }
    }
    for (const [k, z] of trackedAbsorption.entries()) {
      if (z.active && z.startBar < globalBar) {
        const exists = (regime.zones || []).some(az => `${az.side}:${az.start}` === k);
        if (!exists) {
          z.active = false;
          z.isFilled = true;
          z.endBar = globalBar;
        }
      }
    }

    if (contextZones.retest) {
      const rt = contextZones.retest;
      const lastRt = trackedRetest.at(-1);
      if (!lastRt || lastRt.startBar !== barOffset + rt.start || lastRt.isBull !== (rt.side > 0)) {
        trackedRetest.push({
          isBull: rt.side > 0,
          bottom: rt.bottom,
          top: rt.top,
          startBar: barOffset + rt.start,
          endBar: -1,
          isTapped: false
        });
      } else {
        lastRt.bottom = rt.bottom;
        lastRt.top = rt.top;
      }
    } else if (trackedRetest.length) {
      const lastRt = trackedRetest.at(-1);
      if (lastRt.endBar < 0 && lastRt.startBar < globalBar) {
        lastRt.endBar = globalBar;
        lastRt.isTapped = true;
      }
    }

    for (const hn of contextZones.hvn?.nodes || []) {
      const key = `${hn.end}:${hn.low}:${hn.high}`;
      if (!trackedHvnNodes.has(key)) {
        trackedHvnNodes.set(key, {
          startBar: barOffset + Math.max(0, hn.end),
          touchBar: hn.touch != null ? barOffset + hn.touch : -1,
          low: hn.low / 4,
          high: hn.high / 4,
          poc: ((hn.low + hn.high) / 2) / 4,
          peak: hn.peak,
          isPoc: true
        });
      } else if (hn.touch != null) {
        trackedHvnNodes.get(key).touchBar = barOffset + hn.touch;
      }
    }

    // Resolve agreement & deferred confirmation
    const rawProposed = rules.length
      ? resolveAgreement(
          {
            Score: candidates.score,
            BullDecision: candidates.bull?.decision,
            BearDecision: candidates.bear?.decision
          },
          rules,
          (_, side) => computeGeneratedFeatures(bar, tape, heavy, structureRead, patterns, candidates, localRegime, side)
        )
      : null;

    let proposed = rawProposed;
    if (proposed && mtfTracker.useScoring && mtfTracker.voteWeight > 0) {
      const aligned = proposed.side > 0 ? mtfEval.bullHits : mtfEval.bearHits;
      if (aligned.length > 0) {
        proposed = { ...proposed, votes: proposed.votes + mtfTracker.voteWeight, mtfAligned: aligned };
      }
    }

    const stamp = new Date(bar.epochMs + 7200000).toISOString().slice(0, 23);
    const deferred = watch.advance(idx, stamp, bar, links, proposed);

    // Build chart markers
    const markers = [];
    const ev = structure.event;
    if (ev === 1 || ev === -1) {
      markers.push(['Bos', Math.sign(ev), ev > 0 ? bar.high : bar.low, ev > 0 ? 'BOS' : 'BOS', 0]);
    } else if (ev === 2 || ev === -2) {
      markers.push(['Choch', Math.sign(ev), ev > 0 ? bar.high : bar.low, 'CHoCH', 0]);
    } else if (ev === 3 || ev === -3) {
      const s = Math.sign(ev);
      markers.push(['Sweep', s, s > 0 ? bar.low : bar.high, 'SWEEP', 0]);
    }
    if (regime.reactionEvent) {
      const r = regime.reactionEvent;
      markers.push(['ZoneReaction', r, r > 0 ? bar.low : bar.high, 'RXN', 0]);
    }
    const earlyDir = early ? (early.side === 'Bull' ? 1 : -1) : 0;
    if (earlyDir) {
      markers.push(['EarlyAbsorption', earlyDir, earlyDir > 0 ? bar.low : bar.high, 'ABS', 0]);
    }

    // Build CVD divergence draws when swing CVD fires
    if (cvd.combinedBull >= 2 && bar.low <= prevSwingLowPx + 1.5 && cvdL > prevSwingLowCvd + 30) {
      cvdDraws.push({
        bar: globalBar,
        kind: 'Text',
        onPricePanel: false,
        text: cvd.combinedBull >= 3 ? 'BULL DIV+' : 'BULL DIV',
        color: '#00FFFF',
        yPixelOffset: -14
      });
    } else if (cvd.combinedBear >= 2 && bar.high >= prevSwingHighPx - 1.5 && cvdH < prevSwingHighCvd - 30) {
      cvdDraws.push({
        bar: globalBar,
        kind: 'Text',
        onPricePanel: false,
        text: cvd.combinedBear >= 3 ? 'BEAR DIV+' : 'BEAR DIV',
        color: '#FF5577',
        yPixelOffset: 14
      });
    }
    if (bar.low < prevSwingLowPx) { prevSwingLowPx = bar.low; prevSwingLowCvd = cvdL; }
    if (bar.high > prevSwingHighPx) { prevSwingHighPx = bar.high; prevSwingHighCvd = cvdH; }

    const effortScore = candidates.score || 0;
    const effortSide = Math.sign(effortScore);
    const activeAudit = effortSide > 0 ? candidates.bull : effortSide < 0 ? candidates.bear : null;
    const effortLabel = effortSide !== 0
      ? `${Math.abs(effortScore) >= 8 ? 'A+' : 'EFF'} ${activeAudit?.pattern || (effortSide > 0 ? 'LONG' : 'SHORT')} · ${Math.abs(effortScore)}`
      : null;

    // 7-Row Brain Direction Strip: PRICE, CVD, TAPE, DOM, LIQ, BRAIN, NEXT
    const priceDir = bar.close > bar.open ? 1 : bar.close < bar.open ? -1 : 0;
    const cvdDir = bar.delta > 15 ? 1 : bar.delta < -15 ? -1 : 0;
    const tapeStripDir = tape.fast ? (tape.direction || priceDir) : 0;
    const liqDir = structureRead.sweep || earlyDir || regime.reactionEvent || 0;
    const brainDir = localRegime.direction === 2 ? 0 : localRegime.direction;
    const nextDir = proposed?.side || effortSide || brainDir;
    const tapeRate = Number(tape.tradesPerSecond) || 0;
    const directionStrip = {
      directions: [priceDir, cvdDir, tapeStripDir, 0, liqDir, brainDir, nextDir],
      notes: [
        `Close ${Number(bar.close).toFixed(2)} vs Open ${Number(bar.open).toFixed(2)}`,
        `Delta ${bar.delta >= 0 ? '+' : ''}${bar.delta} · CVD ${runningCvd}`,
        `Tape ${tapeRate.toFixed(1)} t/s${tape.fast ? ' FAST' : ''} (${tape.response || 'Normal'})`,
        'DOM L2 (Live only)',
        liqDir ? (structureRead.sweep ? 'Sweep' : earlyDir ? 'Early Abs' : 'Zone RXN') : 'Balanced',
        `${localRegime.name} (${structureRead.tag})`,
        proposed ? `${proposed.name} (${proposed.votes}v)` : (effortLabel || 'Waiting')
      ]
    };

    const bullProb = localRegime.direction === 1 ? 66 : localRegime.direction === -1 ? 34 : (bar.delta >= 0 ? 54 : 46);
    const hud = {
      hasL2: false,
      bullProb,
      bearProb: 100 - bullProb,
      regime: REGIME_LABELS[localRegime.name] || localRegime.name,
      structure: structureRead.tag,
      tape: `${tapeRate.toFixed(1)} t/s${tape.fast ? ' FAST' : ''}`,
      action: proposed && proposed.votes >= minVotes
        ? `★ ${proposed.side > 0 ? 'LONG' : 'SHORT'} ${proposed.name} (${proposed.votes}v)`
        : (deferred ? `DEFERRED ${deferred.side > 0 ? 'LONG' : 'SHORT'} (${deferred.votes}v)` : `${REGIME_LABELS[localRegime.name] || localRegime.name} · ${structureRead.tag}`),
      upTarget: profileLevels.vah > bar.close ? profileLevels.vah : +(bar.close + 20).toFixed(2),
      upLabel: profileLevels.vah > bar.close ? 'Session VAH' : 'OPEN SKY',
      downTarget: profileLevels.val < bar.close ? profileLevels.val : +(bar.close - 20).toFixed(2),
      downLabel: profileLevels.val < bar.close ? 'Session VAL' : 'OPEN DROP'
    };

    const traceId = `${date}:${globalBar}:${bar.epochMs}`;
    const frameProposed = proposed
      ? {
          side: proposed.side,
          dir: proposed.side,
          votes: proposed.votes,
          name: proposed.name,
          stop: proposed.stop,
          target: proposed.target,
          entry: bar.close,
          stopPrice: +(bar.close - proposed.side * proposed.stop).toFixed(2),
          targetPrice: +(bar.close + proposed.side * proposed.target).toFixed(2)
        }
      : null;

    const frameAgreement = proposed && proposed.votes >= minVotes
      ? {
          side: proposed.side,
          dir: proposed.side,
          votes: proposed.votes,
          name: proposed.name,
          entry: bar.close,
          stop: proposed.stop,
          target: proposed.target,
          stopPrice: +(bar.close - proposed.side * proposed.stop).toFixed(2),
          targetPrice: +(bar.close + proposed.side * proposed.target).toFixed(2)
        }
      : null;

    const frameDeferred = deferred
      ? {
          side: deferred.side,
          dir: deferred.side,
          votes: deferred.votes,
          name: deferred.name,
          refPx: bar.close,
          stop: deferred.stop,
          target: deferred.target,
          stopPrice: +(bar.close - deferred.side * deferred.stop).toFixed(2),
          targetPrice: +(bar.close + deferred.side * deferred.target).toFixed(2),
          originTime: deferred.origin
        }
      : null;

    const retestHit = context.bull.includes('Retest50') ? 1 : context.bear.includes('Retest50') ? -1 : 0;

    frames.push({
      barIndex: globalBar,
      localIndex: idx,
      tickRange: [0, 0, bar.trades || 0],
      traceId,
      bar: [bar.epochMs, bar.open, bar.high, bar.low, bar.close, bar.volume, bar.delta],
      maxDelta: bar.maxDelta,
      minDelta: bar.minDelta,
      cvdOhlc: [cvdO, cvdH, cvdL, cvdC],
      levels: [profileLevels.poc, profileLevels.vah, profileLevels.val, +inputs.sessionVwap.toFixed(2)],
      profileShape: profileLevels.shape || null,
      profileExtremes: [Boolean(profileLevels.poorHigh), Boolean(profileLevels.poorLow)],
      footprint: bar.footprint,
      cumulativeDelta: runningCvd,
      regime: localRegime.name,
      regimeLabel: REGIME_LABELS[localRegime.name] || localRegime.name,
      allowedDir: localRegime.direction,
      structure: structureRead.tag,
      effortScore,
      effortLabel,
      effortEma: +ema20.toFixed(2),
      effortCvd: effortSide > 0 ? cvd.combinedBull : effortSide < 0 ? -cvd.combinedBear : 0,
      analytical: effortSide,
      heavy: {
        bid: heavy.heavyBid || 0,
        ask: heavy.heavyAsk || 0,
        bidTick: heavy.heavyBid ? bar.low : 0,
        askTick: heavy.heavyAsk ? bar.high : 0
      },
      hvn: null,
      markers,
      pattern: {
        bull: { pattern: patterns.bull?.pattern ?? null },
        bear: { pattern: patterns.bear?.pattern ?? null }
      },
      bands: [],
      event: structure.event || null,
      reaction: regime.reactionEvent || null,
      context: {
        bull: context.bull || [],
        bear: context.bear || []
      },
      bullAudit: candidates.bull ?? null,
      bearAudit: candidates.bear ?? null,
      speed: +(tape.tradesPerSecond || 0).toFixed(2),
      tapeFast: Boolean(tape.fast),
      tapeRatio: tape.ratio ?? null,
      tapeDir: tape.direction ?? 0,
      tapeResponse: tape.response ?? null,
      phaseStart: null,
      sessionPhase: tape.phase ?? null,
      zoneRead: null,
      eventsText: null,
      directionStrip,
      proposed: frameProposed,
      agreement: frameAgreement,
      deferred: frameDeferred,
      earlyAbsSignal: earlyDir,
      retest50Signal: retestHit,
      stopRunSignal: 0,
      mtfContext: {
        bullHits: mtfEval.bullHits,
        bearHits: mtfEval.bearHits,
        scoreDelta: mtfEval.scoreDelta
      },
      hud
    });

    prevBar = bar;
    prevTape = tape;
  }

  // Build session volume + delta profile array for chart left-rail rendering
  const profileRows = Array.from(sessionVolByTick.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([tick, vol]) => [tick / 4, vol, sessionDeltaByTick.get(tick) || 0]);

  const lastLevels = frames.at(-1)?.levels || [0, 0, 0, 0];
  const sessionProfile = profileRows.length
    ? [{
        startBar: barOffset,
        endBar: barOffset + Math.max(0, frames.length - 1),
        poc: lastLevels[0],
        vah: lastLevels[1],
        val: lastLevels[2],
        rows: profileRows
      }]
    : [];

  const { mtfProfiles, mtfVpocs } = mtfTracker.exportState();

  return {
    date,
    settingsFrom: date,
    activeSettings: settingsMap || {},
    _recalculated: true,
    _source: options.sourceLabel || 'JS OrderFlow Engine',
    elapsedMs: Date.now() - t0,
    frames,
    zones: {
      stack: Array.from(trackedStacks.values()),
      effort: Array.from(trackedEffort.values()),
      absorption: Array.from(trackedAbsorption.values()),
      retest50: trackedRetest,
      pocs: []
    },
    profiles: sessionProfile,
    mtfProfiles,
    mtfVpocs,
    hvn: {
      nodes: Array.from(trackedHvnNodes.values()),
      histograms: []
    },
    cvdDraws,
    stopProfile: [],
    drawEvents: [],
    fills: [],
    coverage: {
      closedBars: frames.length,
      quoteSource: options.sourceLabel || '40R Volumetric (JS Engine)'
    }
  };
}

function runJsEngineForBarFile(date, targetBarFile, settingsMap, settingsDir, options = {}) {
  const doc = JSON.parse(fs.readFileSync(targetBarFile, 'utf8'));
  const rulesPath = findRulesCsvForDate(settingsDir, date);
  let rules = [];
  if (rulesPath) {
    try { rules = loadRules(rulesPath); } catch {}
  }
  return runJsEngineOnBars(date, doc.columns, doc.rows || [], settingsMap, rules, options);
}

function runJsEngineForLiveRows(date, rows, settingsMap, settingsDir, options = {}) {
  const rulesPath = findRulesCsvForDate(settingsDir, date);
  let rules = [];
  if (rulesPath) {
    try { rules = loadRules(rulesPath); } catch {}
  }
  return runJsEngineOnBars(date, null, rows || [], settingsMap, rules, {
    barOffset: 100000,
    ...options
  });
}

module.exports = {
  getSchemaFromCSharp,
  runJsEngineOnBars,
  runJsEngineForBarFile,
  runJsEngineForLiveRows,
  MultiTfProfileTracker,
  getMtfBucketId,
  computeMtfBucketVa
};
