'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const workflows = require('../workflows');
const fastAudit = require('../workflows/fast_audit');
const RouterModule = require('../llm/router');
const SchedulerModule = require('../engine/scheduler');
const RunnerModule = require('../engine/runner');
const EventBusModule = require('../engine/events');
const RunStoreModule = require('../store/runs');

const Router = RouterModule.Router || RouterModule;
const Scheduler = SchedulerModule.Scheduler || SchedulerModule;
const Runner = RunnerModule.Runner || RunnerModule;
const EventBus = EventBusModule.EventBus || EventBusModule;
const RunStore = RunStoreModule.RunStore || RunStoreModule;

const SOURCES = ['https://example.org/pricing', 'https://example.org/status'];

test('fast_audit is registered with scoped limits', () => {
  assert.equal(workflows.fast_audit, fastAudit);
  assert.equal(fastAudit.limits.maxSources, 2);
  assert.equal(fastAudit.limits.skipGapResearch, true);
  assert.deepEqual(fastAudit.normalizeSources([...SOURCES, 'https://example.org/extra', SOURCES[0]]), SOURCES);
});

test('buildPlan: 2 parallel researchers -> analyst -> critic -> writer -> formatter', () => {
  const plan = fastAudit.buildPlan('Audit Acme', SOURCES);
  const researchers = plan.steps.filter((s) => s.agent === 'researcher');
  assert.equal(researchers.length, 2);
  assert.deepEqual(researchers.map((s) => s.input.sourceUrl), SOURCES);
  assert.ok(researchers.every((s) => s.dependsOn.length === 0), 'researchers are parallel');
  const byAgent = Object.fromEntries(plan.steps.map((s) => [s.agent, s]));
  assert.deepEqual(byAgent.analyst.dependsOn.sort(), ['r1', 'r2']);
  assert.deepEqual(byAgent.critic.dependsOn, ['a1']);
  assert.deepEqual(byAgent.writer.dependsOn.sort(), ['a1', 'c1']);
  assert.deepEqual(byAgent.formatter.dependsOn, ['w1']);
  assert.ok(!plan.steps.some((s) => s.agent === 'planner'), 'no planner step (deterministic plan)');
});

test('fast_audit demo run: checkpoint gates, CLBE-SF runs, findings capped, no gap pass', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'conductor-fast-'));
  t.after(async () => { await fs.rm(dir, { recursive: true, force: true }); });
  const store = new RunStore(dir);
  const events = new EventBus({ store });
  const router = new Router({ mock: true });
  const pageText = 'Acme Pro costs $20 per month. Acme offers a 99.9% uptime SLA. Acme is SOC 2 Type II certified. Acme status is operational.';
  const runner = new Runner({
    llm: router,
    events,
    fetchUrl: async (url) => ({ url, finalUrl: url, status: 200, title: 'Acme', text: pageText }),
  });
  const scheduler = new Scheduler({ store, events, runner });
  const run = {
    id: `fast-${Math.random().toString(36).slice(2, 10)}`,
    workflow: 'fast_audit',
    goal: 'Fast-audit Acme pricing and status',
    sources: SOURCES,
    autoApprove: false,
    status: 'pending',
    createdAt: new Date().toISOString(),
    plan: null,
    steps: {},
    usage: { promptTokens: 0, completionTokens: 0, costUsd: 0 },
    result: null,
    checkpointResolved: false,
    events: [],
  };
  await store.create(run);

  const started = Date.now();
  const runPromise = scheduler.run(run);
  // Checkpoint must gate execution: resolve it like the API does.
  let checkpointSeen = false;
  for (let i = 0; i < 200 && !checkpointSeen; i += 1) {
    const current = await store.get(run.id);
    if (current && current.status === 'awaiting_checkpoint') {
      checkpointSeen = true;
      await store.update(run.id, { checkpointResolved: true });
    } else {
      await new Promise((r) => setTimeout(r, 10));
    }
  }
  assert.ok(checkpointSeen, 'run paused at checkpoint before executing steps');
  const completed = await runPromise;
  const elapsedMs = Date.now() - started;
  assert.equal(completed.status, 'completed');
  assert.ok(elapsedMs < 90_000, `demo fast-audit finished in ${elapsedMs}ms (envelope 60-90s live, instant in demo)`);

  assert.ok(completed.plan && completed.plan.steps.length === 6, 'deterministic 6-step plan used');
  assert.ok(!completed.steps.plan, 'planner step never ran');

  const researcherOutputs = ['r1', 'r2'].map((id) => completed.steps[id] && completed.steps[id].output);
  for (const output of researcherOutputs) {
    assert.ok(output && Array.isArray(output.findings), 'researcher findings present');
    assert.ok(output.findings.length <= fastAudit.limits.maxFindingsPerSource, 'findings capped per source');
  }
  assert.ok(!Object.keys(completed.steps).some((id) => id.startsWith('gr')), 'gap-research pass skipped');
  assert.equal(completed.steps.c1.status, 'completed', 'critic (CLBE-SF) step completed');

  const verdicts = (completed.steps.c1.output && completed.steps.c1.output.verdicts) || [];
  assert.ok(verdicts.length > 0, 'critic verdicts produced');
  for (const v of verdicts) {
    assert.ok('blindLabel' in v && 'spanMatch' in v, 'CLBE-SF audit fields present on verdict');
    assert.ok(Array.isArray(v.sourceFreshness), 'verdict carries source freshness');
  }
  assert.ok(completed.result && Array.isArray(completed.result.sourcesFreshness), 'briefing carries freshness appendix');
  assert.equal(completed.result.sourcesFreshness.length, 2);
});
