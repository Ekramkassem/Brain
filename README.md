# OrderFlow Brain Studio

Standalone NinjaTrader 8 OrderFlow Context Brain (`OrderFlowContextBrain.cs`, `smartDeepEffortsNQ.cs`, `CVDDivergencePro.cs`, `AtasHvnProfileNT8.cs`, `AtasHeavyAbsorptionNT8.cs`) paired with an interactive 40-Range Volumetric Footprint & Bookmap-style L2 Heatmap chart, concurrent Multi-Timeframe Volume & Delta Profiles, Signal Lab, Combination Lab, Chart Signal Creator, **BRAIN MCP Server (`brain-mcp`)**, and an **AI Research Workspace**.

> Full historical handoff and everything implemented since initial AI Studio import: **[`PROJECT-DOCUMENTATION.md`](PROJECT-DOCUMENTATION.md)**  
> Previous Windows desktop handoffs: [`Brain-Handoff.md`](Brain-Handoff.md) · [`CONTINUE-HERE.md`](CONTINUE-HERE.md)  
> Subsystems: [`mcp/README.md`](mcp/README.md) · [`mcp/TOOLS.md`](mcp/TOOLS.md) · [`research/README.md`](research/README.md)

---

## Key Capabilities

- **Dual Engine (Windows C# Host + Linux/Cloud JS Fallback):** Runs the real `.NET 8` `BrainStandaloneHost` on Windows and automatically uses `nq-js-engine-fallback.cjs` on Linux/cloud environments with synchronized schema & calculation parity.
- **Bookmap / Flowsurface-Style L2 & Footprint Heatmap:** 256-LUT palettes (`Bookmap`, `Grayscale`, `Inferno`, `Ice-Gold`, `Bull/Bear`), Auto P96 vs Fixed NQ contract ceiling, noise floor cutoff, contrast gamma, adaptive tick grouping, and continuous historical orderbook interpolation.
- **Responsive Chart Prints & Multi-Color Tape Drives:** 3-tier vertical anti-overlap signal stacking (including Custom Chart Signals) and color-coded Speed of Tape velocity plumes/filaments.
- **Concurrent Multi-Timeframe Volume & Delta Profiles:** Simultaneous inline period profiles (`15m`, `30m`, `1h`, `4h`, CME `ETH`/`RTH`) + right-rail `SESSION` composite dock, distinct color-coded `POC` / `VAH` / `VAL` / causal Virgin POC (`vPOC`) extensions, Bar Replay clipping, and direct integration into `OrderFlowContextBrain` signal scoring (`UseMultiTfProfileScoring`).
- **Signal Lab, Combination Lab & Chart Signal Creator:** `273,000`-cell SL/TP matrix, PF Portfolio Pooling, Bar DNA reverse-engineering, `BE%` / `↺ Reverse SL` risk rules, and custom plotted chart signals.
- **`brain-mcp` Server (17 Tools):** STDIO & authenticated Streamable HTTP MCP server (`mcp/`) with IS/OOS splits, slippage/commission modeling, async jobs, and 32K-context pagination.
- **AI Research Workspace, Native Runtimes & Intelligent Model Router (`research/` + `app/research.js`):** Streaming SSE research chat over local `brain-mcp` tools, reusable ACP/Codex client with strict role sandboxing (`research` vs `coding`), official `codex app-server` & `agy acp` / OpenCode probing, 6-policy Intelligent Model Router (no silent metered-paid fallback), live tool-calling benchmarks, resumable checkpoints, 15-preset AES-256-GCM vault, and chart highlighting.

---

## Running Locally & With Google AI Studio

### Mode A — Standalone Desktop (Windows)
```powershell
dotnet build BrainStandaloneHost/BrainStandaloneHost.csproj -c Release --no-restore
npm install
node nq-brain-server.cjs        # Server on http://127.0.0.1:3000 (or set BRAIN_PORT=4190), NT8 bridge on 127.0.0.1:4191
```

### Mode B — Preview UI in Google AI Studio, Stream Engine/Data from PC
1. On your Windows PC run `node nq-brain-server.cjs` (CORS is enabled; configure `.env` from `.env.example`).
2. Expose it via Cloudflare Tunnel: `cloudflared tunnel --url http://127.0.0.1:3000`.
3. Open the hosted AI Studio UI with `?api=<tunnel-url>` once (`app/apibase.js` persists it in `localStorage.ofb_apiBase`; pass `?api=` to clear). Set `BRAIN_RESEARCH_AUTH_TOKEN` when exposing `/api/research/*`.

### Verification & Sub-Servers
```bash
npm run build           # Syntax-check backend, MCP server & AI Research modules
npm run lint            # Syntax-check entire frontend, backend, MCP, research & test suite
npm run test:mtf        # Multi-Timeframe Profiles, causal vPOC & C# schema tests (5 tests)
npm run test:mcp        # 17-tool MCP STDIO & Streamable HTTP integration tests (3 tests)
npm run test:research   # AI Research vault, JSON tool fallback & E2E agent tests (5 tests)
npm run test:router     # ACP sandboxing, Codex/Antigravity policies, Model Router & checkpoints (5 tests)
npm run mcp             # Start brain-mcp over STDIO (for OpenCode / MCP Inspector)
npm run mcp:http        # Start brain-mcp Streamable HTTP server (127.0.0.1:4195/mcp)
```

---

## Not in Git (Machine-Specific / Runtime)
`.brain-cache/`, `.brain-research/`, `reports/`, `nq-*-data.js` bundles, raw tick files, and `BrainStandaloneHost/bin|obj`.
