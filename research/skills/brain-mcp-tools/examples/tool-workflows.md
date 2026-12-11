# Common BRAIN MCP Tool Call Sequences

## A. Session & Bar Drill-Down (Order-Flow Analysis)
1. Call `brain_list_sessions` -> identify valid `date` (`YYYY-MM-DD`).
2. Call `brain_analyze_orderflow({ date })` -> identify net delta, regime dominance, and notable `localIndex` bars.
3. Call `brain_get_chart_data({ date, onlySignals: true, limit: 25, offset: 0 })` -> collect signal bars without flooding 32K context.
4. Call `brain_inspect_bar({ date, localIndex })` on 2–4 key bars -> inspect footprint price ladder and Bar DNA before citing numbers.

## B. Custom Hypothesis -> Test -> Compare
1. Call `brain_get_signal_catalog` -> copy exact `sigKey` strings (`triggers`, `include`, `exclude`).
2. Call `brain_test_custom_strategy({ name, triggers, include, exclude, stop, target, commissionPts: 0.25, slippagePts: 0.25 })`.
3. Inspect `quant.split.inSample` vs `quant.split.outOfSample` and `quant.diagnostics.warnings`.
4. Call `brain_compare_results` to benchmark against baseline combinations.
