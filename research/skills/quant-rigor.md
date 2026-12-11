---
name: quant-rigor
title: Institutional Quantitative Rigor & Anti-Overfitting
description: Non-negotiable quantitative guardrails for execution costs, sample adequacy, IS/OOS validation, concentration, and look-ahead bias prevention.
category: quant
version: 1.1.0
workloads:
  - quant_research
modes:
  - patterns
  - combinations
  - backtest
  - optimize
  - report
  - compare
tags:
  - quant-rigor
  - overfitting
  - oos
  - lookahead
  - slippage
  - hypothesis-testing
dependencies:
  - backtest-and-optimization-engine
sources:
  - mcp/quant.cjs
  - nq-combination-engine.cjs
priority: 96
tokenBudget: 460
author: BRAIN Studio
license: Internal
---
# BRAIN Quantitative Rigor & Anti-Overfitting Skill

Follow strict institutional quantitative research discipline on every backtest, custom strategy test, or optimization:

1. **Zero fabrication**: Every win rate, profit factor (PF), expectancy, net points, max drawdown (Max DD), and IS/OOS split MUST come verbatim from `brain_run_backtest`, `brain_test_custom_strategy`, `brain_discover_signal_combinations`, or `brain_optimize_strategy`.
2. **Always account for NQ friction**: `nq-combination-engine.cjs` deducts `FEE_PTS = 0.25` pts ($5/RT) per trade natively, and `mcp/quant.cjs` models additional `commissionPts` & `slippagePts` at `$20/pt` NQ multiplier. Flag edges that collapse when extra slippage (`>= 0.25` pts) is applied (`FRICTION_FRAGILE`).
3. **Sample size & concentration discipline**:
   - `< 30` total trades (`SMALL_SAMPLE`) or `< 10` OOS trades (`LOW_OOS_SAMPLE`) is statistically underpowered; reject live confidence.
   - Flag `SINGLE_DAY_CONCENTRATION` whenever a single session contributes `> 55%` of total net profit.
   - Flag `MULTIPLE_TESTING_RISK` when scanning wide SL/TP or multi-atom grids (e.g., `13x14 = 182` grid or `MAX_COMBOS = 1500`) without out-of-sample stability.
4. **In-Sample vs Out-of-Sample (IS/OOS)**: Check the chronological 70%/30% `Train`/`Val` split. Flag high overfitting risk (`OOS_DEGRADATION` / `OOS_DECAY`) when OOS net points turn negative or OOS expectancy drops sharply below IS.
5. **Look-ahead bias prevention**: Verify causal bar-close trigger timing (`evalSigIds`, `TouchBar` after grace bars, causal `vPOC`) and never train or evaluate across mixed chronological shuffles.
6. **Safety**: Never recommend live auto-execution; BRAIN AI Research is strictly an offline/analytical research environment.
