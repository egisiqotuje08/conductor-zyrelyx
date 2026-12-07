'use strict';

// Lane-B2 tests: prompt compaction + analyst projection + gap
// batching/caps + completion caps + local structured repair.
// Invariants under test: compaction never drops diligence evidence
// tokens, projection never removes a represented claim (coverage-diff
// floor runs on full findings), gap batching keeps findings
// source-attributed and capped, local repair never fabricates claim
// text or upgrades an unknown enum, and the fail-closed gate is
// untouched (verdict equivalence is replay-proven separately).

const test = require('node:test');
const assert = require('node:assert/strict');

const compact = require('../engine/compact');
const coverage = require('../engine/coverage');
const entailment = require('../engine/entailment');
const structured = require('../llm/structured');
const { Router } = require('../llm/router');
const runner = require('../engine/runner');
const { runGapResearch, projectAnalystInputs, agentMaxTokens, auditCriticVerdicts } = runner._internals;
const { AGENTS } = require('../agents/definitions');

const PAGE = [
  'The Pro plan costs $20 per month billed annually.',
  'The Business plan includes a 100% uptime SLA for production workloads.',
  'Data is encrypted in transit using TLS 1.2 or higher and at rest with AES-256.',
  'Support responds within 24 hours on every paid plan tier.',
].join(' ');

test('compact: debris stripped, duplicates deduped, short text identity, evidence tokens preserved', () => {
  const noisy = [
    '.rich-text-renderer .bold{font-weight:700!important}.x{margin:0;padding:0}',
    'The Pro plan costs $20 per month billed annually.',
    'The Pro plan costs $20 per month billed annually.',
    'Welcome to our wonderful website where visitors browse many pages every day.',
    'Data is encrypted in transit using TLS 1.2 or higher and at rest with AES-256.',
  ].join(' ');
  const long = `${noisy} ${'Filler prose about the company history and values. '.repeat(60)}`;
  const out = compact.compactPageText(long);
  assert.ok(!out.includes('font-weight'), 'CSS debris removed');
  assert.equal(out.split('The Pro plan costs').length - 1, 1, 'duplicate segment deduped');
  assert.ok(out.includes('TLS 1.2'), 'security evidence retained');
  assert.ok(out.length < long.length);
  assert.equal(compact.compactPageText(PAGE), PAGE, 'short pages pass through unchanged');
});

test('topicExcerpt: keeps decisive-topic segments with context, drops no-signal prose', () => {
  const filler = 'Our story began many years ago in a small office with big dreams and friendly people who loved building things together. ';
  const page = `${filler.repeat(12)}The Pro plan costs $20 per month billed annually. ${filler.repeat(12)}`;
  const excerpt = compact.topicExcerpt(page, ['pricing']);
  assert.ok(excerpt.includes('Pro plan costs $20'), 'pricing segment kept');
  assert.ok(excerpt.length < page.length * 0.7, `excerpt shrinks page (${excerpt.length} vs ${page.length})`);
  assert.equal(compact.topicExcerpt(PAGE, ['pricing']), PAGE, 'short pages unchanged');
});

test('researcherPromptText: window only when it genuinely shrinks, else conservative compaction', () => {
  const filler = 'Visitors enjoy reading long stories about the journey and the people behind the product and the community around it. ';
  const page = `${filler.repeat(20)}The Business plan includes a 100% uptime SLA. ${filler.repeat(20)}`;
  const out = compact.researcherPromptText(page);
  assert.ok(out.includes('100% uptime SLA'), 'SLA fact survives windowing');
  assert.ok(out.length < page.length * 0.8, 'window applied on noisy long page');
  assert.equal(compact.researcherPromptText(PAGE), PAGE);
});

test('analyst projection: cross-source dedupe with alsoSupportedBy, fragments dropped, numbers preserved', () => {
  const findings = [
    { claim: 'Data is encrypted in transit using TLS 1.2 or higher.', evidence: 'encrypted in transit using TLS 1.2 or higher', sourceUrl: 'https://a.test/security', entailmentScore: 0.9 },
    { claim: 'Data is encrypted in transit using TLS 1.2 or higher.', evidence: 'encrypted in transit using TLS 1.2 or higher', sourceUrl: 'https://a.test/trust', entailmentScore: 0.8 },
    { claim: 'The Pro plan costs $20 per month billed annually.', evidence: 'Pro $20/mo billed annually', sourceUrl: 'https://a.test/pricing', entailmentScore: 0.95 },
    { claim: 'Enterprise Search.', evidence: 'Enterprise Search', sourceUrl: 'https://a.test/', entailmentScore: 0.5 },
  ];
  const projected = compact.projectFindingsForAnalyst(findings);
  assert.equal(projected.length, 2, 'duplicate collapsed, fragment dropped');
  const tls = projected.find((f) => f.claim.includes('TLS'));
  assert.deepEqual(tls.alsoSupportedBy, ['https://a.test/trust']);
  assert.ok(projected.every((f) => !('entailmentScore' in f)), 'scoring fields stripped');

  // Representation floor: every non-fragment original finding is
  // still represented by the projected set under the audit criterion.
  for (const f of findings) {
    if (coverage.isFragmentClaim(f.claim)) continue;
    assert.ok(
      projected.some((p) => coverage.matchesClaim(p.claim, f.claim)),
      `finding represented after projection: ${f.claim}`,
    );
  }

  const longEvidence = `${'Context words without digits fill this excerpt with prose. '.repeat(6)}The SLA is 99.99% for Enterprise.`;
  const short = compact.shortEvidenceSpan('Enterprise SLA is 99.99%.', longEvidence);
  assert.ok(short.includes('99.99'), 'short span preserves claim numbers');
});

test('projectAnalystInputs: deduped set rides first findings input, siblings keep shape', () => {
  const inputs = {
    r1: { findings: [{ claim: 'The Pro plan costs $20 per month billed annually.', evidence: 'Pro $20', sourceUrl: 'https://a.test/pricing' }] },
    r2: { findings: [{ claim: 'The Pro plan costs $20 per month billed annually.', evidence: 'Pro $20', sourceUrl: 'https://a.test/pricing2' }] },
  };
  const projected = projectAnalystInputs(inputs);
  assert.equal(projected.r1.findings.length, 1);
  assert.deepEqual(projected.r1.findings[0].alsoSupportedBy, ['https://a.test/pricing2']);
  assert.deepEqual(projected.r2.findings, []);
});

test('repairLocal: coerces shape, never fabricates text or upgrades unknown enums', () => {
  const writerSchema = AGENTS.writer.schema;
  const repaired = structured.repairLocal(writerSchema, {
    title: 'Briefing',
    summary: 42,
    sections: { heading: 'Pricing', body: 'Pro costs $20.', citations: 'https://a.test/pricing' },
  });
  assert.ok(repaired, 'misshapen writer output repaired locally');
  assert.equal(repaired.summary, '42');
  assert.equal(repaired.sections.length, 1, 'single section object wrapped');
  assert.deepEqual(repaired.sections[0].citations, ['https://a.test/pricing']);
  assert.deepEqual(repaired.openQuestions, [], 'missing required array defaulted empty');

  const blindSchema = entailment.BLIND_SCHEMA;
  const caseFixed = structured.repairLocal(blindSchema, { label: ' Entailed ', confidence: '0.9', rationale: 'ok' });
  assert.equal(caseFixed.label, 'entailed');
  assert.equal(caseFixed.confidence, 0.9);
  assert.equal(
    structured.repairLocal(blindSchema, { label: 'probably_true', confidence: 0.9, rationale: 'x' }),
    null,
    'unknown blind label is never upgraded locally',
  );
  const criticSchema = AGENTS.critic.schema;
  assert.equal(
    structured.repairLocal(criticSchema, { verdicts: [{ point: 'P', status: 'verified', reason: 'r' }] }),
    null,
    'unknown verdict status fails local repair (fail-closed)',
  );
  assert.equal(structured.repairLocal(writerSchema, 'not an object'), null);
});

test('router: local repair avoids the LLM repair call; maxTokens reaches the client', async () => {
  const calls = [];
  const client = {
    async chat(options) {
      calls.push(options);
      return {
        content: JSON.stringify({ title: 'T', summary: 'S', sections: [{ heading: 'H', body: 'B', citations: [] }] }),
        usage: { promptTokens: 10, completionTokens: 5 },
        model: 'fake-model',
      };
    },
  };
  const router = new Router({
    fast: { apiKey: 'test', model: 'fake-fast' },
    strong: { apiKey: 'test', model: 'fake-strong' },
    client,
  });
  const result = await router.completeStructured({
    tier: 'strong',
    system: 's',
    user: 'u',
    schema: AGENTS.writer.schema,
    maxTokens: 2000,
  });
  assert.equal(calls.length, 1, 'no second LLM repair call');
  assert.equal(calls[0].maxTokens, 2000, 'completion cap passed to client');
  assert.equal(result.repairedLocally, true);
  assert.deepEqual(result.data.openQuestions, []);
});

test('agentMaxTokens: definition defaults with env override', () => {
  assert.equal(agentMaxTokens('writer', AGENTS.writer), 10000);
  assert.equal(agentMaxTokens('researcher', AGENTS.researcher), 12000);
  process.env.CONDUCTOR_MAX_TOKENS_WRITER = '777';
  try {
    assert.equal(agentMaxTokens('writer', AGENTS.writer), 777);
  } finally {
    delete process.env.CONDUCTOR_MAX_TOKENS_WRITER;
  }
  assert.equal(agentMaxTokens('unknown', {}), undefined);
});

function gapRun() {
  return {
    id: 'run-b2-gap',
    workflow: 'vendor_diligence',
    goal: 'Audit Acme',
    sources: ['https://a.test/pricing', 'https://a.test/security', 'https://a.test/status'],
    corpus: {
      'https://a.test/pricing': 'The Pro plan costs $20 per month billed annually. The Business plan costs $50 per month billed annually. The Enterprise plan has custom pricing billed annually. The Starter plan costs $5 per month billed monthly. The Business plan includes a 100% uptime SLA.',
      'https://a.test/security': 'Data is encrypted in transit using TLS 1.2 or higher. Acme holds SOC 2 Type II certification. Acme undergoes annual penetration testing.',
      'https://a.test/status': 'The status page lists active incidents and maintenance windows by location. All systems are operational.',
    },
    steps: {
      r1: { status: 'completed', output: { findings: [{ claim: 'The Pro plan costs $20 per month billed annually.', sourceUrl: 'https://a.test/pricing', evidence: 'The Pro plan costs $20 per month billed annually.' }] } },
    },
    usage: {},
  };
}

const ANALYST_DATA = {
  keyPoints: [{ point: 'The Pro plan costs $20 per month billed annually.', support: ['https://a.test/pricing'] }],
};

test('gap singles: one call per target, per-source caps, verbatim re-attribution', async () => {
  const calls = [];
  const llm = {
    mock: false,
    async completeStructured(options) {
      calls.push(options);
      return {
        data: {
          findings: [
            { claim: 'The Business plan includes a 100% uptime SLA.', sourceUrl: 'https://a.test/pricing', evidence: 'The Business plan includes a 100% uptime SLA.' },
            { claim: 'Enterprise pricing is custom and billed annually.', sourceUrl: 'https://a.test/pricing', evidence: 'The Enterprise plan has custom pricing billed annually.' },
            { claim: 'Starter costs $5 monthly.', sourceUrl: 'https://a.test/pricing', evidence: 'The Starter plan costs $5 per month billed monthly.' },
            { claim: 'The Pro plan costs $20 per month billed annually.', sourceUrl: 'https://a.test/pricing', evidence: 'The Pro plan costs $20 per month billed annually.' },
            // Mistagged by the model: evidence lives on the security page.
            { claim: 'Data is encrypted in transit using TLS 1.2 or higher.', sourceUrl: 'https://a.test/pricing', evidence: 'Data is encrypted in transit using TLS 1.2 or higher.' },
            { claim: 'Acme holds SOC 2 Type II certification.', sourceUrl: 'https://a.test/security', evidence: 'Acme holds SOC 2 Type II certification.' },
            { claim: 'All systems are operational.', sourceUrl: 'https://a.test/status', evidence: 'All systems are operational.' },
            // Unattributable: evidence nowhere, tag outside targets.
            { claim: 'Acme offers a free pony with every plan.', sourceUrl: 'https://evil.test/', evidence: 'free pony' },
          ],
        },
        usage: { promptTokens: 100, completionTokens: 50 },
      };
    },
  };
  const run = gapRun();
  const deps = { llm, events: null, fetchUrl: async () => { throw new Error('no fetch'); } };
  const gap = await runGapResearch(deps, run, ANALYST_DATA, { stepId: 'a1', agent: 'analyst' });
  assert.equal(gap.ran, true);
  assert.equal(calls.length, 3, 'one bounded call per target (R6.2 singles, no multi-source batch)');
  assert.ok(calls.every((c) => c.maxTokens === 11000), 'gap completion cap applied');
  assert.equal(run.usage.byStage.gap_research.calls, 3, 'accounting records three calls');

  const bySource = {};
  for (const f of gap.newFindings) (bySource[f.sourceUrl] = bySource[f.sourceUrl] || []).push(f);
  assert.equal((bySource['https://a.test/pricing'] || []).length, 3, 'pricing keeps its 3 new findings under the cap');
  assert.ok(!gap.newFindings.some((f) => f.claim.includes('Pro plan costs')), 'existing finding not repeated');
  const tls = gap.newFindings.find((f) => f.claim.includes('TLS'));
  assert.equal(tls.sourceUrl, 'https://a.test/security', 'mistagged finding re-attributed by verbatim evidence');
  assert.ok(!gap.newFindings.some((f) => f.claim.includes('pony')), 'unattributable finding dropped');
  assert.ok(run.steps.gr1.output && run.steps.gr2.output && run.steps.gr3.output, 'per-target step records kept');
});

test('gap cap: per-source findings capped at 6, strongest evidence first', async () => {
  const sentences = [
    'The Business plan costs $50 per month billed annually.',
    'The Enterprise plan includes a 99.99% uptime SLA with service credits.',
    'Data is encrypted in transit using TLS 1.2 or higher.',
    'Support responds within 24 hours on every paid plan tier.',
    'Workspaces include 10 guest seats and unlimited file storage.',
    'The status page lists active incidents and maintenance windows by location.',
    'Customer data is retained for 30 days after account deletion.',
  ];
  const llm = {
    mock: false,
    async completeStructured() {
      return {
        data: {
          findings: sentences.map((s) => ({
            claim: s,
            sourceUrl: 'https://a.test/pricing',
            evidence: s,
          })),
        },
        usage: { promptTokens: 10, completionTokens: 5 },
      };
    },
  };
  const run = {
    id: 'run-b2-gapcap',
    workflow: 'vendor_diligence',
    goal: 'Audit Acme',
    sources: ['https://a.test/pricing'],
    corpus: { 'https://a.test/pricing': `The Pro plan costs $20 per month billed annually. ${sentences.join(' ')}` },
    steps: {
      r1: { status: 'completed', output: { findings: [{ claim: 'The Pro plan costs $20 per month billed annually.', sourceUrl: 'https://a.test/pricing', evidence: 'The Pro plan costs $20 per month billed annually.' }] } },
    },
    usage: {},
  };
  const deps = { llm, events: null, fetchUrl: async () => { throw new Error('no fetch'); } };
  const gap = await runGapResearch(deps, run, ANALYST_DATA, { stepId: 'a1', agent: 'analyst' });
  assert.equal(gap.ran, true);
  assert.equal(gap.newFindings.length, 6, 'seven candidates capped to six');
  assert.ok(gap.newFindings.every((f) => f.evidenceVerified), 'verbatim-verified findings win the cap');
});

test('gap singles: one target failure does not sink the others', async () => {
  let call = 0;
  const llm = {
    mock: false,
    async completeStructured(options) {
      call += 1;
      const url = options && options.context && options.context.step && options.context.step.input
        ? options.context.step.input.sourceUrl : '';
      if (String(url).includes('/status')) throw new Error('target exploded');
      return {
        data: { findings: [{ claim: 'Acme holds SOC 2 Type II certification.', sourceUrl: 'https://a.test/security', evidence: 'Acme holds SOC 2 Type II certification.' }] },
        usage: { promptTokens: 10, completionTokens: 5 },
      };
    },
  };
  const run = gapRun();
  const deps = { llm, events: null, fetchUrl: async () => { throw new Error('no fetch'); } };
  const gap = await runGapResearch(deps, run, ANALYST_DATA, { stepId: 'a1', agent: 'analyst' });
  assert.equal(gap.ran, true);
  assert.equal(call, 3, 'three single-target calls, one failed');
  assert.ok(gap.newFindings.some((f) => f.claim.includes('SOC 2')), 'surviving targets still extract');
  assert.ok(Object.values(run.steps).some((s) => s.status === 'failed'), 'failed target recorded');
});

test('blind batch 24: twenty verdicts fit one phase-1 call', async () => {
  let batchCalls = 0;
  const llm = {
    mock: false,
    async completeStructured({ schema, user, maxTokens }) {
      assert.ok(maxTokens >= 1400, 'blind completion cap applied (batch-scaled, R6.2)');
      if (schema === entailment.BATCH_BLIND_SCHEMA) {
        batchCalls += 1;
        const pairs = [...user.matchAll(/PAIR (\d+):/g)];
        return {
          data: { labels: pairs.map((m) => ({ index: Number(m[1]), label: 'entailed', confidence: 0.97, rationale: 'ok' })) },
          usage: { promptTokens: 10, completionTokens: 2 },
        };
      }
      return { data: { label: 'entailed', confidence: 0.97, rationale: 'ok' }, usage: { promptTokens: 5, completionTokens: 1 } };
    },
  };
  const run = { workflow: 'vendor_diligence', corpus: { 'https://a.test/pricing': PAGE }, steps: {}, usage: {} };
  const verdicts = Array.from({ length: 20 }, (_, i) => ({
    point: `The Pro plan costs $20 per month billed annually variant ${i}.`,
    evidenceSpans: ['The Pro plan costs $20 per month billed annually.'],
    reason: '',
  }));
  const data = { verdicts };
  await auditCriticVerdicts({ llm }, run, data);
  assert.equal(batchCalls, 1, 'phase-1 fits a single 24-pair batch');
  assert.equal(data.entailment.batchPairs, 20);
});

test('writer step: runner passes the completion cap and projected ledger', async () => {
  const seen = [];
  const llm = {
    mock: false,
    async completeStructured(options) {
      seen.push(options);
      return {
        data: { title: 'T', summary: 'S', sections: [{ heading: 'H', body: 'B', citations: [] }], openQuestions: [] },
        usage: { promptTokens: 10, completionTokens: 5 },
      };
    },
  };
  const run = {
    id: 'run-b2-writer',
    workflow: 'vendor_diligence',
    goal: 'Audit Acme',
    sources: ['https://a.test/pricing'],
    corpus: {},
    steps: {
      a1: { status: 'completed', output: { keyPoints: [{ point: 'P', support: [] }], tensions: [], gaps: [] } },
      c1: {
        status: 'completed',
        output: {
          verdicts: [{
            point: 'P', status: 'supported_by_cited_evidence', confidenceBand: 'supported',
            lexicalOverlap: 0.95, evidenceSpans: ['x'.repeat(400), 'second span'], reason: 'r'.repeat(400),
          }],
        },
      },
    },
    usage: {},
  };
  const r = runner.createRunner({ llm, events: null, fetchUrl: async () => { throw new Error('no fetch'); } });
  await r.executeStep(run, { id: 'w1', agent: 'writer', title: 'Write', dependsOn: ['a1', 'c1'], input: {} });
  assert.equal(seen.length, 1, 'single writer call');
  assert.equal(seen[0].maxTokens, 10000, 'writer completion cap applied');
  assert.ok(!seen[0].user.includes('second span'), 'ledger carries one span per verdict');
  assert.ok(!seen[0].user.includes('lexicalOverlap'), 'numeric overlap dropped from writer prompt');
});
