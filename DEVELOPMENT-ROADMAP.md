# BRAIN Studio — Master Development Roadmap

## Project Objective

Transform OrderFlow Brain Studio into a comprehensive, AI-powered quantitative trading research platform specializing in order flow, market microstructure, historical pattern discovery, signal combinations, backtesting, statistical validation, machine learning, and automated research — extending the existing verified C#/Node/MCP platform without breaking established indicator math or live workflows.

## Preserved Deployment Architecture

- **Windows PC Local Engine:** Runs the BRAIN Node/Express backend (`nq-brain-server.cjs`), C# calculation engine (`BrainStandaloneHost` / `OrderFlowContextBrain.cs`), historical compressed market data storage, and authorized local agent runtimes.
- **Market Data Input:** NinjaTrader 8 provides authorized Rithmic live market data (`127.0.0.1:4191`, transitioning to a chartless Control Center gateway in H7 / Neon); Databento `GLBX.MDP3` provides historical data.
- **Connectivity:** Cloudflare Tunnel connects the local Windows backend to the browser workspace.
- **AI Workloads:** External APIs and officially authorized subscription agent runtimes (Codex/ChatGPT Plus, Google Antigravity, OpenCode, generic ACP) routed transparently; Google Colab is NOT required.

---

## Program Structure & Current Sequencing

1. **Master Phases 1–3:** **IMPLEMENTED & VERIFIED**
2. **Active Track — Hydrogen Sprints (`H1–H8`):** Active architectural preparation for 6-month (`160`-file) Databento TBBO historical expansion, lossless disk/RAM compaction, rolling C# warmup, Combination Lab scaling, and Chartless NT8 Gateway foundation. See **`HYDROGEN-SPRINTS.md`**.
   - **H1 (Historical Data Audit):** **COMPLETE** (`HISTORICAL-DATA-REQUIREMENTS.md`, `HISTORICAL-IMPORT-AUDIT.md`)
   - **H2–H8:** In active queue (**Next: H2**).
3. **Temporarily Paused Master Phases (`4–14`):** Resume **Phase 4 (Knowledge Base & RAG)** upon completion of Hydrogen Sprints (or alongside verified historical store).
4. **Neon Sprints (`N1–N6`):** Reserved advanced track for binary IPC benchmarking, lock-free queues, reliable sequence/resync recovery, full `MBP-10`/`MBO` L2 historical book reconstruction, hardened chartless gateway, and real Windows p50/p95/p99 latency testing. See **`HYDROGEN-SPRINTS.md`**.

---

## Master Phases Ledger (Full Scope Preserved)

### PHASE 1 — Native Agent Runtimes and Subscription Authentication `[IMPLEMENTED & VERIFIED]`
- Reusable ACP client (`research/acp-client.cjs`), Codex / OpenAI runtime, Google Antigravity runtime, OpenCode & generic ACP adapters, Windows executable detection, streaming sessions, cancellation, separated coding vs research privilege boundaries.

### PHASE 2 — Intelligent Model Router `[IMPLEMENTED & VERIFIED]`
- Multi-runtime model router (`research/model-router.cjs`), modes (`Subscription First`, `Free First`, `Quality First`, `Speed First`, `Cost Optimized`, `Manual`), automatic fallback, health/cooldown tracking, context-window awareness, cost/budget caps, no silent switching to metered APIs.

### PHASE 3 — Advanced Skills System `[IMPLEMENTED & VERIFIED]`
- Modular `SKILL.md` + YAML frontmatter + `references/` + `examples/` loader (`research/skills-loader.cjs`), 16 verified BRAIN/Trading/Quant skills under `research/skills/`, secure GitHub & local importer (`research/skills-importer.cjs`), Skills Manager UI, dynamic task selection, Phase 4 retrieval manifest hooks.

### HYDROGEN SPRINTS (H1–H8) — Historical Scale, Lossless Storage & Chartless Gateway `[ACTIVE: H1 COMPLETE, NEXT H2]`
- **H1:** Historical Data Audit (Data Requirements Matrix + 160-file TBBO Import Audit + Roadmap alignment) — **COMPLETE**
- **H2:** Lossless `zstd` Tier-2 bar/quote storage, `.brain-cache` footprint deduplication, bounded LRU caches — **NEXT**
- **H3:** 160-file Databento `GLBX.MDP3` batch importer, `NQM6 -> NQU6 -> NQZ6` rollover, cross-UTC-midnight session continuity, quality validation — **PENDING**
- **H4:** Multi-day rolling warm-up (`5–10` sessions), `.ofbbo` (`OFB1`) support, C#/JS parity, Cairo/NY DST verification — **PENDING**
- **H5:** Out-of-core streaming Combination Lab (`135+` sessions under `< 512 MB` RSS) & scalable BRAIN MCP queries — **PENDING**
- **H6:** Historical Dataset Catalog UI, rollover/quality diagnostics, L1/TBBO clarity indicators — **PENDING**
- **H7:** Chartless NinjaTrader 8 Control Center AddOn foundation (preserving `BrainStudioLiveBridge.cs` fallback) — **PENDING**
- **H8:** Hydrogen integration benchmarks & verification handoff — **PENDING**

### PHASE 4 — Knowledge Base and RAG `[TEMPORARILY PAUSED FOR HYDROGEN]`
- Lightweight local RAG indexing project source, documentation, indicator/signal definitions, MCP docs, past experiments, reports, user docs; hybrid keyword + vector CPU-friendly retrieval without external API lock-in; KB UI; strict exclusion of secrets and raw ticks.

### PHASE 5 — Advanced Research Memory and Multi-Agent System `[TEMPORARILY PAUSED]`
- Persistent structured experiment & lineage database (hypotheses, dataset versions, conditions, verified metrics, deduplication); sequential/single-model multi-role agents (`Research Planner`, `Order Flow Analyst`, `Pattern Discovery Analyst`, `Quantitative Analyst`, `Strategy Optimizer`, `Statistical Validator`, `Risk Analyst`, `Report Writer`); bounded autonomous loops & approval gates.

### PHASE 6 — Automated Signal and Pattern Discovery `[TEMPORARILY PAUSED]`
- Event labeling, forward return MFE/MAE, conditional probabilities, mutual information, redundancy pruning, multiple-testing correction across bullish/bearish order-flow & footprint patterns.

### PHASE 7 — Advanced Backtesting and Strategy Optimization `[TEMPORARILY PAUSED]`
- Chronological train/validation/test splits, rolling multi-fold walk-forward, purged/embargoed CV, Monte Carlo & bootstrap CIs, slippage/latency sensitivity, multi-objective optimization (expectancy, PF, DD, statistical robustness).

### PHASE 8 — Machine Learning Engine `[TEMPORARILY PAUSED]`
- CPU-friendly ML subsystem (Logistic Regression, Random Forest, LightGBM/XGBoost, clustering, anomaly detection, regime classification, probability calibration, leak-free pipelines) with zero Google Colab or mandatory GPU requirement.

### PHASE 9 — Training Dataset Generator and AI Learning `[TEMPORARILY PAUSED]`
- JSONL/Parquet/CSV provenance-tracked datasets for project knowledge, tool-calling, quant reasoning, research reports, signal classification, and corrected conclusions without auto-training LLMs or leaking secrets.

### PHASE 10 — Databento and Historical Data Infrastructure `[ACTIVE VIA HYDROGEN H1–H6 + NEON N4]`
- Trades/TBBO/MBP-1/MBP-10/MBO/OHLCV schema support, DBN batch import, rollovers, manifests, quality validation, Parquet/compressed columnar optimization, optional confirmed Databento API (never auto-billed); L2 book reconstruction deferred to **Neon N4**.

### PHASE 11 — Lightweight NinjaTrader Gateway and Low-Latency Streaming `[ACTIVE VIA HYDROGEN H7 + NEON N1–N3, N5]`
- Chartless Control Center AddOn (H7 foundation); binary IPC benchmarking (Named Pipes vs Binary TCP vs Shared Memory/Mmap), lock-free queues, compact binary framing, sequence recovery & resync deferred to **Neon N1–N3, N5**.

### PHASE 12 — Performance and Resource Optimization `[PARTIAL IN HYDROGEN H2/H5 + NEON N6]`
- Incremental calculation, bounded RAM, worker separation, live CPU/RAM/backlog/p50-p95-p99 telemetry dashboard.

### PHASE 13 — AI Research Workspace Improvements `[TEMPORARILY PAUSED]`
- Logically grouped integrated research panels preserving existing chart theme and workflows, zero placeholder controls.

### PHASE 14 — Security, Testing, and Windows Deployment `[ONGOING PER SPRINT/PHASE]`
- External auth review across Cloudflare endpoints, SSRF/path/CSP hardening, real vs mocked test distinction, one-click Windows launcher & safe non-destructive upgrades.

---

## Global Implementation Rules
1. Inspect the actual repository before making changes; reuse verified existing code.
2. Preserve established C# indicator formulas and deterministic numerical engines.
3. Never fabricate research metrics, benchmark numbers, or historical Level 2 depth from L1/TBBO data.
4. Use official provider/API authentication only; never incur unapproved paid downloads or API usage.
5. Maintain Windows + Cloudflare deployment compatibility and lightweight dependencies.
6. Verify every sprint/phase with real automated checks before marking complete.
