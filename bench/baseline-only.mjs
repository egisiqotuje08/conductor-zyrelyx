// bench/baseline-only.mjs — run single-prompt baselines locally (coordinator adapter
// accepts large payloads; the VPS tailnet adapter returns 502 on them).
// Writes bench/raw/<task>-baseline-r<rep>.json in the same shape as run.mjs.
import fs from 'node:fs';
import path from 'node:path';

const MULTOS = process.env.MULTOS_BASE || 'http://127.0.0.1:18091/v1';
const STRONG_MODEL = process.env.BENCH_STRONG_MODEL || 'openai-gpt6-luna-standard';
const reps = Number(process.argv[2] || 2);
const benchDir = import.meta.dirname;
const rawDir = path.join(benchDir, 'raw');
fs.mkdirSync(rawDir, { recursive: true });

const tasks = JSON.parse(fs.readFileSync(path.join(benchDir, 'tasks.json'), 'utf8'));

function goalFor(task) {
  return `Vendor due diligence for ${task.vendor}: audit the vendor's public claims (pricing, SLA/uptime, security/compliance, data handling) from its own pages. Sources: ${task.urls.join(', ')}`;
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

async function fetchRetry(url, options, tries = 3, timeoutMs = 600000) {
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

async function runBaseline(task) {
  const started = Date.now();
  const res = await fetchRetry(`${MULTOS}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(process.env.MULTOS_KEY ? { Authorization: `Bearer ${process.env.MULTOS_KEY}` } : {}) },
    body: JSON.stringify({
      model: STRONG_MODEL,
      stream: false,
      temperature: 0.2,
      max_tokens: 6000,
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
        { role: 'user', content: `Goal: ${goalFor(task)}\n${snapshotText(task)}` },
      ],
    }),
  });
  if (!res.ok) throw new Error(`baseline HTTP ${res.status}: ${await res.text()}`);
  const data = await res.json();
  const msg = data.choices?.[0]?.message || {};
  const content = msg.content || msg.reasoning_content || '';
  let parsed = null;
  try {
    const start = content.indexOf('{');
    const end = content.lastIndexOf('}');
    parsed = JSON.parse(content.slice(start, end + 1));
  } catch { parsed = null; }
  return {
    wallMs: Date.now() - started,
    model: STRONG_MODEL,
    usage: data.usage || null,
    rawContent: content,
    parsed,
  };
}

const onlyTasks = process.env.BASELINE_TASKS ? process.env.BASELINE_TASKS.split(',') : null;
for (const task of tasks.filter((t) => !onlyTasks || onlyTasks.includes(t.id))) {
  for (let rep = 1; rep <= reps; rep += 1) {
    const file = path.join(rawDir, `${task.id}-baseline-r${rep}.json`);
    if (fs.existsSync(file)) {
      const existing = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (existing.parsed?.claims?.length) { console.log(`${task.id} r${rep}: exists, skip`); continue; }
    }
    console.log(`\n=== baseline ${task.id} rep ${rep} ===`);
    try {
      const baseline = await runBaseline(task);
      fs.writeFileSync(file, JSON.stringify(baseline, null, 2));
      console.log(`baseline: wall=${Math.round(baseline.wallMs / 1000)}s claims=${baseline.parsed?.claims?.length ?? 'parse-fail'}`);
    } catch (error) {
      console.log(`baseline ERROR: ${error.message}`);
    }
  }
}
console.log('\nBaselines done.');
