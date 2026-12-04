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

test('coverageDiff strips framing and auto-adds crisp form on weak representation', () => {
  const findings = [
    { claim: 'Notion encrypts data in transit using TLS 1.2 or higher.', sourceUrl: 'https://x/security', evidence: 'encrypted in transit (TLS 1.2 or higher)', evidenceVerified: true, entailmentScore: 0.9 },
  ];
  const analystPoints = [
    { point: 'The security page states that data is encrypted in transit using TLS 1.2 or higher.', support: ['https://x/security'] },
  ];
  const diff = coverage.coverageDiff(findings, analystPoints);
  // Framing stripped from the analyst point itself.
  assert.ok(!diff.keyPoints.some((kp) => /^The security page states/.test(kp.point)), JSON.stringify(diff.keyPoints));
  // The stripped point now strongly represents the finding, or the crisp
  // atomic form was auto-added — either way a matchable point exists.
  assert.ok(diff.keyPoints.some((kp) => coverage.matchesClaim(kp.point, findings[0].claim)));
  assert.equal(diff.represented, 1);
});

test('coverageDiff cap 32 leaves room for gap findings after 24 analyst points', () => {
  const analystPoints = Array.from({ length: 24 }, (_, i) => ({
    point: `Vendor feature number ${i} is included in the plan.`,
    support: ['https://x/pricing'],
  }));
  const findings = [
    { claim: 'The Basic plan costs $10 per user per month billed yearly.', sourceUrl: 'https://x/pricing', evidence: 'Basic $10 billed yearly', evidenceVerified: true, entailmentScore: 0.95 },
  ];
  const diff = coverage.coverageDiff(findings, analystPoints);
  assert.ok(diff.keyPoints.length > 24, `cap should allow auto-adds past 24: ${diff.keyPoints.length}`);
  assert.ok(diff.keyPoints.some((kp) => kp.auto && /\$10/.test(kp.point)));
});

test('topicCoverage substance: pricing points without an SLA figure leave sla_uptime thin', () => {
  const keyPoints = [
    { point: "Vercel's Enterprise plan has custom pricing.", support: ['https://x/pricing'] },
    { point: 'Vercel lists prices in USD.', support: ['https://x/pricing'] },
  ];
  const tc = coverage.topicCoverage([], keyPoints);
  assert.ok(tc.thinTopics.includes('sla_uptime'));
  const withSla = coverage.topicCoverage([], [
    ...keyPoints,
    { point: "Vercel's Enterprise tier includes a 99.99% SLA.", support: ['https://x/pricing'] },
  ]);
  assert.ok(!withSla.thinTopics.includes('sla_uptime'));
});

test('cleanEvidence extracts readable strings from JSON-blob evidence', () => {
  const blob = '"feature":[0,"Uptime SLA"],"values":[0,{"free":[0,false],"business":[0,"100% uptime SLA"]}]';
  const cleaned = coverage.cleanEvidence(blob);
  assert.ok(/Uptime SLA/.test(cleaned), cleaned);
  assert.ok(/100% uptime SLA/.test(cleaned), cleaned);
  assert.ok(!/\[0,/.test(cleaned), cleaned);
  assert.equal(coverage.cleanEvidence('Plain sentence evidence.'), 'Plain sentence evidence.');
});

test('fragment claims are filtered from the ledger and auto-adds', () => {
  assert.equal(coverage.isFragmentClaim('Enterprise Search.'), true);
  assert.equal(coverage.isFragmentClaim('Five Core Services components.'), true);
  assert.equal(coverage.isFragmentClaim('Pro costs $20.'), false);
  assert.equal(coverage.isFragmentClaim('Enterprise includes a 99.99% SLA.'), false);
  // r3.2: table-cell enumerations up to 8 tokens with no verb/number.
  assert.equal(coverage.isFragmentClaim('Login and user accounts and view and edit content.'), true);
  assert.equal(coverage.isFragmentClaim('Databases, search, and notifications.'), true);
  assert.equal(coverage.isFragmentClaim('Notion controls third-party app access to workspaces.'), false);
  const diff = coverage.coverageDiff(
    [{ claim: 'Notion Agent and Enterprise Search.', sourceUrl: 'https://x/', evidence: 'Notion Agent Enterprise Search', evidenceVerified: true, entailmentScore: 0.9 }],
    [{ point: 'Login and user accounts.', support: [] }, { point: 'Notion encrypts data at rest with AES-256.', support: [] }],
  );
  assert.ok(!diff.keyPoints.some((kp) => /Enterprise Search|Login and user/.test(kp.point)), JSON.stringify(diff.keyPoints));
  assert.ok(diff.keyPoints.some((kp) => /AES-256/.test(kp.point)));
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
        if (batchCalls > 1) {
          // r4 confirm batch: fresh independent call confirms both.
          return {
            data: { labels: [
              { index: 0, label: 'entailed', confidence: 0.9, rationale: 'confirm yes' },
              { index: 1, label: 'entailed', confidence: 0.9, rationale: 'confirm yes' },
            ] },
            usage: { promptTokens: 1, completionTokens: 1 },
          };
        }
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
              { point: 'The Pro plan costs $20 per month.', status: 'unsupported', reason: 'raw', evidenceSpans: ['The Pro plan costs $20 per month.'] },
              { point: 'Data is encrypted at rest with AES-256.', status: 'unsupported', reason: 'raw', evidenceSpans: ['Data is encrypted at rest with AES-256.'] },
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
    corpus: { 'https://x/': 'The Pro plan costs $20 per month. Data is encrypted at rest with AES-256.' },
    usage: { promptTokens: 0, completionTokens: 0, costUsd: 0 },
  };
  const output = await runner.executeStep(run, {
    id: 'c1',
    agent: 'critic',
    title: 'Check',
    dependsOn: ['a1'],
    input: {},
  });
  // r4: 1 initial batch + 1 fresh confirm batch (both entailed
  // verdicts require confirmation); 1 per-pair fallback for the
  // deliberately missing initial batch label.
  assert.equal(batchCalls, 2);
  assert.equal(singleCalls, 1, 'missing batch label falls back per-pair');
  assert.equal(output.verdicts[0].blindLabel, 'entailed');
  assert.equal(output.verdicts[1].blindLabel, 'entailed');
  assert.equal(output.verdicts[0].blindConfirm, 'entailed');
  assert.equal(output.verdicts[0].status, 'supported_by_cited_evidence');
});

test('confirm-blind downgrades a batched entailed the per-pair check rejects', async () => {
  let batchCalls = 0;
  const llm = {
    async completeStructured({ schema, agent }) {
      if (agent === 'critic' && schema === entailment.BATCH_BLIND_SCHEMA) {
        batchCalls += 1;
        // r4: the confirm batch is a fresh independent call; it
        // rejects what the first batch accepted.
        return {
          data: { labels: [{ index: 0, label: batchCalls > 1 ? 'partially_entailed' : 'entailed', confidence: 0.9, rationale: 'batch says yes' }] },
          usage: { promptTokens: 1, completionTokens: 1 },
        };
      }
      if (agent === 'critic' && schema === entailment.BLIND_SCHEMA) {
        return {
          data: { label: 'partially_entailed', confidence: 0.7, rationale: 'span covers only part' },
          usage: { promptTokens: 1, completionTokens: 1 },
        };
      }
      if (agent === 'critic') {
        return {
          data: {
            verdicts: [
              { point: 'The Pro plan costs $20 per month.', status: 'unsupported', reason: 'raw', evidenceSpans: ['The Pro plan costs $20 per month.'] },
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
    id: 'run-confirm',
    workflow: 'vendor_diligence',
    goal: 'Audit',
    sources: [],
    steps: {
      a1: {
        status: 'completed',
        output: {
          keyPoints: [{ point: 'The Pro plan costs $20 per month.', support: [] }],
          tensions: [],
          gaps: [],
        },
      },
    },
    corpus: { 'https://x/': 'The Pro plan costs $20 per month.' },
    usage: { promptTokens: 0, completionTokens: 0, costUsd: 0 },
  };
  const output = await runner.executeStep(run, {
    id: 'c1',
    agent: 'critic',
    title: 'Check',
    dependsOn: ['a1'],
    input: {},
  });
  assert.equal(output.verdicts[0].blindConfirm, 'partially_entailed');
  // r3.2 gate keeps batch and confirm labels separate; the gate (not
  // label overwriting) performs the downgrade.
  assert.equal(output.verdicts[0].blindLabel, 'entailed');
  assert.equal(output.verdicts[0].status, 'partially_supported');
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

test('r4: meta-points are filtered from the ledger, factual points kept', () => {
  assert.equal(coverage.isMetaPoint("Cloudflare Free's $0/month price claim is unverified."), true);
  assert.equal(coverage.isMetaPoint('Cloudflare Free plan costs $0.'), false);
  const merged = coverage.coverageDiff(
    [{ claim: 'Cloudflare Free plan costs $0.', evidence: 'Free $0', sourceUrl: 'https://x/', evidenceVerified: true }],
    [
      { point: "Cloudflare Free's $0/month price claim is unverified.", support: ['https://x/'] },
      { point: 'Cloudflare Free plan costs $0.', support: ['https://x/'] },
    ],
  );
  const points = (merged.keyPoints || merged.points || []).map((p) => p.point);
  assert.ok(!points.some((p) => /unverified/i.test(p)), 'meta-point must not reach the ledger');
  assert.ok(points.some((p) => p.includes('costs $0')), 'factual point must survive');
});

test('r4: cleanEvidence extracts plan pricing lines from JSON matrices', () => {
  const blob = '{"plans":[{"slug":"free","price":[0,"$0"]},{"slug":"pro","price":[0,"$20"],"billing":"$25/mo billed monthly"},{"slug":"business","price":[0,"$250"]}]}';
  const cleaned = coverage.cleanEvidence(blob);
  assert.match(cleaned, /Free \$0/);
  assert.match(cleaned, /Pro \$20/);
  assert.match(cleaned, /Business \$250/);
});
