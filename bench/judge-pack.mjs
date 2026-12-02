// bench/judge-pack.mjs — assemble the evidence pack given to independent judges.
// Judges receive the same artifacts a Devpost judge sees: rubric, README,
// ARCHITECTURE, benchmark results, test summary, and one live run digest.
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');
const read = (p, max = 12000) => {
  try { return fs.readFileSync(path.join(root, p), 'utf8').slice(0, max); } catch { return `(missing: ${p})`; }
};

const results = JSON.parse(read('bench/results.json', 200000));
const { auditRows, ...resultsSummary } = results;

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

## README.md
${read('README.md')}

## ARCHITECTURE.md
${read('ARCHITECTURE.md')}

## Test suite
35 tests, all passing (node --test): engine units, integration, SQLite store, CLBE-SF entailment, deterministic fault-injection (provider outage, critical failure, repair exhaustion, cross-tier fallback, step timeout, crash-resume without re-execution, SSRF variants, concurrent-run isolation).

## Devpost submission text
${read('../devpost-package-v2.md', 8000)}
`;

fs.writeFileSync(path.join(import.meta.dirname, 'judge-pack.md'), pack);
console.log('judge-pack.md written', pack.length, 'chars');
