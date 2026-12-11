---
name: absorption-and-exhaustion
title: Order-Flow Absorption, Exhaustion & Speed of Tape
description: Distinguishing genuine passive limit absorption from thin-book exhaustion sweeps using AtasHeavyAbsorptionNT8 and SmartDeepEffortsNQ.
category: trading
version: 1.0.0
workloads:
  - quant_research
modes:
  - orderflow
  - patterns
  - combinations
tags:
  - absorption
  - exhaustion
  - speed-of-tape
  - sde
  - wicks
dependencies:
  - csharp-indicators
  - orderflow-context
sources:
  - AtasHeavyAbsorptionNT8.cs
  - smartDeepEffortsNQ.cs
  - nq-brain-heavy-absorption.cjs
priority: 86
tokenBudget: 420
author: BRAIN Studio
license: Internal
---
# Absorption, Exhaustion & Speed of Tape

1. **Heavy Absorption (`AtasHeavyAbsorptionNT8.cs`)**:
   - Computes rolling `Lookback = 100` bar mean and `StandardDeviations = 2` threshold on per-price Bid/Ask prints (`WicksOnly = true` default).
   - **Bullish Lower-Wick Bid Absorption (`ABSORPTION↑`)**: Extreme passive limit bids absorb aggressive market selling at the lower wick without further downward displacement.
   - **Bearish Upper-Wick Ask Absorption (`ABSORPTION↓`)**: Extreme passive limit asks cap aggressive buyers in the upper wick.
2. **Absorption vs. Exhaustion Discrimination**:
   - **Absorption**: *High opposing volume* (market sells hitting resting limit bids -> negative level delta) WITH *small price progress* (`Tape low progress` / failed breakdown).
   - **Exhaustion (`EXH↑/↓`)**: Aggressor side runs out of fuel near a swing extreme (`No Effort` / low print count at extreme tick) followed by swift opposing snapback.
3. **SmartDeepEfforts Confluence (`smartDeepEffortsNQ.cs`)**:
   - Highest-probability reversals require **Zone Confluence** (`SniperAtZone`: `Absorption`, `Hvn`, `ProfilePoc/Vah/Val`, `Vwap`, `Retest50`) rather than standalone counter-trend triggers during strong `R:TREND` regimes.
