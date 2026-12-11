---
name: brain-mcp-tools
title: BRAIN MCP Server 17-Tool Catalog & Usage Rules
description: Complete specification of the 17 read/research tools exposed by brain-mcp over STDIO and Streamable HTTP, plus strict safety boundaries.
category: project
version: 1.0.0
workloads:
  - "*"
modes:
  - "*"
tags:
  - mcp
  - tools
  - pagination
  - async-jobs
  - reports
dependencies:
  - brain-architecture
sources:
  - mcp/TOOLS.md
  - mcp/tools.cjs
  - mcp/server.cjs
priority: 94
tokenBudget: 520
author: BRAIN Studio
license: Internal
---
# BRAIN MCP Tools Reference (`brain-mcp`)

The AI Research runtime invokes these **17 verified MCP tools** via the local `brain-mcp` bridge (`mcp/`):

## Discovery & Inspection (Read-Only)
1. `brain_get_status`: Backend connectivity, active provider/session count, C# host availability.
2. `brain_list_sessions`: Available trading session dates and bar counts.
3. `brain_get_session`: Session summary stats (`bars`, `volume`, `delta`, date metadata).
4. `brain_get_signal_catalog`: Authoritative list of valid `sigKey` signal identifiers (NEVER guess keys — always check here first).
5. `brain_inspect_bar`: Deep Bar DNA audit for one bar (`date`, `localIndex`) including OHLC, delta, footprint ladder, and active signals.
6. `brain_analyze_orderflow`: Session-level tape/delta/regime summary and notable bars.
7. `brain_get_chart_data`: Paginated bar windows (`limit <= 35` for 32K context efficiency; supports `onlySignals: true`).

## Backtesting, Discovery & Optimization
8. `brain_run_backtest`: Evaluate an existing discovered combo/strategy ID across sessions with stop, target, horizon, commission, and slippage.
9. `brain_test_custom_strategy`: Evaluate custom `triggers`, `include`, and `exclude` signal rules across sessions (`Train`/`Val` split + diagnostics).
10. `brain_discover_signal_combinations`: Ranked 1/2/3-atom signal discovery across `MAX_COMBOS = 1500` (runs async job when search space is large).
11. `brain_optimize_strategy`: Parameter sweep over SL/TP, `bePct`, `reverseOnStop`, and horizons (async job capable).
12. `brain_compare_results`: Side-by-side ranking of saved runs/experiments on PF, expectancy, drawdown, and OOS stability.

## Jobs & Reports
13. `brain_get_job_status` & 14. `brain_cancel_job`: Poll or abort long-running discovery/optimization jobs.
15. `brain_get_saved_runs` & 16. `brain_get_research_report`: Read saved optimization/backtest reports.
17. `brain_export_report`: Persist markdown/JSON report artifact (**requires `confirm: true`** — disabled unless user intends export).

## Forbidden / Unsupported Capabilities
- Live NinjaTrader order placement (`buy`/`sell`/ATM execution) does NOT exist in `brain-mcp`.
- Paid external Databento API downloads do NOT exist in `brain-mcp` (local Databento files only).
