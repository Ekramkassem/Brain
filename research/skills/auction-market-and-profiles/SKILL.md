---
name: auction-market-and-profiles
title: Auction Market Theory, Volume Profile, HVN/LVN & Multi-TF Profiles
description: Interpreting 70% Value Area rotation, HVN/LVN friction zones, Virgin POCs, and concurrent 15m/30m/1h/4h/ETH/RTH profiles in BRAIN.
category: trading
version: 1.0.0
workloads:
  - quant_research
modes:
  - orderflow
  - patterns
tags:
  - auction-market-theory
  - volume-profile
  - poc
  - vpoc
  - hvn
  - lvn
  - mtf-profiles
dependencies:
  - csharp-indicators
sources:
  - OrderFlowContextBrain.cs
  - AtasHvnProfileNT8.cs
  - nq-js-engine-fallback.cjs
priority: 85
tokenBudget: 440
author: BRAIN Studio
license: Internal
---
# Auction Market Theory, HVN/LVN & Multi-TF Volume Profiles

1. **Auction Market Theory (AMT) Core**:
   - **Balanced Auction (`R:BALANCE`)**: Two-sided trade rotating between `VAL` and `VAH` around `POC`; fade extremes (`VA_DEFEND`) with absorption/CVD confirmation.
   - **Imbalanced / Trending (`R:TREND`)**: Value migrates directionally away from prior Value Area; avoid fading first pullbacks into trending POC/VWAP (`SniperAtZone` Retest50 / VWAP).
   - **Failed Auction**: Brief excursion beyond `VAH`/`VAL` with poor follow-through (`ABSORPTION` or `EXH`), triggering fast `80%-rule` rotation across the Value Area toward opposite VA boundary.
2. **HVN / LVN Nodes (`AtasHvnProfileNT8.cs`)**:
   - **HVN (High Volume Node)**: Fair-value acceptance shelf; slows price movement and acts as retest support/resistance until mitigated (`TouchBar`).
   - **LVN (Low Volume Node)**: Price rejection vacuum; market slices rapidly through LVNs until reaching the next HVN or POC magnet (`POC_MAGNET`).
3. **Concurrent Multi-Timeframe Profiles (`OrderFlowContextBrain.cs`)**:
   - Intraday periodic profiles (**15m, 30m, 1h, 4h**) plus **ETH** (18:00–09:30 ET), **RTH** (09:30–17:00 ET), and **SESSION** track 70% Value Areas (`ComputeBucketVa`) and causal **Virgin POCs (`vPOC`)** that remain active targets until genuinely crossed by subsequent price action (`EvaluateMultiTfProfileScoring`, `MultiTfProximityTicks=8`).
