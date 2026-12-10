# OrderFlow Brain Studio — Complete Project Documentation

**Workspace:** `C:\Users\YOSIF\Documents\Default Project\NT8 BRAIN\New folder (9)`  
**Last Updated:** 2026-12-10  
**Purpose:** Standalone NinjaTrader 8 OrderFlow Context Brain (`OrderFlowContextBrain.cs`, `smartDeepEffortsNQ.cs`, `CVDDivergencePro.cs`, `AtasHvnProfileNT8.cs`, `AtasHeavyAbsorptionNT8.cs`) running outside NinjaTrader on Windows with a full interactive NinjaTrader-style 40-Range Volumetric Footprint charting platform, live NT8 Bridge streaming, Signal Lab, Combination Lab, Risk Management Engine, and Custom Chart Signal Creator.

---

## Part 1 — Previous Work (Before Handoff: YOSIF & Prior Sessions)

*Summarized from `Brain-Handoff.md` and `CONTINUE-HERE.md` (2026-12-09).*

### 1.1 Original Goal & Core C# Host
- Compile and run the original NinjaTrader 8 C# indicators **unchanged** outside NinjaTrader on `.NET 8` (`net8.0-windows`) inside `BrainStandaloneHost`:
  - `OrderFlowContextBrain.cs`
  - `smartDeepEffortsNQ.cs`
  - `AtasHvnProfileNT8.cs`
  - `AtasHeavyAbsorptionNT8.cs`
- Provide NinjaTrader lifecycle & rendering shims (`BrainStandaloneHost/Shims/NinjaTraderShims.cs`, `SharpDXShims.cs`) covering `OnStateChange`, `OnMarketData`, `OnBarUpdate`, `OnMarketDepth`, `OnRender`, `Series`, `Volumetric`, and session/BBO state.
- Build 40-Range Volumetric bars from raw NinjaTrader tick exports (`Last.txt`, `Bid.txt`, `Ask.txt` — ~1 GB total across 7 sessions: `2026-11-25`, `11-26`, `11-27`, `11-30`, `12-01`, `12-02`, `12-03`) via `RawTickRangeBuilder.cs`.
- Orchestrate multi-session runs via `nq-run-standalone.cjs`, generating the replay & Signal Lab JS bundles (`nq-local-replay-view-data.js` ~153.8 MB, `nq-replay-signals-data.js`, `nq-multiday-combinations-data.js`, etc.).

### 1.2 Verified Handoff Milestones (2026-12-09)
- **Clean Release Build:** `dotnet build BrainStandaloneHost/BrainStandaloneHost.csproj -c Release --no-restore` — `0` warnings, `0` errors.
- **Byte-for-Byte Determinism:** Two independent full 7-session rebuilds (`FINAL_RUN1`: 620.84s, `FINAL_RUN2`: 446.12s) produced **100% identical SHA-256 hashes** across all 7 generated JS bundles.
- **Native NT8 `_research.csv` Parity (`nq-test-native-nt8-parity.cjs`):**
  - `2026-11-26`: **94/94 (100%)**
  - `2026-11-30`: **233/233 (100%)**
  - `2026-12-01`: **123/123 (100%)**
  - `2026-12-03`: **132/132 (100%)**
  - `2026-12-02`: **108/108** OHLC/Regime/Structure/TapeFast/POC/VWAP; **107/108** Vol/Delta/Signal/Agreement
  - `2026-11-27`: **319/319 (100%)** OHLC/Vol/Delta/Structure/TapeFast/POC/VWAP; **314/319** Agreement
  - `2026-11-25`: **7,156/7,159** matched (localized `+3` bar delta in a single 45-second feed-discrepancy window `18:35:22–18:36:10` Cairo)
- **Handoff Defects Resolved:**
  1. Fixed `traceId` reattachment on `fills` and `deferredFills` (`0` undefined, `0` cross-session, `0` duplicates).
  2. Unified generator ownership under `nq-run-standalone.cjs` (`BrainStandaloneHost.exe`).
  3. Made raw tick paths portable (`$env:USERPROFILE\Downloads\...`) and added fast synchronous quote merging.
  4. Fixed embedded BBO trade-side classification in `RawTickRangeBuilder.cs` (fixing Vol/Delta parity on `2026-11-27` and `2026-12-02`).
- **Remaining Open Notes from Handoff:**
  - Level 2-only outputs (`DrawLiveDepthShading`, `DrawDomChanges`, `Iceberg`, `HeatmapWallAbsorb`, `HeatmapWallPull`) require `.ofdepth` files (not present in the L1 historical exports).

---

## Part 2 — Everything Built & Fixed Since Handoff

### 2.1 Standalone Desktop App & Server Architecture
- **`nq-brain-server.cjs` (Port `4190`):** High-performance local HTTP + SSE server serving the interactive UI, managing per-session `.brain-cache/<date>.json` files, executing live C# recalculations (`/api/recalculate`), and running the multi-day combination engine.
- **`BrainStudioApp`:** Lightweight standalone desktop wrapper (replacing heavy browser tabs) launched via `Open Brain Studio.cmd`.

### 2.2 Live Data, NinjaTrader 8 Bridge & Auto-Save
- **NT8 Live Bridge (`127.0.0.1:4191`):** Streams live ticks, 40-Range bars, and optional L2 DOM directly from NinjaTrader 8 into `OrderFlow Brain Studio`.
- **Live vs Backtest Mode:** Dedicated mode switcher in the top bar with **L2 DOM ON/OFF** toggle.
- **Gapless 40-Range Candles & Non-Repainting Signals:** Fixed fast-market candle gaps, removed noisy white text spam, added right-side chart margin before the DOM rail, and locked live signals so they do not repaint.
- **Auto-Save Live Sessions & Signal CSV Reports:**
  - `persistLiveSessionsToDisk()` merges live bars chronologically by `epochMs` and invalidates stale `.brain-cache/<date>.json` when bar counts grow.
  - Auto-exports session signal reports (`reports/sessions/<date>-signals.csv`/`.json`) and `reports/all-signals-master.csv`.

### 2.3 Real C# `CVDDivergencePro` Integration & 9-Day Cache Rebuild
- **Compiled `cvdd.cs` (`CVDDivergencePro.cs`)** inside `BrainStandaloneHost` with `SharpDXShims.cs` & `NinjaTraderShims.cs` support.
- **CVD Sub-Panel (`app/chart.js`):**
  - Renders C# CVD candlesticks, divergence lines, anchor dots, labels, and price-chart dots.
  - Independent right Y-axis zoom/drag/double-click reset, draggable panel splitter, and `⚙` / `×` header buttons.
  - **Crosshair & Hover Tooltip:** Crosshair lines extend into the CVD sub-panel with synchronized CVD axis tag and a floating **Candle Delta & CVD O/H/L/C Tooltip** on hover.
  - **Visible Wicks & Auto CVD Pattern Recognition:** Crisp `1.5px` wicks plus automatic detection of `ENG▲`/`ENG▼` (Engulfing), `HAM▲`/`PIN▼` (Hammer/Pin), `DOJI`, and `SURGE▲`/`SURGE▼` (3-Bar Surge) with `0ms` live properties (`ShowAutoPatterns`, `PatternWickRatio`, `PatternMinDelta`).
- **Full 9-Day `CVDDivergencePro` Rebuild:** Rebuilt all 7 older `.brain-cache/*.json` sessions (`2026-11-25`..`2026-12-03`) through the C# engine with `persistCache: true` so `CVD Div`, `CVD Abs`, and `CVD Sweep` span all 9+ days (`2026-11-25` through `2026-12-10`).

### 2.4 NinjaTrader-Style Charting UX & Controls
- **Configured Indicators Manager (`#propsDrawer`):**
  - `+ Add Indicator / Signal...`, `👁` show/hide, `✕` remove, and full property inspector for `OrderFlowContextBrain` (147 props), `CVDDivergencePro` (28 props), and individual **Custom Chart Signals**.
  - All visual properties update the chart at `0ms` without re-running C#.
- **Filled Zone Fix:** Filled zones stop extending forward while preserving their historical box on the chart.
- **`💾 Save Default` (`ofb_savedWorkspace_v1`):** Persists chart style, layers, configured indicators, L2 state, panel heights, and indicator property edits across refreshes and session switches.
- **TradingView-Style `📅 Go To` (`Alt + G`):** Jump instantly to any session date and Cairo time (with 1-click presets: `09:00`, `15:30 Pre-NY`, `16:30 NY Open`, `18:00`, `21:00`).
- **Synced Chart Signal Jump Bar (`#selJumpType`, `⏮` / `⏭`):** Clicking any trade in **Signal Lab** or **Combination Lab** automatically switches the jump bar to `🧪 <Combo Name> (<k>/<N>)` so `⏮` / `⏭` steps through every trade of that combo across all dates (and Lab trade brackets always render even when `Show Agreement Signal` is OFF).

### 2.5 Unified Signal Lab (`nq-combination-engine.cjs` & `app/lab.js`)
- **1,500 Deduplicated Combos × 182 SL/TP Grid (`273,000` Backtests):**
  - 13 Stops `[4, 6, 8, 10, 12, 14, 16, 19, 22, 26, 30, 35, 40]` × 14 Targets `[4, 6, 8, 10, 12, 15, 19, 22, 26, 30, 35, 40, 45, 50]`.
  - O(1) precomputed exit paths + `matrixRowsCache` + `filteredRowsCache` (`6–79ms` search/filter/pagination).
- **PF-Threshold Portfolio Pooling (`Pool by Profit Factor`):**
  - Supports `Min PF`, `Min Trades / Combo`, `Selected Period` vs `Merge Pre-NY + NY`, `Unified SL/TP` vs `Strongest Matching Combo`, and `All Qualifying Signals` vs `★ Shared Signals Only` (`Min Agreeing Groups`).
  - Qualifying Member Combinations table + `Export Pool JSON`.
- **Filters & Pagination:**
  - `Hide Losers` (checked by default), `Positive RR Only` (`Target >= Stop`), 14-column compact `Min / Max` Range Filters, and paginated **Simulated Strategy Trades** (`100` trades/page).
- **Arabic Entry Condition Explanations:** Every condition displays a clear Arabic explanation underneath (`ATOM_EXPLANATIONS`).
- **Prop-Firm Monte Carlo Simulator** & **Day-by-Day Breakdown (`Train` / `Val`)**.

### 2.6 Interactive Combination Lab (`app/combolab.js`)
- **3-Column Visual Rule Builder:**
  - **21 Triggers** (`Match ANY (OR)` / `Require ALL (AND)` / `Any Trigger`), **52 Required Conditions (INCLUDE)**, and **Forbidden Conditions (EXCLUDE / NOT)** covering Brain, DeepEffort, CVDDivergencePro, 7-Row Direction Strip, Profile Shapes, Market Structure, Tape, Delta, Volume, EMA20, and Zones.
- **Bar DNA Reverse-Engineer:** Click **`🧬 Analyze Bar in Combination Lab`** or **Double-Click any candle on the Chart** to inspect all active rules/conditions on that bar and turn them into a backtested combo in 1 click.
- **Discovery & Templates:** `🚀 Suggest Best Add-On`, `🎲 Generate Random`, `✨ Smart Picks`, Starter Templates (`Sniper Absorption`, `CVD Reversal`, `Strip Consensus`, `Fade Exhaustion`), and full-state **My Saved** combos.

### 2.7 Risk Management & Chart Signal Creator
- **Breakeven at X% of Target (`BE%`):** Moves SL to entry once price reaches `BE%` of TP (`0` = Off).
- **Reverse Signal on Stop-Out (`↺ Reverse SL`):** On a stop-loss 40-Range close-through, places an opposite limit order at the opposite side of the original signal candle.
- **Auto Risk Management Comparison:** Automatically compares `Base`, `BE @ 50%/70%/85%/90% TP`, `↺ Reverse SL`, and `BE + ↺ Reverse` on every Combination Lab run.
- **Chart Signal Creator (`✨ Plot on Chart` / `✨ Signals`):**
  - Plot any combo on live & historical charts as an individual entry in `CONFIGURED INDICATORS` with custom label, 8 shapes or custom emoji (`🎯`, `⚡`, `🔥`), bull/bear/text colors, size, vertical offset, glow beam, candle glow, auto SL/TP bracket, and live audio chime.
  - When 1+ Custom Chart Signals are enabled, the top **Trades / WR% / Net** bar and **Trade Ledger** calculate directly from those active custom signals.

---

## Part 3 — Key Files & Run Commands

| File | Role |
| :--- | :--- |
| `BrainStandaloneHost/BrainStandaloneHost.csproj` | .NET 8 C# engine host (`OrderFlowContextBrain.cs`, `smartDeepEffortsNQ.cs`, `CVDDivergencePro.cs`, `AtasHvnProfileNT8.cs`, `AtasHeavyAbsorptionNT8.cs`) |
| `nq-brain-server.cjs` | Local HTTP/SSE server (`127.0.0.1:4190`) + NT8 Live Bridge (`127.0.0.1:4191`) |
| `nq-combination-engine.cjs` | Multi-day combinatorial backtest engine, PF pooling, risk management (`BE%`, `↺ Reverse SL`), and live chart signal evaluator |
| `app/index.html` & `app/styles.css` | NinjaTrader-style UI shell, modals (`Go To`, `Chart Signal Creator`), Signal Lab, Combination Lab, Trade Ledger, Data Importer |
| `app/chart.js` | Interactive 40-Range Footprint, CVD sub-panel, crosshair/Delta tooltip, custom signal renderer, and trade brackets |
| `app/app.js` | Main UI controller, Configured Indicators drawer, workspace persistence, Live/Backtest sync, and `Go To` navigation |
| `app/lab.js` | Signal Lab controller (273K matrix, PF pooling, 14-column filters, Monte Carlo, trades pagination) |
| `app/combolab.js` | Combination Lab controller (rule builder, Bar DNA, add-on optimizer, randomizer, smart picks, saved combos) |

### Build & Run Commands
```powershell
# Build C# Engine Host (after any C# shim/host change)
dotnet build BrainStandaloneHost/BrainStandaloneHost.csproj -c Release --no-restore

# Start OrderFlow Brain Studio Server (http://127.0.0.1:4190)
node nq-brain-server.cjs
```
