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

const maxConcurrency = num(grab(scheduler, /const MAX_CONCURRENCY = ([\d_]+);/, 'MAX_CONCURRENCY'));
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
| Max concurrent steps per topological level | **${maxConcurrency}** |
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

## Crash-resume guarantee

On boot, runs left in \`running\` / \`awaiting_checkpoint\` are claimed for resume;
steps already \`completed\` with a persisted output are never re-executed.
Live evidence: \`bench/evidence/crash-resume-live.log\`.
`;

fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
fs.writeFileSync(path.join(root, 'docs/CONFIG-REFERENCE.md'), md);
console.log('wrote docs/CONFIG-REFERENCE.md');
