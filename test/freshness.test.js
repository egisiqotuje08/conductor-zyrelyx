'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const freshness = require('../engine/freshness');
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

test('snapshotMeta hashes the exact text and stamps capture time', () => {
  const meta = freshness.snapshotMeta('hello evidence', { url: 'https://x.test/a' });
  assert.equal(meta.sha256, freshness.sha256Hex('hello evidence'));
  assert.equal(meta.sha256Short, meta.sha256.slice(0, 12));
  assert.ok(Number.isFinite(Date.parse(meta.capturedAt)), 'capturedAt is ISO');
  assert.equal(meta.freshness, 'fresh');
  assert.equal(meta.textBytes, Buffer.byteLength('hello evidence'));
});

test('freshness flips to stale after 24h; unknown without a timestamp', () => {
  const now = Date.parse('2026-12-06T12:00:00.000Z');
  assert.equal(freshness.freshnessOf('2026-12-06T11:00:00.000Z', now), 'fresh');
  assert.equal(freshness.freshnessOf('2026-12-05T11:59:00.000Z', now), 'stale');
  assert.equal(freshness.freshnessOf('', now), 'unknown');
  assert.equal(freshness.freshnessOf(null, now), 'unknown');
});

test('freshnessLabel carries state, age, capture time, and short hash', () => {
  const meta = freshness.snapshotMeta('abc', { capturedAt: '2026-12-06T10:00:00.000Z' });
  const label = freshness.freshnessLabel(meta, Date.parse('2026-12-06T12:00:00.000Z'));
  assert.match(label, /fresh/);
  assert.match(label, /2\.0h old/);
  assert.match(label, /captured 2026-12-06T10:00:00\.000Z/);
  assert.match(label, new RegExp(`sha256:${meta.sha256Short}`));
});

test('verdictFreshness resolves support URLs against corpus metadata', () => {
  const meta = freshness.snapshotMeta('page', { url: 'https://x.test/a' });
  const out = freshness.verdictFreshness(
    { support: ['https://x.test/a', 'https://missing.test/'] },
    { 'https://x.test/a': meta },
  );
  assert.equal(out.length, 1);
  assert.equal(out[0].url, 'https://x.test/a');
  assert.equal(out[0].freshness, 'fresh');
  assert.equal(out[0].sha256Short, meta.sha256Short);
});

test('run persists corpusMeta, finding freshness, and briefing sourcesFreshness', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'conductor-fresh-'));
  t.after(async () => { await fs.rm(dir, { recursive: true, force: true }); });
  const store = new RunStore(dir);
  const events = new EventBus({ store });
  const router = new Router({ mock: true });
  const pageText = 'Acme Pro costs $20 per month. Acme offers a 99.9% uptime SLA on paid plans.';
  const runner = new Runner({
    llm: router,
    events,
    fetchUrl: async (url) => ({ url, finalUrl: url, status: 200, title: 'Acme', text: pageText }),
  });
  const scheduler = new Scheduler({ store, events, runner });
  const run = {
    id: `fresh-${Math.random().toString(36).slice(2, 10)}`,
    workflow: 'briefing',
    goal: 'Freshness test briefing',
    sources: ['https://example.org/acme'],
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
  await store.create(run);
  const completed = await scheduler.run(run);
  assert.equal(completed.status, 'completed');

  const meta = completed.corpusMeta && completed.corpusMeta['https://example.org/acme'];
  assert.ok(meta, 'corpusMeta recorded for fetched source');
  assert.equal(meta.sha256, freshness.sha256Hex(pageText));
  assert.ok(meta.capturedAt, 'capturedAt recorded');

  const findings = Object.values(completed.steps || {})
    .flatMap((s) => (s && s.output && Array.isArray(s.output.findings) ? s.output.findings : []));
  assert.ok(findings.length > 0, 'findings produced');
  for (const f of findings) {
    assert.equal(f.sourceFreshness, 'fresh', 'finding carries freshness label');
    assert.equal(f.sourceSha256Short, meta.sha256Short);
  }

  const sf = completed.result && completed.result.sourcesFreshness;
  assert.ok(Array.isArray(sf) && sf.length === 1, 'briefing carries sourcesFreshness');
  assert.equal(sf[0].url, 'https://example.org/acme');
  assert.equal(sf[0].sha256Short, meta.sha256Short);

  const persisted = await store.get(run.id);
  assert.ok(persisted.corpusMeta && persisted.corpusMeta['https://example.org/acme'], 'corpusMeta persisted');
});
