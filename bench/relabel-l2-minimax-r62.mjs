// R6.2 sensitivity audit (GLM+MiniMax): GLM labeler1 labels preserved from
// the R6.2 headline audit (results-r62.json, frozen 3fed178 prompt) and
// verified 1:1 against the labels-r62-glm.json cache; labeler2 is
// MiniMax-M3.1-Flash via 9Router (mmg) under the identical frozen blind
// prompt, temperature 0, adjudication, matching, gold and tasks.
// MiniMax reuse: labels from the R6 sensitivity audit
// (results-r6-minimax-l2.json / labels-r6-minimax.json, same model, same
// frozen prompt, temperature 0) are reused by hash(task|claim|evidence) —
// the labeling request depends only on claim + evidence (or the task
// corpus excerpt when evidence is empty), so a hash hit is an identical
// request. Only cache misses receive fresh 9Router calls. Reuse counts
// are disclosed in the output method + labelReuse fields.
// MiniMax shares the Conductor model family — sensitivity bound only.
// Adjudication is byte-identical to bench/audit-r62.mjs adjudicate()
// (replay-validated: GLM+Kimi labels reproduce results-r62.json
// finalLabels 565/565).
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const entailment = require('./entailment-frozen-3fed178.js');

const benchDir = path.dirname(fileURLToPath(import.meta.url));
const resultsPath = path.join(benchDir, 'results-r62.json');
const cachePath = path.join(benchDir, 'labels-r62-minimax.json');
const tasks = JSON.parse(fs.readFileSync(path.join(benchDir, 'tasks.json'), 'utf8'));
const r = JSON.parse(fs.readFileSync(resultsPath, 'utf8'));
const cache = fs.existsSync(cachePath) ? JSON.parse(fs.readFileSync(cachePath, 'utf8')) : {};
// 9Router transport on the deployment host: env LLM_BASE_URL / LLM_API_KEY,
// exported by the runner shell (VPS :20127 via SSH tunnel).
const routerBase = (process.env.LLM_BASE_URL || 'http://127.0.0.1:20127/v1').replace(/\/$/, '');
const routerKey = process.env.LLM_API_KEY || '';

const sha = (s) => createHash('sha256').update(s).digest('hex');
const exactKey = (x) => sha(`${x.task}|${x.rep}|${x.system}|${x.claim}|${x.evidence || ''}`);
const reuseKey = (x) => sha(`${x.task}|${x.claim}|${x.evidence || ''}`);

function corpusFor(taskId) {
  const task = (tasks.tasks || tasks).find ? (tasks.tasks || tasks).find(t => t.id === taskId) : null;
  if (!task) return '';
  return task.pages.filter(pg => pg.file).map(pg => fs.readFileSync(path.join(benchDir, pg.file), 'utf8')).join('\n');
}

// --- GLM verification: auditRows.labeler1 must equal the r62 GLM cache ---
const glmCache = JSON.parse(fs.readFileSync(path.join(benchDir, 'labels-r62-glm.json'), 'utf8'));
let glmVerified = 0;
for (const x of r.auditRows) {
  const hit = glmCache[exactKey(x)];
  if (!hit || hit.label !== x.labeler1) {
    console.error(`GLM MISMATCH: ${x.task} r${x.rep} ${x.system} claim=${x.claim.slice(0, 60)}`);
    process.exit(3);
  }
  glmVerified += 1;
}
console.log(`GLM labels verified vs labels-r62-glm.json: ${glmVerified}/${r.auditRows.length}`);

// --- MiniMax reuse seed from the R6 sensitivity audit ---
const r6rows = JSON.parse(fs.readFileSync(path.join(benchDir, 'results-r6.json'), 'utf8')).auditRows;
const r6minimax = JSON.parse(fs.readFileSync(path.join(benchDir, 'labels-r6-minimax.json'), 'utf8'));
const reuseMap = new Map();
r6rows.forEach((x, i) => {
  const obj = r6minimax[i];
  if (!obj || typeof obj.label !== 'string') return;
  const k = reuseKey(x);
  if (!reuseMap.has(k)) reuseMap.set(k, obj);
});
let minimaxReused = 0;
for (const x of r.auditRows) {
  const ek = exactKey(x);
  if (cache[ek]) continue;
  const hit = reuseMap.get(reuseKey(x));
  if (hit) { cache[ek] = hit; minimaxReused += 1; }
}
if (minimaxReused) {
  fs.writeFileSync(`${cachePath}.tmp`, JSON.stringify(cache));
  fs.renameSync(`${cachePath}.tmp`, cachePath);
}
console.log(`MiniMax reuse seeded from R6 sensitivity (hash task|claim|evidence): ${minimaxReused}`);

async function labelMinimax(claim, evidence) {
  const prompt = entailment.blindEntailmentPrompt(claim, evidence);
  for (let attempt = 0; attempt < 30; attempt += 1) {
    try {
      const res = await fetch(`${routerBase}/chat/completions`, {
        method: 'POST',
        signal: AbortSignal.timeout(300000),
        headers: { 'Content-Type': 'application/json', ...(routerKey ? { Authorization: `Bearer ${routerKey}` } : {}) },
        body: JSON.stringify({
          model: 'mmg/MiniMax-M3.1-Flash', temperature: 0, stream: false, max_tokens: 4000,
          messages: [{ role: 'system', content: prompt.system }, { role: 'user', content: prompt.user }],
        }),
      });
      if (!res.ok) {
        if (attempt === 29) return null;
        const retryAfter = Number(res.headers.get('retry-after'));
        const backoff = Math.min(120000, Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 15000 * 2 ** attempt) + Math.floor(Math.random() * 5000);
        await new Promise(s => setTimeout(s, backoff));
        continue;
      }
      const d = await res.json();
      const _m = d.choices?.[0]?.message || {}; const content = _m.content || _m.reasoning_content || '';
      try {
        const p = JSON.parse(content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1));
        return typeof p.label === 'string' ? p : null;
      } catch { return null; }
    } catch {
      if (attempt === 29) return null;
      await new Promise(s => setTimeout(s, 10000 * (attempt + 1)));
    }
  }
  return null;
}

function adjudicate(labels, claim, evidence, corpus) {
  const present = labels.filter(Boolean);
  if (present.length === 2 && present[0].label === present[1].label) return present[0].label;
  const det = entailment.deterministicScore(claim, evidence, corpus);
  const fals = entailment.falsificationCandidates(claim, [corpus]);
  if (fals.length) return 'contradicted';
  if (!det.numericOk) return 'not_entailed';
  const order = ['contradicted', 'not_entailed', 'partially_entailed', 'entailed'];
  const sorted = present.map(l => l.label).sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return sorted[0] || 'not_entailed';
}

const rows = r.auditRows;
let done = 0;
let freshCalls = 0;
const queue = rows.map((x, i) => i).filter(i => !cache[exactKey(rows[i])]);
console.log(`relabel queue ${queue.length}/${rows.length} (cached ${rows.length - queue.length})`);
async function worker() {
  while (queue.length) {
    const i = queue.shift();
    const x = rows[i];
    const evidence = x.evidence || corpusFor(x.task).slice(0, 3000);
    freshCalls += 1;
    const l2 = await labelMinimax(x.claim, evidence);
    if (l2) {
      cache[exactKey(x)] = l2;
      fs.writeFileSync(`${cachePath}.tmp`, JSON.stringify(cache));
      fs.renameSync(`${cachePath}.tmp`, cachePath);
    }
    done += 1;
    if (done % 20 === 0) console.log(`progress ${done} cached=${rows.filter(y => cache[exactKey(y)]).length}`);
  }
}
await Promise.all([worker(), worker(), worker(), worker()]);
const missing = rows.filter(x => !cache[exactKey(x)]).length;
console.log(`labels complete: ${rows.length - missing}/${rows.length}, missing ${missing}, freshCalls ${freshCalls}`);
if (missing > 0) { console.log('INCOMPLETE: re-run to resume'); process.exit(2); }

// Recompute final labels + metrics with unchanged adjudication.
const corpora = {};
for (const x of rows) if (!corpora[x.task]) corpora[x.task] = corpusFor(x.task);
let agreements = 0;
rows.forEach((x) => {
  const l1 = { label: x.labeler1 };
  const l2 = cache[exactKey(x)];
  x.labeler2 = l2.label;
  x.finalLabel = adjudicate([l1, l2], x.claim, x.evidence, corpora[x.task]);
  if (x.labeler1 === x.labeler2) agreements += 1;
});
r.labelerAgreement = { pairs: rows.length, agreements, rate: Math.round((agreements / rows.length) * 1000) / 1000 };
for (const sysname of ['conductor', 'baseline']) {
  const s = r[sysname];
  const sysRows = rows.filter(x => x.system === sysname);
  const sup = sysRows.filter(x => x.systemVerdict === 'supported');
  const correct = sup.filter(x => x.finalLabel === 'entailed').length;
  s.supportedClaimPrecision = sup.length ? Math.round((correct / sup.length) * 1000) / 1000 : null;
  s.falseSupportRate = sup.length ? Math.round((1 - correct / sup.length) * 1000) / 1000 : null;
  s.claimsSupportedBySystem = sup.length;
  s.claimsTotal = sysRows.length;
}
// Gold recall + traps: recompute with same matching as audit (lexical overlap thresholds).
const gold = JSON.parse(fs.readFileSync(path.join(benchDir, 'gold.json'), 'utf8'));
const matches = (a, b) => entailment.lexicalOverlap(a, b) >= 0.5 && entailment.lexicalOverlap(b, a) >= 0.35;
const goldTotal = Object.values(gold.tasks).reduce((n, t) => n + t.gold.length, 0);
const trapTotal = Object.values(gold.tasks).reduce((n, t) => n + t.traps.length, 0);
for (const sysname of ['conductor', 'baseline']) {
  const s = r[sysname];
  const sysRows = rows.filter(x => x.system === sysname);
  const found = new Set(); const traps = new Set();
  for (const [taskId, tg] of Object.entries(gold.tasks)) {
    for (const g of tg.gold) {
      if (sysRows.some(x => x.task === taskId && matches(x.claim, g.claim))) found.add(`${taskId}:${g.claim}`);
    }
    for (const trap of tg.traps) {
      if (sysRows.some(x => x.task === taskId && x.systemVerdict === 'supported' && matches(x.claim, trap.claim))) traps.add(`${taskId}:${trap.claim}`);
    }
  }
  s.goldFound = found.size; s.goldTotal = goldTotal;
  s.goldRecall = Number((found.size / goldTotal).toFixed(3));
  s.trapsAsserted = traps.size; s.trapTotal = trapTotal;
}
const minimaxFresh = rows.length - minimaxReused - (rows.length - queue.length - minimaxReused);
r.method = r.method
  .replace('GLM-5.3-Flash + Kimi-K3.1-Pro via NVIDIA direct, headline pair', 'GLM-5.3-Flash + MiniMax-M3.1-Flash, sensitivity pair')
  .replace('Label caches: bench/labels-r62-glm.json, bench/labels-r62-kimi.json.', 'Label caches: bench/labels-r62-glm.json, bench/labels-r62-minimax.json.')
  + ` This file is the GLM+MiniMax sensitivity variant of the R6.2 headline over the identical 565 auditRows: GLM labeler1 labels preserved from results-r62.json (verified ${glmVerified}/${rows.length} against bench/labels-r62-glm.json), labeler2 MiniMax-M3.1-Flash via 9Router (mmg, deployment host) under the identical frozen blind prompt (bench/entailment-frozen-3fed178.js), temperature 0, adjudication, matching, gold and tasks. MiniMax label reuse: ${minimaxReused}/${rows.length} labels reused from the R6 sensitivity audit (bench/labels-r6-minimax.json) by hash(task|claim|evidence) — identical labeling requests (same model, prompt, temperature) — and ${rows.length - minimaxReused} received fresh 9Router calls in this run. MiniMax shares the Conductor model family, so this pair is a sensitivity bound, not the headline.`;
r.labelReuse = { glmReusedPairs: glmVerified, minimaxReusedFromR6: minimaxReused, minimaxFreshLabels: rows.length - minimaxReused, freshLabelerCalls: freshCalls };
const pct = (v) => (v === null || v === undefined ? 'n/a' : `${(v * 100).toFixed(1)}%`);
if (r.summary && Array.isArray(r.summary.rows)) {
  r.summary.rows = [
    { metric: 'Supported-claim precision (audit)', conductor: pct(r.conductor.supportedClaimPrecision), baseline: pct(r.baseline.supportedClaimPrecision) },
    { metric: 'False-support rate', conductor: pct(r.conductor.falseSupportRate), baseline: pct(r.baseline.falseSupportRate) },
    { metric: 'Gold checklist recall', conductor: pct(r.conductor.goldRecall), baseline: pct(r.baseline.goldRecall) },
    { metric: 'Trap claims asserted as supported', conductor: `${r.conductor.trapsAsserted} / ${r.conductor.trapTotal}`, baseline: `${r.baseline.trapsAsserted} / ${r.baseline.trapTotal}` },
    { metric: 'Median latency per audit', conductor: `${r.conductor.medianLatencySec}s`, baseline: `${r.baseline.medianLatencySec}s` },
    { metric: 'Median tokens per audit', conductor: r.conductor.medianTokens ?? 'n/a', baseline: r.baseline.medianTokens ?? 'n/a' },
  ];
}
r.generatedAt = new Date().toISOString();
fs.writeFileSync(path.join(benchDir, 'results-r62-minimax-l2.json'), JSON.stringify(r, null, 2));
console.log(JSON.stringify({ agreement: r.labelerAgreement, conductor: r.conductor, baseline: r.baseline }, null, 1));
console.log('SENS_R62_DONE');
