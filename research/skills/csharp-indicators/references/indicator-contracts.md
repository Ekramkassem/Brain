# Indicator Output Inventory & Parameter Mapping

- **Reflection Schema Bridge**: `nq-js-engine-fallback.cjs` (`getSchemaFromCSharp`) dynamically extracts `[NinjaScriptProperty]` defaults, ranges, and enum values directly from the `.cs` files to drive the **Signal Lab** UI parameter controls.
- **Core Exports Written by `OrderFlowContextBrain`**:
  - `bars[]`: OHLC, `volume`, `delta`, `cvd`, stacked bid/ask imbalance levels, `vpLevels` price ladder.
  - `markers[]`: Discrete visual events (SDE grades, CVD divergences, HVN touches, Heavy Absorption prints).
  - `zones[]` & `fills[]`: `ContextZones` rectangles and shading bands (VWAP, anchored VWAP, VA, HVN bands).
  - `profiles[]` & `mtfProfiles[]` / `mtfVpocs[]`: Session + multi-timeframe `POC`, `VAH`, `VAL`, and active/mitigated `vPOC` rays.
  - `directionStrip[]`: 7 rows × N bars categorical consensus states.
  - `agreement[]` / `deferred[]`: Final directional signals and armed/pending setups.
