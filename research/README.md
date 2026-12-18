# BRAIN AI Research Agent, Native Runtimes & Intelligent Model Router

Server-side quantitative AI research runtime integrated into **OrderFlow Brain Studio**, connected locally over STDIO to all 17 `brain-mcp` tools. Google Colab is not required.

## Architecture

```
Google AI Studio Frontend (Chart + AI Research tab)
        │  HTTPS (POST /api/research/chat/stream SSE + Bearer auth)
        ▼
  /_proxy/api/*  ──►  Cloudflare Tunnel  ──►  Windows PC: nq-brain-server.cjs (:3000)
                                                 ├── C# Engine + NinjaTrader Bridge (:4191)
                                                 ├── /api/research/* (router, vault, memory, runtimes, agent)
                                                 │       ├── Local STDIO ──► brain-mcp (17 tools)
                                                 │       ├── Native ACP / Codex CLI (`codex app-server`, `agy acp`, `opencode acp`)
                                                 │       └── Local / Cloud APIs (Ollama, Groq, Cerebras, OpenRouter, Gemini, OpenAI, Anthropic)
                                                 └── .brain-research/ (AES-256-GCM vault, router-state, checkpoints, memory)
```

## Key Capabilities

- **7 Quant Modes + Interactive Coding Mode (`dev_assist`)**: Strict workload separation keeps subscription coding runtimes (`codex`, `antigravity`) scoped to interactive coding/dev assistance while quantitative research routes to local open models, free tiers, or approved APIs.
- **Reusable ACP Client (`acp-client.cjs`) & Runtime Probe (`runtimes.cjs`)**: Supports `codex app-server`, `agy acp`, `opencode acp`, `claude-agent-acp`, and custom ACP binaries with role-based filesystem/shell sandboxing (`research` role disables `fs`/`terminal` and rejects execute permissions). Uses official CLI auth (`codex login`, `agy`) only — zero cookie scraping or client spoofing.
- **Intelligent Model Router (`router.cjs`)**: 6 routing policies (`free_first`, `subscription_first`, `quality_first`, `speed_first`, `cost_optimized`, `manual`), 429/error cooldown backoff, automatic safe failover, daily cost/request caps, explicit metered-paid opt-in protection, live tool-calling benchmarks, and step-level resumable checkpoints.
- **15 Built-in Provider Presets (`vault.cjs`)**: Ollama, LM Studio, llama.cpp, vLLM, Groq, Cerebras, OpenRouter, Gemini API, OpenAI API, Anthropic API, OpenAI Codex CLI, Google Antigravity ACP, OpenCode ACP, Claude Agent ACP, and Custom Local ACP.
- **32K-Context Optimization**: Context budgeting, rolling conversation summarization, compact paginated MCP responses, experiment memory retrieval, hypothesis tracking, and project skills (`research/skills/*.md`).
- **Chart Highlighting**: Clicking any highlighted bar or trade in AI Research switches to the Chart tab, loads the session date, zooms to the bar, and renders glowing `AI · <label>` beacons.\n- **Optional Personal AI Gateway coding bridge**: An explicit Router toggle adds only isolated Code Collaboration workspace/artifact tools to `dev_assist` / `interactive_coding`; quantitative workloads never receive them. The bridge does not select a model, invoke a second model, or expose native code-job dispatch tools.

## Environment Variables

See `.env.example`:
- `BRAIN_RESEARCH_AUTH_TOKEN`: Optional Bearer token protecting all `/api/research/*` routes when exposed via Cloudflare Tunnel.
- `BRAIN_RESEARCH_VAULT_KEY`: Optional master passphrase for AES-256-GCM encryption of saved provider API keys (`.brain-research/providers.json`).
- `BRAIN_AI_BASE_URL`, `BRAIN_AI_API_KEY`, `BRAIN_AI_MODEL`: Default local OpenAI-compatible provider (defaults to local Ollama `http://127.0.0.1:11434/v1`).
- `GEMINI_API_KEY`, `GROQ_API_KEY`, `CEREBRAS_API_KEY`, `OPENROUTER_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`: Optional server-side provider keys.
- `BRAIN_CODEX_BIN`, `BRAIN_ANTIGRAVITY_BIN`, `BRAIN_OPENCODE_BIN`, `BRAIN_CLAUDE_ACP_BIN`, `BRAIN_CUSTOM_ACP_BIN`: Optional explicit CLI executable paths.\n- `BRAIN_GATEWAY_MCP_COMMAND`, `BRAIN_GATEWAY_MCP_ARGS`, `BRAIN_GATEWAY_MCP_CWD`: Optional local Gateway V13 stdio command, JSON argument array, and working directory. Enable the separate Router checkbox only after this command is configured.

## Startup & Testing

```bash
# Start BRAIN backend (automatically mounts /api/research/* and spawns local brain-mcp over STDIO on demand)
npm start

# Run Phase 1 MCP test suite (17 tools, STDIO + Streamable HTTP)
npm run test:mcp

# Run AI Research Agent integration suite
npm run test:research

# Run ACP, Codex/Antigravity Workload Separation, Model Router & Checkpoints suite
npm run test:router
```

## Personal AI Gateway coding bridge\n\nThe bridge is opt-in and disabled by default. Configure its local V13 MCP command on the Windows backend, then enable **Use Personal AI Gateway for Coding & Engine Assist** in Router settings. Only the seven `code_workspace_*` / `code_artifact_*` operations are passed through, and only for the interactive coding workload. These operations use the isolated Code Collaboration staging workspace; they do not write directly to the BRAIN production project. Native code-job dispatch, model selection, terminal, and unrestricted host-file tools are deliberately not exposed through this bridge. The selected BRAIN model and all existing provider routing policies remain unchanged.\n\n## Security & Unsupported Capabilities

- **No browser-exposed API keys**: Secrets are AES-256-GCM encrypted in `.brain-research/providers.json` (git-ignored) and masked in all API responses.
- **No silent metered-paid billing**: `metered_paid` providers never activate automatically on fallback without explicit opt-in.
- **No arbitrary code or shell execution in research runs**: Only strictly validated calls to the 17 discovered `brain-mcp` tools are permitted.
- **Unsupported by design**: Live automated order execution, paid Databento downloads, cookie extraction, and unofficial API proxies are intentionally excluded.


The Windows CI job installs the declared dependencies without generating a lockfile because this repository currently does not track an npm lockfile.
