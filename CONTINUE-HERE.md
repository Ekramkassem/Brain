# Standalone Brain checkpoint — 2026-12-09 (Completed & Verified)

Concise handover for the standalone C# Brain project in `C:\Users\YOSIF\Documents\Default Project\NT8 BRAIN\New folder (9)`.

## What is verified (2026-12-09 final pass)

- **Build**: `dotnet build BrainStandaloneHost/BrainStandaloneHost.csproj -c Release --no-restore` — **0 warnings / 0 errors**. Original `OrderFlowContextBrain.cs`, `smartDeepEffortsNQ.cs`, `AtasHeavyAbsorptionNT8.cs`, and `AtasHvnProfileNT8.cs` compile unchanged.
- **Byte-for-byte determinism**: Two independent full 7-session rebuilds (`FINAL_RUN1`: 620.84s, `FINAL_RUN2`: 446.12s, both exit 0) produced **100% byte-identical SHA-256 hashes** across all 7 generated JS bundles:
  - `nq-local-replay-view-data.js` (`153,887,768` bytes): `DCCE1C859342BB8CF4F07A3B8351A43A12562D83ED355F42664C1B0003BE9D72`
  - `nq-replay-signals-data.js` (`1,119,428` bytes): `98FB8C50027C117E4E39B97ACB69C00C5A9845E9305F6B20288B0D67B17A8417`
  - `nq-multiday-combinations-data.js` (`854,858` bytes): `C82FB290BE24CB09D7ED2B14E53DAFC0E6A9247CC2279D837C1BEF4EA66E390A`
  - `nq-multiday-brain-model-data.js` (`55,219,026` bytes): `BDFD4C55F0B3010249C30BA80C03410421877D881C9C19987C58C09D22463FC8`
  - `nq-multiday-trade-paths.js` (`87,535,513` bytes): `BB66EC4C77B3843F81F29A991C11B7B2C8AE2CD4B553F8761EDF8761D0A2BCFB`
  - `nq-multiday-chart-bars.js` (`1,451,464` bytes): `F385812665ACF0E0F025C45B48E8E753E17E91C91979DB2DFDFC5D398E9ECA02`
  - `nq-local-tape-study-data.js` (`2,319,270` bytes): `6F5A1FAD2A2C9C2DA70912F533DD6F2CAAC9B5FAC999EB0CB9C13BAB9B4976F7`
- **Structural & Traceability checks**: `node nq-test-host-replay-view.cjs` — **all structural checks passed**, including strict per-fill uniqueness and frame-binding checks on `traceId` for both `fills` and `deferredFills` across all 7 sessions (`0` undefined, `0` cross-session, `0` duplicates).
- **Reference parity checks**: `node --max-old-space-size=8192 nq-test-reference-parity.cjs` — **passed** (Stack event bars `277/277` on 2026-12-03, `8,609/8,609` bar & footprint fields on 2026-11-25, exact NT8 window counts in 6 of 7 sessions + localized `+3` on 2026-11-25).
- **Native NT8 `_research.csv` parity** (`node --max-old-space-size=8192 nq-test-native-nt8-parity.cjs`, saved to `NQ-native-nt8-parity-report.json`):
  - `2026-11-26`: **94/94 (100%)** on OHLC, Vol/Delta, Regime, Structure, Signal, Score, Agreement, TapeFast, POC, VWAP.
  - `2026-11-30`: **233/233 (100%)** on all checked columns.
  - `2026-12-01`: **123/123 (100%)** on all checked columns.
  - `2026-12-03`: **132/132 (100%)** on all checked columns.
  - `2026-12-02`: **108/108** OHLC/Regime/Structure/TapeFast/POC/VWAP; **107/108** Vol/Delta/Signal/Agreement.
  - `2026-11-27`: **319/319 (100%)** OHLC/Vol/Delta/Structure/TapeFast/POC/VWAP; **314/319** Agreement; **307/319** Signal; **295/319** Regime.
  - `2026-11-25`: **7,156/7,159** matched (`7,156/7,156` Regime/Agreement/TapeFast, `7,155/7,156` OHLC/Vol/Delta/Structure, `7,153/7,156` Signal). The `+3` window delta is localized to a single 45-second feed-discrepancy window (`18:35:22–18:36:10` Cairo; 6 host bars `5607..5612` vs 3 NT8 bars `7584..7586`).

## Defects resolved in this pass

1. **Trade-ID reattachment defect (`nq-run-standalone.cjs` lines 476 & 484)**: `outcomes()` and `score()` in `nq-test-tape-absorption.cjs` now propagate `traceId` directly onto each fill object without timestamp re-lookup. Verified by `nq-test-host-replay-view.cjs`.
2. **Generator ownership**: `nq-run-standalone.cjs` (C# `BrainStandaloneHost.exe`) is now the **sole owner** of `nq-local-replay-view-data.js`. `Open-Brain-Local-Replay.ps1 -Import` and `Open Brain Local Replay.cmd` (both `B` and `I`) build `BrainStandaloneHost` and invoke `nq-run-standalone.cjs` (with `pwsh` -> `powershell` fallback). Legacy `nq-build-local-replay-view.cjs` is no longer invoked by the launcher.
3. **Portable paths & fast quote merge**: `nq-run-standalone.cjs` defaults to `path.join(os.homedir(), 'Downloads', 'NQ 12-26.Last.txt')` (portable across users) and uses a buffered synchronous scanner in `loadQuotesByDate`, preventing silent timeouts during the 800 MB Bid/Ask merge.
4. **Embedded BBO trade-side classification (`BrainStandaloneHost/RawTickRangeBuilder.cs`)**: Fixed trade-side classification to prefer BBO stamped directly on `Last.txt` trades when valid (`last.Ask > last.Bid && last.Bid > 0`) rather than separate `Bid.txt`/`Ask.txt` millisecond ties, fixing Vol/Delta parity on `2026-11-27` (`5/319` -> `319/319`) and `2026-12-02` (`1/108` -> `107/108`).

## Remaining open items (blocked on Level 2 depth data)

- **Level 2 outputs** (`DrawLiveDepthShading`, `DrawDomChanges`, `DrawAtasFullDomLadder`, `Iceberg`, `HeatmapWallAbsorb`, `HeatmapWallPull`, `Known L2 target` agreement rules, `Recorded BBO confirmed`): cannot be populated for the 2026-11-25..2026-12-03 sessions because the raw exports contain Level 1 trades/quotes only (no Level 2 `.ofdepth` files for these dates). `--depth` is wired in `BrainStandaloneHost/Program.cs` (`UseDatabentoReplay` / `DatabentoReplayFile`) and awaits `.ofdepth` files for those sessions.
- **2026-11-25 feed discrepancy (+3 bars)**: localized to `18:35:22–18:36:10` Cairo in the raw `Last.txt` export vs NT8's live playback wire feed.
- **Visual/pixel parity**: Chart layers (`NQ-Brain-Local-Replay.html`) render from structured C# outputs (28 full, 10 partial, 0 missing, 6 L2-blocked per `Brain-Output-Inventory.md`), not pixel-for-pixel SharpDX screenshots.

## Commands

```powershell
# Build C# host
dotnet build BrainStandaloneHost/BrainStandaloneHost.csproj -c Release --no-restore

# Full portable rebuild (all 7 sessions -> Replay Chart + Signal Lab)
node --max-old-space-size=8192 nq-run-standalone.cjs "$env:USERPROFILE\Downloads\NQ 12-26.Last.txt" "$env:USERPROFILE\Downloads\NQ 12-26.Bid.txt" "$env:USERPROFILE\Downloads\NQ 12-26.Ask.txt"

# Verification suites
node nq-test-host-replay-view.cjs
node --max-old-space-size=8192 nq-test-reference-parity.cjs
node --max-old-space-size=8192 nq-test-native-nt8-parity.cjs
```
