'use strict';

const definitions = require('../agents/definitions');
const prompts = require('../agents/prompts');
const fetchUrlModule = require('../tools/fetch_url');
const structured = require('../llm/structured');
const routerModule = require('../llm/router');

const AGENTS = definitions.AGENTS || definitions;
const buildPrompt = prompts.buildPrompt || prompts;
const fetchUrl = fetchUrlModule.fetchUrl || fetchUrlModule;
const validate = structured.validate;
const RETRY_DELAYS_MS = [1000, 3000];

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function setOwn(object, key, value) {
  Object.defineProperty(object, key, {
    value,
    enumerable: true,
    configurable: true,
    writable: true,
  });
}

function errorMessage(error) {
  if (error && typeof error.message === 'string' && error.message) {
    return error.message;
  }
  return String(error);
}

function errorCode(error) {
  return error && error.code ? error.code : undefined;
}

function finiteNumber(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return null;
}

function normalizeUsage(usage) {
  const source = usage && typeof usage === 'object' ? usage : {};
  const promptTokens = finiteNumber(
    source.promptTokens ?? source.inputTokens ?? source.prompt_tokens,
  );
  const completionTokens = finiteNumber(
    source.completionTokens ?? source.outputTokens ?? source.completion_tokens,
  );

  return {
    promptTokens: promptTokens === null ? 0 : promptTokens,
    completionTokens: completionTokens === null ? 0 : completionTokens,
  };
}

function estimateCost(llm, usage, tier, response) {
  const explicitCost =
    finiteNumber(response && response.costUsd) ??
    finiteNumber(response && response.usage && response.usage.costUsd);

  if (explicitCost !== null) return explicitCost;

  const candidates = [
    [llm, llm && llm.estimateCost],
    [llm && llm.constructor, llm && llm.constructor.estimateCost],
    [routerModule, routerModule && routerModule.estimateCost],
    [routerModule && routerModule.Router, routerModule && routerModule.Router && routerModule.Router.estimateCost],
    [routerModule && routerModule.default, routerModule && routerModule.default && routerModule.default.estimateCost],
  ];

  for (const [owner, estimator] of candidates) {
    if (typeof estimator !== 'function') continue;

    try {
      const cost = finiteNumber(estimator.call(owner, usage, tier));
      if (cost !== null) return cost;
    } catch {
      // Cost estimation must not make an otherwise valid step fail.
    }
  }

  return 0;
}

function recordUsage(run, rawUsage, tier, llm, response) {
  const usage = normalizeUsage(rawUsage);
  const costUsd = estimateCost(llm, usage, tier, response);

  if (!run.usage || typeof run.usage !== 'object' || Array.isArray(run.usage)) {
    run.usage = {};
  }

  const previousPrompt = finiteNumber(run.usage.promptTokens) ?? 0;
  const previousCompletion = finiteNumber(run.usage.completionTokens) ?? 0;
  const previousCost = finiteNumber(run.usage.costUsd) ?? 0;

  run.usage.promptTokens = previousPrompt + usage.promptTokens;
  run.usage.completionTokens = previousCompletion + usage.completionTokens;
  run.usage.costUsd = previousCost + costUsd;

  return { usage, costUsd };
}

function normalizeUrls(value) {
  const list = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
  const urls = [];

  for (const item of list) {
    const url = typeof item === 'string'
      ? item.trim()
      : item && typeof item.url === 'string'
        ? item.url.trim()
        : '';

    if (url) urls.push(url);
  }

  return urls;
}

function researcherUrls(run, step) {
  const stepUrls = normalizeUrls(step && step.input && step.input.urls);
  const runUrls = normalizeUrls(run && run.sources);
  const selected = stepUrls.length ? stepUrls : runUrls;
  const unique = [];

  for (const url of selected) {
    if (!unique.includes(url)) unique.push(url);
    if (unique.length === 4) break;
  }

  return unique;
}

function collectInputs(run, step) {
  const inputs = {};
  const dependencies = Array.isArray(step && step.dependsOn) ? step.dependsOn : [];

  for (const dependency of dependencies) {
    const id = String(dependency);
    const state = run.steps && typeof run.steps === 'object' && hasOwn(run.steps, id)
      ? run.steps[id]
      : null;

    if (state && typeof state === 'object' && hasOwn(state, 'output')) {
      setOwn(inputs, id, state.output);
    }
  }

  return inputs;
}

function ensureStepState(run, stepId) {
  if (!run.steps || typeof run.steps !== 'object' || Array.isArray(run.steps)) {
    run.steps = {};
  }

  let state = hasOwn(run.steps, stepId) ? run.steps[stepId] : null;

  if (!state || typeof state !== 'object' || Array.isArray(state)) {
    state = {};
    setOwn(run.steps, stepId, state);
  }

  return state;
}

function formatValidationErrors(errors) {
  if (!Array.isArray(errors)) return errors ? String(errors) : '';

  return errors.map((error) => {
    if (typeof error === 'string') return error;
    if (error && typeof error === 'object') {
      const path = error.path ? `${error.path}: ` : '';
      return `${path}${error.message || JSON.stringify(error)}`;
    }
    return String(error);
  }).join('; ');
}

function makeValidationError(agentName, errors) {
  const details = formatValidationErrors(errors);
  const error = new Error(
    `Invalid ${agentName} output${details ? `: ${details}` : ''}`,
  );
  error.code = 'INVALID_STRUCTURED_OUTPUT';
  error.validationErrors = errors;
  return error;
}

function eventMetadata(stepId, agentName, step) {
  const metadata = { stepId, agent: agentName };
  if (step && step.title) metadata.title = step.title;
  return metadata;
}

async function emitEvent(events, runId, type, data) {
  if (!events || typeof events.emit !== 'function' || runId === undefined || runId === null) {
    return;
  }

  await events.emit(runId, type, data);
}

function summarizeToolResult(result) {
  const text = result && typeof result.text === 'string' ? result.text : '';
  const summary = {
    url: result && result.url,
    finalUrl: result && result.finalUrl,
    status: result && result.status,
    title: result && result.title,
    textLength: text.length,
  };

  if (text) summary.textPreview = text.slice(0, 500);
  return summary;
}

function normalizeForSpanCheck(text) {
  return String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

// Deterministic claim-level citation check: a finding is span-verified only
// when its quoted evidence appears verbatim (modulo case/whitespace) in the
// fetched page text for its source URL.
function annotateEvidenceSpans(findings, toolResults) {
  const textsByUrl = new Map();
  for (const result of Array.isArray(toolResults) ? toolResults : []) {
    if (!result || typeof result.text !== 'string' || !result.text) continue;
    const normalized = normalizeForSpanCheck(result.text);
    for (const key of [result.url, result.finalUrl]) {
      if (typeof key === 'string' && key) textsByUrl.set(key, normalized);
    }
  }
  const allText = [...textsByUrl.values()].join('\n');
  for (const finding of findings) {
    if (!finding || typeof finding !== 'object') continue;
    const evidence = normalizeForSpanCheck(finding.evidence);
    if (!evidence) {
      finding.evidenceVerified = false;
      continue;
    }
    const scoped = textsByUrl.get(finding.sourceUrl);
    finding.evidenceVerified = scoped
      ? scoped.includes(evidence)
      : allText.includes(evidence);
  }
}

function resolveAgentName(step) {
  if (step && typeof step.agent === 'string' && step.agent) return step.agent;
  if (step && (step.id === 'plan' || step.id === 'planner')) return 'planner';
  return '';
}

class Runner {
  constructor(dependencies = {}) {
    const options = dependencies || {};
    this.llm = options.llm || options.router || null;
    this.events = options.events || null;
    this.fetchUrl = options.fetchUrl || fetchUrl;
    this.sleep = typeof options.sleep === 'function'
      ? options.sleep
      : (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
  }

  async executeStep(run, step) {
    return executeStepWithDependencies(this, run, step);
  }
}

async function executeStepWithDependencies(dependencies, run, step) {
  if (!run || typeof run !== 'object') {
    throw new TypeError('executeStep requires a run object');
  }

  const currentStep = step && typeof step === 'object' ? step : {};
  const agentName = resolveAgentName(currentStep);
  const stepId = String(
    currentStep.id !== undefined && currentStep.id !== null
      ? currentStep.id
      : agentName === 'planner' ? 'plan' : 'step',
  );
  const runId = run.id;
  const state = ensureStepState(run, stepId);
  const metadata = eventMetadata(stepId, agentName, currentStep);
  const startedAt = new Date().toISOString();

  state.status = 'running';
  state.attempts = 0;
  state.startedAt = startedAt;
  state.finishedAt = null;
  state.error = null;
  delete state.output;

  await emitEvent(dependencies.events, runId, 'step_started', {
    ...metadata,
    attempt: 1,
  });

  let lastError;

  for (let attempt = 1; attempt <= RETRY_DELAYS_MS.length + 1; attempt += 1) {
    state.status = 'running';
    state.attempts = attempt;
    state.finishedAt = null;
    state.error = null;

    if (attempt > 1) delete state.output;

    try {
      const definition = AGENTS && AGENTS[agentName];
      if (!definition) throw new Error(`Unknown agent: ${agentName || '(missing)'}`);
      if (!dependencies.llm || typeof dependencies.llm.completeStructured !== 'function') {
        throw new Error('Runner requires an LLM router with completeStructured()');
      }

      const inputs = collectInputs(run, currentStep);
      let toolResults = [];

      if (agentName === 'researcher' && Array.isArray(definition.tools) &&
          definition.tools.includes('fetch_url')) {
        const urls = researcherUrls(run, currentStep);

        for (const url of urls) {
          await emitEvent(dependencies.events, runId, 'tool_called', {
            ...metadata,
            tool: 'fetch_url',
            input: { url },
            attempt,
          });

          let result;
          try {
            result = await dependencies.fetchUrl(url);
            toolResults.push(result);
          } catch (error) {
            const failure = {
              url,
              error: errorMessage(error),
              code: errorCode(error) || 'FETCH_ERROR',
            };
            toolResults.push(failure);

            await emitEvent(dependencies.events, runId, 'tool_result', {
              ...metadata,
              tool: 'fetch_url',
              input: { url },
              error: {
                message: failure.error,
                code: failure.code,
              },
              attempt,
            });
            continue;
          }

          await emitEvent(dependencies.events, runId, 'tool_result', {
            ...metadata,
            tool: 'fetch_url',
            input: { url },
            result: summarizeToolResult(result),
            attempt,
          });
        }
      }

      const prompt = buildPrompt(agentName, {
        goal: run.goal || '',
        workflow: run.workflow,
        sources: Array.isArray(run.sources) ? run.sources : [],
        step: currentStep,
        inputs,
        toolResults,
      });

      if (!prompt || typeof prompt.system !== 'string' || typeof prompt.user !== 'string') {
        throw new Error(`Prompt builder returned an invalid prompt for ${agentName}`);
      }

      const tools = Array.isArray(definition.tools) ? definition.tools.slice() : [];
      const response = await dependencies.llm.completeStructured({
        tier: definition.tier,
        system: prompt.system,
        user: prompt.user,
        schema: definition.schema,
        tools,
        agent: agentName,
        context: {
          goal: run.goal || '',
          workflow: run.workflow,
          sources: Array.isArray(run.sources) ? run.sources : [],
          step: currentStep,
          inputs,
          toolResults,
        },
        run,
      });

      const accounting = recordUsage(
        run,
        response && response.usage,
        definition.tier,
        dependencies.llm,
        response,
      );
      const data = response && hasOwn(response, 'data') ? response.data : response;
      const validation = validate(definition.schema, data);

      if (!validation || validation.ok !== true) {
        throw makeValidationError(agentName, validation && validation.errors);
      }

      if (agentName === 'researcher' && data && Array.isArray(data.findings)) {
        annotateEvidenceSpans(data.findings, toolResults);
      }

      state.status = 'completed';
      state.output = data;
      state.error = null;
      state.attempts = attempt;
      state.finishedAt = new Date().toISOString();

      await emitEvent(dependencies.events, runId, 'step_completed', {
        ...metadata,
        output: data,
        usage: accounting.usage,
        costUsd: accounting.costUsd,
        modelUsed: response && response.modelUsed,
        repaired: Boolean(response && response.repaired),
        attempts: attempt,
      });

      return data;
    } catch (error) {
      lastError = error;
      state.error = errorMessage(error);

      if (attempt <= RETRY_DELAYS_MS.length) {
        const delayMs = RETRY_DELAYS_MS[attempt - 1];

        await emitEvent(dependencies.events, runId, 'step_retry', {
          ...metadata,
          attempt,
          nextAttempt: attempt + 1,
          delayMs,
          error: errorMessage(error),
          errorCode: errorCode(error),
        });

        await dependencies.sleep(delayMs);
        continue;
      }

      state.status = 'failed';
      state.error = errorMessage(error);
      state.attempts = attempt;
      state.finishedAt = new Date().toISOString();
      delete state.output;

      await emitEvent(dependencies.events, runId, 'step_failed', {
        ...metadata,
        error: errorMessage(error),
        errorCode: errorCode(error),
        attempts: attempt,
      });

      throw error;
    }
  }

  throw lastError || new Error(`Step ${stepId} failed`);
}

function createRunner(dependencies) {
  return new Runner(dependencies);
}

async function executeStep(run, step, dependencies) {
  const options = dependencies ||
    (this && (this.llm || this.router || this.events) ? this : null) ||
    {
      llm: run && (run.llm || run.router),
      events: run && run.events,
    };

  return executeStepWithDependencies(new Runner(options), run, step);
}

module.exports = {
  Runner,
  createRunner,
  executeStep,
};
