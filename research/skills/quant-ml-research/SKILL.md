---
name: quant-ml-research
title: Quantitative ML Experiment Framing for Order Flow
description: Analytical guardrails for formulating leakage-free tabular/sequence order-flow ML hypotheses (regime classification, feature hygiene, purged splits).
category: quant
version: 1.0.0
workloads:
  - quant_research
modes:
  - patterns
  - combinations
  - report
tags:
  - machine-learning
  - feature-engineering
  - data-leakage
  - regime-classification
  - calibration
dependencies:
  - quant-rigor
  - orderflow-context
sources:
  - Brain-Output-Inventory.md
  - nq-combination-engine.cjs
priority: 74
tokenBudget: 390
author: BRAIN Studio
license: Internal
---
# Quantitative ML Research Framing (Advisory Guidance)

> Note: Phase 3 provides analytical ML research methodology only; no automated ML training engine exists yet in `brain-mcp`. Ground all live backtests in `brain_run_backtest` / `brain_test_custom_strategy`.

When designing or critiquing order-flow machine learning hypotheses for NQ 40-Range data:

1. **Target Definition Before Features**:
   - Prefer fixed triple-barrier / SL-TP outcomes matching BRAIN's execution semantics (stop-checked-first conservative rule, net of `>= 0.50` pts friction) over naive next-bar direction.
2. **Zero Leakage Feature Discipline**:
   - Exclude future-mitigated properties (`TouchBar`, post-hoc swing labels before confirmation delay `SwingStrength`, full-session `POC/VAH/VAL` prior to session close) unless tracked causally bar-by-bar (`vPOC`, expanding session VA, running MTF profile).
3. **Chronological Purged Validation**:
   - Never apply random K-Fold shuffling across intraday NQ bars; use chronological **purged & embargoed walk-forward splits** across distinct Globex session dates (`sessionDateOf`).
4. **Simplicity & Calibration**:
   - Benchmark non-linear trees/sequence models against interpretable 2- or 3-atom logical rules from `nq-combination-engine.cjs` on out-of-sample Expectancy, Profit Factor, and Max Drawdown.
