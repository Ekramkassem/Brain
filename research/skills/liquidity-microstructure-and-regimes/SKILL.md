---
name: liquidity-microstructure-and-regimes
title: Liquidity, Market Depth, Microstructure & Regime Transitions
description: Interpreting resting DOM walls vs sweeps, BOS/CHoCH structure, regime shifts, Cairo/NY session timing, and L1 vs L2 data boundaries.
category: trading
version: 1.0.0
workloads:
  - quant_research
modes:
  - orderflow
  - patterns
tags:
  - liquidity
  - market-depth
  - microstructure
  - regimes
  - l2-depth
  - session-phases
dependencies:
  - csharp-indicators
  - orderflow-context
sources:
  - OrderFlowContextBrain.cs
  - nq-brain-regime.cjs
  - nq-brain-session-phase.cjs
  - Brain-Output-Inventory.md
priority: 83
tokenBudget: 440
author: BRAIN Studio
license: Internal
---
# Liquidity, Market Depth & Market Regimes

1. **Resting Liquidity vs. Aggressive Taking**:
   - Passive limit liquidity clusters near whole numbers, prior swing H/L, Virgin POCs, and VA edges.
   - `AggressiveSweep` / `StopRun` events clear clustered stops rapidly; watch whether volume following the sweep builds sustained acceptance or snaps back inside the level (`SqueezeTrap` / failed breakout).
   - **L2 Fidelity Rule**: Resting order-book heatmap / Bookmap depth walls (`L2Walls`) are valid ONLY on live NinjaTrader `.ofdepth` streams (`hasL2: true`). On offline L1/TBBO datasets, analyze top-of-book prints and footprint ladders—never assume historical L2 heatmap depth exists.
2. **Market Structure & Regime Transitions (`BrainRegime`)**:
   - Structural breaks (**BOS** continuation vs **CHoCH** character shift) govern directional bias (`DIRECTION_STRIP` `PRICE` & `BRAIN` rows).
   - Treat `R:TRANSITION` bars cautiously: wait for alignment across `CVD`, `TAPE`, and `BRAIN` rows (`agreement`) rather than front-running choppy chop.
3. **NQ Intraday Session Microstructure (Cairo / ET Alignment)**:
   - `16:30 Africa/Cairo` corresponds to `09:30 America/New_York` (RTH Cash Open): volatility, sweep frequency, and Speed of Tape spike sharply during RTH Open (`09:30–11:30 ET`) compared to thinner Overnight Globex (`ETH`). Always segment win rate/PF by `PRE-NY` vs `NY` session phases.
