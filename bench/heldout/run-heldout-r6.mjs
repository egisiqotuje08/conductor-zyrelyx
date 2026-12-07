// bench/heldout/run-heldout-r6.mjs — R6 held-out runner (Fly.io, Neon,
// PlanetScale, Render). Preregistered in bench/heldout/PREREG-R6.md.
// Systems: (1) Conductor live deployment, final engine frozen (fail-closed
// gate overlap >= 0.85 + per-span verbatim; no engine/threshold change);
// (2) single-prompt baseline, identical protocol to R5 (MiniMax-M3 via
// 9Router, mmg/MiniMax-M3, temperature 0.2, pinned snapshots);
// (3) equal-budget baseline: same strong model, self-consistency sampling
// (temperature 0.7) until cumulative tokens >= Conductor tokens for the
// same task+rep (cap 12 samples), aggregated by the preregistered cluster
// rule. Run order: conductor -> baseline -> equal-budget (budget target
// comes from the conductor raw). Raw outputs: bench/heldout/raw-r6/.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const entailment = require('../../engine/entailment.js');

const BASE = process.env.CONDUCTOR_BASE || 'https://conductor.xawd.my.id';
const ROUTER = process.env.MULTOS_BASE || 'http://127.0.0.1:20127/v1';
const ROUTER_KEY = process.env.MULTOS_KEY || '';
const STRONG_MODEL = process.env.BENCH_STRONG_MODEL || 'mmg/MiniMax-M3';
const REPS = 2;
const EQ_MAX_SAMPLES = 12; // preregistered cap (PREREG-R6.md §7)

const heldoutDir = import.meta.dirname;
const benchDir = path.join(heldoutDir, '..');
const tasks = JSON.parse(fs.readFileSync(path.join(heldoutDir, 'tasks-heldout-r6.json'), 'utf8'));
const rawDir = path.join(heldoutDir, 'raw-r6');
fs.mkdirSync(rawDir, { recursive: true });

const stamp = () => new Date().toISOString();
const say = (...a) => console.log(`[${stamp()}]`, ...a);

// Conductor goal: identical wording to bench/run.mjs goalFor (as in R5).
function conductorGoal(task) {
  return `Audit ${task.vendor} as a vendor: extract pricing, SLA/uptime, security/compliance, and data-handling claims from its public pages, flag contradictions and unsupported claims, and produce a diligence briefing.`;
}
// Baseline goal: identical wording to bench/baseline-only.mjs goalFor (as in R5).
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
      await new Promise((r) => setTimeout(r, 1000 * (i + 1)));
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

function usageTokens(usage) {
  if (!usage) return 0;
  return (usage.promptTokens || usage.prompt_tokens || 0) + (usage.completionTokens || usage.completion_tokens || 0);
}

async function runBaselineSample(task, temperature) {
  const started = Date.now();
  const res = await fetchRetry(`${ROUTER}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(ROUTER_KEY ? { Authorization: `Bearer ${ROUTER_KEY}` } : {}) },
    body: JSON.stringify({
      model: STRONG_MODEL,
      stream: false,
      temperature,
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
  return { wallMs: Date.now() - started, model: STRONG_MODEL, temperature, usage: data.usage || null, tokens: usageTokens(data.usage), rawContent: content, parsed };
}

// Preregistered self-consistency aggregation (PREREG-R6.md §7): cluster
// claims across samples with the audit matching rule; keep clusters seen in
// >= 2 samples; cluster verdict = supported iff a majority of its samples
// said supported; representative claim/evidence from the first sample (first
// supported-verdict sample for evidence when one exists).
function matchesClaim(a, b) {
  return entailment.lexicalOverlap(a, b) >= 0.5 && entailment.lexicalOverlap(b, a) >= 0.35;
}
function aggregateSamples(samples) {
  const clusters = [];
  samples.forEach((sample, sampleIdx) => {
    for (const c of sample.parsed?.claims || []) {
      if (!c.claim) continue;
      let cluster = clusters.find((cl) => matchesClaim(cl.claim, c.claim));
      if (!cluster) {
        cluster = { claim: c.claim, evidence: c.evidence || '', sourceUrl: c.sourceUrl || '', samples: new Set(), supportedVotes: 0, totalVotes: 0, firstSupportedEvidence: null };
        clusters.push(cluster);
      }
      if (!cluster.samples.has(sampleIdx)) {
        cluster.samples.add(sampleIdx);
        cluster.totalVotes += 1;
        if (c.verdict === 'supported') {
          cluster.supportedVotes += 1;
          if (!cluster.firstSupportedEvidence) cluster.firstSupportedEvidence = c.evidence || '';
        }
      }
    }
  });
  return clusters
    .filter((cl) => cl.samples.size >= 2)
    .map((cl) => ({
      claim: cl.claim,
      evidence: cl.firstSupportedEvidence || cl.evidence,
      sourceUrl: cl.sourceUrl,
      verdict: cl.supportedVotes * 2 > cl.totalVotes ? 'supported' : 'unsupported',
      sampleCount: cl.samples.size,
      supportedVotes: cl.supportedVotes,
      totalVotes: cl.totalVotes,
    }));
}

async function runEqualBudget(task, budgetTarget, file) {
  const started = Date.now();
  // Transport-only checkpoint/resume (PREREG-R6.md §11 2026-12-07): each
  // successful sample is persisted immediately, so a driver restart resumes
  // the identical successful-sample sequence instead of discarding it.
  // Requests, temperature, budget rule, cap, and aggregation are unchanged.
  const partialPath = file ? file.replace(/\.json$/, '.partial.json') : null;
  let samples = [];
  if (partialPath) {
    try {
      const saved = JSON.parse(fs.readFileSync(partialPath, 'utf8'));
      if (Array.isArray(saved.samples)) samples = saved.samples;
    } catch { samples = []; }
  }
  let totalTokens = samples.reduce((n, s) => n + (s.tokens || 0), 0);
  if (samples.length) say(`equalbudget ${task.id}: resumed ${samples.length} checkpointed samples cumulative=${totalTokens}/${budgetTarget}`);
  const checkpoint = () => {
    if (!partialPath) return;
    const tmp = `${partialPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ samples: samples.map((s) => ({ wallMs: s.wallMs, usage: s.usage, tokens: s.tokens, parsed: s.parsed })) }));
    fs.renameSync(tmp, partialPath);
  };
  while (samples.length < EQ_MAX_SAMPLES && totalTokens < budgetTarget) {
    // Transport resilience (PREREG-R6.md §11 2026-12-07): retry the identical
    // sample request with backoff on transient provider errors (503/404
    // credential rotation); only successful samples count toward the budget.
    let sample = null;
    for (let attempt = 1; attempt <= 200; attempt += 1) {
      try { sample = await runBaselineSample(task, 0.7); break; } catch (e) {
        say(`equalbudget ${task.id}: sample attempt ${attempt} ERROR: ${e.message}; backoff`);
        if (attempt === 200) throw e;
        await new Promise((r) => setTimeout(r, Math.min(6000, 2000 * attempt) + Math.floor(Math.random() * 3000)));
      }
    }
    samples.push(sample);
    totalTokens += sample.tokens;
    checkpoint();
    say(`equalbudget ${task.id}: sample ${samples.length} tokens=${sample.tokens} cumulative=${totalTokens}/${budgetTarget}`);
  }
  const aggregated = aggregateSamples(samples);
  return {
    wallMs: Date.now() - started,
    model: STRONG_MODEL,
    budgetTarget,
    totalTokens,
    budgetRatio: budgetTarget ? Number((totalTokens / budgetTarget).toFixed(3)) : null,
    sampleCount: samples.length,
    usage: { promptTokens: samples.reduce((n, s) => n + (s.usage?.prompt_tokens || s.usage?.promptTokens || 0), 0), completionTokens: samples.reduce((n, s) => n + (s.usage?.completion_tokens || s.usage?.completionTokens || 0), 0) },
    samples: samples.map((s) => ({ wallMs: s.wallMs, usage: s.usage, tokens: s.tokens, parsed: s.parsed })),
    parsed: { claims: aggregated, briefing: samples[0]?.parsed?.briefing || '' },
  };
}

function conductorOk(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')).run?.status === 'completed'; } catch { return false; }
}
function baselineOk(file) {
  try { return (JSON.parse(fs.readFileSync(file, 'utf8')).parsed?.claims?.length || 0) > 0; } catch { return false; }
}
function equalBudgetOk(file) {
  try { const d = JSON.parse(fs.readFileSync(file, 'utf8')); return d.sampleCount >= 1 && Array.isArray(d.parsed?.claims); } catch { return false; }
}

// --- conductor passes first (equal-budget target comes from conductor usage) ---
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

// Bounded-parallel unit runner (transport-only change, PREREG-R6.md §11
// 2026-12-07): identical requests, only delivery concurrency changes.
async function runUnitsParallel(units, concurrency, fn) {
  let next = 0;
  const workers = Array.from({ length: Math.min(concurrency, units.length || 1) }, async () => {
    while (next < units.length) {
      const unit = units[next];
      next += 1;
      await fn(unit);
    }
  });
  await Promise.all(workers);
}

// --- single-prompt baseline passes ---
for (let pass = 1; pass <= 4; pass += 1) {
  const missing = [];
  for (const t of tasks) for (let r = 1; r <= REPS; r += 1) {
    const f = path.join(rawDir, `${t.id}-baseline-r${r}.json`);
    if (!baselineOk(f)) missing.push([t, r, f]);
  }
  say(`baseline pass ${pass}: missing ${missing.length}`);
  if (!missing.length) break;
  await runUnitsParallel(missing, 4, async ([t, r, f]) => {
    try {
      const b = await runBaselineSample(t, 0.2);
      fs.writeFileSync(f, JSON.stringify(b, null, 2));
      say(`baseline ${t.id} r${r}: wall=${Math.round(b.wallMs / 1000)}s claims=${b.parsed?.claims?.length ?? 'parse-fail'}`);
    } catch (e) { say(`baseline ${t.id} r${r} ERROR: ${e.message}`); }
  });
}

// --- equal-budget passes (budget = conductor tokens for same task+rep) ---
for (let pass = 1; pass <= 6; pass += 1) {
  const missing = [];
  for (const t of tasks) for (let r = 1; r <= REPS; r += 1) {
    const f = path.join(rawDir, `${t.id}-equalbudget-r${r}.json`);
    if (!equalBudgetOk(f)) missing.push([t, r, f]);
  }
  say(`equalbudget pass ${pass}: missing ${missing.length}`);
  if (!missing.length) break;
  if (pass > 1) await new Promise((r) => setTimeout(r, 45000)); // transport backoff between passes (§11)
  // R6.3 transport pacing: 2 parallel equal-budget units (was 6) — provider 503s under 6-way load stalled sampling; samples/budget/cap/aggregation unchanged.
  await runUnitsParallel(missing, 2, async ([t, r, f]) => {
    try {
      if (equalBudgetOk(f)) return;
      const cf = path.join(rawDir, `${t.id}-conductor-r${r}.json`);
      const conductorRaw = JSON.parse(fs.readFileSync(cf, 'utf8'));
      const budgetTarget = usageTokens(conductorRaw.run?.usage);
      if (!budgetTarget) { say(`equalbudget ${t.id} r${r} SKIP: no conductor token usage (conductor status=${conductorRaw.run?.status})`); return; }
      const eq = await runEqualBudget(t, budgetTarget, f);
      fs.writeFileSync(f, JSON.stringify(eq, null, 2));
      say(`equalbudget ${t.id} r${r}: samples=${eq.sampleCount} tokens=${eq.totalTokens}/${budgetTarget} ratio=${eq.budgetRatio} claims=${eq.parsed.claims.length}`);
    } catch (e) { say(`equalbudget ${t.id} r${r} ERROR: ${e.message}`); }
  });
}

const index = [];
for (const t of tasks) for (let r = 1; r <= REPS; r += 1) {
  const read = (name) => { try { return JSON.parse(fs.readFileSync(path.join(rawDir, `${t.id}-${name}-r${r}.json`), 'utf8')); } catch { return null; } };
  const c = read('conductor'), b = read('baseline'), eq = read('equalbudget');
  index.push({
    task: t.id, rep: r,
    conductorRunId: c?.runId || null, conductorWallMs: c?.wallMs || 0, conductorStatus: c?.run?.status || 'missing', conductorTokens: usageTokens(c?.run?.usage) || null,
    baselineWallMs: b?.wallMs || 0, baselineClaims: b?.parsed?.claims?.length ?? null,
    equalBudgetWallMs: eq?.wallMs || 0, equalBudgetClaims: eq?.parsed?.claims?.length ?? null, equalBudgetTokens: eq?.totalTokens ?? null, equalBudgetRatio: eq?.budgetRatio ?? null, equalBudgetSamples: eq?.sampleCount ?? null,
  });
  say(`${t.id} r${r}: conductor=${c?.run?.status || 'MISSING'} baselineClaims=${b?.parsed?.claims?.length ?? 'MISSING'} equalBudgetClaims=${eq?.parsed?.claims?.length ?? 'MISSING'}`);
}
fs.writeFileSync(path.join(rawDir, 'index.json'), JSON.stringify(index, null, 2));
say('HELDOUT R6 RUN DONE');
