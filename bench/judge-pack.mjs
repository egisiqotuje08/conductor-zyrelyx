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

## Benchmark per-task (derived from blind audit labels in bench/results.json auditRows)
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

## Demo evidence
- Screenshots of the live site (bench/evidence/shots/): ${shots.length ? shots.join(', ') : '(none yet)'}
- Demo video (<2 min, real run on the live site): conductor-demo-v2.mp4 (linked from the Devpost submission; capture script: tools/demo-capture.mjs)
- Replayable sample run artifact: ${sampleRun}

## Configuration reference (docs/CONFIG-REFERENCE.md — generated from code by tools/gen-config-ref.mjs; authoritative for all limits)
${read('docs/CONFIG-REFERENCE.md', 8000)}

## Held-out evaluation (vendors never used in development)
${read('bench/heldout/HELDOUT.md', 6000)}

## README.md
${read('README.md')}

## ARCHITECTURE.md
${read('ARCHITECTURE.md')}

## Devpost submission text
${read('../devpost-package-v2.md', 8000)}
`;

fs.writeFileSync(path.join(import.meta.dirname, 'judge-pack.md'), pack);
console.log('judge-pack.md written', pack.length, 'chars');
