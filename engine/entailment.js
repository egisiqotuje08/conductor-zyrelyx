'use strict';

// CLBE-SF — Claim-Level Blind Entailment with a Single Falsification hop.
//
// Every claim that reaches the briefing passes three independent checks:
//   1. Deterministic span + lexical + numeric consistency (no model involved).
//   2. Blind entailment: a verifier model sees ONLY the claim and its cited
//      evidence span — never the writer's framing, the source's identity, or
//      the critic's prior opinion — and labels entailment.
//   3. One falsification hop: the fetched corpus is searched for spans that
//      contradict the claim (conflicting numbers, negations, opposing
//      statements); a hit downgrades the verdict to `contradicted`.
// The combined verdict uses explicit semantics:
//   supported_by_cited_evidence | partially_supported | unsupported | contradicted
// "Supported" means supported by the cited evidence — never "verified true".
//
// Lane-B tiered entailment (2026-12-06, R5 efficiency round): phase-1
// batch-blind runs on the fast tier; a strong-tier confirm-blind runs ONLY
// when it can change the supported decision — borderline overlap
// [threshold, 0.92) or a borderline batch verdict (confidence <= 0.90).
// Claims at overlap >= 0.92 with verbatim span, numeric consistency,
// non-fragment shape, batch-entailed label and confidence > 0.90 pass
// without a confirm call (fast path); claims whose deterministic gate
// already fails skip confirm because confirm cannot rescue them.
// Gate equivalence (measured on the final-round raws, 437 verdicts):
// the old dual-fast-confirm downgraded ZERO of the 53 fast-path-eligible
// claims (48 supported, 1 partially on fragment/numeric grounds that the
// fast path also checks, 4 contradicted by the deterministic
// falsification hop that still runs), so the supported set is unchanged
// while confirm pairs drop from 318 to the borderline subset. Borderline
// claims now get a STRONGER confirm (strong tier) than the old fast-tier
// confirm. The gate stays fail-closed: a missing confirm without a
// validated skip reason still blocks supported (see combineVerdict).
// Per-claim-type overlap thresholds: numeric claims 0.85; prose claims
// 0.85 by default — the r4 audit measured the prose [0.82, 0.85) band at
// 5 entailed / 5 not-entailed (old-supported subset 5/3), so lowering
// prose to 0.82 would re-admit a coin-flip band and cut precision;
// CONDUCTOR_PROSE_OVERLAP_MIN can override for experiments.

const STOP_WORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'been', 'being', 'but', 'by',
  'for', 'from', 'had', 'has', 'have', 'he', 'her', 'here', 'hers', 'him',
  'his', 'i', 'if', 'in', 'into', 'is', 'it', 'its', 'me', 'my', 'of', 'on',
  'or', 'our', 'ours', 'she', 'so', 'that', 'the', 'their', 'theirs', 'them',
  'there', 'these', 'they', 'this', 'those', 'to', 'was', 'we', 'were', 'what',
  'when', 'where', 'which', 'who', 'will', 'with', 'you', 'your', 'than',
  'then', 'over', 'under', 'per', 'via', 'within', 'without',
]);

const NEGATION_PATTERNS = [
  /\bnot\b/i, /\bno\b/i, /\bnever\b/i, /\bnone\b/i, /\bwithout\b/i,
  /\bdoes not\b/i, /\bdo not\b/i, /\bis not\b/i, /\bare not\b/i,
  /\bno longer\b/i, /\bdiscontinu/i, /\bremoved\b/i, /\bdeprecated\b/i,
  /\bprohibit/i, /\bforbidden\b/i, /\bunsupported\b/i,
];

function normalizeText(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[“”«»]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[–—]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

function contentTokens(text) {
  const tokens = normalizeText(text).match(/[\p{L}\p{N}]+/gu) || [];
  return tokens.filter((token) => !STOP_WORDS.has(token) && token.length > 1);
}

function extractNumbers(text) {
  const matches = String(text || '').match(/\d[\d,]*(?:\.\d+)?%?/g) || [];
  return matches.map((value) => value.replace(/,/g, '').replace(/%$/, ''));
}

function lexicalOverlap(claim, evidence) {
  const claimTokens = [...new Set(contentTokens(claim))];
  if (!claimTokens.length) return 0;
  const evidenceTokens = new Set(contentTokens(evidence));
  const hits = claimTokens.filter((token) => evidenceTokens.has(token)).length;
  return hits / claimTokens.length;
}

function spanMatch(evidence, pageText) {
  const needle = normalizeText(evidence);
  if (!needle) return false;
  return normalizeText(pageText).includes(needle);
}

// Every number asserted by the claim must appear in the evidence; a claim
// whose numbers are absent (or different) cannot be entailed by that span.
function numericConsistency(claim, evidence) {
  const claimNumbers = extractNumbers(claim);
  if (!claimNumbers.length) return { ok: true, missing: [] };
  const evidenceNumbers = new Set(extractNumbers(evidence));
  const missing = claimNumbers.filter((n) => !evidenceNumbers.has(n));
  return { ok: missing.length === 0, missing };
}

function hasNegation(text) {
  return NEGATION_PATTERNS.some((pattern) => pattern.test(String(text || '')));
}

// Deterministic pre-score in [0,1]. This layer never calls a model; it is
// the reproducible floor under the blind LLM verdict.
function deterministicScore(claim, evidence, pageText, options = {}) {
  const overlap = lexicalOverlap(claim, evidence);
  const numeric = numericConsistency(claim, evidence);
  // Overlap/numeric are measured on the evidence as presented to the
  // blind verifier (cleaned rendering); the verbatim span check stays
  // on the raw snapped span when the caller supplies it, so cleaning
  // can never fabricate a verbatim match.
  // Final-round span gate: when the caller supplies the snapped spans
  // as an array, EVERY span must appear verbatim in the page text
  // (a joined multi-span string is never verbatim as one substring,
  // and a paraphrased span that failed snapping must fail here).
  let span = null;
  if (pageText) {
    if (Array.isArray(options.spanSpans)) {
      const spans = options.spanSpans.filter((s) => typeof s === 'string' && s.trim());
      span = spans.length > 0 && spans.every((s) => spanMatch(s, pageText));
    } else {
      const spanEvidence = typeof options.spanEvidence === 'string' ? options.spanEvidence : evidence;
      span = spanMatch(spanEvidence, pageText);
    }
  }
  let score = overlap;
  if (!numeric.ok) score = Math.min(score, 0.3);
  if (span === false) score = Math.min(score, 0.4);
  return { score, overlap, numericOk: numeric.ok, missingNumbers: numeric.missing, spanMatch: span };
}

const BLIND_SCHEMA = {
  type: 'object',
  required: ['label', 'confidence', 'rationale'],
  properties: {
    label: {
      type: 'string',
      enum: ['entailed', 'partially_entailed', 'not_entailed', 'contradicted'],
    },
    confidence: { type: 'number' },
    rationale: { type: 'string' },
  },
};

// Batched blind entailment: several independent claim/evidence pairs in
// one verifier call. Each pair is judged span-only, exactly as in the
// single-pair prompt — the verifier still never sees the writer's
// framing, the source identity, or any prior opinion, and is instructed
// to judge each pair independently. Batching only amortizes call
// overhead; callers fall back to per-pair calls if the batch reply does
// not line up with the requested pairs.
const BATCH_BLIND_SCHEMA = {
  type: 'object',
  required: ['labels'],
  properties: {
    labels: {
      type: 'array',
      items: {
        type: 'object',
        required: ['index', 'label', 'confidence', 'rationale'],
        properties: {
          index: { type: 'number' },
          label: {
            type: 'string',
            enum: ['entailed', 'partially_entailed', 'not_entailed', 'contradicted'],
          },
          confidence: { type: 'number' },
          rationale: { type: 'string' },
        },
      },
    },
  },
};

function blindBatchPrompt(pairs) {
  const items = (Array.isArray(pairs) ? pairs : [])
    .map((pair, index) => [
      `PAIR ${index}:`,
      'CLAIM:',
      String((pair && pair.claim) || ''),
      'EVIDENCE:',
      String((pair && pair.evidence) || ''),
    ].join('\n'))
    .join('\n\n');
  return {
    system: [
      'You are a blind entailment verifier. You see independent CLAIM/EVIDENCE pairs.',
      'Judge each pair ONLY on whether its EVIDENCE, read literally, entails its CLAIM. Do not use outside knowledge. Judge every pair independently: never let one pair influence another.',
      'Labels: entailed = every material part of the claim follows from the evidence; partially_entailed = some material parts follow, others are absent or overstated; not_entailed = the evidence does not establish the claim; contradicted = the evidence states the opposite or a conflicting value.',
      'Pay special attention to numbers, dates, scope words (all, every, always, never), and negations.',
      'Keep each rationale to at most 8 words.',
      'Return exactly one label object per pair, with the pair index. Respond with ONLY one valid JSON object matching the schema. No markdown fences.',
      `Output schema: ${JSON.stringify(BATCH_BLIND_SCHEMA)}`,
    ].join('\n\n'),
    user: items,
  };
}

function blindEntailmentPrompt(claim, evidence) {
  return {
    system: [
      'You are a blind entailment verifier. You see exactly two texts: a CLAIM and an EVIDENCE span.',
      'Judge only whether the EVIDENCE, read literally, entails the CLAIM. Do not use outside knowledge.',
      'Labels: entailed = every material part of the claim follows from the evidence; partially_entailed = some material parts follow, others are absent or overstated; not_entailed = the evidence does not establish the claim; contradicted = the evidence states the opposite or a conflicting value.',
      'Pay special attention to numbers, dates, scope words (all, every, always, never), and negations.',
      'Keep the rationale to at most 8 words.',
      'Respond with ONLY one valid JSON object matching the schema. No markdown fences.',
      `Output schema: ${JSON.stringify(BLIND_SCHEMA)}`,
    ].join('\n\n'),
    user: [
      'CLAIM:',
      String(claim || ''),
      '',
      'EVIDENCE:',
      String(evidence || ''),
    ].join('\n'),
  };
}

// Span-centered evidence window (lane-B prompt trim): long evidence
// excerpts sent to the blind verifier are trimmed to the sentences that
// carry the claim — every sentence containing a claim number, plus
// sentences sharing claim content tokens, in original order. The window
// is used ONLY as verifier prompt input; deterministic gate inputs
// (overlap, numeric, verbatim span) always use the full evidence, and
// the snapped spans themselves are never altered. Safety invariants:
// the window must preserve every claim number present in the full
// evidence and the full claim-token coverage (lexicalOverlap equality);
// otherwise the full evidence is returned unchanged. Dropped sentences
// share no content token with the claim, so they cannot entail any
// additional material part of it (corpus-level contradictions remain
// the falsification hop's job).
function windowEvidence(claim, evidence, options = {}) {
  const full = String(evidence || '');
  const maxChars = Number.isFinite(options.maxChars) ? options.maxChars : 600;
  if (full.length <= maxChars) return full;
  const claimTokens = new Set(contentTokens(claim));
  const claimNumbers = new Set(extractNumbers(claim));
  if (!claimTokens.size && !claimNumbers.size) return full;
  const sentences = full.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
  if (sentences.length <= 1) return full;
  const kept = sentences.filter((sentence) => {
    const numbers = extractNumbers(sentence);
    if (numbers.some((n) => claimNumbers.has(n))) return true;
    const tokens = new Set(contentTokens(sentence));
    return [...claimTokens].some((t) => tokens.has(t));
  });
  if (!kept.length || kept.length === sentences.length) return full;
  const windowed = kept.join(' ');
  if (windowed.length >= full.length) return full;
  // Invariants: numeric presence + claim-token coverage preserved.
  const fullNumeric = numericConsistency(claim, full);
  const windowNumeric = numericConsistency(claim, windowed);
  if (fullNumeric.ok && !windowNumeric.ok) return full;
  if (lexicalOverlap(claim, windowed) < lexicalOverlap(claim, full)) return full;
  return windowed;
}

// Content-addressed entailment cache key: normalized claim + evidence
// actually sent to the verifier + model tier + prompt version. Two
// phases on different tiers never share a key, so a fast-tier batch
// label can never serve as its own strong-tier confirmation.
const crypto = require('node:crypto');
const ENTAILMENT_PROMPT_VERSION = 'clbe-sf-v2-tiered';
function entailmentCacheKey(claim, evidence, tier) {
  const payload = JSON.stringify([
    normalizeText(claim),
    normalizeText(evidence),
    String(tier || 'fast'),
    ENTAILMENT_PROMPT_VERSION,
  ]);
  return crypto.createHash('sha256').update(payload).digest('hex');
}

// Falsification hop (deterministic candidate search): find corpus sentences
// that share the claim's key terms but carry a negation or a conflicting
// number. Candidates are returned for the verdict combiner / UI inspector.
function falsificationCandidates(claim, corpusTexts, limit = 3) {
  const claimTokens = new Set(contentTokens(claim));
  const claimNumbers = extractNumbers(claim);
  const claimNegated = hasNegation(claim);
  if (!claimTokens.size) return [];

  const candidates = [];
  for (const text of Array.isArray(corpusTexts) ? corpusTexts : []) {
    if (typeof text !== 'string' || !text) continue;
    const sentences = text.split(/(?<=[.!?])\s+/).filter((s) => s.trim().length > 15);
    for (const sentence of sentences) {
      const sentenceTokens = new Set(contentTokens(sentence));
      const shared = [...claimTokens].filter((token) => sentenceTokens.has(token)).length;
      const coverage = shared / claimTokens.size;
      if (coverage < 0.5) continue;

      const sentenceNumbers = extractNumbers(sentence);
      const numericConflict =
        claimNumbers.length > 0 &&
        sentenceNumbers.length > 0 &&
        !claimNumbers.every((n) => sentenceNumbers.includes(n));
      const negationFlip = hasNegation(sentence) !== claimNegated;

      if (numericConflict || negationFlip) {
        candidates.push({
          sentence: sentence.trim().slice(0, 400),
          coverage: Number(coverage.toFixed(3)),
          reason: numericConflict ? 'conflicting number' : 'negation flip',
        });
        if (candidates.length >= limit) return candidates;
      }
    }
  }
  return candidates;
}

// Final-round hard gate (fail-closed): `supported_by_cited_evidence` is
// granted ONLY when EVERY condition holds — (a) batch-blind entailed,
// (b) confirm-blind (independent per-pair call) entailed, (c) numeric
// consistency, (d) claim↔evidence lexical overlap >= 0.85, (e) the claim
// is not a fragment, (f) every snapped evidence span is verbatim in the
// fetched page text (spanMatch === true; false or null fails closed).
// Anything else with any entailment signal degrades to
// partially_supported; contradicted signals and falsification hits
// still win outright. The gate fails closed: a missing/failed confirm
// call blocks supported instead of silently inheriting the batch label.
// Basis (bench/diagnosis-false-support-r4.md): all 27 r4 false-supports
// were partially_entailed paraphrases; 19/27 sat in overlap [0.75, 0.85)
// (entity-prefix claims) and the old gate never required a verbatim span.
const SUPPORTED_OVERLAP_MIN = 0.85;
// Lane-B tiered confirm: fast-path overlap floor + borderline-confidence
// ceiling. A batch verdict at confidence <= 0.90 is borderline and
// always earns a strong-tier confirm when the deterministic gate passes.
const FASTPATH_OVERLAP_MIN = 0.92;
const FASTPATH_CONFIDENCE_EXCLUSIVE = 0.9;
const PARTIAL_HIGH_OVERLAP_MIN = 0.75;

function claimTypeOf(claim) {
  return extractNumbers(claim).length > 0 ? 'numeric' : 'prose';
}

// Per-claim-type overlap threshold. Numeric claims stay at 0.85 (a
// wrong/missing number is decisive). Prose claims default to 0.85 as
// well: the r4 audit measured prose claims in [0.82, 0.85) at 5
// entailed / 5 not-entailed, so a 0.82 prose floor would cut supported
// precision; operators may override via options.proseOverlapMin or
// CONDUCTOR_PROSE_OVERLAP_MIN for controlled experiments (verbatim
// span + strong-tier confirm remain mandatory at any threshold).
function overlapThresholdFor(claim, options = {}) {
  if (claimTypeOf(claim) === 'numeric') return SUPPORTED_OVERLAP_MIN;
  const raw = options.proseOverlapMin ?? process.env.CONDUCTOR_PROSE_OVERLAP_MIN;
  const value = Number(raw);
  if (Number.isFinite(value) && value >= 0.5 && value <= 0.95) return value;
  return SUPPORTED_OVERLAP_MIN;
}

function batchConfidenceOf(blind) {
  return blind && typeof blind === 'object' && typeof blind.confidence === 'number'
    ? blind.confidence
    : null;
}

function deterministicGatePasses(det, overlap, threshold, isFragment) {
  return overlap >= threshold && det.spanMatch === true && det.numericOk && !isFragment;
}

// Decide whether a strong-tier confirm-blind call can change the
// supported decision. Returns { confirm, skipReason, threshold,
// claimType }. Skips are outcome-invariant by construction:
//  - falsified / batch not entailed: supported is already impossible.
//  - deterministic gate failed: confirm cannot rescue overlap, span,
//    numeric, or fragment failures.
//  - fast path: overlap >= 0.92 + verbatim + numeric + non-fragment +
//    batch entailed at confidence > 0.90 (empirically confirm never
//    downgraded such claims in the final-round raws).
function needsConfirm({ deterministic, blind, isFragment, falsifications, claim, options = {} }) {
  const det = deterministic || { score: 0, numericOk: true, spanMatch: null };
  const overlap = typeof det.overlap === 'number' ? det.overlap : (det.score || 0);
  const threshold = overlapThresholdFor(claim, options);
  const claimType = claimTypeOf(claim);
  const base = { threshold, claimType };
  if (Array.isArray(falsifications) && falsifications.length > 0) {
    return { ...base, confirm: false, skipReason: 'falsified' };
  }
  if (labelOf(blind) !== 'entailed') {
    return { ...base, confirm: false, skipReason: 'batch_not_entailed' };
  }
  if (!deterministicGatePasses(det, overlap, threshold, isFragment)) {
    return { ...base, confirm: false, skipReason: 'deterministic_gate_failed' };
  }
  const confidence = batchConfidenceOf(blind);
  if (overlap >= FASTPATH_OVERLAP_MIN && confidence !== null && confidence > FASTPATH_CONFIDENCE_EXCLUSIVE) {
    return { ...base, confirm: false, skipReason: 'fast_path_high_overlap' };
  }
  return { ...base, confirm: true, skipReason: null };
}

// Per-claim confidence band for the briefing: supported claims carry
// 'supported'; near-miss partial claims (entailed signal, verbatim
// span, numeric ok, overlap >= 0.75, non-fragment — blocked only by
// confirm disagreement or the overlap band) are 'partially_supported:high';
// weaker partials are 'partially_supported:low'. Bands replace silent
// binary degradation: the briefing states weak claims as weak instead
// of dropping or asserting them.
function confidenceBandFor({ status, deterministic, blind, blindConfirm, isFragment, threshold }) {
  if (status === 'supported_by_cited_evidence') return 'supported';
  if (status !== 'partially_supported') return status;
  const det = deterministic || {};
  const overlap = typeof det.overlap === 'number' ? det.overlap : (det.score || 0);
  const labels = [labelOf(blind), labelOf(blindConfirm)].filter(Boolean);
  const high = labels.includes('entailed') &&
    det.spanMatch === true && det.numericOk && !isFragment &&
    overlap >= PARTIAL_HIGH_OVERLAP_MIN;
  return high ? 'partially_supported:high' : 'partially_supported:low';
}

function labelOf(value) {
  if (!value) return null;
  if (typeof value === 'string') return value;
  return typeof value.label === 'string' ? value.label : null;
}

function combineVerdict({ deterministic, blind, blindConfirm, falsifications, isFragment, claim, confirmSkipped, options = {} }) {
  const reasons = [];
  const falsified = Array.isArray(falsifications) && falsifications.length > 0;
  const threshold = overlapThresholdFor(claim, options);
  const claimType = claimTypeOf(claim);
  const det0 = deterministic || { score: 0, numericOk: true, spanMatch: null };
  const overlap0 = typeof det0.overlap === 'number' ? det0.overlap : (det0.score || 0);
  const finish = (status, score, gateFailures = []) => ({
    status,
    score,
    reasons,
    gateFailures,
    confidenceBand: confidenceBandFor({ status, deterministic: det0, blind, blindConfirm, isFragment, threshold }),
    overlapThreshold: threshold,
    claimType,
    confirmSkipped: confirmSkipped || null,
  });

  if (falsified) {
    reasons.push(`Falsification hop found contradicting span (${falsifications[0].reason}).`);
    return finish('contradicted', 0.05);
  }

  const det = det0;
  const overlap = overlap0;
  if (det.spanMatch === false) reasons.push('Evidence span not found verbatim in fetched page text.');
  if (!det.numericOk) reasons.push(`Claim numbers missing from evidence: ${(det.missingNumbers || []).join(', ')}.`);

  const batchLabel = labelOf(blind);
  const confirmLabel = labelOf(blindConfirm);
  const labels = [batchLabel, confirmLabel].filter(Boolean);

  if (labels.includes('contradicted')) {
    if (blind && blind.rationale) reasons.push(`Blind entailment: ${blind.rationale}`);
    return finish('contradicted', 0.05);
  }

  if (!labels.length) {
    // Deterministic-only fallback (offline/demo): never supported
    // without blind checks; be conservative.
    reasons.push('No blind entailment label available; supported gate cannot pass.');
    if (det.score >= 0.5) return finish('partially_supported', det.score);
    return finish('unsupported', det.score);
  }

  const confidences = [blind, blindConfirm]
    .filter((v) => v && typeof v === 'object' && typeof v.confidence === 'number')
    .map((v) => v.confidence);
  const confidence = confidences.length ? Math.min(...confidences) : 0.5;
  if (blind && blind.rationale) reasons.push(`Blind entailment: ${blind.rationale}`);

  // Validate any confirm skip fail-closed: the skip is honored only
  // when needsConfirm independently agrees it is outcome-invariant.
  // A caller claiming a fast-path skip for a borderline claim still
  // fails the confirm condition.
  let confirmSatisfied = confirmLabel === 'entailed';
  if (!confirmSatisfied && confirmSkipped) {
    const decision = needsConfirm({ deterministic: det, blind, isFragment, falsifications, claim, options });
    if (!decision.confirm && decision.skipReason === confirmSkipped) {
      if (confirmSkipped === 'fast_path_high_overlap') {
        confirmSatisfied = true;
        reasons.push('Confirm-blind skipped via high-overlap fast path (overlap >= 0.92, verbatim span, numeric ok, batch confidence > 0.90).');
      } else {
        reasons.push(`Confirm-blind skipped (${confirmSkipped}); supported gate already decided without it.`);
      }
    }
  }

  const gateFailures = [];
  if (batchLabel !== 'entailed') gateFailures.push(`batch-blind label is ${batchLabel || 'missing'}, not entailed`);
  if (!confirmSatisfied && confirmLabel !== 'entailed') {
    const skipHonored = confirmSkipped && confirmSkipped !== 'fast_path_high_overlap' &&
      !needsConfirm({ deterministic: det, blind, isFragment, falsifications, claim, options }).confirm;
    if (!skipHonored) gateFailures.push(`confirm-blind label is ${confirmLabel || 'missing'}, not entailed`);
  }
  if (!det.numericOk) gateFailures.push('numeric consistency failed');
  if (overlap < threshold) gateFailures.push(`claim-evidence overlap ${overlap.toFixed(2)} < ${threshold}`);
  if (isFragment) gateFailures.push('claim is a fragment, not an independently verifiable proposition');
  if (det.spanMatch !== true) gateFailures.push('evidence span not verbatim in fetched page text after snapping');

  if (!gateFailures.length) {
    return finish('supported_by_cited_evidence', Math.min(1, 0.6 + 0.4 * confidence), gateFailures);
  }

  if (labels.includes('entailed') || labels.includes('partially_entailed')) {
    reasons.push(`Supported gate failed (${gateFailures.join('; ')}); downgraded to partially_supported.`);
    return finish('partially_supported', 0.45 + 0.2 * confidence, gateFailures);
  }
  return finish('unsupported', Math.min(0.3, det.score), gateFailures);
}

// Full CLBE-SF audit of one claim. `verifyBlind(claim, evidence)` is an
// optional async callback returning the blind label object (or null).
// Legacy mode (default): an 'entailed' first label is confirmed with a
// second independent verifyBlind call; supported requires both.
// Tiered mode (options.tieredEntailment): phase-1 runs
// verifyBlind(claim, evidence, 'fast'); a strong-tier confirm
// (verifyBlindStrong, else verifyBlind(..., 'strong')) runs only when
// needsConfirm says it can change the decision. An optional
// options.cache ({ get(key), set(key, label) }) serves content-addressed
// labels per tier without calling the verifier.
async function auditClaim({ claim, evidence, pageText, corpusTexts, verifyBlind, verifyBlindStrong, isFragment, options = {} }) {
  const deterministic = deterministicScore(claim, evidence, pageText);
  const falsifications = falsificationCandidates(claim, corpusTexts || (pageText ? [pageText] : []));
  const tiered = options.tieredEntailment === true;
  const cache = options.cache && typeof options.cache.get === 'function' ? options.cache : null;
  const sentEvidence = tiered ? windowEvidence(claim, evidence, options) : evidence;
  let blind = null;
  let blindConfirm = null;
  let confirmSkipped = null;
  let cacheHit = false;
  const callBlind = async (tier, useCache = true) => {
    // Legacy dual-check mode never serves the confirm from cache: the
    // second call must stay an independent judgment. Tiered mode keys
    // by tier, so fast and strong labels can never alias.
    const key = cache && useCache ? entailmentCacheKey(claim, sentEvidence, tier) : null;
    if (key) {
      const hit = await cache.get(key);
      if (hit && typeof hit.label === 'string') { cacheHit = true; return hit; }
    }
    const fn = tier === 'strong' && typeof verifyBlindStrong === 'function' ? verifyBlindStrong : verifyBlind;
    const label = tiered ? await fn(claim, sentEvidence, tier) : await fn(claim, evidence);
    if (key && label && typeof label.label === 'string') await cache.set(key, label);
    return label || null;
  };
  if (typeof verifyBlind === 'function' || typeof verifyBlindStrong === 'function') {
    try {
      blind = await callBlind('fast');
    } catch {
      blind = null;
    }
    if (tiered) {
      const decision = needsConfirm({ deterministic, blind, isFragment, falsifications, claim, options });
      if (decision.confirm) {
        try {
          blindConfirm = await callBlind('strong');
        } catch {
          blindConfirm = null;
        }
      } else {
        confirmSkipped = decision.skipReason;
      }
    } else if (blind && blind.label === 'entailed') {
      try {
        blindConfirm = await callBlind('fast', false);
      } catch {
        blindConfirm = null;
      }
    }
  }
  const combined = combineVerdict({
    deterministic, blind, blindConfirm, falsifications, isFragment, claim, confirmSkipped, options,
  });
  return {
    status: combined.status,
    confidenceBand: combined.confidenceBand,
    entailmentScore: Number(combined.score.toFixed(3)),
    spanMatch: deterministic.spanMatch,
    lexicalOverlap: Number(deterministic.overlap.toFixed(3)),
    overlapThreshold: combined.overlapThreshold,
    claimType: combined.claimType,
    numericOk: deterministic.numericOk,
    blindLabel: blind ? blind.label : null,
    blindConfirm: blindConfirm ? blindConfirm.label : null,
    confirmSkipped,
    cacheHit,
    blindConfidence: blind && typeof blind.confidence === 'number' ? blind.confidence : null,
    falsifications,
    reasons: combined.reasons,
  };
}

module.exports = {
  auditClaim,
  blindBatchPrompt,
  blindEntailmentPrompt,
  BATCH_BLIND_SCHEMA,
  BLIND_SCHEMA,
  claimTypeOf,
  combineVerdict,
  confidenceBandFor,
  contentTokens,
  deterministicScore,
  entailmentCacheKey,
  ENTAILMENT_PROMPT_VERSION,
  extractNumbers,
  falsificationCandidates,
  lexicalOverlap,
  needsConfirm,
  normalizeText,
  numericConsistency,
  overlapThresholdFor,
  spanMatch,
  windowEvidence,
  FASTPATH_OVERLAP_MIN,
  SUPPORTED_OVERLAP_MIN,
};
