# BRAIN Studio — Historical Import, Storage & Replay Audit

**Sprint:** Hydrogen H1 — Historical Data Audit  
**Target Dataset (Not Yet Present in Workspace):** Databento `GLBX.MDP3` • Product: `NQ` (E-mini Nasdaq-100 Futures) • Schema: `TBBO` • Range: `2026-06-11 00:00 UTC` to `2026-12-11 00:00 UTC` (`183` calendar days; `160` files including metadata) • Encoding: `DBN` • Compression: `zstd` • Split: `Day` (`00:00 UTC`) • Download size: ~`1.3 GB` compressed (`~4.8 GB` billing) • Cost: `$124.49`.

---

## 1. Current Workspace Baseline & Footprint

Existing workspace contents verified cleanly on disk:
- **Total workspace size:** `155 MB`
- **Raw Range-40 Bar JSONs (`NQ-20261125..1210-local-bars.json` — 9 sessions):** `~14.0 MB` total (`0.56 MB`–`3.3 MB` per session; average `~1.56 MB` / session)
- **Recalculated Engine Cache (`.brain-cache/*.json` + `*.meta.json` — 9 sessions):** **`72 MB`** (`3.3 MB`–`17 MB` per session; average **`~8.0 MB`** / session — ~5.1× larger than the raw bars JSON)
- **Signal Reports (`reports/sessions/*.json` + `*.csv` + `reports/all-signals-master.csv`):** `7.3 MB` (`5.8 MB` sessions + `1.5 MB` master CSV)
- **Legacy Replay / Signal / View Assets (`NQ-*-local-brain-signals.json`, `nq-legacy-reference-data*`, etc.):** ~`1.9 MB` (plus `BrainStandaloneHost/` `165 KB`, `app/` `1.2 MB`, `research/` `400 KB`, `mcp/` `135 KB`)

### Extrapolation to the 6-Month `160`-File Dataset (~`130–140` Trading Sessions)

If imported and cached using the **current naive uncompressed JSON architecture**:
1. `NQ-YYYYMMDD-local-bars.json` (~`1.5–2.0 MB`/day × `135` trading days): **~`220–270 MB`**
2. `.brain-cache/*.json` (~`8–10 MB`/day × `135` trading days, storing duplicated verbose frames + inline footprints + bands): **~`1.1–1.4 GB`** (peaks over `2.0 GB` on high-volatility volatility days like CPI/FOMC)
3. `reports/sessions/*.json` + `*.csv` + `all-signals-master.csv`: **~`120–180 MB`**
4. **Total naive derived expansion:** **~`1.5–1.9 GB`** *on top of* the **`1.3 GB`** `.dbn.zst` archive (`~3.0 GB` total disk), AND catastrophic V8 heap usage if cached concurrently.

---

## 2. End-to-End Pipeline Inspection & Critical Gaps Found

Auditing `nq-databento-tbbo.cjs`, `nq-brain-server.cjs`, `nq-run-standalone.cjs`, `BrainStandaloneHost/RawTickRangeBuilder.cs`, `OrderFlowContextBrain.cs`, `BrainStudioLiveBridge.cs`, `nq-combination-engine.cjs`, and `app/indicators-engine.js` uncovered **10 concrete defects and scaling blockers** for the 160-file dataset:

### Gap 1 (Critical Data Loss): Cross-File UTC-Midnight Split & `fs.writeFileSync` Overwrite
- **Source:** `nq-databento-tbbo.cjs:100-108` (`sessionDateOf`) and `nq-databento-tbbo.cjs:474-492` (`convertDatabentoToRangeBars`).
- **Root Cause:** Databento splits daily downloads at **`00:00 UTC`** (~`19:00` or `20:00 America/New_York`). Meanwhile, `sessionDateOf(epochMs)` groups bars into the CME Globex session (`18:00 NY`..`17:00 NY`, shifting `>= 18:00 NY` to the next calendar day). Therefore, **every single Globex session begins in File `D-1` (`22:00/23:00–23:59 UTC`) and finishes in File `D` (`00:00–21:00/22:00 UTC`)**.
- **Failure:**
  1. Each call to `parseDatabentoDbn(filePath)` constructs a fresh `Range40VolumetricBuilder`, dropping the open forming bar at `23:59:59 UTC` and starting a misaligned new 40-tick range bar at `00:00:00 UTC`.
  2. `convertDatabentoToRangeBars` executes `fs.writeFileSync(outFile, JSON.stringify(payload))` (`line 486`), **blindly overwriting `NQ-YYYYMMDD-local-bars.json`** when File `D` writes the same `sessionDate` previously written by File `D-1` — silently wiping out the `18:00–19:00/20:00 NY` Globex open!
  3. As a cascade consequence, `overnightRange` (`app/indicators-engine.js`), initial session CVD resets, and `ETH` MTF profiles miss the opening Globex bars.

### Gap 2 (Critical Contract Bug): Naive Futures Symbology & Quarterly Rollovers (`NQM6` → `NQU6` → `NQZ6`)
- **Source:** `nq-databento-tbbo.cjs:361-368` (`isOutrightNqSymbol`).
- **Date span reality:** `2026-06-11` to `2026-12-11` spans **two quarterly CME equity-index rollovers**:
  - June 2026 expiry: **`NQM6`** → **`NQU6`** (roll window mid-June 2026, ~Jun 11–19)
  - September 2026 expiry: **`NQU6`** → **`NQZ6`** (roll window mid-September 2026, ~Sep 10–18)
- **Failure:** When `--symbol` is omitted, `readDbnMetadata` picks the **first** dictionary symbol matching `/^(NQ|MNQ)[FGHJKMNQUVXZ]\d{1,2}$/i`. It does not reject `MNQ`, does not resolve active front-month by daily trade volume or CME roll calendar, and does not validate spreads (`NQM6-NQU6`). A single batch run across `160` files can silently pick `MNQ` or a back-month contract whenever metadata map order changes.

### Gap 3: Unbounded In-Memory `Map` Caches (Guaranteed OOM on Constrained Windows RAM)
- **Sources:**
  - `nq-brain-server.cjs:66`: `const sessionMemCache = new Map();` (never evicted; holds full decoded session `.brain-cache/*.json` ~`8–17 MB` JS object graphs — ~`35–60 MB` V8 heap per session!).
  - `nq-brain-server.cjs:2383`: `const labSessionMemCache = new Map();` (unbounded; retains parsed session objects for Combination Lab).
  - `nq-combination-engine.cjs`: `datasetCache` caps at `4` multi-day bundles, which helps, **but** each multi-day request loads all requested days synchronously into `sessions[]` + allocates full `tradePaths` + `IND:*` arrays across `135` days at once.
  - `nq-databento-tbbo.cjs:165`: `Range40VolumetricBuilder` holds every closed bar and `Map<tick, [bid, unclass, ask]>` in memory for the entire batch unless flushed incrementally per closed session.
- **Projected Memory Spike:** Loading `135` sessions into `sessionMemCache` + `labSessionMemCache` consumes **~`4.5–7.5 GB` V8 heap** — exceeding typical constrained Windows Node.js limits (`4 GB` default heap) and causing `Allocation failed - JavaScript heap out of memory`.

### Gap 4: Missing Single-File Pipeline Scaling, Manifest Verification & Incremental Skip
- **Source:** `nq-databento-tbbo.cjs:462-503` & `nq-brain-server.cjs:2501-2514` (`/api/import/databento`).
- **Failure:** Only accepts one file at a time; zero support for directory scanning of `160` `.dbn.zst` files, zero verification against Databento companion `metadata.json` / `condition.json` / `symbology.json`, zero SHA-256 / size+mtime deduplication manifest for resume-on-interrupt, and zero progress reporting for multi-minute batch runs.

### Gap 5: Dropped TBBO Top-of-Book Sizes (`bid_sz_00` / `ask_sz_00`) & Missing `.ofbbo` Sidecar
- **Source:** `nq-databento-tbbo.cjs:402-420`.
- **Detail:** DBN `rtype === 1` (`Mbp1Msg` / TBBO, 80 bytes) stores `bid_sz_00` at `off + 64` (`uint32`) and `ask_sz_00` at `off + 68` (`uint32`) right alongside `bid_px_00`/`ask_px_00`. Currently the parser discards `bid_sz_00`, `ask_sz_00`, and `bid_ct_00`/`ask_ct_00`, AND never produces an `.ofbbo` (`OFB1`) sidecar for `OrderFlowContextBrain.cs`'s `UseDatabentoReplay` (`line 1400–1770`). Consequently, `EvaluateExperimentalBboReversal` cannot inspect inside-quote size imbalance even on trade prints.

### Gap 6: Sub-Millisecond Precision Loss & Intra-Millisecond Burst Ordering
- **Source:** `nq-databento-tbbo.cjs:420`: `Number(tsEventNs / 1000000n)`.
- **Detail:** Converting `uint64` nanoseconds to integer milliseconds discards nanosecond ordering within burst sweeps (`<= 1 ms`). While DBN records in a single file are in `ts_event` order, storing only `epochMs` loses exact tie order when merging cross-file streams or reconstructing sub-ms trade sequences (`ts_recv`, `sequence`). Retaining monotonic `tickSeq` / sub-ms index avoids ambiguity without bloating bar storage.

### Gap 7: Missing Data Quality, Duplicate, Halt & Anomaly Guardrails
- **Currently absent in `nq-databento-tbbo.cjs`:**
  - Zero validation for non-monotonic `ts_event` timestamps across records or overlapping file ranges.
  - Zero duplicate-record / `(ts_event_ns, sequence, price, size)` suppression across file merges.
  - Zero crossed/locked/invalid quote guards (`bidPx > askPx`, zero/extreme outlier price jumps outside CME price bands).
  - Zero detection of CME daily maintenance halt (`17:00–18:00 NY`), holiday shortened sessions (Juneteenth `2026-06-19`, Independence Day `2026-07-03`, Labor Day `2026-09-07`, Thanksgiving `2026-11-26`), or unexpected Databento feed gaps (`condition.json`).

### Gap 8: Timezone Edge Cases (`America/New_York` vs `Africa/Cairo` vs Windows `Egypt Standard Time`)
- **Verified state:**
  - `nq-databento-tbbo.cjs:100-108` uses `Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', ... })` — DST-accurate for CME Globex session boundaries across US fallback (`2026-11-01`).
  - `app/indicators-engine.js` uses DST-accurate `Africa/Cairo` & `America/New_York` lookups (`Intl.DateTimeFormat`).
  - `BrainStandaloneHost/Shims/NinjaTraderShims.cs` & `OrderFlowContextBrain.cs` map chart time using Windows `TimeZoneInfo.FindSystemTimeZoneById("Egypt Standard Time")`.
- **Audit Risk:** Egypt reintroduced DST in 2023 (ending last Thursday of October, **`2026-10-29`**). On outdated Windows builds or Linux ICU mismatches, Windows `"Egypt Standard Time"` vs IANA `"Africa/Cairo"` can shift by 1 hour during the `4`-day window between Cairo DST end (`Oct 29, 2026`) and US DST end (`Nov 1, 2026`), altering `4h` Cairo MTF bucket boundaries and `5m`/`15m`/`30m` chart HTF alignment unless explicitly verified and locked to IANA UTC offsets during import/normalization.

### Gap 9: Insufficient Warm-Up Horizon During Recalculation
- **Source:** `nq-brain-server.cjs:1792` (`recalculateSessionAsync`).
- **Root Cause:** Currently `recalculateSessionAsync` checks at most `idx - 1` (`1` prior session, only when `includeWarmup` is enabled, which defaults `false` on `/api/recalculate`).
- **Required by C# Engine & Indicators:**
  - `OrderFlowContextBrain`: uses `_recentSessionRanges` (up to **`10`** prior sessions) and `UpdateMultiTfProfiles` (`40` retained Virgin POCs across `SESSION`/`RTH`/`ETH`/`4h`, typically requiring **`3–5` prior sessions**).
  - `priorDayLevels` / `overnightRange` / `smartDeepEffortsNQ` EMA(20)/BB(20)/ATR(14): require **`>= 1`** complete prior session (`>= 100` bars).
- Loading `135` sessions sequentially from scratch on every calc is slow unless C#/.NET uses a **rolling `5–10` day sliding warmup window** OR persists serialized engine state checkpoints between sessions.

### Gap 10: Fragmented & Redundant Derived Data Representations
- **Current duplication across 5 formats:**
  1. `NQ-YYYYMMDD-local-bars.json` (raw bars + footprint per bar)
  2. `.brain-cache/YYYY-MM-DD.json` (duplicates `bar`, `levels`, AND re-embeds the entire `footprint` array per bar + verbose UI drawing arrays)
  3. `reports/sessions/YYYY-MM-DD-signals.json` & `.csv` + `reports/all-signals-master.csv`
  4. Root replay JS bundles (`NQ-*-local-brain-signals.json`, `nq-legacy-reference-data*`, `nq-local-replay.cjs` scripts)
  5. Separate quote timelines (missing completely in Databento `.json` imports; only built in `nq-run-standalone.cjs` from NT8 `.Last/.Bid/.Ask.txt`)
- No unified dataset catalog/manifest tracks which raw DBN files built which bar sessions, what rollover contract was selected, or which cache entries match the active engine `rulesVersion`.

---

## 3. Parity Audit: 40R Bar Construction, Aggressor Side, Footprint, CVD & Live Bridge

| Pipeline Component | `BrainStandaloneHost/RawTickRangeBuilder.cs` (C# / NT8 Text Replay) | `Range40VolumetricBuilder` (`nq-databento-tbbo.cjs` & `nq-brain-server.cjs` Live Bridge) | `BrainStudioLiveBridge.cs` (NinjaTrader 8 Bridge `4191`) |
|---|---|---|---|
| **40-Tick Range Rule** | `40` ticks = `10.00` pts (`tickSize = 0.25`). Closes bar when `(high - low) > rangeTicks * tickSize` (`40 * 0.25 = 10.00` range, breaking to new bar on the tick exceeding range, clamping bar close/open to strict range-bar continuation). Emits synthetic fill-gap bars on sudden multi-tick gaps if configured (`CreateSyntheticGapBars`). | `this.rangePts = 40 * 0.25 = 10.0` (`nq-databento-tbbo.cjs:139`). Same range breach logic: splits when `nextHigh - nextLow > rangePts` (`> 10.000001`). **Difference:** Does *not* emit multi-bar synthetic gap bars on extreme news gaps; closes current bar and opens next bar directly at print price (`1` bar jump vs potential synthetic intermediates). | Historical bars pushed from NT8's native `40 Range` Volumetric BarsSeries (`barsType`). Live streaming sends individual `trade` JSON packets (`price, size, bid, ask, epochMs`) into Node's `Range40VolumetricBuilder`. |
| **Aggressor Side Classification** | Prefers `(price >= ask) -> Ask (+1)`, `(price <= bid) -> Bid (-1)`. **Important difference (`lines 302-312`):** `int side = 0` is declared *outside* the tick loop, so prints strictly *inside* the spread (`bid < price < ask`) **inherit the previous tick's sticky `side`** instead of becoming `unclassified`! | `nq-databento-tbbo.cjs:123-133`: `(bidPx && price <= bidPx) -> Bid`, `(askPx && price >= askPx) -> Ask`, fallback to Databento `side === 'B'` (Bid) or `'A'` (Ask), else `0` → stored explicitly in **column `[1]` (`unclassified`)** of `[offset, bid, unclass, ask]`. | Historical NT8 bars report NT8 Volumetric's `GetAskVolumeForPrice` / `GetBidVolumeForPrice` (`unclass = total - ask - bid`). Live ticks use `Range40VolumetricBuilder` in Node using `trade.bid`/`trade.ask` stamped at trade time. |
| **Footprint Array Layout** | `BrainLocalVolumetricBar`: sorted `[priceOffsetTick, bidVol, unclassVol, askVol]`. | Same 4-tuple `[tickOffset, bidVol, unclassVol, askVol]` (offset from `bar.low`). | Same 4-tuple mapped cleanly in `BrainStudioLiveBridge.cs:161-174`. |
| **Delta & CVD Parity** | `bar.delta = askVol - bidVol`; `cvd` resets on CME session boundary (`18:00 NY`). | Exact same `bar.delta = askVol - bidVol`; `cvd` summed per session in C# worker / JS engine. | Exact match per closed bar; minor intra-bar difference possible if NT8 receives a trade whose BBO updated 1 ms earlier/later than Rithmic quote timestamp. |
| **L2 Market Depth Fidelity** | No L2 in `.Last/.Bid/.Ask` replays unless `.ofdepth` (`OFD1`) sidecar is supplied (`hasL2 = false`). | **None (`hasL2 = false`) on TBBO.** `bid_px_00`/`ask_px_00` is L1 top-of-book at trade execution only. | `BrainStudioLiveBridge.cs:243-275`: sends `depthBook` snapshots **throttled every `100 ms`** (`max 2500 levels`). High-frequency L2 spoof pulls faster than 100 ms collapse between snapshots inside live JS/Node, whereas NT8's in-process `OrderFlowContextBrain.cs` sees every `OnMarketDepth` event synchronously (why H7/Neon gateway separates transport cleanly). |

**Parity Action Items for H3/H4:**
1. Document and unify (or make configurable) the inside-spread `unclassified` vs `sticky side` behavior between `Range40VolumetricBuilder` and `RawTickRangeBuilder.cs`.
2. Preserve `Range40VolumetricBuilder` state continuously across Databento UTC midnight file boundaries (resetting *only* at genuine CME `18:00 NY` / `17:00–18:00 NY` session roll, or never resetting bar-building mid-session).

---

## 4. TBBO vs Level 2 Boundary (Strict Architectural Rule)

To preserve quantitative validity and follow Global Rule #3 & Phase 10 mandates:
- **`TBBO` MUST ONLY drive L1 indicators and L1 rules (`90/114` `AgreementRules`, `5/7` `DirectionStrip` rows, Footprint, Delta, CVD, DeepEfforts, HeavyAbsorption, HVN, Tape Speed/Sweep/StopRun, Regimes, Zones, MTF Profiles, all `18` `app/indicators-engine.js` indicators, and all `54` `IND:*` Combination Lab atoms).**
- **Never fabricate or extrapolate L2 book depth (`Known L2 target`, `WallMemory`, `SpoofPull`, `Iceberg`, `DOM`, `LIQ`) from L1 TBBO trades or `bid_sz_00`/`ask_sz_00`.**
- All multi-day historical backtest reports generated from TBBO data must record `schema: "TBBO"`, `hasL2: false`, and tag the `24` `Known L2 target` rules as `unavailableOnSchema: true`.

---

## 5. Concrete Storage, Memory & Performance Design for Hydrogen H2–H5

Designed specifically for the user's **limited Windows disk space & RAM** and **160-file (`2026-06-11..2026-12-11`)** scope:

### 5.1 Dual-Tier Lossless Storage Architecture (H2)
Keep the raw `1.3 GB` `.dbn.zst` files **untouched** as the immutable archival source of truth, and replace bloated plain-JSON runtime artifacts with a compact, lossless store:

1. **Tier 1 — Immutable Source Archive (`data/databento/raw/*.dbn.zst` + `manifest.json`):**
   - Stores original Databento `.dbn.zst` + companion metadata (`1.3 GB`). No duplicate decompressed `.dbn` or `.csv` files retained on disk.
2. **Tier 2 — Compacted Bar + Trade-BBO Store (`.brain-store/`):**
   - **Range-40 Bars + Footprints:** Store per-session compact binary or `zstd`-compressed columnar / NDJSON (`NQ-YYYYMMDD.bars.json.zst` or compact binary/Parquet). At `zstd` level 3–6, a `1.6 MB` JSON bar session compresses lossless to **`~180–260 KB`** (**`~30–40 MB` total for all `135` trading days** — an ~`85–90%` reduction vs `~250 MB` plain JSON!).
   - **Trade-Stamped BBO & Optional `.ofbbo` Sidecar:** Store deduplicated BBO-change arrays (`times[]`, `bidPxTicks[]`, `askPxTicks[]`, `bidSz[]`, `askSz[]` as typed deltas / `zstd` binary `.ofbbo`) only for quote changes at trade timestamps (~`80–150 KB`/day compressed → **`~12–20 MB`** across `135` days) so `outcomes()`/`score()` and `ExperimentalBboReversal` work seamlessly with zero bloated JSON strings.
   - **Dataset Catalog (`data/catalog.sqlite` or compact JSON index):** Tracks every session date, CME contract (`NQM6`/`NQU6`/`NQZ6`), source DBN filenames, bar count, trade count, quality flags (gaps, halts, crossed quotes), checksum, and schema (`TBBO`).
3. **Tier 3 — Deduplicated Derived Engine Cache (`.brain-cache/` v2):**
   - **Critical Fix:** Currently `.brain-cache/*.json` (`~8–17 MB`/day) **duplicates every bar's entire `footprint` array** and verbose repeated fields that already live in Tier 2 bars!
   - Removing duplicate inline `footprint` arrays from `.brain-cache` frames (resolving footprints on demand by `sessionDate + barIndex` from Tier 2) + storing `.brain-cache/YYYY-MM-DD.cache.json.zst` shrinks `.brain-cache` from **`~1.1–1.4 GB` down to `~60–95 MB` for the entire 6 months** (~`0.5–0.7 MB`/day compressed) — saving **>`1.0 GB` of Windows SSD space** losslessly!

### 5.2 Projected Total Disk Budget (Full 6-Month `160`-File Expansion)

| Component | Old Naive Design (Extrapolated) | Proposed Hydrogen H2–H4 Design | Savings |
|---|---|---|---|
| Raw Archive (`.dbn.zst`) | `1,300 MB` | `1,300 MB` *(user download, untouched)* | — |
| Range-40 Bars + Footprints (135 sessions) | `~220–270 MB` (`NQ-*-local-bars.json`) | **`~30–40 MB`** (`.bars.json.zst` + catalog) | **~`85%`** |
| Trade-BBO Quotes / `.ofbbo` (135 sessions) | *(not supported / omitted)* | **`~15–25 MB`** (dedup `.ofbbo.zst`) | New capability |
| Derived Brain Cache (135 sessions) | `~1,100–1,400 MB` (`.brain-cache/*.json`) | **`~65–95 MB`** (dedup `.cache.json.zst`) | **~`93%`** |
| Signal Reports & Index | `~150 MB` | **`~45–70 MB`** (compact + gzip/zstd archive) | **~`60%`** |
| **Derived Overhead Total (excl. raw `.dbn.zst`)** | **~`1,500–1,800 MB`** | **~`155–230 MB`** | **~`1.3–1.6 GB` saved** |

### 5.3 Bounded RAM Execution Architecture (H2 & H5)
1. **Strict LRU Eviction (`nq-brain-server.cjs`):** Replace unbounded `sessionMemCache` (`line 66`) and `labSessionMemCache` (`line 2383`) with byte-budgeted LRU caches (e.g., max **`8–12` sessions** or **`<= 256 MB`** configurable ceiling via `BRAIN_MAX_CACHE_MB`), auto-evicting oldest parsed sessions.
2. **Streaming Cross-File Batch Ingestion (H3):** Process the `160` `.dbn.zst` files in chronological order (`2026-06-11` → `2026-12-11`), keeping **only the single active `Range40VolumetricBuilder` CME session** in RAM, flushing each finished CME session (`17:00 NY` close) straight to compressed Tier 2 disk and freeing memory immediately (`< 60 MB` steady heap during a 160-file batch!).
3. **Sliding-Window C# Engine Recalculation (H4):** Keep `BrainStandaloneHost.exe --worker` running with a sliding **`5–10` session warm-up window** when batch-computing the 135 sessions, discarding bar detail from sessions older than the warm-up horizon so C# worker RAM stays constant (`< 250 MB`).
4. **Out-of-Core Streaming Combination Lab (H5):** In `nq-combination-engine.cjs`, extract compact typed feature bitsets & trigger vectors session-by-session (`Uint32Array` / `Float64Array`), discard raw bar/footprint objects immediately after per-session feature extraction, and accumulate `13x14` SL/TP trade-outcome statistics incrementally across 135 days (`< 300 MB` peak RAM instead of multi-GB object graphs).
