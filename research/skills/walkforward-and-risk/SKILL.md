---
name: walkforward-and-risk
title: Walk-Forward Validation, Overfitting Audits & Risk Management
description: Multi-window walk-forward validation, NQ expectancy/drawdown math, breakeven/reverse-SL risk impacts, and statistical hypothesis grading.
category: quant
version: 1.0.0
workloads:
  - quant_research
modes:
  - backtest
  - optimize
  - compare
  - report
tags:
  - walk-forward
  - risk-management
  - drawdown
  - expectancy
  - hypothesis-testing
dependencies:
  - quant-rigor
  - backtest-and-optimization-engine
sources:
  - nq-combination-engine.cjs
  - mcp/quant.cjs
priority: 87
tokenBudget: 430
author: BRAIN Studio
license: Internal
---
# Walk-Forward Validation & Risk Management

1. **Beyond Single Splits — Walk-Forward Methodology**:
   - Use chronological multi-session consistency alongside the built-in 70%/30% `Train`/`Val` split: confirm profit factor stability across early, middle, and recent sessions rather than one outlier trend day (`SINGLE_DAY_CONCENTRATION` > 55%).
   - When optimizing SL/TP parameters, apply Deflated / Multiple-Testing skepticism (`MULTIPLE_TESTING_RISK`): scanning 182 SL×TP pairs across 1,500 combos will produce lucky false positives by chance unless verified out-of-sample.
2. **NQ Risk & Expectancy Math (`$20/pt`, `$5/tick`)**:
   - Evaluate **Expectancy per trade** (`netPts / trades`) relative to average friction (`0.50`–`0.75` pts all-in round-trip): edges below `+0.60 pts/trade` carry high `FRICTION_FRAGILE` risk.
   - Measure **Return-to-Max-Drawdown** (`netPts / maxDdPts`) and worst losing streak before sizing up.
3. **`bePct` (Breakeven) & `reverseOnStop` Trade-Offs**:
   - Aggressive `bePct` tightens drawdown in chop but frequently cuts winning trend runners prematurely.
   - `reverseOnStop` doubles transaction fees on whipsaws; audit base un-reversed expectancy separately before enabling stop reversals.
