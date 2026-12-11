---
name: report-writing
title: Quantitative Research Report Formatting
description: Institutional structure and export workflow for BRAIN quantitative research reports backed strictly by verified tool outputs.
category: report
version: 1.1.0
workloads:
  - quant_research
modes:
  - report
  - compare
tags:
  - report
  - documentation
  - comparison
dependencies:
  - quant-rigor
  - brain-mcp-tools
sources:
  - research/agent.cjs
  - mcp/tools.cjs
priority: 88
tokenBudget: 360
author: BRAIN Studio
license: Internal
---
# BRAIN Quantitative Research Report Skill

When generating a formal research report or comparing historical experiments:

1. **Structured institutional layout**:
   - **Executive Summary** (verdict: Promising / Needs Validation / Rejected + key OOS metrics)
   - **Hypothesis & Signal Logic** (exact signal keys, stop/target, filters, cost assumptions)
   - **Performance Table** (Trades, Win %, PF, Expectancy, Net Pts, Max DD, IS vs OOS Net Pts)
   - **Order-Flow & Regime Anatomy** (specific session dates & bar indices illustrating winning vs losing setups)
   - **Risk & Overfitting Audit** (sample size, OOS degradation, look-ahead checks, regime sensitivity)
   - **Recommended Next Experiments** (concrete, testable follow-up hypotheses)
2. **Use `brain_get_research_report` / `brain_export_report`** when exporting saved BRAIN backtest runs, and cite prior experiments from memory when comparing progress over time. Remember `brain_export_report` requires `confirm: true`.
3. **Keep tables compact and scannable** for 32K context efficiency.
