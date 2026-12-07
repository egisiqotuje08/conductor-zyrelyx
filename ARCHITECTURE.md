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
by two model families with published deterministic adjudication — the
conservative headline pair is GLM-5.3-Flash + Kimi-K3.1-Pro (both
independent of the Conductor tiers), and
GLM-5.3-Flash + MiniMax-M3.1-Flash is reported only as a sensitivity
bound; a 39-claim human-authored gold
checklist and 20 trap claims. R6.2 results are generated from `bench/results-headline-glm-kimi.json` (headline pair, GLM+Kimi) and `bench/results-r62-minimax-l2.json` (sensitivity pair, GLM+MiniMax), never hand-copied. The sensitivity-pair precision below is not the headline: the conservative headline pair (GLM+Kimi, R6.2) is claimed in the same generated table, and every figure names its pair and round.

<!-- BENCH:BEGIN -->
<!-- generated by tools/gen-benchmark-tables.mjs from bench/results-headline-glm-kimi.json (2026-12-06T22:42:47.560Z) + bench/results-r62-minimax-l2.json (2026-12-07T00:29:53.182Z); do not edit by hand -->

Round **R6.2** (identical 565 claims, conductor `bench/raw-r62/` + baseline reused from `bench/raw-r6/`). Labeler pairs: **headline pair (GLM-5.3-Flash + Kimi-K3.1-Pro), R6.2** is the conservative headline; **sensitivity pair (GLM-5.3-Flash + MiniMax-M3.1-Flash), R6.2** is a sensitivity bound (MiniMax shares the Conductor model family). Every figure below names its pair and round.

| Metric | Conductor (CLBE-SF) | Single-prompt baseline |
|---|---|---|
| Supported-claim precision — headline pair (GLM-5.3-Flash + Kimi-K3.1-Pro), R6.2 | 96.6% (95% CI 92.2%–98.5%, 141/146) — headline R6.2 | 68.0% (95% CI 60.8%–74.5%, 119/175) — headline R6.2 |
| Supported-claim precision — sensitivity pair (GLM-5.3-Flash + MiniMax-M3.1-Flash), R6.2 | 98.6% (95% CI 95.1%–99.6%, 144/146) — sensitivity R6.2 | 86.9% (95% CI 81.1%–91.1%, 152/175) — sensitivity R6.2 |
| False-support rate — headline pair, R6.2 | 3.4% | 32.0% |
| False-support rate — sensitivity pair, R6.2 | 1.4% | 13.1% |
| Gold checklist recall — R6.2 claims (matching-based, pair-independent) | 79.5% (95% CI 64.5%–89.2%, 31/39) | 69.2% (27/39) |
| Trap claims asserted as supported — R6.2 | 1 / 20 | 3 / 20 |
| Median latency per audit — R6.2 | 218.9s | 37.8s |
| Median tokens per audit — R6.2 | 81042.5 | 11690 |
| Median cost per audit — R6.2 | $0.223 | n/a |
| Labeler agreement — headline pair, R6.2 | 470/565 (83.2%) | — |
| Labeler agreement — sensitivity pair, R6.2 | 515/565 (91.2%) | — |

Per-task supported-claim precision (headline pair, R6.2, derived from blind audit labels):

| Task | Pair | Conductor supported | Conductor precision | Baseline supported | Baseline precision |
|---|---|---|---|---|---|
| cloudflare | headline R6.2 | 10 | 100.0% (10/10) | 13 | 69.2% (9/13) |
| datadog | headline R6.2 | 17 | 100.0% (17/17) | 16 | 62.5% (10/16) |
| github | headline R6.2 | 13 | 100.0% (13/13) | 16 | 37.5% (6/16) |
| linear | headline R6.2 | 22 | 95.5% (21/22) | 19 | 78.9% (15/19) |
| mongodb | headline R6.2 | 18 | 94.4% (17/18) | 20 | 80.0% (16/20) |
| notion | headline R6.2 | 22 | 90.9% (20/22) | 19 | 84.2% (16/19) |
| pagerduty | headline R6.2 | 13 | 100.0% (13/13) | 20 | 55.0% (11/20) |
| snowflake | headline R6.2 | 1 | 100.0% (1/1) | 16 | 75.0% (12/16) |
| stripe | headline R6.2 | 16 | 100.0% (16/16) | 16 | 75.0% (12/16) |
| vercel | headline R6.2 | 14 | 92.9% (13/14) | 20 | 60.0% (12/20) |

Per-task supported-claim precision (sensitivity pair, R6.2, derived from blind audit labels):

| Task | Pair | Conductor supported | Conductor precision | Baseline supported | Baseline precision |
|---|---|---|---|---|---|
| cloudflare | sensitivity R6.2 | 10 | 100.0% (10/10) | 13 | 61.5% (8/13) |
| datadog | sensitivity R6.2 | 17 | 100.0% (17/17) | 16 | 87.5% (14/16) |
| github | sensitivity R6.2 | 13 | 100.0% (13/13) | 16 | 81.3% (13/16) |
| linear | sensitivity R6.2 | 22 | 100.0% (22/22) | 19 | 89.5% (17/19) |
| mongodb | sensitivity R6.2 | 18 | 100.0% (18/18) | 20 | 85.0% (17/20) |
| notion | sensitivity R6.2 | 22 | 95.5% (21/22) | 19 | 94.7% (18/19) |
| pagerduty | sensitivity R6.2 | 13 | 100.0% (13/13) | 20 | 75.0% (15/20) |
| snowflake | sensitivity R6.2 | 1 | 100.0% (1/1) | 16 | 93.8% (15/16) |
| stripe | sensitivity R6.2 | 16 | 100.0% (16/16) | 16 | 100.0% (16/16) |
| vercel | sensitivity R6.2 | 14 | 92.9% (13/14) | 20 | 95.0% (19/20) |
<!-- BENCH:END -->

See `bench/BENCHMARK.md` for method, significance, and caveats.
