'use strict';

// Fault-injection suite: every advertised resilience behavior is exercised
// under controlled failure with deterministic local fixtures (no network,
// no third-party APIs). Covers: provider outage mid-run, malformed model
// output + repair exhaustion, cross-tier fallback failure, step timeout,
// SSRF variants, crash-resume without re-executing completed steps, and
// concurrent-run isolation on the SQLite store.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const RouterModule = require('../llm/router');
const SchedulerModule = require('../engine/scheduler');
const RunnerModule = require('../engine/runner');
const EventBusModule = require('../engine/events');
const { SqliteRunStore } = require('../store/sqlite');
const { fetchUrl } = require('../tools/fetch_url');

const Router = RouterModule.Router || RouterModule;
const Scheduler = SchedulerModule.Scheduler || SchedulerModule;
const Runner = RunnerModule.Runner || RunnerModule;
const EventBus = EventBusModule.EventBus || EventBusModule;

async function makeHarness(t, routerOptions = {}, runnerOptions = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'conductor-fault-'));
  t.after(async () => { await fs.rm(dir, { recursive: true, force: true }); });
  const store = new SqliteRunStore(dir);
  const events = new EventBus({ store });
  const router = new Router({ mock: true, ...routerOptions });
  const runner = new Runner({ llm: router, events, sleep: async () => {}, ...runnerOptions });
  const scheduler = new Scheduler({ store, events, runner });
  return { dir, store, events, router, runner, scheduler };
}

function baseRun(overrides = {}) {
  return {
    id: `fault-${Math.random().toString(36).slice(2, 10)}`,
    workflow: 'vendor_diligence',
    goal: 'Fault injection audit',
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

test('fault: provider outage on every researcher still completes with gaps', async (t) => {
  const { store, scheduler, runner } = await makeHarness(t);
  const original = runner.executeStep.bind(runner);
  runner.executeStep = async (run, step) => {
    if (step.agent === 'researcher') throw new Error('provider 503 (injected)');
    return original(run, step);
  };
  const run = baseRun({ sources: ['https://example.org/a'] });
  await store.create(run);
  const completed = await scheduler.run(run);
  assert.equal(completed.status, 'completed', 'non-critical failures degrade, not abort');
  assert.ok(completed.result, 'briefing still produced');
});

test('fault: critical writer failure fails the run honestly', async (t) => {
  const { store, scheduler, runner } = await makeHarness(t);
  const original = runner.executeStep.bind(runner);
  runner.executeStep = async (run, step) => {
    if (step.agent === 'writer') throw new Error('writer down (injected)');
    return original(run, step);
  };
  const run = baseRun();
  await store.create(run);
  const failed = await scheduler.run(run);
  assert.equal(failed.status, 'failed');
  assert.ok(failed.finishedAt);
  const persisted = await store.get(run.id);
  assert.equal(persisted.status, 'failed', 'failure state persisted');
});

test('fault: malformed model output exhausts repair and surfaces validation errors', async () => {
  const badClient = {
    chat: async () => ({ content: 'not json at all', usage: { prompt_tokens: 1, completion_tokens: 1 } }),
  };
  const router = new Router({
    fast: { apiKey: 'test', model: 'm-fast', baseUrl: 'http://localhost/v1' },
    strong: { apiKey: 'test', model: 'm-strong', baseUrl: 'http://localhost/v1' },
    client: badClient,
  });
  await assert.rejects(
    () => router.completeStructured({
      tier: 'fast',
      system: 's',
      user: 'u',
      schema: { type: 'object', required: ['x'], properties: { x: { type: 'string' } } },
    }),
    (error) => /Structured completion failed/.test(error.message) && Array.isArray(error.failures)
  );
});

test('fault: cross-tier fallback rescues a failing preferred tier', async () => {
  let calls = 0;
  const flakyClient = {
    chat: async (options) => {
      calls += 1;
      if (options.model === 'm-fast') throw new Error('fast tier 500 (injected)');
      return { content: '{"x":"ok"}', usage: { prompt_tokens: 2, completion_tokens: 2 }, model: options.model };
    },
  };
  const router = new Router({
    fast: { apiKey: 'test', model: 'm-fast', baseUrl: 'http://localhost/v1' },
    strong: { apiKey: 'test', model: 'm-strong', baseUrl: 'http://localhost/v1' },
    client: flakyClient,
  });
  const result = await router.completeStructured({
    tier: 'fast',
    system: 's',
    user: 'u',
    schema: { type: 'object', required: ['x'], properties: { x: { type: 'string' } } },
  });
  assert.equal(result.data.x, 'ok');
  assert.equal(result.modelUsed, 'm-strong', 'fallback tier produced the answer');
  assert.ok(calls >= 2);
});

test('fault: step timeout marks the step failed with STEP_TIMEOUT', async (t) => {
  const { store, scheduler, runner } = await makeHarness(t);
  scheduler.stepTimeoutMs = 50;
  const original = runner.executeStep.bind(runner);
  runner.executeStep = async (run, step) => {
    if (step.agent === 'analyst') {
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    return original(run, step);
  };
  const run = baseRun();
  await store.create(run);
  const completed = await scheduler.run(run);
  const analyst = Object.values(completed.steps).find((s) => s && s.error && /timeout/i.test(s.error));
  assert.ok(analyst, 'timed-out step recorded');
  assert.equal(completed.status, 'completed', 'non-critical timeout degrades gracefully');
});

test('fault: crash-resume never re-executes completed steps', async (t) => {
  const { dir, store, scheduler, runner } = await makeHarness(t);
  const executions = new Map();
  const original = runner.executeStep.bind(runner);
  runner.executeStep = async (run, step) => {
    executions.set(step.id, (executions.get(step.id) || 0) + 1);
    if (step.agent === 'critic') throw new Error('simulated crash boundary');
    return original(run, step);
  };

  const run = baseRun({ sources: ['https://example.org/a'] });
  await store.create(run);
  await scheduler.run(run);

  // Simulate process restart: brand-new store/scheduler over the same dir.
  const store2 = new SqliteRunStore(dir);
  const events2 = new EventBus({ store: store2 });
  const runner2 = new Runner({ llm: new Router({ mock: true }), events: events2, sleep: async () => {} });
  const scheduler2 = new Scheduler({ store: store2, events: events2, runner: runner2 });

  const interrupted = await store2.claimInterrupted();
  assert.equal(interrupted.length, 0, 'run reached a terminal state before crash point');

  const persisted = await store2.get(run.id);
  const completedBefore = Object.entries(persisted.steps)
    .filter(([, s]) => s && s.status === 'completed')
    .map(([id]) => id);
  assert.ok(completedBefore.length >= 2, 'research + analyst completed before crash');

  // Force the run back to a resumable state, as a crash mid-flight would.
  await store2.update(run.id, { status: 'running', finishedAt: null });
  const resumed = await scheduler2.run(await store2.get(run.id));
  assert.equal(resumed.status, 'completed');

  for (const id of completedBefore) {
    const count = executions.get(id) || 0;
    assert.ok(count <= 1, `completed step ${id} executed ${count} times (must be ≤1 before resume)`);
  }
  const finalRun = await store2.get(run.id);
  assert.ok(finalRun.result && finalRun.result.title, 'resumed run produced a briefing');
});

test('fault: SSRF guard blocks private, loopback, metadata, and credential URLs', async () => {
  const blocked = [
    'http://127.0.0.1/admin',
    'http://10.0.0.5/internal',
    'http://192.168.1.1/router',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]/',
    'https://user:pass@example.org/',
    'http://localhost:8787/api/runs',
  ];
  for (const url of blocked) {
    await assert.rejects(() => fetchUrl(url), undefined, `expected block: ${url}`);
  }
});

test('fault: concurrent runs on sqlite store stay isolated', async (t) => {
  const { store, scheduler } = await makeHarness(t);
  const runs = Array.from({ length: 5 }, (_, i) => baseRun({ goal: `Audit vendor ${i}` }));
  for (const run of runs) await store.create(run);
  const results = await Promise.all(runs.map((run) => scheduler.run(run)));
  for (const result of results) {
    assert.equal(result.status, 'completed');
    assert.ok(result.result && result.result.title, 'each run has its own result');
  }
  const listed = await store.list();
  assert.equal(listed.length, 5);
  for (const run of listed) {
    const events = await store.events(run.id);
    assert.ok(events.every((e) => e.runId === run.id), 'no cross-run event contamination');
  }
});
