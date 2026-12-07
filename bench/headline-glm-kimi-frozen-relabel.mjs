// Lane A frozen-prompt remedy (2026-12-06): Lane B edited
// engine/entailment.js at 11:14:13 WIB (blindEntailmentPrompt gained
// "Keep the rationale to at most 12 words."). Lane A segment 4
// (started 11:23:18 WIB) therefore labeled 169 claims with the new
// prompt, while the original 431 Kimi labels, the GLM labels and
// Lane A segments 1-3 used the HEAD (3fed178) prompt. Adjudication
// functions (deterministicScore, falsificationCandidates,
// lexicalOverlap, numericConsistency, spanMatch) are byte-identical
// HEAD vs current, so only the labeling prompt was contaminated.
// Remedy: relabel ALL 203 Lane-A indices ({403,416,425,430} U
// 435..633; the original 431 cache keys were 0..434 minus those four
// gaps) with the frozen HEAD prompt, then recompute the headline.
// Same transport tuning as headline-glm-kimi-complete.mjs segment 4.
// The mixed-prompt cache/headline are preserved as
// labels-kimi-mixed-prompt-20261206.json and
// results-headline-glm-kimi-mixed-prompt-20261206.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const entailment = require('/home/hatch/workspace/zyrelyx/entailment-frozen-3fed178.js');

const benchDir = path.dirname(fileURLToPath(import.meta.url));
const resultsPath = path.join(benchDir, 'results.json');
const cachePath = path.join(benchDir, 'labels-kimi.json');
const headlinePath = path.join(benchDir, 'results-headline-glm-kimi.json');
const logPath = path.join(benchDir, 'headline-glm-kimi-frozen-relabel-20261206.log');
const tasks = JSON.parse(fs.readFileSync(path.join(benchDir, 'tasks.json'), 'utf8'));
const r = JSON.parse(fs.readFileSync(resultsPath, 'utf8'));
const cache = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
const nvidiaKey = fs.readFileSync((process.env.HOME || '/home/hatch') + '/.config/zyrelyx/nvidia.key', 'utf8').trim();

const startedAt = new Date();
let lastSuccessAt = Date.now();
let aborted30 = false;
const httpStats = {};
const stats = { attempts: 0, successes: 0, parseNulls: 0, transportErrors: 0, passes: 0 };
const doneSet = new Set();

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
const TARGETS = [403, 416, 425, 430, ...Array.from({ length: 633 - 435 + 1 }, (_, k) => 435 + k)];
const CONCURRENCY = 6;
// Resume seeding: a prior frozen-relabel run may have been killed by a
// service restart; targets whose cache entry already differs from the
// mixed-prompt backup were relabeled with the frozen prompt and are
// skipped. Targets whose frozen relabel coincidentally produced an
// identical label object are relabeled again (harmless, same prompt).
const mixedSeed = JSON.parse(fs.readFileSync(path.join(benchDir, 'labels-kimi-mixed-prompt-20261206.json'), 'utf8'));
for (const i of TARGETS) if (JSON.stringify(cache[i]) !== JSON.stringify(mixedSeed[i])) doneSet.add(i);
log(`START frozen-prompt relabel targets=${TARGETS.length} concurrency=${CONCURRENCY} prompt=HEAD-3fed178 blindEntailmentPrompt model=moonshotai/kimi-k3.1-pro temperature=0 resume_done=${doneSet.size}`);
log(`PROMPT_SYSTEM_SHA_CHECK system_len=${entailment.blindEntailmentPrompt('x', 'y').system.length} has12words=${entailment.blindEntailmentPrompt('x', 'y').system.includes('12 words')}`);

for (let pass = 1; pass <= 20; pass += 1) {
  const queue = TARGETS.filter(i => !doneSet.has(i));
  if (!queue.length) break;
  stats.passes = pass;
  log(`PASS ${pass} queue=${queue.length} done=${doneSet.size}/${TARGETS.length}`);
  let done = 0;
  async function worker() {
    while (queue.length && !aborted30) {
      const i = queue.shift();
      const x = rows[i];
      const evidence = x.evidence || corpusFor(x.task).slice(0, 3000);
      const l2 = await labelKimi(x.claim, evidence, i);
      if (l2) {
        cache[i] = l2;
        doneSet.add(i);
        fs.writeFileSync(`${cachePath}.tmp`, JSON.stringify(cache));
        fs.renameSync(`${cachePath}.tmp`, cachePath);
      }
      done += 1;
      if (done % 10 === 0) {
        const elapsed = Math.round((Date.now() - startedAt.getTime()) / 1000);
        log(`PROGRESS pass=${pass} done=${done} relabeled=${doneSet.size}/${TARGETS.length} elapsed_s=${elapsed} http=${JSON.stringify(httpStats)} parseNulls=${stats.parseNulls} transportErrors=${stats.transportErrors}`);
      }
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
  if (aborted30) { log('ABORT: >30 minutes without a successful Kimi label'); break; }
}

const finishedAt = new Date();
const missing = TARGETS.filter(i => !doneSet.has(i));
log(`RELABEL_END relabeled=${doneSet.size}/${TARGETS.length} missing=${missing.length} missing_idx=${missing.slice(0, 40).join(',')} elapsed_s=${Math.round((finishedAt - startedAt) / 1000)} http=${JSON.stringify(httpStats)} attempts=${stats.attempts} successes=${stats.successes} parseNulls=${stats.parseNulls} transportErrors=${stats.transportErrors} aborted30=${aborted30}`);
if (missing.length > 0) {
  log('INCOMPLETE: headline NOT recomputed; re-run frozen relabel (doneSet is per-run; cache entries for missing keep prior labels)');
  console.log(JSON.stringify({ complete: false, relabeled: doneSet.size, missing: missing.length, httpStats, stats }, null, 1));
  process.exit(2);
}

// Compare frozen relabel vs mixed-prompt labels (evidence of prompt effect size).
const mixed = JSON.parse(fs.readFileSync(path.join(benchDir, 'labels-kimi-mixed-prompt-20261206.json'), 'utf8'));
let changed = 0; const changedIdx = [];
for (const i of TARGETS) if (mixed[i]?.label !== cache[i]?.label) { changed += 1; changedIdx.push(i); }
log(`PROMPT_EFFECT labels changed vs mixed-prompt cache: ${changed}/${TARGETS.length} idx=${changedIdx.slice(0, 60).join(',')}`);

// Recompute headline with frozen entailment (adjudication functions are
// byte-identical HEAD vs current; frozen copy used for provenance).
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
    for (const g of tg.gold) if (sysRows.some(x => x.task === taskId && matches(x.claim, g.claim))) found.add(`${taskId}:${g.claim}`);
    for (const trap of tg.traps) if (sysRows.some(x => x.task === taskId && x.systemVerdict === 'supported' && matches(x.claim, trap.claim))) traps.add(`${taskId}:${trap.claim}`);
  }
  s.goldFound = found.size; s.goldTotal = goldTotal;
  s.goldRecall = Number((found.size / goldTotal).toFixed(3));
  s.trapsAsserted = traps.size; s.trapTotal = trapTotal;
  const byFinal = {};
  for (const x of sup) byFinal[x.finalLabel] = (byFinal[x.finalLabel] || 0) + 1;
  breakdown[sysname] = {
    supportedTotal: sup.length, supportedEntailed: correct, supportedByFinalLabel: byFinal,
    falseSupports: sup.filter(x => x.finalLabel !== 'entailed').map(x => ({ task: x.task, rep: x.rep, glm: x.labeler1, kimi: x.labeler2, finalLabel: x.finalLabel, claim: x.claim })),
    goldFoundList: [...found].sort(), trapsAssertedList: [...traps].sort(),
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
  note: 'Headline GLM+Kimi pair (Lane A, frozen HEAD prompt): Kimi-K3.1-Pro labeler2 634/634; GLM labeler1 preserved. Conductor trades latency for auditability: every claim carries a verbatim span, a blind entailment label, and a falsification check. Raw outputs, labels, and reproduction commands are in bench/.',
};
out.headline = {
  pair: 'GLM-5.3-Flash (labeler1, preserved from results.json auditRows) + Kimi-K3.1-Pro (labeler2, moonshotai/kimi-k3.1-pro via NVIDIA direct, frozen HEAD 3fed178 blind prompt)',
  completedAt: finishedAt.toISOString(),
  frozenRelabelStartedAt: startedAt.toISOString(),
  frozenRelabelElapsedSec: Math.round((finishedAt - startedAt) / 1000),
  labelsKimi: { total: rows.length, originalCached: 431, laneAAdded: 203, frozenRelabeled: doneSet.size },
  promptContaminationRemedy: {
    laneBPromptChangeWib: '2026-12-06 11:14:13 WIB (engine/entailment.js blindEntailmentPrompt + rationale<=12 words line)',
    contaminatedLabels: '169 labels from Lane A segment 4 (started 11:23:18 WIB) used the new prompt',
    remedy: 'All 203 Lane-A indices relabeled with the frozen HEAD (3fed178) prompt; adjudication functions byte-identical HEAD vs current',
    labelsChangedVsMixedPrompt: changed,
    changedIndices: changedIdx,
    mixedPromptBackup: 'bench/labels-kimi-mixed-prompt-20261206.json + bench/results-headline-glm-kimi-mixed-prompt-20261206.json',
  },
  httpStats, attempts: stats.attempts, parseNulls: stats.parseNulls, transportErrors: stats.transportErrors, passes: stats.passes,
  disagreementCount: disagreements.length,
  disagreementPairs: pairCounts,
  disagreements,
  breakdown,
  note: 'Computed with adjudicate()/matches() verbatim from bench/audit.mjs (frozen HEAD entailment copy) on the current bench/results.json raws. bench/results.json was NOT overwritten; recompute the final headline after the benchmark rerun.',
};
out.generatedAt = finishedAt.toISOString();
out.method = `${r.method} Lane A headline completion (2026-12-06 ${wib(finishedAt)}): Kimi-K3.1-Pro labeler2 labels completed from 431/634 to 634/634 via NVIDIA direct with the frozen HEAD (3fed178) blind prompt, temperature 0, adjudication, matching, gold and tasks; GLM labeler1 labels preserved; headline metrics saved separately to bench/results-headline-glm-kimi.json pending the benchmark rerun. Disclosure: a concurrent lane edited the working-tree blind prompt at 11:14:13 WIB (rationale-length line only; label criteria and adjudication functions unchanged); the 203 Lane-A labels were relabeled with the frozen HEAD prompt so all 634 Kimi labels share one prompt version.`;
fs.writeFileSync(headlinePath, JSON.stringify(out, null, 2));
log(`HEADLINE_WRITTEN ${headlinePath} agreement=${agreements}/${out.auditRows.length} rate=${out.labelerAgreement.rate} disagreements=${disagreements.length} changedVsMixed=${changed}`);
console.log(JSON.stringify({
  complete: true, startedAt: startedAt.toISOString(), finishedAt: finishedAt.toISOString(), elapsedSec: out.headline.frozenRelabelElapsedSec,
  relabeled: doneSet.size, labelsChangedVsMixedPrompt: changed, changedIndices: changedIdx,
  httpStats, attempts: stats.attempts, parseNulls: stats.parseNulls, transportErrors: stats.transportErrors,
  agreement: out.labelerAgreement, disagreementCount: disagreements.length, disagreementPairs: pairCounts,
  conductor: out.conductor, baseline: out.baseline,
  breakdown: { conductor: { supportedByFinalLabel: breakdown.conductor.supportedByFinalLabel, trapsAssertedList: breakdown.conductor.trapsAssertedList, falseSupports: breakdown.conductor.falseSupports }, baseline: { supportedByFinalLabel: breakdown.baseline.supportedByFinalLabel, trapsAssertedList: breakdown.baseline.trapsAssertedList } },
}, null, 1));
