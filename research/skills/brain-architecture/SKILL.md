---
name: brain-architecture
title: BRAIN Studio System Architecture & Deployment Topology
description: End-to-end architecture across Windows PC C# host, Node.js server, NT8 Live Bridge, Cloudflare Tunnel, AI Studio frontend, and brain-mcp.
category: project
version: 1.0.0
workloads:
  - "*"
modes:
  - dev_assist
  - "*"
tags:
  - architecture
  - server
  - ninjatrader
  - cloudflare
  - standalone-host
  - js-fallback
dependencies: []
sources:
  - nq-brain-server.cjs
  - nq-js-engine-fallback.cjs
  - app/apibase.js
  - OrderFlowContextBrain.cs
priority: 85
tokenBudget: 480
author: BRAIN Studio
license: Internal
---
# BRAIN Project Architecture

OrderFlow Brain Studio runs as a unified quantitative trading studio with strict parity between NinjaTrader C# indicators and standalone browser/Node replay:

1. **Compute & Data Tier (Local Windows PC)**:
   - `nq-brain-server.cjs`: Primary HTTP/SSE/REST server (`port 3000`) serving static assets (`app/`), historical JSON bar sessions (`data/`), NT8 live bridge (`127.0.0.1:4191`), combination/backtest endpoints, and `/api/research/*` routes (`research/routes.cjs`).
   - `BrainStandaloneHost` (`net8.0-windows`): Compiles & executes the exact NinjaTrader C# indicator suite (`OrderFlowContextBrain.cs`, `smartDeepEffortsNQ.cs`, `CVDDivergencePro.cs`, `AtasHvnProfileNT8.cs`, `AtasHeavyAbsorptionNT8.cs`) via `NinjaTraderShims.cs` & `SharpDXShims.cs`, outputting `frame.json`.
   - `nq-js-engine-fallback.cjs`: Modular JavaScript fallback mirror (`runJsEngineOnBars`) used when `BrainStandaloneHost.exe` is unavailable (e.g., Linux preview or offline browser mode). Extracts schema dynamically from `.cs` properties via `getSchemaFromCSharp()`.
2. **Agent & MCP Tier (`mcp/` & `research/`)**:
   - `mcp/` (`brain-mcp`): Official MCP TypeScript/JS SDK server exposing **17 read/research tools** over STDIO and Streamable HTTP against the local BRAIN backend (`http://127.0.0.1:3000`).
   - `research/`: Embedded AI Research runtime (`agent.cjs`), AES-GCM encrypted API vault (`vault.cjs`), workload-aware `ModelRouter` (`router.cjs`), modular `SkillsRegistry` (`skills-loader.cjs`), and memory store (`memory.cjs`).
3. **Frontend Delivery**:
   - Vanilla JS ES modules & CSS in `/app/` (`index.html`, `app.js`, `chart.js`, `lab.js`, `combolab.js`, `research.js`, `drawings.js`).
   - `app/apibase.js` resolves remote Windows backend URLs across **Cloudflare Tunnel** vs local same-origin cleanly without altering C# or backend logic.
