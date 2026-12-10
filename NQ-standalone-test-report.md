# NQ Brain Standalone - Test Report

Date: 2026-12-08. Engine: `BrainStandaloneHost` (net8.0-windows) compiling the unmodified
`OrderFlowContextBrain.cs`, `smartDeepEffortsNQ.cs`, `AtasHvnProfileNT8.cs` and `AtasHeavyAbsorptionNT8.cs`.
Launch: `Open Brain Local Replay.cmd` -> B (rebuild) or `node --max-old-space-size=8192 nq-run-standalone.cjs`.

## Inputs

- `NQ 12-26.Last.txt` (219,880,132 bytes), `NQ 12-26.Bid.txt` (399,446,828), `NQ 12-26.Ask.txt` (404,799,042).
- Seven sessions: 2026-11-25, 11-26, 11-27, 11-30, 12-01, 12-02, 12-03.
- **Exact Bid/Ask coverage (measured, not assumed):**

  | File | Valid events | Sessions | First stamp | Last stamp |
  |---|---|---|---|---|
  | Bid | 10,795,061 | 11-27, 12-02 only | `2026-11-27 00:00:00.160` | `2026-12-02 16:11:21.552` |
  | Ask | 10,939,824 | 11-27, 12-02 only | `2026-11-27 00:00:00.160` | `2026-12-02 16:11:23.996` |

  Both files are ordered (0 out-of-order) and contain no 11-25/11-26/11-30/12-01/12-03 events at all —
  the bytes jump from 11-27 ~16:00 straight to 12-02 00:00. This is a property of the exports, not a code choice.
- Therefore the separate streams **are fed to every run**, but only the 11-27 and 12-02 sessions have quote
  events to feed. Inside a session the separate exports are authoritative only for the window they actually
  cover; outside it the BBO embedded in `Last` is replayed as **synthetic Bid/Ask events**. This affects:
  11-27 before `00:00:00.160` (the 23:00 session open), 12-02 after `16:11:23.996`, and the five sessions
  with no separate export at all.
- Synthetic events are required, not cosmetic: the original updates its best bid/ask **only** on
  `MarketDataType.Bid/Ask` (lines 2128-2129); `e.Bid/e.Ask` on a `Last` event feeds only the audit journal
  (line 2126). Without them the engine's book would stay stale after 16:11 and the tail trades would be
  misclassified. Each synthetic event is flagged `Synthetic` in the host and the session's
  `coverage.quoteSource` records the mix (`separate-bid-ask+embedded-bbo`).
- Measured coverage windows are returned by the host (`quoteCoverage`) and written into each session's
  `coverage` block, so the chart and lab state exactly which source produced each segment.
- Level 2 depth: not available in these exports.

## Proof the separate Bid/Ask streams are actually used

Single-session A/B on **2026-11-27**, identical history/settings/realtime flags, only the quote inputs differ:

| Run | Proposal records (`proposals.length`) | Bars with changed delta | Bars with changed footprint |
|---|---|---|---|
| `Last` only | 211 | — | — |
| `Last` + Bid + Ask | 191 | 3,335 / 3,442 | 3,367 / 3,442 |

So the separate streams change the delta classification of ~97% of the session's bars and alter the
proposal set — they are consumed per event, not ignored.

## Event model

- Three files are merged in timestamp order, ties in the order Bid, Ask, Last (same convention as the chart).
- **Timestamp precision and ordering are assumptions of the replay, documented here:** the exports carry
  millisecond stamps and no sequence number, so events that share a millisecond are ordered Bid, Ask, Last
  by construction. A bar is stamped with its **last trade** timestamp. The 8,609-bar 11-25 reference contains
  4 duplicate timestamps, which is why bar comparison below is positional.
- Every event is dispatched to `OnMarketData` separately: no de-duplication, no collapsing. `OnBarUpdate`
  runs once per completed bar because both indicators set `Calculate = Calculate.OnBarClose`, which is
  exactly when NinjaTrader calls it.
- Checked line ranges of `OnMarketData` in `OrderFlowContextBrain.cs`: it reads `e.Price/e.Volume/e.Time/e.Bid/e.Ask`,
  the best bid/ask updated by the Bid/Ask events, and `_currentBarIdx`; it does not read the forming bar's
  OHLC series or `Volumes[CurrentBar]`. The host therefore reproduces the same event-cycle data availability.
- **Answer to "does a market event see the correct current bar/evolving state when OnBarUpdate is OnBarClose?"**
  It did **not** before 2026-12-09: `Program.cs` appended the bar's completed OHLC/footprint before dispatching
  that bar's events, and `CurrentBar` only advanced inside `Update`, so `OnMarketData` ran with `CurrentBar` and
  `_currentBarIdx` one bar behind (and `-1` for the first realtime bar). Every marker the handler creates
  (StopRun, AggressiveSweep, Iceberg, HeatmapWallAbsorb) and every zone it spawns was therefore stamped on the
  previous bar, and the handlers could read a bar that was already finished as if it were still forming.
- **Forming-bar fix and what A/B proved (2026-12-09).** The loop now presents a shell for bar `i` (open only,
  zero volume/delta/footprint), calls the new `IndicatorRenderBase.SetFormingBar(i)` (sets `CurrentBar`, the
  brain's cached `_currentBarIdx` and cached child indices, without running `OnBarUpdate`), dispatches that
  bar's events, then replaces the shell with the real OHLC/volume/delta/footprint/trades before
  `brain.Update(i, 0)`; the host throws if `OnBarUpdate` has not run exactly once per bar or ran before the bar
  was complete. Single-session A/B on 2026-11-27 with identical arguments, only the host build differing:
  2,313 markers on both sides, exactly 122 markers moved bar by +1 (the complete StopRun set created in
  `OnMarketData`), 214 proposals / 36 deferred frames / 3,442 bars (open, high, low, close, volume, delta,
  trades, footprint) / all zone counts and `startBar`s byte-identical. The completed-bar exposure therefore
  leaked only the marker/zone bar index - no handler output depends on the finished bar's OHLC or volume.
  Across the delivered seven sessions the only signal count that changes is `2026-12-02` stopRuns 106 -> 107:
  a StopRun on that session's first realtime bar was previously stamped one bar early and fell below
  `barOffset`. `nq-test-host-replay-view.cjs` now asserts marker attribution (every marker bar resolves to a
  displayed frame, none below the first bar) and frame contiguity.

## Determinism

A single seven-day engine invocation (`--ticks-last/--ticks-bid/--ticks-ask`, 2026-11-25..12-03, realtime from
12-03) was run twice. Both JSON outputs are byte-identical after excluding audit file paths:
**157,333,848 bytes, identical = true**. (The delivery pipeline instead invokes the engine once per session,
each with that session as the realtime window, so 11-27 and 12-02 each exercise their separate quote streams.)

## Comparisons against saved references

### 1. Bar counts inside the saved NinjaTrader replay windows

NT8 research rows are one row per bar processed; windows come from `NQ-signal-lab-index.json`.

| Session | NT8 rows | Host bars in window | Diff |
|---|---|---|---|
| 2026-11-25 | 7159 | 7162 | **+3** |
| 2026-11-26 | 94 | 94 | 0 |
| 2026-11-27 | 319 | 319 | 0 |
| 2026-11-30 | 233 | 233 | 0 |
| 2026-12-01 | 123 | 123 | 0 |
| 2026-12-02 | 108 | 108 | 0 |
| 2026-12-03 | 132 | 132 | 0 |

Six of seven windows match exactly. The 2026-11-25 difference (+3 of 7159, 0.04%) is an unresolved range-bar
boundary difference; the NT8 bar-level records needed to locate the three bars are not in the package
(`NQ-signal-lab-index.json` stores only row counts and window times).

Beyond counts, the whole 2026-11-25 session was compared field-by-field against the saved JS bar record
`NQ-20261125-local-bars.json` (8,609 rows; the only saved per-bar record with timestamp, OHLC, volume, delta
and footprint):

| Field | Matches |
|---|---|
| epochMs | 8,609 / 8,609 |
| open / high / low / close | 8,609 / 8,609 each |
| volume | 8,609 / 8,609 |
| delta | 8,609 / 8,609 |
| footprint | 8,609 / 8,609 |

The host has **one extra final session-close bar** (8,610 vs 8,609) that the JS reference never flushes;
excluding it, the two bar series are identical positionally. The comparison is positional because the
reference contains 4 duplicate timestamps (two different bars can share a millisecond stamp in these exports).
This confirms the 11-25 +3 difference is confined to the NT8 window boundary, not to bar construction: inside
the reference the bars agree in every compared field.

### 2. Stack event timing, 2026-12-03, against `NQ-20261203-original-stack-replay.json`

The reference was produced by the original C# stack functions. `StackFlags` marks event bars (bit 1 bull,
bit 2 bear), not persistent state; the host side is the first bar each Stack band appears, per side.

| Metric | Reference | Host | Missed | Extra |
|---|---|---|---|---|
| Bull stack event bars | 145 | 145 | 0 | 0 |
| Bear stack event bars | 140 | 140 | 0 | 0 |

**Exact match: 277/277 event bars.**

The reference stores a per-bar bitmask, so a bar where both directions trigger carries both bits. That is why
the per-side totals are 145 bull + 140 bear = 285 occurrences, but only **277 distinct bars** have a non-zero
mask. The 8 both-bit bars are indices `162, 282, 384, 605, 987, 1275, 2383, 2788` in the reference. Neither
side double-counts a bar: the host also reports 277 distinct event bars, 145 bull and 140 bear, with 0 missed
and 0 extra. So "277 vs 285" is not a discrepancy - 285 is a per-side sum and 277 is the distinct-bar count.

### 3. Signal counts, against the saved local-brain reference

The saved counts come from the local JS reconstruction (`NQ-YYYYMMDD-local-brain-signals.json`), **not from
NinjaTrader**, so they are a cross-check only - neither side is a verified NT8 equivalent.

| Session | Proposals ref -> host | Stars ref -> host | Deferred ref -> host |
|---|---|---|---|
| 2026-11-25 | 380 -> 381 (+1) | 99 -> 99 (0) | 73 -> 73 (0) |
| 2026-11-26 | 73 -> 81 (+8) | 31 -> 33 (+2) | 6 -> 7 (+1) |
| 2026-11-27 | 176 -> 163 (-13) | 50 -> 47 (-3) | 34 -> 28 (-6) |
| 2026-11-30 | 186 -> 188 (+2) | 71 -> 73 (+2) | 35 -> 35 (0) |
| 2026-12-01 | 190 -> 200 (+10) | 75 -> 75 (0) | 40 -> 41 (+1) |
| 2026-12-02 | 146 -> 185 (+39) | 41 -> 52 (+11) | 32 -> 30 (-2) |
| 2026-12-03 | 204 -> 209 (+5) | 67 -> 71 (+4) | 39 -> 40 (+1) |

Here "proposals" is the per-bar count of frames that carry a proposal. The two sessions with separate
Bid/Ask streams (11-27, 12-02) show the largest spreads, which is expected: the reconstruction mostly used
the BBO embedded in `Last`, while the host classifies with the separate quotes for the exported window.
No NT8 per-signal export exists in the package to decide which side is right.

The host column above was measured before the 2026-12-08 coverage regeneration that produced the current
`nq-local-replay-view-data.js`. Re-measured on 2026-12-09, the host counts are proposals 381 / 81 / 178 / 188 /
200 / 177 / 218, stars 99 / 33 / 61 / 73 / 75 / 52 / 72 and deferred 73 / 7 / 36 / 35 / 41 / 34 / 42 for
11-25 .. 12-03. That drift is not caused by the forming-bar fix: the pre-fix data archived in `local brain.zip`
already reports the same proposals/stars/deferred for every session, and differs only in `2026-12-02`
`stopRuns` (106 there, 107 now - the one StopRun that was attributed below the session start).

## Mismatches and limitations (nothing hidden)

1. **2026-11-25 bar count**: +3 bars out of 7159 at NT8-window precision. Unresolved and not localizable:
   NT8 per-bar research records are not in the package. The full 11-25 field comparison against the saved bar
   record is exact (see above), so this is a window-boundary difference, not a bar-construction difference.
2. **Signal counts**: differ from the saved reconstruction as tabled above; the reference is not NT8, so
   these are open questions, not failures.
3. **Only 2 of 7 sessions have separate Bid/Ask exports.** Bid and Ask each contain 11-27 and 12-02 only.
   The uncovered head/tail and the five other sessions use the embedded `Last` BBO, replayed as synthetic
   Bid/Ask events and labelled in `coverage.quoteSource`. This is a data limitation, and no available separate
   stream is replaced by embedded data.
4. **Level 2 outputs are unavailable** (no depth data): live depth shading, DOM changes, full DOM ladder,
   heatmap wall absorption/pull, iceberg markers. They are marked `n/a (L2)` in `Brain-Output-Inventory.md`.
   **Stop Profile is not L2**: `DrawStopProfileHistogram` reads `_stopProfileBuy/_stopProfileSell`, filled
   from trade ticks in `OnMarketData` (`e.Price`, `e.Volume`, aggressor), so it is implemented from the
   exports and drawn in the replay.
5. **Fill simulation**: quote-based (`nq-test-tape-absorption.outcomes`: 250 ms latency, 300 s horizon,
   1 tick fee, stop-first on ties). It uses the separate streams inside their coverage window and the
   embedded BBO elsewhere. The 12-02 tail after 16:11 is **resolvable**: 228,061 `Last` events occur after
  16:11 and 228,060 carry a valid embedded bid/ask, so later signals are classified and filled with the
   embedded book rather than left unresolved.
6. **Trade counts and strategy rankings are not verified NinjaTrader equivalents** and are not presented as such.
7. **NT8 portfolio exports** (`NQ-portfolio-*.json`) are not compared: their numbers depend on a selection
   (minVotes 9, starred, bracket-only) that the standalone replay does not apply.
8. **Ordering and precision**: millisecond stamps, equal stamps ordered Bid -> Ask -> Last, bar time = last
   trade. These are replay conventions; the exports contain no source sequence number to verify them against.

## Chart display

All seven sessions render in `NQ-Brain-Local-Replay.html` (checked in the in-app browser, no console errors):
zones and their lifecycle, all Level-1 marker kinds, agreement brackets, fills with stop/target/entry, profile
levels, Brain HUD, direction-strip notes, hover preview, footprint table, session export. Missing or partial
items are listed in `Brain-Output-Inventory.md` (11 fully drawn, 17 partial, 9 missing, 7 blocked on L2).

## Artifacts

- `NQ-reference-parity-report.json` - machine-readable results of sections 1-3.
- `Brain-Output-Inventory.md` - per-output inventory generated from both source files.
- `NQ-standalone-verification.json` - per-session layer counts written by the runner.
- `nq-local-replay-view-data.js` - the versioned engine output consumed by chart and lab.
