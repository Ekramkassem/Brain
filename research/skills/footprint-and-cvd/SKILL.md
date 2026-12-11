---
name: footprint-and-cvd
title: NQ 40-Range Footprint, Imbalances & CVD Divergence
description: Domain interpretation of 40-Range volumetric bars, Bid×Ask diagonal imbalances, unfinished auctions, and CVDDivergencePro setups.
category: trading
version: 1.0.0
workloads:
  - quant_research
modes:
  - orderflow
  - patterns
tags:
  - footprint
  - cvd
  - divergence
  - imbalance
  - unfinished-auction
  - delta-flip
dependencies:
  - orderflow-context
sources:
  - CVDDivergencePro.cs
  - OrderFlowContextBrain.cs
  - nq-databento-tbbo.cjs
priority: 87
tokenBudget: 440
author: BRAIN Studio
license: Internal
---
# Footprint Charts & Cumulative Volume Delta (CVD)

1. **NQ 40-Range Volumetric Bars**:
   - Tick size `0.25`, `RANGE_TICKS = 40` (10.00 points true High-to-Low per bar), decoupling microstructural activity from fixed clock distortion.
   - Each price level tracks `BidVolume`, `AskVolume`, and net level `Delta = Ask - Bid`.
2. **Footprint Micro-Patterns**:
   - **Diagonal Imbalance & Stacks (`STACK↑/↓`)**: Aggressive market orders overwhelming resting liquidity (`Ask[p] vs Bid[p-1]` >= threshold ratio across >= 3 contiguous ticks).
   - **Unfinished Auctions (`UNFIN`)**: Non-zero prints on both Bid & Ask at the bar extreme (failed auction completion — often retested as a magnet).
   - **Delta Flip Trap**: Strong intra-bar delta impulse flipping negative-to-positive (or reverse) near structural highs/lows, trapping late breakout chasing.
3. **CVD Divergence (`CVDDivergencePro.cs`)**:
   - `SignalScore` grades setups by structural pivot strength and delta displacement (`MinCvdDiff`, `StrongCvdDiff`): `±1` (regular), `±2` (A), `±3` (A+).
   - `DivMode = 1` **Classic Divergence**: Price makes marginal HH/LL while CVD fails to confirm.
   - `DivMode = 2` **Absorption Divergence**: Heavy delta pushing into a key level without price continuation.
   - `DivMode = 3` **Exhaustion Sweep**: Climax swing + `ExhaustionPrintMax` thin liquidity at the extreme.
