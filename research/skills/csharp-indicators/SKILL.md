---
name: csharp-indicators
title: BRAIN C# Indicator Engine & Output Contracts
description: Verified indicator classes, parameters, signal enums, Multi-TF profile outputs, and documented L1/L2 limitations across the C# indicator suite.
category: project
version: 1.0.0
workloads:
  - "*"
modes:
  - dev_assist
  - orderflow
  - patterns
tags:
  - csharp
  - ninjatrader
  - indicators
  - smartdeepefforts
  - cvd
  - hvn
  - heavy-absorption
dependencies:
  - brain-architecture
sources:
  - OrderFlowContextBrain.cs
  - smartDeepEffortsNQ.cs
  - CVDDivergencePro.cs
  - AtasHvnProfileNT8.cs
  - AtasHeavyAbsorptionNT8.cs
  - Brain-Output-Inventory.md
priority: 86
tokenBudget: 500
author: BRAIN Studio
license: Internal
---
# C# Calculation Engine & Indicator Contracts

All quantitative calculations originate in five NinjaTrader 8 C# indicators compiled under `BrainStandaloneHost` (and mirrored by `nq-js-engine-fallback.cjs`):

1. **`OrderFlowContextBrain.cs` (Master Orchestrator)**:
   - Synthesizes regime (`BrainRegime`), Speed of Tape progress, `ContextZones`, `agreement` & `deferred` watches, and the 7-row `directionStrip` (`PRICE`, `CVD`, `TAPE`, `DOM`, `LIQ`, `BRAIN`, `NEXT`).
   - Computes concurrent Multi-Timeframe Profiles (`15m`, `30m`, `1h`, `4h`, `ETH` 18:00–09:30 ET, `RTH` 09:30–17:00 ET, `SESSION`) with causal `vPOC` tracking and optional MTF POC/VA vote weighting (`MultiTfProximityTicks=8`, `MultiTfVoteWeight=1`).
2. **`smartDeepEffortsNQ.cs` (`OrderFlowSniperEngine`)**:
   - Classifies effort-vs-result (`EFFORT`, `STOP`, `RETRACE`, `MOMENTUM`, `ABSORPTION`) with `SniperExecutionMode` (`SniperAtZone`, `HybridZoneAndExtremes`, `ConfirmedHook`), `SniperSignalProfile` (`SniperStrict`, `Balanced`, `ManualArming`, `Custom`), and `[Flags] ContextZones` (`Absorption|Imbalance|Hvn|Retest50|Vwap|VwapBand|AnchoredVwap|ProfilePoc|ProfileVah|ProfileVal|DeltaProfile|TapeProgress`).
3. **`CVDDivergencePro.cs`**:
   - Builds cumulative delta OHLC candles (`ResetDaily=true` default) and emits `SignalScore` (`±1` regular, `±2` A confirmed, `±3` A+ strong) and `DivMode` (`1`=Classic Div, `2`=Absorption Div, `3`=Exhaustion Sweep).
4. **`AtasHvnProfileNT8.cs` (`AtasHvnStudy`)**:
   - Periodic smoothed volume histogram detecting HVN clusters and POC bands; marks causal `TouchBar` mitigation only after configurable grace bars.
5. **`AtasHeavyAbsorptionNT8.cs` (`AtasHeavyAbsorptionStudy`)**:
   - Rolling `Lookback=100` bar mean + `StandardDeviations=2` anomaly detector (`WicksOnly=true` default) over per-price Ask/Bid prints (`UpperAsk` / `LowerBid`).

## Known Data Limitations (Never Fabricate)
- True L2 depth heatmap levels (`L2Walls`, `Bookmap`) exist only on live NinjaTrader `.ofdepth` streams; pure historical L1/TBBO sessions do not fabricate artificial L2 order book levels (`hasL2: false`).
