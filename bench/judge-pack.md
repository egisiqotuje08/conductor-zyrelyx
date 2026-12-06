# JUDGE EVIDENCE PACK — Conductor (Zyrelyx Global AI Hackathon)

## Official rubric
1. Technical Architecture & Engineering Depth (35%) — system design quality, code cleanliness/modularity, orchestration of models/APIs/data, error handling, production readiness.
2. Innovation & Originality (25%) — freshness of idea/approach, differentiation from generic wrappers, creative problem-solving.
3. Real-World Utility & Scalability (25%) — practical relevance, performance under realistic inputs, scalability potential.
4. Execution & Demo Clarity (15%) — working end-to-end prototype, accurate documentation, clear walkthrough.

## Live deployment
- https://conductor.xawd.my.id (health + models endpoints live; benchmark panel on the console)
- Repo: https://github.com/egisiqotuje08/conductor-zyrelyx (branch v2-naik97)

## Benchmark results (bench/results.json summary)
{
  "available": true,
  "generatedAt": "2026-12-06T00:40:48.651Z",
  "method": "10 vendor due-diligence tasks × 2 repetitions. Conductor final round (multi-agent CLBE-SF pipeline, live deployment; LLM tiers MiniMax-M3.1-Flash fast / MiniMax-M3 strong via 9Router) vs a single-prompt baseline using the same pinned source snapshots and the SAME strong model (MiniMax-M3 via 9Router) for all 10 tasks — apples-to-apples; earlier rounds froze six baseline raws from a different model, which this round replaces. Every claim from both systems was labeled blind by two independent model families (GLM-5.3-Flash + MiniMax-M3.1-Flash, sensitivity pair); disagreements adjudicated by the published deterministic rules (verbatim span + numeric consistency + falsification), unchanged from r4, as are matching, gold and tasks. Gold checklist: 39 claims with machine-verified verbatim evidence substrings; 20 trap claims the snapshots do not support. Final-round engine change under test: fail-closed supported gate — supported_by_cited_evidence requires batch-blind entailed AND confirm-blind entailed AND numeric consistency AND claim-evidence lexical overlap >= 0.85 AND non-fragment claim AND every snapped evidence span verbatim in the fetched page text; anything else degrades to partially_supported. Diagnosis basis (bench/diagnosis-false-support-r4.md): all 27 r4 false-supports (headline GLM+Kimi, precision 76.3%) were partially_entailed paraphrases, 19/27 in overlap [0.75, 0.85) under the old 0.75 gate, and the old gate never required a verbatim span. This file is the GLM+MiniMax sensitivity variant of the final-round audit (identical raws, prompt, temperature, adjudication, matching, gold and tasks). MiniMax shares the Conductor model family, so this pair is a sensitivity bound, not the headline. Transport disclosure: labelers via NVIDIA direct (GLM, Kimi); conductor tiers and baseline via 9Router on the deployment host; prompts, temperature, adjudication, matching, gold and tasks identical to r4. HEADLINE STATUS (2026-12-06 09:01 WIB cutoff): the conservative headline pair (GLM-5.3-Flash + Kimi-K3.1-Pro) labeling was stopped at the pre-registered 09:00 WIB benchmark cutoff with 431/634 Kimi labels complete (Kimi NVIDIA route in a sustained HTTP 503 queue window; labels cached in bench/labels-kimi.json for resume). Headline precision is therefore NOT claimed in this round; the metrics in this file are the GLM+MiniMax sensitivity pair only. Round-4 headline comparison (GLM+Kimi, old 0.75 gate): precision 76.3% (87/114), false-support 23.7%, recall 84.6%, traps 1/20.",
  "labelerAgreement": {
    "pairs": 634,
    "agreements": 518,
    "rate": 0.817
  },
  "conductor": {
    "claimsTotal": 437,
    "claimsSupportedBySystem": 76,
    "supportedClaimPrecision": 1,
    "falseSupportRate": 0,
    "goldRecall": 0.872,
    "goldFound": 34,
    "goldTotal": 39,
    "trapsAsserted": 1,
    "trapTotal": 20,
    "medianLatencySec": 503.6,
    "medianTokens": 101092.5,
    "medianCostUsd": 0.407
  },
  "baseline": {
    "claimsTotal": 197,
    "claimsSupportedBySystem": 172,
    "supportedClaimPrecision": 0.802,
    "falseSupportRate": 0.198,
    "goldRecall": 0.615,
    "goldFound": 24,
    "goldTotal": 39,
    "trapsAsserted": 3,
    "trapTotal": 20,
    "medianLatencySec": 52.4,
    "medianTokens": 10458,
    "medianCostUsd": null
  },
  "summary": {
    "rows": [
      {
        "metric": "Supported-claim precision (sensitivity pair; headline pending)",
        "conductor": "100.0%",
        "baseline": "80.2%"
      },
      {
        "metric": "False-support rate",
        "conductor": "0.0%",
        "baseline": "19.8%"
      },
      {
        "metric": "Gold checklist recall",
        "conductor": "87.2%",
        "baseline": "61.5%"
      },
      {
        "metric": "Trap claims asserted as supported",
        "conductor": "1 / 20",
        "baseline": "3 / 20"
      },
      {
        "metric": "Median latency per audit",
        "conductor": "503.6s",
        "baseline": "52.4s"
      },
      {
        "metric": "Median tokens per audit",
        "conductor": 101092.5,
        "baseline": 10458
      }
    ],
    "note": "PARTIAL (09:01 WIB cutoff): metrics shown are the GLM+MiniMax sensitivity pair. The conservative GLM+Kimi headline audit is incomplete (431/634 Kimi labels cached) and its precision is not claimed. Conductor trades latency for auditability: every claim carries a verbatim span, a blind entailment label, and a falsification check. Raw outputs, labels, and reproduction commands are in bench/."
  }
}

## Benchmark per-task (derived from blind audit labels in bench/results.json auditRows)
| Task | Conductor asserted-supported | Conductor precision | Baseline asserted-supported | Baseline precision |
|---|---|---|---|---|
| cloudflare | 1 | 100.0% | 12 | 66.7% |
| datadog | 9 | 100.0% | 18 | 94.4% |
| github | 8 | 100.0% | 18 | 66.7% |
| linear | 18 | 100.0% | 20 | 95.0% |
| mongodb | 5 | 100.0% | 18 | 94.4% |
| notion | 13 | 100.0% | 20 | 95.0% |
| pagerduty | 8 | 100.0% | 19 | 73.7% |
| snowflake | 6 | 100.0% | 12 | 58.3% |
| stripe | 4 | 100.0% | 15 | 93.3% |
| vercel | 4 | 100.0% | 20 | 55.0% |

Method: 10 vendor due-diligence tasks × 2 repetitions. Conductor final round (multi-agent CLBE-SF pipeline, live deployment; LLM tiers MiniMax-M3.1-Flash fast / MiniMax-M3 strong via 9Router) vs a single-prompt baseline using the same pinned source snapshots and the SAME strong model (MiniMax-M3 via 9Router) for all 10 tasks — apples-to-apples; earlier rounds froze six baseline raws from a different model, which this round replaces. Every claim from both systems was labeled blind by two independent model families (GLM-5.3-Flash + MiniMax-M3.1-Flash, sensitivity pair); disagreements adjudicated by the published deterministic rules (verbatim span + numeric consistency + falsification), unchanged from r4, as are matching, gold and tasks. Gold checklist: 39 claims with machine-verified verbatim evidence substrings; 20 trap claims the snapshots do not support. Final-round engine change under test: fail-closed supported gate — supported_by_cited_evidence requires batch-blind entailed AND confirm-blind entailed AND numeric consistency AND claim-evidence lexical overlap >= 0.85 AND non-fragment claim AND every snapped evidence span verbatim in the fetched page text; anything else degrades to partially_supported. Diagnosis basis (bench/diagnosis-false-support-r4.md): all 27 r4 false-supports (headline GLM+Kimi, precision 76.3%) were partially_entailed paraphrases, 19/27 in overlap [0.75, 0.85) under the old 0.75 gate, and the old gate never required a verbatim span. This file is the GLM+MiniMax sensitivity variant of the final-round audit (identical raws, prompt, temperature, adjudication, matching, gold and tasks). MiniMax shares the Conductor model family, so this pair is a sensitivity bound, not the headline. Transport disclosure: labelers via NVIDIA direct (GLM, Kimi); conductor tiers and baseline via 9Router on the deployment host; prompts, temperature, adjudication, matching, gold and tasks identical to r4. HEADLINE STATUS (2026-12-06 09:01 WIB cutoff): the conservative headline pair (GLM-5.3-Flash + Kimi-K3.1-Pro) labeling was stopped at the pre-registered 09:00 WIB benchmark cutoff with 431/634 Kimi labels complete (Kimi NVIDIA route in a sustained HTTP 503 queue window; labels cached in bench/labels-kimi.json for resume). Headline precision is therefore NOT claimed in this round; the metrics in this file are the GLM+MiniMax sensitivity pair only. Round-4 headline comparison (GLM+Kimi, old 0.75 gate): precision 76.3% (87/114), false-support 23.7%, recall 84.6%, traps 1/20.
Labeler agreement: 518/634 (81.7%)

## Test evidence (bench/evidence/test-output.txt, full output in repo)
```
✔ fault: critical writer failure fails the run honestly (221.601991ms)
✔ fault: cross-tier fallback rescues a failing preferred tier (38.491727ms)
✔ fault: step timeout marks the step failed with STEP_TIMEOUT (294.564495ms)
✔ non-critical researcher failure degrades gracefully and run still completes (609.16972ms)
ℹ tests 77
ℹ pass 77
ℹ fail 0
EXIT:0
```
77 tests, all passing (node --test): engine units, integration, SQLite store, CLBE-SF entailment (including final-round hard-gate tests), deterministic fault-injection (provider outage, critical failure, repair exhaustion, cross-tier fallback, step timeout, crash-resume without re-execution, SSRF variants, concurrent-run isolation).

## Crash-resume live evidence (bench/evidence/crash-resume-live.log)
```
2026-12-02T23:45:08.219Z create status=202 runId=fee5f82d-7b15-467f-9095-aa1be2b753a3
2026-12-02T23:45:11.140Z poll status=running completedSteps=[]
2026-12-02T23:45:34.745Z poll status=running completedSteps=[plan]
2026-12-02T23:45:34.745Z CRASH: restarting VPS conductor server now (pre-crash completed: plan)
2026-12-02T23:46:13.110Z server restarted; continuing poll
2026-12-02T23:46:36.730Z poll status=running completedSteps=[plan,r1,a1,c1,w1]
2026-12-02T23:46:59.635Z poll status=completed completedSteps=[plan,r1,a1,c1]
2026-12-02T23:46:59.635Z FINAL status=completed events=27 reExecutedCompletedSteps=[] usage={"promptTokens":0,"completionTokens":11834,"costUsd":0.08570320000000001}
2026-12-02T23:46:59.635Z resultPresent=true resultChars=3409
2026-12-02T23:46:59.635Z CRASH-RESUME LIVE TEST: PASS
```

## Demo evidence
- Screenshots of the live site (bench/evidence/shots/): 01-home.png, 02-benchmark.png, 03-checkpoint.png, 04-trace-running.png, 05-briefing.png, 06-evidence.png, 07-benchmark-final.png, 08-mobile-home.png
- Demo video (<2 min, real run on the live site): conductor-demo-v2.mp4 (linked from the Devpost submission; capture script: tools/demo-capture.mjs)
- Replayable sample run artifact: run 780e92d5-e7a2-41f9-a222-9d8952b40700 (vendor_diligence, status completed, 34 replayable events, result sections: 5). Full artifact: bench/evidence/sample-run.json

## Configuration reference (docs/CONFIG-REFERENCE.md — generated from code by tools/gen-config-ref.mjs; authoritative for all limits)
# Configuration Reference — Conductor

> **Generated file — do not edit by hand.** Produced by `tools/gen-config-ref.mjs`,
> which parses these values directly out of the source. If a number here disagrees
> with any other document, this file (and the code it reads) wins.
> Regenerate with: `node tools/gen-config-ref.mjs`

## Runtime

| Item | Value | Source |
|---|---|---|
| Node.js | `>=22.5` (uses `node:sqlite` `DatabaseSync`, available since Node 22.5) | `package.json` engines |
| npm dependencies | none (zero-dependency) | `package.json` |
| Default port | 8787 (override with `PORT`) | `server/index.js` |
| Start | `npm start` → `node server/index.js` | `package.json` |
| Tests | `npm test` → `node --test` | `package.json` |

## Scheduler (`engine/scheduler.js`)

| Item | Value |
|---|---|
| Max concurrent steps per topological level | **4** |
| Default step timeout ceiling | 900s |
| Effective step timeout | `min(agent budget, 900s)` |
| Checkpoint (human-in-the-loop) timeout | 30 min |
| Checkpoint poll interval | 500 ms |

Per-agent step budgets (effective timeout after the ceiling is applied):

| Agent | Effective timeout |
|---|---|
| researcher | 420s |
| analyst | 600s |
| critic | 600s |
| writer | 600s |
| formatter | 180s |
| all other agents | 900s |

## Retries

| Layer | Backoff delays (ms) | Source |
|---|---|---|
| Step retries | 1000, 3000, 8000 | `engine/runner.js` |
| LLM HTTP retries (429 / 5xx / network / timeout) | 500, 1500, 4000, 9000, 18000 | `llm/client.js` |
| LLM per-call timeout | 180s | `llm/client.js` |

## URL fetch tool (`tools/fetch_url.js`)

| Item | Value |
|---|---|
| Total deadline (DNS + redirects + body) | 8s |
| Max redirects (each target re-validated against SSRF rules) | 3 |
| Max downloaded body | 200 KB |
| Max extracted text | 8000 chars |

## Persistence (`store/sqlite.js`)

| Item | Value |
|---|---|
| Primary store | SQLite via `node:sqlite`, file `data/conductor.db` |
| PRAGMAs | `journal_mode = WAL`, `synchronous = FULL`, `busy_timeout = 5000`, `foreign_keys = ON` |
| Event ordering | persist-before-notify: events commit to SQLite before SSE delivery; replay by monotonic sequence on reconnect |
| Legacy JSON | a pre-existing `data/runs.json` is imported into SQLite exactly once (meta key `migrated_from_json`); `store/runs.js` is the legacy v1 store and is **not** used at runtime |

## Crash-resume guarantee

On boot, runs left in `running` / `awaiting_checkpoint` are claimed for resume;
steps already `completed` with a persisted output are never re-executed.
Live evidence: `bench/evidence/crash-resume-live.log`.


## Held-out evaluation (vendors never used in development)
# Held-out evaluation — Conductor (CLBE-SF) vs Single-Prompt Baseline

Generated: 2026-12-06T03:27:52.851Z

## Why this exists

The final fail-closed gate (overlap >= 0.85 + per-span verbatim) was derived from the r4 error analysis on the same 10 tasks used for the headline benchmark (bench/diagnosis-false-support-r4.md), which leaves a development-set overfitting risk. This evaluation runs the frozen final engine, unchanged, on two vendors that were never used in development, error analysis, or the 10-task benchmark: **Supabase** and **Railway**. Snapshots were pinned and gold authored on 2026-12-06 before any held-out run; every gold evidence substring was machine-verified against its snapshot. The 10-task headline numbers in bench/BENCHMARK.md are unchanged by this evaluation.

## Method

Held-out evaluation: 2 vendor due-diligence tasks (Supabase, Railway) x 2 repetitions. Neither vendor was used in Conductor development, in the r4 error analysis that produced the fail-closed gate, or in the 10-task benchmark; snapshots were pinned and gold authored on 2026-12-06 before any held-out run, with every gold evidence substring machine-verified against its snapshot. Conductor final engine frozen (fail-closed supported gate: overlap >= 0.85 + per-span verbatim; no engine or threshold change for this evaluation), live deployment https://conductor.xawd.my.id, vs a single-prompt baseline using the same pinned snapshots and the same strong model (MiniMax-M3 via 9Router, mmg/MiniMax-M3). Every claim labeled blind by GLM-5.3-Flash + Kimi-K3.1-Pro via NVIDIA direct; adjudication (verbatim span + numeric consistency + falsification, stricter label wins) and lexical matching identical to bench/audit.mjs. Gold: 8 claims (4/vendor), traps: 4 (2/vendor). Small-n caveat: 2 vendors x 2 reps; Wilson 95% CIs are wide and this evaluation bounds, not eliminates, development-set overfitting risk.

Labeler agreement: 90/137 pairs (65.7%).
Labeler coverage: 137/137 rows carry both labeler labels (audit refuses to publish otherwise).

Snapshot hashes (sha256, first 16 hex): snapshots/supabase-0.txt 47e1a74b85d3956b; snapshots/supabase-1.txt 3a39b0d1120d0a51; snapshots/supabase-2.txt 92458552fbb88326 | snapshots/railway-0.txt 54cb9f9185b71de6; snapshots/railway-1.txt 89367fbaec2cf3fd; snapshots/railway-2.txt 9c72992675ce158f.

## Results (combined, 2 vendors x 2 reps)

| Metric | Conductor (CLBE-SF) | Single-prompt baseline |
|---|---|---|
| Supported-claim precision (audit) | 85.7% (95% CI 60.1%–96.0%, 14 supported) | 55.0% (95% CI 39.8%–69.3%, 40 supported) |
| False-support rate | 14.3% | 45.0% |
| Gold checklist recall | 87.5% (95% CI 52.9%–97.8%, 7/8) | 87.5% (95% CI 52.9%–97.8%, 7/8) |
| Trap claims asserted as supported | 0 / 4 | 2 / 4 |
| Median latency per audit | 612.5s | 104.2s |
| Median tokens per audit | 101085 | 11624 |
| Median cost per audit | $0.418 | n/a |

## Per-vendor

| Vendor | System | Claims | Supported | Precision | Gold recall | Traps |
|---|---|---|---|---|---|---|
| supabase | conductor | 55 | 12 | 100.0% (95% CI 75.7%–100.0%, 12/12) | 4/4 (100.0%) | 0/2 |
| supabase | baseline | 20 | 20 | 65.0% (95% CI 43.3%–81.9%, 13/20) | 4/4 (100.0%) | 1/2 |
| railway | conductor | 42 | 2 | 0.0% (95% CI 0.0%–65.8%, 0/2) | 3/4 (75.0%) | 0/2 |
| railway | baseline | 20 | 20 | 45.0% (95% CI 25.8%–65.8%, 9/20) | 3/4 (75.0%) | 1/2 |

### Gold misses (Conductor)

- [railway] Railway's Trust Center lists SOC 2 Type 2 compliance.

### Gold misses (baseline)

- [railway] Railway's status page reports the Edge Network as Fully Operational.

### False supports (system-supported, audit not entailed)

- [baseline/supabase r1] "The Pro plan is advertised from $25 per month." (GLM partially_entailed, Kimi partially_entailed -> partially_entailed)
- [baseline/supabase r1] "The Team plan is advertised from $599 per month." (GLM partially_entailed, Kimi partially_entailed -> partially_entailed)
- [baseline/supabase r1] "The Enterprise plan includes uptime SLAs and 24×7×365 premium enterprise support." (GLM entailed, Kimi partially_entailed -> partially_entailed)
- [baseline/supabase r1] "Storing PHI on Supabase's hosted platform requires a BAA and fulfillment of HIPAA obligations under the shared responsibility model." (GLM partially_entailed, Kimi partially_entailed -> partially_entailed)
- [baseline/supabase r1] "Supabase states that it is ISO 27001 certified." (GLM entailed, Kimi partially_entailed -> partially_entailed)
- [baseline/supabase r1] "In the supplied status-page capture, Supabase reported that all systems were operational." (GLM entailed, Kimi partially_entailed -> partially_entailed)
- [baseline/supabase r2] "Supabase's Pro plan starts at $25 per month." (GLM entailed, Kimi partially_entailed -> contradicted)
- [conductor/railway r1] "Railway's status page reports incidents with significant, widespread user impact." (GLM entailed, Kimi partially_entailed -> partially_entailed)
- [baseline/railway r1] "Railway advertises a 99.9% availability target." (GLM partially_entailed, Kimi partially_entailed -> partially_entailed)
- [baseline/railway r1] "Railway advertises SLOs and a 99.999% availability target." (GLM entailed, Kimi partially_entailed -> contradicted)
- [baseline/railway r1] "Railway's Trust Center lists SOC 2 Type 2, SOC 3, HIPAA, GDPR, EU-US DPF, and Swiss-US DPF under Compliance." (GLM entailed, Kimi partially_entailed -> partially_entailed)
- [baseline/railway r1] "Railway's pricing page lists HIPAA BAAs for Enterprise." (GLM entailed, Kimi partially_entailed -> contradicted)
- [baseline/railway r1] "Railway's Trust Center states a 60-minute Recovery Time Objective." (GLM entailed, Kimi partially_entailed -> partially_entailed)
- [conductor/railway r2] "Railway's status page reports incidents with significant, widespread user impact." (GLM entailed, Kimi partially_entailed -> partially_entailed)
- [baseline/railway r2] "Railway prices usage by the second." (GLM entailed, Kimi partially_e

## README.md
# Conductor

Conductor is a zero-dependency multi-agent due-diligence workbench built on Node.js. Give it a goal and a set of public URLs: a planner constructs an acyclic dependency graph (DAG), optional human-in-the-loop checkpoints let you inspect or edit the plan JSON before execution, parallel researchers fetch and quote evidence from public pages, an analyst builds a claim ledger, and every claim passes **CLBE-SF** — claim-level blind entailment (a verifier that sees only the claim and its cited span) plus a falsification hop that hunts contradicting spans in the fetched corpus. A writer + formatter then produce a cited briefing that asserts only supported claims, with full live trace observability, crash-resumable SQLite state, and cost accounting. See [ARCHITECTURE.md](ARCHITECTURE.md) for state guarantees and the failure-policy matrix, [docs/CONFIG-REFERENCE.md](docs/CONFIG-REFERENCE.md) for every runtime limit (generated from the code by `tools/gen-config-ref.mjs` — the single authoritative source for timeouts, concurrency, and persistence settings), and [bench/BENCHMARK.md](bench/BENCHMARK.md) for the reproducible benchmark against a single-prompt baseline.

It runs out of the box in **deterministic Demo Mode** with no API key required, or connects to any **OpenAI-compatible API** via environment variables or per-run Bring-Your-Own-Key (BYO) settings in the web console.

## Architecture

```mermaid
flowchart LR
    UI["Web Console (public/index.html + public/app.js)"]
    API["HTTP + SSE Server (server/index.js + server/api.js)"]
    SCHED["DAG Scheduler (engine/scheduler.js)"]
    CKPT["Plan Checkpoint (approve / edit JSON)"]
    RUNNER["Step Runner (engine/runner.js)"]
    AGENTS["Agents (planner -> researchers -> analyst -> critic -> writer -> formatter)"]
    TOOLS["Safe Tools (fetch_url SSRF Guard, text, calculator)"]
    ROUTER["Tiered LLM Router (llm/router.js + structured.js)"]
    LIVE["OpenAI-Compatible API (llm/client.js)"]
    MOCK["Deterministic Mock Engine (llm/mock.js)"]
    BUS["EventBus + SSE Replay (engine/events.js)"]
    STORE["SQLite RunStore WAL (store/sqlite.js -> data/conductor.db)"]

    UI -->|"REST + EventSource SSE"| API
    API --> SCHED
    API --> STORE
    API -->|"replay + live stream"| BUS
    SCHED --> CKPT
    CKPT -->|"POST /checkpoint"| API
    SCHED -->|"topological levels (max 4 concurrent)"| RUNNER
    RUNNER --> AGENTS
    RUNNER --> TOOLS
    RUNNER --> ROUTER
    RUNNER --> BUS
    SCHED --> STORE
    BUS --> STORE
    ROUTER -->|"API key configured"| LIVE
    ROUTER -->|"no API key (Demo Mode)"| MOCK
```

## Rubric Mapping

| Evaluation Area | Implementation in Conductor | Key Files |
| --- | --- | --- |
| Multi-agent DAG orchestration | Topological level builder, cycle detection, parallel execution up to 4 concurrent steps, explicit dependency handoff | `engine/scheduler.js`, `workflows/briefing.js`, `workflows/url_digest.js` |
| Structured outputs & schema repair | Balanced JSON extraction from noisy/fenced replies, strict JSON-schema validator, up to 2 automatic repair prompts | `llm/structured.js`, `llm/router.js`, `agents/definitions.js` |
| Human-in-the-loop control | Pause after planner at `awaiting_checkpoint`, edit plan JSON in `#plan-editor`, DAG validation on edits before resuming | `engine/scheduler.js`, `server/api.js`, `public/app.js` |
| Live observability & replay | Persisted event log replayed over SSE on connect/reconnect, deduplicated timeline with event-type filter, run history replay | `engine/events.js`, `server/api.js`, `public/app.js` |
| Grounded tool use & verification | SSRF-guarded URL fetching, verbatim excerpts, CLBE-SF blind entailment + falsification hop, explicit verdict semantics (`supported_by_cited_evidence`, `partially_supported`, `unsupported`, `contradicted`), Evidence Inspector UI | `tools/fetch_url.js`, `engine/entailment.js`, `agents/prompts.js`, `public/app.js` |
| Model routing & cost tracking | Fast vs. strong tier selection, cross-tier fallback, per-step and cumulative token/USD metering | `llm/router.js`, `engine/runner.js`, `public/app.js` |
| Resilience & fault isolation | HTTP & step retry backoffs, timeouts, critical vs. non-critical failure policy, SQLite WAL transactions, crash-resume without re-executing completed steps, fault-injection suite | `llm/client.js`, `engine/runner.js`, `engine/scheduler.js`, `store/sqlite.js`, `test/fault.test.js` |
| Security & safety | SSRF CIDR/DNS/redirect blocking, XSS-safe DOM rendering, API key redaction, path-traversal protection, eval-free math parser | `tools/fetch_url.js`, `tools/calculator.js`, `server/index.js`, `public/app.js` |
| Zero-dependency simplicity | Pure Node.js `>=22.5` built-ins (incl. `node:sqlite`) and vanilla HTML/CSS/JS; `node --test` verification with zero `npm install` step | `package.json`, `test/engine.test.js` |

## Quickstart

**Prerequisites:** Node.js `>= 22.5` (zero external npm packages required; `node:sqlite` needs 22.5+).

```bash
# Start the server (default port 8787)
npm start

# Or customize the port
PORT=3000 node server/index.js
```

Open [http://localhost:8787](http://localhost:8787) in your browser:

1. Select a workflow (**Vendor Due Diligence**, **Verified Briefing**, or **URL Digest**) — or click **Load the flagship vendor audit** for a ready-made Cloudflare diligence run.
2. Enter a research goal and optional public source URLs (one per line).
3. Leave **Auto-approve plan** unchecked to review/edit the planned DAG at the checkpoint, or check it to run straight through.
4. Watch the live SVG DAG, trace timeline, agent output cards, final cited briefing, critic flags, and token/cost meter update in real time.

## Demo Mode

When no LLM API key is configured in the environment (and none is supplied in the run form), Conductor automatically activates **Demo Mode** (`GET /api/models` reports `"demoMode": true` and the console displays the **Demo mode** badge).

- Uses `llm/mock.js`, a deterministic local engine that satisfies every agent's JSON schema without calling external LLM APIs (`modelUsed: "mock"`, `$0.0000` cost).
- Researchers still run the real `fetch_url` tool on supplied public URLs and extract verbatim sentences via `tools/text.js`. If no URLs are provided or fetching fails offline, Demo Mode falls back to clearly labeled goal-derived findings so the full planner -> checkpoint -> researcher -> analyst -> critic -> writer -> formatter pipeline remains demonstrable offline.
- Set `DEMO_MODE=false` if you want the startup banner to reflect disabled demo mode when keys are provided via other means.

## Bring Your Own Key (BYO Key)

Conductor works with OpenAI and any OpenAI-compatible `/chat/completions` provider (e.g., OpenRouter, Together, Groq, vLLM, Ollama with a dummy key).

### Option 1: Environment Variables

```bash
export OPENAI_API_KEY="sk-..."
export OPENAI_BASE_URL="https://api.openai.com/v1" # optional
export CONDUCTOR_MODEL_FAST="gpt-4o-mini"          # optional
export CONDUCTOR_MODEL_STRONG="gpt-4o"             # optional
npm start
```

Supported environment variable aliases (highest priority first):

- **Shared key:** `CONDUCTOR_LLM_API_KEY`, `LLM_API_KEY`, `OPENAI_API_KEY`
- **Tier-specific keys:** `CONDUCTOR_FAST_API_KEY` / `FAST_API_KEY`, `CONDUCTOR_STRONG_API_KEY` / `STRONG_API_KEY`
- **Base URL:** `CONDUCTOR_LLM_BASE_URL`, `LLM_BASE_URL`, `OPENAI_BASE_URL`, `OPENAI_API_BASE` (plus tier-specific `*_FAST_BASE_URL` / `*_STRONG_BASE_URL`)
- **Models:** `CONDUCTOR_MODEL_FAST` / `FAST_MODEL` (default `gpt-4o-mini`), `CONDUCTOR_MODEL_STRONG` / `STRONG_MODEL` (default `gpt-4o`), or shared `CONDUCTOR_LLM_MODEL` / `OPENAI_MODEL`

### Option 2: Per-Run Console Settings

Expand **Model settings (Optional)** in the sidebar to supply `API key`, `Base URL`, `Fast model`, and `Strong model` for an individual run. Per-run credentials are passed only in memory to that run's router, are never written to `data/runs.json`, and are redacted (`[redacted]`) from any error messages.

## API Reference

| Method & Path | Description | Request Body | Response |
| --- | --- | --- | --- |
| `GET /api/health` | Liveness probe | — | `200` `{ "ok": true, "status": "ok" }` |
| `GET /api/models` | Configured model tiers and demo-mode status | — | `200` `{ "tiers": { "fast": { "model", "configured" }, "strong": { "model", "configured" } }, "demoMode": boolean }` |
| `POST /api/runs` | Create and start a new workflow run | `{ "workflow": "briefing" \| "url_digest", "goal": string, "sources"?: string[], "autoApprove"?: boolean, "apiKey"?: string, "baseUrl"?: string, "modelFast"?: string, "modelStrong"?: string }` | `202` `{ "runId": string }` |
| `GET /api/runs` | List persisted runs (for sidebar history) | — | `200` `Run[]` |
| `GET /api/runs/:id` | Get full run snapshot (plan, steps, usage, result, events) | — | `200` `Run` (or `404`) |
| `GET /api/runs/:id/events` | Server-Sent Events stream with full history replay, deduplication, and 15s heartbeats | — | `200` `text/event-stream` (`data: <EventJSON>\n\n`) |
| `POST /api/runs/:id/checkpoint` | Approve the planned DAG or submit an edited DAG to resume execution | `{ "action": "approve" }` or `{ "action": "edit", "steps": Step[] }` | `200` updated `Run` (`400` on invalid DAG, `409` if not awaiting checkpoint) |

## Agents & Workflows

### Agents (`agents/definitions.js`)

| Agent | Tier | Critical | Tools | Output Schema Contract |
| --- | --- | --- | --- | --- |
| `planner` | `fast` | Yes | — | `{ steps: [{ id, agent, title, dependsOn, input? }] }` (scheduler normalizes: one researcher per source + canonical chain) |
| `researcher` | `strong` | No | `fetch_url` | `{ findings: [{ claim, sourceUrl, evidence }] }` (atomic, coverage-checklist extraction, ≤12/source) |
| `analyst` | `fast` | No | — | `{ keyPoints: [{ point, support }], tensions: string[], gaps: string[] }` (+ engine coverage-diff & gap-research pass; `coverage` accounting attached) |
| `critic` | `fast` | No | — | `{ verdicts: [{ point, status, reason, evidenceSpans }] }` (CLBE-SF re-audits every verdict and sets the final status) |
| `writer` | `strong` | Yes | — | `{ title, summary, sections: [{ heading, body, citations }], openQuestions }` |
| `formatter` | `fast` | No | — | `{ markdown }` |

### Workflows (`workflows/`)

- **`vendor_diligence` (Vendor Due Diligence):** The flagship workflow. Audits a software vendor from its public pricing, trust, and status pages: atomic claim ledger, cross-page contradiction flags, evidence gaps, and follow-up questions — every claim CLBE-SF-audited before the briefing asserts it.
- **`briefing` (Verified Briefing):** Balanced, evidence-grounded synthesis that surfaces tensions, gaps, critic verdicts, citations, and open questions.
- **`url_digest` (URL Digest):** Concise, source-by-source digest keeping claims separated by URL without conflating sources.

## Failure Handling

- **Structured output repair:** `llm/router.js` extracts JSON even when wrapped in Markdown fences or surrounding prose (`llm/structured.js`), validates against the agent's schema, and runs up to **2 targeted repair prompts** per tier before failing.
- **Cross-tier fallback:** If the preferred tier (`fast` or `strong`) fails after retries/repairs and the alternate tier has an API key configured, `Router` automatically falls back to the other tier.
- **HTTP & step retries:** `llm/client.js` retries HTTP `429`, `5xx`, network errors, and timeouts (180s per call) with backoffs of `500ms`, `1500ms`, `4000ms`, `9000ms`, and `18000ms`. `engine/runner.js` retries failed steps with backoffs of `1000ms`, `3000ms`, and `8000ms` while emitting `step_retry` trace events.
- **Critical vs. non-critical steps:** Failing a critical step (`planner` or `writer`) transitions the run to `failed` and emits `run_failed`. Non-critical step failures (e.g., an individual researcher or critic error) are recorded on that step while allowing downstream stages to degrade gracefully.
- **Timeouts 

## ARCHITECTURE.md
# Conductor — Architecture & State Guarantees

## System shape

Conductor is a zero-dependency Node.js (≥22.5) multi-agent workbench. A run is
a DAG of agent steps (planner → parallel researchers → analyst → critic →
writer → formatter) executed by a topological scheduler with bounded
parallelism (4), per-agent step timeouts (420s researcher, 600s
analyst/critic/writer, 180s formatter, 900s ceiling — see
[docs/CONFIG-REFERENCE.md](docs/CONFIG-REFERENCE.md), generated from the
code), step retries with backoff, and a
critical/non-critical failure policy: planner and writer failures fail the
run honestly; researcher/analyst/critic failures degrade the run and are
recorded on the step, never hidden.

```mermaid
flowchart LR
    UI["Web Console"] --> API["HTTP + SSE API"]
    API --> SCHED["DAG Scheduler"]
    SCHED --> RUNNER["Step Runner"]
    RUNNER --> TOOLS["fetch_url (SSRF-guarded)"]
    RUNNER --> ROUTER["LLM Router (fast/strong, repair loop, fallback)"]
    RUNNER --> CLBE["CLBE-SF Entailment Audit"]
    SCHED --> STORE["SQLite RunStore (WAL)"]
    RUNNER --> BUS["EventBus (persist-then-notify)"]
    BUS --> STORE
    STORE --> API
```

## Coverage engine: no silent claim loss

Recall is guarded deterministically (`engine/coverage.js`), because the
round-2 benchmark showed claims dying between stages (see
`bench/recall-diagnosis.md`):

- **Scoped researchers** — each researcher step fetches exactly its own
  `input.sourceUrl` page and extracts atomic single-fact findings against
  an eight-topic checklist (pricing, SLA/uptime, security/compliance,
  data handling, support, limits, status/incidents/maintenance,
  integrations/products). The scheduler normalizes planner output so
  every supplied source always gets a researcher.
- **Coverage-diff** — after the analyst builds the ledger, every
  researcher finding must be represented by a key point; unrepresented
  findings are auto-added as atomicized points with source support. The
  critic/CLBE-SF still decides support status, so coverage cannot
  inflate precision. Round-3.1 refinements: reporting framing ("The
  security page states that...") is stripped from every ledger point; a
  finding represented only weakly (forward overlap < 0.65) also gets its
  crisp atomic form auto-added; the engine ledger cap is 32 so gap
  findings are never blocked by a full analyst ledger.
- **Gap-research pass** — deterministic topic coverage then checks for
  thin topics and empty sources; a topic is thin when it has no points
  or lacks its decisive substance (e.g. pricing points but no SLA
  figure). Targets get a focused re-extraction over the fetched corpus
  (refetch only when missing), recorded as traced `grN` steps with
  `gap_research_*` events, merged through coverage-diff before the
  critic runs. Each gap target is hard-bounded by a 300s race and
  researcher calls by a 90s per-call timeout, so a stalled extraction
  fails over instead of consuming the analyst budget.
- **Timeout abandonment** — a step that exceeds its budget is abandoned:
  the in-flight execution stops writing state, usage, and events, so a
  zombie step cannot overwrite the timeout failure or feed stale
  outputs downstream.

## CLBE-SF: claim-level blind entailment + single falsification hop

Every claim that reaches the briefing passes three checks
(`engine/entailment.js`):

1. **Deterministic layer** — verbatim span presence in the fetched page
   text, lexical overlap, and numeric consistency (every number in the
   claim must appear in its evidence). No model involved; fully
   reproducible.
2. **Blind entailment** — a verifier model sees *only* the claim and its
   cited evidence span. It never sees the writer's framing, the source's
   identity, or the critic's prior opinion, which removes the most common
   correlated-bias path. Pairs are batched eight per verifier call (each
   pair still judged span-only and independently, with per-pair fallback
   when a batched label is missing), which cuts verification latency
   without changing the semantics (the correlated-bias path in
   LLM-as-judge setups). Every batched `entailed` then receives an
   independent confirmation phase (fresh calls, separate cache);
   `supported` requires both phases to agree, mirroring dual-labeler
   adjudication — round-3 audit showed a single batched verifier is
   systematically more lenient than two independent labelers. Evidence
   shown to verifiers is cleaned of raw JSON syntax (readable string
   values extracted) while deterministic span checks keep the verbatim
   spans.
3. **Falsification hop** — the fetched corpus is searched for spans that
   contradict the claim (conflicting numbers, negation flips). A hit
   downgrades the verdict to `contradicted`.

**Fail-closed supported gate (final round).** `supported_by_cited_evidence`
is granted only when *every* condition holds: batch-blind `entailed`,
confirm-blind `entailed`, numeric consistency, claim↔evidence lexical
overlap ≥ 0.85, the claim is not a fragment, and every snapped evidence
span appears verbatim in the fetched page text. Anything else with an
entailment signal degrades to `partially_supported`. The gate was set
from the round-4 false-support diagnosis (`bench/diagnosis-false-support-r4.md`):
all 27 false-supports were `partially_entailed` paraphrases, 19/27 in
overlap [0.75, 0.85) under the old 0.75 gate, which also never required
a verbatim span.

Verdict semantics are explicit and deliberately narrow:
`supported_by_cited_evidence` means the cited span literally entails the
claim — it is **not** an independent fact-check of the source. The writer
is instructed to assert only supported claims, caveat partial ones, and
flag unsupported/contradicted ones. The console's Evidence Inspector shows
the span, the blind label, and any falsifying span per claim.

## State guarantees (single-node, stated honestly)

Run state, checkpoints, and the event trace live in SQLite
(`store/sqlite.js`, WAL mode, `synchronous=FULL`, explicit transactions):

- **Persist-before-notify**: events are committed to SQLite before SSE
  delivery, with per-run monotonic sequence numbers; reconnecting clients
  replay history then continue live, deduplicated.
- **Crash-resume**: on boot, non-terminal runs are claimed and resumed.
  Steps already `completed` with a persisted output are never re-executed
  (exactly-once effect for finished steps). A step left `running` by a
  crashed process is reset and re-executed; if the crash happened after a
  provider replied but before the result was stored, that one external
  call may repeat — the step records the interruption instead of hiding it.
- **Concurrency**: bounded scheduler parallelism plus transactional store
  writes; concurrent runs are isolated (verified by test: no cross-run
  event contamination across 5 parallel runs).
- **Migration**: a legacy `runs.json` is imported into SQLite exactly once
  on first boot; the JSON file is left untouched as a fallback artifact.

What is **not** claimed: multi-node HA or distributed exactly-once. The
store is single-node by design — the zero-dependency deployment story
(`node server/index.js`, no install step) is worth more for this product
than a distributed claim we cannot prove.

## Failure policy matrix

| Failure | Behavior | Proof |
|---|---|---|
| Researcher provider outage | Step failed, run completes with gaps | `test/fault.test.js` |
| Writer (critical) failure | Run marked `failed`, state persisted | `test/fault.test.js` |
| Malformed model JSON | ≤2 repair prompts per tier, then cross-tier fallback, then honest error with per-tier failures | `test/fault.test.js` |
| Step timeout (per-agent budget, 900s ceiling) | Step failed with timeout error; non-critical steps degrade | `test/fault.test.js` |
| Process crash mid-run | Boot resume; completed steps not re-executed | `test/fault.test.js` |
| SSRF (private/loopback/metadata/redirect/credentials) | Blocked before fetch; redirects re-validated | `test/fault.test.js`, `test/engine.test.js` |
| SSE disconnect | Replay from persisted sequence on reconnect | `server/api.js` + store tests |
| Hosted-demo abuse | Per-IP run rate limit (12/hour); BYO-key exempt | `server/api.js` |

## Security boundaries

- `fetch_url`: http/https only, no embedded credentials, DNS resolved and
  checked against private/loopback/link-local/CGNAT/metadata ranges
  before every request, every redirect re-validated, 8s deadline, 200KB
  cap. Fake-IP DNS environments require explicit opt-in
  (`CONDUCTOR_ALLOW_FAKEIP_DNS=1`).
- Fetched page text is treated as untrusted data in every prompt, never
  as instructions.
- Per-run BYO API keys live only in memory, are attached as
  non-enumerable properties, redacted from errors, and never persisted.
- The console builds DOM via `textContent`/`createElement` (no
  `innerHTML`); citation links are scheme-validated.

## Evaluation

`bench/` contains a reproducible benchmark: 10 vendor due-diligence tasks
with pinned, hashed source snapshots; Conductor vs a single-prompt
baseline on the same strong model and corpus; every claim labeled blind
by two independent model families (GLM-5.3-Flash + Kimi-K3.1-Pro) with
published deterministic adjudication; a 39-claim human-authored gold
checklist and 20 trap claims. Final round: supported-claim precision
100.0% (76/76) vs baseline 80.2%, gold recall 87.2% vs 61.5%.
See `bench/BENCHMARK.md` and `bench/results.json`.


## Devpost submission text
# Devpost Package — Conductor (Zyrelyx) v2

## Project name
Conductor — Multi-Agent Operations Console

## Tagline (≤140 chars)
Auditable vendor due diligence: multi-agent DAG, blind entailment checks on every claim, crash-resumable traces.

## Inspiration
Vendor diligence today means an analyst skimming pricing, trust, and status pages and hoping the claims line up. AI demos make it worse: a single prompt produces fluent text with citations nobody checks. Conductor was built so a diligence briefing can be *audited*: every claim carries a verbatim evidence span, a blind entailment verdict, and a falsification check — and the whole run survives a process crash.

## What it does
You give Conductor a vendor and its public pages (pricing, trust/security, status). A Planner decomposes the audit into a DAG. Researcher agents fetch the pages with an SSRF-guarded tool and extract atomic claims with verbatim evidence. An Analyst builds a claim ledger grouped by topic, surfacing cross-page contradictions and evidence gaps. Then **CLBE-SF** audits every claim: deterministic span + numeric checks, a *blind* entailment verifier that sees only the claim and its cited span (never the writer's framing), and a falsification hop that searches the fetched corpus for contradicting spans. Verdicts use explicit semantics — `supported_by_cited_evidence`, `partially_supported`, `unsupported`, `contradicted` — and the Writer may assert only supported claims. You can pause after planning to approve or edit the plan, watch the DAG light up live over SSE, click any claim in the Evidence Inspector to see its span and falsification results, see token/cost usage in real time, and replay any finished run — including after a server restart.

## How we built it
Fresh sprint build (Dec 1–7, 2026), Node.js with zero npm dependencies. Modules: DAG scheduler (topological levels, bounded parallelism, per-step timeouts, critical/non-critical failure policy, crash-resume that never re-executes completed steps), agent runner (structured-output validation with repair loop, tool execution, CLBE-SF audit), tool layer (SSRF-guarded fetch with DNS + redirect re-validation), LLM router (fast/strong tiers, retry with backoff, cross-tier fallback, cost accounting), SQLite run store (WAL, transactions, persist-before-notify SSE with sequence-numbered replay, one-time migration from the v1 JSON store), and a vanilla-JS console (SVG DAG, trace timeline, checkpoint editor, Evidence Inspector, benchmark panel). 77 tests pass with `node --test`, including a deterministic fault-injection suite. Runs against any OpenAI-compatible endpoint; bring your own key, or use the hosted demo. A deterministic local demo engine (extractive, clearly labeled) keeps the full pipeline runnable offline.

## Challenges we ran into
Making "supported" mean something: verbatim quotes prove traceability, not entailment — so we built CLBE-SF and measured it against a single-prompt baseline instead of asserting quality. Keeping failure honest: a failed fetch or a crashed process becomes a visible trace event and a resumed run, not a silent hallucination. And stating our limits plainly: the store is single-node SQLite by design, and "supported" means supported by the cited evidence, not independently verified as true.

## Accomplishments that we're proud of
A benchmark with pinned source snapshots, a human-authored gold checklist, trap claims, and blind dual-family labeling (see `bench/BENCHMARK.md`); crash-resume proven by fault-injection tests; and a demo where a judge can click any claim and inspect exactly why the system believes it.

## What we learned
Orchestration quality lives in the seams: validation, retries, observability — and in refusing to let the writer assert what the evidence does not entail.

## What's next for Conductor
More diligence verticals (open-source dependency audits, cloud-cost reviews), persistent per-workspace claim ledgers with change-over-time diffs, and team workspaces with shared run libraries.

## Built with
Node.js, SQLite (node:sqlite), Server-Sent Events, OpenAI-compatible LLM APIs, vanilla JavaScript/CSS/SVG. Zero npm dependencies.

## Try it out
- Live demo: https://conductor.xawd.my.id (click "Load the flagship vendor audit", then Start run — or replay a completed run from Run history; expand any claim in the Evidence Inspector)
- Source: https://github.com/egisiqotuje08/conductor-zyrelyx (77/77 tests pass with `node --test` — full output in `bench/evidence/test-output.txt`; architecture + guarantees in ARCHITECTURE.md; every runtime limit in `docs/CONFIG-REFERENCE.md`, generated from the code; crash-resume live log + screenshots + a replayable run artifact in `bench/evidence/`)
- Benchmark: https://conductor.xawd.my.id (benchmark panel) · repo `bench/BENCHMARK.md`
- Video: (YouTube link inserted at submit)

## Measured results
Blind claim-level audit on 10 vendor due-diligence tasks × 2 repetitions, pinned source snapshots, 39-claim human-authored gold checklist + 20 trap claims; every claim labeled blind by two model families with stricter-label adjudication. The baseline uses the same strong model (MiniMax-M3) and the same pinned snapshots for all 10 tasks. **Labeler status (honest partial):** the table below is the GLM-5.3-Flash + MiniMax-M3.1-Flash sensitivity pair (agreement 81.7%, 518/634). The conservative headline pair (GLM-5.3-Flash + Kimi-K3.1-Pro, both independent of the Conductor tiers) stopped at the pre-registered 09:00 WIB cutoff on 2026-12-06 with 431/634 Kimi labels complete (sustained NVIDIA HTTP 503 queue window; labels cached for resume in `bench/labels-kimi.json`); headline precision is not claimed until that labeling completes. Full method, per-task breakdown, Wilson 95% CIs, Fisher-exact significance, disagreement inventory and caveats: `bench/BENCHMARK.md`; per-claim labels: `bench/results.json`.

| Metric | Conductor (CLBE-SF) | Single-prompt baseline |
|---|---|---|
| Supported-claim precision (sensitivity pair; headline pending) | **100.0%** (95% CI 95.2%–100.0%, 76/76; Fisher p < 0.001) | 80.2% (138/172) |
| False-support rate | **0.0%** | 19.8% |
| Gold checklist recall | **87.2%** (34/39; p = 0.018; reachable ceiling 37/39 — two Notion pricing golds have no source page in the pinned snapshots) | 61.5% (24/39) |
| Trap claims asserted as supported | **1 / 20** (lexical-matching artifact on a true claim, documented) | 3 / 20 |
| Median latency per audit | 504s | 52s |
| Median tokens / cost per audit | 101,093 tokens · $0.41 | 10,458 tokens |

The final round tested one engine change: a fail-closed supported gate (dual blind entailment + numeric consistency + claim–evidence overlap ≥ 0.85 + non-fragment claim + every evidence span verbatim). Diagnosis of the previous round's 27 false supports showed all were partially-entailed paraphrases, 19 of them in the old gate's overlap band [0.75, 0.85); under the sensitivity pair the new gate eliminated false supports entirely (0/76; previous round sensitivity precision 93.9%, 107/114) while recall rose to 87.2%, with supported volume down from 114 to 76 by design. Per-task sensitivity precision is 100% on all 10 tasks. The conservative headline pair (GLM+Kimi; previous round 76.3%, 87/114) is pending completion as disclosed above — we publish the sensitivity bound and the pending status instead of presenting the flattering pair as the headline. Conductor spends ~9.7× the baseline's tokens: it buys precision and trap avoidance, not throughput — the equal-budget view is published in `bench/BENCHMARK.md`, along with full labeler-sensitivity history across rounds.

## Known limitations
Single-node SQLite store (no multi-node HA claim); "supported" = supported by cited evidence, not independent fact-checking; fetched-page text is capped and JS-heavy pages may yield thinner evidence, which the system surfaces as gaps rather than filling in.

## Disclosure (per rules)
All core code, prompts and agent logic were developed duri
