// R6.3 fresh-label spot check: relabel 30 claims drawn (seeded) from the
// 232 R6<->R6.2 identical (task|claim|evidence) pairs whose R6.2 headline
// labels were reused from cache. Fresh GLM+Kimi calls, frozen prompt
// (bench/entailment-frozen-3fed178.js), temperature 0, NVIDIA direct —
// identical labeling request to the original audit. Output:
// bench/spotcheck-r63.json with per-labeler agreement vs cached labels.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const entailment = require('./entailment-frozen-3fed178.js');
const benchDir = import.meta.dirname;
const read = (p) => JSON.parse(fs.readFileSync(path.join(benchDir, p), 'utf8'));
const r62 = read('results-r62.json');
const r6 = read('results-r6.json');
const tasks = read('tasks.json');
const keyOf = (x) => `${x.task}|${x.claim}|${x.evidence || ''}`;
const r6keys = new Set(r6.auditRows.map(keyOf));
const reused = r62.auditRows.filter((x) => r6keys.has(keyOf(x)));
// mulberry32 seeded shuffle — seed published for reproducibility
let seed = 20261207;
const rnd = () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const shuffled = [...reused];
for (let i = shuffled.length - 1; i > 0; i -= 1) { const j = Math.floor(rnd() * (i + 1)); [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]; }
const sample = shuffled.slice(0, 30);
function snapshotText(task) {
  return (task.snapshots || []).map((s) => { try { return fs.readFileSync(path.join(benchDir, s.file), 'utf8'); } catch { return s.text || ''; } }).join('\n');
}
const corpusByTask = new Map(tasks.map((t) => [t.id, snapshotText(t)]));
const NV_KEY = fs.readFileSync(path.join(process.env.HOME, '.config/zyrelyx/nvidia.key'), 'utf8').trim();
const labelers = [
  { name: 'glm-5-3-flash', model: 'z-ai/glm-5.3-flash', cacheField: 'labeler1' },
  { name: 'kimi-k3-1-pro', model: 'moonshotai/kimi-k3.1-pro', cacheField: 'labeler2' },
];
async function labelFresh(labeler, claim, evidence, corpus) {
  const prompt = entailment.blindEntailmentPrompt(claim, evidence || corpus.slice(0, 3000));
  for (let attempt = 0; attempt < 12; attempt += 1) {
    try {
      const res = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
        method: 'POST', signal: AbortSignal.timeout(300000),
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${NV_KEY}` },
        body: JSON.stringify({ model: labeler.model, temperature: 0, stream: false, max_tokens: 4000, messages: [{ role: 'system', content: prompt.system }, { role: 'user', content: prompt.user }] }),
      });
      if (!res.ok) { await new Promise((r) => setTimeout(r, res.status === 503 ? 8000 : 20000)); continue; }
      const data = await res.json();
      const msg = data.choices?.[0]?.message || {};
      const content = msg.content || msg.reasoning_content || '';
      const parsed = JSON.parse(content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1));
      if (typeof parsed.label === 'string') return parsed.label;
    } catch { await new Promise((r) => setTimeout(r, 10000)); }
  }
  return null;
}
const rows = [];
let done = 0;
async function worker(queue) {
  while (queue.length) {
    const row = queue.shift();
    const corpus = corpusByTask.get(row.task) || '';
    const fresh = {};
    for (const l of labelers) fresh[l.name] = await labelFresh(l, row.claim, row.evidence, corpus);
    rows.push({ task: row.task, rep: row.rep, system: row.system, claim: row.claim, evidence: row.evidence, cached: { glm: row.labeler1, kimi: row.labeler2, final: row.finalLabel }, fresh: { glm: fresh['glm-5-3-flash'], kimi: fresh['kimi-k3-1-pro'] } });
    done += 1; console.log(`spotcheck ${done}/30 ${row.task} glm=${fresh['glm-5-3-flash']} kimi=${fresh['kimi-k3-1-pro']}`);
  }
}
await Promise.all([worker(sample), worker(sample), worker(sample), worker(sample)]);
rows.sort((a, b) => `${a.task}|${a.claim}`.localeCompare(`${b.task}|${b.claim}`));
const agree = (get) => { const ok = rows.filter((r) => get(r) !== null && get(r) === (get === ((x) => x.fresh.glm) ? r.cached.glm : r.cached.kimi)); return ok.length; };
const glmOk = rows.filter((r) => r.fresh.glm !== null && r.fresh.glm === r.cached.glm).length;
const kimiOk = rows.filter((r) => r.fresh.kimi !== null && r.fresh.kimi === r.cached.kimi).length;
const glmN = rows.filter((r) => r.fresh.glm !== null).length;
const kimiN = rows.filter((r) => r.fresh.kimi !== null).length;
const out = {
  generatedAt: new Date().toISOString(),
  method: 'Fresh-label spot check (R6.3): 30 claims sampled with published seed 20261207 (mulberry32 shuffle) from the 232 R6<->R6.2 identical task|claim|evidence pairs whose R6.2 headline labels were cache-reused; relabeled with fresh GLM-5.3-Flash + Kimi-K3.1-Pro calls (NVIDIA direct, frozen HEAD 3fed178 blind prompt, temperature 0 — identical labeling request). Agreement = fresh label equals cached label.',
  seed: 20261207, reusedPool: reused.length, sampleSize: rows.length,
  glm: { agree: glmOk, labeled: glmN, rate: glmN ? glmOk / glmN : null },
  kimi: { agree: kimiOk, labeled: kimiN, rate: kimiN ? kimiOk / kimiN : null },
  rows,
};
fs.writeFileSync(path.join(benchDir, 'spotcheck-r63.json'), JSON.stringify(out, null, 2));
console.log(`SPOTCHECK-DONE glm ${glmOk}/${glmN} kimi ${kimiOk}/${kimiN}`);
