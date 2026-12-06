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
