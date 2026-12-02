'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const structured = require('../llm/structured');
const { evaluate } = require('../tools/calculator');
const { isPrivateIp, assertPublicUrl } = require('../tools/fetch_url');
const RouterModule = require('../llm/router');
const SchedulerModule = require('../engine/scheduler');
const RunnerModule = require('../engine/runner');
const EventBusModule = require('../engine/events');
const RunStoreModule = require('../store/runs');
const { AGENTS } = require('../agents/definitions');
const { buildPrompt } = require('../agents/prompts');

const Router = RouterModule.Router || RouterModule;
const Scheduler = SchedulerModule.Scheduler || SchedulerModule;
const Runner = RunnerModule.Runner || RunnerModule;
const EventBus = EventBusModule.EventBus || EventBusModule;
const RunStore = RunStoreModule.RunStore || RunStoreModule;

test('structured extraction handles fenced JSON, prose, nested braces, and invalid inputs', () => {
  const fenced = [
    'Here is the output:',
    '```json',
    '{"name": "Conductor", "note": "braces {inside} string", "count": 3}',
    '```',
    'Done.',
  ].join('\n');

  const extracted = structured.extractJson(fenced);
  assert.deepEqual(extracted, {
    name: 'Conductor',
    note: 'braces {inside} string',
    count: 3,
  });

  const withLeadingNoise = 'prefix {not json} then {"ok": true, "nested": {"items": [1, 2]}} suffix';
  assert.deepEqual(structured.extractJson(withLeadingNoise), {
    ok: true,
    nested: { items: [1, 2] },
  });

  assert.equal(structured.extractJson('no json here'), null);
  assert.equal(structured.extractJson('{unclosed'), null);
  assert.equal(structured.extractJson(null), null);
});

test('structured validation accepts conforming objects and rejects schema violations', () => {
  const schema = {
    type: 'object',
    required: ['name', 'status', 'tags', 'count'],
    properties: {
      name: { type: 'string', minLength: 2 },
      status: { type: 'string', enum: ['supported', 'weak', 'unsupported'] },
      tags: {
        type: 'array',
        minItems: 1,
        items: { type: 'string', minLength: 1 },
      },
      count: { type: 'number' },
    },
  };

  const valid = structured.validate(schema, {
    name: 'alpha',
    status: 'supported',
    tags: ['verified'],
    count: 4,
  });
  assert.equal(valid.ok, true);
  assert.deepEqual(valid.errors, []);

  const invalid = structured.validate(schema, {
    name: 'a',
    status: 'unknown',
    tags: [],
    count: 'not-a-number',
  });
  assert.equal(invalid.ok, false);
  assert.ok(invalid.errors.length >= 4);

  const missingRequired = structured.validate(schema, { name: 'alpha' });
  assert.equal(missingRequired.ok, false);
  assert.ok(missingRequired.errors.some((err) => err.includes('is required')));

  const repair = structured.repairPrompt(schema, '{"name":"a"}', invalid.errors);
  assert.match(repair, /Required schema:/);
  assert.match(repair, /Validation errors:/);
  assert.match(repair, /<<<BEGIN_PREVIOUS_RESPONSE>>>/);
});

test('calculator evaluates valid expressions accurately and rejects unsafe or invalid input', () => {
  assert.equal(evaluate('2 + 3 * 4'), 14);
  assert.equal(evaluate('(2 + 3) * 4'), 20);
  assert.equal(evaluate('10 - 3 - 2'), 5);
  assert.equal(evaluate('-5 + 2'), -3);
  assert.equal(evaluate('-(3 + 4)'), -7);
  assert.equal(evaluate('2 ^ 3 ^ 2'), 512);
  assert.equal(evaluate('2 ^ -3'), 0.125);
  assert.equal(evaluate('17 % 5'), 2);
  assert.equal(evaluate('sqrt(16) + abs(-3.5) + round(2.6)'), 10.5);
  assert.equal(evaluate('min(9, 2, 5) + max(1, 7, 3)'), 9);
  assert.ok(Math.abs(evaluate('pi * 2') - Math.PI * 2) < 1e-12);
  assert.ok(Math.abs(evaluate('e') - Math.E) < 1e-12);

  assert.throws(() => evaluate('1 / 0'), /Division by zero/);
  assert.throws(() => evaluate('5 % 0'), /Modulo by zero/);
  assert.throws(() => evaluate('sqrt(-1)'), /non-negative/);
  assert.throws(() => evaluate('process.exit(1)'), /Unknown identifier|Invalid character/);
  assert.throws(() => evaluate('eval("1+1")'), /Unknown identifier|Invalid character/);
  assert.throws(() => evaluate('(1 + 2'), /Expected "\)"/);
  assert.throws(() => evaluate('1e308 * 10'), /non-finite/);
  assert.throws(() => evaluate(123), TypeError);
});

test('SSRF guard classifies private IPs and blocks unsafe URLs', async () => {
  // Private, loopback, link-local, metadata, CGNAT, multicast, and reserved IPv4 addresses
  for (const ip of [
    '127.0.0.1',
    '10.0.0.1',
    '172.16.0.1',
    '172.31.255.254',
    '192.168.1.10',
    '169.254.169.254',
    '0.0.0.0',
    '100.64.0.1',
    '198.18.0.1',
    '224.0.0.1',
    '255.255.255.255',
  ]) {
    assert.equal(isPrivateIp(ip), true, `Expected IPv4 ${ip} to be blocked`);
  }

  // Non-public IPv6 addresses and fail-closed invalid inputs
  for (const ip of [
    '::1',
    '::',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    '::ffff:127.0.0.1',
    '::ffff:10.0.0.1',
    '2001:db8::1',
    '',
    'not-an-ip',
    null,
  ]) {
    assert.equal(isPrivateIp(ip), true, `Expected ${String(ip)} to be blocked`);
  }

  // Public IPv4 and global-unicast IPv6 addresses
  for (const ip of ['1.1.1.1', '8.8.8.8', '93.184.216.34', '2606:4700:4700::1111']) {
    assert.equal(isPrivateIp(ip), false, `Expected public IP ${ip} to be allowed`);
  }

  // assertPublicUrl blocks non-HTTP(S), credentials, localhost, and private IP literals
  for (const blockedUrl of [
    'file:///etc/passwd',
    'ftp://1.1.1.1/file',
    'javascript:alert(1)',
    'https://user:pass@1.1.1.1/',
    'http://localhost:8787/',
    'http://api.localhost/secret',
    'http://127.0.0.1/',
    'http://169.254.169.254/latest/meta-data/',
    'http://10.0.0.5/',
    'http://192.168.1.1/',
    'http://[::1]/',
  ]) {
    await assert.rejects(
      () => assertPublicUrl(blockedUrl),
      (err) => err && err.code === 'ERR_SSRF_BLOCKED',
      `Expected ${blockedUrl} to reject with ERR_SSRF_BLOCKED`
    );
  }

  const parsedPublic = await assertPublicUrl('https://1.1.1.1/dns-query');
  assert.equal(parsedPublic.hostname, '1.1.1.1');
});

test('router mock output validates against every agent schema', async () => {
  const router = new Router({ mock: true });
  const sourceUrl = 'https://example.com/report';
  const fetchedText =
    'Grid battery installations rose 45 percent in 2026 across major utility markets. ' +
    'Average storage duration increased from two hours to four hours.';

  const contexts = {
    planner: {
      goal: 'Assess 2026 grid battery storage trends',
      workflow: 'briefing',
      sources: [sourceUrl],
    },
    researcher: {
      goal: 'Assess 2026 grid battery storage trends',
      workflow: 'briefing',
      sources: [sourceUrl],
      toolResults: [
        {
          url: sourceUrl,
          finalUrl: sourceUrl,
          status: 200,
          title: '2026 Storage Report',
          text: fetchedText,
        },
      ],
    },
    analyst: {
      goal: 'Assess 2026 grid battery storage trends',
      workflow: 'briefing',
      inputs: {
        r1: {
          findings: [
            {
              claim: 'Grid battery installations rose 45 percent in 2026 across major utility markets.',
              sourceUrl,
              evidence: 'Grid battery installations rose 45 percent in 2026 across major utility markets.',
            },
          ],
        },
      },
    },
    critic: {
      goal: 'Assess 2026 grid battery storage trends',
      workflow: 'briefing',
      inputs: {
        r1: {
          findings: [
            {
              claim: 'Grid battery installations rose 45 percent in 2026 across major utility markets.',
              sourceUrl,
              evidence: 'Grid battery installations rose 45 percent in 2026 across major utility markets.',
            },
          ],
        },
        a1: {
          keyPoints: [
            {
              point: 'Grid battery installations rose 45 percent in 2026 across major utility markets.',
              support: [sourceUrl],
            },
          ],
          tensions: [],
          gaps: [],
        },
      },
    },
    writer: {
      goal: 'Assess 2026 grid battery storage trends',
      workflow: 'briefing',
      inputs: {
        a1: {
          keyPoints: [
            {
              point: 'Grid battery installations rose 45 percent in 2026 across major utility markets.',
              support: [sourceUrl],
            },
          ],
          tensions: [],
          gaps: [],
        },
        c1: {
          verdicts: [
            {
              point: 'Grid battery installations rose 45 percent in 2026 across major utility markets.',
              status: 'supported',
              reason: `Matching keywords were found in fetched evidence from ${sourceUrl}.`,
            },
          ],
        },
      },
    },
    formatter: {
      goal: 'Assess 2026 grid battery storage trends',
      workflow: 'briefing',
      inputs: {
        w1: {
          title: '2026 Grid Battery Storage Trends',
          summary: 'Summary of key findings.',
          sections: [
            {
              heading: 'Growth',
              body: 'Grid battery installations rose 45 percent in 2026.',
              citations: [sourceUrl],
            },
          ],
          openQuestions: ['How will regional tariffs affect 2027 deployments?'],
        },
      },
    },
  };

  for (const [agentName, definition] of Object.entries(AGENTS)) {
    const ctx = contexts[agentName];
    const prompt = buildPrompt(agentName, ctx);
    const response = await router.completeStructured({
      tier: definition.tier,
      system: prompt.system,
      user: prompt.user,
      schema: definition.schema,
      agent: agentName,
      context: ctx,
    });

    assert.equal(response.modelUsed, 'mock', `Expected mock model for ${agentName}`);
    const check = structured.validate(definition.schema, response.data);
    assert.equal(
      check.ok,
      true,
      `Mock output for ${agentName} failed validation: ${check.errors.join('; ')}`
    );
  }
});

test('scheduler + mock completes end-to-end briefing run with citations and persisted events', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'conductor-e2e-'));
  try {
    const store = new RunStore(tmpDir);
    const events = new EventBus({ store });
    const router = new Router({ mock: true });

    const fixtures = new Map([
      [
        'https://example.com/solar',
        {
          url: 'https://example.com/solar',
          finalUrl: 'https://example.com/solar',
          status: 200,
          title: 'Solar Capacity 2026',
          text: 'Utility solar capacity expanded by 32 percent globally in 2026. Inverter efficiency reached record levels across commercial installations.',
        },
      ],
      [
        'https://example.org/storage',
        {
          url: 'https://example.org/storage',
          finalUrl: 'https://example.org/storage',
          status: 200,
          title: 'Storage Deployment 2026',
          text: 'Battery storage co-located with solar plants reduced curtailment by 28 percent. Four-hour lithium iron phosphate packs dominated new bids.',
        },
      ],
    ]);

    const runner = new Runner({
      llm: router,
      events,
      fetchUrl: async (url) => {
        const hit = fixtures.get(url);
        if (!hit) throw new Error(`Unexpected URL in test: ${url}`);
        return hit;
      },
    });
    const scheduler = new Scheduler({ store, events, runner });

    const run = {
      id: 'run-e2e-auto',
      workflow: 'briefing',
      goal: 'Summarize 2026 solar and battery storage progress',
      sources: [...fixtures.keys()],
      autoApprove: true,
      status: 'pending',
      createdAt: new Date().toISOString(),
      plan: null,
      steps: {},
      usage: { promptTokens: 0, completionTokens: 0, costUsd: 0 },
      result: null,
      checkpointResolved: false,
      events: [],
    };

    await store.create(run);
    const completed = await scheduler.run(run);

    assert.equal(completed.status, 'completed');
    assert.ok(Array.isArray(completed.plan?.steps) && completed.plan.steps.length >= 6);
    for (const step of completed.plan.steps) {
      assert.equal(completed.steps[step.id]?.status, 'completed', `Step ${step.id} should complete`);
    }

    assert.ok(completed.result, 'Expected run.result');
    assert.equal(typeof completed.result.title, 'string');
    assert.equal(typeof completed.result.summary, 'string');
    assert.ok(Array.isArray(completed.result.sections) && completed.result.sections.length > 0);
    assert.equal(typeof completed.result.markdown, 'string');
    assert.ok(completed.result.markdown.includes('# '));

    const allCitations = completed.result.sections.flatMap((section) => section.citations || []);
    assert.ok(allCitations.includes('https://example.com/solar'));
    assert.ok(allCitations.includes('https://example.org/storage'));

    const criticStep = completed.plan.steps.find((step) => step.agent === 'critic');
    assert.ok(criticStep, 'Expected a critic step in plan');
    assert.ok(Array.isArray(completed.steps[criticStep.id].output.verdicts));
    assert.ok(completed.steps[criticStep.id].output.verdicts.length > 0);

    const persisted = await store.get(run.id);
    assert.equal(persisted.status, 'completed');
    const eventTypes = new Set(persisted.events.map((event) => event.type));
    assert.ok(eventTypes.has('step_started'));
    assert.ok(eventTypes.has('tool_called'));
    assert.ok(eventTypes.has('tool_result'));
    assert.ok(eventTypes.has('step_completed'));
    assert.ok(eventTypes.has('run_completed'));
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('scheduler pauses at checkpoint when autoApprove is false and completes after approval', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'conductor-ckpt-'));
  try {
    const store = new RunStore(tmpDir);
    const events = new EventBus({ store });
    const router = new Router({ mock: true });
    const runner = new Runner({
      llm: router,
      events,
      fetchUrl: async (url) => ({
        url,
        finalUrl: url,
        status: 200,
        title: 'Fixture',
        text: 'Deterministic checkpoint verification completed cleanly.',
      }),
    });
    const scheduler = new Scheduler({ store, events, runner });
    scheduler.checkpointPollMs = 20;

    const run = {
      id: 'run-e2e-checkpoint',
      workflow: 'url_digest',
      goal: 'Verify human-in-the-loop checkpoint approval',
      sources: [],
      autoApprove: false,
      status: 'pending',
      createdAt: new Date().toISOString(),
      plan: null,
      steps: {},
      usage: { promptTokens: 0, completionTokens: 0, costUsd: 0 },
      result: null,
      checkpointResolved: false,
      events: [],
    };

    await store.create(run);

    let sawCheckpointWaiting = false;
    const unsubscribe = events.subscribe(run.id, async (event) => {
      if (event.type === 'checkpoint_waiting') {
        sawCheckpointWaiting = true;
        await store.update(run.id, { checkpointResolved: true });
        await events.emit(run.id, 'checkpoint_resolved', { action: 'approve' });
      }
    });

    try {
      const completed = await scheduler.run(run);
      assert.equal(sawCheckpointWaiting, true);
      assert.equal(completed.status, 'completed');
      assert.ok(completed.result && typeof completed.result.markdown === 'string');
    } finally {
      unsubscribe();
    }
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
