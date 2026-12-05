'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const entailment = require('../engine/entailment');

const PAGE = [
  'Acme Cloud offers a 99.9% uptime SLA on the Pro plan.',
  'The Pro plan costs $49 per month and includes 10 seats.',
  'Acme does not sell customer data to third parties.',
  'Support responds within 4 hours on business days.',
  'The free plan includes 1 seat and community support only.',
].join(' ');

test('spanMatch is verbatim modulo case and whitespace', () => {
  assert.equal(entailment.spanMatch('offers a 99.9% uptime SLA', PAGE), true);
  assert.equal(entailment.spanMatch('OFFERS   A 99.9% UPTIME SLA', PAGE), true);
  assert.equal(entailment.spanMatch('offers a 99.99% uptime SLA', PAGE), false);
});

test('numericConsistency flags numbers absent from evidence', () => {
  assert.equal(entailment.numericConsistency('SLA is 99.9%', 'a 99.9% uptime SLA').ok, true);
  const bad = entailment.numericConsistency('SLA is 99.99%', 'a 99.9% uptime SLA');
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.missing, ['99.99']);
});

test('deterministicScore caps claims with wrong numbers', () => {
  const good = entailment.deterministicScore(
    'Pro plan costs $49 per month', 'The Pro plan costs $49 per month and includes 10 seats.', PAGE);
  const bad = entailment.deterministicScore(
    'Pro plan costs $39 per month', 'The Pro plan costs $49 per month and includes 10 seats.', PAGE);
  assert.ok(good.score > 0.8, `good score ${good.score}`);
  assert.ok(bad.score <= 0.3, `bad score ${bad.score}`);
});

test('falsification hop finds conflicting numbers and negation flips', () => {
  const numeric = entailment.falsificationCandidates(
    'The free plan includes 10 seats', [PAGE]);
  assert.ok(numeric.length >= 1, 'numeric conflict candidate found');

  const negation = entailment.falsificationCandidates(
    'Acme sells customer data to third parties', [PAGE]);
  assert.ok(negation.length >= 1, 'negation flip candidate found');
});

test('auditClaim: entailed claim with verbatim span is supported_by_cited_evidence', async () => {
  const audit = await entailment.auditClaim({
    claim: 'Acme Cloud offers a 99.9% uptime SLA on the Pro plan.',
    evidence: 'Acme Cloud offers a 99.9% uptime SLA on the Pro plan.',
    pageText: PAGE,
    corpusTexts: [PAGE],
    verifyBlind: async () => ({ label: 'entailed', confidence: 0.95, rationale: 'Direct match.' }),
  });
  assert.equal(audit.status, 'supported_by_cited_evidence');
  assert.equal(audit.spanMatch, true);
});

test('auditClaim: falsified claim is contradicted even if blind verifier errs', async () => {
  const audit = await entailment.auditClaim({
    claim: 'Acme sells customer data to third parties.',
    evidence: 'Acme does not sell customer data to third parties.',
    pageText: PAGE,
    corpusTexts: [PAGE],
    verifyBlind: async () => ({ label: 'entailed', confidence: 0.9, rationale: 'Wrong on purpose.' }),
  });
  assert.equal(audit.status, 'contradicted');
});

test('auditClaim: overstated scope is not fully supported', async () => {
  const audit = await entailment.auditClaim({
    claim: 'All Acme plans include 10 seats and 99.9% uptime.',
    evidence: 'The Pro plan costs $49 per month and includes 10 seats.',
    pageText: PAGE,
    corpusTexts: [PAGE],
    verifyBlind: async () => ({ label: 'partially_entailed', confidence: 0.8, rationale: 'Scope overstated.' }),
  });
  assert.equal(audit.status, 'partially_supported');
});

test('auditClaim: deterministic fallback without a blind verifier stays conservative', async () => {
  const audit = await entailment.auditClaim({
    claim: 'Acme guarantees same-day support responses for every customer.',
    evidence: 'Support responds within 4 hours on business days.',
    pageText: PAGE,
    corpusTexts: [PAGE],
    verifyBlind: null,
  });
  assert.notEqual(audit.status, 'supported_by_cited_evidence');
});

test('blindEntailmentPrompt hides framing and demands literal judgment', () => {
  const prompt = entailment.blindEntailmentPrompt('Claim X', 'Evidence Y');
  assert.match(prompt.system, /blind entailment verifier/i);
  assert.match(prompt.user, /CLAIM:\nClaim X/);
  assert.match(prompt.user, /EVIDENCE:\nEvidence Y/);
});

test('supported gate: dual-blind entailed + numericOk + overlap >= 0.85 + verbatim span passes', () => {
  const combined = entailment.combineVerdict({
    deterministic: { score: 0.9, overlap: 0.9, numericOk: true, spanMatch: true, missingNumbers: [] },
    blind: { label: 'entailed', confidence: 0.9 },
    blindConfirm: { label: 'entailed', confidence: 0.85 },
    falsifications: [],
    isFragment: false,
  });
  assert.equal(combined.status, 'supported_by_cited_evidence');
});

test('supported gate: missing confirm-blind fails closed to partially_supported', () => {
  const combined = entailment.combineVerdict({
    deterministic: { score: 0.95, overlap: 0.95, numericOk: true, spanMatch: true, missingNumbers: [] },
    blind: { label: 'entailed', confidence: 0.95 },
    blindConfirm: null,
    falsifications: [],
    isFragment: false,
  });
  assert.equal(combined.status, 'partially_supported');
  assert.match(combined.reasons.join(' '), /confirm-blind/);
});

test('supported gate: confirm-blind disagreement downgrades to partially_supported', () => {
  const combined = entailment.combineVerdict({
    deterministic: { score: 0.9, overlap: 0.9, numericOk: true, spanMatch: true, missingNumbers: [] },
    blind: { label: 'entailed', confidence: 0.9 },
    blindConfirm: { label: 'partially_entailed', confidence: 0.8 },
    falsifications: [],
    isFragment: false,
  });
  assert.equal(combined.status, 'partially_supported');
});

test('supported gate: overlap below 0.85 downgrades despite dual entailed', () => {
  const combined = entailment.combineVerdict({
    deterministic: { score: 0.7, overlap: 0.7, numericOk: true, spanMatch: true, missingNumbers: [] },
    blind: { label: 'entailed', confidence: 0.9 },
    blindConfirm: { label: 'entailed', confidence: 0.9 },
    falsifications: [],
    isFragment: false,
  });
  assert.equal(combined.status, 'partially_supported');
  assert.match(combined.reasons.join(' '), /overlap/);
});

test('final gate: overlap 0.80 (r4 entity-prefix band) downgrades despite dual entailed', () => {
  const combined = entailment.combineVerdict({
    deterministic: { score: 0.8, overlap: 0.8, numericOk: true, spanMatch: true, missingNumbers: [] },
    blind: { label: 'entailed', confidence: 0.9 },
    blindConfirm: { label: 'entailed', confidence: 0.9 },
    falsifications: [],
    isFragment: false,
  });
  assert.equal(combined.status, 'partially_supported');
  assert.match(combined.reasons.join(' '), /overlap 0\.80 < 0\.85/);
});

test('final gate: overlap exactly 0.85 passes the overlap condition', () => {
  const combined = entailment.combineVerdict({
    deterministic: { score: 0.85, overlap: 0.85, numericOk: true, spanMatch: true, missingNumbers: [] },
    blind: { label: 'entailed', confidence: 0.9 },
    blindConfirm: { label: 'entailed', confidence: 0.9 },
    falsifications: [],
    isFragment: false,
  });
  assert.equal(combined.status, 'supported_by_cited_evidence');
});

test('final gate: non-verbatim span (spanMatch false) downgrades despite dual entailed', () => {
  const combined = entailment.combineVerdict({
    deterministic: { score: 0.4, overlap: 0.95, numericOk: true, spanMatch: false, missingNumbers: [] },
    blind: { label: 'entailed', confidence: 0.95 },
    blindConfirm: { label: 'entailed', confidence: 0.95 },
    falsifications: [],
    isFragment: false,
  });
  assert.equal(combined.status, 'partially_supported');
  assert.match(combined.reasons.join(' '), /not verbatim/);
});

test('final gate: unverifiable span (spanMatch null, no page text) fails closed', () => {
  const combined = entailment.combineVerdict({
    deterministic: { score: 0.95, overlap: 0.95, numericOk: true, spanMatch: null, missingNumbers: [] },
    blind: { label: 'entailed', confidence: 0.95 },
    blindConfirm: { label: 'entailed', confidence: 0.95 },
    falsifications: [],
    isFragment: false,
  });
  assert.equal(combined.status, 'partially_supported');
  assert.match(combined.reasons.join(' '), /not verbatim/);
});

test('final gate: batch-blind partially_entailed cannot be supported even with entailed confirm', () => {
  const combined = entailment.combineVerdict({
    deterministic: { score: 0.95, overlap: 0.95, numericOk: true, spanMatch: true, missingNumbers: [] },
    blind: { label: 'partially_entailed', confidence: 0.9 },
    blindConfirm: { label: 'entailed', confidence: 0.9 },
    falsifications: [],
    isFragment: false,
  });
  assert.equal(combined.status, 'partially_supported');
  assert.match(combined.reasons.join(' '), /batch-blind/);
});

test('deterministicScore: multi-span evidence passes only when every snapped span is verbatim', () => {
  const allVerbatim = entailment.deterministicScore(
    'Pro plan costs $49 per month and support responds within 4 hours',
    'The Pro plan costs $49 per month and includes 10 seats.\nSupport responds within 4 hours on business days.',
    PAGE,
    { spanSpans: ['The Pro plan costs $49 per month and includes 10 seats.', 'Support responds within 4 hours on business days.'] });
  assert.equal(allVerbatim.spanMatch, true);
  const oneParaphrased = entailment.deterministicScore(
    'Pro plan costs $49 per month and support responds within 4 hours',
    'The Pro plan costs $49 per month and includes 10 seats.\nSupport answers within four hours on weekdays.',
    PAGE,
    { spanSpans: ['The Pro plan costs $49 per month and includes 10 seats.', 'Support answers within four hours on weekdays.'] });
  assert.equal(oneParaphrased.spanMatch, false);
  const noSpans = entailment.deterministicScore(
    'Pro plan costs $49 per month', '', PAGE, { spanSpans: [] });
  assert.equal(noSpans.spanMatch, false);
});

test('auditClaim: entity-prefix paraphrase at overlap 0.75 is partially_supported under final gate', async () => {
  const audit = await entailment.auditClaim({
    claim: 'Acme status site is protected by reCAPTCHA.',
    evidence: 'This site is protected by reCAPTCHA',
    pageText: `${PAGE} This site is protected by reCAPTCHA`,
    corpusTexts: [`${PAGE} This site is protected by reCAPTCHA`],
    verifyBlind: async () => ({ label: 'entailed', confidence: 0.9, rationale: 'Verifier over-accepts prefix.' }),
  });
  assert.equal(audit.status, 'partially_supported');
});

test('supported gate: numeric mismatch and fragment claims cannot be supported', () => {
  const numeric = entailment.combineVerdict({
    deterministic: { score: 0.3, overlap: 0.9, numericOk: false, spanMatch: true, missingNumbers: ['99.99'] },
    blind: { label: 'entailed', confidence: 0.9 },
    blindConfirm: { label: 'entailed', confidence: 0.9 },
    falsifications: [],
    isFragment: false,
  });
  assert.equal(numeric.status, 'partially_supported');
  const fragment = entailment.combineVerdict({
    deterministic: { score: 0.95, overlap: 0.95, numericOk: true, spanMatch: true, missingNumbers: [] },
    blind: { label: 'entailed', confidence: 0.9 },
    blindConfirm: { label: 'entailed', confidence: 0.9 },
    falsifications: [],
    isFragment: true,
  });
  assert.equal(fragment.status, 'partially_supported');
  assert.match(fragment.reasons.join(' '), /fragment/);
});

test('supported gate: contradicted blind label wins over entailed batch', () => {
  const combined = entailment.combineVerdict({
    deterministic: { score: 0.9, overlap: 0.9, numericOk: true, spanMatch: true, missingNumbers: [] },
    blind: { label: 'entailed', confidence: 0.9 },
    blindConfirm: { label: 'contradicted', confidence: 0.9 },
    falsifications: [],
    isFragment: false,
  });
  assert.equal(combined.status, 'contradicted');
});

test('supported gate: no blind labels never yields supported, even at perfect overlap', () => {
  const combined = entailment.combineVerdict({
    deterministic: { score: 1, overlap: 1, numericOk: true, spanMatch: true, missingNumbers: [] },
    blind: null,
    blindConfirm: null,
    falsifications: [],
    isFragment: false,
  });
  assert.notEqual(combined.status, 'supported_by_cited_evidence');
});

test('auditClaim: confirm-blind downgrade blocks supported', async () => {
  let calls = 0;
  const audit = await entailment.auditClaim({
    claim: 'Acme Cloud offers a 99.9% uptime SLA on the Pro plan.',
    evidence: 'Acme Cloud offers a 99.9% uptime SLA on the Pro plan.',
    pageText: PAGE,
    corpusTexts: [PAGE],
    verifyBlind: async () => {
      calls += 1;
      return calls === 1
        ? { label: 'entailed', confidence: 0.9, rationale: 'Batch says entailed.' }
        : { label: 'partially_entailed', confidence: 0.8, rationale: 'Confirm disagrees.' };
    },
  });
  assert.equal(calls, 2);
  assert.equal(audit.blindConfirm, 'partially_entailed');
  assert.equal(audit.status, 'partially_supported');
});
