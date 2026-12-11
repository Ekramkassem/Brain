# OrderFlow Brain Studio — Development Status Tracker

## Current Program Focus
- **Phases 1–3:** **IMPLEMENTED & VERIFIED**
- **Phase 4 (Knowledge Base & RAG) and Phases 5+:** **TEMPORARILY PAUSED** pending completion of the **Hydrogen Sprints (`H1–H8`)**.
- **Active Track:** **Hydrogen Sprint Program** (Historical data expansion to `160`-file `GLBX.MDP3` `NQ` `TBBO` dataset, lossless disk/RAM optimization, multi-month engine/backtest scaling, and chartless NT8 gateway foundation).
- **Latest Completed Sprint:** **Hydrogen H1 (Historical Data Audit)** — **COMPLETE**
- **Next Sprint:** **Hydrogen H2 (Lossless Storage Compaction, Bounded Caches & Derived Deduplication)**

---

## Quick Phase & Sprint Overview

| Track / Phase | Scope | Status |
|---|---|---|
| **Phases 1–2** | Model Connection, Subscriptions, Native ACP Runtimes (Codex, Antigravity, OpenCode), Multi-Runtime Model Router, Encrypted Vault, BRAIN MCP (17 Tools) & AI Research Workspace | **IMPLEMENTED & VERIFIED** |
| **Phase 3** | Advanced Modular Skills System (`SKILL.md`, YAML frontmatter, `references/`, `examples/`), 16 Verified BRAIN Skills, Secure GitHub & Local Importer, Skills Manager UI, Dynamic Selection & Phase 4 Hooks | **IMPLEMENTED & VERIFIED** |
| **Hydrogen H1** | Historical Data Audit: Full Indicator/Signal Requirements Matrix (`HISTORICAL-DATA-REQUIREMENTS.md`), Databento Import/Storage/Parity Audit (`HISTORICAL-IMPORT-AUDIT.md`), Hydrogen H1–H8 & Neon Sprint Roadmap (`HYDROGEN-SPRINTS.md`, `DEVELOPMENT-ROADMAP.md`) | **COMPLETE** |
| **Hydrogen H2–H8** | Lossless `zstd` Store & Cache LRU (`H2`), 160-file Batch Importer & Rollover (`H3`), Rolling Warm-up & `.ofbbo` (`H4`), Multi-Month Combination Lab & MCP Scaling (`H5`), Dataset Catalog UI (`H6`), Chartless NT8 Gateway Foundation (`H7`), Integration Verification (`H8`) | **PENDING (NEXT: H2)** |
| **Neon Sprints (N1–N6)** | Binary IPC Benchmarking (Named Pipes / Binary TCP / Shared Memory), Concurrent Lock-Free Queues, Sequence Recovery, Full `MBP-10`/`MBO` Historical L2 Book Reconstruction, Hardened NT8 Gateway, Real Windows Latency Benchmarks | **RESERVED (POST-HYDROGEN)** |
| **Phase 4** | Local Knowledge Base & Lightweight RAG Indexing (`source`, `docs`, `indicators`, `signals`, `skills/manifest`) | **TEMPORARILY PAUSED (RESUMES AFTER HYDROGEN)** |
| **Phases 5–9** | Advanced Research Memory & Multi-Agent System, Autonomous Pattern Discovery, Walk-Forward Optimization, ML Engine, Training Dataset Generator | **TEMPORARILY PAUSED** |
| **Phases 10–14** | Full Databento Infrastructure, Gateway Hardening, Telemetry, Workspace Integration, Security & Windows Deployment | **IN PROGRESS VIA HYDROGEN / NEON & PER-SPRINT** |

---

## Hydrogen H1 Verification Ledger (Completed)

### Audit Deliverables Created / Updated (Zero Source Code Changes)
- **`HISTORICAL-DATA-REQUIREMENTS.md`**: Full matrix covering every C# indicator (`AtasHvnProfileNT8`, `AtasHeavyAbsorptionNT8`, `CVDDivergencePro`, `smartDeepEffortsNQ`/`OrderFlowSniperEngine`), every `OrderFlowContextBrain.cs` sub-module/strip/HUD/rule (`114` frozen `AgreementRules`: `90` L1/TBBO active vs `24` strictly L2 `0x8UL`), all `18` `app/indicators-engine.js` indicators + Cairo `1m/5m/15m/30m` projections, and all `54` `IND:*` Combination Lab atoms across `Trades`, `TBBO`, `MBP-1`, `MBP-10`, and `MBO`.
- **`HISTORICAL-IMPORT-AUDIT.md`**: End-to-end audit of `nq-databento-tbbo.cjs`, `nq-brain-server.cjs`, `BrainStandaloneHost`, `BrainStudioLiveBridge.cs`, and `nq-combination-engine.cjs` identifying 10 concrete blockers for the `160`-file `2026-06-11..2026-12-11` (`NQM6 -> NQU6 -> NQZ6`) dataset — including the critical UTC-midnight cross-file `fs.writeFileSync` session overwrite bug, naive futures contract selection, `bid_sz_00`/`ask_sz_00` omission, `72 MB` → `~1.1–1.4 GB` `.brain-cache` bloat, unbounded `sessionMemCache`/`labSessionMemCache` OOM risks, warmup depth gaps, C#/JS inside-spread sticky vs unclassified aggressor parity, and concrete H2 lossless storage design saving ~`1.3–1.6 GB` disk.
- **`HYDROGEN-SPRINTS.md` & `DEVELOPMENT-ROADMAP.md`**: Complete 8-sprint Hydrogen specification (`H1–H8`) + explicit Neon Sprint (`N1–N6`) reservations reconciled with Master Phases `1–14`.

### Baseline Automated Verification Results (Clean Pre-Hydrogen Codebase)
| Command / Suite | Result | Details |
|---|---|---|
| `npm run build` | **PASS** | `node --check` syntax validation across core backend targets |
| `npm run lint` | **PASS** | Full backend, frontend, MCP, research & test syntax validation |
| `npm run test:indicators` | **PASS (8/8)** | `test/indicators-engine.test.cjs` |
| `npm run test:mtf` | **PASS (5/5)** | `test/mtf-profiles.test.cjs` |
| `npm run test:skills` | **PASS (6/6)** | `research/test/skills-system.test.cjs` |
| `npm run test:router` | **PASS (5/5)** | `research/test/runtimes-router.test.cjs` |
| `npm run test:mcp` | **PASS (3/3)** | `mcp/test/brain-mcp.test.cjs` |
| `npm run test:research` | **PASS (5/5)** | `research/test/research-agent.test.cjs` |
| **Total Test Cases** | **32 / 32 PASS** | All 6 automated suites passing cleanly |

### Environment & Data Boundaries
- **Purchased `160`-file Databento `GLBX.MDP3` `NQ` `TBBO` dataset (`~1.3 GB` `.dbn.zst`, `2026-06-11..2026-12-11` UTC) is NOT yet stored in this workspace.** Currently present local data consists of `9` Range-40 sessions (`2026-11-25`..`2026-12-10`, `~14 MB` bars JSON + `72 MB` `.brain-cache`).
- Live Windows host verification (`BrainStandaloneHost.exe` `net8.0-windows`, NinjaTrader 8 Control Center Rithmic live bridge on `127.0.0.1:4191`, real Windows SSD/RAM benchmarks on the full `160`-file import) remains a Windows-host target outside this headless Linux build/test environment.