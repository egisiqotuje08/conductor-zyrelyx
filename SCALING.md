# Scaling Conductor beyond a single node

Conductor ships as a single-node system by design: one Node.js process,
one SQLite database (WAL, `synchronous=FULL`), and a persist-before-notify
event log. That design buys exact crash-resume semantics — a completed
step is never re-executed, and SSE replay is a deterministic read of the
persisted log — at the cost of horizontal scale. This document describes
the concrete path to multi-node operation without changing those
contracts. None of it is required to run the submitted system; it is the
documented next step, with the seams already in place.

## What already scales

- **Stateless HTTP/SSE tier.** `server/` holds no run state in memory
  beyond live SSE subscribers; every event is persisted before it is
  broadcast (`store/sqlite.js` `appendEvent` → EventBus). Any number of
  API processes can serve reads and replays against the same store.
- **Bounded, resumable execution.** The DAG scheduler claims steps
  transactionally (`claimInterrupted` returns only non-terminal runs),
  per-step timeouts abandon zombie executions, and run state is fully
  reconstructible from SQLite. A worker that dies mid-run leaves a
  resumable run, not a corrupt one.
- **Provider independence.** All LLM access goes through the tiered
  router (`llm/router.js`) with per-call timeouts, retry backoff and
  cross-tier fallback, so model capacity scales by adding provider
  endpoints, not by changing engine code.

## The single-node ceiling

SQLite admits one writer at a time. Conductor's write pattern is
append-heavy (events, step states, usage) but low-volume per run
(hundreds of rows), so the ceiling is not write throughput — it is
availability: one node, one disk, no failover, and in-process SSE
fan-out.

## Store interface (the seam)

All persistence goes through one contract — `store/interface.js`:
`create / get / update / list / appendEvent / events /
claimInterrupted` (+ optional `close`). The engine, scheduler, and API
depend only on that surface (`store/index.js` → `createStore()`, SQLite
default, `CONDUCTOR_STORE=json` for the legacy fallback). Both shipped
backends are verified against the contract by
`test/store-interface.test.js`, including the persist-before-notify
event ordering and interrupted-run claiming. A new backend is one file
implementing those seven methods; nothing else changes.

## Concurrent-run scaling — real provider (measured, R6.3)

The demo-mode table above isolates store throughput. The live deployment
was also measured end-to-end with real providers: 4 `fast_audit` runs
launched concurrently against the production service (`:8795`, real LLM
tiers + real page fetch, no demo/mock mode), one per held-out R6 vendor,
each scoped to that vendor's pricing + security URLs
(`bench/heldout/tasks-heldout-r6.json`). Raw output:
`bench/concurrency-real-results.json` (2026-12-07T03:57:59.158Z); reproduce with
`CONDUCTOR_BASE=http://127.0.0.1:8795 node bench/concurrency-real.mjs` on
the deployment host.

| Run (vendor) | runId | Wall (s) | Status | Events | Tokens | Cross-run contamination |
|---|---|---|---|---|---|---|
| flyio | `fb7b6d7f-0a9a-4c57-9152-9f0d364cbe61` | 35.1 | completed | 17 | 22,747 | none |
| neon | `2b680968-a7c0-4259-9ec5-5f332405c37b` | 55.1 | completed | 17 | 23,346 | none |
| planetscale | `5b8e5afe-fd2c-455d-9e66-5fcf4122b01a` | 125.1 | completed | 17 | 34,853 | none |
| render | `224242f3-4df9-400c-a3aa-dc692c52d4e2` | 70.1 | completed | 17 | 29,582 | none |

Total wall for the 4-run batch: 125.2s (sum of individual walls 285.4s — the batch finished in roughly the slowest run's time, i.e. the runs genuinely overlapped rather than serializing). All 4 runs completed; every persisted event carries its own runId (0 foreign events) and no run's result cites another run's source hosts — run isolation holds under real-provider load, not only in demo mode. Per-run walls (35–125s) are provider-latency dominated, consistent with the store ceiling measured above (~50ms of store work per run): concurrency headroom on live models is bounded by provider throughput and the scheduler's adaptive pool (8 concurrent steps, researcher cap 4 — `docs/CONFIG-REFERENCE.md`), not by the store.

## Concurrent-run scaling (measured)

`tools/bench-concurrency.mjs` runs N demo-mode fast-audit runs
concurrently against one SQLite store (mock LLM + canned fetch, so the
measurement isolates scheduler + persist-before-notify event log +
single-writer SQLite from provider latency). Raw output:
`bench/concurrency-results.json` (2026-12-06T04:18:36.562Z, linux x64,
4 CPUs, Node v24.22.1).

| Concurrent runs | Completed | Wall (s) | Runs/s | Events | Events/s | Speedup vs serial | Cross-run contamination |
|---|---|---|---|---|---|---|---|
| 1 | 1/1 | 0.06 | 16.95 | 17 | 288.2 | 1× | 0 |
| 4 | 4/4 | 0.07 | 60.8 | 68 | 1033.5 | 3.58× | 0 |
| 8 | 8/8 | 0.09 | 92.97 | 136 | 1580.5 | 5.49× | 0 |
| 16 | 16/16 | 0.21 | 74.72 | 272 | 1270.2 | 4.41× | 0 |

Reading: throughput scales near-linearly to 8 concurrent runs, then
the single SQLite writer (WAL, `synchronous=FULL`, `BEGIN IMMEDIATE`
per event append) becomes the bottleneck — event throughput plateaus
around 1,270–1,580 events/s while correctness holds (zero cross-run event
contamination at every level, all runs complete). On live models the
provider, not the store, dominates wall time (a full audit is minutes
of model latency vs ~50ms of store work per run here); the store
ceiling matters for availability and for many-tenant fan-out, which is
what the migration below removes. Reproduce:
`node tools/bench-concurrency.mjs`.

## Postgres / replica migration

Target schema (direct translation of `store/sqlite.js`; `data` stays
JSONB so run/step payloads need no remodeling):

```sql
CREATE TABLE runs (
  id          TEXT PRIMARY KEY,
  status      TEXT,
  created_at  TIMESTAMPTZ,
  updated_at  TIMESTAMPTZ,
  data        JSONB NOT NULL
);
CREATE INDEX idx_runs_status ON runs (status);

CREATE TABLE events (
  run_id  TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  seq     BIGINT NOT NULL,
  data    JSONB NOT NULL,
  PRIMARY KEY (run_id, seq)
);

CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
```

Method mapping (each is one short transaction, preserving
persist-before-notify):

- `create` → `INSERT INTO runs ...` (unique violation → `RUN_ALREADY_EXISTS`)
- `get` / `list` → `SELECT data FROM runs ...` (reads may use replicas)
- `update` → `UPDATE runs SET status=$1, updated_at=$2, data=$3 WHERE id=$4`
- `appendEvent` → `INSERT INTO events (run_id, seq, data)
  SELECT $1, COALESCE(MAX(seq),0)+1, $2 FROM events WHERE run_id=$1`
  inside `BEGIN; SELECT ... FOR UPDATE` on the run row (or a per-run
  advisory lock `pg_advisory_xact_lock(hashtext(run_id))`) so sequence
  numbers stay monotonic per run under concurrent writers
- `claimInterrupted` → `SELECT data FROM runs WHERE status IN
  ('running','awaiting_checkpoint') ORDER BY created_at` with
  `FOR UPDATE SKIP LOCKED` so multiple workers claim disjoint runs

Migration steps:

1. Implement `store/postgres.js` against `store/interface.js`; run
   `test/store-interface.test.js` + the fault suite against it.
2. Backfill: dump SQLite `runs`/`events`/`meta` (or replay
   `store.list()` + `store.events(id)` through the new backend) into
   Postgres; verify row counts and per-run max(seq) match.
3. Dual-run read check: serve reads from Postgres, writes to SQLite,
   diff `get`/`events` outputs on live traffic for one deploy window.
4. Cut over writes (`CONDUCTOR_STORE=postgres`), keep SQLite file
   frozen as the rollback artifact; add read replicas for `get`/`list`/
   SSE replay, writes stay on the primary.
5. Re-run `tools/bench-concurrency.mjs` against Postgres and publish
   the new ceiling next to the SQLite numbers above.

Rollback: flip `CONDUCTOR_STORE` back to `sqlite` (the frozen SQLite
file still holds pre-cutover state; runs created after cutover are
exported back with the same replay script in reverse). No schema or
engine change is needed either direction because both backends satisfy
the same interface and store the same JSON payloads.

## Migration path (in order)

1. **Replicated SQLite (LiteFS / rqlite) or Postgres.** Either put the
   existing database file behind LiteFS (streaming replication with a
   single primary), swap `store/sqlite.js` for rqlite's HTTP API, or
   adopt the Postgres backend above. Every write is a short
   transaction, so the persist-before-notify contract is preserved:
   appends still commit before the EventBus fires. API processes then
   run on multiple nodes reading from replicas.
2. **External job queue for step execution.** Move step claiming from
   the in-process scheduler loop to a durable queue (e.g. a
   `step_jobs` table claimed with `UPDATE ... WHERE status='queued'`
   under the same transactional store, or Redis/BullMQ). Workers pull
   jobs, execute, and append events exactly as today; the scheduler's
   topological-level logic and abandonment semantics are unchanged.
   This is the step that makes execution horizontally scalable.
3. **SSE fan-out via pub/sub.** Replace the in-process EventBus
   subscriber map with a Redis/NATS pub/sub channel per run; the
   persisted log remains the source of truth for replay and reconnect
   catch-up (sequence numbers already exist).
4. **Workspace isolation + auth.** Add a `workspace_id` column to runs
   and events, scope every store query by it, and put the API behind
   the deployment's auth (the hosted demo currently relies on per-IP
   rate limiting + BYO-key). API keys are already redacted from traces
   and never persisted with runs.
5. **Capacity evidence.** Before claiming multi-node readiness, run
   the existing fault-injection suite against the replicated store and
   add a load test (concurrent runs, kill-a-worker-mid-run resume)
   publishing throughput and recovery numbers the same way the
   benchmark publishes accuracy numbers.

## What does not change

Verdict semantics, the CLBE-SF audit, crash-resume guarantees, and the
benchmark methodology are independent of the store topology. Scaling
changes where state lives, never what "supported" means.
