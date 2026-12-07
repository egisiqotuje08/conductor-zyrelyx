'use strict';

// Lane R6.2 regression tests. Each test pins one measured R6
// regression so it cannot silently return:
//  1. extraction volume — single-finding / bare-array / truncated
//     researcher output must keep its findings (R6 snowflake r3 and
//     pagerduty r1 discarded theirs; snowflake completed with 0
//     claims from a status page carrying gold facts);
//  2. critic-empty fallback — findings without verdicts must be
//     rebuilt into audited verdicts or mark the run degraded
//     explicitly, never complete silently (R6 github r1: 10
//     false-support from the audit's findings fallback);
//  3. structured retry storms — a completion-cap truncation
//     escalates the cap and regenerates instead of burning repair
//     calls at the same cap (R6: 73/83 step retries);
//  4. duplicate run execution — two Scheduler.run() calls on one
//     run execute its steps once (R6 github r1 verdict wipe);
//  5. anti-silence trigger — absolute supported volume only; a low
//     ratio with >=3 supported does not re-extract (R6 vercel r2).

const test = require('node:test');
const assert = require('node:assert/strict');

const structured = require('../llm/structured');
const { Router } = require('../llm/router');
const runner = require('../engine/runner');
const { Scheduler } = require('../engine/scheduler');
const { AGENTS } = require('../agents/definitions');

const {
  ensureCriticVerdicts,
  gateAdaptationNeeded,
  renderBriefingMarkdown,
  blindBatchMaxTokens,
} = runner._internals;

const RESEARCHER_SCHEMA = AGENTS.researcher.schema;

const STATUS_PAGE = [
  "Welcome to Snowflake's home for real-time and historical data on system performance.",
  'All Systems Operational.',
  'Snowflake status covers AWS US East and Azure West Europe regions.',
  'Subscribe to updates by email or webhook for incident notifications.',
].join(' ');

test('r62 structured: single-finding object wraps into findings (snowflake r3 shape)', () => {
  const single = {
    claim: 'The status page lists component statuses by cloud region and by service category.',
    sourceUrl: 'https://status.snowflake.com/',
    evidence: "Welcome to Snowflake's home for real-time and historical data on system performance",
  };
  const value = structured.extractJsonValue(JSON.stringify(single));
  const repaired = structured.repairLocal(RESEARCHER_SCHEMA, value);
  assert.ok(repaired, 'single finding repairs');
  assert.equal(repaired.findings.length, 1, 'the finding is kept, not defaulted to []');
  assert.equal(repaired.findings[0].claim, single.claim);
  assert.ok(!('claim' in repaired), 'consumed keys leave the top level');
});

test('r62 structured: bare top-level array wraps into findings', () => {
  const arr = [
    { claim: 'All Systems Operational.', sourceUrl: 'https://status.snowflake.com/', evidence: 'All Systems Operational.' },
    { claim: 'Status covers AWS US East.', sourceUrl: 'https://status.snowflake.com/', evidence: 'AWS US East' },
  ];
  const value = structured.extractJsonValue(JSON.stringify(arr));
  assert.ok(Array.isArray(value), 'array-first text extracts as array');
  const wrapped = structured.wrapArrayValue(RESEARCHER_SCHEMA, value);
  assert.ok(wrapped, 'array wraps');
  assert.equal(wrapped.findings.length, 2, 'both findings kept (object extraction kept only the first)');
});

test('r62 structured: truncated findings JSON salvages finished items', () => {
  const truncated = '{"findings":[{"claim":"All Systems Operational.","sourceUrl":"https://status.snowflake.com/","evidence":"All Systems Operational."},{"claim":"Status covers AWS US East.","sourceUrl":"https://status.snowflake.com/","evidence":"AWS US East"},{"claim":"Subscribe by email","sourceUr';
  const salvage = structured.salvageTruncated(RESEARCHER_SCHEMA, truncated);
  assert.ok(salvage, 'salvage recovers items');
  assert.equal(salvage.salvagedItems, 2, 'two finished findings recovered, cut tail dropped');
  assert.equal(structured.validate(RESEARCHER_SCHEMA, salvage.value).ok, true);
});

test('r62 structured: analyst single point and writer single section wrap', () => {
  const analyst = structured.repairLocal(AGENTS.analyst.schema, {
    point: 'The Pro plan costs $20 per month billed annually.',
    support: ['https://a.test/pricing'],
  });
  assert.equal(analyst.keyPoints.length, 1, 'single key point kept');

  const writer = structured.repairLocal(AGENTS.writer.schema, {
    heading: 'Pricing',
    body: 'Pro costs $20 per month.',
    citations: ['https://a.test/pricing'],
  });
  assert.equal(writer.sections.length, 1, 'single section kept');
  assert.equal(writer.sections[0].heading, 'Pricing');
});

test('r62 router: cap truncation escalates maxTokens and regenerates complete output', async () => {
  const calls = [];
  const full = {
    findings: [
      { claim: 'All Systems Operational.', sourceUrl: 'https://status.snowflake.com/', evidence: 'All Systems Operational.' },
      { claim: 'Status covers AWS US East.', sourceUrl: 'https://status.snowflake.com/', evidence: 'AWS US East' },
      { claim: 'Subscribe by email.', sourceUrl: 'https://status.snowflake.com/', evidence: 'Subscribe to updates by email' },
    ],
  };
  const client = {
    async chat(options) {
      calls.push(options);
      if (calls.length === 1) {
        // Completion-cap truncation: cut mid-third-finding.
        return {
          content: '{"findings":[{"claim":"All Systems Operational.","sourceUrl":"https://status.snowflake.com/","evidence":"All Systems Operational."},{"claim":"Status covers AWS US East.","sourceUrl":"https://status.snowflake.com/","evidence":"AWS US East"},{"claim":"Subscribe by email","sourceUr',
          finishReason: 'length',
          usage: { promptTokens: 100, completionTokens: 2400 },
          model: 'fake-strong',
        };
      }
      return {
        content: JSON.stringify(full),
        finishReason: 'stop',
        usage: { promptTokens: 100, completionTokens: 900 },
        model: 'fake-strong',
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
    schema: RESEARCHER_SCHEMA,
    maxTokens: 2400,
  });
  assert.equal(calls.length, 2, 'one regeneration, no repair-prompt calls');
  assert.ok(calls[1].maxTokens > calls[0].maxTokens, 'cap escalated after truncation');
  assert.equal(result.data.findings.length, 3, 'complete output recovered, not the 2-item salvage');
});

test('r62 router: bare array response accepted without repair calls', async () => {
  const calls = [];
  const client = {
    async chat(options) {
      calls.push(options);
      return {
        content: JSON.stringify([
          { claim: 'All Systems Operational.', sourceUrl: 'https://status.snowflake.com/', evidence: 'All Systems Operational.' },
        ]),
        finishReason: 'stop',
        usage: { promptTokens: 10, completionTokens: 5 },
        model: 'fake-strong',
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
    schema: RESEARCHER_SCHEMA,
    maxTokens: 6000,
  });
  assert.equal(calls.length, 1, 'single call');
  assert.equal(result.data.findings.length, 1);
});

test('r62 snowflake extraction: status-page run produces findings and verdicts end to end', async () => {
  // Mock LLM mimicking the R6 failure shapes: researcher answers
  // with a bare array; analyst with a single point object.
  const llm = {
    mock: false,
    async completeStructured({ schema, agent }) {
      if (schema && schema.properties && schema.properties.findings) {
        return {
          data: structured.wrapArrayValue(RESEARCHER_SCHEMA, [
            { claim: 'All Systems Operational.', sourceUrl: 'https://status.snowflake.com/', evidence: 'All Systems Operational.' },
            { claim: 'Snowflake status covers AWS US East and Azure West Europe regions.', sourceUrl: 'https://status.snowflake.com/', evidence: 'Snowflake status covers AWS US East and Azure West Europe regions.' },
          ]),
          usage: { promptTokens: 100, completionTokens: 50 },
          modelUsed: 'mock',
        };
      }
      if (agent === 'analyst' || (schema && schema.properties && schema.properties.keyPoints)) {
        return {
          data: {
            keyPoints: [
              { point: 'All Systems Operational.', support: ['https://status.snowflake.com/'] },
              { point: 'Snowflake status covers AWS US East and Azure West Europe regions.', support: ['https://status.snowflake.com/'] },
            ],
            tensions: [],
            gaps: [],
          },
          usage: { promptTokens: 50, completionTokens: 20 },
          modelUsed: 'mock',
        };
      }
      if (schema && schema.properties && schema.properties.labels) {
        return { data: { labels: [] }, usage: { promptTokens: 5, completionTokens: 1 }, modelUsed: 'mock' };
      }
      if (agent === 'writer' || (schema && schema.properties && schema.properties.sections)) {
        return {
          data: { title: 'Snowflake briefing', summary: 'Status evidence only.', sections: [{ heading: 'Status', body: 'All systems operational.', citations: ['https://status.snowflake.com/'] }], openQuestions: [] },
          usage: { promptTokens: 50, completionTokens: 20 },
          modelUsed: 'mock',
        };
      }
      return { data: { label: 'partially_entailed', confidence: 0.5, rationale: 'mock' }, usage: { promptTokens: 5, completionTokens: 1 }, modelUsed: 'mock' };
    },
  };
  const fetchUrl = async (url) => ({
    url,
    finalUrl: url,
    status: url.includes('status') ? 200 : 403,
    title: url.includes('status') ? 'Snowflake Status' : 'Just a moment...',
    text: url.includes('status') ? STATUS_PAGE : '',
  });
  const r = runner.createRunner({ llm, events: null, fetchUrl });
  const scheduler = new Scheduler({ store: null, events: null, runner: r });
  const run = {
    id: 'run-r62-snowflake',
    workflow: 'vendor_diligence',
    goal: 'Audit Snowflake',
    sources: ['https://www.snowflake.com/pricing/', 'https://status.snowflake.com/'],
    autoApprove: true,
    steps: {},
    usage: {},
  };
  await scheduler.run(run);
  assert.equal(run.status, 'completed');
  const findings = Object.values(run.steps).reduce(
    (sum, s) => sum + (((s.output || {}).findings || []).length), 0,
  );
  assert.ok(findings > 0, `snowflake-shaped run extracts findings (got ${findings})`);
  const verdicts = ((run.steps.c1 || {}).output || {}).verdicts || [];
  assert.ok(verdicts.length > 0, 'critic verdicts present — no findings fallback needed');
  assert.ok(!run.degraded, 'healthy run is not degraded');
});

test('r62 critic-empty: verdicts rebuilt from findings, run not degraded', async () => {
  const run = {
    id: 'run-r62-critic-rebuild',
    workflow: 'vendor_diligence',
    corpus: { 'https://status.snowflake.com/': STATUS_PAGE },
    steps: {
      r1: {
        status: 'completed',
        output: {
          findings: [
            { claim: 'All Systems Operational.', sourceUrl: 'https://status.snowflake.com/', evidence: 'All Systems Operational.' },
          ],
        },
      },
    },
    usage: {},
  };
  const data = { verdicts: [] };
  const outcome = await ensureCriticVerdicts({ llm: null, events: null }, run, data, { stepId: 'c1', agent: 'critic' });
  assert.equal(outcome.rebuilt, true, 'verdicts rebuilt from findings context');
  assert.ok(data.verdicts.length > 0, 'verdicts present after rebuild');
  assert.equal(data.criticRebuilt, true);
  assert.ok(!run.degraded, 'rebuilt run is not degraded');
});

test('r62 critic-empty: unrebuildable verdicts mark degraded and briefing withholds claims', async () => {
  const run = {
    id: 'run-r62-critic-degraded',
    workflow: 'vendor_diligence',
    corpus: {},
    steps: {
      r1: {
        status: 'completed',
        // Findings exist but carry no usable claim text, so no
        // verdict can be derived from them.
        output: { findings: [{ claim: '   ', sourceUrl: 'https://x.test/', evidence: '' }] },
      },
    },
    usage: {},
  };
  const data = { verdicts: [] };
  const outcome = await ensureCriticVerdicts({ llm: null, events: null }, run, data, { stepId: 'c1', agent: 'critic' });
  assert.equal(outcome.degraded, true);
  assert.equal(data.auditIncomplete, true);
  assert.equal(run.degraded.reason, 'critic-empty');

  const markdown = renderBriefingMarkdown(
    { title: 'Briefing', summary: 'S', sections: [], openQuestions: [] },
    data,
  );
  assert.match(markdown, /Audit incomplete/, 'briefing states the audit did not complete');
  assert.match(markdown, /withheld rather than published as claims/, 'findings are not published as final claims');
});

test('r62 scheduler: duplicate concurrent run() executes steps once, verdicts survive', async () => {
  let executions = 0;
  const fakeRunner = {
    async executeStep(run, step) {
      executions += 1;
      await new Promise((resolve) => setTimeout(resolve, 5));
      if (step.agent === 'planner') {
        return {
          steps: [
            { id: 'r1', agent: 'researcher', title: 'R', dependsOn: [], input: { sourceUrl: 'https://a.test/' } },
            { id: 'a1', agent: 'analyst', title: 'A', dependsOn: ['r1'], input: {} },
            { id: 'c1', agent: 'critic', title: 'C', dependsOn: ['a1'], input: {} },
            { id: 'w1', agent: 'writer', title: 'W', dependsOn: ['a1', 'c1'], input: {} },
            { id: 'f1', agent: 'formatter', title: 'F', dependsOn: ['w1'], input: {} },
          ],
        };
      }
      if (step.agent === 'researcher') return { findings: [{ claim: 'X costs $1.', sourceUrl: 'https://a.test/', evidence: 'X $1' }] };
      if (step.agent === 'analyst') return { keyPoints: [{ point: 'X costs $1.', support: ['https://a.test/'] }], tensions: [], gaps: [] };
      if (step.agent === 'critic') return { verdicts: [{ point: 'X costs $1.', status: 'supported_by_cited_evidence', reason: 'ok' }] };
      if (step.agent === 'writer') return { title: 'T', summary: 'S', sections: [], openQuestions: [] };
      return { markdown: '# T' };
    },
  };
  const scheduler = new Scheduler({ store: null, events: null, runner: fakeRunner });
  const run = {
    id: 'run-r62-duplicate',
    workflow: 'vendor_diligence',
    goal: 'Audit',
    sources: ['https://a.test/'],
    autoApprove: true,
    steps: {},
    usage: {},
  };
  const [first, second] = await Promise.all([scheduler.run(run), scheduler.run(run)]);
  assert.equal(first, second, 'duplicate call joins the same execution');
  assert.equal(run.status, 'completed');
  assert.equal(executions, 6, 'plan + 5 steps executed exactly once');
  assert.equal(run.steps.c1.output.verdicts.length, 1, 'critic verdicts intact after completion');
  assert.equal(run.steps.c1.status, 'completed');
});

test('r62 anti-silence: low ratio with >=3 supported does not trigger; <3 does', () => {
  const healthy = Array.from({ length: 19 }, (_, i) => ({
    status: i < 3 ? 'supported_by_cited_evidence' : 'partially_supported',
  }));
  assert.equal(gateAdaptationNeeded(healthy, {}).triggered, false,
    'vercel-r2 shape (3/19) is a conservative gate, not silence');
  const silent = Array.from({ length: 19 }, (_, i) => ({
    status: i < 2 ? 'supported_by_cited_evidence' : 'partially_supported',
  }));
  assert.equal(gateAdaptationNeeded(silent, {}).triggered, true, '2 supported triggers re-extraction');
  assert.equal(gateAdaptationNeeded([], {}).triggered, false, 'no candidates, no trigger');
});

test('r62 blind batch cap scales with batch size', () => {
  assert.equal(blindBatchMaxTokens(1), 1400, 'single pair keeps the flat cap');
  assert.equal(blindBatchMaxTokens(20), 3200, '20-label batch gets headroom');
  assert.equal(blindBatchMaxTokens(24), 3760);
  assert.ok(blindBatchMaxTokens(64) <= 8000, 'batch cap bounded');
});
