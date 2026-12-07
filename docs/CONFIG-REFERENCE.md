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
