---
name: backtest-and-optimization-engine
title: BRAIN Backtesting & Parameter Optimization Engine
description: Exact SL/TP grid resolution, commission/breakeven/reverse-SL mechanics, chronological IS/OOS splits, and intra-bar tie-breaking caveats.
category: project
version: 1.0.0
workloads:
  - quant_research
  - interactive_coding
  - dev_assist
modes:
  - backtest
  - optimize
  - dev_assist
tags:
  - backtest
  - optimization
  - stop-grid
  - target-grid
  - slippage
dependencies:
  - brain-architecture
sources:
  - nq-combination-engine.cjs
  - mcp/quant.cjs
priority: 88
tokenBudget: 480
author: BRAIN Studio
license: Internal
---
# Backtesting & Optimization Engine Mechanics

1. **Deterministic SL/TP Parameter Space (`nq-combination-engine.cjs`)**:
   - `STOP_GRID`: `[4, 6, 8, 10, 12, 14, 16, 19, 22, 26, 30, 35, 40]` NQ points (13 levels).
   - `TARGET_GRID`: `[4, 6, 8, 10, 12, 15, 19, 22, 26, 30, 35, 40, 45, 50]` NQ points (14 levels; `13 × 14 = 182` grid evaluations).
   - Built-in base fee: `FEE_PTS = 0.25` pts per round-trip ($5.00/contract at $20/pt); `mcp/quant.cjs` additionally evaluates sensitivity under custom `commissionPts` & `slippagePts`.
2. **Execution Semantics & Caveats**:
   - **Conservative Intra-Bar Tie-Breaking**: When scanning OHLC within a single 40-Range bar, stop-loss hit is checked before take-profit if both prices lie inside the same bar range (conservative bias).
   - **Breakeven (`bePct`)**: Moves stop to entry (+ fee offset) once favorable excursion reaches `bePct`% of target.
   - **Reverse on Stop (`reverseOnStop`)**: Flips direction on stopped trades (increases trade count and exposure; audit carefully for whipsaw in chop regimes).
   - **Horizons**: Optional time/bar horizon exit (`5m`, `15m`, `30m`, or `none`).
3. **Train / Val Split**: Chronological **70% In-Sample (`Train`) / 30% Out-of-Sample (`Val`)** split prevents future-bar contamination across sessions.
4. **Optimizer Discipline**: Never select parameter peaks in isolation; check neighboring SL/TP cells (`topSlTpGrid`) to confirm a broad stability plateau rather than an isolated sharp spike.
