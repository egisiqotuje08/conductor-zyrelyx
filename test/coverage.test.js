'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const coverage = require('../engine/coverage');
const entailment = require('../engine/entailment');
const RunnerModule = require('../engine/runner');
const SchedulerModule = require('../engine/scheduler');

const Runner = RunnerModule.Runner || RunnerModule;
const Scheduler = SchedulerModule.Scheduler || SchedulerModule;

test('classifyTopics maps claims to diligence topics deterministically', () => {
  assert.ok(coverage.classifyTopics('The Pro plan costs $20 per month.').includes('pricing'));
  assert.ok(coverage.classifyTopics('Data is encrypted at rest with AES-256 and SOC 2 audited.').includes('security_compliance'));
  assert.ok(coverage.classifyTopics('The status page lists active incidents and scheduled maintenance.').includes('status_incidents'));
  assert.ok(coverage.classifyTopics('Enterprise includes a 99.99% SLA.').includes('sla_uptime'));
  assert.deepEqual(coverage.classifyTopics(''), []);
});

test('atomicize splits compound pricing claims into matchable atoms', () => {
  const atoms = coverage.atomicize(
    'Basic costs $10 per user/month when billed yearly and includes 5 teams, unlimited issues, unlimited file uploads, and admin roles.',
  );
  assert.ok(atoms.length >= 2, `expected split, got ${JSON.stringify(atoms)}`);
  const gold = "Linear's Basic plan costs $10 per user per month billed yearly.";
  assert.ok(
    atoms.some((a) => coverage.matchesClaim(a, gold) || entailment.lexicalOverlap(a, gold) >= 0.5),
    `an atom should closely match the atomic gold claim: ${JSON.stringify(atoms)}`,
  );
  // Numbers are preserved exactly.
  assert.ok(atoms.join(' ').includes('$10'));
});

test('atomicize respects negation scope and quoted product names', () => {
  const negated = coverage.atomicize('Atlas V2 does not support HTML and XML exports for large workspaces.');
  assert.equal(negated.length, 1);
  const quoted = coverage.atomicize('Acme offers the "Billing and Payments" app to 2M users worldwide.');
  assert.equal(quoted.length, 1);
  const semis = coverage.atomicize('Revenue rose 12% in 2026; costs fell 4% in 2026.');
  assert.equal(semis.length, 2);
  const subject = coverage.atomicize('X100 has 2 ports and 4 cores for edge deployments.');
  assert.ok(subject.some((a) => /X100 has 4 cores/.test(a)), JSON.stringify(subject));
});

test('coverageDiff auto-adds unrepresented findings and never duplicates', () => {
  const findings = [
    { claim: 'The Pro plan costs $20 per month.', sourceUrl: 'https://x/pricing', evidence: 'Pro $20 /mo', evidenceVerified: true, entailmentScore: 0.9 },
    { claim: 'Data is encrypted at rest with AES-256.', sourceUrl: 'https://x/security', evidence: 'at rest (AES-256)', evidenceVerified: true, entailmentScore: 0.8 },
    { claim: 'Support is available 24x7 via chat.', sourceUrl: 'https://x/pricing', evidence: '24x7 chat', evidenceVerified: false, entailmentScore: 0.4 },
  ];
  const analystPoints = [{ point: 'The Pro plan costs $20 per month.', support: ['https://x/pricing'] }];
  const diff = coverage.coverageDiff(findings, analystPoints, { maxPoints: 24 });
  assert.equal(diff.findingsTotal, 3);
  assert.equal(diff.represented, 3);
  assert.equal(diff.autoAdded.length, 2);
  assert.ok(diff.keyPoints.some((kp) => kp.auto && /AES-256/.test(kp.point)));
  assert.ok(diff.keyPoints.some((kp) => kp.auto && /24x7/.test(kp.point)));
  assert.equal(diff.keyPoints.filter((kp) => /\$20/.test(kp.point)).length, 1);

  const capped = coverage.coverageDiff(findings, analystPoints, { maxPoints: 2 });
  assert.equal(capped.keyPoints.length, 2);
});

test('topicCoverage flags thin topics and gapTargets picks empty sources', () => {
  const findings = [
    { claim: 'SOC 2 audits are performed annually.', sourceUrl: 'https://x/security', evidence: 'SOC 2' },
  ];
  const keyPoints = [{ point: 'SOC 2 audits are performed annually.', support: ['https://x/security'] }];
  const tc = coverage.topicCoverage(findings, keyPoints);
  assert.ok(tc.thinTopics.includes('pricing'));
  assert.ok(!tc.thinTopics.includes('security_compliance'));

  const targets = coverage.gapTargets({
    sources: ['https://x/security', 'https://x/pricing'],
    findings,
    corpus: { 'https://x/pricing': 'Pro $20 per month. Hobby $0.' },
    thinTopics: tc.thinTopics,
  });
  assert.ok(targets.some((t) => t.url === 'https://x/pricing'));
});

test('researcherUrls scopes a step to its own sourceUrl', () => {
  const { researcherUrls } = RunnerModule._internals;
  const run = { sources: ['https://a/', 'https://b/', 'https://c/'] };
  assert.deepEqual(researcherUrls(run, { input: { sourceUrl: 'https://b/' } }), ['https://b/']);
  assert.deepEqual(researcherUrls(run, { input: { urls: ['https://c/'] } }), ['https://c/']);
  assert.deepEqual(researcherUrls(run, { input: { sources: ['https://a/'] } }), ['https://a/']);
  assert.deepEqual(researcherUrls(run, { input: {} }), ['https://a/', 'https://b/', 'https://c/']);
});

test('scheduler plan normalization guarantees one researcher per source', () => {
  const scheduler = new Scheduler({ store: null, events: null, runner: null });
  const run = {
    sources: ['https://a/pricing', 'https://a/security', 'https://a/status'],
    plan: {
      steps: [
        { id: 'r1', agent: 'researcher', title: 'Pricing', dependsOn: [], input: { sourceUrl: 'https://a/pricing' } },
        { id: 'a1', agent: 'analyst', title: 'Analyze', dependsOn: ['r1'] },
        { id: 'c1', agent: 'critic', title: 'Check', dependsOn: ['a1'] },
      ],
    },
  };
  scheduler._normalizePlan(run);
  const researchers = run.plan.steps.filter((s) => s.agent === 'researcher');
  assert.equal(researchers.length, 3);
  const analyst = run.plan.steps.find((s) => s.agent === 'analyst');
  assert.deepEqual([...analyst.dependsOn].sort(), researchers.map((r) => r.id).sort());
  assert.ok(run.plan.steps.some((s) => s.agent === 'writer'));
  assert.ok(run.plan.steps.some((s) => s.agent === 'formatter'));
  const writer = run.plan.steps.find((s) => s.agent === 'writer');
  assert.ok(writer.dependsOn.includes('a1') && writer.dependsOn.includes('c1'));
});

test('gap-research pass re-extracts thin topics inside the analyst step', async () => {
  const events = [];
  const pricingText = 'Pro $20 per month. Hobby $0 per month. All prices shown are in USD.';
  const llm = {
    async completeStructured({ agent, context }) {
      if (agent === 'analyst') {
        return {
          data: {
            keyPoints: [{ point: 'SOC 2 audits are performed annually.', support: ['https://x/security'] }],
            tensions: [],
            gaps: [],
          },
          usage: { promptTokens: 10, completionTokens: 5 },
        };
      }
      if (agent === 'researcher') {
        const isGap = context && context.step && context.step.id.startsWith('gr');
        return {
          data: {
            findings: isGap
              ? [{ claim: 'The Pro plan costs $20 per month.', sourceUrl: 'https://x/pricing', evidence: 'Pro $20 per month' }]
              : [{ claim: 'SOC 2 audits are performed annually.', sourceUrl: 'https://x/security', evidence: 'SOC 2 audits' }],
          },
          usage: { promptTokens: 10, completionTokens: 5 },
        };
      }
      throw new Error(`unexpected agent ${agent}`);
    },
  };
  const runner = new Runner({
    llm,
    events: { emit: async (runId, type, data) => events.push({ type, data }) },
    fetchUrl: async (url) => ({ url, finalUrl: url, status: 200, title: '', text: pricingText }),
    sleep: async () => {},
  });

  const run = {
    id: 'run-gap',
    workflow: 'vendor_diligence',
    goal: 'Audit vendor X',
    sources: ['https://x/security', 'https://x/pricing'],
    steps: {
      r1: {
        status: 'completed',
        output: {
          findings: [{ claim: 'SOC 2 audits are performed annually.', sourceUrl: 'https://x/security', evidence: 'SOC 2 audits', evidenceVerified: true, entailmentScore: 0.9 }],
        },
      },
    },
    corpus: { 'https://x/pricing': pricingText, 'https://x/security': 'SOC 2 audits are performed annually.' },
    usage: { promptTokens: 0, completionTokens: 0, costUsd: 0 },
  };

  const output = await runner.executeStep(run, {
    id: 'a1',
    agent: 'analyst',
    title: 'Analyze',
    dependsOn: ['r1'],
    input: {},
  });

  assert.ok(output.keyPoints.some((kp) => /\$20/.test(kp.point)), `pricing point merged: ${JSON.stringify(output.keyPoints)}`);
  assert.equal(output.coverage.gapResearch.ran, true);
  assert.ok(output.coverage.gapResearch.newFindings >= 1);
  assert.ok(events.some((e) => e.type === 'gap_research_started'));
  assert.ok(events.some((e) => e.type === 'gap_research_completed'));
  const gapStep = Object.values(run.steps).find((s) => s.gapPass);
  assert.ok(gapStep && gapStep.status === 'completed');
});

test('batched blind entailment falls back per-pair on missing labels', async () => {
  let singleCalls = 0;
  let batchCalls = 0;
  const llm = {
    async completeStructured({ schema, agent }) {
      if (agent === 'critic' && schema === entailment.BATCH_BLIND_SCHEMA) {
        batchCalls += 1;
        // Deliberately omit index 1 to force the per-pair fallback.
        return {
          data: { labels: [{ index: 0, label: 'entailed', confidence: 0.9, rationale: 'span states it' }] },
          usage: { promptTokens: 1, completionTokens: 1 },
        };
      }
      if (agent === 'critic' && schema === entailment.BLIND_SCHEMA) {
        singleCalls += 1;
        return {
          data: { label: 'entailed', confidence: 0.8, rationale: 'fallback label' },
          usage: { promptTokens: 1, completionTokens: 1 },
        };
      }
      if (agent === 'critic') {
        return {
          data: {
            verdicts: [
              { point: 'The Pro plan costs $20 per month.', status: 'unsupported', reason: 'raw', evidenceSpans: ['Pro $20 per month'] },
              { point: 'Data is encrypted at rest with AES-256.', status: 'unsupported', reason: 'raw', evidenceSpans: ['at rest (AES-256)'] },
            ],
          },
          usage: { promptTokens: 1, completionTokens: 1 },
        };
      }
      throw new Error(`unexpected agent ${agent}`);
    },
  };
  const runner = new Runner({
    llm,
    events: { emit: async () => {} },
    fetchUrl: async () => { throw new Error('no fetch expected'); },
    sleep: async () => {},
  });
  const run = {
    id: 'run-blind',
    workflow: 'vendor_diligence',
    goal: 'Audit',
    sources: [],
    steps: {
      a1: {
        status: 'completed',
        output: {
          keyPoints: [
            { point: 'The Pro plan costs $20 per month.', support: [] },
            { point: 'Data is encrypted at rest with AES-256.', support: [] },
          ],
          tensions: [],
          gaps: [],
        },
      },
    },
    corpus: { 'https://x/': 'Pro $20 per month. Data encrypted at rest (AES-256).' },
    usage: { promptTokens: 0, completionTokens: 0, costUsd: 0 },
  };
  const output = await runner.executeStep(run, {
    id: 'c1',
    agent: 'critic',
    title: 'Check',
    dependsOn: ['a1'],
    input: {},
  });
  assert.equal(batchCalls, 1);
  assert.equal(singleCalls, 1, 'missing batch label must fall back to a per-pair call');
  assert.equal(output.verdicts[0].blindLabel, 'entailed');
  assert.equal(output.verdicts[1].blindLabel, 'entailed');
  assert.equal(output.verdicts[0].status, 'supported_by_cited_evidence');
});

test('abandoned step execution writes nothing after scheduler timeout', async () => {
  const events = [];
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const llm = {
    async completeStructured() {
      await gate;
      return {
        data: { findings: [{ claim: 'Late claim.', sourceUrl: 'https://x/', evidence: 'Late claim.' }] },
        usage: { promptTokens: 5, completionTokens: 5 },
      };
    },
  };
  const runner = new Runner({
    llm,
    events: { emit: async (runId, type, data) => events.push({ type, data }) },
    fetchUrl: async (url) => ({ url, finalUrl: url, status: 200, title: '', text: 'Late claim.' }),
    sleep: async () => {},
  });
  const run = {
    id: 'run-zombie',
    workflow: 'briefing',
    goal: 'Audit',
    sources: ['https://x/'],
    steps: {},
    usage: { promptTokens: 0, completionTokens: 0, costUsd: 0 },
  };
  const execution = runner.executeStep(run, {
    id: 'r1',
    agent: 'researcher',
    title: 'Research',
    dependsOn: [],
    input: { sourceUrl: 'https://x/' },
  });
  // Let the step reach the LLM call, then simulate the scheduler timeout.
  await new Promise((resolve) => setTimeout(resolve, 20));
  run.steps.r1.abandoned = true;
  run.steps.r1.status = 'failed';
  release();
  await assert.rejects(execution, (err) => err && err.code === 'STEP_ABANDONED');
  assert.equal(run.steps.r1.status, 'failed', 'zombie must not overwrite the timeout failure');
  assert.equal(run.steps.r1.output, undefined);
  assert.ok(!events.some((e) => e.type === 'step_completed'));
});
