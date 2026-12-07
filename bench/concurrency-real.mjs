// R6.3 real-provider concurrency evidence: 4 concurrent fast_audit runs
// against the live deployment (real LLM provider + real fetch), sources
// from the held-out R6 vendor tasks. Measures per-run wall time, event
// isolation (every event carries its own runId; result citations stay on
// the run's own sources), and token usage. Run on the deployment host:
//   CONDUCTOR_BASE=http://127.0.0.1:8795 node bench/concurrency-real.mjs
import fs from 'node:fs';
import path from 'node:path';
const BASE = process.env.CONDUCTOR_BASE || 'http://127.0.0.1:8795';
const benchDir = import.meta.dirname;
const tasks = JSON.parse(fs.readFileSync(path.join(benchDir, 'heldout/tasks-heldout-r6.json'), 'utf8'));
async function j(method, p, body) {
  const res = await fetch(`${BASE}${p}`, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(60000) });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 300) }; }
  if (!res.ok) throw new Error(`${method} ${p} HTTP ${res.status}: ${text.slice(0, 200)}`);
  return data;
}
async function runOne(task) {
  const sources = task.urls.slice(0, 2);
  const t0 = Date.now();
  const created = await j('POST', '/api/runs', { workflow: 'fast_audit', goal: `Fast audit of ${task.vendor}: pricing, SLA/uptime, security/compliance and status facts from the supplied pages.`, sources, autoApprove: true });
  const runId = created.runId || created.id || created.run?.id;
  let run = created.run || created;
  const deadline = Date.now() + 900000;
  while (!['completed', 'failed', 'degraded'].includes(run.status) && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 5000));
    const got = await j('GET', `/api/runs/${runId}`);
    run = got.run || got;
    if (run.status === 'awaiting_checkpoint') await j('POST', `/api/runs/${runId}/checkpoint`, { action: 'approve' });
  }
  const wallSec = Math.round((Date.now() - t0) / 100) / 10;
  const events = run.events || [];
  const foreign = events.filter((e) => e.runId && e.runId !== runId).length;
  const ownHosts = new Set(sources.map((u) => new URL(u).hostname.replace(/^www\./, '')));
  const citedHosts = new Set();
  const collect = (v) => { if (typeof v === 'string') { const m = v.match(/https?:\/\/[^\s"')]+/g) || []; for (const u of m) { try { citedHosts.add(new URL(u).hostname.replace(/^www\./, '')); } catch {} } } else if (Array.isArray(v)) v.forEach(collect); else if (v && typeof v === 'object') Object.values(v).forEach(collect); };
  collect(run.result || {});
  const foreignHosts = [...citedHosts].filter((h) => ![...ownHosts].some((o) => h === o || h.endsWith(`.${o}`) || o.endsWith(`.${h}`)));
  const usage = run.usage || {};
  const tokens = (usage.promptTokens || usage.prompt_tokens || 0) + (usage.completionTokens || usage.completion_tokens || 0) || null;
  return { task: task.id, runId, workflow: 'fast_audit', sources, wallSec, status: run.status, events: events.length, tokens, contamination: foreign === 0 && foreignHosts.length === 0 ? 'none' : `foreignEvents=${foreign} foreignHosts=${foreignHosts.join(',')}`, foreignEvents: foreign, foreignHosts };
}
const t0 = Date.now();
const runs = await Promise.all(tasks.map(runOne));
const totalWallSec = Math.round((Date.now() - t0) / 100) / 10;
const out = {
  generatedAt: new Date().toISOString(),
  method: `Real-provider concurrency (R6.3): 4 fast_audit runs launched concurrently against the live deployment at ${BASE} (real LLM provider tiers + real page fetch, no demo/mock mode), one per held-out R6 vendor (Fly.io, Neon, PlanetScale, Render), each scoped to that vendor's pricing + security URLs from bench/heldout/tasks-heldout-r6.json. Per-run wall time, terminal status, persisted event count, provider token usage, and contamination checks (events carrying a foreign runId; result citations pointing at another run's source hosts) are reported per run.`,
  base: BASE, concurrentRuns: runs.length, totalWallSec,
  sumOfWallsSec: Math.round(runs.reduce((n, r) => n + r.wallSec, 0) * 10) / 10,
  runs,
};
fs.writeFileSync(path.join(benchDir, 'concurrency-real-results.json'), JSON.stringify(out, null, 2));
console.log('CONCURRENCY-REAL-DONE', JSON.stringify(runs.map((r) => `${r.task}:${r.status}:${r.wallSec}s:tok=${r.tokens}:cont=${r.contamination}`)));
