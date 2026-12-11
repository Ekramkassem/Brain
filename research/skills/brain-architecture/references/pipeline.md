# BRAIN Runtime Pipeline & File Map

- **Entrypoint**: `nq-brain-server.cjs` (Node.js CommonJS HTTP server, serves `/app`, `/api/*`, `/api/research/*`).
- **C# Calculation Pipeline**:
  1. `OrderFlowContextBrain.cs` instantiates and coordinates child indicators on 40-Range NQ volumetric bars.
  2. Outputs chart `frames` containing `bars`, `markers`, `zones`, `profiles`, `mtfProfiles`, `mtfVpocs`, `mtfContext`, `hvn`, `cvdCandles`, `directionStrip`, `agreement`, `deferred`.
  3. **Rule**: Never invent new indicator math in prompts or bypass `BrainStandaloneHost` when running C# fidelity checks.
- **Persistence Separation**:
  - Market data: `data/*.json` (and local Databento `.dbn` / `.csv` sources converted via `nq-databento-tbbo.cjs`).
  - Research state: `.brain-research/` (encrypted provider vault, router stats, conversations, experiments, hypotheses, reports, checkpoints, skill registry/usage).
