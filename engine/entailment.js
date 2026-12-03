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
function deterministicScore(claim, evidence, pageText) {
  const overlap = lexicalOverlap(claim, evidence);
  const numeric = numericConsistency(claim, evidence);
  const span = pageText ? spanMatch(evidence, pageText) : null;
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

function combineVerdict({ deterministic, blind, falsifications }) {
  const reasons = [];
  const falsified = Array.isArray(falsifications) && falsifications.length > 0;

  if (falsified) {
    reasons.push(`Falsification hop found contradicting span (${falsifications[0].reason}).`);
    return { status: 'contradicted', score: 0.05, reasons };
  }

  const det = deterministic || { score: 0, numericOk: true, spanMatch: null };
  if (det.spanMatch === false) reasons.push('Evidence span not found verbatim in fetched page text.');
  if (!det.numericOk) reasons.push(`Claim numbers missing from evidence: ${(det.missingNumbers || []).join(', ')}.`);

  if (!blind || typeof blind.label !== 'string') {
    // Deterministic-only fallback (offline/demo): be conservative.
    if (det.score >= 0.85 && det.numericOk && det.spanMatch !== false) {
      return { status: 'supported_by_cited_evidence', score: det.score, reasons };
    }
    if (det.score >= 0.5) return { status: 'partially_supported', score: det.score, reasons };
    return { status: 'unsupported', score: det.score, reasons };
  }

  const confidence = typeof blind.confidence === 'number' ? blind.confidence : 0.5;
  if (blind.rationale) reasons.push(`Blind entailment: ${blind.rationale}`);

  switch (blind.label) {
    case 'contradicted':
      return { status: 'contradicted', score: 0.05, reasons };
    case 'entailed':
      if (det.numericOk && det.spanMatch !== false && det.score >= 0.4) {
        return { status: 'supported_by_cited_evidence', score: Math.min(1, 0.6 + 0.4 * confidence), reasons };
      }
      if (det.numericOk && det.overlap >= 0.6) {
        reasons.push('Span paraphrased but blind entailment and lexical overlap agree; accepted as supported.');
        return { status: 'supported_by_cited_evidence', score: Math.min(1, 0.55 + 0.4 * confidence), reasons };
      }
      reasons.push('Blind verifier said entailed but deterministic checks disagree; downgraded.');
      return { status: 'partially_supported', score: 0.5, reasons };
    case 'partially_entailed':
      return { status: 'partially_supported', score: 0.45 + 0.2 * confidence, reasons };
    default:
      return { status: 'unsupported', score: Math.min(0.3, det.score), reasons };
  }
}

// Full CLBE-SF audit of one claim. `verifyBlind(claim, evidence)` is an
// optional async callback returning the blind label object (or null).
async function auditClaim({ claim, evidence, pageText, corpusTexts, verifyBlind }) {
  const deterministic = deterministicScore(claim, evidence, pageText);
  const falsifications = falsificationCandidates(claim, corpusTexts || (pageText ? [pageText] : []));
  let blind = null;
  if (typeof verifyBlind === 'function') {
    try {
      blind = await verifyBlind(claim, evidence);
    } catch {
      blind = null;
    }
  }
  const combined = combineVerdict({ deterministic, blind, falsifications });
  return {
    status: combined.status,
    entailmentScore: Number(combined.score.toFixed(3)),
    spanMatch: deterministic.spanMatch,
    lexicalOverlap: Number(deterministic.overlap.toFixed(3)),
    numericOk: deterministic.numericOk,
    blindLabel: blind ? blind.label : null,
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
};
