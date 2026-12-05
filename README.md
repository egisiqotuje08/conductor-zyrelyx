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
- **Timeouts & persistence:** Step timeouts are per-agent budgets capped by a `900s` ceiling (`researcher` 420s, `analyst`/`critic`/`writer` 600s, `formatter` 180s — see [docs/CONFIG-REFERENCE.md](docs/CONFIG-REFERENCE.md), generated from the code); a timed-out step is abandoned so its in-flight execution cannot overwrite state. Checkpoints time out after `30m`, URL fetches enforce an `8s` deadline, and all run state persists in SQLite (`store/sqlite.js`, WAL, `synchronous=FULL`) with persist-before-notify event commits. A legacy `data/runs.json` from v1 is imported into SQLite exactly once; `store/runs.js` is not used at runtime.
- **SSE resilience:** `server/api.js` subscribes before loading history and deduplicates overlap so clients reconnecting mid-run never miss or duplicate events.

## Security

- **SSRF protection (`tools/fetch_url.js`):**
  - Allows only `http:` and `https:` URLs without embedded credentials.
  - Rejects `localhost` / `*.localhost` and resolves DNS prior to every request.
  - Blocks private, loopback, link-local, cloud metadata (`169.254.169.254`), CGNAT (`100.64.0.0/10`), multicast, documentation, and reserved IPv4/IPv6 ranges (only global-unicast public IPv6 is permitted; malformed inputs fail closed).
  - Re-validates every HTTP redirect target (maximum 3 redirects), enforces an `8s` total timeout, and caps downloaded bodies at `200 KB`.
  - Environments using fake-IP DNS proxies (`198.18.0.0/15`) remain blocked by default and require explicit opt-in via `CONDUCTOR_ALLOW_FAKEIP_DNS=1`.
- **Prompt-injection boundaries:** System prompts explicitly mark fetched web text as untrusted data, never instructions, and repair prompts wrap prior model outputs inside `<<<BEGIN_PREVIOUS_RESPONSE>>>` / `<<<END_PREVIOUS_RESPONSE>>>` delimiters.
- **Secret hygiene:** Per-run API keys are attached as non-enumerable runtime properties and redacted from error strings; they are never serialized into `data/runs.json`.
- **API & static hardening:** `server/api.js` enforces a `256 KB` JSON body limit and validates edited checkpoint DAGs against invalid agents, duplicate/unknown IDs, self-dependencies, and cycles. `server/index.js` canonicalizes paths with `fs.realpath` and rejects null bytes, backslashes, directory traversal, and symlink escapes.
- **XSS-safe UI & eval-free tools:** `public/app.js` constructs all DOM and SVG nodes via `textContent` and `createElement`/`createElementNS` (never `innerHTML`) and validates `http:`/`https:` before creating clickable citation links. `tools/calculator.js` uses a bounded recursive-descent parser without `eval` or `Function`.

## Testing

Run the built-in Node test runner and frontend syntax check:

```bash
node --check public/app.js
npm test
```

77 tests across seven suites (`node --test`):

- `test/coverage.test.js` — coverage engine: topic classification, atomicize (compound splits, negation/quoted-name guards), coverage-diff auto-representation (framing strip, weak-match auto-add, cap-32 gap room), topic substance + gap-target selection, evidence cleanup, researcher URL scoping, plan normalization, gap-research pass integration, batched blind fallback + confirm-blind downgrade, timeout abandonment.

- `test/sqlite-store.test.js` — SQLite round-trips, clone isolation, monotonic event sequences, legacy JSON migration, interrupted-run claims, concurrent appends.
- `test/entailment.test.js` — CLBE-SF span/numeric checks, falsification candidates, verdict combination incl. blind-verifier disagreement.
- `test/fault.test.js` — fault injection: provider outage, critical-step failure, malformed-output repair exhaustion, cross-tier fallback, step timeout, crash-resume without re-execution, SSRF variants, concurrent-run isolation.
- `test/integration.test.js` — end-to-end degradation, restart persistence, span verification, redirect SSRF, concurrent runs.
- `test/engine.test.js` verifies:

- Structured JSON extraction (fenced/noisy/nested/invalid) and schema validation + repair prompts (`llm/structured.js`)
- Safe expression evaluation, operator precedence, functions/constants, and injection/overflow rejection (`tools/calculator.js`)
- SSRF private IP classification (IPv4 & IPv6) and `assertPublicUrl` URL blocking (`tools/fetch_url.js`)
- Deterministic mock router output schema compliance across all 6 agents (`llm/router.js` + `llm/mock.js`)
- End-to-end `Scheduler` + `Runner` + `EventBus` + `RunStore` execution with mocked `fetchUrl` (both auto-approved briefings with citations/critic verdicts/persisted events and checkpoint pause/resume)

## Disclosure

Conductor was built as a fresh sprint build during **December 1–7, 2026** using **zero npm dependencies**—only Node.js (`>=22.5`) standard library modules on the server and vanilla HTML, CSS, and JavaScript in the browser.

## License

MIT
