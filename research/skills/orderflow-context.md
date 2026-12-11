---
name: orderflow-context
title: BRAIN Order-Flow Context & 7-Row DirectionStrip
description: Grounded interpretation of NQ 40-Range tape prints, DirectionStrip (PRICE/CVD/TAPE/DOM/LIQ/BRAIN/NEXT), and OrderFlowContextBrain signals.
category: trading
version: 1.1.0
workloads:
  - quant_research
modes:
  - orderflow
  - patterns
  - backtest
tags:
  - orderflow
  - directionstrip
  - agreement
  - deferred
  - bar-inspection
dependencies:
  - brain-mcp-tools
sources:
  - OrderFlowContextBrain.cs
  - nq-js-engine-fallback.cjs
priority: 95
tokenBudget: 450
author: BRAIN Studio
license: Internal
---
# BRAIN Order-Flow Context Skill

When analyzing NQ futures charts, tape prints, and order-flow signals in BRAIN Studio:

1. **Always ground every number in tool output**: Call `brain_list_sessions`, `brain_get_chart_data`, `brain_analyze_orderflow`, or `brain_inspect_bar` before citing bar indices, timestamps, prices, delta, CVD, or signal counts.
2. **Understand BRAIN output structure (`OrderFlowContextBrain.cs`)**:
   - **7-Row DirectionStrip**: `PRICE`, `CVD`, `TAPE`, `DOM`, `LIQ`, `BRAIN`, `NEXT` representing directional impulse and structure confluence per bar.
   - **Agreement & Deferred Watch**: `agreement` signals and `deferred` pending setups track multi-row alignment before trigger emission.
   - **SmartDeepEfforts (SDE)**: `EFFORT↑/↓`, `STOP↑/↓`, `RETRACE↑/↓`, `MOMENTUM↑/↓`, `NO EFFORT`, `HIGH EFFORT`, `STRONG↑/↓`, `ABSORPTION↑/↓` (effort vs result, volume anomalies, passive absorption).
   - **CVD Divergence**: `BULL★` / `BEAR★` (strong A+), `BULL+` / `BEAR+` (A), `BULL` / `BEAR` (regular), `EXH↑/↓` (exhaustion sweep).
   - **Context Brain**: `R:TREND` / `R:BALANCE` / `R:TRANSITION`, `T:BUY` / `T:SELL`, `VA_DEFEND`, `POC_MAGNET`, `IMBALANCE`.
   - **Footprint & Speed of Tape (SoT)**: `STACK↑/↓`, `SWEEP↑/↓`, `UNFIN`, `SOT` (velocity bursts).
3. **Pagination for 32K context**: Request compact windows (`limit <= 35` bars or `onlySignals: true`) when inspecting chart data, then drill into 2–5 high-conviction bars with `brain_inspect_bar`.
4. **Always surface bar indices and dates** (`date`, `localIndex`, `price`) when identifying key market events so the user can click **Highlight on Chart** to jump straight to those bars.
