'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {
  getSchemaFromCSharp,
  runJsEngineOnBars,
  MultiTfProfileTracker,
  getMtfBucketId,
  computeMtfBucketVa
} = require('../nq-js-engine-fallback.cjs');

test('NY timezone bucketing aligns intraday periods and CME ETH/RTH boundaries', () => {
  // 2026-04-06 09:25 EDT (UTC-4 -> 13:25 UTC) is ETH, 15m=0915, 30m=0900, 1h=09, 4h=08
  const ethMs = Date.parse('2026-04-06T13:25:00Z');
  assert.equal(getMtfBucketId('15m', ethMs), '15m_2026-04-06_0915');
  assert.equal(getMtfBucketId('30m', ethMs), '30m_2026-04-06_0900');
  assert.equal(getMtfBucketId('1h', ethMs), '1h_2026-04-06_09');
  assert.equal(getMtfBucketId('4h', ethMs), '4h_2026-04-06_08');
  assert.equal(getMtfBucketId('ETH', ethMs), 'ETH_2026-04-06');
  assert.equal(getMtfBucketId('RTH', ethMs), null);
  assert.equal(getMtfBucketId('SESSION', ethMs), 'SESSION_2026-04-06');

  // 2026-04-06 09:30 EDT (UTC-4 -> 13:30 UTC) transitions cleanly to RTH
  const rthMs = Date.parse('2026-04-06T13:30:00Z');
  assert.equal(getMtfBucketId('15m', rthMs), '15m_2026-04-06_0930');
  assert.equal(getMtfBucketId('30m', rthMs), '30m_2026-04-06_0930');
  assert.equal(getMtfBucketId('ETH', rthMs), null);
  assert.equal(getMtfBucketId('RTH', rthMs), 'RTH_2026-04-06');
  assert.equal(getMtfBucketId('SESSION', rthMs), 'SESSION_2026-04-06');

  // 2026-04-06 18:05 EDT (UTC-4 -> 22:05 UTC) rolls CME trading date to 2026-04-07
  const nextEthMs = Date.parse('2026-04-06T22:05:00Z');
  assert.equal(getMtfBucketId('ETH', nextEthMs), 'ETH_2026-04-07');
  assert.equal(getMtfBucketId('SESSION', nextEthMs), 'SESSION_2026-04-07');
});

test('computeMtfBucketVa computes exact 70% Value Area, POC, total volume, and net delta', () => {
  const vol = new Map([
    [80000, 10], // 20000.00
    [80001, 25], // 20000.25
    [80002, 50], // 20000.50 <- POC
    [80003, 20], // 20000.75
    [80004, 15]  // 20001.00
  ]);
  const delta = new Map([
    [80000, -4],
    [80001, 5],
    [80002, 12],
    [80003, -6],
    [80004, 3]
  ]);
  const res = computeMtfBucketVa(vol, delta, 70);
  assert.equal(res.poc, 20000.5);
  assert.equal(res.totalVolume, 120);
  assert.equal(res.netDelta, 10);
  assert.ok(res.val <= res.poc && res.poc <= res.vah);
  // 50 + 25 + 20 = 95 >= 84 (70% of 120)
  assert.equal(res.val, 20000.25);
  assert.equal(res.vah, 20000.75);
});

test('MultiTfProfileTracker archives Virgin POCs causally and mitigates on exact touch bar', () => {
  const tracker = new MultiTfProfileTracker({
    timeframes: '15m,30m,ETH,RTH,SESSION',
    scoringTimeframes: '15m,30m,ETH,RTH',
    proximityTicks: 6,
    useScoring: true
  });

  // Bar 0: 09:20 EDT (ETH, 15m=0915) heavy volume at 20000.50
  const b0 = {
    epochMs: Date.parse('2026-04-06T13:20:00Z'),
    open: 20000.0, high: 20001.0, low: 20000.0, close: 20000.75, volume: 100, delta: 20,
    footprint: [[0, 10, 0, 10], [2, 20, 0, 40], [4, 10, 0, 10]]
  };
  tracker.updateBar(b0, 0, null);

  // Bar 1: 09:31 EDT (RTH, 15m=0930) gaps up to 20010..20012 -> closes 0915 15m & ETH, leaving Virgin POC @ 20000.50
  const b1 = {
    epochMs: Date.parse('2026-04-06T13:31:00Z'),
    open: 20010.0, high: 20012.0, low: 20010.0, close: 20011.5, volume: 80, delta: 15,
    footprint: [[0, 15, 0, 25], [4, 15, 0, 25]]
  };
  tracker.updateBar(b1, 1, b0);

  let state = tracker.exportState();
  const ethVpoc = state.mtfVpocs.find(v => v.tf === 'ETH');
  assert.ok(ethVpoc, 'ETH Virgin POC archived on transition to RTH');
  assert.equal(ethVpoc.price, 20000.5);
  assert.equal(ethVpoc.isVirgin, true);
  assert.equal(ethVpoc.filledBar, -1);

  // Bar 2: 09:35 EDT drops back to test 20000.50 and closes bullish at 20002.0 -> mitigates vPOC & registers bull hit
  const b2 = {
    epochMs: Date.parse('2026-04-06T13:35:00Z'),
    open: 20001.5, high: 20002.5, low: 20000.25, close: 20002.0, volume: 120, delta: 35,
    footprint: [[0, 20, 0, 40], [4, 20, 0, 40]]
  };
  const eval2 = tracker.updateBar(b2, 2, b1);

  state = tracker.exportState();
  const ethVpocAfter = state.mtfVpocs.find(v => v.tf === 'ETH');
  assert.equal(ethVpocAfter.isVirgin, false);
  assert.equal(ethVpocAfter.filledBar, 2);
  assert.ok(eval2.bullHits.some(h => h.includes('ETH:vPOC') || h.includes('15m:vPOC')), 'Expected MTF vPOC bull confluence hit');
  assert.ok(eval2.bullSources.includes('ProfilePoc'), 'Expected ProfilePoc context source on vPOC hold');
});

test('runJsEngineOnBars outputs mtfProfiles, mtfVpocs, per-frame mtfContext, and respects UseMultiTfProfileScoring', () => {
  const columns = ['epochMs', 'open', 'high', 'low', 'close', 'volume', 'delta', 'trades', 'footprint', 'maxDelta', 'minDelta'];
  const baseMs = Date.parse('2026-04-06T13:15:00Z'); // 09:15 EDT
  const rows = [];
  for (let i = 0; i < 16; i++) {
    const ms = baseMs + i * 5 * 60 * 1000; // every 5 mins -> spans ETH, RTH, multiple 15m/30m/1h buckets
    const p = 20000 + Math.sin(i * 0.6) * 6;
    const o = Math.round(p * 4) / 4;
    const l = o - 1.5;
    const h = o + 2.0;
    const c = i % 2 === 0 ? o + 1.25 : o - 1.0;
    const fp = [[0, 12, 0, 18], [4, 25, 0, 40], [8, 15, 0, 20]];
    rows.push([ms, o, h, l, c, 130, i % 2 === 0 ? 28 : -22, 45, fp, 32, -25]);
  }

  const withScoring = runJsEngineOnBars('2026-04-06', columns, rows, {
    EnableMultiTfProfiles: true,
    UseMultiTfProfileScoring: true,
    MultiTfProximityTicks: 8
  }, []);

  const withoutScoring = runJsEngineOnBars('2026-04-06', columns, rows, {
    EnableMultiTfProfiles: true,
    UseMultiTfProfileScoring: false,
    MultiTfProximityTicks: 8
  }, []);

  assert.ok(Array.isArray(withScoring.profiles) && withScoring.profiles.length > 0, 'Legacy session.profiles preserved');
  assert.ok(Array.isArray(withScoring.mtfProfiles) && withScoring.mtfProfiles.length >= 6, 'Multiple MTF buckets produced');
  const tfsPresent = new Set(withScoring.mtfProfiles.map(p => p.tf));
  for (const tf of ['15m', '30m', '1h', 'ETH', 'RTH', 'SESSION']) {
    assert.ok(tfsPresent.has(tf), `Expected ${tf} profile bucket`);
  }
  assert.ok(withScoring.mtfVpocs.length > 0, 'Virgin POCs tracked');

  const hitsOn = withScoring.frames.reduce((a, f) => a + (f.mtfContext?.bullHits?.length || 0) + (f.mtfContext?.bearHits?.length || 0), 0);
  const hitsOff = withoutScoring.frames.reduce((a, f) => a + (f.mtfContext?.bullHits?.length || 0) + (f.mtfContext?.bearHits?.length || 0), 0);
  assert.ok(hitsOn > 0, 'Scoring ON produces MTF hits');
  assert.equal(hitsOff, 0, 'Scoring OFF produces zero MTF hits');
});

test('C# schema parser exposes all Multi-Timeframe Profiles properties from OrderFlowContextBrain.cs', () => {
  const schema = getSchemaFromCSharp(path.join(__dirname, '..'));
  const names = new Set((schema.properties || []).map(p => p.name));
  for (const prop of [
    'EnableMultiTfProfiles',
    'ShowMultiTfProfiles',
    'MultiTfTimeframes',
    'SessionProfileSplitMode',
    'UseMultiTfProfileScoring',
    'MultiTfProximityTicks',
    'MultiTfScoringTimeframes',
    'MultiTfVoteWeight'
  ]) {
    assert.ok(names.has(prop), `Missing C# NinjaScript property: ${prop}`);
  }
});
