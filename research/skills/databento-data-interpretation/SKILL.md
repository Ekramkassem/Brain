---
name: databento-data-interpretation
title: Databento NQ/MNQ Local Data & 40-Range Conversion Rules
description: Parsing local DBN v2/v3 and compressed CSV files, fixed-scale pricing, BBO trade classification, spread filtering, and CME Globex rolls.
category: quant
version: 1.0.0
workloads:
  - quant_research
  - interactive_coding
  - dev_assist
modes:
  - orderflow
  - patterns
  - backtest
  - dev_assist
tags:
  - databento
  - dbn
  - tbbo
  - mbo
  - globex
  - data-quality
dependencies:
  - brain-architecture
sources:
  - nq-databento-tbbo.cjs
  - Brain-Output-Inventory.md
priority: 81
tokenBudget: 420
author: BRAIN Studio
license: Internal
---
# Databento Data Interpretation (`nq-databento-tbbo.cjs`)

1. **Supported Local Formats Only**:
   - Reads local Databento **DBN v2/v3** binary files (`rtype = 1` MBP-1/TBBO, `rtype = 0` Trades, `rtype = 160` MBO) and CSV / `.csv.zst` / `.csv.gz` exports—never calls paid live Databento APIs.
   - Uses `FIXED_PRICE_SCALE = 1e9`, `TICK_SIZE = 0.25`, `RANGE_TICKS = 40`.
2. **Aggressor Side & Spread Hygiene**:
   - Excludes calendar spread instruments (`symbol` containing `-` or `:`) so only outright front-month `NQ`/`MNQ` prints enter order-flow calculations.
   - Classifies aggressor prints accurately via `side` (`B`/`A`) or BBO bid/ask inference (`ts_recv` chronological order).
3. **CME Session Boundaries**:
   - Rolls Globex trading session dates cleanly at **18:00 America/New_York** (`sessionDateOf`).
4. **L2 Boundary Rule**:
   - MBP-1/TBBO and Trades files carry **top-of-book & print delta**, NOT full 10-level L2 order book heatmaps (`hasL2: false`). Never infer deep L2 resting liquidity walls from L1-only Databento sessions.
