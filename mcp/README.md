# BRAIN MCP Server (`brain-mcp`)

Production-quality Model Context Protocol (MCP) server for **OrderFlow Brain Studio**.
Exposes the existing BRAIN calculation engine (`nq-brain-server.cjs`, `nq-combination-engine.cjs`, C#/.NET 8 host or JS standalone engine) to external AI agents and local LLMs (including **Qwen4-35B-A3B** via OpenCode with a 32,768-token context window) without duplicating or altering indicator formulas.

---

## Key Capabilities & Safeguards

- **Official MCP SDK**: Built on `@modelcontextprotocol/sdk` (`^1.32.2`) + `zod` (`^3.25.0`).
- **Dual Transport**:
  - **Local STDIO** (`default`) — zero stdout log noise, ideal for OpenCode and local coding agents.
  - **Streamable HTTP** (`--transport http`) — stateful MCP endpoint at `/mcp` plus `/health`, bound to `127.0.0.1:4195` by default.
- **Zero Formula Duplication**: All indicators, footprints, signals, and trade exits are computed strictly by the existing BRAIN backend.
- **Quantitative Research Rigor**:
  - Evaluates Win Rate, Target Hit Rate, Profit Factor, Expectancy (pts & USD at $20/pt NQ), Max Drawdown, Return/DD, Payoff Ratio, SQN, and Sample Size adequacy.
  - Separates **In-Sample (`Train`, 70% of sessions)** vs **Out-of-Sample (`Val`, 30% of sessions)** performance.
  - Models **extra slippage ticks & round-turn commissions** on top of BRAIN's built-in `0.25 pt` (`$5.00`/RT) fee without changing engine formulas.
  - Flags **overfitting, single-day concentration, multiple-testing grid bias, friction fragility, and look-ahead caveats**.
- **32K-Context Local LLM Optimization**:
  - Concise tool descriptions and compact structured JSON (`content` + `structuredContent`).
  - Strict pagination (`page`, `pageSize`, `limit`, `stride`) and summary-first responses (never dumps 8,000 raw bars).
  - Hard character budget guard (`BRAIN_MCP_MAX_RESPONSE_CHARS=24000`, ~6K tokens max per tool response).
  - **Asynchronous Job Queue** (`async: true` + `brain_get_job_status` / `brain_cancel_job`) with concurrency limits and cancellation.
- **Security Controls**:
  - **No live order execution** and no live broker connect/disconnect endpoints exposed.
  - **Explicit confirmation gate** (`confirm: true`) on `brain_export_report` (dry-run preview otherwise).
  - **No paid Databento downloads** — `brain_get_databento_status` is strictly read-only and never exposes API keys.
  - **Localhost-only by default** — remote Streamable HTTP refuses to start unless `BRAIN_MCP_ALLOW_REMOTE=true` AND a `>=24`-character `BRAIN_MCP_AUTH_TOKEN` is configured (verified with timing-safe Bearer comparison and explicit Origin validation).

---

## Installation & Startup

### 1. Prerequisites
- Node.js `>= 20` (verified on Node `v22.23.5`).
- Running OrderFlow Brain Studio backend (`nq-brain-server.cjs`).

### 2. Install Dependencies
```bash
npm install
```

### 3. Start the BRAIN Backend
```bash
# Default web/dev port 3000 (or BRAIN_PORT=4190 for Windows desktop mode)
npm start
```

### 4. Start `brain-mcp`

**Local STDIO mode (default — launched by OpenCode or MCP Inspector):**
```bash
npm run mcp
# Or explicitly with custom backend URL:
node mcp/index.cjs --transport stdio --brain-url http://127.0.0.1:4190
```

**Local Streamable HTTP mode (`http://127.0.0.1:4195/mcp`):**
```bash
npm run mcp:http
# Or with local Bearer authentication enabled:
BRAIN_MCP_AUTH_TOKEN="<your-32-char-secret>" node mcp/index.cjs --transport http --port 4195
```

**Remote Streamable HTTP mode (requires explicit opt-in + strong Bearer token):**
```bash
BRAIN_MCP_ALLOW_REMOTE=true \
BRAIN_MCP_AUTH_TOKEN="<at-least-24-char-high-entropy-secret>" \
BRAIN_MCP_ALLOWED_ORIGINS="https://your-agent-host.example" \
node mcp/index.cjs --transport http --host 0.0.0.0 --port 4195
```

---

## OpenCode Configuration

Copy `mcp/opencode.example.json` into your project's `opencode.json` (or `~/.config/opencode/opencode.json`) and adjust `BRAIN_BASE_URL` if your BRAIN server runs on port `4190`:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "brain-mcp": {
      "type": "local",
      "command": ["node", "mcp/index.cjs"],
      "enabled": true,
      "environment": {
        "BRAIN_BASE_URL": "http://127.0.0.1:3000",
        "BRAIN_MCP_TRANSPORT": "stdio",
        "BRAIN_MCP_MAX_RESPONSE_CHARS": "24000",
        "BRAIN_MCP_MAX_CONCURRENT_JOBS": "2"
      }
    }
  }
}
```

### Recommended Workflow for Qwen4-35B-A3B (32K Context)
1. Call `brain_get_status` and `brain_list_sessions` to discover available dates.
2. Call `brain_get_signal_catalog` (with `includeExplanations: false`) to inspect valid trigger/context/zone tags.
3. Call `brain_discover_signal_combinations` (`mode: "recommend"`, `requireIsOosPositive: true`, `limit: 8`) or `brain_run_backtest` (`mode: "matrix"`, `pageSize: 10`).
4. Test concrete hypotheses via `brain_test_custom_strategy` with realistic friction (`extraSlippageTicks: 1`, `commissionPerRoundTurnUsd: 5.5`) and `includeTrades: false` first.
5. Inspect winning/losing bars via `brain_inspect_bar` and `brain_analyze_orderflow` (`lastNBars: 120`).
6. Compare shortlisted candidates side-by-side with `brain_compare_results` (`rankBy: "oosNetPts"` or `"expectancyPts"`).

---

## Testing with MCP Inspector

### STDIO Transport
```bash
npx @modelcontextprotocol/inspector node mcp/index.cjs --brain-url http://127.0.0.1:3000
```

### Streamable HTTP Transport
1. Start the HTTP server:
   ```bash
   BRAIN_MCP_AUTH_TOKEN="local-dev-token-at-least-24-chars" npm run mcp:http
   ```
2. Launch MCP Inspector and connect to `http://127.0.0.1:4195/mcp` using Streamable HTTP transport with header `Authorization: Bearer local-dev-token-at-least-24-chars`:
   ```bash
   npx @modelcontextprotocol/inspector
   ```

---

## Running Automated Integration Tests

Ensure `nq-brain-server.cjs` is running on `http://127.0.0.1:3000` (or set `BRAIN_BASE_URL`), then run:

```bash
npm run test:mcp
```

---

## Architecture

| File | Responsibility |
| :--- | :--- |
| `mcp/index.cjs` | CLI entrypoint (`--transport`, `--brain-url`, `--host`, `--port`, `--allow-remote`) |
| `mcp/config.cjs` | Environment & CLI config loader, remote auth guardrails, secret redaction |
| `mcp/brain-client.cjs` | HTTP client for `nq-brain-server.cjs` with timeout, `AbortSignal`, LRU session cache |
| `mcp/jobs.cjs` | Bounded async research job manager with concurrency limits & cancellation |
| `mcp/quant.cjs` | IS/OOS split, commission/slippage sensitivity, overfitting/look-ahead checks, orderflow aggregation |
| `mcp/tools.cjs` | All 17 MCP tools with `zod` schemas, pagination, confirmation gates, and annotations |
| `mcp/server.cjs` | `McpServer` factory, STDIO transport, and authenticated Streamable HTTP transport |
| `mcp/test/brain-mcp.test.cjs` | End-to-end STDIO + Streamable HTTP integration tests |
| `mcp/TOOLS.md` | Full tool catalog, parameter schemas, and BRAIN API mappings |

---

## Limitations & Unsupported Capabilities

- **No Live Order Execution**: Intentionally disabled. BRAIN is a research/analytics engine; no broker order placement or live connection mutation tools are exposed.
- **No Paid Databento Remote Downloads**: BRAIN's `nq-databento-tbbo.cjs` converts locally downloaded TBBO/DBN files via `POST /api/import/databento`. Paid remote API downloads are not implemented and intentionally not enabled.
- **No Raw Full-Session Dump**: `brain_get_chart_data` caps each query at `BRAIN_MCP_MAX_BARS` (default `200`) to protect 32K-context LLMs; use `startIndex` / `nextStartIndex` or `stride` to paginate.
- **Historical L2 Depth**: Historical NT8 exports contain Level 1 BBO/footprint data; historical Level 2 DOM heatmap cells are only captured during live streaming or from `.ofdepth` captures.
- **Indicator Formula Modification**: Indicator logic in `OrderFlowContextBrain.cs`, `smartDeepEffortsNQ.cs`, `CVDDivergencePro.cs`, and `nq-combination-engine.cjs` is never altered by `brain-mcp`.
- **Walk-Forward Re-Optimization**: BRAIN provides a deterministic chronological 70% Train (IS) / 30% Val (OOS) split across loaded sessions; rolling multi-fold walk-forward optimization is not yet built into `nq-combination-engine.cjs`.
