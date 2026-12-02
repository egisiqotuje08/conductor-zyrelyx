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
