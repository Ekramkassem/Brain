# `brain-mcp` Tool Catalog

All 17 tools exposed by `brain-mcp` (server name: `brain-mcp`, version: `1.0.0`).
Every tool returns compact JSON in `content[0].text` and identical structured JSON in `structuredContent`.

---

## Tool Summary

| Tool | BRAIN Backend Endpoint(s) | Read-Only | Async Support | Purpose |
| :--- | :--- | :---: | :---: | :--- |
| `brain_get_status` | `GET /api/health`, `/api/live/status`, `/api/sessions` | Yes | No | Backend health, engine mode, live feed status, job queue stats |
| `brain_list_sessions` | `GET /api/sessions` | Yes | No | Paginated & filtered list of NQ 40-Range sessions |
| `brain_get_session` | `GET /api/session/:date` | Yes | No | Compact session summary (OHLC, regimes, signal/zone counts, fills) |
| `brain_get_signal_catalog` | `GET /api/lab/catalog`, `GET /api/schema` | Yes | No | Discover 21 triggers, 43 contexts, 9 zones, SL/TP grids & indicator schema |
| `brain_inspect_bar` | `POST /api/lab/inspect-bar`, `GET /api/session/:date` | Yes | No | Bar DNA (active triggers/contexts/zones) + footprint POC/imbalances |
| `brain_analyze_orderflow` | `GET /api/session/:date` | Yes | No | Windowed order-flow aggregation (delta, CVD divergence, tape drive, extremes) |
| `brain_get_chart_data` | `GET /api/session/:date`, `POST /api/chart/signals` | Yes | No | Paginated/strided OHLCV+delta+CVD bars & optional custom chart signals |
| `brain_run_backtest` | `POST /api/lab/detail`, `POST /api/lab/matrix` | Yes | Yes | Backtest catalog combo, matrix scan, or PF portfolio + IS/OOS & friction |
| `brain_test_custom_strategy` | `POST /api/lab/custom-test` | Yes | Yes | Test custom trigger/include/exclude/BE%/ReverseSL hypothesis + IS/OOS & friction |
| `brain_discover_signal_combinations` | `POST /api/lab/discover`, `POST /api/lab/matrix` | Yes | Yes | Discover multi-signal combinations (`recommend`, `random`, `matrix`) |
| `brain_optimize_strategy` | `POST /api/lab/optimize-addons`, `POST /api/lab/custom-test` | Yes | Yes | Optimize context/zone add-ons and SL/TP + BE%/ReverseSL risk rules |
| `brain_compare_results` | `POST /api/lab/detail`, `POST /api/lab/custom-test`, job cache | Yes | No | Side-by-side ranking of 2–8 strategies or completed async jobIds |
| `brain_get_research_report` | `GET /api/signallab`, `/api/reports/list`, `/api/sessions` | Yes | No | Compact Signal Lab overview, exported report inventory, paginated signal samples |
| `brain_export_report` | `POST /api/reports/export` | No (`confirm: true`) | No | Export per-session & master signal CSVs (dry-run unless `confirm: true`) |
| `brain_get_databento_status` | Local `nq-databento-tbbo.cjs` + `GET /api/sessions` | Yes | No | Local TBBO/DBN importer readiness & Databento session count (no paid downloads) |
| `brain_get_job_status` | Internal `ResearchJobManager` | Yes | — | Poll status or fetch result of an async job (or list recent jobs) |
| `brain_cancel_job` | Internal `ResearchJobManager` | No | — | Cancel a queued or running async job |

---

## Quantitative Analytics Included in Backtest Tools

`brain_run_backtest` (`detail` / `portfolio`), `brain_test_custom_strategy`, `brain_optimize_strategy`, and `brain_compare_results` compute deterministic analytics strictly from BRAIN's real `tradesList` and `dayBreakdown`:

- **Core Metrics (`quant.summary`)**: `trades`, `tp`, `sl`, `be`, `timeout`, `winRatePct`, `targetHitRatePct`, `profitFactor`, `expectancyPts`, `expectancyUsd` ($20/pt NQ), `netPts`, `netUsd`, `maxDdPts`, `maxDdUsd`, `avgWinPts`, `avgLossPts`, `payoffRatio`, `returnToDd`, `sqn`.
- **Commission & Slippage (`quant.frictionAdjusted`)**: BRAIN's `nq-combination-engine.cjs` deducts a built-in `0.25 pt` (`$5.00`/RT) fee per trade. Passing `extraSlippageTicks` and/or `commissionPerRoundTurnUsd > 5.0` recalculates net PnL, PF, expectancy, and max drawdown across every trade without modifying BRAIN formulas.
- **In-Sample vs Out-of-Sample (`quant.split`)**: Splits trades by BRAIN's chronological 70% `Train` / 30% `Val` session dates (`trainDays`, `valDays`, `inSample`, `outOfSample`).
- **Overfitting & Look-Ahead Diagnostics (`quant.diagnostics`)**:
  - `sampleAdequacy`: `insufficient` (`<30`), `moderate` (`30–99`), `robust` (`>=100`).
  - `topDayConcentration`: Detects if one session accounts for `>55%` of total net points.
  - `flags`: `SMALL_SAMPLE`, `LOW_OOS_SAMPLE`, `OOS_DEGRADATION`, `OOS_DECAY`, `SINGLE_DAY_CONCENTRATION`, `MULTIPLE_TESTING_RISK`, `FRICTION_FRAGILE`.
  - `lookAheadNotes`: Explicit methodological caveats (40R bar-close fills, stop-first intra-bar tie-breaking, post-hoc session split).

---

## Explicitly Unsupported / Restricted Capabilities

1. **Live Order Placement & Broker Mutations**: Not exposed (`liveOrderExecutionEnabled: false`). `/api/live/connect` and `/api/live/disconnect` are intentionally excluded.
2. **Paid Remote Databento Downloads**: Not supported. BRAIN only converts local `.csv`/`.dbn` files already on disk via `POST /api/import/databento`; MCP does not execute paid downloads or expose `DATABENTO_API_KEY`.
3. **Destructive Preset/Cache Overwrites**: `/api/recalculate` with `persistCache: true` and `/api/presets` writes are not exposed to prevent unattended corruption of historical caches.
4. **Full Raw Session Exports**: Raw multi-thousand-bar JSON blobs are intentionally blocked from tool outputs to preserve 32K-context LLM stability.
