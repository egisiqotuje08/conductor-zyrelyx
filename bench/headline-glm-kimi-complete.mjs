// Lane A headline completion (2026-12-06): finish Kimi-K3.1-Pro labeler2
// labels to 634/634 for the conservative headline pair GLM+Kimi.
// Methodology frozen: identical blind prompt (engine/entailment.js
// blindEntailmentPrompt), temperature 0, model moonshotai/kimi-k3.1-pro
// via NVIDIA direct, GLM labeler1 labels preserved from results.json
// auditRows, adjudication/matching/gold/tasks verbatim from audit.mjs.
// Output goes to bench/results-headline-glm-kimi.json ONLY —
// bench/results.json is not overwritten (another lane is changing the
// engine; the final headline is recomputed after the benchmark rerun).
// Based on bench/relabel-l2-kimi.mjs; differences are transport
// bookkeeping only: bounded concurrency (6), HTTP status logging,
// multi-pass resume for parse-nulls (equivalent to re-running the
// existing script), a 30-minute no-success abort, and the separate
// headline output file. Prompt, temperature, retry backoff formula,
// adjudication, matching, gold and tasks are unchanged.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as entailment from '../engine/entailment.js';

const benchDir = path.dirname(fileURLToPath(import.meta.url));
const resultsPath = path.join(benchDir, 'results.json');
const cachePath = path.join(benchDir, 'labels-kimi.json');
const headlinePath = path.join(benchDir, 'results-headline-glm-kimi.json');
const logPath = path.join(benchDir, 'headline-glm-kimi-20261206.log');
const tasks = JSON.parse(fs.readFileSync(path.join(benchDir, 'tasks.json'), 'utf8'));
const r = JSON.parse(fs.readFileSync(resultsPath, 'utf8'));
const cache = fs.existsSync(cachePath) ? JSON.parse(fs.readFileSync(cachePath, 'utf8')) : {};
const nvidiaKey = fs.readFileSync((process.env.HOME || '/home/hatch') + '/.config/zyrelyx/nvidia.key', 'utf8').trim();

const startedAt = new Date();
let lastSuccessAt = Date.now();
let aborted30 = false;
const httpStats = {};
const stats = { attempts: 0, successes: 0, parseNulls: 0, transportErrors: 0, passes: 0 };

function wib(d = new Date()) {
  return d.toLocaleString('sv-SE', { timeZone: 'Asia/Jakarta' }).replace('T', ' ') + ' WIB';
}
function log(msg) {
  const line = `[${wib()}] ${msg}`;
  console.log(line);
  fs.appendFileSync(logPath, line + '\n');
}
function corpusFor(taskId) {
  const task = (tasks.tasks || tasks).find ? (tasks.tasks || tasks).find(t => t.id === taskId) : null;
  if (!task) return '';
  return task.pages.filter(pg => pg.file).map(pg => fs.readFileSync(path.join(benchDir, pg.file), 'utf8')).join('\n');
}

async function labelKimi(claim, evidence, idx) {
  const prompt = entailment.blindEntailmentPrompt(claim, evidence);
  // Transport scheduling (Lane A tuning): at most 6 attempts per claim
  // per pass; a claim stuck in a 429/503 window is deferred to the
  // next pass instead of monopolizing a worker. Identical request on
  // every attempt; passes requeue missing labels from the cache.
  for (let attempt = 0; attempt < 6; attempt += 1) {
    if (Date.now() - lastSuccessAt > 30 * 60 * 1000) { aborted30 = true; return null; }
    stats.attempts += 1;
    try {
      const res = await fetch('https://integrate.api.nvidia.com/v1/chat/completions', {
        method: 'POST',
        signal: AbortSignal.timeout(300000),
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${nvidiaKey}` },
        body: JSON.stringify({
          model: 'moonshotai/kimi-k3.1-pro', temperature: 0, stream: false, max_tokens: 4000,
          messages: [{ role: 'system', content: prompt.system }, { role: 'user', content: prompt.user }],
        }),
      });
      httpStats[res.status] = (httpStats[res.status] || 0) + 1;
      if (!res.ok) {
        const retryAfter = Number(res.headers.get('retry-after'));
        // Transport pacing only (Lane A tuning 2026-12-06): NVIDIA
        // returns slow 503s (~40s queue rejection) and fast 429s
        // (rate limit). 503 = capacity, retry sooner to catch a free
        // slot; 429 = rate limit, back off longer. Identical request
        // (same model/prompt/temperature) either way; labels are
        // unaffected by retry timing. Retry-After still wins.
        let backoff;
        if (Number.isFinite(retryAfter) && retryAfter > 0) backoff = Math.min(120000, retryAfter * 1000);
        else if (res.status === 503) backoff = 7000 + Math.min(13000, attempt * 1500);
        else if (res.status === 429) backoff = Math.min(60000, 18000 * 1.4 ** attempt);
        else backoff = Math.min(120000, 15000 * 2 ** attempt);
        backoff += Math.floor(Math.random() * 5000);
        log(`HTTP ${res.status} idx=${idx} attempt=${attempt} retry-after=${res.headers.get('retry-after') || '-'} backoff_ms=${attempt === 5 ? 0 : backoff}`);
        if (attempt === 5) return null;
        await new Promise(s => setTimeout(s, backoff));
        continue;
      }
      const d = await res.json();
      const _m = d.choices?.[0]?.message || {}; const content = _m.content || _m.reasoning_content || '';
      try {
        const p = JSON.parse(content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1));
        if (typeof p.label === 'string') { lastSuccessAt = Date.now(); stats.successes += 1; return p; }
        stats.parseNulls += 1; log(`PARSE_NULL idx=${idx} attempt=${attempt} reason=no-label-field content_len=${content.length}`);
        return null;
      } catch {
        stats.parseNulls += 1; log(`PARSE_NULL idx=${idx} attempt=${attempt} reason=json-parse content_len=${content.length}`);
        return null;
      }
    } catch (e) {
      stats.transportErrors += 1;
      log(`TRANSPORT_ERROR idx=${idx} attempt=${attempt} name=${e?.name || 'Error'} msg=${String(e?.message || e).slice(0, 160)}`);
      if (attempt === 5) return null;
      await new Promise(s => setTimeout(s, 10000 * (attempt + 1)));
    }
  }
  return null;
}

// adjudicate() copied verbatim from bench/audit.mjs (deterministic
// adjudication: falsification wins, numeric conflict -> not_entailed,
// otherwise the stricter label wins; deterministicScore computes the
// verbatim span + numeric consistency signals).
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
function matches(a, b) {
  return entailment.lexicalOverlap(a, b) >= 0.5 && entailment.lexicalOverlap(b, a) >= 0.35;
}

const rows = r.auditRows;
const initialCached = Object.keys(cache).length;
const CONCURRENCY = Math.min(6, Math.max(4, Number(process.env.HEADLINE_CONCURRENCY || 6)));
log(`START headline GLM+Kimi completion cached=${initialCached}/${rows.length} queue=${rows.length - initialCached} concurrency=${CONCURRENCY} model=moonshotai/kimi-k3.1-pro temperature=0`);

for (let pass = 1; pass <= 20; pass += 1) {
  const queue = rows.map((x, i) => i).filter(i => !cache[i]);
  if (!queue.length) break;
  stats.passes = pass;
  log(`PASS ${pass} queue=${queue.length} cached=${Object.keys(cache).length}/${rows.length}`);
  let done = 0;
  async function worker() {
    while (queue.length && !aborted30) {
      const i = queue.shift();
      const x = rows[i];
      const evidence = x.evidence || corpusFor(x.task).slice(0, 3000);
      const l2 = await labelKimi(x.claim, evidence, i);
      if (l2) {
        cache[i] = l2;
        fs.writeFileSync(`${cachePath}.tmp`, JSON.stringify(cache));
        fs.renameSync(`${cachePath}.tmp`, cachePath);
      }
      done += 1;
      if (done % 10 === 0 || done === queue.length) {
        const elapsed = Math.round((Date.now() - startedAt.getTime()) / 1000);
        log(`PROGRESS pass=${pass} done=${done} cached=${Object.keys(cache).length}/${rows.length} elapsed_s=${elapsed} http=${JSON.stringify(httpStats)} parseNulls=${stats.parseNulls} transportErrors=${stats.transportErrors}`);
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
  if (aborted30) { log('ABORT: >30 minutes without a successful Kimi label; stopping per Lane A instruction'); break; }
}

const finishedAt = new Date();
const missingIdx = rows.map((_, i) => i).filter(i => !cache[i]);
log(`LABELING_END cached=${Object.keys(cache).length}/${rows.length} missing=${missingIdx.length} missing_idx=${missingIdx.slice(0, 40).join(',')} elapsed_s=${Math.round((finishedAt - startedAt) / 1000)} http=${JSON.stringify(httpStats)} attempts=${stats.attempts} successes=${stats.successes} parseNulls=${stats.parseNulls} transportErrors=${stats.transportErrors} aborted30=${aborted30}`);
if (missingIdx.length > 0) {
  log('INCOMPLETE: headline metrics NOT computed; re-run to resume from labels-kimi.json cache');
  console.log(JSON.stringify({ complete: false, cached: Object.keys(cache).length, total: rows.length, missing: missingIdx.length, httpStats, stats, startedAt: startedAt.toISOString(), finishedAt: finishedAt.toISOString() }, null, 1));
  process.exit(2);
}

// Recompute headline final labels + metrics with unchanged adjudication.
const corpora = {};
for (const x of rows) if (!corpora[x.task]) corpora[x.task] = corpusFor(x.task);
const out = JSON.parse(JSON.stringify(r));
let agreements = 0;
const disagreements = [];
const pairCounts = {};
out.auditRows.forEach((x, i) => {
  const l1 = { label: x.labeler1 };
  const l2 = cache[i];
  x.labeler2 = l2.label;
  x.finalLabel = adjudicate([l1, l2], x.claim, x.evidence, corpora[x.task]);
  if (x.labeler1 === x.labeler2) agreements += 1;
  else {
    disagreements.push({ index: i, task: x.task, rep: x.rep, system: x.system, systemVerdict: x.systemVerdict, glm: x.labeler1, kimi: x.labeler2, finalLabel: x.finalLabel, claim: x.claim });
    const key = `${x.labeler1} -> ${x.labeler2}`;
    pairCounts[key] = (pairCounts[key] || 0) + 1;
  }
});
out.labelerAgreement = { pairs: out.auditRows.length, agreements, rate: Number((agreements / out.auditRows.length).toFixed(3)) };

const gold = JSON.parse(fs.readFileSync(path.join(benchDir, 'gold.json'), 'utf8'));
const goldTotal = Object.values(gold.tasks).reduce((n, t) => n + t.gold.length, 0);
const trapTotal = Object.values(gold.tasks).reduce((n, t) => n + t.traps.length, 0);
const breakdown = {};
for (const sysname of ['conductor', 'baseline']) {
  const s = out[sysname];
  const sysRows = out.auditRows.filter(x => x.system === sysname);
  const sup = sysRows.filter(x => x.systemVerdict === 'supported');
  const correct = sup.filter(x => x.finalLabel === 'entailed').length;
  s.supportedClaimPrecision = sup.length ? Number((correct / sup.length).toFixed(3)) : null;
  s.falseSupportRate = sup.length ? Number((1 - correct / sup.length).toFixed(3)) : null;
  s.claimsSupportedBySystem = sup.length;
  s.claimsTotal = sysRows.length;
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
  const byFinal = {};
  for (const x of sup) byFinal[x.finalLabel] = (byFinal[x.finalLabel] || 0) + 1;
  breakdown[sysname] = {
    supportedTotal: sup.length,
    supportedEntailed: correct,
    supportedByFinalLabel: byFinal,
    falseSupports: sup.filter(x => x.finalLabel !== 'entailed').map(x => ({ task: x.task, rep: x.rep, glm: x.labeler1, kimi: x.labeler2, finalLabel: x.finalLabel, claim: x.claim })),
    goldFoundList: [...found].sort(),
    trapsAssertedList: [...traps].sort(),
  };
}
const pct = (v) => (v === null || v === undefined ? 'n/a' : `${(v * 100).toFixed(1)}%`);
out.summary = {
  rows: [
    { metric: 'Supported-claim precision (audit)', conductor: pct(out.conductor.supportedClaimPrecision), baseline: pct(out.baseline.supportedClaimPrecision) },
    { metric: 'False-support rate', conductor: pct(out.conductor.falseSupportRate), baseline: pct(out.baseline.falseSupportRate) },
    { metric: 'Gold checklist recall', conductor: pct(out.conductor.goldRecall), baseline: pct(out.baseline.goldRecall) },
    { metric: 'Trap claims asserted as supported', conductor: `${out.conductor.trapsAsserted} / ${out.conductor.trapTotal}`, baseline: `${out.baseline.trapsAsserted} / ${out.baseline.trapTotal}` },
    { metric: 'Median latency per audit', conductor: `${out.conductor.medianLatencySec}s`, baseline: `${out.baseline.medianLatencySec}s` },
    { metric: 'Median tokens per audit', conductor: out.conductor.medianTokens ?? 'n/a', baseline: out.baseline.medianTokens ?? 'n/a' },
  ],
  note: 'Headline GLM+Kimi pair (Lane A completion 2026-12-06): Kimi-K3.1-Pro labeler2 completed to 634/634 on the same raws; GLM labeler1 preserved. Conductor trades latency for auditability: every claim carries a verbatim span, a blind entailment label, and a falsification check. Raw outputs, labels, and reproduction commands are in bench/.',
};
out.headline = {
  pair: 'GLM-5.3-Flash (labeler1, preserved from results.json auditRows) + Kimi-K3.1-Pro (labeler2, moonshotai/kimi-k3.1-pro via NVIDIA direct)',
  completedAt: finishedAt.toISOString(),
  startedAt: startedAt.toISOString(),
  elapsedSec: Math.round((finishedAt - startedAt) / 1000),
  labelsKimi: { total: rows.length, cachedAtStart: initialCached, newlyLabeled: stats.successes, cachedAtEnd: Object.keys(cache).length },
  httpStats, attempts: stats.attempts, parseNulls: stats.parseNulls, transportErrors: stats.transportErrors, passes: stats.passes,
  disagreementCount: disagreements.length,
  disagreementPairs: pairCounts,
  disagreements,
  breakdown,
  note: 'Computed with adjudicate()/matches() verbatim from bench/audit.mjs on the current bench/results.json raws. bench/results.json was NOT overwritten; recompute the final headline after the benchmark rerun.',
};
out.generatedAt = finishedAt.toISOString();
out.method = `${r.method} Lane A headline completion (2026-12-06 ${wib(finishedAt)}): Kimi-K3.1-Pro labeler2 labels completed from 431/634 to 634/634 via NVIDIA direct with the identical blind prompt, temperature 0, adjudication, matching, gold and tasks; GLM labeler1 labels preserved; headline metrics saved separately to bench/results-headline-glm-kimi.json pending the benchmark rerun.`;
fs.writeFileSync(headlinePath, JSON.stringify(out, null, 2));
log(`HEADLINE_WRITTEN ${headlinePath} agreement=${agreements}/${out.auditRows.length} rate=${out.labelerAgreement.rate} disagreements=${disagreements.length}`);
console.log(JSON.stringify({
  complete: true,
  startedAt: startedAt.toISOString(), finishedAt: finishedAt.toISOString(), elapsedSec: out.headline.elapsedSec,
  labelsKimi: out.headline.labelsKimi, httpStats, attempts: stats.attempts, parseNulls: stats.parseNulls, transportErrors: stats.transportErrors,
  agreement: out.labelerAgreement, disagreementCount: disagreements.length, disagreementPairs: pairCounts,
  conductor: out.conductor, baseline: out.baseline, breakdown: { conductor: { supportedByFinalLabel: breakdown.conductor.supportedByFinalLabel, trapsAssertedList: breakdown.conductor.trapsAssertedList }, baseline: { supportedByFinalLabel: breakdown.baseline.supportedByFinalLabel, trapsAssertedList: breakdown.baseline.trapsAssertedList } },
}, null, 1));
