'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

// Konstanta nama file, status non-terminal, dan kode error
const DB_FILENAME = 'conductor.db';
const LEGACY_JSON_FILENAME = 'runs.json';
const MIGRATION_META_KEY = 'migrated_from_json';
const INTERRUPTED_STATUSES = ['running', 'awaiting_checkpoint'];

// Helper validasi input dan serialisasi JSON
function assertValidDir(dir) {
  if (typeof dir !== 'string' || dir.trim().length === 0) {
    throw new TypeError('dir must be a non-empty string');
  }
}

function assertValidId(id) {
  if (typeof id !== 'string' || id.trim().length === 0) {
    throw new TypeError('id must be a non-empty string');
  }
}

function isPlainObject(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function serializeJson(value, label) {
  let serialized;
  try {
    serialized = JSON.stringify(value);
  } catch (err) {
    if (err instanceof TypeError) {
      throw err;
    }
    throw new TypeError(`${label} must be JSON-serializable: ${err.message}`);
  }
  if (typeof serialized !== 'string') {
    throw new TypeError(`${label} must be JSON-serializable`);
  }
  return serialized;
}

function createStoreError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function extractStringField(obj, snakeKey, camelKey) {
  if (typeof obj[snakeKey] === 'string' && obj[snakeKey].length > 0) {
    return obj[snakeKey];
  }
  if (typeof obj[camelKey] === 'string' && obj[camelKey].length > 0) {
    return obj[camelKey];
  }
  return null;
}

function extractStatus(run) {
  return typeof run.status === 'string' ? run.status : null;
}

function extractLegacyEntries(parsed) {
  if (Array.isArray(parsed)) {
    return parsed.map((item) => [null, item]);
  }
  if (!isPlainObject(parsed)) {
    throw new TypeError('Legacy runs.json must contain an object or array');
  }
  if (Array.isArray(parsed.runs)) {
    return parsed.runs.map((item) => [null, item]);
  }
  if (isPlainObject(parsed.runs)) {
    return Object.entries(parsed.runs);
  }
  return Object.entries(parsed).filter(([, value]) => isPlainObject(value));
}

// Implementasi RunStore berbasis SQLite (node:sqlite DatabaseSync)
class SqliteRunStore {
  constructor(dir = path.join(__dirname, '..', 'data')) {
    assertValidDir(dir);

    this.dir = path.resolve(dir);
    this.dbPath = path.join(dir, DB_FILENAME);
    this.legacyJsonPath = path.join(dir, LEGACY_JSON_FILENAME);
    this._closed = false;

    fs.mkdirSync(dir, { recursive: true });

    const hadDbFile =
      fs.existsSync(this.dbPath) && fs.statSync(this.dbPath).size > 0;

    this._db = new DatabaseSync(this.dbPath);

    try {
      this._configurePragmas();
      this._initSchema();
      this._prepareStatements();

      if (!hadDbFile && fs.existsSync(this.legacyJsonPath)) {
        this._migrateFromLegacyJson();
      }
    } catch (err) {
      try {
        this._db.close();
      } catch (_) {
        // Abaikan error saat menutup DB setelah kegagalan inisialisasi
      }
      this._closed = true;
      throw err;
    }
  }

  // Konfigurasi PRAGMA durability & concurrency SQLite
  _configurePragmas() {
    this._db.exec('PRAGMA journal_mode = WAL;');
    this._db.exec('PRAGMA synchronous = FULL;');
    this._db.exec('PRAGMA busy_timeout = 5000;');
    this._db.exec('PRAGMA foreign_keys = ON;');
  }

  // Inisialisasi skema tabel runs, events, dan meta
  _initSchema() {
    this._db.exec(`
      CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY,
        status TEXT,
        created_at TEXT,
        updated_at TEXT,
        data TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS events (
        run_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        data TEXT NOT NULL,
        PRIMARY KEY (run_id, seq),
        FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_runs_status ON runs(status);
    `);
  }

  // Kompilasi prepared statements untuk operasi baca/tulis
  _prepareStatements() {
    this._stmts = {
      existsRun: this._db.prepare('SELECT 1 AS found FROM runs WHERE id = ?'),
      getRun: this._db.prepare('SELECT data FROM runs WHERE id = ?'),
      listRuns: this._db.prepare('SELECT data FROM runs ORDER BY rowid ASC'),
      insertRun: this._db.prepare(
        'INSERT INTO runs (id, status, created_at, updated_at, data) VALUES (?, ?, ?, ?, ?)'
      ),
      insertRunOrIgnore: this._db.prepare(
        'INSERT OR IGNORE INTO runs (id, status, created_at, updated_at, data) VALUES (?, ?, ?, ?, ?)'
      ),
      updateRun: this._db.prepare(
        'UPDATE runs SET status = ?, updated_at = ?, data = ? WHERE id = ?'
      ),
      updateRunData: this._db.prepare(
        'UPDATE runs SET updated_at = ?, data = ? WHERE id = ?'
      ),
      nextEventSeq: this._db.prepare(
        'SELECT COALESCE(MAX(seq), 0) + 1 AS next_seq FROM events WHERE run_id = ?'
      ),
      insertEvent: this._db.prepare(
        'INSERT INTO events (run_id, seq, data) VALUES (?, ?, ?)'
      ),
      listEvents: this._db.prepare(
        'SELECT data FROM events WHERE run_id = ? ORDER BY seq ASC'
      ),
      deleteEvents: this._db.prepare('DELETE FROM events WHERE run_id = ?'),
      claimInterrupted: this._db.prepare(
        `SELECT data FROM runs WHERE status IN (${INTERRUPTED_STATUSES.map(() => '?').join(', ')}) ORDER BY created_at ASC, rowid ASC`
      ),
      getMeta: this._db.prepare('SELECT value FROM meta WHERE key = ?'),
      setMeta: this._db.prepare(
        'INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)'
      ),
    };
  }

  _ensureOpen() {
    if (this._closed) {
      throw createStoreError('STORE_CLOSED', 'SqliteRunStore is closed');
    }
  }

  // Eksekusi operasi tulis dalam transaksi eksplisit BEGIN IMMEDIATE
  _inWriteTransaction(fn) {
    this._ensureOpen();
    this._db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this._db.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        this._db.exec('ROLLBACK');
      } catch (_) {
        // Abaikan bila transaksi sudah di-rollback otomatis oleh SQLite
      }
      throw err;
    }
  }

  // Migrasi satu kali dari runs.json lama ke SQLite tanpa menghapus runs.json
  _migrateFromLegacyJson() {
    this._inWriteTransaction(() => {
      const migrated = this._stmts.getMeta.get(MIGRATION_META_KEY);
      if (migrated && migrated.value === '1') {
        return;
      }

      const raw = fs.readFileSync(this.legacyJsonPath, 'utf8');
      if (raw.trim().length > 0) {
        const parsed = JSON.parse(raw);
        const entries = extractLegacyEntries(parsed);
        const nowIso = new Date().toISOString();

        for (const [key, item] of entries) {
          if (!isPlainObject(item)) {
            continue;
          }

          const candidate =
            item.id === undefined && typeof key === 'string' && key.trim().length > 0
              ? { ...item, id: key }
              : item;

          assertValidId(candidate.id);
          if (candidate.events !== undefined && !Array.isArray(candidate.events)) {
            throw new TypeError('run.events must be an array');
          }

          const normalized = {
            ...candidate,
            events: candidate.events === undefined ? [] : candidate.events,
          };
          const runJson = serializeJson(normalized, 'run');
          const storedRun = JSON.parse(runJson);

          const status = extractStatus(storedRun);
          const createdAt =
            extractStringField(storedRun, 'created_at', 'createdAt') || nowIso;
          const updatedAt =
            extractStringField(storedRun, 'updated_at', 'updatedAt') || createdAt;

          const res = this._stmts.insertRunOrIgnore.run(
            storedRun.id,
            status,
            createdAt,
            updatedAt,
            runJson
          );

          if (res.changes > 0) {
            for (let i = 0; i < storedRun.events.length; i += 1) {
              const eventJson = serializeJson(storedRun.events[i], 'event');
              this._stmts.insertEvent.run(storedRun.id, i + 1, eventJson);
            }
          }
        }
      }

      this._stmts.setMeta.run(MIGRATION_META_KEY, '1');
    });
  }

  // Buat run baru dengan validasi ketat dan penyimpanan transaksional
  async create(run) {
    if (!isPlainObject(run)) {
      throw new TypeError('run must be a plain object');
    }
    assertValidId(run.id);
    if (run.events !== undefined && !Array.isArray(run.events)) {
      throw new TypeError('run.events must be an array');
    }

    const normalized = {
      ...run,
      events: run.events === undefined ? [] : run.events,
    };
    const runJson = serializeJson(normalized, 'run');
    const storedRun = JSON.parse(runJson);

    const nowIso = new Date().toISOString();
    const status = extractStatus(storedRun);
    const createdAt =
      extractStringField(storedRun, 'created_at', 'createdAt') || nowIso;
    const updatedAt =
      extractStringField(storedRun, 'updated_at', 'updatedAt') || createdAt;

    this._inWriteTransaction(() => {
      const existing = this._stmts.existsRun.get(storedRun.id);
      if (existing) {
        throw createStoreError(
          'RUN_ALREADY_EXISTS',
          `Run already exists: ${storedRun.id}`
        );
      }

      this._stmts.insertRun.run(
        storedRun.id,
        status,
        createdAt,
        updatedAt,
        runJson
      );

      for (let i = 0; i < storedRun.events.length; i += 1) {
        const eventJson = serializeJson(storedRun.events[i], 'event');
        this._stmts.insertEvent.run(storedRun.id, i + 1, eventJson);
      }
    });

    return JSON.parse(runJson);
  }

  // Ambil satu run berdasarkan id (deep clone atau null)
  async get(id) {
    assertValidId(id);
    this._ensureOpen();

    const row = this._stmts.getRun.get(id);
    return row ? JSON.parse(row.data) : null;
  }

  // Merge dangkal patch ke run dalam transaksi (id tidak dapat diubah)
  async update(id, patch) {
    assertValidId(id);
    if (!isPlainObject(patch)) {
      throw new TypeError('patch must be a plain object');
    }
    if (
      Object.prototype.hasOwnProperty.call(patch, 'events') &&
      patch.events !== undefined &&
      !Array.isArray(patch.events)
    ) {
      throw new TypeError('patch.events must be an array');
    }

    const patchJson = serializeJson(patch, 'patch');
    const cleanPatch = JSON.parse(patchJson);
    const hasEventsPatch = Object.prototype.hasOwnProperty.call(
      cleanPatch,
      'events'
    );

    const updatedJson = this._inWriteTransaction(() => {
      const row = this._stmts.getRun.get(id);
      if (!row) {
        throw createStoreError('RUN_NOT_FOUND', `Run not found: ${id}`);
      }

      const existing = JSON.parse(row.data);
      const merged = {
        ...existing,
        ...cleanPatch,
        id: existing.id,
      };
      if (!Array.isArray(merged.events)) {
        merged.events = [];
      }

      const nextJson = serializeJson(merged, 'run');
      const nowIso = new Date().toISOString();
      const status = extractStatus(merged);
      const updatedAt =
        extractStringField(cleanPatch, 'updated_at', 'updatedAt') || nowIso;

      this._stmts.updateRun.run(status, updatedAt, nextJson, id);

      if (hasEventsPatch) {
        this._stmts.deleteEvents.run(id);
        for (let i = 0; i < merged.events.length; i += 1) {
          const eventJson = serializeJson(merged.events[i], 'event');
          this._stmts.insertEvent.run(id, i + 1, eventJson);
        }
      }

      return nextJson;
    });

    return JSON.parse(updatedJson);
  }

  // Ambil semua run tersimpan (masing-masing deep clone)
  async list() {
    this._ensureOpen();

    const rows = this._stmts.listRuns.all();
    return rows.map((row) => JSON.parse(row.data));
  }

  // Tambahkan event dengan seq monotonik dan sinkronisasi dua arah ke runs.data.events
  async appendEvent(id, event) {
    assertValidId(id);
    const eventJson = serializeJson(event, 'event');
    const storedEvent = JSON.parse(eventJson);

    this._inWriteTransaction(() => {
      const row = this._stmts.getRun.get(id);
      if (!row) {
        throw createStoreError('RUN_NOT_FOUND', `Run not found: ${id}`);
      }

      const seqRow = this._stmts.nextEventSeq.get(id);
      const nextSeq = Number(seqRow.next_seq);

      this._stmts.insertEvent.run(id, nextSeq, eventJson);

      const runData = JSON.parse(row.data);
      if (!Array.isArray(runData.events)) {
        runData.events = [];
      }
      runData.events.push(storedEvent);

      const updatedRunJson = serializeJson(runData, 'run');
      const nowIso = new Date().toISOString();
      this._stmts.updateRunData.run(nowIso, updatedRunJson, id);
    });

    return JSON.parse(eventJson);
  }

  // Ambil seluruh event untuk satu run (clone), [] bila run tidak ada
  async events(id) {
    assertValidId(id);
    this._ensureOpen();

    const rows = this._stmts.listEvents.all(id);
    return rows.map((row) => JSON.parse(row.data));
  }

  // Ambil daftar run berstatus running atau awaiting_checkpoint yang belum terminal
  async claimInterrupted() {
    this._ensureOpen();

    const rows = this._stmts.claimInterrupted.all(...INTERRUPTED_STATUSES);
    const result = [];
    for (const row of rows) {
      const run = JSON.parse(row.data);
      if (run.terminal === true) {
        continue;
      }
      result.push(run);
    }
    return result;
  }

  // Tutup koneksi SQLite dengan rapi
  async close() {
    if (!this._closed) {
      this._closed = true;
      this._db.close();
    }
  }
}

module.exports = SqliteRunStore;
module.exports.SqliteRunStore = SqliteRunStore;
module.exports.RunStore = SqliteRunStore;