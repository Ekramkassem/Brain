# OrderFlow Brain Studio — Complete Project Documentation

**Workspace:** Windows Desktop (`NT8 BRAIN\New folder (9)`) & Google AI Studio Web Workspace (`f0b4f3e7-d84d-4d75-9fd2-97c66734b55e`)  
**Last Updated:** 2026-12-11  
**Purpose:** Standalone NinjaTrader 8 OrderFlow Context Brain (`OrderFlowContextBrain.cs`, `smartDeepEffortsNQ.cs`, `CVDDivergencePro.cs`, `AtasHvnProfileNT8.cs`, `AtasHeavyAbsorptionNT8.cs`) running outside NinjaTrader on Windows (with a synchronized Linux/cloud JS fallback engine), paired with an interactive 40-Range Volumetric Footprint & Bookmap-style L2 Heatmap chart, Multi-Timeframe Profiles, Signal Lab, Combination Lab, Risk Management Engine, Chart Signal Creator, **BRAIN MCP Server (`brain-mcp`)**, and **AI Research Agent Workspace**.

> **For Continuing AI Engineers:**  
> - **Part 1** describes the original baseline project imported into Google AI Studio (through `2026-12-10`).  
> - **Part 2** documents **everything added, refactored, and verified since import (`2026-12-10` → `2026-12-11`)**.  
> - **Part 3** lists the full file/module architecture, environment configuration, API surface, and test commands.  
> - **Part 4** records known operational caveats and the upcoming **Next Roadmap** (Native Agent Runtimes / ACP + Intelligent Model Router) so the next AI knows what is already implemented vs. what is planned next.

---

## Part 1 — Original Project Before AI Studio Import (Baseline State)

*Summarized from `Brain-Handoff.md`, `CONTINUE-HERE.md` (2026-12-09), and the initial 2026-12-10 workspace snapshot.*

### 1.1 Core Standalone C# Engine & Raw Tick Pipeline
- **Unchanged NT8 Indicator Host (`BrainStandaloneHost` on `net8.0-windows`):** Compiled `OrderFlowContextBrain.cs`, `smartDeepEffortsNQ.cs`, `AtasHvnProfileNT8.cs`, `AtasHeavyAbsorptionNT8.cs`, and `CVDDivergencePro.cs` outside NinjaTrader using custom shims (`BrainStandaloneHost/Shims/NinjaTraderShims.cs`, `SharpDXShims.cs`) covering `OnStateChange`, `OnMarketData`, `OnBarUpdate`, `OnMarketDepth`, `OnRender`, `Series<T>`, `Volumetric`, and BBO state.
- **40-Range Tick Builder (`RawTickRangeBuilder.cs` & `nq-run-standalone.cjs`):** Constructed 40-Range Volumetric bars from raw NinjaTrader tick exports (`Last.txt`, `Bid.txt`, `Ask.txt`, ~1 GB across 7 baseline sessions: `2026-11-25`, `11-26`, `11-27`, `11-30`, `12-01`, `12-02`, `12-03`) and Databento TBBO (`nq-databento-tbbo.cjs`).
- **Baseline Parity & Determinism (2026-12-09):**
  - Clean `dotnet build BrainStandaloneHost/BrainStandaloneHost.csproj -c Release --no-restore` (`0` warnings / `0` errors).
  - Byte-for-byte deterministic SHA-256 outputs across two independent 7-session rebuilds (`nq-local-replay-view-data.js`, `nq-replay-signals-data.js`, `nq-multiday-combinations-data.js`, etc.).
  - Native NT8 `_research.csv` parity (`nq-test-native-nt8-parity.cjs`): 100% match on `2026-11-26`, `11-30`, `12-01`, `12-03`; 107/108 on `12-02`; 319/319 OHLC/Vol/Delta on `11-27`; 7,156/7,159 on `11-25` (+3 bar delta in `18:35:22–18:36:10` Cairo).
  - Historical `.Last.txt` exports only contained L1 data, so historical L2 outputs required live captures or `.ofdepth` files.

### 1.2 Baseline Server & Desktop UI (2026-12-10 Import State)
- **`nq-brain-server.cjs` + `BrainStudioApp`:** HTTP + SSE server serving the UI (`app/`), per-session `.brain-cache/<date>.json`, C# recalculation (`/api/recalculate`), NT8 Live Bridge (`127.0.0.1:4191`), and multi-day auto-saved reports (`reports/sessions/<date>-signals.csv`/`.json`).
- **Volumetric Footprint & CVD Sub-Panel (`app/chart.js`, `app/app.js`):** Interactive 40-Range chart with `CVDDivergencePro` candlestick sub-panel, crosshair + delta tooltip, `Go To` (`Alt+G`), Configured Indicators drawer (`#propsDrawer` reflecting C# properties), `Save Default` workspace persistence (`ofb_savedWorkspace_v1`), and Bar Replay controls.
- **Unified Signal Lab (`nq-combination-engine.cjs`, `app/lab.js`):** `1,500` deduplicated combos × `182` SL/TP grid (`273,000` backtests) with `matrixRowsCache`, PF-threshold Portfolio Pooling (`Pool by Profit Factor`), 14-column range filters, paginated trades, Arabic condition explanations, Prop-Firm Monte Carlo simulator, and `Train`/`Val` breakdown.
- **Combination Lab & Chart Signal Creator (`app/combolab.js`):** 3-column rule builder (`21` Triggers, `52` Include conditions, Exclude filters), Bar DNA reverse-engineer (double-click candle), `Suggest Best Add-On`, Risk Management (`BE%` at target, `↺ Reverse SL`), and **Chart Signal Creator** (`Plot on Chart`).
- **Cloud / AI Studio Proxy (`app/apibase.js`):** `?api=<tunnel-url>` routing `/api/*` and SSE to a local Windows PC over Cloudflare Tunnel.

---

## Part 2 — Everything Built & Modified Since Import (`2026-12-10` → `2026-12-11`)

### 2.1 Pure-JS Fallback Engine (`nq-js-engine-fallback.cjs`)
- Enables the backend to run full bar recalculation, indicator schema parsing, and multi-session analytics in Linux/cloud environments (like AI Studio containers) where `BrainStandaloneHost.exe` (`net8.0-windows`) cannot execute natively, while seamlessly delegating to `BrainStandaloneHost.exe` on Windows.
- Reuses existing JS port modules (`nq-brain-tape.cjs`, `nq-brain-heavy-absorption.cjs`, `nq-brain-session-phase.cjs`, `nq-brain-entry-reasons.cjs`, `nq-brain-market-structure.cjs`, `nq-brain-bar-inputs.cjs`, `nq-brain-regime.cjs`, `nq-deep-effort-*.cjs`, `nq-brain-context-zones.cjs`, `nq-brain-agreement.cjs`) plus `getSchemaFromCSharp()` regex property reflection from `OrderFlowContextBrain.cs` and `CVDDivergencePro.cs`.

### 2.2 Bookmap / Flowsurface-Style L2 & Footprint Heatmap Overhaul (`app/chart.js`, `app/index.html`, `app/app.js`, `app/styles.css`)
- **Resolved Inconsistency & Saturation Artifacts:** Fixed historical L2 orderbook dropouts and abnormal per-candle over-saturation by implementing continuous per-price heatmap persistence/carry-forward, temporal decay smoothing, and proper historical tick-level normalization.
- **256-Entry Smooth LUT Color Ramps (`_buildHeatmapLUT`):** Added `Bookmap`, `Grayscale`, `Inferno` (thermal), `Ice-Gold`, and `Bull/Bear` palettes.
- **Scale Memory & Noise Filtering:**
  - `Auto (Adaptive)` (`P96` percentile + geometric mean hybrid) vs `Fixed NQ Cts` ceiling (`hmUpperCutoff`) so sudden spoof walls do not wash out resting liquidity.
  - Lower Cutoff noise floor (`hmLowerCutoffPct`), Gamma/Contrast exponent (`hmContrast`), Opacity (`fpHeatmapOpacity`), and Flowsurface-style NQ Tick Grouping (`Auto`, `0.25`, `0.50`, `1.00`).
  - **NQ Quick Presets** (`NQ RTH`, `NQ ETH`, `Auto P96`, `Whales`) in a dedicated `#heatmapMenu` toolbar dropdown (`app/index.html`) persisted in `localStorage` (`ofb_fpHeatmap_v1`) and exposed in the `Ctrl+K` command palette.

### 2.3 Non-Overlapping Signal Stacker, Futuristic Signal Prints & Color-Coded Tape Drives (`app/chart.js`)
- **Vertical Collision-Free Signal Stacker:** Replaced overlapping per-candle labels with a 3-tier vertical stacking layout (`Tier 1 glyphs → Tier 2 compact chips → Tier 3 flagship ★ Agreement & Deferred callouts`, shared with Custom Chart Signals), guaranteeing signals on high-activity candles adapt vertically without colliding.
- **Modernized Compact Signal Prints:** Replaced oversized legacy rounded pills with sleek, compact, high-contrast vector badges and crisp typography.
- **Multi-Color Speed of Tape Drive Classification (`_classifyTapeDrive`):** Differentiated tape speed plumes & edge velocity filaments by underlying order-flow drive polarity/character (aggressive buying, aggressive selling, absorption/stall, sweep drive) instead of rendering uniform monochrome glows.

### 2.4 BRAIN MCP Server — `brain-mcp` (`mcp/` — Phase 1)
A production-grade Model Context Protocol server under `mcp/` built with `@modelcontextprotocol/sdk` (`^1.32.2`) and `zod` (`^3.25.0`), backed strictly by the existing BRAIN engine (zero duplicated or fabricated indicator math).

- **Dual Transports:**
  - **Local STDIO** (`npm run mcp`, default) — clean stdout reserved strictly for MCP JSON-RPC; ideal for OpenCode and internal agent runtimes.
  - **Streamable HTTP** (`npm run mcp:http`, `127.0.0.1:4195/mcp` + `/health`) — localhost-only by default; remote binding requires `BRAIN_MCP_ALLOW_REMOTE=true` AND a `>=24`-char `BRAIN_MCP_AUTH_TOKEN` (timing-safe Bearer auth + Origin checks).
- **17 Registered MCP Tools (`mcp/tools.cjs`, documented in `mcp/TOOLS.md`):**
  1. `brain_get_status`
  2. `brain_list_sessions`
  3. `brain_get_session`
  4. `brain_get_signal_catalog`
  5. `brain_inspect_bar`
  6. `brain_analyze_orderflow`
  7. `brain_get_chart_data`
  8. `brain_run_backtest`
  9. `brain_test_custom_strategy`
  10. `brain_discover_signal_combinations`
  11. `brain_optimize_strategy`
  12. `brain_compare_results`
  13. `brain_get_research_report`
  14. `brain_export_report` *(confirmation-gated: requires `confirm: true`, returns dry-run preview otherwise)*
  15. `brain_get_databento_status` *(read-only, never triggers paid downloads or exposes keys)*
  16. `brain_get_job_status`
  17. `brain_cancel_job`
- **Quantitative Research Rigor (`mcp/quant.cjs`):**
  - Chronological In-Sample (`Train`, 70%) vs Out-of-Sample (`Val`, 30%) metrics.
  - Extra slippage ticks & round-turn commission sensitivity modeling (`$20/pt` NQ multiplier on top of BRAIN's built-in `0.25 pt` friction).
  - Automatic flags for overfitting (`IS/OOS` divergence), single-day profit concentration, multiple-testing grid bias, low sample size, friction fragility, and look-ahead risks.
- **32K-Context LLM Optimization:** Concise schemas, strict pagination, bounded async job queue (`mcp/jobs.cjs`, `BRAIN_MCP_MAX_CONCURRENT_JOBS=2`), and a hard `24,000`-character response budget (`BRAIN_MCP_MAX_RESPONSE_CHARS`).
- **Verification:** `npm run test:mcp` (`mcp/test/brain-mcp.test.cjs` — **3/3 tests passing**: config guardrails, all 17 tools + quant checks + async jobs over STDIO, and Bearer-protected Streamable HTTP).

### 2.5 BRAIN AI Research Workspace, Native Agent Runtimes & Intelligent Model Router (`research/`, `app/research.js`)
Full server-side AI research runtime and workspace integrated directly into OrderFlow Brain Studio — **Google Colab is NOT required** (migrated cleanly to local Ollama / free API tiers / authorized native CLIs):

- **AI Research Workspace Tab (`app/research.js`, `app/index.html`, `app/styles.css`):**
  - **7 Quant Research Modes + Interactive Coding Mode:** `OrderFlow` (Chart & Order-Flow Analysis), `Patterns` (Historical Pattern Discovery), `Combinations` (Signal Combination Research), `Backtest` (Strategy Backtesting), `Optimize` (Strategy Optimization), `Report` (Research Report Generation), `Compare` (Compare Historical Experiments), and `dev_assist` (**Coding & Engine Assist** — separated under `interactive_coding` workload).
  - **5-Tab Inspector Drawer:** `Results` (clickable Chart Highlights & Backtest Cards), `Memory` (Hypotheses & Searchable Experiment History), `Reports` (Persistent Markdown Reports), `Router` (Routing Policy Controls, Health/Daily Cost Telemetry, Live Tool Benchmark, Plan Inspector & 15-Preset Provider Editor), and `Runtimes` (Native Agent Runtime Status, Paused Checkpoints & 17 `brain-mcp` Tools).
  - **Resumable Step Checkpoints (`research/memory.cjs`):** Multi-step research runs persist incremental step checkpoints in `.brain-research/checkpoints.json`; interrupted or cancelled runs display a resume banner and resume cleanly via `POST /api/research/runs/:runId/resume`.
  - **Chart <-> AI Research Bridge (`window.brainResearchBridge.highlightOnChart`):** Clicking any bar or trade reference inside AI Research switches to the Chart tab, loads the session, zooms to the target bar, and renders glowing `AI · <label>` chart beacons (`app/chart.js`).
- **Reusable ACP Client & Native Agent Runtimes (`research/acp-client.cjs`, `research/runtimes.cjs`):**
  - **`AcpClient`:** Production newline-delimited JSON-RPC 2.0 STDIO transport (`spawn(..., { shell: false })`) supporting `initialize`, `authenticate`, `session/new`, `session/load`, `session/set_config_option`, `session/set_model`, streaming `session/update` notifications, `session/cancel`, and sanitized child environments (strips `.vault.key` and API key env vars by default).
  - **Strict Role-Based Sandboxing & Workload Separation:** `agentRole: 'research'` sets `fs: false, terminal: false` and auto-rejects filesystem/shell escalations in `session/request_permission`. `agentRole: 'coding'` confines optional workspace fs access strictly to `cwd` and blocks `.brain-research`, `.vault.key`, `providers.json`, `.env`, and `.codex/auth.json`.
  - **Authorized Official Subscription Runtimes Only (Zero cookie scraping / client spoofing):**
    - **OpenAI Codex CLI (`codex app-server`):** Uses official `codex login` / SIWC session (`reasoningEffort: low|medium|high|xhigh`, MCP `brain-mcp` attached) scoped by default to `interactive_coding` / `dev_assist`.
    - **Google Antigravity ACP (`agy acp`):** Uses official `agy` Sign in with Google (`thinkingLevel: low|medium|high`) scoped by default to `interactive_coding` / `dev_assist`.
    - **OpenCode (`opencode acp`), Claude Agent (`claude-agent-acp`), and Custom Local ACP Agents** supported with auto-detection, cross-platform binary lookup (`where.exe` / `which` + Windows AppData/npm paths), and install/login diagnostics (`GET /api/research/runtimes`, `POST /api/research/runtimes/probe`).
- **Intelligent Model Router & 15-Preset Encrypted Vault (`research/router.cjs`, `research/vault.cjs`, `research/providers.cjs`):**
  - **6 Routing Policies:** `free_first`, `subscription_first`, `quality_first`, `speed_first`, `cost_optimized`, and `manual` — persisted in `.brain-research/router-state.json`.
  - **Zero Silent Metered Spend:** Metered paid APIs (`metered_paid`) are strictly excluded from automatic routing and failover unless **both** global `allowPaidFallback` and per-provider `paidFallbackApproved` are explicitly enabled by the user.
  - **Resilience & Observability:** HTTP `429`/network/server error classification with exponential cooldown backoff (`POST /api/research/router/cooldown/clear`), automatic safe failover emitting `router_decision` and `fallback` SSE events, daily request/USD cost budgets, transparent `selectPlan()` rankings/exclusions (`POST /api/research/router/plan`), and live tool-calling benchmarks (`POST /api/research/router/benchmark`, `toolCallScore` 0–100).
  - **15 Built-in Provider Presets (`PROVIDER_PRESETS`):** Ollama, LM Studio, llama.cpp, vLLM, Groq, Cerebras, OpenRouter, Google Gemini API (`gemini-4-hydrogen`), OpenAI API, Anthropic Claude API, OpenAI Codex CLI, Google Antigravity ACP, OpenCode ACP, Claude Agent ACP, and Custom Local ACP. Secrets remain AES-256-GCM encrypted in `.brain-research/providers.json`.
- **Verification:** `npm run test:research` (**5/5 passing**) and `npm run test:router` (**5/5 passing**).

### 2.6 Multi-Timeframe Concurrent Volume & Delta Profiles + BRAIN Scoring
Extended both engines (C# + JS fallback), server serialization, and the HTML5 chart canvas to compute, score, and render multiple profile timeframes simultaneously:

- **Concurrent Timeframes & NY-Time Bucketing (`OrderFlowContextBrain.cs`, `nq-js-engine-fallback.cjs`, `app/chart.js`):**
  - Intraday periodic buckets (`15m`, `30m`, `1h`, `4h`) aligned in `America/New_York` Eastern Time.
  - Session split & composite buckets: CME **`ETH`** (`18:00–09:29 ET`), **`RTH`** (`09:30–16:59 ET`), and full **`SESSION`** (`18:00–16:59 ET`).
  - Exact 70% Value Area expansion (`ComputeBucketVa` / `computeMtfBucketVa`) computing `POC`, `VAH`, `VAL`, `totalVolume`, `netDelta`, and per-tick `rows`.
  - **Causal Virgin POC (`vPOC`) Tracking (`mtfVpocs`):** Archives each closed bucket's POC and tracks exact causal mitigation (`filledBar` set on the exact bar price touches the level — zero look-ahead).
- **Direct Integration into `OrderFlowContextBrain` Signal Scoring:**
  - `EvaluateMultiTfProfileScoring` checks proximity (`MultiTfProximityTicks`, default `8`) and directional hold/rejection against developing buckets, latest closed buckets, and unfilled `vPOC`s across configured `MultiTfScoringTimeframes` (`30m,1h,4h,ETH,RTH`).
  - Contributes `ContextZones.ProfilePoc / ProfileVah / ProfileVal` into `DeepEffortsEngine`, exposes per-bar `mtfContext: { bullHits, bearHits, scoreDelta }`, and adds `MultiTfVoteWeight` (default `1`) into `EvaluateAgreementSignal` when MTF levels align with signal direction.
  - Guarded by NinjaScript properties (`EnableMultiTfProfiles`, `ShowMultiTfProfiles`, `MultiTfTimeframes`, `SessionProfileSplitMode`, `UseMultiTfProfileScoring`, `MultiTfProximityTicks`, `MultiTfScoringTimeframes`, `MultiTfVoteWeight`), automatically editable in `#propsDrawer` and `/api/recalculate`.
- **Dual-Zone Canvas Renderer & Toolbar UI (`app/chart.js`, `app/index.html`, `app/app.js`, `app/styles.css`):**
  - **Inline Zone:** Periodic profiles (`15m`, `30m`, `1h`, `4h`) and `ETH`/`RTH` blocks render anchored at each period's start bar (Volume + Delta histograms capped cleanly to period span), stacked by timeframe z-order (`4h → ETH → RTH → 1h → 30m → 15m`), with distinct per-TF colors + explicit monospace tags (`15m POC`, `1h vPOC 25482.50`, `RTH VAH`) and vertical anti-overlap label placement.
  - **Right-Rail Composite Dock:** Composite `SESSION` profile renders in a dedicated right rail beside the DOM ladder / price axis with `SESS POC`, Value Area shading, and net delta readout (`SESS Δ`).
  - **Bar Replay Clipping & Legacy Fallback:** In replay mode, `chart.js` clips MTF profiles and Virgin POC fills strictly at `replayIndex`; for legacy cached sessions lacking precomputed `mtfProfiles`, `chart.js` synthesizes visual MTF profiles client-side from bar footprints.
  - **New `#btnProfilesMenu` Toolbar Dropdown & HUD Sync:** Per-TF toggles, `ETH / RTH Split` vs `Full Session` mode, Vol/Δ/POC/VA/vPOC toggles, Opacity & Inline Width sliders, Tick Grouping (`Auto / 0.25 / 0.50 / 1.00`), live `Include MTF Levels in BRAIN Scoring` toggle, Chart Legend **MTF Profiles** row, and OHLC HUD `MTF` confluence hits.
  - **Backward Compatibility:** Legacy `session.profiles` remains intact for older views, Signal Lab, and MCP tools.
- **Verification:** `npm run test:mtf` (`test/mtf-profiles.test.cjs` — **5/5 tests passing**), live `/api/recalculate` confirmed returning `mtfProfiles`, `mtfVpocs`, and `frames[].mtfContext`.

---

## Part 3 — Current Architecture, Endpoints & Commands

### 3.1 Key Files & Directories
| Path | Role |
| :--- | :--- |
| `OrderFlowContextBrain.cs` | Core C# NT8 indicator (includes Multi-TF Profiles, `vPOC` tracking, `EvaluateMultiTfProfileScoring`, Agreement vote bonus, and SharpDX MTF rendering). |
| `BrainStandaloneHost/Program.cs` | `.NET 8` (`net8.0-windows`) standalone C# host runner + reflection JSON exporter (extracts `profiles`, `mtfProfiles`, `mtfVpocs`, `mtfContext`, `markers`, `zones`, `hvn`, `cvdCandles`). |
| `nq-brain-server.cjs` | Main HTTP + SSE backend (`PORT`/`BRAIN_PORT`, default `3000`, `4190` in desktop launcher) + NT8 Live Bridge (`127.0.0.1:4191`) + mounts `/api/research/*`. |
| `nq-js-engine-fallback.cjs` | Pure-JS fallback engine with `getSchemaFromCSharp()` and full MTF Profile + BRAIN scoring parity for Linux/cloud execution. |
| `nq-combination-engine.cjs` | Multi-day combinatorial backtester (`273K` grid), PF pooling, `BE%` & `↺ Reverse SL` risk rules, custom signal matcher. |
| `app/index.html`, `app/styles.css` | Multi-tab UI (`Chart`, `Signal Lab`, `Combination Lab`, `AI Research`, `Trade Ledger`, `Data Importer`), `#heatmapMenu`, `#profilesMenu`, `#layersMenu`, `#propsDrawer`. |
| `app/chart.js` | HTML5 canvas renderer: 40R Footprint, Bookmap/Flowsurface 256-LUT L2 Heatmap, 3-tier vertical signal stacker, multi-color Speed of Tape plumes, dual-zone MTF Profiles, CVD sub-panel, AI Research beacons. |
| `app/app.js`, `app/lab.js`, `app/combolab.js`, `app/drawings.js` | UI controllers, workspace persistence (`localStorage`), Signal Lab, Combination Lab, drawing tools. |
| `app/research.js` | AI Research workspace tab (SSE streaming chat, routing mode selector, 5-tab inspector, router telemetry & benchmark UI, native runtime scanner, resumable checkpoints, chart highlighting). |
| `app/apibase.js` | `?api=<tunnel-url>` dynamic API base rewriter for AI Studio <-> PC Cloudflare Tunnel workflows. |
| `mcp/` | `brain-mcp` Model Context Protocol server (`index.cjs`, `server.cjs`, `tools.cjs`, `quant.cjs`, `jobs.cjs`, `brain-client.cjs`, `config.cjs`, `test/brain-mcp.test.cjs`). See [`mcp/README.md`](mcp/README.md) & [`mcp/TOOLS.md`](mcp/TOOLS.md). |
| `research/` | Multi-runtime AI Research runtime (`acp-client.cjs`, `runtimes.cjs`, `router.cjs`, `agent.cjs`, `mcp-bridge.cjs`, `providers.cjs`, `vault.cjs`, `memory.cjs`, `skills-loader.cjs`, `routes.cjs`, `skills/*.md`, `test/research-agent.test.cjs`, `test/runtimes-router.test.cjs`). See [`research/README.md`](research/README.md). |
| `test/mtf-profiles.test.cjs` | Automated tests for MTF NY-time bucketing, 70% Value Area math, causal vPOC mitigation, BRAIN scoring parity, and C# property schema. |

### 3.2 REST & SSE API Summary
- **Core & Live (`/api/*` in `nq-brain-server.cjs`):** `/api/health`, `/api/live/status`, `/api/live/stream` (SSE `barEngineDelta` incl. `mtfProfiles` & `mtfVpocs`), `/api/live/test-gateway`, `/api/live/connect`, `/api/live/disconnect`, `/api/live/l2`, `/api/schema`, `/api/sessions`, `/api/session/:date`, `/api/recalculate`, `/api/presets` (GET/POST), `/api/signallab`, `/api/lab/matrix`, `/api/lab/detail`, `/api/lab/catalog`, `/api/chart/signals`, `/api/lab/custom-test`, `/api/lab/discover`, `/api/lab/inspect-bar`, `/api/lab/optimize-addons`, `/api/reports/list`, `/api/reports/export`, `/api/import/databento`, `/api/import/nt8`.
- **AI Research (`/api/research/*` in `research/routes.cjs`):** `/status`, `/tools`, `/skills`, `/providers`, `/providers/active`, `/providers/test`, `/providers/models`, `/providers/:id` (DELETE), `/runtimes` (GET), `/runtimes/probe` (POST), `/router/config` (GET/POST), `/router/stats` (GET), `/router/cooldown/clear` (POST), `/router/plan` (POST), `/router/benchmark` (POST), `/checkpoints` (GET), `/checkpoints/:runId` (DELETE), `/conversations`, `/conversations/:id`, `/chat/stream` (POST SSE), `/runs/:id/resume` (POST SSE), `/runs/:id/cancel`, `/jobs`, `/jobs/:id/cancel`, `/experiments`, `/hypotheses`, `/reports`.

### 3.3 Build, Run & Verification Commands
```bash
# Install dependencies (Node.js >= 20)
npm install

# Start backend + web UI (port 3000 by default, or BRAIN_PORT=4190 on Windows desktop)
npm start

# Start standalone MCP server (STDIO for OpenCode, or authenticated Streamable HTTP on :4195)
npm run mcp
npm run mcp:http

# Syntax & Build Verification
npm run build
npm run lint

# Automated Test Suites (all verified passing)
npm run test:mtf        # 5/5 — MTF Profiles, causal vPOC, BRAIN scoring & C# schema
npm run test:mcp        # 3/3 — 17 MCP tools, quant checks, STDIO & Streamable HTTP
npm run test:research   # 5/5 — Encrypted vault, JSON tool fallback, E2E MCP agent & auth
npm run test:router     # 5/5 — ACP sandboxing, Codex/Antigravity separation, Router, 429 failover & checkpoints
```
On Windows after pulling changes to `OrderFlowContextBrain.cs` or `BrainStandaloneHost/Program.cs`, rebuild the C# host:
```powershell
dotnet build BrainStandaloneHost/BrainStandaloneHost.csproj -c Release --no-restore
```

---

## Part 4 — Verified Boundaries & Operational Notes (For Future AI Continuation)

- **Windows C# Rebuild Required:** `OrderFlowContextBrain.cs` and `BrainStandaloneHost/Program.cs` were updated with MTF Profiles and scoring; Linux container verification tested the JS fallback & server (`test:mtf` + live `/api/recalculate`). Rebuild `BrainStandaloneHost.csproj` on Windows before running `BrainStandaloneHost.exe`.
- **Workload Separation & Subscription Boundaries:** `codex` (`codex app-server`) and `antigravity` (`agy acp`) strictly default to `interactive_coding` / `dev_assist` mode via official CLI authentication — never via browser cookie extraction, unauthorized client IDs, or unofficial proxies. Google Colab is not a required dependency.
- **No Silent Paid Metering:** Metered APIs (`metered_paid`) require explicit opt-in (`allowPaidFallback` + `paidFallbackApproved`) before routing or failover can touch them.
- **Live Broker Execution & Paid Downloads Disabled:** No order execution endpoints exist in `brain-mcp` or `research/`, and `nq-databento-tbbo.cjs` processes local files only (`brain_get_databento_status` is read-only).
- **Local Secrets Untracked:** Encrypted provider keys in `.brain-research/providers.json`, `.brain-research/router-state.json`, `.brain-research/checkpoints.json`, and `.brain-cache/` are runtime-local and git-ignored (see `.env.example` for env configuration).
