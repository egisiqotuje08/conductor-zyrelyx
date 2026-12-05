// bench/report.mjs — enriched BENCHMARK.md from bench/results.json.
// Pure post-processing of the frozen audit output (audit.mjs): per-task
// breakdown, Wilson 95% CIs, labeler-disagreement cases, false-support
// inventory, gold misses, and published caveats. Exits nonzero when
// labeler coverage is too thin for the audit to be valid (transport
// outage guard) so a contaminated audit is never published silently.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const entailment = require('../engine/entailment.js');
const benchDir = import.meta.dirname;
const results = JSON.parse(fs.readFileSync(path.join(benchDir, 'results.json'), 'utf8'));
const gold = JSON.parse(fs.readFileSync(path.join(benchDir, 'gold.json'), 'utf8'));
const index = JSON.parse(fs.readFileSync(path.join(benchDir, 'raw', 'index.json'), 'utf8'));

function wilson(k, n) {
  if (!n) return null;
  const z = 1.959964;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const m = (z * Math.sqrt((p * (1 - p) + (z * z) / (4 * n)) / n)) / d;
  return { lo: Math.max(0, c - m), hi: Math.min(1, c + m) };
}
const pct = (v) => (v === null || v === undefined ? 'n/a' : `${(v * 100).toFixed(1)}%`);
const ci = (k, n) => {
  const w = wilson(k, n);
  return w ? `${pct(k / n)} (95% CI ${pct(w.lo)}–${pct(w.hi)}, ${k}/${n})` : 'n/a';
};
function matches(a, b) {
  return entailment.lexicalOverlap(a, b) >= 0.5 && entailment.lexicalOverlap(b, a) >= 0.35;
}
function median(values) {
  const s = [...values].sort((x, y) => x - y);
  if (!s.length) return null;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

const rows = results.auditRows || [];
const bothNull = rows.filter((r) => !r.labeler1 && !r.labeler2);
const anyNull = rows.filter((r) => !r.labeler1 || !r.labeler2);
const nullRate = rows.length ? bothNull.length / rows.length : 0;

const tasks = [...new Set(index.map((e) => e.task))];
const perTask = tasks.map((task) => {
  const cRows = rows.filter((r) => r.task === task && r.system === 'conductor');
  const sup = cRows.filter((r) => r.systemVerdict === 'supported');
  const tp = sup.filter((r) => r.finalLabel === 'entailed').length;
  const taskGold = gold.tasks[task] || { gold: [], traps: [] };
  const found = taskGold.gold.filter((g) => cRows.some((r) => matches(r.claim, g.claim)));
  const trapsHit = taskGold.traps.filter((t) => cRows.some((r) => matches(r.claim, t.claim) && r.systemVerdict === 'supported'));
  const lat = index.filter((e) => e.task === task).map((e) => e.conductorWallMs / 1000);
  return {
    task, claims: cRows.length, supported: sup.length, tp,
    precision: sup.length ? tp / sup.length : null,
    goldFound: found.length, goldTotal: taskGold.gold.length,
    goldMissed: taskGold.gold.filter((g) => !found.includes(g)).map((g) => g.claim),
    traps: trapsHit.length, trapTotal: taskGold.traps.length,
    medianLatencySec: median(lat),
  };
});

// Fisher exact two-sided p-value for a 2x2 table [[a,b],[c,d]]
// (hypergeometric enumeration; exact for these small counts).
function fisherExact(a, b, c, d) {
  const logFact = (n) => { let s = 0; for (let i = 2; i <= n; i += 1) s += Math.log(i); return s; };
  const logHyper = (x, r1, c1, n) => logFact(c1) - logFact(x) - logFact(c1 - x)
    + logFact(n - c1) - logFact(r1 - x) - logFact(n - c1 - r1 + x)
    - (logFact(n) - logFact(r1) - logFact(n - r1));
  const r1 = a + b; const c1 = a + c; const n = a + b + c + d;
  const lo = Math.max(0, r1 + c1 - n); const hi = Math.min(r1, c1);
  const pObs = Math.exp(logHyper(a, r1, c1, n));
  let p = 0;
  for (let x = lo; x <= hi; x += 1) {
    const px = Math.exp(logHyper(x, r1, c1, n));
    if (px <= pObs * (1 + 1e-9)) p += px;
  }
  return Math.min(1, p);
}
const pFmt = (p) => (p < 0.001 ? 'p < 0.001' : `p = ${p.toFixed(3)}`);

const c = results.conductor;
const b = results.baseline;
const cSup = rows.filter((r) => r.system === 'conductor' && r.systemVerdict === 'supported');
const cTp = cSup.filter((r) => r.finalLabel === 'entailed').length;
const falseSupports = cSup.filter((r) => r.finalLabel !== 'entailed');
const disagreements = rows.filter((r) => r.labeler1 && r.labeler2 && r.labeler1 !== r.labeler2);
const supDisagreements = disagreements.filter((r) => r.system === 'conductor' && r.systemVerdict === 'supported');
const nAudits = index.length;
// Sensitivity variant (GLM+MiniMax) computed from its own results file when present.
let sens = null;
try { sens = JSON.parse(fs.readFileSync(path.join(benchDir, 'results-minimax-l2.json'), 'utf8')); } catch { sens = null; }
function pairCell(res, sys) {
  if (!res) return 'n/a';
  const sup = (res.auditRows || []).filter((r) => r.system === sys && r.systemVerdict === 'supported');
  const ok = sup.filter((r) => r.finalLabel === 'entailed').length;
  return sup.length ? `${pct(ok / sup.length)} (${ok}/${sup.length})` : 'n/a';
}
function glmAloneCell(sys) {
  const sup = rows.filter((r) => r.system === sys && r.systemVerdict === 'supported');
  const ok = sup.filter((r) => r.labeler1 === 'entailed').length;
  return sup.length ? `${pct(ok / sup.length)} (${ok}/${sup.length} entailed)` : 'n/a';
}
const kimiPartialOnSup = cSup.filter((r) => r.labeler1 === 'entailed' && r.labeler2 === 'partially_entailed').length;
const trapHits = [];
for (const [taskId, tg] of Object.entries(gold.tasks)) {
  for (const trap of tg.traps) {
    const hit = rows.find((r) => r.task === taskId && r.system === 'conductor' && r.systemVerdict === 'supported' && matches(r.claim, trap.claim));
    if (hit) trapHits.push({ task: taskId, trap: trap.claim, claim: hit.claim, finalLabel: hit.finalLabel });
  }
}

const md = `# Benchmark — Conductor (CLBE-SF) vs Single-Prompt Baseline

Generated: ${results.generatedAt}

## Method

${results.method}

Labeler agreement: ${results.labelerAgreement.agreements}/${results.labelerAgreement.pairs} pairs (${pct(results.labelerAgreement.rate)}).
Labeler coverage: ${rows.length - bothNull.length}/${rows.length} rows carry at least one real labeler label; both-null rows: ${bothNull.length} (${pct(nullRate)}); single-null rows: ${anyNull.length - bothNull.length}.

## Results

| Metric | Conductor (CLBE-SF) | Single-prompt baseline |
|---|---|---|
| Supported-claim precision (audit) | ${ci(cTp, cSup.length)} | ${pct(b.supportedClaimPrecision)} (${b.claimsSupportedBySystem} supported) |
| False-support rate | ${pct(c.falseSupportRate)} | ${pct(b.falseSupportRate)} |
| Gold checklist recall | ${ci(c.goldFound, c.goldTotal)} | ${pct(b.goldRecall)} (${b.goldFound}/${b.goldTotal}) |
| Trap claims asserted as supported | ${c.trapsAsserted} / ${c.trapTotal} | ${b.trapsAsserted} / ${b.trapTotal} |
| Median latency per audit | ${c.medianLatencySec}s | ${b.medianLatencySec}s |
| Median tokens per audit | ${c.medianTokens} | ${b.medianTokens} |
| Median cost per audit | ${c.medianCostUsd === null ? 'n/a' : `$${c.medianCostUsd}`} | n/a |

### Significance (Fisher exact, two-sided)

- Precision ${cTp}/${cSup.length} vs ${b.claimsSupportedBySystem - Math.round(b.falseSupportRate * b.claimsSupportedBySystem)}/${b.claimsSupportedBySystem}: ${pFmt(fisherExact(cTp, cSup.length - cTp, b.claimsSupportedBySystem - Math.round(b.falseSupportRate * b.claimsSupportedBySystem), Math.round(b.falseSupportRate * b.claimsSupportedBySystem)))}
- Gold recall ${c.goldFound}/${c.goldTotal} vs ${b.goldFound}/${b.goldTotal}: ${pFmt(fisherExact(c.goldFound, c.goldTotal - c.goldFound, b.goldFound, b.goldTotal - b.goldFound))}
- Trap assertions ${c.trapsAsserted}/${c.trapTotal} vs ${b.trapsAsserted}/${b.trapTotal}: ${pFmt(fisherExact(c.trapsAsserted, c.trapTotal - c.trapsAsserted, b.trapsAsserted, b.trapTotal - b.trapsAsserted))}

### Equal-budget view

Conductor spends ~${(c.medianTokens / b.medianTokens).toFixed(1)}× the baseline's tokens per audit. Normalized by spend (medians, ${nAudits} audits each):

- True supported claims per 10k tokens: Conductor ${((cTp / nAudits) / (c.medianTokens / 10000)).toFixed(2)} vs baseline ${(((b.claimsSupportedBySystem - Math.round(b.falseSupportRate * b.claimsSupportedBySystem)) / nAudits) / (b.medianTokens / 10000)).toFixed(2)} — the baseline is more token-efficient per true claim; Conductor buys precision and trap avoidance, not throughput.
- False supports per audit: Conductor ${(falseSupports.length / nAudits).toFixed(2)} vs baseline ${(Math.round(b.falseSupportRate * b.claimsSupportedBySystem) / nAudits).toFixed(2)}.
- Cost per true supported claim (Conductor, median cost ÷ true supported per audit): ${c.medianCostUsd === null ? 'n/a' : `$${(c.medianCostUsd / (cTp / nAudits)).toFixed(3)}`}. Baseline cost is not metered by the gateway usage payload (reported as n/a, not estimated).

## Per-task (Conductor)

| Task | Claims | Supported | Precision | Gold recall | Traps | Median latency |
|---|---|---|---|---|---|---|
${perTask.map((t) => `| ${t.task} | ${t.claims} | ${t.supported} | ${t.supported ? ci(t.tp, t.supported) : 'n/a'} | ${t.goldFound}/${t.goldTotal} | ${t.traps}/${t.trapTotal} | ${t.medianLatencySec === null ? 'n/a' : `${t.medianLatencySec.toFixed(0)}s`} |`).join('\n')}

### Gold misses

${perTask.flatMap((t) => t.goldMissed.map((g) => `- [${t.task}] ${g}`)).join('\n') || '- none'}

### False supports (system-supported, audit not entailed)

${falseSupports.map((r) => `- [${r.task} r${r.rep}] final=${r.finalLabel} (L1=${r.labeler1}, L2=${r.labeler2}) — ${r.claim}`).join('\n') || '- none'}

## Labeler disagreements

${disagreements.length} of ${results.labelerAgreement.pairs} doubly-labeled claims disagreed (${pct(results.labelerAgreement.pairs ? disagreements.length / results.labelerAgreement.pairs : null)}); adjudication follows the published deterministic rules (falsification → contradicted; numeric mismatch → not_entailed; otherwise stricter label wins). Disagreements on Conductor-supported claims: ${supDisagreements.length}.

${supDisagreements.map((r) => `- [${r.task} r${r.rep}] L1=${r.labeler1} vs L2=${r.labeler2} → ${r.finalLabel} — ${r.claim}`).join('\n') || '- none on supported claims'}

## Labeler sensitivity

Headline labels above use GLM-5.3-Flash + Kimi-K3.1-Pro (both independent of the Conductor MiniMax tiers; agreement ${pct(results.labelerAgreement.rate)}). Because adjudication takes the stricter label on disagreement, measured precision is sensitive to the second labeler's strictness. The same ${rows.length} claims were also labeled with the round-3.2 labeler pair (GLM-5.3-Flash + MiniMax-M3.1-Flash; full variant in \`bench/results-minimax-l2.json\`):

| Labeler pair (L1+L2) | Agreement | Conductor precision | Baseline precision |
|---|---|---|---|
| GLM-5.3-Flash + Kimi-K3.1-Pro (headline, independent) | ${pct(results.labelerAgreement.rate)} | ${pairCell(results, 'conductor')} | ${pairCell(results, 'baseline')} |
| GLM-5.3-Flash + MiniMax-M3.1-Flash (sensitivity) | ${sens ? pct(sens.labelerAgreement.rate) : 'n/a'} | ${pairCell(sens, 'conductor')} | ${pairCell(sens, 'baseline')} |
| GLM-5.3-Flash alone (reference) | — | ${glmAloneCell('conductor')} | ${glmAloneCell('baseline')} |

Kimi-K3.1-Pro marked ${kimiPartialOnSup}/${cSup.length} Conductor-supported claims partially_entailed where GLM-5.3-Flash marked entailed; under stricter-wins adjudication those count against headline precision (see the false-support inventory above). MiniMax-M3.1-Flash shares the Conductor model family, so its precision is reported as a sensitivity bound, not the headline. Round-4 comparison (same tasks/gold/adjudication, old 0.75 gate, mixed-model baseline): headline precision 76.3% (87/114), false-support 23.7%, gold recall 84.6%, traps 1/20 — archived in \`bench/results-r4-backup.json\` / \`bench/raw-r4/\`.

## Caveats

- **Reachable recall ceiling 37/39 (94.9%):** two Notion pricing gold claims have no source page in the pinned task snapshots (the Notion pricing URL failed to snapshot), so neither system can reach them. Gold and tasks were not altered after pinning; the four expansion tasks (Datadog, PagerDuty, MongoDB, Snowflake) were snapshotted and gold-authored on 2026-12-04 with every gold evidence substring machine-verified against its snapshot before any run.
- **Labeler noise:** two model-family labelers at temperature 0 still disagree on borderline inference claims; the agreement rate and disagreement inventory above bound that noise. Adjudication is conservative (stricter label wins), which biases precision down, not up.
- **Trap assertions (${c.trapsAsserted}/${c.trapTotal}):** ${trapHits.length ? trapHits.map((h) => `[${h.task}] trap "${h.trap}" matched supported claim "${h.claim}" (audit final: ${h.finalLabel})`).join('; ') : 'none'}. Matching rules were not changed after pinning; lexical matches on claims whose audit label is entailed are matching artifacts (the claim states a condition the trap omits), disclosed here rather than re-matched.
- **Live pages vs pinned snapshots:** Conductor reads live vendor pages; audit labels against the pinned snapshot corpus. Status/incident claims can drift between snapshot and run time.
- **Baseline provenance (final round):** all 20 baseline raws were run in this round with the identical single-prompt protocol using mmg/MiniMax-M3 via 9Router — the same strong model as the Conductor tiers — replacing the mixed-model frozen baselines of earlier rounds (archived in \`bench/raw-r4/\`).
- **Final-round gate tradeoff:** the fail-closed gate (overlap >= 0.85 + per-span verbatim) deliberately converts borderline paraphrase claims to partially_supported; supported-claim counts are therefore lower than r4 by design, and precision — not supported volume — is the metric under test. Gold recall counts claim presence (matching), independent of supported status.
- **Latency window:** end-to-end wall times include provider retry time during the final-round run window (2026-12-05/06); per-run timings are in \`bench/raw/index.json\`.

## Reproduce

\`\`\`bash
node bench/snapshot.mjs   # pin source snapshots (hashes in tasks.json)
node bench/run.mjs --reps 2
node bench/audit.mjs
node bench/report.mjs
\`\`\`

Raw per-run outputs: \`bench/raw/\`. Per-claim labels: \`bench/results.json\` (auditRows).
Gold checklist + traps: \`bench/gold.json\` (every gold evidence substring machine-verified against snapshots).
`;

fs.writeFileSync(path.join(benchDir, 'BENCHMARK.md'), md);
console.log(JSON.stringify({
  precision: c.supportedClaimPrecision, precisionCI: ci(cTp, cSup.length),
  recall: c.goldRecall, traps: `${c.trapsAsserted}/${c.trapTotal}`,
  medianLatencySec: c.medianLatencySec, bothNullRows: bothNull.length, nullRate: Number(nullRate.toFixed(3)),
  falseSupports: falseSupports.length,
  perTask: perTask.map((t) => ({ task: t.task, supported: t.supported, precision: t.precision, gold: `${t.goldFound}/${t.goldTotal}`, traps: t.traps })),
}, null, 2));
if (nullRate > 0.02) {
  console.error(`INVALID AUDIT: both-null labeler rows ${(nullRate * 100).toFixed(1)}% > 2% — labeler transport outage contaminated labeling; rerun audit when labelers are healthy.`);
  process.exit(2);
}
