'use strict';

const definitions = require('../agents/definitions');
const AGENTS = definitions && (definitions.AGENTS || definitions);

const MAX_CONCURRENCY = 4;
const DEFAULT_STEP_TIMEOUT_MS = 900_000;
// Per-agent step budgets: fast-tier researchers are capped tighter so a
// stalled fetch fails fast; strong-tier synthesis steps get the full budget.
const AGENT_STEP_TIMEOUT_MS = Object.freeze({
  researcher: 300_000,
  analyst: 300_000,
  formatter: 120_000,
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

class Scheduler {
  constructor({ store, events, runner } = {}) {
    this.store = store;
    this.events = events;
    this.runner = runner;

    this.stepTimeoutMs = DEFAULT_STEP_TIMEOUT_MS;
    this.checkpointPollMs = DEFAULT_CHECKPOINT_POLL_MS;
    this.checkpointTimeoutMs = DEFAULT_CHECKPOINT_TIMEOUT_MS;
  }

  async run(run) {
    if (!run || typeof run !== 'object' || run.id == null) {
      throw new TypeError('A run with an id is required');
    }

    try {
      this._prepareRun(run);
      run.status = 'running';
      await this._persist(run, {
        status: 'running',
        steps: run.steps,
        usage: run.usage
      });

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

      run.result = this._buildResult(run, planSteps);
      run.status = 'completed';
      run.finishedAt = new Date().toISOString();
      await this._persist(run, {
        status: 'completed',
        finishedAt: run.finishedAt,
        result: run.result,
        steps: run.steps,
        usage: run.usage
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

  async _executeSteps(run, steps) {
    // Crash-resume: steps already completed with a persisted output are
    // never re-executed (exactly-once effect for finished steps).
    const pending = steps.filter((step) => {
      const state = this._stepState(run, step.id);
      return !(state.status === 'completed' && state.output != null);
    });

    for (let offset = 0; offset < pending.length; offset += MAX_CONCURRENCY) {
      const batch = pending.slice(offset, offset + MAX_CONCURRENCY);

      for (const step of batch) {
        this._markStepRunning(run, step);
      }

      await this._persist(run, { steps: run.steps });

      const outcomes = await Promise.all(
        batch.map((step) => this._executeOne(run, step))
      );

      await this._persist(run, {
        steps: run.steps,
        usage: run.usage,
        corpus: run.corpus || {}
      });

      const criticalFailure = outcomes.find(
        (outcome) => !outcome.ok && this._isCritical(outcome.step)
      );

      if (criticalFailure) return criticalFailure;
    }

    return null;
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
    const timeoutMs =
      Number.isFinite(agentBudget) && agentBudget > 0
        ? agentBudget
        : Number.isFinite(this.stepTimeoutMs) && this.stepTimeoutMs > 0
          ? this.stepTimeoutMs
          : DEFAULT_STEP_TIMEOUT_MS;

    let timer;
    const execution = Promise.resolve().then(() => {
      if (!this.runner || typeof this.runner.executeStep !== 'function') {
        throw new Error('Scheduler runner is not configured');
      }
      return this.runner.executeStep(run, step);
    });

    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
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

    return {
      ...(writerOutput || {}),
      ...(formatterOutput || {})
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

module.exports = { Scheduler };
