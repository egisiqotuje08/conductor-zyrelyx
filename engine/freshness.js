'use strict';

// Source-capture freshness metadata.
//
// CLBE-SF "supported_by_cited_evidence" establishes literal entailment
// against the fetched span, not current truth of the source. Freshness
// metadata closes that gap for reviewers: every fetched page carries the
// capture timestamp and a SHA-256 archive hash of the exact extracted
// text the audit judged, so a reviewer can tell how old the evidence is
// and verify byte-for-byte which snapshot a verdict rests on.

const crypto = require('node:crypto');

const FRESH_WINDOW_MS = 24 * 60 * 60 * 1000; // fresh < 24h

function sha256Hex(text) {
  return crypto.createHash('sha256').update(String(text ?? ''), 'utf8').digest('hex');
}

function freshnessOf(capturedAt, now = Date.now()) {
  const t = Date.parse(capturedAt || '');
  if (!Number.isFinite(t)) return 'unknown';
  const ageMs = now - t;
  if (ageMs < 0) return 'fresh';
  return ageMs < FRESH_WINDOW_MS ? 'fresh' : 'stale';
}

function ageHoursOf(capturedAt, now = Date.now()) {
  const t = Date.parse(capturedAt || '');
  if (!Number.isFinite(t)) return null;
  return Math.max(0, (now - t) / 3_600_000);
}

// Build the snapshot metadata stored alongside a fetched page. `text` is
// the extracted page text (the exact bytes the entailment audit sees).
function snapshotMeta(text, { url = '', finalUrl = '', status = null, title = '', capturedAt = null } = {}) {
  const captured = capturedAt || new Date().toISOString();
  const hash = sha256Hex(text);
  return {
    url,
    finalUrl: finalUrl || url,
    status,
    title,
    capturedAt: captured,
    sha256: hash,
    sha256Short: hash.slice(0, 12),
    textBytes: Buffer.byteLength(String(text ?? ''), 'utf8'),
    freshness: freshnessOf(captured),
  };
}

// Human label, e.g. "fresh · captured 2026-12-06T04:00:00.000Z · sha256:ab12cd34ef56"
function freshnessLabel(meta, now = Date.now()) {
  if (!meta || typeof meta !== 'object') return 'freshness unknown';
  const fresh = freshnessOf(meta.capturedAt, now);
  const age = ageHoursOf(meta.capturedAt, now);
  const ageText = age === null ? '' : age < 1 ? ` · ${Math.round(age * 60)}m old` : ` · ${age.toFixed(1)}h old`;
  const hash = meta.sha256Short || (typeof meta.sha256 === 'string' ? meta.sha256.slice(0, 12) : '');
  const hashText = hash ? ` · sha256:${hash}` : '';
  const capturedText = meta.capturedAt ? ` · captured ${meta.capturedAt}` : '';
  return `${fresh}${ageText}${capturedText}${hashText}`;
}

// Attach per-source freshness to a verdict from the run corpus metadata.
// Verdict support entries are source URLs (strings) in the critic schema.
function verdictFreshness(verdict, corpusMeta, now = Date.now()) {
  const support = Array.isArray(verdict && verdict.support) ? verdict.support : [];
  const out = [];
  for (const entry of support) {
    const url = typeof entry === 'string' ? entry : entry && (entry.url || entry.sourceUrl);
    if (!url || !corpusMeta || !corpusMeta[url]) continue;
    const meta = corpusMeta[url];
    out.push({
      url,
      capturedAt: meta.capturedAt,
      sha256Short: meta.sha256Short || String(meta.sha256 || '').slice(0, 12),
      freshness: freshnessOf(meta.capturedAt, now),
    });
  }
  return out;
}

module.exports = {
  FRESH_WINDOW_MS,
  sha256Hex,
  freshnessOf,
  ageHoursOf,
  snapshotMeta,
  freshnessLabel,
  verdictFreshness,
};
