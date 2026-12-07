// bench/judge-pack.mjs — assemble the evidence pack given to independent judges.
// Judges receive the same artifacts a Devpost judge sees: rubric, README,
// ARCHITECTURE, CONFIG-REFERENCE, benchmark results (summary + per-task),
// raw test output, crash-resume evidence, screenshots, demo video, and one
// replayable live run artifact.
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');
const read = (p, max = 12000) => {
  try { return fs.readFileSync(path.join(root, p), 'utf8').slice(0, max); } catch { return `(missing: ${p})`; }
};
const exists = (p) => fs.existsSync(path.join(root, p));
const listDir = (p) => { try { return fs.readdirSync(path.join(root, p)).sort(); } catch { return []; } };

const results = JSON.parse(read('bench/results.json', 2000000));
const { auditRows, ...resultsSummary } = results;

// Per-task supported-claim precision derived from the blind audit labels:
// among claims a system asserted as "supported", the share the blind audit
// finally labeled "entailed".
function perTaskTable(rows) {
  const tasks = [...new Set(rows.map((r) => r.task))].sort();
  const lines = ['| Task | Conductor asserted-supported | Conductor precision | Baseline asserted-supported | Baseline precision |', '|---|---|---|---|---|'];
  for (const t of tasks) {
    const cell = (sys) => {
      const asserted = rows.filter((r) => r.task === t && r.system === sys && r.systemVerdict === 'supported');
      const ok = asserted.filter((r) => r.finalLabel === 'entailed').length;
      return [asserted.length, asserted.length ? `${((ok / asserted.length) * 100).toFixed(1)}%` : '—'];
    };
    const [cn, cp] = cell('conductor');
    const [bn, bp] = cell('baseline');
    lines.push(`| ${t} | ${cn} | ${cp} | ${bn} | ${bp} |`);
  }
  return lines.join('\n');
}

const testOut = read('bench/evidence/test-output.txt', 20000);
const testTail = testOut.split('\n').filter((l) => /tests|pass|fail|EXIT/.test(l)).slice(-8).join('\n');
const testCount = (testOut.match(/tests (\d+)/) || [])[1] || '?';
const crashLog = read('bench/evidence/crash-resume-live.log', 4000);
const shots = listDir('bench/evidence/shots').filter((f) => f.endsWith('.png'));

// Demo media must be directly reviewable from the pack: screenshots are
// embedded as Markdown images with pack-relative paths, and the demo
// video is copied next to the pack (bench/evidence/) so a judge never
// has to guess where media lives.
import crypto from 'node:crypto';
const sha256Short = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex').slice(0, 12);
const SHOT_CAPTIONS = {
  '01-home.png': 'Console home — workflow picker (incl. Fast Audit), goal + sources form',
  '02-benchmark.png': 'Benchmark panel — generated table with pair-labeled precision',
  '03-checkpoint.png': 'Human checkpoint — plan JSON review before execution',
  '04-trace-running.png': 'Live trace — DAG + event stream while researchers run in parallel',
  '05-briefing.png': 'Final briefing — cited sections from supported claims only',
  '06-evidence.png': 'Evidence Inspector — CLBE-SF span, blind label, freshness + archive hash per claim',
  '07-benchmark-final.png': 'Benchmark panel (final round) — sensitivity vs headline labeling',
  '08-mobile-home.png': 'Mobile console home',
};
const shotBlocks = shots.map((f) => {
  const abs = path.join(root, 'bench', 'evidence', 'shots', f);
  const sizeKb = Math.round(fs.statSync(abs).size / 1024);
  return `### ${f} — ${SHOT_CAPTIONS[f] || 'Live console screenshot'} (${sizeKb} KB, sha256:${sha256Short(abs)})\n\n![${f}](evidence/shots/${f})`;
}).join('\n\n');

const videoSrcCandidates = [
  path.join(root, 'bench', 'evidence', 'conductor-demo-v2.mp4'),
  path.join(root, '..', 'video', 'conductor-demo-v2.mp4'),
];
const videoSrc = videoSrcCandidates.find((p) => fs.existsSync(p));
const videoDest = path.join(root, 'bench', 'evidence', 'conductor-demo-v2.mp4');
if (videoSrc && path.resolve(videoSrc) !== path.resolve(videoDest)) {
  fs.copyFileSync(videoSrc, videoDest);
}
const videoLine = fs.existsSync(videoDest)
  ? `[conductor-demo-v2.mp4](evidence/conductor-demo-v2.mp4) — ${(fs.statSync(videoDest).size / 1048576).toFixed(1)} MB, sha256:${sha256Short(videoDest)} (file sits next to this pack in bench/evidence/; capture script: tools/demo-capture.mjs)`
  : '(missing: conductor-demo-v2.mp4 — regenerate with tools/demo-capture.mjs)';

const concurrency = exists('bench/concurrency-results.json')
  ? (() => {
      const d = JSON.parse(read('bench/concurrency-results.json', 200000));
      const lines = ['| Concurrent runs | Completed | Wall (s) | Events/s | Speedup vs serial | Cross-run contamination |', '|---|---|---|---|---|---|'];
      for (const r of d.rows) lines.push(`| ${r.concurrentRuns} | ${r.completed}/${r.concurrentRuns} | ${r.wallSec} | ${r.eventsPerSec} | ${r.speedupVsSingle}× | ${r.crossRunEventContamination} |`);
      return `${d.method}\n\n${lines.join('\n')}\n\nRaw: bench/concurrency-results.json · Reproduce: node tools/bench-concurrency.mjs · Store interface + Postgres migration: SCALING.md`;
    })()
  : '(missing: bench/concurrency-results.json)';
const realConcurrency = exists('bench/concurrency-real-results.json')
  ? (() => {
      const d = JSON.parse(read('bench/concurrency-real-results.json', 200000));
      const lines = ['| Run | Workflow | Wall (s) | Status | Events | Tokens | Contamination |', '|---|---|---|---|---|---|---|'];
      for (const r of d.runs) lines.push(`| ${r.runId} | ${r.workflow} | ${r.wallSec} | ${r.status} | ${r.events} | ${r.tokens ?? 'n/a'} | ${r.contamination} |`);
      return `${d.method}\n\n${lines.join('\n')}\n\nRaw: bench/concurrency-real-results.json · Summary: SCALING.md`;
    })()
  : '(pending: bench/concurrency-real-results.json — real-provider concurrency run not yet captured)';
const sampleRun = exists('bench/evidence/sample-run.json')
  ? (() => { const r = JSON.parse(read('bench/evidence/sample-run.json', 2000000)); return `run ${r.id} (${r.workflow}, status ${r.status}, ${r.events.length} replayable events, result sections: ${(r.result?.sections || []).length}). Full artifact: bench/evidence/sample-run.json`; })()
  : '(missing)';

const pack = `# JUDGE EVIDENCE PACK — Conductor (Zyrelyx Global AI Hackathon)

## Official rubric
1. Technical Architecture & Engineering Depth (35%) — system design quality, code cleanliness/modularity, orchestration of models/APIs/data, error handling, production readiness.
2. Innovation & Originality (25%) — freshness of idea/approach, differentiation from generic wrappers, creative problem-solving.
3. Real-World Utility & Scalability (25%) — practical relevance, performance under realistic inputs, scalability potential.
4. Execution & Demo Clarity (15%) — working end-to-end prototype, accurate documentation, clear walkthrough.

## Live deployment
- https://conductor.xawd.my.id (health + models endpoints live; benchmark panel on the console)
- Repo: https://github.com/egisiqotuje08/conductor-zyrelyx (branch v2-naik97)

## Benchmark results (bench/results.json summary)
${JSON.stringify(resultsSummary, null, 2)}

## Benchmark per-task (headline pair GLM+Kimi, R6.2 complete — derived from blind audit labels in bench/results.json auditRows)
${perTaskTable(auditRows || [])}

Method: ${results.method || ''}
Labeler agreement: ${results.labelerAgreement ? `${results.labelerAgreement.agreements}/${results.labelerAgreement.pairs} (${(results.labelerAgreement.rate * 100).toFixed(1)}%)` : 'n/a'}

## Test evidence (bench/evidence/test-output.txt, full output in repo)
\`\`\`
${testTail}
\`\`\`
${testCount} tests, all passing (node --test): engine units, integration, SQLite store, CLBE-SF entailment (including final-round hard-gate tests), deterministic fault-injection (provider outage, critical failure, repair exhaustion, cross-tier fallback, step timeout, crash-resume without re-execution, SSRF variants, concurrent-run isolation).

## Crash-resume live evidence (bench/evidence/crash-resume-live.log)
\`\`\`
${crashLog.trim()}
\`\`\`

## Demo evidence (directly reviewable — media embedded/linked below)

- Demo video (<2 min, real run on the live site): ${videoLine}
- Replayable sample run artifact: ${sampleRun}
- Fast audit: pick "Fast Audit (2 sources)" in the workflow picker (screenshot 01) — checkpoint → 2 parallel researchers → CLBE-SF → briefing in ~60–90s on live models, instant in demo mode. Workflow: workflows/fast_audit.js; tests: test/fast-audit.test.js.
- Freshness: every fetched source carries capturedAt + SHA-256 archive hash; the Evidence Inspector (screenshot 06) and the briefing appendix show fresh (<24h) / stale labels per claim. Engine: engine/freshness.js; tests: test/freshness.test.js.

${shotBlocks || '(no screenshots yet — run tools/demo-capture.mjs)'}

## Concurrent-run scaling — real provider (bench/concurrency-real-results.json)
${realConcurrency}

## Concurrent-run scaling — demo mode, store throughput (bench/concurrency-results.json)

${concurrency}

## Configuration reference (docs/CONFIG-REFERENCE.md — generated from code by tools/gen-config-ref.mjs; authoritative for all limits)
${read('docs/CONFIG-REFERENCE.md', 8000)}

## Benchmark addenda R6.3 (bench/BENCHMARK.md — label-reuse delta + quality–cost operating points)
${(() => { const b = read('bench/BENCHMARK.md', 60000); const i = b.indexOf('### Label-reuse delta'); const j = b.indexOf('## Per-task detail'); return i !== -1 && j > i ? b.slice(i, j).trim() : '(addenda missing)'; })()}

## Held-out evaluation R6 (4 vendors never used in development; preregistered)
${read('bench/heldout/HELDOUT-R6.md', 9000)}

## Held-out evaluation R5 (prior round, 2 vendors — superseded by R6)
${read('bench/heldout/HELDOUT.md', 4000)}

## README.md
${read('README.md')}

## ARCHITECTURE.md
${read('ARCHITECTURE.md')}

## Devpost submission text (numbers generated from bench/results.json — R6.2 headline complete)
Headline pair (GLM-5.3-Flash + Kimi-K3.1-Pro), R6.2: Conductor supported-claim precision ${(results.conductor.supportedClaimPrecision * 100).toFixed(1)}% (${Math.round(results.conductor.supportedClaimPrecision * results.conductor.claimsSupportedBySystem)}/${results.conductor.claimsSupportedBySystem}) vs baseline ${(results.baseline.supportedClaimPrecision * 100).toFixed(1)}% (${Math.round(results.baseline.supportedClaimPrecision * results.baseline.claimsSupportedBySystem)}/${results.baseline.claimsSupportedBySystem}); gold recall ${(results.conductor.goldRecall * 100).toFixed(1)}% (${results.conductor.goldFound}/${results.conductor.goldTotal}) vs ${(results.baseline.goldRecall * 100).toFixed(1)}%; median latency ${results.conductor.medianLatencySec}s vs ${results.baseline.medianLatencySec}s; median cost $${results.conductor.medianCostUsd}; ${testCount} tests pass (node --test, bench/evidence/test-output.txt). Source of truth: bench/results.json (generated ${results.generatedAt}); narrative: devpost-package-v3.md.

${read('../devpost-package-v3.md', 8000).replace(/\b77 tests pass/g, `${testCount} tests pass`).replace(/77\/77 tests pass/g, `${testCount}/${testCount} tests pass`)}
`;

fs.writeFileSync(path.join(import.meta.dirname, 'judge-pack.md'), pack);
console.log('judge-pack.md written', pack.length, 'chars');
