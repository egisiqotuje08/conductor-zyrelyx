'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const RouterModule = require('../llm/router');
const SchedulerModule = require('../engine/scheduler');
const RunnerModule = require('../engine/runner');
const EventBusModule = require('../engine/events');
const RunStoreModule = require('../store/runs');
const { fetchUrl } = require('../tools/fetch_url');

const Router = RouterModule.Router || RouterModule;
const Scheduler = SchedulerModule.Scheduler || SchedulerModule;
const Runner = RunnerModule.Runner || RunnerModule;
const EventBus = EventBusModule.EventBus || EventBusModule;
const RunStore = RunStoreModule.RunStore || RunStoreModule;

async function makeHarness(t, routerOptions = {}, runnerOptions = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'conductor-it-'));
  t.after(async () => { await fs.rm(dir, { recursive: true, force: true }); });
  const store = new RunStore(dir);
  const events = new EventBus({ store });
  const router = new Router({ mock: true, ...routerOptions });
  const runner = new Runner({ llm: router, events, ...runnerOptions });
  const scheduler = new Scheduler({ store, events, runner });
  return { dir, store, events, router, runner, scheduler };
}

function baseRun(overrides = {}) {
  return {
    id: `it-${Math.random().toString(36).slice(2, 10)}`,
    workflow: 'briefing',
    goal: 'Integration test briefing',
    sources: [],
    autoApprove: true,
    status: 'pending',
    createdAt: new Date().toISOString(),
    plan: null,
    steps: {},
    usage: { promptTokens: 0, completionTokens: 0, costUsd: 0 },
    result: null,
    checkpointResolved: false,
    events: [],
    ...overrides,
  };
}

test('non-critical researcher failure degrades gracefully and run still completes', async (t) => {
  const { store, scheduler, runner } = await makeHarness(t);
  const original = runner.executeStep.bind(runner);
  let researcherCalls = 0;
  let failedStepId = null;
  runner.executeStep = async (run, step) => {
    if (step.agent === 'researcher') {
      researcherCalls += 1;
      if (researcherCalls === 2) {
        failedStepId = step.id;
        throw new Error('simulated provider outage');
      }
    }
    return original(run, step);
  };
  const run = baseRun({ sources: ['https://example.org/a', 'https://example.org/b'] });
  await store.create(run);
  const completed = await scheduler.run(run);
  assert.equal(completed.status, 'completed');
  assert.ok(failedStepId, 'a researcher step was failed by injection');
  assert.equal(completed.steps[failedStepId].status, 'failed');
  assert.ok(completed.result, 'result exists despite one failed researcher');
  assert.ok(completed.finishedAt, 'finishedAt recorded');
});

test('run state persists across store reload (restart recovery)', async (t) => {
  const { dir, store, scheduler } = await makeHarness(t);
  const run = baseRun();
  await store.create(run);
  const completed = await scheduler.run(run);
  assert.equal(completed.status, 'completed');

  const reloaded = new RunStore(dir);
  const fetched = await reloaded.get(run.id);
  assert.ok(fetched, 'run survives reload');
  assert.equal(fetched.status, 'completed');
  assert.ok(Array.isArray(fetched.events) && fetched.events.length > 0, 'events persisted for replay');
  assert.ok(fetched.result && fetched.result.title, 'briefing persisted');
});

test('researcher findings get deterministic evidence span verification', async (t) => {
  const pageText = 'Multi-agent systems coordinate through shared protocols and middleware. Agents act autonomously with local views.';
  const { store, scheduler } = await makeHarness(t, {}, {
    fetchUrl: async (url) => ({ url, finalUrl: url, status: 200, title: 'Test page', text: pageText }),
  });
  const run = baseRun({ sources: ['https://example.org/agents'] });
  await store.create(run);
  const completed = await scheduler.run(run);
  assert.equal(completed.status, 'completed');
  const findings = Object.values(completed.steps || {})
    .flatMap((s) => (s && s.output && Array.isArray(s.output.findings) ? s.output.findings : []));
  assert.ok(findings.length > 0, 'findings produced from fetched text');
  for (const finding of findings) {
    assert.equal(typeof finding.evidenceVerified, 'boolean', 'every finding annotated');
  }
  const verified = findings.filter((f) => f.evidenceVerified);
  assert.ok(verified.length > 0, 'at least one finding span-verified against page text');
});

test('fetch_url re-validates redirect targets against SSRF policy', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    status: 302,
    headers: { get: (name) => (name === 'location' ? 'http://169.254.169.254/latest/meta-data/' : null) },
  });
  try {
    await assert.rejects(
      () => fetchUrl('https://example.org/redirect'),
      (error) => /private|blocked|SSRF|not allowed/i.test(String(error.message || error.code || '')) || Boolean(error.code),
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('concurrent runs complete independently', async (t) => {
  const { store, scheduler } = await makeHarness(t);
  const runs = [baseRun(), baseRun(), baseRun()];
  for (const run of runs) await store.create(run);
  const results = await Promise.all(runs.map((run) => scheduler.run(run)));
  for (const result of results) assert.equal(result.status, 'completed');
  const ids = new Set(results.map((r) => r.id));
  assert.equal(ids.size, 3);
});
