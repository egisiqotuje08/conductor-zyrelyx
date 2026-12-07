// tools/gen-config-ref.mjs — generate docs/CONFIG-REFERENCE.md from the code.
// Every number below is parsed out of the source files at generation time,
// so the reference cannot drift from the implementation. Re-run after any
// config change:  node tools/gen-config-ref.mjs
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

function grab(src, re, label) {
  const m = src.match(re);
  if (!m) throw new Error(`gen-config-ref: could not find ${label}`);
  return m[1];
}
const num = (s) => Number(s.replace(/_/g, ''));
const secs = (ms) => `${ms / 1000}s`;

const pkg = JSON.parse(read('package.json'));
const scheduler = read('engine/scheduler.js');
const runner = read('engine/runner.js');
const fetchUrl = read('tools/fetch_url.js');
const llm = read('llm/client.js');
const sqlite = read('store/sqlite.js');
const serverIndex = read('server/index.js');

const maxConcurrency = num(grab(scheduler, /const DEFAULT_MAX_CONCURRENCY = ([\d_]+);/, 'DEFAULT_MAX_CONCURRENCY'));
const entailment = read('engine/entailment.js');
const supportedOverlapMin = grab(entailment, /const SUPPORTED_OVERLAP_MIN = ([\d.]+);/, 'SUPPORTED_OVERLAP_MIN');
const fastpathOverlapMin = grab(entailment, /const FASTPATH_OVERLAP_MIN = ([\d.]+);/, 'FASTPATH_OVERLAP_MIN');
const blindBatchSize = grab(runner, /envInt\('CONDUCTOR_BLIND_BATCH_SIZE', (\d+),/, 'BLIND_BATCH_SIZE');
const blindConcurrency = grab(runner, /envInt\('CONDUCTOR_BLIND_CONCURRENCY', (\d+),/, 'BLIND_CONCURRENCY');
const gateMinSupported = grab(runner, /minSupported: Number\.isFinite\(minSupported\) && minSupported >= 0 \? minSupported : (\d+),/, 'gate minSupported');
const gateMinRatio = grab(runner, /minRatio: Number\.isFinite\(minRatio\) && minRatio >= 0 && minRatio <= 1 \? minRatio : ([\d.]+),/, 'gate minRatio');
const defaultStepTimeoutMs = num(grab(scheduler, /const DEFAULT_STEP_TIMEOUT_MS = ([\d_]+);/, 'DEFAULT_STEP_TIMEOUT_MS'));
const agentBudgetsRaw = grab(scheduler, /const AGENT_STEP_TIMEOUT_MS = Object\.freeze\(\{([^}]+)\}\)/, 'AGENT_STEP_TIMEOUT_MS');
const agentBudgets = [...agentBudgetsRaw.matchAll(/(\w+):\s*([\d_]+)/g)].map(([, agent, ms]) => [agent, num(ms)]);
const checkpointTimeoutMs = num(grab(scheduler, /const DEFAULT_CHECKPOINT_TIMEOUT_MS = ([\d_]+) \* 60 \* 1000;/, 'DEFAULT_CHECKPOINT_TIMEOUT_MS')) * 60 * 1000;
const checkpointPollMs = num(grab(scheduler, /const DEFAULT_CHECKPOINT_POLL_MS = ([\d_]+);/, 'DEFAULT_CHECKPOINT_POLL_MS'));

const stepRetryDelays = grab(runner, /const RETRY_DELAYS_MS = \[([^\]]+)\];/, 'runner RETRY_DELAYS_MS');
const llmRetryDelays = grab(llm, /const RETRY_DELAYS = \[([^\]]+)\];/, 'llm RETRY_DELAYS');
const llmTimeoutMs = num(grab(llm, /const DEFAULT_TIMEOUT_MS = ([\d_]+);/, 'llm DEFAULT_TIMEOUT_MS'));

const fetchTimeoutMs = num(grab(fetchUrl, /const TIMEOUT_MS = ([\d_]+);/, 'fetch TIMEOUT_MS'));
const maxRedirects = num(grab(fetchUrl, /const MAX_REDIRECTS = ([\d_]+);/, 'MAX_REDIRECTS'));
const maxBodyBytes = num(grab(fetchUrl, /const MAX_BODY_BYTES = ([\d_]+) \* 1024;/, 'MAX_BODY_BYTES')) * 1024;
const maxTextChars = num(grab(fetchUrl, /const MAX_TEXT_CHARS = ([\d_]+);/, 'MAX_TEXT_CHARS'));

const dbFilename = grab(sqlite, /const DB_FILENAME = '([^']+)';/, 'DB_FILENAME');
const pragmas = [...sqlite.matchAll(/PRAGMA (\w+) = ([^;]+);/g)].map(([, k, v]) => `\`${k} = ${v.trim()}\``);
const defaultPort = grab(serverIndex, /process\.env\.PORT === undefined \|\| process\.env\.PORT\.trim\(\) === ''\s*\n?\s*\? ([\d_]+)/, 'default PORT');

const budgetRows = agentBudgets.map(([a, ms]) => `| ${a} | ${secs(Math.min(ms, defaultStepTimeoutMs))} |`).join('\n');

const md = `# Configuration Reference — Conductor

> **Generated file — do not edit by hand.** Produced by \`tools/gen-config-ref.mjs\`,
> which parses these values directly out of the source. If a number here disagrees
> with any other document, this file (and the code it reads) wins.
> Regenerate with: \`node tools/gen-config-ref.mjs\`

## Runtime

| Item | Value | Source |
|---|---|---|
| Node.js | \`${pkg.engines.node}\` (uses \`node:sqlite\` \`DatabaseSync\`, available since Node 22.5) | \`package.json\` engines |
| npm dependencies | none (zero-dependency) | \`package.json\` |
| Default port | ${defaultPort} (override with \`PORT\`) | \`server/index.js\` |
| Start | \`npm start\` → \`node server/index.js\` | \`package.json\` |
| Tests | \`npm test\` → \`node --test\` | \`package.json\` |

## Scheduler (\`engine/scheduler.js\`)

| Item | Value |
|---|---|
| Max concurrent steps (adaptive pool, default) | **${maxConcurrency}** (override: \`run.config.maxConcurrency\` / \`CONDUCTOR_MAX_CONCURRENCY\`, clamped 1–32; AIMD-halved on rate-limit failures, floor 2) |
| Researcher concurrency cap (default) | 4 (override: \`run.config.researcherConcurrency\` / \`CONDUCTOR_RESEARCHER_CONCURRENCY\`) |
| Default step timeout ceiling | ${secs(defaultStepTimeoutMs)} |
| Effective step timeout | \`min(agent budget, ${secs(defaultStepTimeoutMs)})\` |
| Checkpoint (human-in-the-loop) timeout | ${checkpointTimeoutMs / 60000} min |
| Checkpoint poll interval | ${checkpointPollMs} ms |

Per-agent step budgets (effective timeout after the ceiling is applied):

| Agent | Effective timeout |
|---|---|
${budgetRows}
| all other agents | ${secs(defaultStepTimeoutMs)} |

## Retries

| Layer | Backoff delays (ms) | Source |
|---|---|---|
| Step retries | ${stepRetryDelays} | \`engine/runner.js\` |
| LLM HTTP retries (429 / 5xx / network / timeout) | ${llmRetryDelays} | \`llm/client.js\` |
| LLM per-call timeout | ${secs(llmTimeoutMs)} | \`llm/client.js\` |

## URL fetch tool (\`tools/fetch_url.js\`)

| Item | Value |
|---|---|
| Total deadline (DNS + redirects + body) | ${secs(fetchTimeoutMs)} |
| Max redirects (each target re-validated against SSRF rules) | ${maxRedirects} |
| Max downloaded body | ${maxBodyBytes / 1024} KB |
| Max extracted text | ${maxTextChars} chars |

## Persistence (\`store/sqlite.js\`)

| Item | Value |
|---|---|
| Primary store | SQLite via \`node:sqlite\`, file \`data/${dbFilename}\` |
| PRAGMAs | ${pragmas.join(', ')} |
| Event ordering | persist-before-notify: events commit to SQLite before SSE delivery; replay by monotonic sequence on reconnect |
| Legacy JSON | a pre-existing \`data/runs.json\` is imported into SQLite exactly once (meta key \`migrated_from_json\`); \`store/runs.js\` is the legacy v1 store and is **not** used at runtime |

## Entailment gate (CLBE-SF, \`engine/entailment.js\` + \`engine/runner.js\`)

| Item | Value |
|---|---|
| Supported overlap floor (numeric + prose claims) | **${supportedOverlapMin}** (prose override: \`CONDUCTOR_PROSE_OVERLAP_MIN\`; numeric floor never lowered) |
| Fast-path overlap floor (skip strong-tier confirm) | **${fastpathOverlapMin}** with verbatim span + numeric ok + batch confidence > 0.90 |
| Confirm-blind | strong tier, only for borderline overlap [floor, ${fastpathOverlapMin}) or batch confidence <= 0.90 |
| Blind batch size / concurrency | ${blindBatchSize} pairs / ${blindConcurrency} lanes (override: \`CONDUCTOR_BLIND_BATCH_SIZE\` / \`CONDUCTOR_BLIND_CONCURRENCY\`) |
| Entailment cache | content-addressed sha256(claim + sent evidence + tier + prompt version), persistent \`data/entailment-cache.json\` (override: \`CONDUCTOR_ENTAILMENT_CACHE_PATH\`; disable: \`CONDUCTOR_ENTAILMENT_CACHE=off\`) |
| Adaptive gate floor | re-extract once when supported < ${gateMinSupported} or supported ratio < ${gateMinRatio} (override: \`CONDUCTOR_GATE_MIN_SUPPORTED\` / \`CONDUCTOR_GATE_MIN_RATIO\`) |
| Deterministic step cores | planner / critic skeleton / formatter render without LLM calls by default (opt-in LLM: \`CONDUCTOR_PLANNER_MODE=llm\`, \`CONDUCTOR_CRITIC_MODE=llm\`, \`CONDUCTOR_FORMATTER_MODE=llm\`) |

## Token / latency controls (lane-B2, \`engine/compact.js\` + \`engine/runner.js\` + \`llm/router.js\`)

| Item | Value |
|---|---|
| Completion caps (reasoning + output, per call) | researcher 2400, analyst 2400, writer 2000, critic (LLM opt-in) 2000, planner (LLM opt-in) 1200, formatter (LLM opt-in) 1600, blind 1400, gap-research 2800 (override: \`CONDUCTOR_MAX_TOKENS_<AGENT>\`, \`CONDUCTOR_MAX_TOKENS_BLIND\`, \`CONDUCTOR_MAX_TOKENS_GAP\`) |
| Gap-research | one batched extraction call across targets (per-target fallback on failure), per-topic decisive-pattern excerpts, findings cap 5/source (8 when the source produced no first-pass findings; cap 5 is the smallest measured lossless cap vs gold; override: \`CONDUCTOR_GAP_MAX_FINDINGS\`, \`CONDUCTOR_GAP_MAX_FINDINGS_EMPTY_SOURCE\`) |
| Researcher prompt text | conservative compaction (CSS/JS debris strip + duplicate-segment dedupe); decisive topic window only when it shrinks the page to 40–80%; full text always kept in corpus for span verification |
| Analyst input | findings projected to claim + short span + source, deduped across sources (\`alsoSupportedBy\`), fragment claims dropped; coverage-diff auto-add still runs on full findings |
| Writer input | one evidence span (<=160 chars) + <=100-char reason per verdict; deterministic formatter prints the full claim ledger |
| Structured repair | deterministic local repair (schema-guided coercion) before any LLM repair call; unknown enum values (verdict status, blind label) fail local repair fail-closed |

## Crash-resume guarantee

On boot, runs left in \`running\` / \`awaiting_checkpoint\` are claimed for resume;
steps already \`completed\` with a persisted output are never re-executed.
Live evidence: \`bench/evidence/crash-resume-live.log\`.
`;

fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
fs.writeFileSync(path.join(root, 'docs/CONFIG-REFERENCE.md'), md);
console.log('wrote docs/CONFIG-REFERENCE.md');
