// R6.3 deadline finalizer (PREREG-R6.md §11 deviation, logged in
// HELDOUT-R6.md): the equal-budget provider route (mmg/MiniMax-M3 via
// 9Router) suffered a credential-rotation outage (HTTP 404/503) during
// the final sampling window. Rather than discarding vendors with zero
// equal-budget claims, this aggregates the checkpointed samples that
// DID complete under the identical preregistered cluster rule and
// publishes the achieved budget ratio per run. Runs that reached their
// budget (or the 12-sample cap) are untouched; only missing final files
// are written, each flagged budgetReached:false with its ratio.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const entailment = require('../../engine/entailment.js');
const heldoutDir = import.meta.dirname;
const rawDir = path.join(heldoutDir, 'raw-r6');
const tasks = JSON.parse(fs.readFileSync(path.join(heldoutDir, 'tasks-heldout-r6.json'), 'utf8'));
const usageTokens = (u) => (!u ? 0 : (u.promptTokens || u.prompt_tokens || 0) + (u.completionTokens || u.completion_tokens || 0));
function matchesClaim(a, b) { return entailment.lexicalOverlap(a, b) >= 0.5 && entailment.lexicalOverlap(b, a) >= 0.35; }
function aggregateSamples(samples) {
  const clusters = [];
  samples.forEach((sample, sampleIdx) => {
    for (const c of sample.parsed?.claims || []) {
      if (!c.claim) continue;
      let cluster = clusters.find((cl) => matchesClaim(cl.claim, c.claim));
      if (!cluster) { cluster = { claim: c.claim, evidence: c.evidence || '', sourceUrl: c.sourceUrl || '', samples: new Set(), supportedVotes: 0, totalVotes: 0, firstSupportedEvidence: null }; clusters.push(cluster); }
      if (!cluster.samples.has(sampleIdx)) { cluster.samples.add(sampleIdx); cluster.totalVotes += 1; if (c.verdict === 'supported') { cluster.supportedVotes += 1; if (!cluster.firstSupportedEvidence) cluster.firstSupportedEvidence = c.evidence || ''; } }
    }
  });
  return clusters.filter((cl) => cl.samples.size >= 2).map((cl) => ({ claim: cl.claim, evidence: cl.firstSupportedEvidence || cl.evidence, sourceUrl: cl.sourceUrl, verdict: cl.supportedVotes * 2 > cl.totalVotes ? 'supported' : 'unsupported', sampleCount: cl.samples.size, supportedVotes: cl.supportedVotes, totalVotes: cl.totalVotes }));
}
for (const t of tasks) for (let r = 1; r <= 2; r += 1) {
  const f = path.join(rawDir, `${t.id}-equalbudget-r${r}.json`);
  if (fs.existsSync(f)) { console.log(`skip ${t.id} r${r} (final exists)`); continue; }
  const partial = JSON.parse(fs.readFileSync(f.replace(/\.json$/, '.partial.json'), 'utf8'));
  const samples = partial.samples || [];
  const conductorRaw = JSON.parse(fs.readFileSync(path.join(rawDir, `${t.id}-conductor-r${r}.json`), 'utf8'));
  const budgetTarget = usageTokens(conductorRaw.run?.usage);
  const totalTokens = samples.reduce((n, s) => n + (s.tokens || 0), 0);
  const aggregated = aggregateSamples(samples);
  const out = {
    wallMs: samples.reduce((n, s) => n + (s.wallMs || 0), 0),
    model: 'mmg/MiniMax-M3', budgetTarget, totalTokens,
    budgetRatio: budgetTarget ? Number((totalTokens / budgetTarget).toFixed(3)) : null,
    budgetReached: totalTokens >= budgetTarget,
    finalizedFromCheckpoint: true,
    sampleCount: samples.length,
    usage: { promptTokens: samples.reduce((n, s) => n + (s.usage?.prompt_tokens || s.usage?.promptTokens || 0), 0), completionTokens: samples.reduce((n, s) => n + (s.usage?.completion_tokens || s.usage?.completionTokens || 0), 0) },
    samples: samples.map((s) => ({ wallMs: s.wallMs, usage: s.usage, tokens: s.tokens, parsed: s.parsed })),
    parsed: { claims: aggregated, briefing: samples[0]?.parsed?.briefing || '' },
  };
  fs.writeFileSync(f, JSON.stringify(out, null, 2));
  console.log(`finalized ${t.id} r${r}: samples=${samples.length} tokens=${totalTokens}/${budgetTarget} ratio=${out.budgetRatio} claims=${aggregated.length}`);
}
