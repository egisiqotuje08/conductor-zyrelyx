// tools/bench-concurrency.mjs — concurrent-run scaling benchmark.
//
// Runs N demo-mode (mock LLM, canned fetch) fast_audit runs concurrently
// against one SQLite store and measures wall time + persisted event
// throughput. This isolates the engine/store scaling path (scheduler,
// persist-before-notify event log, SQLite writer) from provider latency,
// which is the part the Postgres/replica migration in SCALING.md changes.
//
// Usage: node tools/bench-concurrency.mjs [--levels 1,4,8,16]
// Output: bench/concurrency-results.json + a Markdown summary on stdout.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = path.join(import.meta.dirname, '..');

const { createStore } = require('../store');
const { EventBus } = require('../engine/events');
const { Scheduler } = require('../engine/scheduler');
const { Runner } = require('../engine/runner');
const { Router } = require('../llm/router');

const PAGE = 'Acme Pro costs $20 per month. Acme offers a 99.9% uptime SLA on paid plans. Acme is SOC 2 Type II certified. Acme status lists all systems operational.';
const fetchUrl = async (url) => ({ url, finalUrl: url, status: 200, title: 'Acme', text: PAGE });

function makeRun(i) {
  return {
    id: `conc-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 8)}`,
    workflow: 'fast_audit',
    goal: `Concurrent fast audit #${i}`,
    sources: ['https://example.org/pricing', 'https://example.org/status'],
    autoApprove: true,
    status: 'pending',
    createdAt: new Date().toISOString(),
    plan: null,
    steps: {},
    usage: { promptTokens: 0, completionTokens: 0, costUsd: 0 },
    result: null,
    checkpointResolved: false,
    events: [],
  };
}

async function runLevel(n) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conductor-conc-'));
  const store = createStore({ backend: 'sqlite', dir });
  const events = new EventBus({ store });
  const router = new Router({ mock: true });
  const runner = new Runner({ llm: router, events, fetchUrl });
  const scheduler = new Scheduler({ store, events, runner });

  const runs = Array.from({ length: n }, (_, i) => makeRun(i));
  for (const run of runs) await store.create(run);

  const started = performance.now();
  const settled = await Promise.allSettled(runs.map((run) => scheduler.run(run)));
  const wallMs = performance.now() - started;

  let completed = 0;
  let totalEvents = 0;
  let crossContamination = 0;
  for (let i = 0; i < runs.length; i += 1) {
    const persisted = await store.get(runs[i].id);
    if (persisted && persisted.status === 'completed') completed += 1;
    const evs = await store.events(runs[i].id);
    totalEvents += evs.length;
    for (const ev of evs) {
      const blob = JSON.stringify(ev);
      for (let j = 0; j < runs.length; j += 1) {
        if (j !== i && blob.includes(runs[j].id)) crossContamination += 1;
      }
    }
  }
  const failures = settled.filter((s) => s.status === 'rejected').length;
  if (typeof store.close === 'function') await store.close();
  fs.rmSync(dir, { recursive: true, force: true });

  return {
    concurrentRuns: n,
    completed,
    failures,
    wallMs: Math.round(wallMs),
    wallSec: Number((wallMs / 1000).toFixed(2)),
    runsPerSec: Number((completed / (wallMs / 1000)).toFixed(2)),
    totalEvents,
    eventsPerSec: Number((totalEvents / (wallMs / 1000)).toFixed(1)),
    crossRunEventContamination: crossContamination,
  };
}

const levelsArg = (process.argv.find((a) => a.startsWith('--levels=')) || '--levels=1,4,8,16').split('=')[1];
const levels = levelsArg.split(',').map(Number).filter((n) => n > 0);

const rows = [];
for (const n of levels) {
  const row = await runLevel(n);
  rows.push(row);
  console.log(`N=${n}: ${row.completed}/${n} completed in ${row.wallSec}s, ${row.totalEvents} events (${row.eventsPerSec} ev/s), contamination=${row.crossRunEventContamination}`);
}

const base = rows[0];
for (const row of rows) {
  row.speedupVsSingle = base && base.wallMs ? Number(((row.concurrentRuns * base.wallMs) / row.wallMs).toFixed(2)) : null;
}

const payload = {
  generatedAt: new Date().toISOString(),
  method: 'Demo-mode fast_audit runs (mock LLM, canned fetch) executed concurrently against one SQLite RunStore (WAL, synchronous=FULL) via Scheduler+Runner+EventBus. Measures engine/store scaling (persist-before-notify event log, single-writer SQLite) isolated from provider latency. Cross-run contamination = events of one run containing another run id.',
  host: { platform: os.platform(), arch: os.arch(), cpus: os.cpus().length, node: process.version },
  rows,
};
fs.writeFileSync(path.join(root, 'bench', 'concurrency-results.json'), `${JSON.stringify(payload, null, 2)}\n`);

console.log('\n| Concurrent runs | Completed | Wall (s) | Runs/s | Events | Events/s | Speedup vs serial | Cross-run contamination |');
console.log('|---|---|---|---|---|---|---|---|');
for (const r of rows) {
  console.log(`| ${r.concurrentRuns} | ${r.completed}/${r.concurrentRuns} | ${r.wallSec} | ${r.runsPerSec} | ${r.totalEvents} | ${r.eventsPerSec} | ${r.speedupVsSingle}× | ${r.crossRunEventContamination} |`);
}
console.log('\nWrote bench/concurrency-results.json');
