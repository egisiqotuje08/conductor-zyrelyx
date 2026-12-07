'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const { STORE_METHODS, assertStoreInterface, createStore } = require('../store');

async function tmpDir(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'conductor-store-'));
  t.after(async () => { await fs.rm(dir, { recursive: true, force: true }); });
  return dir;
}

function sampleRun(id, status = 'pending') {
  return {
    id,
    workflow: 'briefing',
    goal: 'interface test',
    sources: [],
    autoApprove: true,
    status,
    createdAt: new Date().toISOString(),
    plan: null,
    steps: {},
    usage: { promptTokens: 0, completionTokens: 0, costUsd: 0 },
    result: null,
    checkpointResolved: false,
    events: [],
  };
}

for (const backend of ['sqlite', 'json']) {
  test(`${backend} backend satisfies the RunStore interface end-to-end`, async (t) => {
    const dir = await tmpDir(t);
    const store = createStore({ backend, dir });
    t.after(async () => { if (typeof store.close === 'function') await store.close(); });
    assertStoreInterface(store);
    for (const m of STORE_METHODS) assert.equal(typeof store[m], 'function', m);

    const run = sampleRun(`iface-${backend}-1`, 'running');
    const created = await store.create(run);
    assert.equal(created.id, run.id);
    await assert.rejects(() => store.create(run), /already exists/i);

    assert.equal((await store.get(run.id)).status, 'running');
    assert.equal(await store.get('missing-id'), null);

    const updated = await store.update(run.id, { status: 'awaiting_checkpoint' });
    assert.equal(updated.status, 'awaiting_checkpoint');
    await assert.rejects(() => store.update('missing-id', { status: 'x' }), /not found/i);

    await store.appendEvent(run.id, { type: 'run_started', at: new Date().toISOString() });
    await store.appendEvent(run.id, { type: 'checkpoint_waiting', at: new Date().toISOString() });
    const events = await store.events(run.id);
    assert.deepEqual(events.map((e) => e.type), ['run_started', 'checkpoint_waiting']);

    const listed = await store.list();
    assert.ok(listed.some((r) => r.id === run.id), 'list includes created run');

    const interrupted = await store.claimInterrupted();
    assert.ok(interrupted.some((r) => r.id === run.id), 'claimInterrupted returns non-terminal run');
    await store.update(run.id, { status: 'completed' });
    const after = await store.claimInterrupted();
    assert.ok(!after.some((r) => r.id === run.id), 'terminal run no longer claimed');
  });
}

test('createStore defaults to sqlite and rejects unknown backends', async (t) => {
  const dir = await tmpDir(t);
  const store = createStore({ dir });
  t.after(async () => { if (typeof store.close === 'function') await store.close(); });
  assert.equal(store.constructor.name, 'SqliteRunStore');
  assert.throws(() => createStore({ backend: 'postgres', dir }), /Unknown store backend/);
  assert.throws(() => assertStoreInterface({}), /missing RunStore methods/);
});
