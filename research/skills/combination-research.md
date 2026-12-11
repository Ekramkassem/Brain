---
name: combination-research
title: BRAIN Signal Combination & Optimization Discipline
description: Workflow for cataloging signal keys, discovering multi-signal confluences, polling async combination jobs, and comparing OOS stability.
category: quant
version: 1.1.0
workloads:
  - quant_research
modes:
  - combinations
  - optimize
tags:
  - combinations
  - confluence
  - optimization
  - async-jobs
dependencies:
  - brain-mcp-tools
  - signal-and-combo-lab
sources:
  - nq-combination-engine.cjs
  - mcp/tools.cjs
priority: 92
tokenBudget: 400
author: BRAIN Studio
license: Internal
---
# BRAIN Signal Combination & Optimization Skill

When discovering multi-signal confluences or optimizing parameters:

1. **Catalog first**: Call `brain_get_signal_catalog` to inspect exact signal keys (`sigKey`) before constructing `signals` arrays or custom strategies. Do not guess signal key names.
2. **Async job workflow**: `brain_discover_signal_combinations` and `brain_optimize_strategy` run asynchronously when large search spaces are requested. If a tool returns a `jobId` with status `queued`/`running`, monitor it via `brain_get_job_status` (the runtime also polls automatically) and never hallucinate results before completion.
3. **Confluence logic**: Combine orthogonal signal families — e.g., **Context/Regime** (`R:TREND`, `T:BUY`) + **Order-Flow Effort/Absorption** (`ABSORPTION↑`, `STOP↑`) + **Momentum/Divergence** (`BULL★`, `STACK↑`) — rather than stacking redundant signals from the same indicator.
4. **Compare objectively**: Use `brain_compare_results` to rank candidate strategies side-by-side by OOS profit factor, expectancy, drawdown-adjusted return (`netPts / maxDdPts`), and trade count.
