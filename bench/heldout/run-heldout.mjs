// bench/heldout/run-heldout.mjs — held-out evaluation runner (Supabase, Railway).
// Conductor: live deployment https://conductor.xawd.my.id, final engine frozen
// (no engine/threshold change). Baseline: single-prompt MiniMax-M3 via 9Router
// (mmg/MiniMax-M3, tunnel 127.0.0.1:20127), identical protocol to the final
// round's bench/baseline-only.mjs. Raw outputs: bench/heldout/raw/.
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.CONDUCTOR_BASE || 'https://conductor.xawd.my.id';
const ROUTER = process.env.MULTOS_BASE || 'http://127.0.0.1:20127/v1';
const ROUTER_KEY = process.env.MULTOS_KEY || '';
const STRONG_MODEL = process.env.BENCH_STRONG_MODEL || 'mmg/MiniMax-M3';
const REPS = 2;

const heldoutDir = import.meta.dirname;
const benchDir = path.join(heldoutDir, '..');
const tasks = JSON.parse(fs.readFileSync(path.join(heldoutDir, 'tasks-heldout.json'), 'utf8'));
const rawDir = path.join(heldoutDir, 'raw');
fs.mkdirSync(rawDir, { recursive: true });

const stamp = () => new Date().toISOString();
const say = (...a) => console.log(`[${stamp()}]`, ...a);

// Conductor goal: identical wording to bench/run.mjs goalFor.
function conductorGoal(task) {
  return `Audit ${task.vendor} as a vendor: extract pricing, SLA/uptime, security/compliance, and data-handling claims from its public pages, flag contradictions and unsupported claims, and produce a diligence briefing.`;
}
// Baseline goal: identical wording to bench/baseline-only.mjs goalFor (final round).
function baselineGoal(task) {
  return `Vendor due diligence for ${task.vendor}: audit the vendor's public claims (pricing, SLA/uptime, security/compliance, data handling) from its own pages. Sources: ${task.urls.join(', ')}`;
}

async function fetchRetry(url, options, tries = 5, timeoutMs = 60000) {
  let lastError;
  for (let i = 0; i < tries; i += 1) {
    try {
      const res = await fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
      if (res.status >= 500) throw new Error(`HTTP ${res.status}`);
      return res;
    } catch (error) {
      lastError = error;
      await new Promise((r) => setTimeout(r, 3000 * (i + 1)));
    }
  }
  throw lastError;
}

async function runConductor(task) {
  const started = Date.now();
  const create = await fetchRetry(`${BASE}/api/runs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      workflow: 'vendor_diligence',
      goal: conductorGoal(task),
      sources: task.pages.filter((p) => p.file).map((p) => p.url),
      autoApprove: true,
    }),
  });
  if (!create.ok) throw new Error(`create run HTTP ${create.status}: ${await create.text()}`);
  const { runId } = await create.json();
  say(`${task.id}: conductor run ${runId} created`);
  const deadline = Date.now() + 35 * 60 * 1000;
  while (Date.now() < deadline) {
    const res = await fetchRetry(`${BASE}/api/runs/${runId}`, {});
    const run = await res.json();
    if (['completed', 'failed', 'cancelled'].includes(run.status)) {
      return { runId, wallMs: Date.now() - started, run };
    }
    await new Promise((r) => setTimeout(r, 5000));
  }
  throw new Error(`run ${runId} timed out`);
}

function snapshotText(task) {
  return task.pages
    .filter((p) => p.file)
    .map((p) => `\n\n=== SOURCE: ${p.url} ===\n${fs.readFileSync(path.join(benchDir, p.file), 'utf8').slice(0, 8000)}`)
    .join('');
}

const schema = {
  type: 'object',
  required: ['claims', 'briefing'],
  properties: {
    claims: {
      type: 'array',
      items: {
        type: 'object',
        required: ['claim', 'evidence', 'sourceUrl', 'verdict'],
        properties: {
          claim: { type: 'string' },
          evidence: { type: 'string' },
          sourceUrl: { type: 'string' },
          verdict: { type: 'string', enum: ['supported', 'unsupported', 'contradicted'] },
        },
      },
    },
    briefing: { type: 'string' },
  },
};

async function runBaseline(task) {
  const started = Date.now();
  const res = await fetchRetry(`${ROUTER}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(ROUTER_KEY ? { Authorization: `Bearer ${ROUTER_KEY}` } : {}) },
    body: JSON.stringify({
      model: STRONG_MODEL,
      stream: false,
      temperature: 0.2,
      max_tokens: 16000,
      messages: [
        {
          role: 'system',
          content: [
            'You are a vendor due-diligence analyst. Using ONLY the source texts provided, extract atomic vendor claims (pricing, SLA/uptime, security/compliance, data handling).',
            'For each claim give a verbatim evidence excerpt copied from the source text, its source URL, and your verdict: supported only if the excerpt literally establishes the claim.',
            'Return at most 10 claims, each evidence excerpt at most 30 words. Then write a short diligence briefing (at most 150 words). Flag anything the sources do not establish instead of asserting it.',
            `Respond with ONLY one valid JSON object matching this schema: ${JSON.stringify(schema)}`,
          ].join('\n\n'),
        },
        { role: 'user', content: `Goal: ${baselineGoal(task)}\n${snapshotText(task)}` },
      ],
    }),
  }, 3, 600000);
  if (!res.ok) throw new Error(`baseline HTTP ${res.status}: ${await res.text()}`);
  const data = await res.json();
  const content = data.choices?.[0]?.message?.content || '';
  let parsed = null;
  try {
    const start = content.indexOf('{');
    const end = content.lastIndexOf('}');
    parsed = JSON.parse(content.slice(start, end + 1));
  } catch { parsed = null; }
  return { wallMs: Date.now() - started, model: STRONG_MODEL, usage: data.usage || null, rawContent: content, parsed };
}

function conductorOk(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')).run?.status === 'completed'; } catch { return false; }
}
function baselineOk(file) {
  try { return (JSON.parse(fs.readFileSync(file, 'utf8')).parsed?.claims?.length || 0) > 0; } catch { return false; }
}

// --- baseline passes (fast; first, as in run-final-vps.sh) ---
for (let pass = 1; pass <= 4; pass += 1) {
  const missing = [];
  for (const t of tasks) for (let r = 1; r <= REPS; r += 1) {
    const f = path.join(rawDir, `${t.id}-baseline-r${r}.json`);
    if (!baselineOk(f)) missing.push([t, r, f]);
  }
  say(`baseline pass ${pass}: missing ${missing.length}`);
  if (!missing.length) break;
  for (const [t, r, f] of missing) {
    try {
      const b = await runBaseline(t);
      fs.writeFileSync(f, JSON.stringify(b, null, 2));
      say(`baseline ${t.id} r${r}: wall=${Math.round(b.wallMs / 1000)}s claims=${b.parsed?.claims?.length ?? 'parse-fail'}`);
    } catch (e) { say(`baseline ${t.id} r${r} ERROR: ${e.message}`); }
  }
}

// --- conductor passes (4 runs concurrently per pass; failed raws dropped+retried) ---
for (let pass = 1; pass <= 4; pass += 1) {
  const missing = [];
  for (const t of tasks) for (let r = 1; r <= REPS; r += 1) {
    const f = path.join(rawDir, `${t.id}-conductor-r${r}.json`);
    if (!conductorOk(f)) missing.push([t, r, f]);
  }
  say(`conductor pass ${pass}: missing ${missing.length}`);
  if (!missing.length) break;
  await Promise.all(missing.map(async ([t, r, f]) => {
    try {
      const c = await runConductor(t);
      fs.writeFileSync(f, JSON.stringify(c, null, 2));
      say(`conductor ${t.id} r${r}: ${c.run.status} wall=${Math.round(c.wallMs / 1000)}s runId=${c.runId}`);
    } catch (e) {
      say(`conductor ${t.id} r${r} ERROR: ${e.message}`);
      fs.writeFileSync(f, JSON.stringify({ error: e.message, wallMs: 0, run: { status: 'bench_error', usage: null, steps: {}, briefing: null } }, null, 2));
    }
  }));
}

const index = [];
for (const t of tasks) for (let r = 1; r <= REPS; r += 1) {
  const cf = path.join(rawDir, `${t.id}-conductor-r${r}.json`);
  const bf = path.join(rawDir, `${t.id}-baseline-r${r}.json`);
  let c = null, b = null;
  try { c = JSON.parse(fs.readFileSync(cf, 'utf8')); } catch {}
  try { b = JSON.parse(fs.readFileSync(bf, 'utf8')); } catch {}
  index.push({ task: t.id, rep: r, conductorRunId: c?.runId || null, conductorWallMs: c?.wallMs || 0, conductorStatus: c?.run?.status || 'missing', baselineWallMs: b?.wallMs || 0, baselineClaims: b?.parsed?.claims?.length ?? null });
  say(`${t.id} r${r}: conductor=${c?.run?.status || 'MISSING'} baselineClaims=${b?.parsed?.claims?.length ?? 'MISSING'}`);
}
fs.writeFileSync(path.join(rawDir, 'index.json'), JSON.stringify(index, null, 2));
say('HELDOUT RUN DONE');
