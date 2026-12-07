'use strict';

// Lane-B tests: content-addressed entailment cache, tiered confirm,
// confidence bands, span-centered window, adaptive gate, scheduler
// parallelism, deterministic step cores, prompt trim.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const entailment = require('../engine/entailment');
const { EntailmentCache } = require('../engine/entailment-cache');
const runner = require('../engine/runner');
const { Scheduler, resolveConcurrency } = require('../engine/scheduler');
const { buildPrompt } = require('../agents/prompts');

const { auditCriticVerdicts, buildDeterministicPlan, deterministicCriticVerdicts,
  renderBriefingMarkdown, gateAdaptationNeeded, runGateAdaptation,
  projectWriterInputs } = runner._internals;

const PAGE = [
  'The Pro plan costs $20 per month billed annually.',
  'The Business plan includes a 100% uptime SLA for production workloads.',
  'Support responds within 24 hours on every paid plan tier.',
].join(' ');

async function tempCache(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'conductor-cache-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return { dir, file: path.join(dir, 'entailment-cache.json') };
}

test('cache: content-addressed store persists across instances, tiers never alias', async (t) => {
  const { file } = await tempCache(t);
  const keyFast = entailment.entailmentCacheKey('Claim A.', 'Evidence A.', 'fast');
  const keyStrong = entailment.entailmentCacheKey('Claim A.', 'Evidence A.', 'strong');
  assert.notEqual(keyFast, keyStrong);
  assert.equal(keyFast, entailment.entailmentCacheKey('claim a.', 'evidence a.', 'fast'));

  const cache = new EntailmentCache({ filePath: file });
  assert.equal(cache.get(keyFast), null);
  cache.set(keyFast, { label: 'entailed', confidence: 0.95, rationale: 'ok' }, { tier: 'fast' });
  assert.equal(cache.get(keyFast).label, 'entailed');
  assert.equal(cache.get(keyStrong), null, 'strong tier must not read fast label');
  assert.equal(cache.flush(), true);

  const reopened = new EntailmentCache({ filePath: file });
  assert.equal(reopened.get(keyFast).label, 'entailed', 'label survives restart');
  const stats = reopened.snapshotStats();
  assert.equal(stats.entries, 1);
  assert.equal(stats.persistent, true);
});

test('cache: corrupt file starts empty instead of failing', async (t) => {
  const { file } = await tempCache(t);
  await fs.writeFile(file, '{not json');
  const cache = new EntailmentCache({ filePath: file });
  assert.equal(cache.get('anything'), null);
  cache.set('k', { label: 'entailed', confidence: 0.9 });
  assert.equal(cache.flush(), true);
  assert.equal(new EntailmentCache({ filePath: file }).get('k').label, 'entailed');
});

test('tiered confirm: needsConfirm skips only outcome-invariant confirms', () => {
  const det = (overlap, extra = {}) => ({ score: overlap, overlap, numericOk: true, spanMatch: true, missingNumbers: [], ...extra });
  const entailed = (confidence) => ({ label: 'entailed', confidence });

  assert.equal(entailment.needsConfirm({
    deterministic: det(0.95), blind: entailed(0.95), isFragment: false, falsifications: [], claim: 'Pro costs $20.',
  }).skipReason, 'fast_path_high_overlap');

  const borderlineOverlap = entailment.needsConfirm({
    deterministic: det(0.88), blind: entailed(0.95), isFragment: false, falsifications: [], claim: 'Pro costs $20.',
  });
  assert.equal(borderlineOverlap.confirm, true, '[0.85,0.92) always confirms');

  const borderlineVerdict = entailment.needsConfirm({
    deterministic: det(0.95), blind: entailed(0.9), isFragment: false, falsifications: [], claim: 'Pro costs $20.',
  });
  assert.equal(borderlineVerdict.confirm, true, 'confidence <= 0.90 is a borderline verdict');

  assert.equal(entailment.needsConfirm({
    deterministic: det(0.7), blind: entailed(0.95), isFragment: false, falsifications: [], claim: 'Pro costs $20.',
  }).skipReason, 'deterministic_gate_failed');

  assert.equal(entailment.needsConfirm({
    deterministic: det(0.95), blind: { label: 'partially_entailed', confidence: 0.9 }, isFragment: false, falsifications: [], claim: 'Pro costs $20.',
  }).skipReason, 'batch_not_entailed');

  assert.equal(entailment.needsConfirm({
    deterministic: det(0.95), blind: entailed(0.95), isFragment: false,
    falsifications: [{ reason: 'conflicting number' }], claim: 'Pro costs $20.',
  }).skipReason, 'falsified');
});

test('tiered gate: validated fast-path skip supports; forged skip fails closed', () => {
  const det = (overlap) => ({ score: overlap, overlap, numericOk: true, spanMatch: true, missingNumbers: [] });
  const fast = entailment.combineVerdict({
    deterministic: det(0.95), blind: { label: 'entailed', confidence: 0.95 }, blindConfirm: null,
    falsifications: [], isFragment: false, claim: 'Pro costs $20.', confirmSkipped: 'fast_path_high_overlap',
  });
  assert.equal(fast.status, 'supported_by_cited_evidence');
  assert.equal(fast.confidenceBand, 'supported');

  const forged = entailment.combineVerdict({
    deterministic: det(0.88), blind: { label: 'entailed', confidence: 0.95 }, blindConfirm: null,
    falsifications: [], isFragment: false, claim: 'Pro costs $20.', confirmSkipped: 'fast_path_high_overlap',
  });
  assert.equal(forged.status, 'partially_supported');
  assert.match(forged.gateFailures.join(' '), /confirm-blind/);

  const detSkip = entailment.combineVerdict({
    deterministic: det(0.7), blind: { label: 'entailed', confidence: 0.95 }, blindConfirm: null,
    falsifications: [], isFragment: false, claim: 'Pro costs $20.', confirmSkipped: 'deterministic_gate_failed',
  });
  assert.equal(detSkip.status, 'partially_supported');
  assert.doesNotMatch(detSkip.gateFailures.join(' '), /confirm-blind/, 'deterministic failure is the recorded reason');
  assert.match(detSkip.gateFailures.join(' '), /overlap/);
});

test('confidence bands: near-miss partials are high, weak partials are low', () => {
  const det = (overlap, extra = {}) => ({ score: overlap, overlap, numericOk: true, spanMatch: true, missingNumbers: [], ...extra });
  const nearMiss = entailment.combineVerdict({
    deterministic: det(0.9), blind: { label: 'entailed', confidence: 0.9 },
    blindConfirm: { label: 'partially_entailed', confidence: 0.8 },
    falsifications: [], isFragment: false, claim: 'Pro costs $20.',
  });
  assert.equal(nearMiss.confidenceBand, 'partially_supported:high');

  const weakSpan = entailment.combineVerdict({
    deterministic: det(0.9, { spanMatch: false }), blind: { label: 'entailed', confidence: 0.9 },
    blindConfirm: { label: 'entailed', confidence: 0.9 },
    falsifications: [], isFragment: false, claim: 'Pro costs $20.',
  });
  assert.equal(weakSpan.confidenceBand, 'partially_supported:low');

  const fragment = entailment.combineVerdict({
    deterministic: det(0.95), blind: { label: 'entailed', confidence: 0.95 },
    blindConfirm: { label: 'entailed', confidence: 0.95 },
    falsifications: [], isFragment: true, claim: 'Pro costs $20.',
  });
  assert.equal(fragment.confidenceBand, 'partially_supported:low');
});

test('per-claim-type thresholds: numeric and prose default to 0.85, prose override is explicit', () => {
  assert.equal(entailment.claimTypeOf('Pro costs $20 per month.'), 'numeric');
  assert.equal(entailment.claimTypeOf('Support is available around the clock.'), 'prose');
  assert.equal(entailment.overlapThresholdFor('Pro costs $20 per month.'), 0.85);
  assert.equal(entailment.overlapThresholdFor('Support is available around the clock.'), 0.85);
  assert.equal(entailment.overlapThresholdFor('Support is available around the clock.', { proseOverlapMin: 0.82 }), 0.82);
  assert.equal(entailment.overlapThresholdFor('Pro costs $20 per month.', { proseOverlapMin: 0.82 }), 0.85, 'numeric floor never lowered by prose override');
});

test('windowEvidence: trims irrelevant sentences, preserves numbers and coverage', () => {
  const filler = 'The marketing team published a seasonal campaign overview for regional partners. '.repeat(12);
  const evidence = `${filler}The Pro plan costs $20 per month billed annually. ${filler}`;
  const claim = 'The Pro plan costs $20 per month billed annually.';
  const windowed = entailment.windowEvidence(claim, evidence);
  assert.ok(windowed.length < evidence.length, 'window must shrink long evidence');
  assert.ok(windowed.includes('The Pro plan costs $20 per month billed annually.'));
  assert.equal(entailment.lexicalOverlap(claim, windowed), entailment.lexicalOverlap(claim, evidence));
  assert.equal(entailment.numericConsistency(claim, windowed).ok, true);
  assert.equal(entailment.windowEvidence(claim, 'short evidence'), 'short evidence');
});

test('auditClaim tiered: fast path skips strong confirm, borderline runs it, cache reuses labels', async (t) => {
  const { file } = await tempCache(t);
  const cache = new EntailmentCache({ filePath: file });
  let fastCalls = 0;
  let strongCalls = 0;
  const verifyBlind = async () => { fastCalls += 1; return { label: 'entailed', confidence: 0.97, rationale: 'match' }; };
  const verifyBlindStrong = async () => { strongCalls += 1; return { label: 'entailed', confidence: 0.97, rationale: 'match' }; };

  const fast = await entailment.auditClaim({
    claim: 'The Pro plan costs $20 per month billed annually.',
    evidence: 'The Pro plan costs $20 per month billed annually.',
    pageText: PAGE, corpusTexts: [PAGE], verifyBlind, verifyBlindStrong,
    options: { tieredEntailment: true, cache },
  });
  assert.equal(fast.status, 'supported_by_cited_evidence');
  assert.equal(fast.confirmSkipped, 'fast_path_high_overlap');
  assert.equal(strongCalls, 0, 'fast path must not call strong tier');

  const again = await entailment.auditClaim({
    claim: 'The Pro plan costs $20 per month billed annually.',
    evidence: 'The Pro plan costs $20 per month billed annually.',
    pageText: PAGE, corpusTexts: [PAGE], verifyBlind, verifyBlindStrong,
    options: { tieredEntailment: true, cache },
  });
  assert.equal(again.cacheHit, true);
  assert.equal(fastCalls, 1, 'cache hit must not call the verifier again');

  // Borderline overlap: claim adds tokens the span lacks but stays >= 0.85.
  const borderline = await entailment.auditClaim({
    claim: 'The Business plan includes a 100% uptime SLA for production workloads today.',
    evidence: 'The Business plan includes a 100% uptime SLA for production workloads.',
    pageText: PAGE, corpusTexts: [PAGE], verifyBlind, verifyBlindStrong,
    options: { tieredEntailment: true, cache },
  });
  assert.equal(strongCalls, 1, 'borderline overlap must run strong confirm');
  assert.equal(borderline.status, 'supported_by_cited_evidence');
});

function tieredMockLlm() {
  const stats = { fastBatches: 0, strongBatches: 0, fastSingles: 0, strongSingles: 0 };
  const labelFor = (text) => (text.includes('uptime SLA') || text.includes('Pro plan costs')
    ? 'entailed' : 'partially_entailed');
  return {
    stats,
    mock: false,
    async completeStructured({ schema, user, tier }) {
      if (schema === entailment.BATCH_BLIND_SCHEMA) {
        if (tier === 'strong') stats.strongBatches += 1; else stats.fastBatches += 1;
        const pairs = [...user.matchAll(/PAIR (\d+):\nCLAIM:\n([\s\S]*?)\nEVIDENCE:/g)];
        return {
          data: {
            labels: pairs.map((m) => ({
              index: Number(m[1]), label: labelFor(m[2]), confidence: 0.97, rationale: 'mock',
            })),
          },
          usage: { promptTokens: 100, completionTokens: 10 },
          modelUsed: `mock-${tier}`,
        };
      }
      if (tier === 'strong') stats.strongSingles += 1; else stats.fastSingles += 1;
      return {
        data: { label: labelFor(user), confidence: 0.97, rationale: 'mock' },
        usage: { promptTokens: 50, completionTokens: 5 },
        modelUsed: `mock-${tier}`,
      };
    },
  };
}

test('runner tiered audit: high-overlap claims skip strong tier; cache serves the repeat audit', async (t) => {
  const { file } = await tempCache(t);
  const cache = new EntailmentCache({ filePath: file });
  const llm = tieredMockLlm();
  const run = { workflow: 'vendor_diligence', corpus: { 'https://example.test/pricing': PAGE }, steps: {}, usage: {} };
  const data = {
    verdicts: [
      { point: 'The Pro plan costs $20 per month billed annually.', evidenceSpans: ['The Pro plan costs $20 per month billed annually.'], reason: '' },
      { point: 'The Business plan includes a 100% uptime SLA for production workloads today.', evidenceSpans: ['The Business plan includes a 100% uptime SLA for production workloads.'], reason: '' },
    ],
  };
  await auditCriticVerdicts({ llm, entailmentCache: cache }, run, data);
  assert.equal(data.verdicts[0].status, 'supported_by_cited_evidence');
  assert.equal(data.verdicts[0].confirmSkipped, 'fast_path_high_overlap');
  assert.equal(data.verdicts[0].confidenceBand, 'supported');
  assert.equal(data.verdicts[1].status, 'supported_by_cited_evidence', 'borderline claim passes via strong confirm');
  assert.equal(data.verdicts[1].blindConfirm, 'entailed');
  assert.equal(llm.stats.strongBatches, 1, 'only the borderline pair reaches strong tier');
  assert.equal(data.entailment.confirmPairs, 1);
  assert.equal(data.entailment.fastPathPairs, 1);
  assert.ok(run.usage.byStage.blind_fast.calls >= 1, 'blind usage is accounted');
  assert.ok(run.usage.byStage.blind_strong.calls >= 1, 'strong usage is accounted');

  const llm2 = tieredMockLlm();
  const run2 = { workflow: 'vendor_diligence', corpus: { 'https://example.test/pricing': PAGE }, steps: {}, usage: {} };
  const data2 = {
    verdicts: [
      { point: 'The Pro plan costs $20 per month billed annually.', evidenceSpans: ['The Pro plan costs $20 per month billed annually.'], reason: '' },
      { point: 'The Business plan includes a 100% uptime SLA for production workloads today.', evidenceSpans: ['The Business plan includes a 100% uptime SLA for production workloads.'], reason: '' },
    ],
  };
  await auditCriticVerdicts({ llm: llm2, entailmentCache: cache }, run2, data2);
  assert.equal(llm2.stats.fastBatches + llm2.stats.strongBatches + llm2.stats.fastSingles + llm2.stats.strongSingles, 0,
    'repeat audit is fully cache-served');
  assert.equal(data2.verdicts[0].batchCacheHit, true);
  assert.deepEqual(data2.verdicts.map((v) => v.status), data.verdicts.map((v) => v.status));
});

test('adaptive gate: trigger thresholds and targeted re-extraction round', async () => {
  assert.equal(gateAdaptationNeeded(
    [{ status: 'supported_by_cited_evidence' }, { status: 'partially_supported' }], {},
  ).triggered, true, '1 supported < floor 3 triggers');
  assert.equal(gateAdaptationNeeded(
    Array.from({ length: 10 }, (_, i) => ({ status: i < 5 ? 'supported_by_cited_evidence' : 'partially_supported' })), {},
  ).triggered, false);
  assert.equal(gateAdaptationNeeded([], {}).triggered, false);

  // Integration: first audit supports nothing; re-extraction finds the
  // pricing sentence, which then passes the same gate.
  const llm = {
    mock: false,
    async completeStructured({ schema, user }) {
      if (schema === entailment.BATCH_BLIND_SCHEMA) {
        const pairs = [...user.matchAll(/PAIR (\d+):\nCLAIM:\n([\s\S]*?)\nEVIDENCE:/g)];
        return {
          data: {
            labels: pairs.map((m) => ({
              index: Number(m[1]),
              label: m[2].includes('Pro plan costs') ? 'entailed' : 'partially_entailed',
              confidence: 0.97, rationale: 'mock',
            })),
          },
          usage: { promptTokens: 10, completionTokens: 2 },
        };
      }
      if (schema && schema.properties && schema.properties.findings) {
        return {
          data: {
            findings: [{
              claim: 'The Pro plan costs $20 per month billed annually.',
              sourceUrl: 'https://example.test/pricing',
              evidence: 'The Pro plan costs $20 per month billed annually.',
            }],
          },
          usage: { promptTokens: 10, completionTokens: 2 },
        };
      }
      return { data: { label: 'partially_entailed', confidence: 0.8, rationale: 'mock' }, usage: { promptTokens: 5, completionTokens: 1 } };
    },
  };
  const run = {
    id: 'run-gate',
    workflow: 'vendor_diligence',
    goal: 'Audit example vendor',
    sources: ['https://example.test/pricing'],
    corpus: { 'https://example.test/pricing': PAGE },
    steps: {},
    usage: {},
  };
  const data = {
    verdicts: [{
      point: 'Support responds within 24 hours on every paid plan tier.',
      evidenceSpans: ['Support responds within 24 hours on every paid plan tier.'],
      reason: '',
    }],
  };
  const deps = { llm, events: null, fetchUrl: async () => { throw new Error('no fetch in test'); } };
  await auditCriticVerdicts(deps, run, data);
  assert.equal(data.verdicts[0].status, 'partially_supported');
  const gate = await runGateAdaptation(deps, run, data, { stepId: 'c1', agent: 'critic' });
  assert.equal(gate.triggered, true);
  assert.equal(gate.ran, true);
  assert.ok(gate.newPoints >= 1, 're-extraction adds the pricing point');
  assert.ok(gate.supportedAfter >= 1, 'new point passes the same gate');
  assert.ok(data.verdicts.some((v) => v.point.includes('Pro plan costs') && v.status === 'supported_by_cited_evidence'));
  assert.ok(Object.keys(run.steps).some((id) => id.startsWith('gx')), 're-extraction recorded as gx steps');
});

test('scheduler: adaptive concurrency defaults, config override, pooled execution', async () => {
  assert.deepEqual(resolveConcurrency({}, {}), { maxConcurrency: 8, agentConcurrency: { researcher: 4 } });
  assert.deepEqual(
    resolveConcurrency({ config: { maxConcurrency: 3, researcherConcurrency: 2 } }, {}),
    { maxConcurrency: 3, agentConcurrency: { researcher: 2 } },
  );
  assert.equal(resolveConcurrency({ config: { maxConcurrency: 999 } }, {}).maxConcurrency, 32, 'clamped');

  let inFlight = 0;
  let peak = 0;
  const fakeRunner = {
    async executeStep() {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 25));
      inFlight -= 1;
      return { ok: true };
    },
  };
  const scheduler = new Scheduler({ store: null, events: null, runner: fakeRunner });
  const run = {
    id: 'run-pool', config: { maxConcurrency: 6, researcherConcurrency: 3 },
    steps: {}, usage: { promptTokens: 0, completionTokens: 0, costUsd: 0 }, corpus: {},
  };
  const steps = Array.from({ length: 6 }, (_, i) => ({
    id: `r${i + 1}`, agent: 'researcher', title: `Research ${i + 1}`, dependsOn: [], input: {},
  }));
  const failure = await scheduler._executeSteps(run, steps);
  assert.equal(failure, null);
  assert.ok(peak >= 2 && peak <= 3, `researcher cap honored with real parallelism, peak=${peak}`);
  assert.ok(steps.every((s) => run.steps[s.id].status === 'completed'));
});

test('deterministic cores: plan shape, critic skeleton, formatter ledger, writer projection', () => {
  const plan = buildDeterministicPlan({ sources: ['https://a.test/', 'https://b.test/'] });
  assert.deepEqual(plan.steps.map((s) => s.id), ['r1', 'r2', 'a1', 'c1', 'w1', 'f1']);
  assert.deepEqual(plan.steps.find((s) => s.id === 'a1').dependsOn, ['r1', 'r2']);
  assert.equal(plan.steps[0].input.sourceUrl, 'https://a.test/');
  assert.equal(buildDeterministicPlan({ sources: [] }), null);

  const skeleton = deterministicCriticVerdicts({
    a1: { keyPoints: [{ point: 'Pro costs $20.', support: ['https://a.test/'] }] },
  });
  assert.equal(skeleton.verdicts[0].status, 'unsupported', 'skeleton starts fail-closed');

  const markdown = renderBriefingMarkdown(
    {
      title: 'Acme Briefing', summary: 'Summary.',
      sections: [{ heading: 'Pricing', body: 'Pro costs $20.', citations: ['https://a.test/'] }],
      openQuestions: ['Confirm SLA?'],
    },
    {
      verdicts: [{
        point: 'Pro costs $20.', status: 'supported_by_cited_evidence',
        confidenceBand: 'supported', lexicalOverlap: 0.95,
      }],
      gateAdaptation: { triggered: true, ran: true, supportedBefore: 0, candidatesBefore: 2, newPoints: 1, supportedAfter: 1, candidatesAfter: 3 },
    },
  );
  assert.match(markdown, /^# Acme Briefing/);
  assert.match(markdown, /Claim confidence ledger/);
  assert.match(markdown, /supported \| 0\.95/);
  assert.match(markdown, /Adaptive gate:/);

  const projected = projectWriterInputs({
    a1: { keyPoints: [{ point: 'P', support: [] }], tensions: [], gaps: [], coverage: { big: true } },
    c1: {
      verdicts: [{
        point: 'P', status: 'partially_supported', confidenceBand: 'partially_supported:low',
        lexicalOverlap: 0.6, evidenceSpans: ['x'.repeat(500), 'y', 'z'],
        reason: 'r'.repeat(500), falsifications: [{ sentence: 'drop me' }],
      }],
    },
  });
  assert.equal(projected.a1.coverage, undefined, 'coverage accounting dropped from writer prompt');
  assert.equal(projected.c1.verdicts[0].falsifications, undefined);
  // Lane-B2 tightens the writer ledger to one short span (the
  // deterministic formatter still prints the full ledger).
  assert.equal(projected.c1.verdicts[0].evidenceSpans.length, 1);
  assert.ok(projected.c1.verdicts[0].evidenceSpans[0].length <= 160);
  assert.ok(projected.c1.verdicts[0].reason.length <= 100);
});

test('prompt trim: compact JSON and slim tool results', () => {
  const prompt = buildPrompt('researcher', {
    goal: 'Audit Acme',
    workflow: 'vendor_diligence',
    sources: ['https://a.test/'],
    step: { id: 'r1', agent: 'researcher', input: { sourceUrl: 'https://a.test/' } },
    inputs: {},
    toolResults: [{
      url: 'https://a.test/', finalUrl: 'https://a.test/', status: 200, title: 'Acme',
      text: 'Pro costs $20.', sha256: 'abc', snapshot: { capturedAt: 'now' }, freshness: 'fresh',
    }],
  });
  assert.doesNotMatch(prompt.user, /sha256|snapshot|freshness/, 'snapshot metadata stripped from prompt');
  assert.match(prompt.user, /Pro costs \$20\./);
  assert.doesNotMatch(prompt.user, /\n {2}"/, 'context JSON is compact, not pretty-printed');
  assert.doesNotMatch(prompt.system, /\n {2}"/, 'schema JSON is compact');
});
