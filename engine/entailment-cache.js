'use strict';

// Content-addressed entailment cache (lane-B, R5 efficiency round).
//
// Key: sha256(normalized claim + evidence sent to verifier + model
// tier + prompt version) — see entailment.entailmentCacheKey. A hit
// returns the stored blind label without any LLM call. The cache is
// persistent across runs and repetitions (JSON file under data/,
// atomic tmp+rename writes), so re-auditing the same vendor reuses
// prior judgments of identical claim/evidence content. Tier is part
// of the key: a fast-tier batch label can never serve as a strong-tier
// confirmation.
//
// Failure policy: cache IO never fails an audit. A corrupt or missing
// file starts empty; write failures are swallowed (labels still apply
// in memory). Entries are capped (oldest evicted) to bound file size.

const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_CACHE_PATH = path.join(__dirname, '..', 'data', 'entailment-cache.json');
const MAX_ENTRIES = 5000;

class EntailmentCache {
  constructor(options = {}) {
    this.filePath = options.filePath === null
      ? null
      : (options.filePath || process.env.CONDUCTOR_ENTAILMENT_CACHE_PATH || DEFAULT_CACHE_PATH);
    this.enabled = options.enabled !== false && process.env.CONDUCTOR_ENTAILMENT_CACHE !== 'off';
    this.maxEntries = Number.isFinite(options.maxEntries) ? options.maxEntries : MAX_ENTRIES;
    this.entries = new Map();
    this.stats = { hits: 0, misses: 0, stores: 0 };
    this._dirty = false;
    if (this.enabled && this.filePath) this._load();
  }

  _load() {
    try {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(raw);
      const entries = parsed && typeof parsed === 'object' ? parsed.entries : null;
      if (entries && typeof entries === 'object') {
        for (const [key, value] of Object.entries(entries)) {
          if (value && typeof value.label === 'string') this.entries.set(key, value);
        }
      }
    } catch {
      // Missing/corrupt cache file: start empty, never fail the audit.
      this.entries = new Map();
    }
  }

  get(key) {
    if (!this.enabled || !key) return null;
    const hit = this.entries.get(key);
    if (hit && typeof hit.label === 'string') {
      this.stats.hits += 1;
      return { label: hit.label, confidence: hit.confidence, rationale: hit.rationale, cached: true };
    }
    this.stats.misses += 1;
    return null;
  }

  set(key, label, meta = {}) {
    if (!this.enabled || !key || !label || typeof label.label !== 'string') return;
    this.entries.set(key, {
      label: label.label,
      confidence: typeof label.confidence === 'number' ? label.confidence : null,
      rationale: typeof label.rationale === 'string' ? label.rationale.slice(0, 280) : '',
      tier: meta.tier || null,
      modelUsed: meta.modelUsed || null,
      storedAt: new Date().toISOString(),
    });
    this.stats.stores += 1;
    this._dirty = true;
    if (this.entries.size > this.maxEntries) {
      const sorted = [...this.entries.entries()]
        .sort((a, b) => String(a[1].storedAt).localeCompare(String(b[1].storedAt)));
      for (const [oldKey] of sorted.slice(0, this.entries.size - this.maxEntries)) {
        this.entries.delete(oldKey);
      }
    }
  }

  flush() {
    if (!this.enabled || !this.filePath || !this._dirty) return false;
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      const tmp = `${this.filePath}.tmp-${process.pid}`;
      fs.writeFileSync(tmp, JSON.stringify({
        version: 1,
        updatedAt: new Date().toISOString(),
        entries: Object.fromEntries(this.entries),
      }));
      fs.renameSync(tmp, this.filePath);
      this._dirty = false;
      return true;
    } catch {
      return false;
    }
  }

  snapshotStats() {
    const lookups = this.stats.hits + this.stats.misses;
    return {
      ...this.stats,
      entries: this.entries.size,
      hitRate: lookups ? Number((this.stats.hits / lookups).toFixed(3)) : 0,
      persistent: Boolean(this.filePath),
    };
  }
}

// Process-wide singleton for the server path: one cache shared across
// steps and runs so repetitions and re-audits hit. Tests inject their
// own EntailmentCache (temp file) via runner dependencies.
let shared = null;
function sharedEntailmentCache() {
  if (!shared) shared = new EntailmentCache();
  return shared;
}

module.exports = { EntailmentCache, sharedEntailmentCache, DEFAULT_CACHE_PATH };
