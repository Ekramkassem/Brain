---
name: signal-and-combo-lab
title: Signal Lab & Combination Engine Architecture
description: Internal mechanics of Signal Lab (C#/JS parameter reflection) and Combination Lab (1/2/3-atom evaluation, Portfolio Pooling, Bar DNA).
category: project
version: 1.0.0
workloads:
  - quant_research
  - interactive_coding
  - dev_assist
modes:
  - combinations
  - optimize
  - dev_assist
tags:
  - signal-lab
  - combo-lab
  - portfolio-pool
  - bar-dna
  - atoms
dependencies:
  - brain-architecture
sources:
  - nq-combination-engine.cjs
  - app/lab.js
  - app/combolab.js
priority: 82
tokenBudget: 440
author: BRAIN Studio
license: Internal
---
# Signal Lab & Combination Lab Architecture

1. **Signal Lab (`app/lab.js`)**:
   - Dynamically renders C# indicator properties scraped via `getSchemaFromCSharp()`.
   - Supports side-by-side preset tuning and re-evaluation via either `BrainStandaloneHost` (Windows) or `nq-js-engine-fallback.cjs`.
2. **Combination Engine (`nq-combination-engine.cjs`)**:
   - Generates deduplicated **1-, 2-, and 3-atom logical combinations** (`evalSigIds`), capped at `MAX_COMBOS = 1500` sorted combos.
   - Maps human-readable signal anatomy descriptions via `ATOM_EXPLANATIONS`.
   - Applies Africa/Cairo session alignment (`16:30 Cairo = 09:30 NY RTH open`) when filtering intraday session windows (`PRE-NY` vs `NY`).
3. **Portfolio Pooling & Bar DNA**:
   - `evaluatePortfolioPool`: combines uncorrelated/complementary rules passing minimum Profit Factor & sample thresholds to smooth equity curves.
   - **Bar DNA**: measures per-atom & per-signal co-occurrence characteristics (delta sign, wick structure, regime, SoT burst) across historical triggered vs non-triggered bars.
