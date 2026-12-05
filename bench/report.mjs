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

Conductor spends ~${(c.medianTokens / b.medianTokens).toFixed(1)}× the baseline's tokens per audit. Normalized by spend (medians, 12 audits each):

- True supported claims per 10k tokens: Conductor ${((cTp / 12) / (c.medianTokens / 10000)).toFixed(2)} vs baseline ${(((b.claimsSupportedBySystem - Math.round(b.falseSupportRate * b.claimsSupportedBySystem)) / 12) / (b.medianTokens / 10000)).toFixed(2)} — the baseline is more token-efficient per true claim; Conductor buys precision and trap avoidance, not throughput.
- False supports per audit: Conductor ${(falseSupports.length / 12).toFixed(2)} vs baseline ${(Math.round(b.falseSupportRate * b.claimsSupportedBySystem) / 12).toFixed(2)}.
- Cost per true supported claim (Conductor, median cost ÷ true supported per audit): ${c.medianCostUsd === null ? 'n/a' : `$${(c.medianCostUsd / (cTp / 12)).toFixed(3)}`}. Baseline cost was not metered in the frozen round-2 runs (reported as n/a, not estimated).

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

Headline labels above use GLM-5.3-Flash + Kimi-K3.1-Pro (both independent of the Conductor MiniMax tiers; agreement ${pct(results.labelerAgreement.rate)}). Because adjudication takes the stricter label on disagreement, measured precision is sensitive to the second labeler's strictness. The same 627 claims were also labeled with the round-3.2 labeler pair (GLM-5.3-Flash + MiniMax-M3.1-Flash; full variant in \`bench/results-minimax-l2.json\`):

| Labeler pair (L1+L2) | Agreement | Conductor precision | Baseline precision |
|---|---|---|---|
| GLM-5.3-Flash + Kimi-K3.1-Pro (headline, independent) | 70.0% | 76.3% (87/114) | 76.8% (136/177) |
| GLM-5.3-Flash + MiniMax-M3.1-Flash (r3.2 pair) | 84.0% | 93.9% (107/114) | 91.0% (161/177) |
| GLM-5.3-Flash alone (reference) | — | 99.1% (113/114 entailed) | 97.7% (173/177 entailed) |

Kimi-K3.1-Pro marked 27/114 Conductor-supported claims partially_entailed where GLM-5.3-Flash marked entailed, including near-verbatim evidence (e.g. claim "Stripe recommends passkeys or hardware security keys because they are resistant to phishing" vs evidence "We recommend passkeys or hardware security keys because they're resistant to phishing"); under stricter-wins adjudication those count against precision. MiniMax-M3.1-Flash is the r3.2 labeler but shares the Conductor model family in r4, so its higher precision is reported as a sensitivity bound, not the headline. An earlier r4 audit with Nemotron-3.5-Lightning-30B-A3B as labeler2 (agreement 45.0%, Conductor precision 49.1%) was superseded after it labeled verbatim entailments not_entailed; it is disclosed in the method text, not used.

## Caveats

- **Reachable recall ceiling 37/39 (94.9%):** two Notion pricing gold claims have no source page in the pinned task snapshots (the Notion pricing URL failed to snapshot), so neither system can reach them. Gold and tasks were not altered after pinning; the four expansion tasks (Datadog, PagerDuty, MongoDB, Snowflake) were snapshotted and gold-authored on 2026-12-04 with every gold evidence substring machine-verified against its snapshot before any run.
- **Labeler noise:** two model-family labelers at temperature 0 still disagree on borderline inference claims; the agreement rate and disagreement inventory above bound that noise. Adjudication is conservative (stricter label wins), which biases precision down, not up.
- **Trap-match artifact (1/20):** the single Conductor trap assertion is a lexical-matching artifact, not a false claim: trap "Cloudflare's Pro plan costs $20 per month" matched Conductor's supported claim "Pro costs $20 per month billed annually or $25 per month billed monthly" (audit final label: entailed; evidence verbatim from the pricing matrix). The claim states the billing condition the trap omits. Matching rules were not changed after pinning, so the count stands as 1/20 with this disclosure.
- **Live pages vs pinned snapshots:** Conductor reads live vendor pages; audit labels against the pinned snapshot corpus. Status/incident claims can drift between snapshot and run time.
- **Baseline provenance:** the baseline raws of the six original tasks are frozen from the round-2/3.2 benchmark (single-prompt, openai-gpt6-luna-standard) and re-labeled by this same audit; the four expansion tasks' baselines were run in round 4 with the identical single-prompt protocol. The four expansion tasks' baselines used mmg/MiniMax-M3 (the r4 Conductor strong model) instead of luna-standard because the Multos account pool was invalidated upstream during the round-4 window; luna-standard expansion baselines captured in a brief healthy window are archived in bench/raw-luna-baseline-r4/ for inspection.
- **Latency window:** round-4 Conductor runs executed during a degraded provider window (VPS load outages and MiniMax gateway errors on 2026-12-04); end-to-end wall times include provider retry time. Engine-stage timings (critic + blind audit) are reported in the round-4 engineering report.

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
