'use strict';

const { randomUUID } = require('node:crypto');

const MAX_BODY_BYTES = 256 * 1024;
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;
const RATE_LIMIT_MAX_RUNS = Number(process.env.CONDUCTOR_RATE_LIMIT_RUNS || 12);
const runCreationLog = new Map();

function clientIp(req) {
  const forwarded = req.headers && req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) return forwarded.split(',')[0].trim();
  return (req.socket && req.socket.remoteAddress) || 'unknown';
}

function assertRunRateLimit(req) {
  const ip = clientIp(req);
  const now = Date.now();
  const recent = (runCreationLog.get(ip) || []).filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
  if (recent.length >= RATE_LIMIT_MAX_RUNS) {
    throw new ApiError(429, 'rate_limited', `Rate limit: max ${RATE_LIMIT_MAX_RUNS} runs per hour per client. Bring your own API key in Model settings to run without the hosted-demo limit.`);
  }
  recent.push(now);
  runCreationLog.set(ip, recent);
}
const DEFAULT_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_FAST_MODEL = 'gpt-4o-mini';
const DEFAULT_STRONG_MODEL = 'gpt-4o';
const ALLOWED_STEP_AGENTS = new Set([
  'researcher',
  'analyst',
  'critic',
  'writer',
  'formatter',
]);

class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function envString(...names) {
  for (const name of names) {
    const value = process.env[name];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return undefined;
}

function normalizeConfiguredBaseUrl(value) {
  const normalized = String(value || DEFAULT_BASE_URL).trim().replace(/\/+$/, '');
  return normalized || DEFAULT_BASE_URL;
}

function buildRouterConfig(overrides = {}) {
  const commonApiKey = envString(
    'CONDUCTOR_LLM_API_KEY',
    'LLM_API_KEY',
    'OPENAI_API_KEY'
  );
  const fastApiKey = envString(
    'CONDUCTOR_FAST_API_KEY',
    'LLM_FAST_API_KEY',
    'FAST_API_KEY',
    'OPENAI_FAST_API_KEY',
    'OPENAI_API_KEY_FAST'
  );
  const strongApiKey = envString(
    'CONDUCTOR_STRONG_API_KEY',
    'LLM_STRONG_API_KEY',
    'STRONG_API_KEY',
    'OPENAI_STRONG_API_KEY',
    'OPENAI_API_KEY_STRONG'
  );
  const commonBaseUrl = envString(
    'CONDUCTOR_LLM_BASE_URL',
    'LLM_BASE_URL',
    'OPENAI_BASE_URL',
    'OPENAI_API_BASE'
  );
  const fastBaseUrl = envString(
    'CONDUCTOR_FAST_BASE_URL',
    'LLM_FAST_BASE_URL',
    'FAST_BASE_URL',
    'OPENAI_FAST_BASE_URL'
  );
  const strongBaseUrl = envString(
    'CONDUCTOR_STRONG_BASE_URL',
    'LLM_STRONG_BASE_URL',
    'STRONG_BASE_URL',
    'OPENAI_STRONG_BASE_URL'
  );
  const commonModel = envString('CONDUCTOR_LLM_MODEL', 'LLM_MODEL', 'OPENAI_MODEL');
  const fastModel = envString(
    'CONDUCTOR_MODEL_FAST',
    'LLM_MODEL_FAST',
    'LLM_FAST_MODEL',
    'FAST_MODEL',
    'MODEL_FAST',
    'OPENAI_MODEL_FAST'
  );
  const strongModel = envString(
    'CONDUCTOR_MODEL_STRONG',
    'LLM_MODEL_STRONG',
    'LLM_STRONG_MODEL',
    'STRONG_MODEL',
    'MODEL_STRONG',
    'OPENAI_MODEL_STRONG'
  );

  const requestedApiKey = overrides.apiKey || undefined;
  const requestedBaseUrl = overrides.baseUrl || undefined;

  const resolvedFastApiKey =
    requestedApiKey || fastApiKey || commonApiKey || strongApiKey;
  const resolvedStrongApiKey =
    requestedApiKey || strongApiKey || commonApiKey || fastApiKey;
  const resolvedFastBaseUrl =
    requestedBaseUrl || fastBaseUrl || commonBaseUrl || strongBaseUrl || DEFAULT_BASE_URL;
  const resolvedStrongBaseUrl =
    requestedBaseUrl || strongBaseUrl || commonBaseUrl || fastBaseUrl || DEFAULT_BASE_URL;

  return {
    fast: {
      apiKey: resolvedFastApiKey,
      baseUrl: normalizeConfiguredBaseUrl(resolvedFastBaseUrl),
      model: overrides.modelFast || fastModel || commonModel || DEFAULT_FAST_MODEL,
    },
    strong: {
      apiKey: resolvedStrongApiKey,
      baseUrl: normalizeConfiguredBaseUrl(resolvedStrongBaseUrl),
      model: overrides.modelStrong || strongModel || commonModel || DEFAULT_STRONG_MODEL,
    },
    mock: !resolvedFastApiKey && !resolvedStrongApiKey,
  };
}

function validateHttpUrl(value, fieldName) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new ApiError(400, 'invalid_request', `${fieldName} must be a valid URL.`);
  }

  if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname) {
    throw new ApiError(400, 'invalid_request', `${fieldName} must use HTTP or HTTPS.`);
  }
  if (parsed.username || parsed.password) {
    throw new ApiError(400, 'invalid_request', `${fieldName} must not contain credentials.`);
  }

  return value;
}

function optionalString(body, field, maxLength) {
  if (!hasOwn(body, field) || body[field] === null) return undefined;
  if (typeof body[field] !== 'string') {
    throw new ApiError(400, 'invalid_request', `${field} must be a string.`);
  }

  const value = body[field].trim();
  if (value.length > maxLength) {
    throw new ApiError(400, 'invalid_request', `${field} is too long.`);
  }
  return value || undefined;
}

function validateCreateBody(body) {
  if (!isRecord(body)) {
    throw new ApiError(400, 'invalid_request', 'Request body must be a JSON object.');
  }

  if (typeof body.workflow !== 'string' || !body.workflow.trim()) {
    throw new ApiError(400, 'invalid_request', 'workflow is required.');
  }

  const workflowKey = body.workflow.trim().toLowerCase().replace(/[\s-]+/g, '_');
  const workflowAliases = {
    verified_briefing: 'briefing',
    vendor: 'vendor_diligence',
    due_diligence: 'vendor_diligence',
    fast: 'fast_audit',
    quick_audit: 'fast_audit',
  };
  const workflow = workflowAliases[workflowKey] || workflowKey;
  if (!['briefing', 'url_digest', 'vendor_diligence', 'fast_audit'].includes(workflow)) {
    throw new ApiError(400, 'invalid_request', 'workflow must be briefing, url_digest, vendor_diligence, or fast_audit.');
  }

  if (typeof body.goal !== 'string' || !body.goal.trim()) {
    throw new ApiError(400, 'invalid_request', 'goal is required.');
  }

  let sources = [];
  if (body.sources !== undefined) {
    if (!Array.isArray(body.sources)) {
      throw new ApiError(400, 'invalid_request', 'sources must be an array of URLs.');
    }
    sources = body.sources.map((source, index) => {
      if (typeof source !== 'string' || !source.trim()) {
        throw new ApiError(400, 'invalid_request', `sources[${index}] must be a URL.`);
      }
      return validateHttpUrl(source.trim(), `sources[${index}]`);
    });
  }

  // Fast audit is scoped by design: exactly two sources keep it inside
  // the 60-90s envelope. Reject wider requests instead of silently
  // truncating evidence.
  if (workflow === 'fast_audit' && sources.length !== 2) {
    throw new ApiError(400, 'invalid_request', 'fast_audit requires exactly 2 source URLs (scoped 60-90s audit). Use vendor_diligence for wider audits.');
  }

  if (body.autoApprove !== undefined && typeof body.autoApprove !== 'boolean') {
    throw new ApiError(400, 'invalid_request', 'autoApprove must be a boolean.');
  }

  const apiKey = optionalString(body, 'apiKey', 8192);
  if (apiKey && /[\r\n]/.test(apiKey)) {
    throw new ApiError(400, 'invalid_request', 'apiKey contains invalid characters.');
  }

  const baseUrl = optionalString(body, 'baseUrl', 2048);
  if (baseUrl) {
    validateHttpUrl(baseUrl, 'baseUrl');
    const parsedBaseUrl = new URL(baseUrl);
    if (parsedBaseUrl.search || parsedBaseUrl.hash) {
      throw new ApiError(400, 'invalid_request', 'baseUrl must not contain a query or fragment.');
    }
  }

  return {
    workflow,
    goal: body.goal.trim(),
    sources,
    autoApprove: body.autoApprove === undefined ? false : body.autoApprove,
    overrides: {
      apiKey,
      baseUrl: baseUrl ? baseUrl.replace(/\/+$/, '') : undefined,
      modelFast: optionalString(body, 'modelFast', 512),
      modelStrong: optionalString(body, 'modelStrong', 512),
    },
  };
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    if (!req || typeof req.on !== 'function') {
      reject(new ApiError(400, 'invalid_request', 'Unable to read request body.'));
      return;
    }

    let size = 0;
    let settled = false;
    const chunks = [];

    const cleanup = () => {
      req.removeListener?.('data', onData);
      req.removeListener?.('end', onEnd);
      req.removeListener?.('error', onError);
      req.removeListener?.('aborted', onAborted);
    };

    const fail = (error, drain = false) => {
      if (settled) return;
      settled = true;
      reject(error);
      if (!drain) cleanup();
    };

    const onData = (chunk) => {
      if (settled) return;

      let buffer;
      try {
        buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      } catch {
        fail(new ApiError(400, 'invalid_request', 'Unable to read request body.'));
        return;
      }

      size += buffer.length;
      if (size > MAX_BODY_BYTES) {
        chunks.length = 0;
        fail(new ApiError(413, 'payload_too_large', 'Request body exceeds 256KB.'), true);
        return;
      }
      chunks.push(buffer);
    };

    const onEnd = () => {
      if (settled) {
        cleanup();
        return;
      }

      settled = true;
      cleanup();

      try {
        const text = Buffer.concat(chunks, size).toString('utf8');
        resolve(JSON.parse(text));
      } catch {
        reject(new ApiError(400, 'invalid_json', 'Request body must contain valid JSON.'));
      }
    };

    const onError = () => {
      if (settled) {
        cleanup();
        return;
      }
      fail(new ApiError(400, 'invalid_request', 'Unable to read request body.'));
    };

    const onAborted = () => {
      if (settled) {
        cleanup();
        return;
      }
      fail(new ApiError(400, 'request_aborted', 'Request was aborted.'));
    };

    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
    req.on('aborted', onAborted);

    if (req.readableEnded) queueMicrotask(onEnd);
  });
}

function sendJson(res, status, payload) {
  if (res.writableEnded || res.destroyed) return;

  if (res.headersSent) {
    res.end();
    return;
  }

  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

function getPathname(urlArg, req) {
  if (urlArg && typeof urlArg.pathname === 'string') return urlArg.pathname;

  const rawUrl = typeof urlArg === 'string' ? urlArg : req?.url || '/';
  try {
    return new URL(rawUrl, 'http://conductor.local').pathname;
  } catch {
    throw new ApiError(400, 'invalid_request', 'Invalid request URL.');
  }
}

function methodNotAllowed(res, allowed) {
  res.setHeader('Allow', allowed);
  sendJson(res, 405, {
    error: 'method_not_allowed',
    message: `Method not allowed. Use ${allowed}.`,
  });
}

function validateEditedSteps(candidate) {
  let rawSteps = candidate;
  if (isRecord(candidate) && Array.isArray(candidate.steps)) {
    rawSteps = candidate.steps;
  }

  if (!Array.isArray(rawSteps) || rawSteps.length === 0) {
    throw new ApiError(400, 'invalid_plan', 'steps must be a non-empty array.');
  }

  const ids = new Set();
  const steps = rawSteps.map((step, index) => {
    if (!isRecord(step)) {
      throw new ApiError(400, 'invalid_plan', `steps[${index}] must be an object.`);
    }

    if (typeof step.id !== 'string' || !step.id.trim()) {
      throw new ApiError(400, 'invalid_plan', `steps[${index}].id is required.`);
    }
    if (typeof step.agent !== 'string' || !ALLOWED_STEP_AGENTS.has(step.agent)) {
      throw new ApiError(400, 'invalid_plan', `steps[${index}].agent is invalid.`);
    }
    if (typeof step.title !== 'string' || !step.title.trim()) {
      throw new ApiError(400, 'invalid_plan', `steps[${index}].title is required.`);
    }
    if (!Array.isArray(step.dependsOn) || step.dependsOn.some((id) => typeof id !== 'string')) {
      throw new ApiError(400, 'invalid_plan', `steps[${index}].dependsOn must be an array of IDs.`);
    }
    if (hasOwn(step, 'input') && !isRecord(step.input)) {
      throw new ApiError(400, 'invalid_plan', `steps[${index}].input must be an object.`);
    }

    const id = step.id.trim();
    if (ids.has(id)) {
      throw new ApiError(400, 'invalid_plan', `Duplicate step ID: ${id}.`);
    }
    ids.add(id);

    const dependsOn = step.dependsOn.map((dependency) => dependency.trim());
    if (dependsOn.some((dependency) => !dependency)) {
      throw new ApiError(400, 'invalid_plan', `steps[${index}].dependsOn contains an empty ID.`);
    }
    if (new Set(dependsOn).size !== dependsOn.length) {
      throw new ApiError(400, 'invalid_plan', `steps[${index}].dependsOn contains duplicate IDs.`);
    }

    return {
      ...step,
      id,
      title: step.title.trim(),
      dependsOn,
    };
  });

  const indegrees = new Map(steps.map((step) => [step.id, 0]));
  const dependents = new Map(steps.map((step) => [step.id, []]));

  for (const step of steps) {
    for (const dependency of step.dependsOn) {
      if (!ids.has(dependency)) {
        throw new ApiError(400, 'invalid_plan', `Step ${step.id} depends on unknown step ${dependency}.`);
      }
      if (dependency === step.id) {
        throw new ApiError(400, 'invalid_plan', `Step ${step.id} cannot depend on itself.`);
      }
      indegrees.set(step.id, indegrees.get(step.id) + 1);
      dependents.get(dependency).push(step.id);
    }
  }

  const ready = [];
  for (const [id, indegree] of indegrees) {
    if (indegree === 0) ready.push(id);
  }

  let visited = 0;
  while (ready.length) {
    const id = ready.pop();
    visited += 1;
    for (const dependent of dependents.get(id)) {
      const next = indegrees.get(dependent) - 1;
      indegrees.set(dependent, next);
      if (next === 0) ready.push(dependent);
    }
  }

  if (visited !== steps.length) {
    throw new ApiError(400, 'invalid_plan', 'steps contains a dependency cycle.');
  }

  return steps;
}

function eventKey(event) {
  try {
    return JSON.stringify(event);
  } catch {
    return String(event);
  }
}

function attachRuntimeRouter(run, router) {
  if (!isRecord(run)) return;

  for (const property of ['router', 'llmRouter', 'llm', '_router']) {
    try {
      Object.defineProperty(run, property, {
        configurable: true,
        enumerable: false,
        writable: true,
        value: router,
      });
    } catch {
      // The scheduler also receives the router as an argument.
    }
  }
}

function errorMessage(error, config) {
  let message =
    error && typeof error.message === 'string' ? error.message : String(error || 'Unknown error');

  const keys = [config?.fast?.apiKey, config?.strong?.apiKey].filter(
    (key) => typeof key === 'string' && key.length >= 4
  );
  for (const key of new Set(keys)) {
    message = message.split(key).join('[redacted]');
  }

  return message.replace(/[\r\n]+/g, ' ').slice(0, 500) || 'Unknown error';
}

function createApi({ store, events, scheduler, routerFactory } = {}) {
  const checkpointLocks = new Set();

  async function makeRouter(config, metadata) {
    if (typeof routerFactory === 'function') {
      let router;
      if (/^\s*class\s/.test(Function.prototype.toString.call(routerFactory))) {
        router = new routerFactory(config);
      } else {
        router = routerFactory(config, metadata);
      }
      router = await router;
      if (!router) throw new Error('Router factory returned no router.');
      return router;
    }

    if (routerFactory && typeof routerFactory.create === 'function') {
      const router = await routerFactory.create(config, metadata);
      if (!router) throw new Error('Router factory returned no router.');
      return router;
    }

    const routerModule = require('../llm/router');
    const Router = routerModule.Router || routerModule.default || routerModule;
    if (typeof Router !== 'function') throw new Error('LLM Router is unavailable.');
    return new Router(config);
  }

  async function failUnexpectedRun(runId, error, config) {
    const message = errorMessage(error, config);
    try {
      const current = await store.get(runId);
      const terminalStatuses = new Set(['completed', 'complete', 'failed', 'cancelled']);
      if (current && terminalStatuses.has(current.status)) return;

      await store.update(runId, {
        status: 'failed',
        error: message,
        finishedAt: new Date().toISOString(),
      });
    } catch {
      // Preserve the original background failure if persistence also fails.
    }

    try {
      if (events && typeof events.emit === 'function') {
        await events.emit(runId, 'run_failed', { error: message });
      }
    } catch {
      // Event delivery must not create an unhandled background rejection.
    }
  }

  async function createRun(req, res) {
    if (!store || typeof store.create !== 'function') {
      throw new ApiError(503, 'store_unavailable', 'Run storage is unavailable.');
    }
    if (!scheduler || typeof scheduler.run !== 'function') {
      throw new ApiError(503, 'scheduler_unavailable', 'Run scheduler is unavailable.');
    }

    const input = validateCreateBody(await readJsonBody(req));
    if (!input.overrides || !input.overrides.apiKey) assertRunRateLimit(req);
    const runId = randomUUID();
    const config = buildRouterConfig(input.overrides);
    const router = await makeRouter(config, {
      runId,
      workflow: input.workflow,
    });

    const run = {
      id: runId,
      workflow: input.workflow,
      goal: input.goal,
      sources: input.sources,
      autoApprove: input.autoApprove,
      status: 'pending',
      createdAt: new Date().toISOString(),
      plan: null,
      steps: {},
      usage: {
        promptTokens: 0,
        completionTokens: 0,
        costUsd: 0,
      },
      result: null,
      checkpointResolved: false,
      events: [],
    };

    const created = await store.create(run);
    const activeRun = isRecord(created) ? created : run;
    const activeRunId = typeof activeRun.id === 'string' ? activeRun.id : runId;

    attachRuntimeRouter(activeRun, router);

    void Promise.resolve()
      .then(() => scheduler.run(activeRun, router))
      .catch((error) => failUnexpectedRun(activeRunId, error, config));

    sendJson(res, 202, { runId: activeRunId });
  }

  async function getRun(res, runId) {
    if (!store || typeof store.get !== 'function') {
      throw new ApiError(503, 'store_unavailable', 'Run storage is unavailable.');
    }

    const run = await store.get(runId);
    if (!run) {
      sendJson(res, 404, { error: 'not_found', message: 'Run not found.' });
      return;
    }
    sendJson(res, 200, run);
  }

  async function listRuns(res) {
    if (!store || typeof store.list !== 'function') {
      throw new ApiError(503, 'store_unavailable', 'Run storage is unavailable.');
    }
    const runs = await store.list();
    sendJson(res, 200, Array.isArray(runs) ? runs : []);
  }

  async function checkpoint(req, res, runId) {
    if (!store || typeof store.get !== 'function' || typeof store.update !== 'function') {
      throw new ApiError(503, 'store_unavailable', 'Run storage is unavailable.');
    }

    const body = await readJsonBody(req);
    if (!isRecord(body) || !['approve', 'edit'].includes(body.action)) {
      throw new ApiError(400, 'invalid_request', "action must be 'approve' or 'edit'.");
    }

    let steps;
    if (body.action === 'edit') {
      if (!hasOwn(body, 'steps')) {
        throw new ApiError(400, 'invalid_plan', 'steps are required for an edit.');
      }
      steps = validateEditedSteps(body.steps);
    }

    if (checkpointLocks.has(runId)) {
      throw new ApiError(409, 'checkpoint_resolved', 'A checkpoint update is already in progress.');
    }

    checkpointLocks.add(runId);
    try {
      const run = await store.get(runId);
      if (!run) {
        sendJson(res, 404, { error: 'not_found', message: 'Run not found.' });
        return;
      }
      if (run.status !== 'awaiting_checkpoint' || run.checkpointResolved) {
        throw new ApiError(409, 'checkpoint_unavailable', 'Run is not awaiting a checkpoint.');
      }

      const patch = { checkpointResolved: true };
      if (body.action === 'edit') {
        patch.plan = {
          ...(isRecord(run.plan) ? run.plan : {}),
          steps,
        };
      }

      const updated = await store.update(runId, patch);
      let responseRun = isRecord(updated) ? updated : null;
      if (!responseRun) responseRun = await store.get(runId);
      if (!responseRun) responseRun = { ...run, ...patch };

      try {
        if (events && typeof events.emit === 'function') {
          await events.emit(runId, 'checkpoint_resolved', { action: body.action });
        }
      } catch {
        // The persisted checkpoint resolution remains authoritative.
      }

      sendJson(res, 200, responseRun);
    } finally {
      checkpointLocks.delete(runId);
    }
  }

  async function streamEvents(res, runId) {
    if (!store || typeof store.get !== 'function') {
      throw new ApiError(503, 'store_unavailable', 'Run storage is unavailable.');
    }

    const run = await store.get(runId);
    if (!run) {
      sendJson(res, 404, { error: 'not_found', message: 'Run not found.' });
      return;
    }
    if (!events || typeof events.subscribe !== 'function') {
      throw new ApiError(503, 'events_unavailable', 'Run events are unavailable.');
    }

    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let closed = false;
    let replaying = true;
    let liveQueue = [];
    let unsubscribe = null;
    let heartbeat = null;

    const cleanup = () => {
      if (heartbeat) {
        clearInterval(heartbeat);
        heartbeat = null;
      }
      if (unsubscribe) {
        const stop = unsubscribe;
        unsubscribe = null;
        try {
          const result = stop();
          if (result && typeof result.catch === 'function') result.catch(() => {});
        } catch {
          // A disconnected stream should not affect the run.
        }
      }
    };

    const onClose = () => {
      closed = true;
      cleanup();
    };

    if (typeof res.once === 'function') {
      res.once('close', onClose);
      res.once('error', onClose);
    } else if (typeof res.on === 'function') {
      res.on('close', onClose);
      res.on('error', onClose);
    }

    const writeEvent = (event) => {
      if (closed || res.destroyed || res.writableEnded) return;
      try {
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      } catch {
        onClose();
      }
    };

    const onLiveEvent = (event) => {
      if (closed) return;
      if (replaying) liveQueue.push(event);
      else writeEvent(event);
    };

    heartbeat = setInterval(() => {
      if (closed || res.destroyed || res.writableEnded) return;
      try {
        res.write(': heartbeat\n\n');
      } catch {
        onClose();
      }
    }, 15_000);
    heartbeat.unref?.();

    try {
      const subscription = await events.subscribe(runId, onLiveEvent);
      if (typeof subscription === 'function') {
        unsubscribe = subscription;
      } else if (subscription && typeof subscription.unsubscribe === 'function') {
        unsubscribe = () => subscription.unsubscribe();
      }
      if (closed) cleanup();

      const history =
        typeof events.history === 'function'
          ? await events.history(runId)
          : typeof store.events === 'function'
            ? await store.events(runId)
            : [];

      const replay = Array.isArray(history) ? history : [];
      const replayCounts = new Map();

      for (const event of replay) {
        writeEvent(event);
        const key = eventKey(event);
        replayCounts.set(key, (replayCounts.get(key) || 0) + 1);
      }

      const pending = liveQueue;
      liveQueue = [];
      for (const event of pending) {
        const key = eventKey(event);
        const count = replayCounts.get(key) || 0;
        if (count > 0) {
          replayCounts.set(key, count - 1);
        } else {
          writeEvent(event);
        }
      }
      replaying = false;

      for (const event of liveQueue) writeEvent(event);
      liveQueue = [];
    } catch {
      if (!closed && !res.writableEnded && !res.destroyed) {
        try {
          res.write(
            `event: server_error\ndata: ${JSON.stringify({
              error: 'event_stream_failed',
              message: 'Unable to load run events.',
            })}\n\n`
          );
          res.end();
        } catch {
          // The connection may already be gone.
        }
      }
      onClose();
    }
  }

  return async function apiHandler(req, res, urlArg) {
    try {
      const pathname = getPathname(urlArg, req);
      const method = String(req?.method || 'GET').toUpperCase();

      if (pathname === '/api/health') {
        if (method !== 'GET') return methodNotAllowed(res, 'GET');
        sendJson(res, 200, { ok: true, status: 'ok' });
        return;
      }

      if (pathname === '/api/benchmark') {
        if (method !== 'GET') return methodNotAllowed(res, 'GET');
        try {
          const fs = require('node:fs');
          const path = require('node:path');
          const file = path.join(__dirname, '..', 'bench', 'results.json');
          const data = JSON.parse(fs.readFileSync(file, 'utf8'));
          sendJson(res, 200, data);
        } catch {
          sendJson(res, 200, { available: false, message: 'Benchmark results not published yet.' });
        }
        return;
      }

      if (pathname === '/api/models') {
        if (method !== 'GET') return methodNotAllowed(res, 'GET');
        const config = buildRouterConfig();
        sendJson(res, 200, {
          tiers: {
            fast: {
              model: config.fast.model,
              configured: Boolean(config.fast.apiKey),
            },
            strong: {
              model: config.strong.model,
              configured: Boolean(config.strong.apiKey),
            },
          },
          demoMode: config.mock,
        });
        return;
      }

      if (pathname === '/api/runs') {
        if (method === 'POST') return await createRun(req, res);
        if (method === 'GET') return await listRuns(res);
        return methodNotAllowed(res, 'GET, POST');
      }

      const match = pathname.match(/^\/api\/runs\/([^/]+)(?:\/(events|checkpoint))?\/?$/);
      if (!match) {
        sendJson(res, 404, { error: 'not_found', message: 'API route not found.' });
        return;
      }

      let runId;
      try {
        runId = decodeURIComponent(match[1]);
      } catch {
        throw new ApiError(400, 'invalid_request', 'Invalid run ID.');
      }

      const suffix = match[2];
      if (suffix === 'events') {
        if (method !== 'GET') return methodNotAllowed(res, 'GET');
        return await streamEvents(res, runId);
      }
      if (suffix === 'checkpoint') {
        if (method !== 'POST') return methodNotAllowed(res, 'POST');
        return await checkpoint(req, res, runId);
      }
      if (method !== 'GET') return methodNotAllowed(res, 'GET');
      return await getRun(res, runId);
    } catch (error) {
      if (res.headersSent) {
        if (!res.writableEnded && !res.destroyed) res.end();
        return;
      }

      if (error instanceof ApiError) {
        const payload = {
          error: error.code,
          message: error.message,
        };
        if (error.details !== undefined) payload.details = error.details;
        sendJson(res, error.status, payload);
        return;
      }

      sendJson(res, 500, {
        error: 'internal_error',
        message: 'Internal server error.',
      });
    }
  };
}

module.exports = { createApi, buildRouterConfig };
