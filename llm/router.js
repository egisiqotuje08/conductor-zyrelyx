'use strict';

const client = require('./client');
const structured = require('./structured');

const COSTS = Object.freeze({
  // USD per 1,000 tokens; defaults for fast and strong model tiers.
  fast: Object.freeze({ in: 0.00015, out: 0.0006 }),
  strong: Object.freeze({ in: 0.0025, out: 0.01 })
});

const AGENT_NAMES = new Set([
  'planner',
  'researcher',
  'analyst',
  'critic',
  'writer',
  'formatter'
]);

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizeTier(tier) {
  const normalized = typeof tier === 'string' ? tier.trim().toLowerCase() : '';
  if (normalized !== 'fast' && normalized !== 'strong') {
    throw new TypeError(`Unknown model tier: ${String(tier)}`);
  }
  return normalized;
}

function tokenCount(value) {
  const count = Number(value);
  return Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
}

function normalizeUsage(usage) {
  const source = isObject(usage) ? usage : {};
  return {
    promptTokens: tokenCount(
      source.promptTokens ?? source.inputTokens ?? source.prompt_tokens ?? source.input_tokens
    ),
    completionTokens: tokenCount(
      source.completionTokens ?? source.outputTokens ?? source.completion_tokens ?? source.output_tokens
    )
  };
}

function addUsage(total, usage) {
  const next = normalizeUsage(usage);
  total.promptTokens += next.promptTokens;
  total.completionTokens += next.completionTokens;
}

function estimateCost(usage, tier) {
  const normalizedTier = typeof tier === 'string' ? tier.trim().toLowerCase() : '';
  const rates = COSTS[normalizedTier] || COSTS.strong;
  const tokens = normalizeUsage(usage);

  return (
    (tokens.promptTokens / 1000) * rates.in +
    (tokens.completionTokens / 1000) * rates.out
  );
}

function applyConfigValues(target, source) {
  if (!isObject(source)) return;

  for (const key of ['apiKey', 'model', 'timeoutMs']) {
    if (source[key] !== undefined && source[key] !== null) {
      target[key] = source[key];
    }
  }

  if (source.baseUrl !== undefined && source.baseUrl !== null) {
    target.baseUrl = source.baseUrl;
  } else if (source.baseURL !== undefined && source.baseURL !== null) {
    target.baseUrl = source.baseURL;
  }
}

function resolveTierConfig(base, tier, run, request) {
  const config = isObject(base) ? { ...base } : {};
  const sources = [
    isObject(run) && run.llmConfig,
    isObject(run) && run.llm,
    isObject(run) && run.providerConfig,
    isObject(run) && run.provider,
    run,
    request
  ];

  for (const source of sources) {
    if (!isObject(source)) continue;

    applyConfigValues(config, source);

    if (isObject(source[tier])) {
      applyConfigValues(config, source[tier]);
    }

    if (isObject(source.models) && source.models[tier] !== undefined) {
      const model = source.models[tier];
      if (typeof model === 'string') {
        config.model = model;
      } else {
        applyConfigValues(config, model);
      }
    }

    const tierModelKey = tier === 'fast' ? 'modelFast' : 'modelStrong';
    if (source[tierModelKey] !== undefined && source[tierModelKey] !== null) {
      config.model = source[tierModelKey];
    }
  }

  return config;
}

function hasApiKey(config) {
  const key = config && config.apiKey;
  return typeof key === 'string' ? key.trim().length > 0 : Boolean(key);
}

function resolveStep(run, step) {
  if (isObject(step)) return step;

  const planSteps = Array.isArray(run && run.plan && run.plan.steps)
    ? run.plan.steps
    : [];
  const stepId = typeof step === 'string'
    ? step
    : run && (run.currentStepId || run.activeStepId || run.stepId);

  if (stepId) {
    const planned = planSteps.find((item) => item && item.id === stepId);
    if (planned) return planned;

    if (isObject(run && run.steps) && isObject(run.steps[stepId])) {
      return run.steps[stepId];
    }
  }

  const current = run && (run.currentStep || run.activeStep);
  if (isObject(current)) return current;

  return null;
}

function agentName(value) {
  const candidate = isObject(value) ? (value.name || value.agent) : value;
  if (typeof candidate !== 'string') return null;

  const normalized = candidate.trim().toLowerCase();
  return AGENT_NAMES.has(normalized) ? normalized : null;
}

function inferAgent(schema, system, user) {
  const keys = new Set();

  if (isObject(schema)) {
    if (isObject(schema.properties)) {
      for (const key of Object.keys(schema.properties)) keys.add(key);
    }
    if (Array.isArray(schema.required)) {
      for (const key of schema.required) keys.add(key);
    }

    for (const key of Object.keys(schema)) {
      if (!['type', 'required', 'properties', 'description', 'title'].includes(key)) {
        keys.add(key);
      }
    }
  }

  if (keys.has('markdown')) return 'formatter';
  if (keys.has('verdicts')) return 'critic';
  if (keys.has('keyPoints')) return 'analyst';
  if (keys.has('findings')) return 'researcher';
  if (keys.has('title') && keys.has('sections')) return 'writer';
  if (keys.has('steps')) return 'planner';

  const prompt = `${system || ''}\n${user || ''}`.toLowerCase();
  for (const name of AGENT_NAMES) {
    if (new RegExp(`\\b${name}\\b`).test(prompt)) return name;
  }

  return null;
}

function outputsFromRun(run) {
  const steps = run && run.steps;
  if (!isObject(steps)) return {};

  const outputs = {};
  for (const [id, state] of Object.entries(steps)) {
    if (isObject(state) && state.output !== undefined) {
      outputs[id] = state.output;
    }
  }
  return outputs;
}

function buildMockContext(request, step) {
  const run = request.run;
  const runContext = isObject(run && run.context) ? run.context : {};
  const providedContext = isObject(request.context) ? request.context : {};
  const context = { ...runContext, ...providedContext };

  context.goal = context.goal ?? (run && run.goal);
  context.sources = context.sources ?? (run && run.sources) ?? [];

  const inputs =
    request.inputs ??
    providedContext.inputs ??
    runContext.inputs ??
    (step && (step.inputs ?? step.input)) ??
    (run && run.inputs) ??
    outputsFromRun(run);

  const toolResults =
    request.toolResults ??
    providedContext.toolResults ??
    runContext.toolResults ??
    (step && step.toolResults) ??
    (run && (run.currentToolResults ?? run.lastToolResults ?? run.toolResults)) ??
    [];

  context.inputs = inputs;
  context.toolResults = toolResults;
  context.system = context.system ?? request.system ?? '';
  context.user = context.user ?? request.user ?? '';

  return context;
}

function validationResult(validator, schema, value) {
  try {
    const result = validator.validate(schema, value);
    if (result === true) return { ok: true, errors: [] };
    if (result === false) return { ok: false, errors: ['Value did not match the schema'] };
    if (isObject(result)) {
      return {
        ok: result.ok === true,
        errors: Array.isArray(result.errors) ? result.errors : []
      };
    }
    return { ok: false, errors: ['Validator returned an invalid result'] };
  } catch (error) {
    return {
      ok: false,
      errors: [`Validation error: ${error && error.message ? error.message : String(error)}`]
    };
  }
}

function contentText(content) {
  if (typeof content === 'string') return content;
  if (content === null || content === undefined) return '';
  try {
    return JSON.stringify(content);
  } catch {
    return String(content);
  }
}

class Router {
  constructor(options = {}) {
    const settings = isObject(options) ? options : {};

    this.fast = isObject(settings.fast) ? { ...settings.fast } : {};
    this.strong = isObject(settings.strong) ? { ...settings.strong } : {};
    this.mock = settings.mock ?? false;
    this.client = settings.client && typeof settings.client.chat === 'function'
      ? settings.client
      : client;
    this.structured = settings.structured && typeof settings.structured.validate === 'function'
      ? settings.structured
      : structured;
  }

  async completeStructured(options = {}) {
    const request = isObject(options) ? options : {};
    const tier = normalizeTier(request.tier ?? 'strong');

    if (!isObject(request.schema)) {
      throw new TypeError('A schema object is required for structured completion');
    }

    const configs = {
      fast: resolveTierConfig(this.fast, 'fast', request.run, request),
      strong: resolveTierConfig(this.strong, 'strong', request.run, request)
    };

    if (!hasApiKey(configs.fast) && !hasApiKey(configs.strong)) {
      if (this.mock) {
        return this._completeWithMock(request);
      }
      throw new Error('No API key is configured and mock mode is disabled');
    }

    const usage = { promptTokens: 0, completionTokens: 0 };
    const tiers = [tier, tier === 'fast' ? 'strong' : 'fast'];
    const failures = [];

    for (const currentTier of tiers) {
      const config = configs[currentTier];

      if (!hasApiKey(config)) {
        failures.push({
          tier: currentTier,
          error: new Error(`No API key is configured for the ${currentTier} tier`)
        });
        continue;
      }

      try {
        const result = await this._completeWithTier({
          tier: currentTier,
          config,
          request,
          usage
        });

        return {
          data: result.data,
          usage,
          modelUsed: result.modelUsed,
          repaired: result.repaired,
          repairedLocally: Boolean(result.repairedLocally)
        };
      } catch (error) {
        failures.push({ tier: currentTier, error });
      }
    }

    const lastFailure = failures.length ? failures[failures.length - 1].error : null;
    const details = failures
      .map(({ tier: failedTier, error }) => `${failedTier}: ${error.message || String(error)}`)
      .join('; ');
    const finalError = new Error(`Structured completion failed: ${details || 'no tier succeeded'}`);

    if (lastFailure) {
      finalError.cause = lastFailure;
      if (lastFailure.status !== undefined) finalError.status = lastFailure.status;
    }

    finalError.failures = failures;
    finalError.usage = usage;
    throw finalError;
  }

  async _completeWithTier({ tier, config, request, usage }) {
    const system = typeof request.system === 'string' ? request.system : String(request.system ?? '');
    const user = typeof request.user === 'string' ? request.user : String(request.user ?? '');
    const messages = [
      { role: 'system', content: system },
      { role: 'user', content: user }
    ];

    let repairs = 0;
    let escalations = 0;
    let lastErrors = [];
    // R6.2: completion-cap truncation is the dominant structured
    // failure (R6: 73/83 step retries). A truncated response is not
    // repaired by re-prompting at the same cap — the cap escalates
    // and the model regenerates; deterministic salvage of the
    // finished array items is kept as the fail-closed fallback.
    let currentMaxTokens = request.maxTokens ?? config.maxTokens;
    let bestSalvage = null;

    const arrayItemCount = (data) => {
      if (!data || typeof data !== 'object') return 0;
      let count = 0;
      for (const key of Object.keys(data)) {
        if (Array.isArray(data[key])) count = Math.max(count, data[key].length);
      }
      return count;
    };
    const rememberSalvage = (candidate) => {
      if (candidate && (!bestSalvage || arrayItemCount(candidate) > arrayItemCount(bestSalvage))) {
        bestSalvage = candidate;
      }
    };

    while (true) {
      const chatOptions = {
        baseUrl: config.baseUrl,
        apiKey: config.apiKey,
        model: config.model,
        messages
      };
      const timeoutMs = request.timeoutMs ?? config.timeoutMs;
      if (timeoutMs !== undefined && timeoutMs !== null) {
        chatOptions.timeoutMs = timeoutMs;
      }
      if (request.maxRetries !== undefined && request.maxRetries !== null) {
        chatOptions.maxRetries = request.maxRetries;
      }
      if (currentMaxTokens !== undefined && currentMaxTokens !== null) {
        chatOptions.maxTokens = currentMaxTokens;
      }

      const response = await this.client.chat(chatOptions);
      addUsage(usage, response && response.usage);

      const rawText = contentText(response && response.content);
      const truncatedByCap = Boolean(response && response.finishReason === 'length');
      let value = null;

      try {
        value = typeof this.structured.extractJsonValue === 'function'
          ? this.structured.extractJsonValue(rawText)
          : this.structured.extractJson(rawText);
      } catch (error) {
        lastErrors = [
          `Could not extract JSON: ${error && error.message ? error.message : String(error)}`
        ];
      }

      // Bare top-level array ([{...}, ...]): wrap into the schema's
      // array property deterministically (R6.2).
      if (Array.isArray(value) && typeof this.structured.wrapArrayValue === 'function') {
        value = this.structured.wrapArrayValue(request.schema, value);
      }

      let accepted = null;
      let acceptedLocally = false;
      if (value !== null && !Array.isArray(value)) {
        const validation = validationResult(this.structured, request.schema, value);
        if (validation.ok) {
          accepted = value;
        } else if (typeof this.structured.repairLocal === 'function') {
          // Lane-B2: deterministic local repair before spending an
          // LLM repair call. Only a fully valid repaired value is
          // accepted; anything else falls through below.
          const local = this.structured.repairLocal(request.schema, value);
          if (local !== null) {
            accepted = local;
            acceptedLocally = true;
          } else {
            lastErrors = validation.errors.length
              ? validation.errors
              : ['Response did not match the required schema'];
          }
        } else {
          lastErrors = validation.errors.length
            ? validation.errors
            : ['Response did not match the required schema'];
        }
      } else if (lastErrors.length === 0) {
        lastErrors = ['Response did not contain a JSON object'];
      }

      // Truncation salvage: recover finished array items from a
      // cut-off response. Salvage that recovers MORE items than the
      // accepted value proves the accepted value was a partial
      // extraction (first-item object of a truncated array).
      let salvage = null;
      if (typeof this.structured.salvageTruncated === 'function') {
        try {
          salvage = this.structured.salvageTruncated(request.schema, rawText);
        } catch {
          salvage = null;
        }
      }
      if (salvage && salvage.value) rememberSalvage(salvage.value);
      const salvageBeatsAccepted = Boolean(salvage && salvage.value &&
        arrayItemCount(salvage.value) > arrayItemCount(accepted));
      const looksTruncated = truncatedByCap || salvageBeatsAccepted ||
        (!accepted && Boolean(salvage && salvage.value));

      if (accepted && !looksTruncated) {
        return {
          data: accepted,
          modelUsed: (response && response.model) || config.model || tier,
          repaired: repairs > 0 || acceptedLocally,
          repairedLocally: acceptedLocally
        };
      }
      if (accepted) rememberSalvage(accepted);

      // Cap escalation: regenerate at a higher ceiling instead of
      // asking the model to repair inside the same truncated budget.
      if (looksTruncated && escalations < 2) {
        const base = Number.isFinite(Number(currentMaxTokens)) && Number(currentMaxTokens) > 0
          ? Number(currentMaxTokens)
          : 6000;
        currentMaxTokens = Math.min(12000, Math.ceil(base * 1.8));
        escalations += 1;
        continue;
      }

      if (accepted) {
        return {
          data: accepted,
          modelUsed: (response && response.model) || config.model || tier,
          repaired: repairs > 0 || acceptedLocally,
          repairedLocally: acceptedLocally
        };
      }
      if (bestSalvage) {
        return {
          data: bestSalvage,
          modelUsed: (response && response.model) || config.model || tier,
          repaired: true,
          repairedLocally: true,
          salvaged: true
        };
      }

      if (repairs >= 2) {
        const error = new Error(
          `Model ${config.model || tier} returned invalid structured output after ${repairs} repair attempt(s)`
        );
        error.tier = tier;
        error.validationErrors = lastErrors;
        throw error;
      }

      const repair = this.structured.repairPrompt(request.schema, rawText, lastErrors);
      messages.push(
        { role: 'assistant', content: rawText },
        { role: 'user', content: typeof repair === 'string' ? repair : String(repair ?? '') }
      );
      repairs += 1;
    }
  }

  async _completeWithMock(request) {
    const step = resolveStep(request.run, request.step);
    const agent =
      agentName(request.agent) ||
      agentName(step) ||
      agentName(request.run && request.run.currentAgent) ||
      agentName(request.run && request.run.activeAgent) ||
      agentName(request.run && request.run.agent) ||
      inferAgent(request.schema, request.system, request.user);

    if (!agent) {
      throw new Error('Could not determine an agent for mock structured completion');
    }

    let engine = this.mock;
    if (engine === true || typeof engine === 'string') {
      engine = require('./mock');
    } else if (
      !engine ||
      (typeof engine !== 'function' && typeof engine.completeStructured !== 'function')
    ) {
      engine = require('./mock');
    }

    const complete = typeof engine === 'function'
      ? engine
      : engine.completeStructured.bind(engine);

    const raw = await complete({
      agent,
      schema: request.schema,
      context: buildMockContext(request, step)
    });

    const isEnvelope =
      isObject(raw) &&
      Object.prototype.hasOwnProperty.call(raw, 'data') &&
      (
        Object.prototype.hasOwnProperty.call(raw, 'usage') ||
        Object.prototype.hasOwnProperty.call(raw, 'modelUsed') ||
        Object.prototype.hasOwnProperty.call(raw, 'repaired')
      );

    let data = isEnvelope ? raw.data : raw;
    if (typeof data === 'string') {
      try {
        data = this.structured.extractJson(data);
      } catch {
        data = null;
      }
    }

    const validation = validationResult(this.structured, request.schema, data);
    if (!validation.ok) {
      const error = new Error('Mock engine returned output that does not match the schema');
      error.validationErrors = validation.errors;
      throw error;
    }

    return {
      data,
      usage: normalizeUsage(isEnvelope ? raw.usage : null),
      modelUsed: (isEnvelope && raw.modelUsed) || 'mock',
      repaired: Boolean(isEnvelope && raw.repaired)
    };
  }
}

module.exports = Router;
module.exports.Router = Router;
module.exports.COSTS = COSTS;
module.exports.estimateCost = estimateCost;
