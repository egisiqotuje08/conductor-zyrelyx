// Rebuild bench/raw-r62/index.json from the raw files actually present.
// Conductor raws: bench/raw-r62/. Baseline raws: reused bench/raw-r6/.
// Needed after interrupted run.mjs invocations (service restarts, tunnel
// outage reruns) left index.json holding only the last partial batch.
// Entries mirror run.mjs: { task, rep, conductorRunId, conductorWallMs,
// baselineWallMs } — baselineWallMs from the round-2 baseline raw files
// (baseline outputs unchanged in round 3; BENCH_SKIP_BASELINE=1).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const benchDir = path.dirname(fileURLToPath(import.meta.url));
const rawDir = path.join(benchDir, 'raw-r62');
const tasksRaw = JSON.parse(fs.readFileSync(path.join(benchDir, 'tasks.json'), 'utf8'));
const tasks = Array.isArray(tasksRaw) ? tasksRaw : tasksRaw.tasks;

const entries = [];
for (const task of tasks) {
  for (let rep = 1; rep <= 2; rep += 1) {
    const cPath = path.join(rawDir, `${task.id}-conductor-r${rep}.json`);
    if (!fs.existsSync(cPath)) throw new Error(`missing conductor raw: ${cPath}`);
    const conductor = JSON.parse(fs.readFileSync(cPath, 'utf8'));
    // R6.2: baseline raws are reused from the R6 round (not rerun).
    const bPath = path.join(benchDir, 'raw-r6', `${task.id}-baseline-r${rep}.json`);
    const baseline = fs.existsSync(bPath) ? JSON.parse(fs.readFileSync(bPath, 'utf8')) : null;
    entries.push({
      task: task.id,
      rep,
      conductorRunId: conductor.run?.id || null,
      conductorWallMs: conductor.wallMs,
      baselineWallMs: baseline?.wallMs || 0,
      conductorStatus: conductor.run?.status || null,
    });
  }
}
fs.writeFileSync(path.join(rawDir, 'index.json'), JSON.stringify(entries, null, 2));
console.log(`index rebuilt: ${entries.length} entries`);
for (const e of entries) console.log(e.task, e.rep, e.conductorStatus, Math.round(e.conductorWallMs / 1000) + 's');
