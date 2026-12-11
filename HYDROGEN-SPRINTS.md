# BRAIN Studio — Hydrogen Sprint Program (H1–H8) & Neon Sprint Reservations

**Program Context:** Phases 1–3 of the Master Development Plan are **IMPLEMENTED & VERIFIED**. Original **Phase 4 (RAG)** and subsequent **Phase 5+ AI research phases** are **temporarily paused** while the platform completes the **Hydrogen Sprints (H1–H8)** to prepare BRAIN Studio for 6-month (`160`-file) Databento GLBX.MDP3 TBBO historical expansion, lossless disk/RAM optimization on constrained Windows hardware, and chartless NinjaTrader 8 live market data ingestion.

Every Hydrogen Sprint preserves:
- Existing C# indicator formulas (`OrderFlowContextBrain.cs`, `smartDeepEffortsNQ.cs`, `CVDDivergencePro.cs`, `AtasHvnProfileNT8.cs`, `AtasHeavyAbsorptionNT8.cs`)
- Zero synthetic L2 fabrication from L1/TBBO data
- `Africa/Cairo` chart/HTF & MTF profile display alignment with `America/New_York` CME Globex session calendars
- Backward compatibility for existing `7`-to-`9` session data workflows (`2026-11-25`..`2026-12-10`)

---

## Hydrogen Sprint Summary

| Sprint | Title | Status | Dependency Chain |
|---|---|---|---|
| **H1** | Historical Data Audit & Roadmap Alignment | **COMPLETE** | None |
| **H2** | Lossless Storage Compaction, Cache Eviction & Deduplication | **NEXT** | H1 |
| **H3** | 160-File Databento TBBO Batch Importer, Rollover & Data Quality | **PENDING** | H2 |
| **H4** | TBBO Engine Parity, Multi-Day Rolling Warm-up & `.ofbbo` Support | **PENDING** | H3 |
| **H5** | Scalable Multi-Month Combination Lab, Backtesting & MCP Scaling | **PENDING** | H2, H4 |
| **H6** | Historical Dataset UI, Rollover Diagnostics & Replay Inspector | **PENDING** | H3, H5 |
| **H7** | Chartless NinjaTrader 8 Live Market Data Gateway (Foundation) | **PENDING** | H2 |
| **H8** | End-to-End Integration, Memory/Disk Benchmarks & Release Verification | **PENDING** | H2–H7 |

---

## H1 — Historical Data Audit & Roadmap Alignment

- **Scope:** Full source inspection, baseline regression suite execution (`build`, `lint`, all test suites), complete Indicator & Signal Data Requirements Matrix across all schemas (`Trades`, `TBBO`, `MBP-1`, `MBP-10`, `MBO`), full Databento/storage/parity audit for the purchased `160`-file (`2026-06-11`..`2026-12-11` UTC) `GLBX.MDP3` NQ TBBO dataset, and sprint/roadmap updates.
- **Dependencies:** Existing repository state after Phases 1–3.
- **Required Implementation:** Documentation and technical architecture audit only (`HISTORICAL-DATA-REQUIREMENTS.md`, `HISTORICAL-IMPORT-AUDIT.md`, `HYDROGEN-SPRINTS.md`, `DEVELOPMENT-ROADMAP.md`, `DEVELOPMENT-STATUS.md`). **Zero source code modifications.**
- **Acceptance Criteria:** Every C# indicator, `OrderFlowContextBrain` module, `114` `AgreementRules`, `18` JS chart indicators, and `54` `IND:*` Combination Lab atoms mapped accurately; exact import bugs, disk/RAM bottlenecks, and parity differences documented with code references; baseline test suite passing.
- **Required Tests:** `npm run build`, `npm run lint`, `test:indicators`, `test:mtf`, `test:skills`, `test:router`, `test:mcp`, `test:research` (verified: **32/32 pass**).
- **Explicit Exclusions:** No code changes, no H2+ implementation, no synthetic sample generation pretending to be the missing 160-file dataset.
- **Completion Status:** **COMPLETE**

---

## H2 — Lossless Storage Compaction, Bounded Caches & Derived Deduplication

- **Scope:** Eliminate the ~`1.5–1.8 GB` plain-JSON disk bloat and multi-GB unbounded V8 `Map` OOM risk before importing 6 months of NQ data.
- **Dependencies:** H1.
- **Required Implementation:**
  1. Introduce compressed lossless Tier-2 bar storage (`.brain-store/bars/NQ-YYYYMMDD.bars.json.zst` or compact columnar binary via Node built-in `zlib.createZstdCompress` / `createZstdDecompress`) with transparent backward-compatible read fallback for existing `NQ-*-local-bars.json`.
  2. Introduce deduplicated `.brain-cache/YYYY-MM-DD.cache.json.zst` (v2 cache format): strip redundant inline `footprint` arrays from `.brain-cache` frames and resolve footprints dynamically by `barIndex` from Tier-2 bar files when requested by UI/AI endpoints.
  3. Add a centralized compressed quote/BBO store (`.brain-store/quotes/NQ-YYYYMMDD.bbo.zst` storing trade-time BBO prices + sizes cleanly).
  4. Replace unbounded `sessionMemCache` (`nq-brain-server.cjs:66`) and `labSessionMemCache` (`nq-brain-server.cjs:2383`) with a byte-budgeted LRU cache (`BRAIN_MAX_CACHE_MB` default `256 MB`, max active session cap).
  5. Add a lossless migration CLI/utility that compacts existing `NQ-*-local-bars.json` & `.brain-cache/*.json` and verifies bit-for-bit bar/frame roundtrip equality.
- **Acceptance Criteria:**
  - Compressing existing 9 sessions (`2026-11-25`..`2026-12-10`) reduces `.brain-cache` + bars footprint by **>= 80%** with **zero numerical loss** across every bar OHLCV, footprint tuple, signal, and frame field.
  - RSS / V8 heap stays strictly bounded under `BRAIN_MAX_CACHE_MB` even when sequentially serving `50+` sessions.
- **Required Tests:** Lossless roundtrip equality test (`raw -> zst -> raw` bit-exact JSON equivalence), LRU eviction unit test under memory pressure, legacy `NQ-*-local-bars.json` fallback compatibility test, `build`, `lint`, and existing unit tests.
- **Explicit Exclusions:** Batch 160-file Databento parsing (H3), C# engine warmup/BBO changes (H4), Combination Lab streaming overhaul (H5).
- **Completion Status:** **PENDING (NEXT)**

---

## H3 — 160-File Databento GLBX.MDP3 TBBO Batch Importer, Rollover & Data Quality

- **Scope:** Upgrade Databento DBN ingestion (`nq-databento-tbbo.cjs` + server `/api/import/databento`) from single-file overwriting prototypes into a streaming, rollover-aware, quality-validated `160`-file batch pipeline.
- **Dependencies:** H2 (compressed Tier-2 bar + quote store & catalog).
- **Required Implementation:**
  1. **Cross-file continuous `Range40VolumetricBuilder`:** Stream `.dbn.zst` files chronologically (`2026-06-11` → `2026-12-11`), preserving forming range bars across `00:00 UTC` splits and resetting bars/sessions strictly on CME session closes (`17:00–18:00 NY`). Fix the `fs.writeFileSync` overwrite bug (`nq-databento-tbbo.cjs:486`).
  2. **Quarterly Rollover & Symbology Resolver:** Inspect DBN metadata + Databento companion `symbology.json` / `metadata.json` / `condition.json`, enforce outright `NQ` filtering (strictly exclude `MNQ` and calendar spreads `NQ*-NQ*`), and implement deterministic CME front-month roll switching across **`NQM6` → `NQU6` → `NQZ6`** using highest daily roll-window trade volume / official schedule.
  3. **TBBO BBO Size & Sub-ms Fidelity:** Extract `bid_sz_00` (`off+64`) & `ask_sz_00` (`off+68`), deduplicated inside-quote timeline (`times[]`, `bids[]`, `asks[]`, `bidSizes[]`, `askSizes[]`), and retain intra-millisecond monotonic `tickSeq`.
  4. **Data Quality & Calendar Validator:** Detect duplicate records across file boundaries, non-monotonic `ts_event`, crossed/locked quotes (`bid >= ask`), price spikes/zeros, CME daily maintenance halt (`17:00–18:00 NY`), holiday schedule gaps, and US/Cairo DST alignment boundaries (`2026-10-29` / `2026-11-01`).
  5. **Incremental Manifest & Resumable Batch CLI + API:** Track SHA-256 + mtime + ingested contracts/sessions in a persistent catalog (`data/databento-manifest.json` / SQLite index) so interrupted batches skip verified files without re-parsing.
- **Acceptance Criteria:**
  - Importing consecutive synthetic/test DBN days spanning `00:00 UTC` preserves the `18:00–23:59 NY` Globex open inside the correct CME session with zero bar loss.
  - Rollover logic seamlessly switches `NQM6 -> NQU6 -> NQZ6` without price discontinuity glitches or `MNQ` contamination.
  - Zero duplicate bars/ticks across overlapping day slices; quality report flags anomalies cleanly.
- **Required Tests:** Multi-file DBN cross-midnight unit test (synthetic DBN v2/v3 fixtures spanning `23:55 UTC`..`00:05 UTC`), rollover contract selection test (`NQM6`/`NQU6`/`NQZ6`), duplicate & crossed-quote validator test, incremental skip test.
- **Explicit Exclusions:** Full `MBP-10`/`MBO` order book reconstruction (Neon Sprints), non-TBBO live Databento API network purchases.
- **Completion Status:** **PENDING**

---

## H4 — TBBO Engine Parity, Multi-Day Rolling Warm-up & `.ofbbo` Support

- **Scope:** Align C# standalone (`BrainStandaloneHost`), JS fallback, and Databento TBBO replays so all L1/TBBO indicators operate identically across 6-month continuous runs with accurate multi-day warm-up.
- **Dependencies:** H3.
- **Required Implementation:**
  1. **Rolling Multi-Day Warm-up (`5–10` Sessions):** Extend `nq-brain-server.cjs:recalculateSessionAsync` (`line 1792`) and `BrainStandaloneHost` `--worker` mode to maintain a rolling sliding window of up to **`10`** prior sessions for `_recentSessionRanges`, `UpdateMultiTfProfiles` (`40` Virgin POCs across `SESSION`/`RTH`/`ETH`/`4h`), `priorDayLevels`, and `overnightRange`, while discarding stale sessions past the warm-up horizon to keep C#/Node RAM flat.
  2. **`.ofbbo` (`OFB1`) Sidecar Export & Replay Binding:** Emit optional `.ofbbo` trade-BBO binary sidecar streams from Tier-2 quote stores so `OrderFlowContextBrain.cs`'s `UseDatabentoReplay` activates `EvaluateExperimentalBboReversal` cleanly during TBBO runs.
  3. **Parity Alignment & Schema Flagging:** Align or parameterize sticky vs unclassified inside-spread prints between `RawTickRangeBuilder.cs` and `Range40VolumetricBuilder`; explicitly annotate every recalculated session summary and CSV output with `schema: "TBBO"`, `hasL2: false`, and `l2RulesDisabled: 24`.
  4. **Cairo / NY DST Cross-Verification:** Confirm identical Cairo `4h` & `1m/5m/15m/30m` HTF bucket assignments across `Africa/Cairo` (Node/Browser) and Windows `Egypt Standard Time` (C#/.NET) across the `Oct 29 – Nov 1, 2026` DST transition window.
- **Acceptance Criteria:**
  - Batch recalculation across consecutive sessions runs in bounded constant RAM (`<= 300 MB` C# worker + bounded Node cache) and populates historical Virgin POCs (`SESSION`/`RTH`/`ETH`/`4h`) from Day 2 onward.
  - All `24` L2-only `AgreementRules` (`0x8UL`) are consistently excluded/tagged on TBBO runs without skewing `90` L1 rules.
- **Required Tests:** Multi-day sliding-window warmup test (verifying Virgin POCs & `priorDayLevels`), `.ofbbo` reader parity test, Oct/Nov 2026 Cairo-vs-NY DST boundary test, C#/JS parity regression check.
- **Explicit Exclusions:** Synthetic L2 wall generation, live Rithmic DOM simulation, changing validated C# indicator mathematical formulas.
- **Completion Status:** **PENDING**

---

## H5 — Scalable Multi-Month Combination Lab, Backtesting & BRAIN MCP Scaling

- **Scope:** Enable `nq-combination-engine.cjs`, backtesting grids, signal reports (`reports/all-signals-master.csv`), and BRAIN MCP tools (`mcp/`) to analyze `130–140` trading sessions (`~6` months) quickly and within constrained RAM.
- **Dependencies:** H2, H4.
- **Required Implementation:**
  1. **Out-of-Core Streaming Combination Engine (`nq-combination-engine.cjs`):** Stream sessions sequentially through compact typed trigger/context bitsets (`Uint32Array`) + compressed quote references (`outcomes()`/`score()`), dropping raw bar/frame payloads immediately after per-session scoring so `MAX_COMBOS` + `54` `IND:*` + Core BRAIN atoms scale linearly over `135+` days without V8 heap spikes.
  2. **TBBO-Aware Filtering:** Automatically mask/tag the `24` `Known L2 target` rule sets as unavailable when running on `hasL2: false` datasets (`TBBO`), preventing misleading `0-trade` rank pollution.
  3. **Incremental `reports/all-signals-master.csv` & Compact Signal Index:** Replace full full-rewrite rebuilds with indexed per-session updates and lazy-paged queries for BRAIN MCP (`get_session_signals`, `run_backtest`, `discover_signal_combinations`, etc.).
  4. **Configurable Chronological IS/OOS Split Ranges:** Support date-range windowing (e.g., 4 months Train / 1 month Validation / 1 month Holdout) directly in Combination Lab & MCP calls.
- **Acceptance Criteria:**
  - Multi-month simulation across simulated `135`-session workloads completes cleanly with peak Node RSS under **`512 MB`**.
  - MCP tools respond inside timeouts with accurate pagination and date-range filtering.
- **Required Tests:** Synthetic 135-session streaming memory benchmark & correctness test comparing streaming vs in-memory results on existing 9 sessions (must match `100%`), `test:mcp`, `test:indicators`.
- **Explicit Exclusions:** Phase 6 Bayesian/genetic search, Phase 7 purged multi-fold walk-forward, Phase 8 ML training.
- **Completion Status:** **PENDING**

---

## H6 — Historical Dataset Management UI, Rollover Diagnostics & Replay Inspector

- **Scope:** Expose safe, responsive controls in the web UI (`app/`) for managing multi-month Databento imports, viewing coverage/quality/rollover gaps, and navigating `135+` historical sessions without freezing the browser.
- **Dependencies:** H3, H5.
- **Required Implementation:**
  1. **Data Manager / Historical Catalog Drawer:** Display registered sessions, schema badge (`TBBO` / `L1` / `NT8 Live`), active contract (`NQM6`/`NQU6`/`NQZ6`), quality warnings (gaps/halts/rollover dates), disk usage breakdown, and non-blocking Databento folder batch import progress (read-only status + local Windows path import trigger — **no paid Databento API network triggers**).
  2. **Scalable Multi-Month Session Picker & Calendar Heatmap:** Group sessions by Year/Month & Roll Contract instead of dumping 160 flat tabs; fetch session metadata cleanly without loading bars until selected.
  3. **L2-Unavailable Clarity Badges:** Show explicit `"TBBO (L1 Only — 90/114 rules active; DOM/LIQ live-only)"` indicators in Signal/Combination Lab & Replay HUD when viewing TBBO sessions.
- **Acceptance Criteria:** Browser remains responsive (`< 150 MB` tab memory) with 135+ cataloged sessions; zero placeholder buttons; chart & existing theme preserved cleanly.
- **Required Tests:** UI state/API contract tests for catalog grouping, date filtering, L2 badge visibility, `build`, `lint`.
- **Explicit Exclusions:** Phase 4 Knowledge Base UI, Phase 12 full CPU/RAM telemetry dashboard, Phase 13 AI Research multi-panel redesign.
- **Completion Status:** **PENDING**

---

## H7 — Chartless NinjaTrader 8 Market Data Gateway (Foundation)

- **Scope:** Implement the lightweight chartless NinjaTrader 8 AddOn gateway foundation (Control Center only — no open charts, no chart indicators, no chart rendering required) while keeping `BrainStudioLiveBridge.cs` (`127.0.0.1:4191`) intact as a fallback.
- **Dependencies:** H2 (quote/bar normalization schema).
- **Required Implementation:**
  1. **Chartless NT8 AddOn (`BrainChartlessGatewayAddOn.cs`):** Use official NinjaTrader 8 AddOn `MarketData` (`Subscription` / `OnMarketData`) and `MarketDepth` (`OnMarketDepth`) APIs bound directly from NT8 Control Center to authorized Rithmic instruments (multi-symbol support via config).
  2. **Non-Blocking Callback & Bounded Queue:** Ensure NT8 `MarketData` / `MarketDepth` callbacks strictly enqueue compact struct records into a `Channel` / bounded ring buffer on the AddOn background thread — zero synchronous disk/JSON/network I/O on NT8 market data callbacks.
  3. **Clean NDJSON / Local Socket Framing (Foundation Transport):** Stream raw trades, inside BBO quotes, and live L2 depth updates cleanly into `nq-brain-server.cjs`'s `4191` ingestion listener with `seq`, `exchEpochMs`/`Ticks`, and `recvTicks` stamps, keeping all indicator calculations inside BRAIN.
  4. **Fallback Preservation:** Keep `BrainStudioLiveBridge.cs` untouched and selectable so existing chart-hosted NinjaScript users suffer zero disruption.
- **Acceptance Criteria:**
  - Compiles cleanly against NinjaTrader 8 / .NET targets with zero chart dependencies; Node ingestion listener handles both legacy `BrainStudioLiveBridge` and chartless AddOn payloads cleanly with automated test simulation.
  - Real Windows NT8 + Rithmic runtime execution flagged explicitly as Windows-host pending verification unless executed directly on the user's Windows NT8 instance.
- **Required Tests:** Simulated AddOn payload ingestion & sequence/backpressure tests in Node (`4191` mock client), reconnection resilience test, `build`, `lint`. *(Real NT8 Control Center & Rithmic runtime flagged as Windows hardware verification.)*
- **Explicit Exclusions:** Binary IPC benchmarking (Named Pipes vs Binary TCP vs Shared Memory/Mmap), lock-free zero-allocation binary serialization, high-rate sequence recovery, and sub-millisecond production latency benchmarking (**all reserved explicitly for Neon Sprints**).
- **Completion Status:** **PENDING**

---

## H8 — Hydrogen Integration, Memory/Disk Verification & Milestone Handoff

- **Scope:** Run full cross-sprint integration verification, disk/RAM stress tests across simulated multi-month loads, update all project documentation (`DEVELOPMENT-STATUS.md`, `PROJECT-DOCUMENTATION.md`, `research/skills/databento-data-interpretation/`), and re-verify readiness to resume Phase 4 (RAG).
- **Dependencies:** H2–H7.
- **Required Implementation:**
  1. End-to-end automated verification harness testing Tier-2 compression, multi-file DBN rollover import, C# warmup + `.ofbbo`, Combination Lab 135-day streaming memory bounds, UI catalog APIs, and chartless gateway payload pipeline.
  2. Record measured container benchmark metrics (never invent Windows hardware or live NT8 metrics; explicitly list pending Windows-host validations for the user's real 160-file `.dbn.zst` directory and NT8 Control Center).
- **Acceptance Criteria:** Zero regressions across all existing suites (`test:indicators`, `test:mtf`, `test:skills`, `test:router`, `test:mcp`, `test:research`) plus all new Hydrogen H2–H7 tests passing. Ready to unpause Phase 4.
- **Required Tests:** Full `build`, `lint`, and all unit + integration + memory/disk budget test suites.
- **Explicit Exclusions:** Everything reserved for Neon Sprints or paused Phases 4–14.
- **Completion Status:** **PENDING**

---

## Neon Sprint Reservations (Post-Hydrogen / Advanced Infrastructure Track)

To keep Hydrogen H1–H8 focused, testable, and low-risk on constrained hardware, the following high-complexity low-latency & full-L2 capabilities from Master Roadmap Phases 10–12 are **explicitly reserved for the Neon Sprint series** (never partially faked or prematurely injected into Hydrogen):

1. **Neon N1 — High-Performance Binary IPC Transport Benchmarking:**
   - Benchmark **Named Pipes** vs **Binary TCP** vs **Shared Memory / Memory-Mapped Ring Buffers** on Windows between the Chartless NT8 Gateway and BRAIN's C#/Node ingestion engine; select transport strictly by measured latency & CPU overhead.
2. **Neon N2 — Concurrent Lock-Free Event Queues & Binary Serialization:**
   - Compact zero-allocation binary wire framing (replacing JSON transport used in H7), bounded lock-free MPSC/SPSC queues, explicit backpressure policies (trade preservation vs depth coalescing).
3. **Neon N3 — Reliable Message Sequence Tracking & Gap Recovery:**
   - Per-channel monotonic sequence numbers, dropped-event counters, automated L2 book resynchronization state machine on reconnect/gap.
4. **Neon N4 — Full Historical Level 2 Order Book Reconstruction:**
   - Support future Databento **`MBP-10`** and **`MBO`** purchases: full price-level/order-by-order book state machine, `.ofdepth` (`OFD1`) streaming generation, historical `Known L2 target` (`24/114` rules), `WallMemory` SpoofPull, and `Iceberg` replay parity.
5. **Neon N5 — Final Chartless NinjaTrader Gateway Production Hardening:**
   - Automated watchdog, Windows service/tray integration, Rithmic disconnect/reconnect hardening, minimal-allocation hot paths.
6. **Neon N6 — Real Windows Hardware Latency & Stress Verification:**
   - Live recorded replay benchmarking on the user's Windows PC + NinjaTrader Control Center + Rithmic feed capturing real **p50 / p95 / p99 ingestion, calculation, and end-to-end latency**, CPU, and RAM profiles.
