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

## Migration path (in order)

1. **Replicated SQLite (LiteFS / rqlite).** Put the existing database
   file behind LiteFS (streaming replication with a single primary) or
   swap `store/sqlite.js` for rqlite's HTTP API. The store interface is
   already isolated (`create/get/update/list/appendEvent/
   claimInterrupted`), and every write is a short transaction, so the
   persist-before-notify contract is preserved: appends still commit
   before the EventBus fires. API processes then run on multiple nodes
   reading from local replicas.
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
