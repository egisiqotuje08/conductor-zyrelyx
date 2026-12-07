// bench/run-r62.mjs — R6.2 conductor rerun (baseline raws reused from bench/raw-r6/;
// run with BENCH_SKIP_BASELINE=1). Conductor (CLBE-SF) vs single-prompt baseline.
// Same tasks, same pinned source snapshots, same strong model for synthesis.
// Usage: node bench/run.mjs [--reps 2] [--tasks github,linear]
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.CONDUCTOR_BASE || 'https://conductor.xawd.my.id';
const MULTOS = process.env.MULTOS_BASE || 'http://127.0.0.1:18091/v1';
const STRONG_MODEL = process.env.BENCH_STRONG_MODEL || 'openai-gpt6-luna-standard';
const args = process.argv.slice(2);
const reps = Number(args[args.indexOf('--reps') + 1] || 2);
const onlyTasks = args.includes('--tasks') ? args[args.indexOf('--tasks') + 1].split(',') : null;

const benchDir = import.meta.dirname;
const tasks = JSON.parse(fs.readFileSync(path.join(benchDir, 'tasks.json'), 'utf8'))
  .filter((t) => !onlyTasks || onlyTasks.includes(t.id));
const rawDir = path.join(benchDir, 'raw-r62');
fs.mkdirSync(rawDir, { recursive: true });

function goalFor(task) {
  return `Audit ${task.vendor} as a vendor: extract pricing, SLA/uptime, security/compliance, and data-handling claims from its public pages, flag contradictions and unsupported claims, and produce a diligence briefing.`;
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
      goal: goalFor(task),
      sources: task.pages.filter((p) => p.file).map((p) => p.url),
      autoApprove: true,
    }),
  });
  if (!create.ok) throw new Error(`create run HTTP ${create.status}: ${await create.text()}`);
  const { runId } = await create.json();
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

async function runBaseline(task) {
  const started = Date.now();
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
            verdict: { type: 'string', enum: ['supported', 'unsupported'] },
          },
        },
      },
      briefing: { type: 'string' },
    },
  };
  const res = await fetchRetry(`${MULTOS}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: STRONG_MODEL,
      temperature: 0.2,
      messages: [
        {
          role: 'system',
          content: [
            'You are a vendor due-diligence analyst. Using ONLY the source texts provided, extract atomic vendor claims (pricing, SLA/uptime, security/compliance, data handling).',
            'For each claim give a verbatim evidence excerpt copied from the source text, its source URL, and your verdict: supported only if the excerpt literally establishes the claim.',
            'Then write a short diligence briefing. Flag anything the sources do not establish instead of asserting it.',
            `Respond with ONLY one valid JSON object matching this schema: ${JSON.stringify(schema)}`,
          ].join('\n\n'),
        },
        { role: 'user', content: `Goal: ${goalFor(task)}\n${snapshotText(task)}` },
      ],
    }),
  }, 5, 300000);
  if (!res.ok) throw new Error(`baseline HTTP ${res.status}: ${await res.text()}`);
  const data = await res.json();
  const content = data.choices?.[0]?.message?.content || '';
  let parsed = null;
  try {
    const start = content.indexOf('{');
    const end = content.lastIndexOf('}');
    parsed = JSON.parse(content.slice(start, end + 1));
  } catch { /* keep raw */ }
  return {
    wallMs: Date.now() - started,
    usage: data.usage || null,
    model: data.model || STRONG_MODEL,
    parsed,
    rawContent: content,
  };
}

const results = [];
for (const task of tasks) {
  for (let rep = 1; rep <= reps; rep += 1) {
    console.log(`\n=== ${task.id} rep ${rep} ===`);
    const cFile = path.join(rawDir, `${task.id}-conductor-r${rep}.json`);
    const bFile = path.join(rawDir, `${task.id}-baseline-r${rep}.json`);
    const skipBaseline = process.env.BENCH_SKIP_BASELINE === '1';
    if (fs.existsSync(cFile) && (skipBaseline || fs.existsSync(bFile))) {
      console.log('skipping (raw files exist)');
      continue;
    }
    let conductor = null;
    let baseline = null;
    try {
      conductor = await runConductor(task);
      fs.writeFileSync(cFile, JSON.stringify(conductor, null, 2));
      console.log(`conductor: ${conductor.run.status} wall=${Math.round(conductor.wallMs / 1000)}s tokens=${(conductor.run.usage?.promptTokens || 0) + (conductor.run.usage?.completionTokens || 0)} cost=$${(conductor.run.usage?.costUsd || 0).toFixed(3)}`);
    } catch (error) {
      console.log(`conductor ERROR: ${error.message}`);
      fs.writeFileSync(cFile, JSON.stringify({ error: error.message, wallMs: 0, run: { status: 'bench_error', usage: null, steps: {}, briefing: null } }, null, 2));
    }
    if (process.env.BENCH_SKIP_BASELINE === '1') {
      console.log('baseline: skipped (BENCH_SKIP_BASELINE=1)');
    } else {
      try {
        baseline = await runBaseline(task);
        fs.writeFileSync(bFile, JSON.stringify(baseline, null, 2));
        console.log(`baseline: wall=${Math.round(baseline.wallMs / 1000)}s claims=${baseline.parsed?.claims?.length ?? 'parse-fail'}`);
      } catch (error) {
        console.log(`baseline ERROR: ${error.message}`);
        fs.writeFileSync(bFile, JSON.stringify({ error: error.message, wallMs: 0, parsed: { claims: [], briefing: '' }, usage: null }, null, 2));
      }
    }

    results.push({ task: task.id, rep, conductorRunId: conductor?.runId || null, conductorWallMs: conductor?.wallMs || 0, baselineWallMs: baseline?.wallMs || 0 });
  }
}
fs.writeFileSync(path.join(rawDir, 'index.json'), JSON.stringify(results, null, 2));
console.log('\nDone. Raw outputs in bench/raw-r62/');
