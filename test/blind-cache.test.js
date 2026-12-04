'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const runner = require('../engine/runner');
const entailment = require('../engine/entailment');
const coverage = require('../engine/coverage');

const { auditCriticVerdicts, expandMatrixSpan } = runner._internals;

const PAGE = [
  'The Pro plan costs $20 per month billed annually.',
  'The Business plan includes a 100% uptime SLA for production workloads.',
  'Support responds within 24 hours on every paid plan tier.',
].join(' ');

function makeRun() {
  return { workflow: 'vendor_diligence', corpus: { 'https://example.test/pricing': PAGE }, steps: {} };
}

// Deterministic mock verifier: labels by pair content, tracks calls
// and peak concurrency. Batch replies cover every PAIR index.
function mockLlm({ delayMs = 5, dropBatchLabels = false } = {}) {
  const stats = { batchCalls: 0, singleCalls: 0, pairsSeen: 0, inFlight: 0, peak: 0 };
  const labelFor = (text) => (text.includes('uptime SLA') || text.includes('Pro plan costs')
    ? 'entailed' : 'partially_entailed');
  return {
    stats,
    mock: false,
    async completeStructured({ schema, user }) {
      stats.inFlight += 1;
      stats.peak = Math.max(stats.peak, stats.inFlight);
      try {
        await new Promise((r) => setTimeout(r, delayMs));
        if (schema === entailment.BATCH_BLIND_SCHEMA) {
          stats.batchCalls += 1;
          const pairs = [...user.matchAll(/PAIR (\d+):\nCLAIM:\n([\s\S]*?)\nEVIDENCE:/g)];
          stats.pairsSeen += pairs.length;
          if (dropBatchLabels) return { data: { labels: [] } };
          return {
            data: {
              labels: pairs.map((m) => ({
                index: Number(m[1]), label: labelFor(m[2]), confidence: 0.9, rationale: 'mock',
              })),
            },
          };
        }
        stats.singleCalls += 1;
        return { data: { label: labelFor(user), confidence: 0.9, rationale: 'mock' } };
      } finally {
        stats.inFlight -= 1;
      }
    },
  };
}

function verdicts() {
  return [
    { point: 'The Pro plan costs $20 per month billed annually.', evidenceSpans: ['The Pro plan costs $20 per month billed annually.'], reason: '' },
    { point: 'The Pro plan costs $20 per month billed annually.', evidenceSpans: ['The Pro plan costs $20 per month billed annually.'], reason: '' },
    { point: 'The Business plan includes a 100% uptime SLA for production workloads.', evidenceSpans: ['The Business plan includes a 100% uptime SLA for production workloads.'], reason: '' },
    { point: 'Support responds within 24 hours on every paid plan tier.', evidenceSpans: ['Support responds within 24 hours on every paid plan tier.'], reason: '' },
  ];
}

test('r4 cache: duplicate claim/evidence pairs share one verifier slot and identical labels', async () => {
  const llm = mockLlm();
  const data = { verdicts: verdicts() };
  await auditCriticVerdicts({ llm }, makeRun(), data);
  // 4 verdicts, 3 unique pairs: batch phase sees 3 pairs, confirm phase
  // re-judges the 2 unique entailed pairs with fresh calls.
  assert.equal(llm.stats.pairsSeen, 5);
  assert.equal(data.verdicts[0].status, data.verdicts[1].status);
  assert.equal(data.verdicts[0].blindLabel, data.verdicts[1].blindLabel);
  assert.equal(data.verdicts[0].blindConfirm, data.verdicts[1].blindConfirm);
  assert.equal(data.verdicts[0].status, 'supported_by_cited_evidence');
  assert.equal(data.verdicts[2].status, 'supported_by_cited_evidence');
});

test('r4 semantics: cached/pooled labels match a sequential no-duplicate reference run', async () => {
  const llmA = mockLlm();
  const withDup = { verdicts: verdicts() };
  await auditCriticVerdicts({ llm: llmA }, makeRun(), withDup);

  const llmB = mockLlm();
  const reference = { verdicts: verdicts().filter((_, i) => i !== 1) };
  await auditCriticVerdicts({ llm: llmB }, makeRun(), reference);

  const statuses = (d) => d.verdicts.map((v) => `${v.status}|${v.blindLabel}|${v.blindConfirm}`);
  assert.deepEqual(statuses(withDup).filter((_, i) => i !== 1), statuses(reference));
  assert.ok(llmA.stats.pairsSeen < 8, 'cache must cut verifier work vs naive 4+3 pairs');
});

test('r4 confirm independence: confirm phase never reuses batch cache', async () => {
  const llm = mockLlm();
  const data = { verdicts: verdicts() };
  await auditCriticVerdicts({ llm }, makeRun(), data);
  // One batch call for 3 unique pairs + one fresh confirm batch call
  // for the 2 unique entailed pairs.
  assert.equal(llm.stats.batchCalls, 2);
  assert.equal(data.verdicts[0].blindConfirm, 'entailed');
});

test('r4 pool: batches run concurrently under the cap, no chunk barrier', async () => {
  const llm = mockLlm({ delayMs: 30 });
  const many = Array.from({ length: 40 }, (_, i) => ({
    point: `The Pro plan costs $20 per month billed annually in region ${i}.`,
    evidenceSpans: ['The Pro plan costs $20 per month billed annually.'],
    reason: '',
  }));
  const data = { verdicts: many };
  const started = Date.now();
  await auditCriticVerdicts({ llm }, makeRun(), data);
  const elapsed = Date.now() - started;
  assert.ok(llm.stats.peak >= 2, `expected parallel batches, peak=${llm.stats.peak}`);
  assert.ok(llm.stats.peak <= 6, `concurrency cap exceeded: peak=${llm.stats.peak}`);
  // 5 batch calls + confirm batches at 30ms each: serial would exceed
  // 300ms; pooled must finish materially faster.
  assert.ok(elapsed < 300, `pooled audit too slow: ${elapsed}ms`);
});

test('r4 fallback: missing batch labels fall back to cached per-pair calls', async () => {
  const llm = mockLlm({ dropBatchLabels: true });
  const data = { verdicts: verdicts() };
  await auditCriticVerdicts({ llm }, makeRun(), data);
  // 3 unique pairs in batch phase + 2 unique entailed in confirm phase.
  assert.equal(llm.stats.singleCalls, 5);
  assert.equal(data.verdicts[0].status, 'supported_by_cited_evidence');
  assert.equal(data.verdicts[1].status, 'supported_by_cited_evidence');
});

test('r4 matrix: feature rows and tiers render readably and pass the overlap gate', () => {
  const row = '[0,{"feature":[0,"Uptime SLA"],"values":[0,{"free":[0,false],"pro":[0,false],"business":[0,"100%"],"contract":[0,"100%"]}]}]';
  const cleaned = coverage.cleanEvidence(row);
  assert.match(cleaned, /Uptime SLA: Business and Contract plans 100%/);
  const det = entailment.deterministicScore(
    'Business and Contract plans include a 100% Uptime SLA.', cleaned, row, { spanEvidence: row },
  );
  assert.ok(det.overlap >= 0.75, `overlap ${det.overlap} must clear the unchanged 0.75 gate`);
  assert.equal(det.spanMatch, true);
  assert.equal(det.numericOk, true);

  const tier = '[0,{"slug":[0,"free"],"name":[0,"Free"],"price":[0,"$0"],"billing":[0,"/month"]}]';
  assert.match(coverage.cleanEvidence(tier), /Free plan \$0\/month/);
});

test('r4 matrix: debris spans expand to the enclosing verbatim row', () => {
  const page = `prefix [0,{"feature":[0,"Uptime SLA"],"values":[0,{"free":[0,false],"business":[0,"100%"]}]}] suffix`;
  const debris = ':[0,false],"business":[0,"100%"]}]}]';
  const expanded = expandMatrixSpan(debris, page);
  assert.ok(expanded.includes('"feature"'));
  assert.ok(page.includes(expanded), 'expanded span must stay verbatim');
  assert.match(coverage.cleanEvidence(expanded), /Business plan 100%/);
});

test('r4 deterministic: cleaned evidence cannot fabricate a verbatim span match', () => {
  const det = entailment.deterministicScore(
    'Business plan includes 100% Uptime SLA.', 'Uptime SLA: Business plan 100%', 'unrelated page text',
    { spanEvidence: 'not in page' },
  );
  assert.equal(det.spanMatch, false);
  assert.ok(det.score <= 0.4);
});
