'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const { SqliteRunStore } = require('../store/sqlite');

async function tempDir(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'conductor-sqlite-'));
  t.after(async () => { await fs.rm(dir, { recursive: true, force: true }); });
  return dir;
}

function baseRun(id, overrides = {}) {
  return {
    id,
    workflow: 'vendor_diligence',
    goal: 'Audit vendor',
    sources: [],
    status: 'pending',
    createdAt: new Date().toISOString(),
    steps: {},
    usage: { promptTokens: 0, completionTokens: 0, costUsd: 0 },
    result: null,
    events: [],
    ...overrides,
  };
}

test('sqlite store: create/get/update/list round-trip with clone isolation', async (t) => {
  const store = new SqliteRunStore(await tempDir(t));
  const created = await store.create(baseRun('r1'));
  assert.equal(created.id, 'r1');

  const fetched = await store.get('r1');
  fetched.status = 'mutated';
  const refetched = await store.get('r1');
  assert.equal(refetched.status, 'pending', 'returned runs are deep clones');

  const updated = await store.update('r1', { status: 'running' });
  assert.equal(updated.status, 'running');
  assert.equal((await store.list()).length, 1);
  assert.equal(await store.get('missing'), null);
});

test('sqlite store: duplicate create and missing update raise coded errors', async (t) => {
  const store = new SqliteRunStore(await tempDir(t));
  await store.create(baseRun('r1'));
  await assert.rejects(() => store.create(baseRun('r1')), (e) => e.code === 'RUN_ALREADY_EXISTS');
  await assert.rejects(() => store.update('nope', { status: 'x' }), (e) => e.code === 'RUN_NOT_FOUND');
  await assert.rejects(() => store.create({ id: '' }), TypeError);
});

test('sqlite store: appendEvent assigns monotonic sequence and survives reopen', async (t) => {
  const dir = await tempDir(t);
  const store = new SqliteRunStore(dir);
  await store.create(baseRun('r1'));
  await store.appendEvent('r1', { type: 'a' });
  await store.appendEvent('r1', { type: 'b' });

  const reopened = new SqliteRunStore(dir);
  const events = await reopened.events('r1');
  assert.deepEqual(events.map((e) => e.type), ['a', 'b']);
  const run = await reopened.get('r1');
  assert.equal(run.events.length, 2, 'events mirrored into run document');
});

test('sqlite store: migrates legacy runs.json exactly once', async (t) => {
  const dir = await tempDir(t);
  const legacy = { version: 1, runs: { old1: baseRun('old1', { status: 'completed', events: [{ type: 'x' }] }) } };
  await fs.writeFile(path.join(dir, 'runs.json'), JSON.stringify(legacy));

  const store = new SqliteRunStore(dir);
  const migrated = await store.get('old1');
  assert.ok(migrated, 'legacy run imported');
  assert.equal(migrated.status, 'completed');
  assert.equal((await store.events('old1')).length, 1);

  // Second open must not duplicate or fail.
  const again = new SqliteRunStore(dir);
  assert.equal((await again.list()).length, 1);
});

test('sqlite store: claimInterrupted returns only non-terminal runs', async (t) => {
  const store = new SqliteRunStore(await tempDir(t));
  await store.create(baseRun('a', { status: 'running' }));
  await store.create(baseRun('b', { status: 'completed' }));
  await store.create(baseRun('c', { status: 'awaiting_checkpoint' }));
  await store.create(baseRun('d', { status: 'failed' }));
  const interrupted = await store.claimInterrupted();
  assert.deepEqual(interrupted.map((r) => r.id).sort(), ['a', 'c']);
});

test('sqlite store: concurrent appends keep every event', async (t) => {
  const store = new SqliteRunStore(await tempDir(t));
  await store.create(baseRun('r1'));
  await Promise.all(
    Array.from({ length: 20 }, (_, i) => store.appendEvent('r1', { type: 'tick', i }))
  );
  const events = await store.events('r1');
  assert.equal(events.length, 20);
  assert.deepEqual(
    events.map((e) => e.i).sort((a, b) => a - b),
    Array.from({ length: 20 }, (_, i) => i)
  );
});
