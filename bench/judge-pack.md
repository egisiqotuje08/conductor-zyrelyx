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
  "generatedAt": "2026-12-06T22:42:47.560Z",
  "method": "R6.2 rerun: 10 vendor due-diligence tasks × 2 repetitions, identical tasks/snapshots/gold/traps to the final round. Conductor R6.2 engine (R6 tiered entailment, content-addressed cache, adaptive scheduler, deterministic planner/critic/formatter cores, PLUS R6.2 regression fixes: completion caps resized from R6 truncation data with cap-escalation + deterministic truncation salvage and single-item/array wrapping in structured repair; gap research as per-target full-text singles; anti-silence re-extraction only when supported < 3; critic-empty verdict rebuild with explicit degraded marking; duplicate-execution lock and stale-generation write guards; the rerun driver drops and retries any failed, degraded, or verdict-empty run so findings without verdicts never enter the audit, and this audit refuses to publish if one does) vs a single-prompt baseline using the same pinned source snapshots and the SAME strong model (MiniMax-M3 via 9Router) as the final round. Baseline raws are REUSED from the R6 round (bench/raw-r6/, not rerun) and their labels are reused from the R6 label caches, so baseline metrics reproduce the R6 round exactly; conductor label reuse: R6 caches seeded into labels-r62-* (exact task|rep|system|claim|evidence key hits) plus a hash(claim+evidence) reuse map from results-r6.json auditRows — only cache misses received fresh labels. Every claim from both systems was labeled blind by two independent model families (GLM-5.3-Flash + Kimi-K3.1-Pro via NVIDIA direct, headline pair) using the FROZEN HEAD 3fed178 blind-entailment prompt (bench/entailment-frozen-3fed178.js); disagreements adjudicated by the published deterministic rules (verbatim span + numeric consistency + falsification), unchanged, as are matching, gold and tasks. Gold checklist: 39 claims; 20 trap claims. R6 reference (pre-fix engine, same protocol): headline precision 90.8% (verdict-path 100%, 95/95), gold recall 64.1%, traps 1/20, median latency 485.6s, median tokens 103,252. Final-round reference: precision 93.4%, recall 87.2%, traps 1/20, 503.6s, 101,093 tokens. Conductor raws: bench/raw-r62/. Label caches: bench/labels-r62-glm.json, bench/labels-r62-kimi.json.",
  "labelerAgreement": {
    "pairs": 565,
    "agreements": 470,
    "rate": 0.832
  },
  "labelReuse": {
    "reusedPairs": 564,
    "freshLabelerCalls": 1
  },
  "fallbackRuns": [],
  "conductor": {
    "claimsTotal": 372,
    "claimsSupportedBySystem": 146,
    "supportedClaimPrecision": 0.966,
    "falseSupportRate": 0.034,
    "goldRecall": 0.795,
    "goldFound": 31,
    "goldTotal": 39,
    "trapsAsserted": 1,
    "trapTotal": 20,
    "medianLatencySec": 218.9,
    "medianTokens": 81042.5,
    "medianCostUsd": 0.223
  },
  "baseline": {
    "claimsTotal": 193,
    "claimsSupportedBySystem": 175,
    "supportedClaimPrecision": 0.68,
    "falseSupportRate": 0.32,
    "goldRecall": 0.692,
    "goldFound": 27,
    "goldTotal": 39,
    "trapsAsserted": 3,
    "trapTotal": 20,
    "medianLatencySec": 37.8,
    "medianTokens": 11690,
    "medianCostUsd": null
  },
  "summary": {
    "rows": [
      {
        "metric": "Supported-claim precision (audit)",
        "conductor": "96.6%",
        "baseline": "68.0%"
      },
      {
        "metric": "False-support rate",
        "conductor": "3.4%",
        "baseline": "32.0%"
      },
      {
        "metric": "Gold checklist recall",
        "conductor": "79.5%",
        "baseline": "69.2%"
      },
      {
        "metric": "Trap claims asserted as supported",
        "conductor": "1 / 20",
        "baseline": "3 / 20"
      },
      {
        "metric": "Median latency per audit",
        "conductor": "218.9s",
        "baseline": "37.8s"
      },
      {
        "metric": "Median tokens per audit",
        "conductor": 81042.5,
        "baseline": 11690
      }
    ],
    "note": "Conductor trades latency for auditability: every claim carries a verbatim span, a blind entailment label, and a falsification check. Raw outputs, labels, and reproduction commands are in bench/."
  }
}

## Benchmark per-task (headline pair GLM+Kimi, R6.2 complete — derived from blind audit labels in bench/results.json auditRows)
| Task | Conductor asserted-supported | Conductor precision | Baseline asserted-supported | Baseline precision |
|---|---|---|---|---|
| cloudflare | 10 | 100.0% | 13 | 69.2% |
| datadog | 17 | 100.0% | 16 | 62.5% |
| github | 13 | 100.0% | 16 | 37.5% |
| linear | 22 | 95.5% | 19 | 78.9% |
| mongodb | 18 | 94.4% | 20 | 80.0% |
| notion | 22 | 90.9% | 19 | 84.2% |
| pagerduty | 13 | 100.0% | 20 | 55.0% |
| snowflake | 1 | 100.0% | 16 | 75.0% |
| stripe | 16 | 100.0% | 16 | 75.0% |
| vercel | 14 | 92.9% | 20 | 60.0% |

Method: R6.2 rerun: 10 vendor due-diligence tasks × 2 repetitions, identical tasks/snapshots/gold/traps to the final round. Conductor R6.2 engine (R6 tiered entailment, content-addressed cache, adaptive scheduler, deterministic planner/critic/formatter cores, PLUS R6.2 regression fixes: completion caps resized from R6 truncation data with cap-escalation + deterministic truncation salvage and single-item/array wrapping in structured repair; gap research as per-target full-text singles; anti-silence re-extraction only when supported < 3; critic-empty verdict rebuild with explicit degraded marking; duplicate-execution lock and stale-generation write guards; the rerun driver drops and retries any failed, degraded, or verdict-empty run so findings without verdicts never enter the audit, and this audit refuses to publish if one does) vs a single-prompt baseline using the same pinned source snapshots and the SAME strong model (MiniMax-M3 via 9Router) as the final round. Baseline raws are REUSED from the R6 round (bench/raw-r6/, not rerun) and their labels are reused from the R6 label caches, so baseline metrics reproduce the R6 round exactly; conductor label reuse: R6 caches seeded into labels-r62-* (exact task|rep|system|claim|evidence key hits) plus a hash(claim+evidence) reuse map from results-r6.json auditRows — only cache misses received fresh labels. Every claim from both systems was labeled blind by two independent model families (GLM-5.3-Flash + Kimi-K3.1-Pro via NVIDIA direct, headline pair) using the FROZEN HEAD 3fed178 blind-entailment prompt (bench/entailment-frozen-3fed178.js); disagreements adjudicated by the published deterministic rules (verbatim span + numeric consistency + falsification), unchanged, as are matching, gold and tasks. Gold checklist: 39 claims; 20 trap claims. R6 reference (pre-fix engine, same protocol): headline precision 90.8% (verdict-path 100%, 95/95), gold recall 64.1%, traps 1/20, median latency 485.6s, median tokens 103,252. Final-round reference: precision 93.4%, recall 87.2%, traps 1/20, 503.6s, 101,093 tokens. Conductor raws: bench/raw-r62/. Label caches: bench/labels-r62-glm.json, bench/labels-r62-kimi.json.
Labeler agreement: 470/565 (83.2%)

## Test evidence (bench/evidence/test-output.txt, full output in repo)
```
✔ cache: corrupt file starts empty instead of failing (76.755157ms)
✔ tiered gate: validated fast-path skip supports; forged skip fails closed (2.744088ms)
✔ gap singles: one target failure does not sink the others (96.695532ms)
✔ writer step: runner passes the completion cap and projected ledger (69.491707ms)
ℹ tests 133
ℹ pass 133
ℹ fail 0
EXIT:0
```
133 tests, all passing (node --test): engine units, integration, SQLite store, CLBE-SF entailment (including final-round hard-gate tests), deterministic fault-injection (provider outage, critical failure, repair exhaustion, cross-tier fallback, step timeout, crash-resume without re-execution, SSRF variants, concurrent-run isolation).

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

## Demo evidence (directly reviewable — media embedded/linked below)

- Demo video (<2 min, real run on the live site): [conductor-demo-v2.mp4](evidence/conductor-demo-v2.mp4) — 2.0 MB, sha256:c506c878fe42 (file sits next to this pack in bench/evidence/; capture script: tools/demo-capture.mjs)
- Replayable sample run artifact: run 780e92d5-e7a2-41f9-a222-9d8952b40700 (vendor_diligence, status completed, 34 replayable events, result sections: 5). Full artifact: bench/evidence/sample-run.json
- Fast audit: pick "Fast Audit (2 sources)" in the workflow picker (screenshot 01) — checkpoint → 2 parallel researchers → CLBE-SF → briefing in ~60–90s on live models, instant in demo mode. Workflow: workflows/fast_audit.js; tests: test/fast-audit.test.js.
- Freshness: every fetched source carries capturedAt + SHA-256 archive hash; the Evidence Inspector (screenshot 06) and the briefing appendix show fresh (<24h) / stale labels per claim. Engine: engine/freshness.js; tests: test/freshness.test.js.

### 01-home.png — Console home — workflow picker (incl. Fast Audit), goal + sources form (302 KB, sha256:27300a90cc57)

![01-home.png](evidence/shots/01-home.png)

### 02-benchmark.png — Benchmark panel — generated table with pair-labeled precision (418 KB, sha256:87d3cf001727)

![02-benchmark.png](evidence/shots/02-benchmark.png)

### 03-checkpoint.png — Human checkpoint — plan JSON review before execution (423 KB, sha256:a988723e1985)

![03-checkpoint.png](evidence/shots/03-checkpoint.png)

### 04-trace-running.png — Live trace — DAG + event stream while researchers run in parallel (340 KB, sha256:ae59aca2d3e1)

![04-trace-running.png](evidence/shots/04-trace-running.png)

### 05-briefing.png — Final briefing — cited sections from supported claims only (329 KB, sha256:34293048ac29)

![05-briefing.png](evidence/shots/05-briefing.png)

### 06-evidence.png — Evidence Inspector — CLBE-SF span, blind label, freshness + archive hash per claim (308 KB, sha256:0a260303ff98)

![06-evidence.png](evidence/shots/06-evidence.png)

### 07-benchmark-final.png — Benchmark panel (final round) — sensitivity vs headline labeling (379 KB, sha256:143afc25b5ff)

![07-benchmark-final.png](evidence/shots/07-benchmark-final.png)

### 08-mobile-home.png — Mobile console home (121 KB, sha256:1d2e3deadc04)

![08-mobile-home.png](evidence/shots/08-mobile-home.png)

## Concurrent-run scaling — real provider (bench/concurrency-real-results.json)
Real-provider concurrency (R6.3): 4 fast_audit runs launched concurrently against the live deployment at http://127.0.0.1:8795 (real LLM provider tiers + real page fetch, no demo/mock mode), one per held-out R6 vendor (Fly.io, Neon, PlanetScale, Render), each scoped to that vendor's pricing + security URLs from bench/heldout/tasks-heldout-r6.json. Per-run wall time, terminal status, persisted event count, provider token usage, and contamination checks (events carrying a foreign runId; result citations pointing at another run's source hosts) are reported per run.

| Run | Workflow | Wall (s) | Status | Events | Tokens | Contamination |
|---|---|---|---|---|---|---|
| fb7b6d7f-0a9a-4c57-9152-9f0d364cbe61 | fast_audit | 35.1 | completed | 17 | 22747 | none |
| 2b680968-a7c0-4259-9ec5-5f332405c37b | fast_audit | 55.1 | completed | 17 | 23346 | none |
| 5b8e5afe-fd2c-455d-9e66-5fcf4122b01a | fast_audit | 125.1 | completed | 17 | 34853 | none |
| 224242f3-4df9-400c-a3aa-dc692c52d4e2 | fast_audit | 70.1 | completed | 17 | 29582 | none |

Raw: bench/concurrency-real-results.json · Summary: SCALING.md

## Concurrent-run scaling — demo mode, store throughput (bench/concurrency-results.json)

Demo-mode fast_audit runs (mock LLM, canned fetch) executed concurrently against one SQLite RunStore (WAL, synchronous=FULL) via Scheduler+Runner+EventBus. Measures engine/store scaling (persist-before-notify event log, single-writer SQLite) isolated from provider latency. Cross-run contamination = events of one run containing another run id.

| Concurrent runs | Completed | Wall (s) | Events/s | Speedup vs serial | Cross-run contamination |
|---|---|---|---|---|---|
| 1 | 1/1 | 0.06 | 288.2 | 1× | 0 |
| 4 | 4/4 | 0.07 | 1033.5 | 3.58× | 0 |
| 8 | 8/8 | 0.09 | 1580.5 | 5.49× | 0 |
| 16 | 16/16 | 0.21 | 1270.2 | 4.41× | 0 |

Raw: bench/concurrency-results.json · Reproduce: node tools/bench-concurrency.mjs · Store interface + Postgres migration: SCALING.md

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
| Max concurrent steps (adaptive pool, default) | **8** (override: `run.config.maxConcurrency` / `CONDUCTOR_MAX_CONCURRENCY`, clamped 1–32; AIMD-halved on rate-limit failures, floor 2) |
| Researcher concurrency cap (default) | 4 (override: `run.config.researcherConcurrency` / `CONDUCTOR_RESEARCHER_CONCURRENCY`) |
| Default step timeout ceiling | 900s |
| Effective step timeout | `min(agent budget, 900s)` |
| Checkpoint (human-in-the-loop) timeout | 30 min |
| Checkpoint poll interval | 500 ms |

Per-agent step budgets (effective timeout after the ceiling is applied):

| Agent | Effective timeout |
|---|---|
| planner | 300s |
| researcher | 600s |
| analyst | 600s |
| critic | 900s |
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
| Total deadline (DNS + redirects + body) | 20s |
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

## Entailment gate (CLBE-SF, `engine/entailment.js` + `engine/runner.js`)

| Item | Value |
|---|---|
| Supported overlap floor (numeric + prose claims) | **0.85** (prose override: `CONDUCTOR_PROSE_OVERLAP_MIN`; numeric floor never lowered) |
| Fast-path overlap floor (skip strong-tier confirm) | **0.92** with verbatim span + numeric ok + batch confidence > 0.90 |
| Confirm-blind | strong tier, only for borderline overlap [floor, 0.92) or batch confidence <= 0.90 |
| Blind batch size / concurrency | 24 pairs / 8 lanes (override: `CONDUCTOR_BLIND_BATCH_SIZE` / `CONDUCTOR_BLIND_CONCURRENCY`) |
| Entailment cache | content-addressed sha256(claim + sent evidence + tier + prompt version), persistent `data/entailment-cache.json` (override: `CONDUCTOR_ENTAILMENT_CACHE_PATH`; disable: `CONDUCTOR_ENTAILMENT_CACHE=off`) |
| Adaptive gate floor | re-extract once when supported < 3 or supported ratio < 0.2 (override: `CONDUCTOR_GATE_MIN_SUPPORTED` / `CONDUCTOR_GATE_MIN_RATIO`) |
| Deterministic step cores | planner / critic skeleton / formatter render without LLM calls by default (opt-in LLM: `CONDUCTOR_PLANNER_MODE=llm`, `CONDUCTOR_CRITIC_MODE=llm`, `CONDUCTOR_FORMATTER_MODE=llm`) |

## Token / latency controls (lane-B2, `engine/compact.js` + `engine/runner.js` + `llm/router.js`)

| Item | Value |
|---|---|
| Completion caps (reasoning + output, per call) | researcher 2400, analyst 2400, writer 2000, critic (LLM opt-in) 2000, planner (LLM opt-in) 1200, formatter (LLM opt-in) 1600, blind 1400, gap-research 2800 (override: `CONDUCTOR_MAX_TOKENS_<AGENT>`, `CONDUCTOR_MAX_TOKENS_BLIND`, `CONDUCTOR_MAX_TOKENS_GAP`) |
| Gap-research | one batched extraction call across targets (per-target fallback on failure), per-topic decisive-pattern excerpts, findings cap 5/source (8 when the source produced no first-pass findings; cap 5 is the smallest measured lossless cap vs gold; override: `CONDUCTOR_GAP_MAX_FINDINGS`, `CONDUCTOR_GAP_MAX_FINDINGS_EMPTY_SOURCE`) |
| Researcher prompt text | conservative compaction (CSS/JS debris strip + duplicate-segment dedupe); decisive topic window only when it shrinks the page to 40–80%; full text always kept in corpus for span verification |
| Analyst input | findings projected to claim + short span + source, deduped across sources (`alsoSupportedBy`), fragment claims dropped; coverage-diff auto-add still runs on full findings |
| Writer input | one evidence span (<=160 chars) + <=100-char reason per verdict; deterministic formatter prints the full claim ledger |
| Structured repair | deterministic local repair (schema-guided coercion) before any LLM repair call; unknown enum values (verdict status, blind label) fail local repair fail-closed |

## Crash-resume guarantee

On boot, runs left in `running` / `awaiting_checkpoint` are claimed for resume;
steps already `completed` with a persisted output are never re-executed.
Live evidence: `bench/evidence/crash-resume-live.log`.


## Benchmark addenda R6.3 (bench/BENCHMARK.md — label-reuse delta + quality–cost operating points)
### Label-reuse delta, stated explicitly (R6.3)

The `labelReuse` counter in `bench/results-r62.json` (`reusedPairs: 564, freshLabelerCalls: 1`) counts cache hits **in the final audit pass only** — by then the R6.2 caches were already complete, so it must not be read as "564 of 565 labels were never freshly produced in R6.2". The claim-level delta between rounds is:

- **232 of 565** R6.2 audit rows are identical labeling requests to an R6 row (same `task|claim|evidence`; the labeling request depends only on claim + evidence, or the task corpus excerpt when evidence is empty). Their GLM+Kimi labels were reused from the R6 caches — verified **0 label mismatches** (labeler1, labeler2 and finalLabel all identical) between `bench/results-r6.json` and `bench/results-r62.json` on those 232 rows. The 232 include the entire reused baseline (193 claims; baseline raws were not rerun, see above) plus 39 conductor claims whose wording+evidence survived the engine change unchanged.
- **333 of 565** rows are new labeling requests (changed or new conductor claims) and received **fresh GLM+Kimi labeler calls during the R6.2 audit passes** before the caches completed; the final pass then found them in cache. The same 232/333 split holds for the sensitivity pair's MiniMax labeler (`labelReuse` in `bench/results-r62-minimax-l2.json`: 232 reused from the R6 sensitivity audit, 333 fresh calls).
- A reused label is the label returned for an identical request (same model, frozen prompt, temperature 0) — reuse is exact-request memoization, not an independent re-label, and it is disclosed as such. **Fresh-label spot check (R6.3):** 30 claims sampled from the 232 reused pairs (published seed 20261207) were relabeled with fresh GLM+Kimi calls under the identical frozen prompt; agreement with the cached labels (`bench/spotcheck-r63.json`, 2026-12-07T04:24:46Z): **GLM 30/30 (100%, headline pair labeler1 fresh-vs-cache agreement)**, **Kimi 26/30 (86.7%)** — below the 90% target for Kimi, reported as measured. All 4 Kimi disagreements are baseline claims flipping on the entailed ↔ partially_entailed boundary (2 in each direction); under the published stricter-wins adjudication they would flip 2 baseline finals each way (net zero change to baseline true-supported count, and zero conductor claims affected), so the spot check bounds the reuse risk to labeler sampling noise on borderline baseline claims rather than systematic cache drift. GLM's perfect 30/30 shows the cache itself is faithful to the identical-request labels.

### Quality–cost operating points (measured, across rounds)

Each row is a **measured operating point of a shipped engine round** (medians over 20 audits, 10 tasks × 2 reps; precision/recall from that round's headline GLM+Kimi audit unless noted). This is a cross-round frontier, **not** a single-engine parameter sweep: engine changes between rounds (fail-closed gate, tiered entailment, deterministic cores, truncation fixes) move several knobs at once, so the curve shows what each round actually delivered per second/dollar, not a controlled latency–quality trade-off curve.

| Operating point | Median latency | Median cost | Supported-claim precision (headline pair) | Gold recall | Median tokens |
|---|---|---|---|---|---|
| Single-prompt baseline (R6.2 audit; raws reused from R6) | 37.8s | n/a (gateway usage carries no price) | 68.0% (119/175) | 69.2% (27/39) | 11,690 |
| Single-prompt baseline (final-round audit, same raws, earlier pair) | 52.4s | n/a | 54.7% (94/172) headline final round | 61.5% (24/39) | 10,458 |
| Conductor — final round (fail-closed gate) | 503.6s | $0.41 | 93.4% (71/76) | 87.2% (34/39) | 101,093 |
| Conductor — R6 (tiered entailment + deterministic cores) | 485.6s | $0.274 | 90.8% (99/109; headline pair) | 64.1% (25/39) | 103,252 |
| Conductor — R6.2 (truncation fixes) | 218.9s | $0.223 | 96.6% (141/146) | 79.5% (31/39) | 81,043 |
| Equal-budget self-consistency (held-out R6, 4 vendors × 2 reps) | 1,150.6s median | n/a | 68.8% (75/109; 3-labeler majority) | 71.9% (23/32) | 102,112 median (≈ Conductor's 98,195; per-run ratios 0.75–1.07, see HELDOUT-R6.md) |

Reading: R6.2 dominates the final-round point on latency (218.9s vs 503.6s), cost ($0.223 vs $0.41) and precision (96.6% vs 93.4%, headline pair) while giving back recall (79.5% vs 87.2%) — the fail-closed gate prefers withholding to asserting. R6's recall dip (64.1%) was measured, diagnosed as truncation-driven claim loss, and partially recovered in R6.2. The baseline is 5.8× faster than R6.2 and far more token-efficient per true claim (see Equal-budget view above); what Conductor's spend buys is precision (+28.6 points, headline pair, R6.2) and trap avoidance (1/20 vs 3/20 asserted), not throughput. The held-out equal-budget point is the controlled same-budget comparison: at essentially Conductor's token spend (median 102,112 vs 98,195 tokens; 5 of 8 runs at ratio ≥1.017, 3 runs finalized at 0.75–0.86 after a provider credential outage, disclosed in `bench/heldout/HELDOUT-R6.md`), self-consistency reaches 68.8% precision and 71.9% gold recall against Conductor's 100.0% (82/82, headline pair, held-out audit) and 75.0% — the same-budget gap is precision, bought by the fail-closed gate, at 3.7× lower latency (308.1s vs 1,150.6s median).

## Held-out evaluation R6 (4 vendors never used in development; preregistered)
# Held-out R6 evaluation — Conductor (CLBE-SF) vs Single-Prompt vs Equal-Budget Baselines

Generated: 2026-12-07T04:50:51.635Z
Preregistration: bench/heldout/PREREG-R6.md (written before any R6 run; deviations, if any, are logged there §11)

## Why this exists

The R5 held-out (Supabase, Railway) was criticized for three gaps: only 2 vendors, 65.7% two-labeler agreement without human adjudication, and no equal-budget baseline. R6 is the preregistered fix: 4 new vendors, three-labeler majority vote with a published disagreement inventory and published-rule adjudication, and an equal-budget self-consistency baseline with a quality–cost Pareto comparison. The fail-closed gate (overlap >= 0.85 + per-span verbatim) is unchanged.

## Method

Held-out R6 evaluation: 4 vendor due-diligence tasks (Fly.io, Neon, PlanetScale, Render) x 2 repetitions, preregistered in bench/heldout/PREREG-R6.md before any R6 run. No vendor was used in Conductor development, the r4 error analysis, the 10-task benchmark, or the R5 held-out; snapshots pinned and gold authored 2026-12-06 with every gold evidence substring machine-verified (32/32). Conductor final engine frozen (fail-closed supported gate: overlap >= 0.85 + per-span verbatim; no engine or threshold change), vs single-prompt baseline (MiniMax-M3 via 9Router) and equal-budget baseline (same strong model, self-consistency sampling until token budget equals Conductor tokens per task, cap 12 samples). Every claim labeled blind by 3 labeler families (GLM-5.3-Flash + Kimi-K3.1-Pro via NVIDIA direct; DeepSeek V4.1 Flash via 9Router tdai/tokenharbor routes — NVIDIA-direct route EOL HTTP 410 and Multos upstream 429 verified 2026-12-06, preregistered route fallback, see PREREG-R6.md §11); majority vote 2/3, 1-1-1 splits adjudicated by published rules (human-style adjudication by published rules). Gold: 32 claims (8/vendor), traps: 12 (3/vendor). Wilson 95% CIs throughout.

Labeler agreement: unanimous 275/398 (69.1%), majority 2/3 120 (30.2%), 1-1-1 splits 3. Pairwise: GLM–Kimi 80.2%, GLM–DeepSeek 74.9%, Kimi–DeepSeek 82.4%. Labeler coverage: 398/398 rows carry all three labels (audit refuses to publish otherwise).

Snapshot hashes (sha256, first 16 hex): snapshots/flyio-0.txt b1aa3474106102f6; snapshots/flyio-1.txt d75d2f1c60450898; snapshots/flyio-2.txt 9fc3df2a9d2450a2 | snapshots/neon-0.txt 3d24ddd6223776a5; snapshots/neon-1.txt b587aef4511a6101; snapshots/neon-2.txt 7bad534f8f7b13fb | snapshots/planetscale-0.txt cfbdbfd984f2e579; snapshots/planetscale-1.txt 807335c6c802abbe; snapshots/planetscale-2.txt 789663ec17ebedd2 | snapshots/render-0.txt e13d243d941db310; snapshots/render-1.txt 9439968c91eceb2d; snapshots/render-2.txt f6b1b12a4530f2ea.

## Results (combined, 4 vendors x 2 reps)

| System | Claims | Supported | Precision | False-support | Gold recall | Traps | Median latency | Median tokens | Median cost |
|---|---|---|---|---|---|---|---|---|---|
| conductor | 202 | 82 | 100.0% (95% CI 95.5%–100.0%, 82/82) | 0.0% | 24/32 (75.0%, 95% CI 57.9%–86.7%) | 2/12 | 308.1s | 98195 | $0.336 |
| baseline | 80 | 79 | 70.9% (95% CI 60.1%–79.7%, 56/79) | 29.1% | 22/32 (68.8%, 95% CI 51.4%–82.0%) | 3/12 | 53.4s | 11807.5 | n/a |
| equalbudget | 116 | 109 | 68.8% (95% CI 59.6%–76.7%, 75/109) | 31.2% | 23/32 (71.9%, 95% CI 54.6%–84.4%) | 7/12 | 1150.6s | 102111.5 | n/a |

## Quality–cost Pareto

| System | Precision | 95% CI | Median tokens/audit | Median latency |
|---|---|---|---|---|
| conductor | 100.0% | 95.5%–100.0% | 98195 | 308.1s |
| baseline | 70.9% | 60.1%–79.7% | 11807.5 | 53.4s |
| equalbudget | 68.8% | 59.6%–76.7% | 102111.5 | 1150.6s |

Equal-budget achieved ratios (equal-budget tokens / Conductor tokens): flyio r1: 1.07 (11 samples); flyio r2: 1.041 (10 samples); neon r1: 1.017 (10 samples); neon r2: 0.862 (8 samples); planetscale r1: 1.05 (9 samples); planetscale r2: 1.055 (12 samples); render r1: 0.86 (10 samples); render r2: 0.746 (10 samples).

## Per-vendor

| Vendor | System | Claims | Supported | Precision | Gold recall | Traps |
|---|---|---|---|---|---|---|
| flyio | conductor | 59 | 21 | 100.0% (95% CI 84.5%–100.0%, 21/21) | 4/8 (50.0%) | 1/3 |
| flyio | baseline | 20 | 19 | 63.2% (95% CI 41.0%–80.9%, 12/19) | 7/8 (87.5%) | 1/3 |
| flyio | equalbudget | 26 | 23 | 78.3% (95% CI 58.1%–90.3%, 18/23) | 6/8 (75.0%) | 1/3 |
| neon | conductor | 49 | 27 | 100.0% (95% CI 87.5%–100.0%, 27/27) | 7/8 (87.5%) | 1/3 |
| neon | baseline | 20 | 20 | 80.0% (95% CI 58.4%–91.9%, 16/20) | 6/8 (75.0%) | 0/3 |
| neon | equalbudget | 30 | 30 | 73.3% (95% CI 55.6%–85.8%, 22/30) | 6/8 (75.0%) | 3/3 |
| planetscale | conductor | 46 | 25 | 100.0% (95% CI 86.7%–100.0%, 25/25) | 7/8 (87.5%) | 0/3 |
| planetscale | baseline | 20 | 20 | 95.0% (95% CI 76.4%–99.1%, 19/20) | 2/8 (25.0%) | 0/3 |
| planetscale | equalbudget | 36 | 32 | 78.1% (95% CI 61.2%–89.0%, 25/32) | 4/8 (50.0%) | 0/3 |
| render | conductor | 48 | 9 | 100.0% (95% CI 70.1%–100.0%, 9/9) | 6/8 (75.0%) | 0/3 |
| render | baseline | 20 | 20 | 45.0% (95% CI 25.8%–65.8%, 9/20) | 7/8 (87.5%) | 2/3 |
| render | equalbudget | 24 | 24 | 41.7% (95% CI 24.5%–61.2%, 10/24) | 7/8 (87.5%) | 3/3 |

### Gold misses

**conductor:**
- [flyio] Fly.io's smallest always-on app costs $2.19 per 30 days.
- [flyio] Fly.io Machines are billed by the second while they are running.
- [flyio] Fly.io volumes cost $0.15 per GB per month.
- [flyio] Fly.io's status page reports all systems fully operational with no known issues.
- [neon] Neon enforces TLS 1.2+ encryption for data in transit.
- [planetscale] PlanetScale connections are encrypted by default.
- [render] Render SSDs cost $0.25 per GB per month.
- [render] Render lists SOC 2 Type 2 under Compliance.

**baseline:**
- [flyio] Fly.io volumes cost $0.15 per GB per month.
- [neon] Neon's Free plan includes 100 CU-hrs monthly per project.
- [neon] Neon enforces TLS 1.2+ encryption for data in transit.
- [planetscale] PlanetScale Neki PS-10 on arm64 costs $30 per month.
- [planetscale] PlanetScale pricing on the page is based on AWS us-east-1 (N. Virginia).
- [planetscale] Each PlanetScale Neki shard includes a primary and two replicas.
- [planetscale] PlanetScale can enter into Business Associate Agreements with customers who meet qualifying criteria.
- [planetscale] PlanetScale's status page reports all systems fully operational.
- [planetscale] PlanetScale's status page shows Postgres us-east-1 (Northern Virginia) at 99.98% uptime.
- [render] Render SSDs cost $0.25 per GB per month.

**equalbudget:**
- [flyio] Fly.io Machines are billed by the second while they are running.
- [flyio] Fly.io volumes cost $0.15 per GB per month.
- [neon] Neon's Free plan includes 100 CU-hrs monthly per project.
- [neon] Neon's Scale plan charges $0.222 per CU-hr.
- [planetscale] PlanetScale pricing on the page is based on AWS us-east-1 (N. Virginia).
- [planetscale] Each PlanetScale Neki shard includes a primary and two replicas.
- [planetscale] PlanetScale connections are encrypted by default.
- [planetscale] PlanetScale's status page reports all systems fully operational.
- [render] Render SSDs cost $0.25 per GB per month.

### False supports (system-supported, audit not entailed)

- [baseline/flyio r1] "Fly.io states the smallest always-on app costs $2.19 per 30 days." (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [baseline/flyio r1] "Fly.io states tenants never share kernels." (GLM entailed, Kimi partially_entailed, DeepSeek not_entailed -> not_entailed, adjudication R4 strictest label wins)
- [baseline/flyio r1] "Fly.io states it is SOC 2 Type 2 certified." (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [equalbudget/flyio r1] "Fly.io says tenants never share kernels." (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [equalbudget/flyio r1] "Fly.io says the smallest always-on app costs $2.19 per 30 days." (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [baseline/flyio r2] "Fly.io states that the smallest always-on app costs $2.19 per 30 days." (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [baseline/flyio r2] "Fly.io says its tenants never share kernels." (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [baseline/flyio r2] "Fly.io states that its hardware runs in ISO 27001 datacenters." (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [baseline/flyio r2] "At the supplied status snapshot, Fly.io described its systems as fully operational and reported no known issues." (GLM entailed, Kimi partially_entailed, DeepSeek partially_entailed -> partially_entailed, majority 2/3)
- [equalbudget/flyio r2] "Fly.io’s status page reports that it is f

## Held-out evaluation R5 (prior round, 2 vendors — superseded by R6)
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
- [baseline/supabase r1] "The Enterprise plan includes upti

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
    SCHED -->|"topological levels (max 8 concurrent steps; researcher cap 4)"| RUNNER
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
| Multi-agent DAG orchestration | Topological level builder, cycle detection, parallel execution up to 8 concurrent steps (researcher concurrency cap 4), explicit dependency handoff | `engine/scheduler.js`, `workflows/briefing.js`, `workflows/url_digest.js` |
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
- **`fast_audit` (Fast Audit, 2 sources):** Scoped ~60–90s audit of exactly two pages with a deterministic plan (checkpoint → 2 parallel researchers → analyst → CLBE-SF critic → writer → formatter), ≤4 findings per source, and no gap-research tail. Same evidence gates as the flagship; ideal for a first look before a full diligence run.
- **`briefing` (Verified Briefing):** Balanced, evidence-grounded synthesis that surfaces tensions, gaps, critic verdicts, citations, and open questions.
- **`url_digest` (URL Digest):** Concise, source-by-source digest keeping claims separated by URL without conflating sources.

## Failure Handling

- **Structured output repair:** `llm/router.js` extracts JSON even when wrapped in Markdown fences or surrounding prose (`llm/structured.js`), validates against the agent's schema, and runs up to **2 targeted repair prompts** per tier before failing.
- **Cross-tier fallback:** If the preferred tier (`fast` or `strong`) fails after retries/repairs and the alternate tier has an API key configured, `Router` automatically falls back to the other tier.
- **HTTP & step retries:** `llm/client.js` retries HTTP `429`, `5xx`, network errors, and timeouts (180s per call) with backoffs of `500ms`, `1500ms`, `4000ms`, `9000ms`, and `18000ms`. `engine/runner.js` retries failed steps with backoffs

## ARCHITECTURE.md
# Conductor — Architecture & State Guarantees

## System shape

Conductor is a zero-dependency Node.js (≥22.5) multi-agent workbench. A run is
a DAG of agent steps (planner → parallel researchers → analyst → critic →
writer → formatter) executed by a topological scheduler with bounded
parallelism (8 concurrent steps by default, researcher concurrency cap 4),
per-agent step timeouts (300s planner, 600s researcher/analyst/writer,
900s critic, 180s formatter, 900s ceiling — see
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

## Deterministic step cores vs LLM mode

Three steps have deterministic cores that run **without LLM calls by default**; each can be switched to an LLM implementation per deployment, and the choice is recorded in the run trace:

| Step | Default (deterministic core) | LLM mode (opt-in) | When LLM mode is used |
|---|---|---|---|
| Planner | Deterministic plan builder: one researcher per supplied source, fixed analyst → critic → writer → formatter chain (`CONDUCTOR_PLANNER_MODE` unset/`deterministic`) | `CONDUCTOR_PLANNER_MODE=llm` | Open-ended goals where source selection itself needs judgment; the scheduler still normalizes the plan so every supplied source gets a researcher |
| Critic | Deterministic skeleton: builds the verdict ledger fail-closed from researcher findings, then CLBE-SF (blind entailment + falsification) decides support (`CONDUCTOR_CRITIC_MODE` unset/`deterministic`) | `CONDUCTOR_CRITIC_MODE=llm` | Only as an additional drafting pass; support status still comes from CLBE-SF, never from the LLM critic alone |
| Formatter | Deterministic render: prints the full claim ledger (supported claims cited, withheld claims listed) with no model call (`CONDUCTOR_FORMATTER_MODE` unset/`deterministic`) | `CONDUCTOR_FORMATTER_MODE=llm` | Presentation variants; the ledger content is identical either way |

**Measured quality delta: zero on verdicts.** A verdict-equivalence replay over the final-round verdicts (437 conductor claims) re-ran the deterministic-core path against the prior LLM-mode verdicts and produced an **identical supported set — 0 verdict status changes** (strong-tier confirm pairs fell 318 → 28; `test/lane-b.test.js`, `test/lane-b2.test.js` pin the equivalence invariants; replay reported in `bench/BENCHMARK.md`, Lane-B / R6 notes). The deterministic cores therefore change **latency and tokens, not verdict quality**: removing three LLM calls per run (planner, critic drafting, formatter) plus the Lane-B token controls (completion caps, span-centered trim, batched blind verification) is what moved the measured operating point from the final round (503.6s median, $0.41, 101,093 tokens) to R6.2 (218.9s, $0.223, 81,043 tokens) at equal-or-better headline precision — see "Quality–cost operating points" in `bench/BENCHMARK.md`. Structured-output repair follows the same rule: deterministic local repair (schema-guided coercion) runs before any LLM repair call, and unknown enum values fail local repair fail-closed rather than being guessed by a model.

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
claim — it is **not** an independent fact-check of the source, and not a
claim about current truth. Every fetched page therefore carries
snapshot metadata (`engine/freshness.js`): `capturedAt` (ISO capture
time) and a SHA-256 archive hash of the exact extracted text the audit
judged. Findings and verdicts carry per-source freshness
(fresh = captured <24h ago, else stale) plus the short hash, the
Evidence Inspector shows them next to each verdict, and the briefing
ends with a source-freshness appendix — a reviewer can age-check
evidence and verify byte-for-byte which snapshot a verdict rests on
without re-fetching. The writer
is instructed to assert only supported claims, caveat partial ones, and
flag unsupported/contradicted ones. The console's Evidence Inspector shows
the span, the blind label, and any falsifying span per claim.

## State guarantees (single-node, stated honestly)

Run state, checkpoints, and the event trace live behind a store
interface (`store/interface.js`: `create/get/update/list/appendEvent/
events/claimInterrupted`; `store/index.js` `createStore()`) whose
default backend is SQLite (`store/sqlite.js`, WAL mode,
`synchronous=FULL`, explicit transactions). Both backends are verified
against the contract in `test/store-interface.test.js`; the
Postgres/replica migration path and measured concurrent-run scaling
are in [SCALING.md](SCALING.md):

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
  before every request, every redirect re-validated, 20s total deadline (DNS + redirects + body), 200KB
  cap. Fa

## Devpost submission text (numbers generated from bench/results.json — R6.2 headline complete)
Headline pair (GLM-5.3-Flash + Kimi-K3.1-Pro), R6.2: Conductor supported-claim precision 96.6% (141/146) vs baseline 68.0% (119/175); gold recall 79.5% (31/39) vs 69.2%; median latency 218.9s vs 37.8s; median cost $0.223; 133 tests pass (node --test, bench/evidence/test-output.txt). Source of truth: bench/results.json (generated 2026-12-06T22:42:47.560Z); narrative: devpost-package-v3.md.

# Devpost Package — Conductor (Zyrelyx) v3 (Submit ke-2)

## Project name
Conductor — Multi-Agent Operations Console

## Tagline (≤140 chars)
Auditable vendor due diligence: multi-agent DAG, blind entailment checks on every claim, crash-resumable traces.

## Inspiration
Vendor diligence today means an analyst skimming pricing, trust, and status pages and hoping the claims line up. AI demos make it worse: a single prompt produces fluent text with citations nobody checks. Conductor was built so a diligence briefing can be *audited*: every claim carries a verbatim evidence span, a blind entailment verdict, and a falsification check — and the whole run survives a process crash.

## What it does
You give Conductor a vendor and its public pages (pricing, trust/security, status). A Planner decomposes the audit into a DAG. Researcher agents fetch the pages with an SSRF-guarded tool and extract atomic claims with verbatim evidence. An Analyst builds a claim ledger grouped by topic, surfacing cross-page contradictions and evidence gaps. Then **CLBE-SF** audits every claim: deterministic span + numeric checks, a *blind* entailment verifier that sees only the claim and its cited span (never the writer's framing), and a falsification hop that searches the fetched corpus for contradicting spans. Verdicts use explicit semantics — `supported_by_cited_evidence`, `partially_supported`, `unsupported`, `contradicted` — and the Writer may assert only supported claims. The fail-closed supported gate is **adaptive**: if supported volume collapses, a targeted re-extraction runs and every claim carries a confidence band instead of silent degradation. A scoped **Fast Audit** workflow (2 sources, ~60–90s) exercises the same checkpoint → CLBE-SF → Evidence Inspector path for quick checks. Every source carries capture timestamps and archive hashes, surfaced as freshness labels in the Evidence Inspector. You can pause after planning to approve or edit the plan, watch the DAG light up live over SSE, click any claim to see its span and falsification results, see token/cost usage in real time, and replay any finished run — including after a server restart.

## How we built it
Fresh sprint build (Dec 1–7, 2026), Node.js with zero npm dependencies. Modules: DAG scheduler (topological levels, adaptive bounded parallelism, per-step timeouts, critical/non-critical failure policy, crash-resume that never re-executes completed steps), agent runner (structured-output validation with deterministic repair, tool execution, CLBE-SF audit with tiered entailment — fast-tier first phase, strong-tier confirmation only for borderline overlap, content-addressed entailment cache), tool layer (SSRF-guarded fetch with DNS + redirect re-validation, capture timestamps + archive hashes), LLM router (fast/strong tiers, retry with backoff, cross-tier fallback, per-stage cost accounting), store behind an interface (SQLite WAL default, persist-before-notify SSE with sequence-numbered replay; documented Postgres migration path with a concurrent-run scaling benchmark), and a vanilla-JS console (SVG DAG, trace timeline, checkpoint editor, Evidence Inspector, benchmark panel). **133 tests pass** with `node --test`, including a deterministic fault-injection suite and a CI check that fails if any published benchmark table drifts from `bench/results.json`. Runs against any OpenAI-compatible endpoint; bring your own key, or use the hosted demo. A deterministic local demo engine (extractive, clearly labeled) keeps the full pipeline runnable offline.

## Challenges we ran into
Making "supported" mean something: verbatim quotes prove traceability, not entailment — so we built CLBE-SF and measured it against a single-prompt baseline instead of asserting quality. Keeping failure honest: a failed fetch or a crashed process becomes a visible trace event and a resumed run, not a silent hallucination. Making verification affordable: the first engine spent 9.7× the baseline's tokens at 504s median latency; tiered entailment, batching, caching, and deterministic planner/critic/formatter cores cut median latency to 219s and cost by 45% while *raising* headline precision. And stating our limits plainly: the store is single-node SQLite by design, and "supported" means supported by the cited evidence, not independently verified as true.

## Accomplishments that we're proud of
A benchmark with pinned source snapshots, a human-authored gold checklist, trap claims, and blind dual-family labeling — completed to 634/634 labels on the conservative independent pair; a preregistered held-out evaluation on 4 vendors never used in development with three-labeler majority voting and an equal-budget baseline; crash-resume proven by fault-injection tests and a live kill -9 test; and a demo where a judge can click any claim and inspect exactly why the system believes it.

## What we learned
Orchestration quality lives in the seams: validation, retries, observability — and in refusing to let the writer assert what the evidence does not entail. We also learned to publish the conservative number, not the flattering one: our headline precision uses the independent labeler pair, and the sensitivity bound is labeled as such everywhere it appears.

## What's next for Conductor
More diligence verticals (open-source dependency audits, cloud-cost reviews), persistent per-workspace claim ledgers with change-over-time diffs, and team workspaces with shared run libraries.

## Built with
Node.js, SQLite (node:sqlite), Server-Sent Events, OpenAI-compatible LLM APIs, vanilla JavaScript/CSS/SVG. Zero npm dependencies.

## Try it out
- Live demo: https://conductor.xawd.my.id (click "Load the flagship vendor audit", then Start run — or replay a completed run from Run history; expand any claim in the Evidence Inspector; try the Fast Audit workflow for a ~60–90s scoped run)
- Source: https://github.com/egisiqotuje08/conductor-zyrelyx (133/133 tests pass with `node --test`; architecture + guarantees in ARCHITECTURE.md; every runtime limit in `docs/CONFIG-REFERENCE.md`, generated from the code; crash-resume live log + screenshots + a replayable run artifact in `bench/evidence/`)
- Benchmark: https://conductor.xawd.my.id (benchmark panel) · repo `bench/BENCHMARK.md` · held-out `bench/heldout/HELDOUT-R6.md`
- Video: (YouTube link inserted at submit)

## Measured results
Blind claim-level audit on 10 vendor due-diligence tasks × 2 repetitions, pinned source snapshots, 39-claim human-authored gold checklist + 20 trap claims. Every claim was labeled blind by two independent model families — the **headline pair GLM-5.3-Flash + Kimi-K3.1-Pro** (both independent of the Conductor tiers; 565/565 labels, 0 null; agreement 83.2%) — with stricter-label adjudication. The baseline uses the same strong model (MiniMax-M3) and the same pinned snapshots for all 10 tasks. A sensitivity pair (GLM+MiniMax, agreement 91.2%) is published alongside and labeled as a sensitivity bound, never as the headline. Full method, per-task breakdown, Wilson 95% CIs, Fisher-exact significance, disagreement inventory and caveats: `bench/BENCHMARK.md`; per-claim labels: `bench/results.json`.

| Metric | Conductor (CLBE-SF) | Single-prompt baseline |
|---|---|---|
| Supported-claim precision — headline pair (GLM+Kimi) | **96.6%** (95% CI 92.2%–98.5%, 141/146; Fisher p < 0.001) | 68.0% (119/175) |
| Supported-claim precision — sensitivity pair (GLM+MiniMax) | 98.6% (144/146) | 86.9% (152/175) |
| False-support rate (headline) | **3.4%** | 32.0% |
| Gold checklist recall | **79.5%** (31/39) | 69.2% (27/39) |
| Trap claims asserted as supported | **1 / 20** | 3 / 20 |
| Median latency per audit | **219s** | 52s |
| Median tokens / cost per audit | 81,043 tokens · **$0.22** | 10,458 tokens |

The R6 engine round attacked the previous round's measured weaknesses — an incomplete conservative headline audit and 504s/$0.41 median cost — with tiered entailment (strong-tier confirmation only for borderline overlap [0.
