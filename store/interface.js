'use strict';

// RunStore interface: the contract every persistence backend must satisfy.
//
// The engine, scheduler, and API depend only on this surface, never on a
// concrete backend. SQLite (store/sqlite.js) is the default and only
// production backend today; the JSON store (store/runs.js) remains as a
// fallback/migration source. SCALING.md documents the Postgres/replica
// migration path against this same contract.
//
// Contract (all methods async except close):
//   create(run)            -> stored run; throws RUN_ALREADY_EXISTS on dup id
//   get(id)                -> run object or null
//   update(id, patch)      -> updated run; throws RUN_NOT_FOUND
//   list()                 -> array of runs (insertion order)
//   appendEvent(id, event) -> stored event (persist-before-notify: the
//                             event is durable before this resolves)
//   events(id)             -> persisted events in sequence order
//   claimInterrupted()     -> non-terminal runs (running/awaiting_checkpoint)
//   close()                -> release backend resources (optional)

const STORE_METHODS = Object.freeze([
  'create',
  'get',
  'update',
  'list',
  'appendEvent',
  'events',
  'claimInterrupted',
]);

function assertStoreInterface(store, label = 'store') {
  if (!store || typeof store !== 'object') {
    throw new TypeError(`${label} must be an object implementing the RunStore interface`);
  }
  const missing = STORE_METHODS.filter((m) => typeof store[m] !== 'function');
  if (missing.length) {
    throw new TypeError(`${label} is missing RunStore methods: ${missing.join(', ')}`);
  }
  return store;
}

// Backend factory. Default: SQLite (WAL, synchronous=FULL). Select with
// CONDUCTOR_STORE=json for the legacy JSON backend (tests/fallback only).
function createStore({ backend = process.env.CONDUCTOR_STORE || 'sqlite', dir } = {}) {
  let store;
  if (backend === 'sqlite') {
    const { SqliteRunStore } = require('./sqlite');
    store = dir ? new SqliteRunStore(dir) : new SqliteRunStore();
  } else if (backend === 'json') {
    const RunStore = require('./runs');
    store = dir ? new RunStore(dir) : new RunStore();
    // JSON backend has no claimInterrupted; derive it from list() so the
    // interface holds for both backends.
    if (typeof store.claimInterrupted !== 'function') {
      store.claimInterrupted = async () => {
        const runs = await store.list();
        return runs.filter((r) => r && (r.status === 'running' || r.status === 'awaiting_checkpoint'));
      };
    }
  } else {
    throw new TypeError(`Unknown store backend: ${backend} (expected sqlite|json)`);
  }
  return assertStoreInterface(store, `${backend} store`);
}

module.exports = { STORE_METHODS, assertStoreInterface, createStore };
