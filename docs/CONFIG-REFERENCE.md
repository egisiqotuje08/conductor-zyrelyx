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
