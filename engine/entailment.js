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

function labelOf(value) {
  if (!value) return null;
  if (typeof value === 'string') return value;
  return typeof value.label === 'string' ? value.label : null;
}

function combineVerdict({ deterministic, blind, blindConfirm, falsifications, isFragment }) {
  const reasons = [];
  const falsified = Array.isArray(falsifications) && falsifications.length > 0;

  if (falsified) {
    reasons.push(`Falsification hop found contradicting span (${falsifications[0].reason}).`);
    return { status: 'contradicted', score: 0.05, reasons };
  }

  const det = deterministic || { score: 0, numericOk: true, spanMatch: null };
  const overlap = typeof det.overlap === 'number' ? det.overlap : (det.score || 0);
  if (det.spanMatch === false) reasons.push('Evidence span not found verbatim in fetched page text.');
  if (!det.numericOk) reasons.push(`Claim numbers missing from evidence: ${(det.missingNumbers || []).join(', ')}.`);

  const batchLabel = labelOf(blind);
  const confirmLabel = labelOf(blindConfirm);
  const labels = [batchLabel, confirmLabel].filter(Boolean);

  if (labels.includes('contradicted')) {
    if (blind && blind.rationale) reasons.push(`Blind entailment: ${blind.rationale}`);
    return { status: 'contradicted', score: 0.05, reasons };
  }

  if (!labels.length) {
    // Deterministic-only fallback (offline/demo): never supported
    // without both blind checks; be conservative.
    reasons.push('No blind entailment label available; supported gate cannot pass.');
    if (det.score >= 0.5) return { status: 'partially_supported', score: det.score, reasons };
    return { status: 'unsupported', score: det.score, reasons };
  }

  const confidences = [blind, blindConfirm]
    .filter((v) => v && typeof v === 'object' && typeof v.confidence === 'number')
    .map((v) => v.confidence);
  const confidence = confidences.length ? Math.min(...confidences) : 0.5;
  if (blind && blind.rationale) reasons.push(`Blind entailment: ${blind.rationale}`);

  const gateFailures = [];
  if (batchLabel !== 'entailed') gateFailures.push(`batch-blind label is ${batchLabel || 'missing'}, not entailed`);
  if (confirmLabel !== 'entailed') gateFailures.push(`confirm-blind label is ${confirmLabel || 'missing'}, not entailed`);
  if (!det.numericOk) gateFailures.push('numeric consistency failed');
  if (overlap < SUPPORTED_OVERLAP_MIN) gateFailures.push(`claim-evidence overlap ${overlap.toFixed(2)} < ${SUPPORTED_OVERLAP_MIN}`);
  if (isFragment) gateFailures.push('claim is a fragment, not an independently verifiable proposition');
  if (det.spanMatch !== true) gateFailures.push('evidence span not verbatim in fetched page text after snapping');

  if (!gateFailures.length) {
    return { status: 'supported_by_cited_evidence', score: Math.min(1, 0.6 + 0.4 * confidence), reasons };
  }

  if (labels.includes('entailed') || labels.includes('partially_entailed')) {
    reasons.push(`Supported gate failed (${gateFailures.join('; ')}); downgraded to partially_supported.`);
    return { status: 'partially_supported', score: 0.45 + 0.2 * confidence, reasons };
  }
  return { status: 'unsupported', score: Math.min(0.3, det.score), reasons };
}

// Full CLBE-SF audit of one claim. `verifyBlind(claim, evidence)` is an
// optional async callback returning the blind label object (or null).
// An 'entailed' first label is confirmed with a second independent
// verifyBlind call; supported requires both (see combineVerdict gate).
async function auditClaim({ claim, evidence, pageText, corpusTexts, verifyBlind, isFragment }) {
  const deterministic = deterministicScore(claim, evidence, pageText);
  const falsifications = falsificationCandidates(claim, corpusTexts || (pageText ? [pageText] : []));
  let blind = null;
  let blindConfirm = null;
  if (typeof verifyBlind === 'function') {
    try {
      blind = await verifyBlind(claim, evidence);
    } catch {
      blind = null;
    }
    if (blind && blind.label === 'entailed') {
      try {
        blindConfirm = await verifyBlind(claim, evidence);
      } catch {
        blindConfirm = null;
      }
    }
  }
  const combined = combineVerdict({ deterministic, blind, blindConfirm, falsifications, isFragment });
  return {
    status: combined.status,
    entailmentScore: Number(combined.score.toFixed(3)),
    spanMatch: deterministic.spanMatch,
    lexicalOverlap: Number(deterministic.overlap.toFixed(3)),
    numericOk: deterministic.numericOk,
    blindLabel: blind ? blind.label : null,
    blindConfirm: blindConfirm ? blindConfirm.label : null,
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
  combineVerdict,
  contentTokens,
  deterministicScore,
  extractNumbers,
  falsificationCandidates,
  lexicalOverlap,
  numericConsistency,
  spanMatch,
  SUPPORTED_OVERLAP_MIN,
};
