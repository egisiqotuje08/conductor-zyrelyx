'use strict';

const definitions = require('../agents/definitions');
const AGENTS = definitions && (definitions.AGENTS || definitions);

// Adaptive parallelism (lane-B, R5 efficiency round): the old fixed
// cap of 4 with chunk barriers left levels idle behind slow steps.
// The pool now runs up to DEFAULT_MAX_CONCURRENCY steps at once with
// no chunk barrier, bounded by per-agent caps, and adapts AIMD-style
// to provider pressure: a rate-limit/overload failure halves the
// effective concurrency (floor 2), each success raises it by one up
// to the configured cap. Per-call transport backoff stays in
// llm/client.js (429/403/5xx retry delays); the scheduler layer only
// controls fan-out. Config: run.config.maxConcurrency /
// run.config.researcherConcurrency, Scheduler options, or env
// CONDUCTOR_MAX_CONCURRENCY / CONDUCTOR_RESEARCHER_CONCURRENCY.
// Researcher cap: r3.1e showed 3+ parallel extractions can saturate
// upstream rotation; the default cap is 4 with AIMD fallback toward 2
// under observed rate-limit pressure instead of a fixed 2.
const DEFAULT_MAX_CONCURRENCY = 8;
const MAX_CONCURRENCY_LIMIT = 32;

function clampConcurrency(value, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(MAX_CONCURRENCY_LIMIT, Math.floor(n));
}

function resolveConcurrency(run, scheduler) {
  const runConfig = (run && typeof run.config === 'object' && run.config) || {};
  const maxConcurrency = clampConcurrency(
    runConfig.maxConcurrency ?? scheduler.maxConcurrency ?? process.env.CONDUCTOR_MAX_CONCURRENCY,
    DEFAULT_MAX_CONCURRENCY,
  );
  const researcherCap = clampConcurrency(
    runConfig.researcherConcurrency ??
      (scheduler.agentConcurrency && scheduler.agentConcurrency.researcher) ??
      process.env.CONDUCTOR_RESEARCHER_CONCURRENCY,
    Math.min(4, maxConcurrency),
  );
  return {
    maxConcurrency,
    agentConcurrency: { researcher: Math.min(researcherCap, maxConcurrency) },
  };
}

function isRateLimitFailure(error) {
  if (!error) return false;
  const status = Number(error.status);
  if (status === 429 || status === 403 || status === 503) return true;
  return /429|rate.?limit|too many requests|overloaded|quota/i.test(errorMessage(error));
}
const DEFAULT_STEP_TIMEOUT_MS = 900_000;
// Per-agent step budgets: fast-tier researchers are capped tighter so a
// stalled fetch fails fast; strong-tier synthesis steps get the full budget.
const AGENT_STEP_TIMEOUT_MS = Object.freeze({
  // Planner is one fast-tier structured call plus deterministic plan
  // normalization; 300s bounds a stalled planner (round-3.1: planner
  // burned the 900s default under VPS load before failing the run).
  planner: 300_000,
  // Researcher budget 600s (r3.1d): slow-upstream generations on
  // large pages legitimately exceed 420s; killing them loses whole
  // sources (Cloudflare plans/status timeouts in r3.1b/c reps).
  researcher: 600_000,
  // Analyst budget covers synthesis + coverage-diff + the gap-research
  // pass (targeted re-extraction) that runs inside the analyst step.
  analyst: 600_000,
  // Critic budget covers the verdict call + batched CLBE-SF blind checks.
  // Critic budget 900s (r3.1i): verdict call + batched blind +
  // confirm-blind per-pair calls exceed 600s on a slow upstream
  // (Vercel r2 critic timeout lost all verdicts).
  critic: 900_000,
  // Writer budget (round-3.1): writing is a single synthesis call; the
  // 900s default let a stalled writer hold a run for 30+ minutes under
  // load (round-3 Vercel r2). 600s bounds tail latency.
  writer: 600_000,
  formatter: 180_000,
});
const DEFAULT_CHECKPOINT_POLL_MS = 500;
const DEFAULT_CHECKPOINT_TIMEOUT_MS = 30 * 60 * 1000;

function hasOwn(value, key) {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function errorMessage(error) {
  if (error && typeof error.message === 'string' && error.message) {
    return error.message;
  }
  if (typeof error === 'string') return error;

  try {
    const serialized = JSON.stringify(error);
    if (serialized) return serialized;
  } catch (_) {
    // Fall through to String().
  }

  return String(error);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// R6.2: in-process registry of runs currently executing. R6 github
// r1 was executed by two concurrent Scheduler.run() calls on the
// same run object; the second reset the critic step (output=null)
// after the first had completed the run, wiping its verdicts. A
// duplicate run() now joins the in-flight execution instead of
// starting a competing one.
const ACTIVE_RUNS = new Map();

function isTerminalStatus(status) {
  return status === 'completed' || status === 'failed';
}

class Scheduler {
  constructor({ store, events, runner, maxConcurrency, agentConcurrency } = {}) {
    this.store = store;
    this.events = events;
    this.runner = runner;
    this.maxConcurrency = maxConcurrency;
    this.agentConcurrency = agentConcurrency;

    this.stepTimeoutMs = DEFAULT_STEP_TIMEOUT_MS;
    this.checkpointPollMs = DEFAULT_CHECKPOINT_POLL_MS;
    this.checkpointTimeoutMs = DEFAULT_CHECKPOINT_TIMEOUT_MS;
  }

  async run(run) {
    if (!run || typeof run !== 'object' || run.id == null) {
      throw new TypeError('A run with an id is required');
    }
    const active = ACTIVE_RUNS.get(run.id);
    if (active) return active;
    const execution = this._runInner(run);
    ACTIVE_RUNS.set(run.id, execution);
    try {
      return await execution;
    } finally {
      if (ACTIVE_RUNS.get(run.id) === execution) ACTIVE_RUNS.delete(run.id);
    }
  }

  async _runInner(run) {
    try {
      // Terminal guard: never re-execute a finished run. The store
      // copy wins over a stale in-memory object (cross-process
      // resume safety).
      if (isTerminalStatus(run.status)) return run;
      if (this.store && typeof this.store.get === 'function') {
        const latest = await this.store.get(run.id);
        if (latest && isTerminalStatus(latest.status)) {
          run.status = latest.status;
          if (latest.result !== undefined) run.result = latest.result;
          if (latest.steps !== undefined) run.steps = latest.steps;
          if (latest.finishedAt !== undefined) run.finishedAt = latest.finishedAt;
          if (latest.degraded !== undefined) run.degraded = latest.degraded;
          return run;
        }
      }
      this._prepareRun(run);
      run.status = 'running';
      await this._persist(run, {
        status: 'running',
        steps: run.steps,
        usage: run.usage
      });

      // Scoped workflows (fast_audit) ship a deterministic plan: no
      // planner model call, no planner variance. The checkpoint below
      // still gates execution exactly as for planner-generated plans.
      if (run.plan == null) {
        const workflows = require('../workflows');
        const wf = workflows[run.workflow];
        if (wf && typeof wf.buildPlan === 'function') {
          run.plan = wf.buildPlan(run.goal, run.sources);
          await this._persist(run, {
            plan: run.plan,
            steps: run.steps,
            usage: run.usage
          });
        }
      }

      if (run.plan == null) {
        const plannerStep = {
          id: 'plan',
          agent: 'planner',
          title: 'Create execution plan',
          dependsOn: [],
          input: {}
        };

        const failure = await this._executeSteps(run, [plannerStep]);
        if (failure) {
          return this._failRun(run, failure.error, plannerStep.id);
        }

        run.plan = this._stepState(run, plannerStep.id).output;
        // Deterministic plan normalization: guarantee one researcher per
        // supplied source and the analyst->critic->writer->formatter
        // chain, whatever the planner model emitted. Applied only to
        // planner-generated plans; checkpoint edits are respected as-is.
        this._normalizePlan(run);

        if (!this._rawPlanSteps(run.plan)) {
          const message = 'Planner returned a plan without a steps array';
          const state = this._stepState(run, plannerStep.id);
          state.status = 'failed';
          state.error = message;
          state.finishedAt = new Date().toISOString();
          return this._failRun(run, new Error(message), plannerStep.id);
        }

        await this._persist(run, {
          plan: run.plan,
          steps: run.steps,
          usage: run.usage
        });
      }

      if (!this._rawPlanSteps(run.plan)) {
        return this._failRun(run, new Error('Run plan is missing a steps array'));
      }

      this._initializePlanStates(run);
      await this._persist(run, {
        plan: run.plan,
        steps: run.steps
      });

      if (!run.autoApprove) {
        run.status = 'awaiting_checkpoint';
        await this._persist(run, { status: 'awaiting_checkpoint' });
        await this._emit(run, 'checkpoint_waiting', { plan: run.plan });
        await this._waitForCheckpoint(run);
      }

      const planSteps = this._getPlanSteps(run.plan);
      const levels = this._buildLevels(planSteps);

      this._initializePlanStates(run);
      // Resume semantics: a step left 'running' by a crashed process is
      // reset to pending and re-executed; completed steps keep outputs.
      for (const step of planSteps) {
        const state = this._stepState(run, step.id);
        if (state.status === 'running') {
          state.status = 'pending';
          state.error = 'Interrupted by process restart; resuming.';
          state.finishedAt = null;
        }
      }
      run.status = 'running';
      await this._persist(run, {
        status: 'running',
        plan: run.plan,
        steps: run.steps
      });

      for (const level of levels) {
        const failure = await this._executeSteps(run, level);
        if (failure) {
          return this._failRun(run, failure.error, failure.step.id);
        }
      }

      // R6.2 finalization safety net: findings without any critic
      // verdicts (critic step failed, was skipped, or returned empty
      // outside the runner guard) mark the run degraded explicitly —
      // never a silent clean completion.
      if (!run.degraded) {
        let findingsCount = 0;
        let verdictsCount = 0;
        for (const state of Object.values(run.steps || {})) {
          const output = state && typeof state === 'object' ? state.output : null;
          if (!output || typeof output !== 'object') continue;
          if (Array.isArray(output.findings)) findingsCount += output.findings.length;
          if (Array.isArray(output.verdicts)) verdictsCount += output.verdicts.length;
        }
        if (findingsCount > 0 && verdictsCount === 0) {
          run.degraded = {
            reason: 'critic-missing',
            findings: findingsCount,
            at: new Date().toISOString(),
          };
        }
      }

      run.result = this._buildResult(run, planSteps);
      run.status = 'completed';
      run.finishedAt = new Date().toISOString();
      await this._persist(run, {
        status: 'completed',
        finishedAt: run.finishedAt,
        result: run.result,
        steps: run.steps,
        usage: run.usage,
        corpus: run.corpus || {},
        corpusMeta: run.corpusMeta || {},
        // R6.2: explicit degraded marker (e.g. critic-empty) rides
        // the terminal persist so consumers never mistake an
        // incomplete audit for a clean completion.
        ...(run.degraded ? { degraded: run.degraded } : {}),
      });
      await this._emit(run, 'run_completed', {
        result: run.result,
        usage: run.usage
      });

      return run;
    } catch (error) {
      return this._failRun(run, error);
    }
  }

  _prepareRun(run) {
    if (!run.steps || typeof run.steps !== 'object' || Array.isArray(run.steps)) {
      run.steps = {};
    }

    const existingUsage =
      run.usage && typeof run.usage === 'object' && !Array.isArray(run.usage)
        ? run.usage
        : {};

    run.usage = {
      promptTokens: 0,
      completionTokens: 0,
      costUsd: 0,
      ...existingUsage
    };

    for (const key of ['promptTokens', 'completionTokens', 'costUsd']) {
      if (!Number.isFinite(run.usage[key])) run.usage[key] = 0;
    }
  }

  _ensureSteps(run) {
    if (!run.steps || typeof run.steps !== 'object' || Array.isArray(run.steps)) {
      run.steps = {};
    }
    return run.steps;
  }

  _stepState(run, id, initialState) {
    const steps = this._ensureSteps(run);
    const existing = hasOwn(steps, id) ? steps[id] : null;

    if (!existing || typeof existing !== 'object' || Array.isArray(existing)) {
      Object.defineProperty(steps, id, {
        value: initialState || {},
        writable: true,
        enumerable: true,
        configurable: true
      });
    }

    return steps[id];
  }

  _initializePlanStates(run) {
    const steps = this._rawPlanSteps(run.plan);
    if (!steps) return;

    for (const step of steps) {
      if (!step || typeof step.id !== 'string' || step.id.length === 0) continue;

      const state = this._stepState(run, step.id, {
        status: 'pending',
        output: null,
        error: null,
        attempts: 0,
        startedAt: null,
        finishedAt: null
      });

      if (!state.status) state.status = 'pending';
      if (!hasOwn(state, 'output')) state.output = null;
      if (!hasOwn(state, 'error')) state.error = null;
      if (!Number.isFinite(state.attempts)) state.attempts = 0;
      if (!hasOwn(state, 'startedAt')) state.startedAt = null;
      if (!hasOwn(state, 'finishedAt')) state.finishedAt = null;
    }
  }

  // Repair a planner-generated DAG into the canonical pipeline shape:
  // one parallel researcher per supplied source URL (input.sourceUrl),
  // then analyst (depends on every researcher), critic, writer,
  // formatter. Existing steps, ids, titles, and tasks are preserved;
  // only missing coverage is added. This removes planner variance as a
  // recall/latency risk while keeping the planner's focused tasks.
  _normalizePlan(run) {
    const steps = this._rawPlanSteps(run.plan);
    if (!steps) return;
    const sources = (Array.isArray(run.sources) ? run.sources : [])
      .filter((s) => typeof s === 'string' && s.trim());
    const byAgent = (agent) => steps.filter((s) => s && s.agent === agent);
    const usedIds = new Set(steps.map((s) => s.id));
    const newId = (base) => {
      let id = base;
      let i = 2;
      while (usedIds.has(id)) {
        id = `${base}-${i}`;
        i += 1;
      }
      usedIds.add(id);
      return id;
    };
    const urlOf = (step) => {
      const input = (step && step.input) || {};
      if (typeof input.sourceUrl === 'string' && input.sourceUrl) return input.sourceUrl;
      if (Array.isArray(input.urls) && input.urls[0]) return input.urls[0];
      if (Array.isArray(input.sources) && input.sources[0]) return input.sources[0];
      return null;
    };

    const covered = new Set(byAgent('researcher').map(urlOf).filter(Boolean));
    let researcherCount = byAgent('researcher').length;
    for (const url of sources) {
      if (covered.has(url)) continue;
      researcherCount += 1;
      steps.push({
        id: newId(`r${researcherCount}`),
        agent: 'researcher',
        title: `Research ${url}`,
        dependsOn: [],
        input: {
          sourceUrl: url,
          task: 'Extract atomic, page-supported claims with verbatim evidence (coverage checklist: pricing, SLA/uptime, security/compliance, data handling, support, limits, status/incidents/maintenance, integrations/products).',
        },
      });
      covered.add(url);
    }
    for (const researcher of byAgent('researcher')) {
      researcher.dependsOn = [];
    }
    const researcherIds = byAgent('researcher').map((s) => s.id);

    const ensure = (agent, id, title, dependsOn) => {
      let step = steps.find((s) => s && s.agent === agent);
      if (!step) {
        step = { id: newId(id), agent, title, dependsOn, input: {} };
        steps.push(step);
      }
      return step;
    };
    const analyst = ensure('analyst', 'a1', 'Analyze findings', researcherIds);
    analyst.dependsOn = [...new Set(researcherIds)];
    const critic = ensure('critic', 'c1', 'Blind-check claims', [analyst.id]);
    if (!Array.isArray(critic.dependsOn) || !critic.dependsOn.includes(analyst.id)) {
      critic.dependsOn = [analyst.id];
    }
    const writer = ensure('writer', 'w1', 'Write briefing', [analyst.id, critic.id]);
    // Writer needs both the ledger (gaps/tensions) and the verdicts.
    writer.dependsOn = [...new Set([
      analyst.id,
      critic.id,
      ...(Array.isArray(writer.dependsOn) ? writer.dependsOn : []),
    ])].filter((id) => usedIds.has(id));
    const formatter = ensure('formatter', 'f1', 'Format briefing', [writer.id]);
    if (!Array.isArray(formatter.dependsOn) || !formatter.dependsOn.includes(writer.id)) {
      formatter.dependsOn = [writer.id];
    }

    const rank = { researcher: 0, analyst: 1, critic: 2, writer: 3, formatter: 4 };
    run.plan.steps = [...steps].sort(
      (a, b) => (rank[a.agent] ?? 5) - (rank[b.agent] ?? 5),
    );
  }

  _rawPlanSteps(plan) {
    if (!plan || typeof plan !== 'object' || Array.isArray(plan)) return null;
    return Array.isArray(plan.steps) ? plan.steps : null;
  }

  _getPlanSteps(plan) {
    const steps = this._rawPlanSteps(plan);
    if (!steps) throw new Error('Run plan is missing a steps array');

    const ids = new Set();

    for (const step of steps) {
      if (!step || typeof step !== 'object' || Array.isArray(step)) {
        throw new Error('Plan contains an invalid step');
      }
      if (typeof step.id !== 'string' || step.id.trim().length === 0) {
        throw new Error('Plan steps must have a non-empty string id');
      }
      if (ids.has(step.id)) {
        throw new Error(`Plan contains duplicate step id "${step.id}"`);
      }
      ids.add(step.id);

      if (step.dependsOn == null) step.dependsOn = [];
      if (!Array.isArray(step.dependsOn)) {
        throw new Error(`Step "${step.id}" has an invalid dependsOn list`);
      }
      for (const dependency of step.dependsOn) {
        if (typeof dependency !== 'string' || dependency.length === 0) {
          throw new Error(`Step "${step.id}" has an invalid dependency`);
        }
      }
    }

    for (const step of steps) {
      for (const dependency of step.dependsOn) {
        if (!ids.has(dependency)) {
          throw new Error(
            `Step "${step.id}" depends on unknown step "${dependency}"`
          );
        }
      }
    }

    return steps;
  }

  _buildLevels(steps) {
    const remaining = new Set(steps.map((step) => step.id));
    const completed = new Set();
    const levels = [];

    while (remaining.size > 0) {
      const level = steps.filter(
        (step) =>
          remaining.has(step.id) &&
          step.dependsOn.every((dependency) => completed.has(dependency))
      );

      if (level.length === 0) {
        const unresolved = [...remaining].join(', ');
        throw new Error(`Plan contains a dependency cycle involving: ${unresolved}`);
      }

      levels.push(level);
      for (const step of level) {
        remaining.delete(step.id);
        completed.add(step.id);
      }
    }

    return levels;
  }

  // Adaptive pool: launch steps while global + per-agent slots allow,
  // with AIMD adjustment of the effective concurrency on rate-limit
  // failures. No chunk barrier — a slow step never blocks queued
  // steps behind it. Outcomes preserve input order. A critical
  // failure stops new launches; in-flight steps settle first.
  async _executeBatch(run, batch) {
    const { maxConcurrency, agentConcurrency } = resolveConcurrency(run, this);
    const outcomes = new Array(batch.length);
    const inFlight = new Map(); // index -> Promise
    const runningByAgent = new Map();
    let effective = maxConcurrency;
    let settled = 0;
    let criticalFailure = null;
    const launched = new Set();

    const launchable = (index) => {
      if (launched.has(index) || outcomes[index] !== undefined) return false;
      const cap = agentConcurrency[batch[index].agent];
      return !cap || (runningByAgent.get(batch[index].agent) || 0) < cap;
    };

    while (settled < batch.length) {
      // Launch everything slots allow (skipping agent-capped steps
      // instead of head-of-line blocking).
      let launchedAny = false;
      if (!criticalFailure) {
        for (let index = 0; index < batch.length && inFlight.size < effective; index += 1) {
          if (!launchable(index)) continue;
          launched.add(index);
          launchedAny = true;
          const step = batch[index];
          runningByAgent.set(step.agent, (runningByAgent.get(step.agent) || 0) + 1);
          this._markStepRunning(run, step);
          const promise = this._executeOne(run, step)
            .then((outcome) => ({ index, outcome }))
            .catch((error) => ({ index, outcome: { ok: false, step, error } }));
          inFlight.set(index, promise);
        }
        if (launchedAny) {
          // eslint-disable-next-line no-await-in-loop
          await this._persist(run, { steps: run.steps });
        }
      }
      if (!inFlight.size) break;
      // eslint-disable-next-line no-await-in-loop
      const { index, outcome } = await Promise.race(inFlight.values());
      inFlight.delete(index);
      const step = batch[index];
      runningByAgent.set(step.agent, (runningByAgent.get(step.agent) || 1) - 1);
      outcomes[index] = outcome;
      settled += 1;
      if (!outcome.ok && isRateLimitFailure(outcome.error)) {
        effective = Math.max(2, Math.floor(effective / 2));
      } else if (outcome.ok && effective < maxConcurrency) {
        effective += 1;
      }
      if (!outcome.ok && this._isCritical(step) && !criticalFailure) {
        criticalFailure = outcome;
      }
      // eslint-disable-next-line no-await-in-loop
      await this._persist(run, {
        steps: run.steps,
        usage: run.usage,
        corpus: run.corpus || {}
      });
      if (criticalFailure && !inFlight.size) break;
    }
    return outcomes;
  }

  async _executeSteps(run, steps) {
    // Crash-resume: steps already completed with a persisted output are
    // never re-executed (exactly-once effect for finished steps).
    const pending = steps.filter((step) => {
      const state = this._stepState(run, step.id);
      return !(state.status === 'completed' && state.output != null);
    });
    if (!pending.length) return null;

    const outcomes = await this._executeBatch(run, pending);
    const criticalFailure = outcomes.find(
      (outcome) => outcome && !outcome.ok && this._isCritical(outcome.step)
    );
    return criticalFailure || null;
  }

  _markStepRunning(run, step) {
    const state = this._stepState(run, step.id);

    state.status = 'running';
    state.output = null;
    state.error = null;
    state.attempts = Number.isFinite(state.attempts) && state.attempts >= 0
      ? state.attempts
      : 0;
    state.startedAt = new Date().toISOString();
    state.finishedAt = null;
  }

  async _executeOne(run, step) {
    try {
      const output = await this._runWithTimeout(run, step);
      // R6.2: a straggler finishing after the run reached a terminal
      // state must not overwrite step state.
      if (isTerminalStatus(run.status)) {
        return { ok: false, step, error: new Error(`Step "${step.id}" finished after run terminal state; output discarded`) };
      }
      const state = this._stepState(run, step.id);

      state.status = 'completed';
      state.output = output;
      state.error = null;
      if (!Number.isFinite(state.attempts) || state.attempts < 1) {
        state.attempts = 1;
      }
      state.finishedAt = new Date().toISOString();

      return { ok: true, step, output };
    } catch (error) {
      const state = this._stepState(run, step.id);

      state.status = 'failed';
      state.error = errorMessage(error);
      if (!Number.isFinite(state.attempts) || state.attempts < 1) {
        state.attempts = 1;
      }
      state.finishedAt = new Date().toISOString();

      return { ok: false, step, error };
    }
  }

  async _runWithTimeout(run, step) {
    const agentBudget = AGENT_STEP_TIMEOUT_MS[step.agent];
    const budgets = [agentBudget, this.stepTimeoutMs, DEFAULT_STEP_TIMEOUT_MS]
      .filter((value) => Number.isFinite(value) && value > 0);
    const timeoutMs = Math.min(...budgets);

    let timer;
    const execution = Promise.resolve().then(() => {
      if (!this.runner || typeof this.runner.executeStep !== 'function') {
        throw new Error('Scheduler runner is not configured');
      }
      return this.runner.executeStep(run, step);
    });

    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
        // Abandon the in-flight execution: the runner checks this flag
        // and stops writing state/usage/events, so a zombie step cannot
        // overwrite the timeout failure or feed stale outputs downstream
        // (round-2 cloudflare r1: analyst ran without r2/r3 outputs while
        // zombies later marked themselves completed).
        const state = this._stepState(run, step.id);
        state.abandoned = true;
        // R6.2: invalidate the zombie's generation token as well, so
        // a later fresh execution clearing `abandoned` cannot revive it.
        state._gen = (Number.isFinite(state._gen) ? state._gen : 0) + 1;
        const error = new Error(
          `Step "${step.id}" exceeded its timeout of ${timeoutMs}ms`
        );
        error.code = 'STEP_TIMEOUT';
        reject(error);
      }, timeoutMs);
    });

    try {
      return await Promise.race([execution, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  _isCritical(step) {
    const definition = AGENTS && AGENTS[step.agent];
    return (
      step.agent === 'planner' ||
      step.agent === 'writer' ||
      Boolean(definition && definition.critical)
    );
  }

  async _waitForCheckpoint(run) {
    const timeoutMs =
      Number.isFinite(this.checkpointTimeoutMs) && this.checkpointTimeoutMs >= 0
        ? this.checkpointTimeoutMs
        : DEFAULT_CHECKPOINT_TIMEOUT_MS;
    const pollMs =
      Number.isFinite(this.checkpointPollMs) && this.checkpointPollMs > 0
        ? this.checkpointPollMs
        : DEFAULT_CHECKPOINT_POLL_MS;
    const deadline = Date.now() + timeoutMs;

    while (!run.checkpointResolved) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        const error = new Error('Checkpoint was not resolved within 30 minutes');
        error.code = 'CHECKPOINT_TIMEOUT';
        throw error;
      }

      await sleep(Math.min(pollMs, remaining));
      if (run.checkpointResolved) break;

      if (this.store && typeof this.store.get === 'function') {
        const latest = await this.store.get(run.id);
        if (latest && typeof latest === 'object') {
          if (hasOwn(latest, 'checkpointResolved')) {
            run.checkpointResolved = latest.checkpointResolved;
          }
          if (hasOwn(latest, 'plan')) run.plan = latest.plan;
          if (hasOwn(latest, 'steps')) run.steps = latest.steps;
          if (hasOwn(latest, 'usage')) run.usage = latest.usage;
        }
      }
    }
  }

  _buildResult(run, planSteps) {
    const outputFor = (agent) => {
      for (let index = planSteps.length - 1; index >= 0; index -= 1) {
        const step = planSteps[index];
        if (step.agent !== agent) continue;

        const state = run.steps && hasOwn(run.steps, step.id)
          ? run.steps[step.id]
          : null;
        if (state && state.output && typeof state.output === 'object') {
          return state.output;
        }
      }
      return null;
    };

    const writerOutput = outputFor('writer');
    const formatterOutput = outputFor('formatter');

    // Freshness appendix: every cited source with capture time + archive
    // hash, so the briefing distinguishes literal entailment from
    // current truth at a glance.
    const { freshnessOf } = require('./freshness');
    const seen = new Set();
    const sourcesFreshness = [];
    for (const [url, meta] of Object.entries(run.corpusMeta || {})) {
      // Dedupe url/finalUrl aliases of one capture, but keep distinct
      // sources that happen to share identical page text.
      const key = `${meta && (meta.finalUrl || url)}\u0000${meta && meta.sha256}`;
      if (!meta || seen.has(key)) continue;
      seen.add(key);
      sourcesFreshness.push({
        url,
        capturedAt: meta.capturedAt,
        sha256Short: meta.sha256Short,
        freshness: freshnessOf(meta.capturedAt),
      });
    }

    const criticOutput = outputFor('critic');
    const auditIncomplete = Boolean(criticOutput && criticOutput.auditIncomplete);
    return {
      ...(writerOutput || {}),
      ...(formatterOutput || {}),
      sourcesFreshness,
      // R6.2: surface audit completeness on the result itself.
      auditIncomplete,
      ...(run.degraded ? { degraded: run.degraded } : {}),
      ...(criticOutput && criticOutput.criticRebuilt ? { criticRebuilt: true } : {}),
    };
  }

  async _persist(run, patch) {
    Object.assign(run, patch);

    if (this.store && typeof this.store.update === 'function') {
      await this.store.update(run.id, patch);
    }
  }

  async _emit(run, type, data) {
    if (this.events && typeof this.events.emit === 'function') {
      await this.events.emit(run.id, type, data);
    }
  }

  async _failRun(run, error, stepId) {
    const message = errorMessage(error);
    run.status = 'failed';
    run.finishedAt = new Date().toISOString();

    const patch = {
      status: 'failed',
      finishedAt: run.finishedAt,
      steps: run.steps,
      usage: run.usage
    };
    if (run.plan !== undefined) patch.plan = run.plan;

    try {
      await this._persist(run, patch);
    } catch (_) {
      // Still emit the failure event if persistence is unavailable.
    }

    const eventData = { error: message };
    if (stepId != null) eventData.stepId = stepId;

    try {
      await this._emit(run, 'run_failed', eventData);
    } catch (_) {
      // The run is already marked failed; do not mask the original error.
    }

    return run;
  }
}

module.exports = { Scheduler, resolveConcurrency, DEFAULT_MAX_CONCURRENCY };
