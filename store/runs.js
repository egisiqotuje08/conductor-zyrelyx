'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function assertId(id) {
  if (typeof id !== 'string' || !id.trim()) {
    throw new TypeError('Run id must be a non-empty string');
  }
  return id;
}

function cloneJson(value, label = 'value') {
  let serialized;

  try {
    serialized = JSON.stringify(value);
  } catch (cause) {
    throw new TypeError(`${label} must be JSON-serializable`, { cause });
  }

  if (serialized === undefined) {
    throw new TypeError(`${label} must be JSON-serializable`);
  }

  return JSON.parse(serialized);
}

function codedError(message, code) {
  const error = new Error(message);
  error.code = code;
  return error;
}

class RunStore {
  constructor(dir = path.join(__dirname, '..', 'data')) {
    if (typeof dir !== 'string' || !dir) {
      throw new TypeError('Store directory must be a non-empty string');
    }

    this.dir = path.resolve(dir);
    this.filePath = path.join(this.dir, 'runs.json');
    this.file = this.filePath;

    this._cache = new Map();
    this._loadPromise = null;
    this._writeQueue = Promise.resolve();
  }

  async create(run) {
    if (!isRecord(run)) {
      throw new TypeError('Run must be an object');
    }

    const candidate = cloneJson(run, 'run');
    if (!isRecord(candidate)) {
      throw new TypeError('Run must be a JSON object');
    }

    assertId(candidate.id);

    if (candidate.events === undefined) {
      candidate.events = [];
    } else if (!Array.isArray(candidate.events)) {
      throw new TypeError('Run events must be an array');
    }

    return this._enqueueWrite((runs) => {
      if (runs.has(candidate.id)) {
        throw codedError(`Run already exists: ${candidate.id}`, 'RUN_ALREADY_EXISTS');
      }

      runs.set(candidate.id, candidate);
      return candidate;
    });
  }

  async get(id) {
    assertId(id);
    await this._readyForRead();

    const run = this._cache.get(id);
    return run === undefined ? null : cloneJson(run, 'run');
  }

  async update(id, patch) {
    assertId(id);

    if (!isRecord(patch)) {
      throw new TypeError('Run patch must be an object');
    }

    const changes = cloneJson(patch, 'patch');
    if (!isRecord(changes)) {
      throw new TypeError('Run patch must be a JSON object');
    }

    if (Object.hasOwn(changes, 'id') && changes.id !== id) {
      throw new TypeError('Run id cannot be changed');
    }

    if (changes.events !== undefined && !Array.isArray(changes.events)) {
      throw new TypeError('Run events must be an array');
    }

    return this._enqueueWrite((runs) => {
      const current = runs.get(id);
      if (!current) {
        throw codedError(`Run not found: ${id}`, 'RUN_NOT_FOUND');
      }

      const updated = { ...current, ...changes, id };
      runs.set(id, updated);
      return updated;
    });
  }

  async list() {
    await this._readyForRead();
    return Array.from(this._cache.values(), (run) => cloneJson(run, 'run'));
  }

  async appendEvent(id, event) {
    assertId(id);

    if (!isRecord(event)) {
      throw new TypeError('Event must be an object');
    }

    const storedEvent = cloneJson(event, 'event');
    if (!isRecord(storedEvent)) {
      throw new TypeError('Event must be a JSON object');
    }

    return this._enqueueWrite((runs) => {
      const current = runs.get(id);
      if (!current) {
        throw codedError(`Run not found: ${id}`, 'RUN_NOT_FOUND');
      }

      const events = Array.isArray(current.events) ? current.events : [];
      runs.set(id, { ...current, events: [...events, storedEvent] });
      return storedEvent;
    });
  }

  async events(id) {
    assertId(id);
    await this._readyForRead();

    const run = this._cache.get(id);
    return run && Array.isArray(run.events) ? cloneJson(run.events, 'events') : [];
  }

  async _readyForRead() {
    await this._ensureLoaded();
    await this._writeQueue;
  }

  _ensureLoaded() {
    if (!this._loadPromise) {
      this._loadPromise = this._readFromDisk().catch((error) => {
        this._loadPromise = null;
        throw error;
      });
    }

    return this._loadPromise;
  }

  async _readFromDisk() {
    let contents;

    try {
      contents = await fs.readFile(this.filePath, 'utf8');
    } catch (error) {
      if (error.code === 'ENOENT') {
        this._cache = new Map();
        return;
      }
      throw error;
    }

    let parsed;
    try {
      parsed = JSON.parse(contents);
    } catch (cause) {
      throw new Error(`Invalid JSON in run store: ${this.filePath}`, { cause });
    }

    let source = parsed;
    if (isRecord(parsed) && Object.hasOwn(parsed, 'runs')) {
      source = parsed.runs;
    }

    let entries;
    if (Array.isArray(source)) {
      entries = source.map((run) => [null, run]);
    } else if (isRecord(source)) {
      entries = Object.entries(source);
    } else {
      throw new Error(`Invalid run store format: ${this.filePath}`);
    }

    const loaded = new Map();

    for (const [key, rawRun] of entries) {
      if (!isRecord(rawRun)) {
        throw new Error(`Invalid run entry in ${this.filePath}`);
      }

      const run = cloneJson(rawRun, 'stored run');
      if (!isRecord(run)) {
        throw new Error(`Invalid run entry in ${this.filePath}`);
      }

      if (run.id === undefined && key !== null) {
        run.id = key;
      }
      assertId(run.id);

      if (run.events === undefined) {
        run.events = [];
      } else if (!Array.isArray(run.events)) {
        throw new Error(`Invalid events for run ${run.id} in ${this.filePath}`);
      }

      if (loaded.has(run.id)) {
        throw new Error(`Duplicate run id in ${this.filePath}: ${run.id}`);
      }

      loaded.set(run.id, run);
    }

    this._cache = loaded;
  }

  _enqueueWrite(mutator) {
    const operation = this._writeQueue.then(async () => {
      await this._ensureLoaded();

      const next = new Map(this._cache);
      const result = await mutator(next);

      await this._persist(next);
      this._cache = next;

      return result === undefined ? undefined : cloneJson(result, 'result');
    });

    // Keep later writes usable if this operation fails.
    this._writeQueue = operation.then(
      () => undefined,
      () => undefined
    );

    return operation;
  }

  async _persist(runs) {
    await fs.mkdir(this.dir, { recursive: true });

    const temporaryPath = `${this.filePath}.${process.pid}.${randomUUID()}.tmp`;
    const contents = `${JSON.stringify(
      { version: 1, runs: Object.fromEntries(runs) },
      null,
      2
    )}\n`;

    let handle;

    try {
      handle = await fs.open(temporaryPath, 'wx', 0o600);
      await handle.writeFile(contents, 'utf8');
      await handle.sync();
      await handle.close();
      handle = null;

      await fs.rename(temporaryPath, this.filePath);
    } finally {
      if (handle) {
        await handle.close().catch(() => {});
      }

      await fs.unlink(temporaryPath).catch(() => {});
    }
  }
}

module.exports = RunStore;
module.exports.RunStore = RunStore;
