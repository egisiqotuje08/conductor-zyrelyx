'use strict';

// Single entry point for persistence: depend on the interface, not a
// backend. createStore() returns the configured backend (SQLite default).
const { STORE_METHODS, assertStoreInterface, createStore } = require('./interface');
const { SqliteRunStore } = require('./sqlite');
const RunStore = require('./runs');

module.exports = {
  STORE_METHODS,
  assertStoreInterface,
  createStore,
  SqliteRunStore,
  RunStore,
};
