// bench/expand-benchmark.mjs — expand BENCHMARK.md after bench/audit.mjs.
// Adds: per-task precision/recall/latency, Wilson 95% confidence
// intervals, labeler disagreement list with adjudication, and the
// round-2 vs round-3 comparison. Reads bench/results.json (current),
// bench/raw/ (current raw), bench/raw-r2/results-r2.json + bench/raw-r2/
// (archived round-2). Does not change any metric — presentation only.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const entailment = require('../engine/entailment.js');

const benchDir = import.meta.dirname;
const readJson = (p) => JSON.parse(fs.readFileSync(path.join(benchDir, p), 'utf8'));
const results = readJson('results.json');
const gold = readJson('gold.json');
const tasks = readJson('tasks.json');
const prev = fs.existsSync(path.join(benchDir, 'raw-r2/results-r2.json'))
  ? readJson('raw-r2/results-r2.json')
  : null;

const matches = (a, b) =>
  entailment.lexicalOverlap(a, b) >= 0.5 && entailment.lexicalOverlap(b, a) >= 0.35;
const pct = (v) => (v === null || v === undefined ? 'n/a' : `${(v * 100).toFixed(1)}%`);
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  if (!s.length) return null;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// Wilson score interval for a binomial proportion (95%, z=1.96).
function wilson(k, n) {
  if (!n) return 'n/a';
  const z = 1.96;
  const p = k / n;
  const denom = 1 + (z * z) / n;
  const center = (p + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
  return `${pct(Math.max(0, center - half))}–${pct(Math.min(1, center + half))}`;
}

function conductorClaims(run) {
  const verdictClaims = [];
  const findingClaims = [];
  for (const state of Object.values(run.steps || {})) {
    const out = state && state.output;
    if (out && Array.isArray(out.findings)) {
      for (const f of out.findings) findingClaims.push(f.claim);
    }
    if (out && Array.isArray(out.verdicts)) {
      for (const v of out.verdicts) verdictClaims.push(v.point);
    }
  }
  return verdictClaims.length ? verdictClaims : findingClaims;
}

function perTask(rawDirName) {
  const rawDir = path.join(benchDir, rawDirName);
  const rows = [];
  for (const task of tasks) {
    const taskGold = gold.tasks[task.id] || { gold: [], traps: [] };
    const latC = [];
    const latB = [];
    const foundC = new Set();
    const foundB = new Set();
    for (let rep = 1; rep <= 2; rep += 1) {
      const cPath = path.join(rawDir, `${task.id}-conductor-r${rep}.json`);
      const bPath = path.join(rawDir, `${task.id}-baseline-r${rep}.json`);
      if (fs.existsSync(cPath)) {
        const c = JSON.parse(fs.readFileSync(cPath, 'utf8'));
        latC.push(c.wallMs / 1000);
        const claims = conductorClaims(c.run || {});
        for (const g of taskGold.gold) if (claims.some((cl) => matches(cl, g.claim))) foundC.add(g.claim);
      }
      if (fs.existsSync(bPath)) {
        const b = JSON.parse(fs.readFileSync(bPath, 'utf8'));
        latB.push(b.wallMs / 1000);
        const claims = (b.parsed?.claims || []).map((c) => c.claim);
        for (const g of taskGold.gold) if (claims.some((cl) => matches(cl, g.claim))) foundB.add(g.claim);
      }
    }
    // Per-task precision from audit rows (current results only).
    const prec = (system) => {
      const asserted = results.auditRows.filter(
        (r) => r.task === task.id && r.system === system && r.systemVerdict === 'supported',
      );
      const ok = asserted.filter((r) => r.finalLabel === 'entailed').length;
      return asserted.length ? ok / asserted.length : null;
    };
    rows.push({
      task: task.id,
      goldTotal: taskGold.gold.length,
      recallC: taskGold.gold.length ? foundC.size / taskGold.gold.length : null,
      recallB: taskGold.gold.length ? foundB.size / taskGold.gold.length : null,
      foundC: foundC.size,
      foundB: foundB.size,
      precC: prec('conductor'),
      precB: prec('baseline'),
      latC: median(latC),
      latB: median(latB),
    });
  }
  return rows;
}

const rows = perTask('raw');
const disagreements = results.auditRows.filter(
  (r) => r.labeler1 && r.labeler2 && r.labeler1 !== r.labeler2,
);

const c = results.conductor;
const b = results.baseline;
const supportedC = results.auditRows.filter((r) => r.system === 'conductor' && r.systemVerdict === 'supported');
const supportedB = results.auditRows.filter((r) => r.system === 'baseline' && r.systemVerdict === 'supported');
const trueC = supportedC.filter((r) => r.finalLabel === 'entailed').length;
const trueB = supportedB.filter((r) => r.finalLabel === 'entailed').length;

let md = fs.readFileSync(path.join(benchDir, 'BENCHMARK.md'), 'utf8');

md += `
## Per-task results (round 3)

Precision = share of system-asserted "supported" claims the blind audit
finally labeled entailed. Recall = gold claims matched by any system
claim (union of 2 reps; audit matching: forward overlap ≥ 0.5, backward
≥ 0.35). Latency = median wall time of the 2 reps.

| Task | Gold | Conductor recall | Baseline recall | Conductor precision | Baseline precision | Conductor latency | Baseline latency |
|---|---|---|---|---|---|---|---|
${rows.map((r) => `| ${r.task} | ${r.goldTotal} | ${r.foundC}/${r.goldTotal} (${pct(r.recallC)}) | ${r.foundB}/${r.goldTotal} (${pct(r.recallB)}) | ${pct(r.precC)} | ${pct(r.precB)} | ${r.latC === null ? 'n/a' : `${r.latC.toFixed(0)}s`} | ${r.latB === null ? 'n/a' : `${r.latB.toFixed(0)}s`} |`).join('\n')}

Reachable-ceiling note: the Notion pricing URL is absent from the pinned
task source list (snapshot fetch error in tasks.json), so the 2 Notion
pricing gold claims were unreachable for both systems; the reachable
ceiling is 21/23 (91.3%). Gold, snapshots, tasks, and audit matching were
not changed between rounds.

## Uncertainty (Wilson 95% intervals)

Small-n proportions deserve intervals, not point-estimate triumphalism:

| Metric | Conductor | Baseline |
|---|---|---|
| Supported-claim precision | ${pct(c.supportedClaimPrecision)} (${trueC}/${supportedC.length}; Wilson ${wilson(trueC, supportedC.length)}) | ${pct(b.supportedClaimPrecision)} (${trueB}/${supportedB.length}; Wilson ${wilson(trueB, supportedB.length)}) |
| Gold recall | ${pct(c.goldRecall)} (${c.goldFound}/${c.goldTotal}; Wilson ${wilson(c.goldFound, c.goldTotal)}) | ${pct(b.goldRecall)} (${b.goldFound}/${b.goldTotal}; Wilson ${wilson(b.goldFound, b.goldTotal)}) |
| Trap assertions | ${c.trapsAsserted}/${c.trapTotal} | ${b.trapsAsserted}/${b.trapTotal} |
| Labeler agreement | ${results.labelerAgreement.agreements}/${results.labelerAgreement.pairs} (${pct(results.labelerAgreement.rate)}; Wilson ${wilson(results.labelerAgreement.agreements, results.labelerAgreement.pairs)}) | — |

## Labeler disagreements & adjudication

${disagreements.length} of ${results.labelerAgreement.pairs} labeled pairs
disagreed (GLM-5.3-Flash vs DeepSeek V4.1 Flash). Adjudication is
deterministic and published in bench/audit.mjs: a falsification hit
(contradicting corpus span) wins → contradicted; a numeric inconsistency
→ not_entailed; otherwise the stricter label wins (conservative for
precision claims). Every disagreement is listed below with its final
adjudicated label; full per-claim data is in results.json (auditRows).

| Task/rep | System | Claim (truncated) | GLM | DeepSeek | Final |
|---|---|---|---|---|---|
${disagreements.map((r) => `| ${r.task} r${r.rep} | ${r.system} | ${String(r.claim).slice(0, 90).replace(/\|/g, '/')} | ${r.labeler1} | ${r.labeler2} | ${r.finalLabel} |`).join('\n')}
`;

if (prev) {
  const p = prev.conductor;
  const delta = (now, before, invert = false) => {
    if (now === null || before === null || now === undefined || before === undefined) return 'n/a';
    const d = now - before;
    const sign = d > 0 ? '+' : '';
    return `${sign}${typeof now === 'number' && now < 10 ? (d * 100).toFixed(1) + ' pts' : d.toFixed(1)}`;
  };
  md += `
## Round 2 → Round 3 (Conductor)

Round 2 is the judged run (Luna 7.43/10, GLM 7.27/10); its raw outputs
are archived in bench/raw-r2/. Round 3 changes only the engine
(coverage-diff, gap-research pass, scoped researchers, batched blind
checks, timeout abandonment — see bench/recall-diagnosis.md). Baseline
raw outputs are unchanged between rounds (same pinned snapshots); the
baseline was re-labeled by the same audit for round 3.

| Metric | Round 2 | Round 3 | Change |
|---|---|---|---|
| Supported-claim precision | ${pct(p.supportedClaimPrecision)} | ${pct(c.supportedClaimPrecision)} | ${delta(c.supportedClaimPrecision, p.supportedClaimPrecision)} |
| Gold recall | ${pct(p.goldRecall)} (${p.goldFound}/${p.goldTotal}) | ${pct(c.goldRecall)} (${c.goldFound}/${c.goldTotal}) | ${delta(c.goldRecall, p.goldRecall)} |
| Trap claims asserted | ${p.trapsAsserted} / ${p.trapTotal} | ${c.trapsAsserted} / ${c.trapTotal} | ${c.trapsAsserted - p.trapsAsserted} |
| Median latency | ${p.medianLatencySec}s | ${c.medianLatencySec}s | ${delta(c.medianLatencySec, p.medianLatencySec)}s |
| Median tokens | ${p.medianTokens} | ${c.medianTokens} | ${c.medianTokens - p.medianTokens} |
| Claims total | ${p.claimsTotal} | ${c.claimsTotal} | ${c.claimsTotal - p.claimsTotal} |
`;
}

fs.writeFileSync(path.join(benchDir, 'BENCHMARK.md'), md);
console.log(`expanded BENCHMARK.md: ${rows.length} tasks, ${disagreements.length} disagreements, prev=${Boolean(prev)}`);
