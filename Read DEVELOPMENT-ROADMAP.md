# BRAIN STUDIO — MASTER DEVELOPMENT PLAN

## Project Objective

Transform the existing OrderFlow Brain Studio into a comprehensive, AI-powered quantitative trading research platform specializing in order flow, market microstructure, historical pattern discovery, signal combinations, backtesting, statistical validation, machine learning, and automated research.

This is an extension of the existing project, not a new application.

## Current Implementation Status

The following features have already been implemented according to the previous development report:

- Existing C# indicator calculation engine.
- NinjaTrader 8 Live Bridge.
- Footprint and volumetric chart.
- Signal Lab and Combination Lab.
- Existing backtesting and optimization engines.
- Databento local data import.
- BRAIN MCP server under mcp/.
- 17 MCP research tools.
- STDIO and Streamable HTTP transports.
- Asynchronous research jobs.
- AI Research workspace.
- Streaming SSE chat.
- Configurable AI providers.
- Server-side encrypted provider vault.
- Local MCP agent runtime.
- Basic research memory and hypothesis tracking.
- Chart highlighting.
- Native function calling and structured JSON fallback.

Inspect and verify these implementations before extending them. Do not unnecessarily recreate existing functionality.

## Deployment Architecture

Preserve the following architecture:

- Windows PC runs the BRAIN backend, C# calculation engine, historical data storage, and local agent runtimes.
- NinjaTrader currently provides authorized Rithmic live market data.
- Cloudflare Tunnel connects the local backend to the frontend.
- Google AI Studio is the frontend development and preview environment.
- BRAIN MCP runs locally on the backend.
- AI models may run through external APIs or officially supported subscription-based agent runtimes.

Google Colab must NOT be a required dependency. Its temporary sessions proved unsuitable for reliable long-running research.

The user already pays for ChatGPT Plus and Google Antigravity access. Prioritize officially authorized use of these subscriptions wherever the intended workload is permitted.

# PHASE 1 — Native Agent Runtimes and Subscription Authentication

## 1.1 Reference Architecture

Study the open-source T3 Code project:

https://github.com/pingdotgg/t3code

Review its current provider architecture, official documentation, runtime integration, authentication methods, ACP implementation, and license.

Use it as a technical reference, not as permission to bypass provider restrictions.

## 1.2 OpenAI Codex

Integrate the official Codex runtime using supported SDK, App Server, or other documented integration interfaces.

Support:

- Windows runtime detection.
- Official installation and update instructions.
- Sign in with ChatGPT.
- Authorized ChatGPT Plus and Pro subscription access.
- Account connection status.
- Model selection.
- Reasoning effort selection.
- Streaming responses.
- Session persistence.
- Cancellation and recovery.
- Usage information where officially available.
- BRAIN MCP integration where supported.

Also investigate official Sign in with ChatGPT integration for eligible third-party applications.

Reference:

https://developers.openai.com/siwc/quickstart

Verify current eligibility, registration requirements, permitted workloads, and supported interfaces.

Do not assume Codex subscription access automatically authorizes general-purpose automated quantitative research.

## 1.3 Google Antigravity

Investigate and integrate the official Google Antigravity agent runtime and ACP interface where supported.

Support:

- Official runtime installation.
- Windows executable detection.
- Configurable executable path.
- Sign in with Google.
- Existing paid Google subscription access where authorized.
- Model discovery.
- Thinking-level selection.
- Streaming.
- Session management.
- Cancellation.
- Usage information.
- MCP tool integration.

Use the official authentication and runtime interfaces.

Do not extract browser cookies, reuse unauthorized OAuth client IDs, impersonate official clients, or create unofficial inference proxies.

If consumer subscription terms restrict automated trading research, clearly separate authorized interactive development functionality from API-based research functionality.

## 1.4 Additional Agent Providers

Create an extensible architecture for:

- OpenCode.
- Claude Agent SDK or officially supported runtime.
- Generic ACP-compatible agents.
- Other documented agent runtimes.

Do not claim that a provider supports subscription authentication unless verified.

## 1.5 ACP Client

Implement a reusable Agent Client Protocol client supporting:

- Protocol initialization.
- Capability negotiation.
- Authentication.
- Session creation and resumption.
- Streaming events.
- Model and configuration discovery.
- MCP registration.
- Permission handling.
- Cancellation.
- Error recovery.
- Runtime health monitoring.

Separate coding agents from research agents.

Research agents must not have unrestricted filesystem, shell, network, or credential access.

# PHASE 2 — Intelligent Model Router

Extend the existing AI provider system.

Support:

- ChatGPT / Codex.
- Google Antigravity.
- Gemini API.
- OpenAI API.
- Anthropic API.
- OpenRouter.
- Groq.
- Cerebras.
- Ollama.
- LM Studio.
- llama.cpp.
- vLLM.
- Custom OpenAI-compatible endpoints.
- Supported ACP runtimes.

Implement routing modes:

- Subscription First.
- Free First.
- Quality First.
- Speed First.
- Cost Optimized.
- Manual Selection.

Implement:

- Automatic provider fallback.
- Provider health checks.
- Rate limit detection.
- Cooldown management.
- Model capability detection.
- Tool calling benchmarks.
- Context window awareness.
- Latency monitoring.
- Configurable request budgets.
- Cost tracking.
- Research checkpoint and resume.
- Persistent model performance statistics.

Only route workloads to providers authorized for those workloads.

Never automatically switch to paid metered APIs without explicit user approval.

Do not assume free models or free quotas remain permanently available.

# PHASE 3 — Advanced Skills System [IMPLEMENTED]

Extend research/skills/ into a complete modular skill architecture.

Support SKILL.md files, YAML frontmatter, metadata, dependencies, references, examples, versions, and selective activation.

Create specialized skills for:

- BRAIN architecture.
- BRAIN MCP tools.
- Existing C# indicators.
- NinjaTrader indicator interpretation.
- Order flow.
- Footprint charts.
- Cumulative Volume Delta.
- Absorption and exhaustion.
- Auction market theory.
- Volume profile.
- HVN and LVN.
- Liquidity.
- Market depth.
- Market microstructure.
- Market regimes.
- Signal combination research.
- Quantitative analysis.
- Statistical hypothesis testing.
- Backtesting.
- Walk-forward validation.
- Risk management.
- Overfitting detection.
- Look-ahead bias prevention.
- Databento data interpretation.
- Machine learning.
- Research report generation.

Derive indicator-specific knowledge from actual source code and documentation.

Do not invent formulas or indicator behavior.

Create a Skills Manager supporting:

- Local skill import.
- GitHub skill import.
- Skill editing.
- Activation and deactivation.
- Search.
- Categories.
- Version management.
- Dependency management.
- Dynamic skill selection.
- Skill effectiveness evaluation.

Treat imported skills as untrusted content. Never automatically execute imported scripts.

# PHASE 4 — Knowledge Base and RAG [NEXT — NOT STARTED]

Implement a lightweight local retrieval-augmented generation system.

Index:

- Project source code.
- Project documentation.
- Indicator definitions.
- Signal definitions.
- MCP documentation.
- Previous experiments.
- Research reports.
- User-provided trading documents.
- Approved external research material.

Support:

- Incremental indexing.
- Source references.
- Metadata filtering.
- Keyword search.
- Vector retrieval.
- Hybrid retrieval.
- Configurable embedding providers.
- Local CPU-friendly retrieval.
- Retrieval without an external embedding API.

Do not index secrets, credentials, .env files, dependency directories, or entire raw tick datasets.

Create a Knowledge Base management interface with indexing status, document management, retrieval testing, source inspection, and storage management.

# PHASE 5 — Advanced Research Memory and Multi-Agent System

Extend existing research memory into a structured, persistent research database.

Store:

- Hypotheses.
- Signal definitions.
- Strategy configurations.
- Dataset versions.
- Market conditions.
- Date ranges.
- Backtest parameters.
- Verified results.
- Failed experiments.
- Successful experiments.
- Statistical confidence.
- Research conclusions.
- Model and prompt versions.
- Skills used.
- Experiment lineage.

Prevent unnecessary duplicate experiments.

Implement research roles:

- Research Planner.
- Order Flow Analyst.
- Pattern Discovery Analyst.
- Quantitative Analyst.
- Strategy Optimizer.
- Statistical Validator.
- Risk Analyst.
- Research Report Writer.

Support single-agent and sequential multi-agent workflows using the same model provider when appropriate.

Do not require multiple simultaneous LLMs.

Implement:

- Research plans.
- Bounded autonomous research loops.
- Execution budgets.
- Approval gates.
- Progress reporting.
- Checkpoints.
- Cancellation.
- Resumable research sessions.
- Experiment deduplication.
- Evidence-based conclusions.

Clearly distinguish verified engine results from AI interpretations.

# PHASE 6 — Automated Signal and Pattern Discovery

Extend the existing Signal Lab and Combination Lab.

Implement automated research capabilities for:

- Individual signal performance.
- Signal combinations.
- Sequential signal patterns.
- Temporal relationships.
- Signal frequency.
- Signal interactions.
- Market context.
- Market regime classification.
- Time-of-day effects.
- Volatility conditions.
- Order-flow patterns.
- Footprint patterns.
- Absorption and exhaustion patterns.
- Delta and CVD divergence.
- Liquidity and market depth patterns.

Support both bullish and bearish research.

Allow configurable event definitions, prediction horizons, target outcomes, stop conditions, and evaluation windows.

Implement:

- Feature extraction.
- Event labeling.
- Forward return analysis.
- Maximum favorable excursion.
- Maximum adverse excursion.
- Conditional probability.
- Signal correlation.
- Mutual information.
- Feature importance.
- Redundant signal detection.
- Statistical significance.
- Confidence intervals.
- Multiple-testing correction.

Use efficient numerical algorithms instead of asking LLMs to inspect millions of raw ticks.

The LLM should generate hypotheses, select experiments, and interpret verified results.

Add new MCP tools for these capabilities only where working backend implementations exist.

# PHASE 7 — Advanced Backtesting and Strategy Optimization

Extend the existing engine without changing established indicator formulas.

Implement:

- Chronological train, validation, and untouched test datasets.
- Rolling multi-fold walk-forward optimization.
- Purged and embargoed validation where overlapping labels require it.
- Parameter sensitivity analysis.
- Monte Carlo simulation improvements.
- Bootstrap confidence intervals.
- Transaction cost modeling.
- Slippage sensitivity.
- Latency sensitivity.
- Fill modeling appropriate to available data.
- Robustness across market regimes.
- Out-of-sample performance analysis.
- Multiple-hypothesis testing correction.
- Overfitting diagnostics.
- Look-ahead bias prevention.
- Data leakage detection.

Support optimization methods where appropriate:

- Grid search.
- Random search.
- Bayesian optimization.
- Genetic algorithms.
- Multi-objective optimization.

Do not optimize exclusively for win rate.

Evaluate expectancy, net profit, profit factor, drawdown, trade count, robustness, and statistical uncertainty.

Do not claim profitability based solely on historical backtests.

# PHASE 8 — Machine Learning Engine

Create a modular machine learning subsystem that complements the existing C# engine.

Investigate suitable CPU-friendly implementations using Python, ONNX Runtime, ML.NET, or other compatible technologies.

Select the architecture based on actual project requirements and Windows compatibility.

Support:

- Logistic regression.
- Random forests.
- LightGBM or XGBoost.
- Clustering.
- Anomaly detection.
- Market regime classification.
- Pattern classification.
- Feature importance.
- Probability calibration.

Provide optional advanced time-series and neural network models without making GPU access mandatory.

Implement:

- Feature pipelines.
- Dataset versioning.
- Training jobs.
- Model registry.
- Model evaluation.
- Model comparison.
- Model export and import.
- Reproducible experiments.
- Out-of-sample prediction.
- Data leakage prevention.

The system must remain usable without machine learning dependencies installed.

Do not require Google Colab.

# PHASE 9 — Training Dataset Generator and AI Learning

Create a training data management system for future model improvement.

Generate separate datasets for:

1. Project-specific LLM knowledge.
2. MCP tool usage.
3. Quantitative research reasoning.
4. Verified research reports.
5. Historical signal classification.
6. Market pattern recognition.
7. Failed research examples and corrected conclusions.

Support:

- JSONL export.
- Parquet export.
- CSV export.
- Instruction-response datasets.
- Tool-calling conversation datasets.
- Feature-label datasets.
- Dataset deduplication.
- Quality validation.
- Provenance tracking.
- Train/validation/test separation.
- Secret and sensitive data removal.

Provide export formats compatible with supported fine-tuning frameworks such as Unsloth where appropriate.

Do not automatically train large language models.

Distinguish LLM fine-tuning from training numerical market prediction models.

# PHASE 10 — Databento and Historical Data Infrastructure

Inspect and extend existing Databento integration.

Support available and licensed data schemas, including where applicable:

- Trades.
- MBP-1.
- MBP-10.
- MBO.
- TBBO.
- OHLCV.
- Instrument definitions.

Implement:

- Local DBN file import.
- Historical data management.
- Incremental imports.
- Dataset manifests.
- Instrument mapping.
- Futures contract rollover handling.
- Exchange timestamps.
- Session calendars.
- Time-zone handling.
- Data gap detection.
- Duplicate detection.
- Data quality validation.
- Historical replay.
- Storage optimization.
- Historical order book reconstruction when the source schema supports it.

Use efficient columnar storage such as Parquet where appropriate.

Consider DuckDB or equivalent lightweight analytical storage without unnecessarily replacing the existing data architecture.

Prepare optional official Databento API integration.

Never initiate paid downloads without explicit user confirmation and cost information.

Do not fabricate historical Level 2 data from Level 1 data.

Respect market data licensing and redistribution restrictions.

# PHASE 11 — Lightweight NinjaTrader Gateway and Low-Latency Streaming

Inspect the existing NT8 Live Bridge.

Implement a lightweight standalone NinjaTrader AddOn using supported market data subscription APIs.

Requirements:

- No open charts required.
- No indicators required.
- No strategies required.
- No chart rendering.
- Operate with the authorized Rithmic connection and minimal NinjaTrader Control Center.
- Stream raw trades, bid/ask updates, and available market depth events.
- Preserve exchange and receipt timestamps.
- Preserve event ordering.
- Avoid blocking market data callbacks.

Investigate and benchmark:

- Named pipes.
- Binary TCP.
- Shared memory.
- Memory-mapped ring buffers.

Choose the simplest reliable low-latency transport based on measured results.

Implement:

- Compact binary serialization.
- Bounded queues.
- Backpressure handling.
- Sequence tracking.
- Dropped-event detection.
- Automatic reconnection.
- Order book resynchronization.
- Efficient memory management.
- Minimal logging on the critical path.

Keep all indicator calculations inside BRAIN.

Preserve the existing bridge as a fallback.

Investigate official direct market data APIs and lighter authorized alternatives to NinjaTrader, but do not impersonate NinjaTrader, bypass Rithmic application restrictions, or extract proprietary connectors.

Do not claim that NinjaTrader can be completely closed unless an authorized replacement connection is verified.

# PHASE 12 — Performance and Resource Optimization

Optimize for a Windows PC with limited hardware resources.

Implement:

- Incremental indicator calculation.
- Efficient caching.
- Worker threads or background processes where appropriate.
- Bounded memory usage.
- Efficient chart updates.
- Chart rendering throttling without dropping underlying market events.
- Separation of data ingestion, computation, and UI rendering.
- Asynchronous heavy research jobs.
- Efficient historical queries.
- Configurable CPU and memory limits.

Add a performance dashboard showing:

- CPU usage.
- RAM usage.
- Events per second.
- Queue backlog.
- Dropped events.
- Ingestion latency.
- Calculation latency.
- Chart rendering latency.
- End-to-end latency.
- p50, p95, and p99 latency.
- AI provider latency.
- Research job resource usage.

Benchmark using identical recorded market data.

Do not invent benchmark results.

# PHASE 13 — AI Research Workspace Improvements

Extend the existing AI Research workspace with integrated management panels:

- AI Chat.
- Providers.
- Subscription Accounts.
- Native Agent Runtimes.
- Model Router.
- Skills Manager.
- Knowledge Base.
- Research Plans.
- Agent Roles.
- Research Memory.
- Experiment History.
- Pattern Discovery.
- Signal Analysis.
- Strategy Optimization.
- Machine Learning.
- Training Datasets.
- Research Reports.
- Data Management.
- Performance Monitoring.

Avoid overwhelming the main navigation. Group related features logically.

Preserve the existing chart design, visual theme, and workflow.

Support:

- Streaming research progress.
- Tool execution inspection.
- Interactive result tables.
- Chart annotations.
- Signal highlighting.
- Research report export.
- Job cancellation.
- Experiment comparison.
- Evidence and source inspection.

All UI controls must connect to real functionality. Do not create misleading placeholder buttons.

# PHASE 14 — Security, Testing, and Windows Deployment

## Security

Perform a comprehensive security review.

Require authentication for externally accessible research and provider management endpoints.

Review the existing Cloudflare-connected backend, including legacy endpoints.

Implement:

- Server-side secret storage.
- Secure OAuth handling.
- Credential redaction.
- Permission boundaries.
- Request validation.
- Rate limiting.
- Resource limits.
- SSRF protection.
- Safe file imports.
- Safe GitHub skill imports.
- Prompt injection defenses.
- Restricted agent execution.
- Audit logging.

Do not expose API keys or OAuth tokens to browser JavaScript.

Do not expose an unauthenticated MCP endpoint.

Do not enable live automated order execution.

Do not permit arbitrary model-generated shell commands.

## Testing

Run:

- Existing regression tests.
- Build and lint.
- Unit tests.
- MCP integration tests.
- AI research integration tests.
- Mock ACP runtime tests.
- Provider routing tests.
- Authentication tests.
- Data import tests.
- Backtesting validation tests.
- Machine learning pipeline tests.
- Performance tests.
- Frontend integration tests.

Clearly distinguish real tests from mocked tests.

Do not claim successful Windows, NinjaTrader, subscription authentication, live market data, or GPU testing unless actually performed.

## Windows Deployment

Prepare:

- One-click Windows launcher.
- Dependency installation scripts.
- Environment configuration wizard.
- Runtime detection.
- Backend health checks.
- Cloudflare configuration guidance.
- Optional machine learning dependency setup.
- Database migrations.
- Backup and recovery.
- Safe upgrades.
- Troubleshooting documentation.

Preserve existing market data, user settings, provider credentials, and research history during upgrades.

# GLOBAL IMPLEMENTATION RULES

1. Inspect the actual repository before making changes.
2. Reuse existing implementations.
3. Preserve established C# indicator formulas and validated behavior.
4. Never fabricate numerical research results.
5. Keep numerical calculations inside deterministic research engines.
6. Use LLMs for reasoning, planning, hypothesis generation, and interpretation.
7. Maintain backward compatibility.
8. Prefer lightweight dependencies and modular architecture.
9. Do not require Google Colab or a dedicated GPU.
10. Use only officially authorized authentication and provider integrations.
11. Do not automatically incur API or data charges.
12. Preserve the existing Windows and Cloudflare deployment architecture.
13. Keep experimental features isolated behind feature flags.
14. Avoid introducing incomplete functionality that breaks existing workflows.
15. Verify every phase before marking it complete.

# EXECUTION STRATEGY

This is a master development specification, not a request to implement everything in one uncontrolled code generation pass.

First:

- Audit the current repository.
- Identify completed, partially completed, missing, and unsupported features.
- Identify dependencies between phases.
- Identify security and compatibility risks.
- Create DEVELOPMENT-ROADMAP.md.
- Create DEVELOPMENT-STATUS.md.
- Create a persistent implementation checklist.

Then implement the phases incrementally.

For every phase:

- Inspect relevant existing code.
- Implement working functionality.
- Run relevant tests.
- Fix regressions.
- Update documentation.
- Update DEVELOPMENT-STATUS.md.
- Record created and modified files.
- Record actual test results.
- Record remaining limitations.
- Identify features requiring Windows or real account access.

Do not repeatedly ask me to download the project for changes that can be completed and tested in the current development environment.

When real Windows hardware, NinjaTrader, Rithmic, paid accounts, or external authentication are required, prepare the implementation and mark the corresponding verification as pending.

If the current session cannot complete the entire roadmap, finish the current coherent phase, save the implementation state, and provide the exact next phase to resume.

Do not mark placeholder functionality or mocked authentication as completed.

Begin with the repository audit, development roadmap, and Phase 1 implementation. Continue through subsequent phases as safely as the development environment permits.