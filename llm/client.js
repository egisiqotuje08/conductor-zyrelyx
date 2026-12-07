'use strict';

const RETRY_DELAYS = [500, 1500, 4000, 9000, 18000];
// 180s: structured extractions over 8k-char pages legitimately take
// 60-150s on pooled upstreams; a 60s cap turned slow-but-healthy
// generations into retry storms that burned whole step budgets.
const DEFAULT_TIMEOUT_MS = 180000;
const MAX_TIMEOUT_MS = 2147483647;

function makeError(message, {
  status = null,
  code,
  cause,
  retryable = false
} = {}) {
  const error = cause === undefined
    ? new Error(message)
    : new Error(message, { cause });

  error.status = status;
  error.retryable = retryable;
  if (code) error.code = code;
  return error;
}

function inputError(message, cause) {
  return makeError(message, { code: 'EINVAL', cause });
}

function buildEndpoint(baseUrl) {
  if (typeof baseUrl !== 'string' || !baseUrl.trim()) {
    throw inputError('baseUrl must be a valid HTTP(S) URL');
  }

  let url;
  try {
    url = new URL(baseUrl.trim());
  } catch (cause) {
    throw inputError('baseUrl must be a valid HTTP(S) URL', cause);
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw inputError('baseUrl must use HTTP or HTTPS');
  }

  url.hash = '';
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/chat/completions`;
  return url.href;
}

function normalizeTimeout(timeoutMs) {
  if (timeoutMs === undefined) return DEFAULT_TIMEOUT_MS;
  if (timeoutMs === null) return 0;

  const value = Number(timeoutMs);
  if (!Number.isFinite(value) || value < 0) {
    throw inputError('timeoutMs must be a non-negative number');
  }

  if (value === 0) return 0;
  return Math.min(Math.ceil(value), MAX_TIMEOUT_MS);
}

function responseStatus(response) {
  if (response.status === undefined || response.status === null) return null;
  const status = Number(response.status);
  return Number.isInteger(status) && status >= 0 ? status : null;
}

function formatBody(body) {
  if (body === undefined || body === null) return '';
  const text = typeof body === 'string'
    ? body
    : (() => {
      try {
        return JSON.stringify(body);
      } catch {
        return String(body);
      }
    })();

  return text.trim().slice(0, 1000);
}

async function readErrorBody(response) {
  if (typeof response.text === 'function') {
    return formatBody(await response.text());
  }

  if (typeof response.json === 'function') {
    try {
      return formatBody(await response.json());
    } catch (error) {
      if (error instanceof SyntaxError) return '';
      throw error;
    }
  }

  return '';
}

function httpError(status, body) {
  const label = status === null ? 'unknown status' : `HTTP ${status}`;
  const message = `LLM API request failed with ${label}${body ? `: ${body}` : ''}`;
  // 403 from pooled upstreams is usually a transient per-account WAF/rate
  // response; a retry may land on a healthy account.
  const retryable = status === 429 || status === 403 || (status !== null && status >= 500 && status < 600);

  return makeError(message, {
    status,
    code: 'EHTTP',
    retryable
  });
}

function protocolError(message, status, cause) {
  return makeError(message, {
    status,
    code: 'EPROTOCOL',
    cause,
    retryable: false
  });
}

function networkError(cause) {
  const message = cause && cause.message
    ? cause.message
    : String(cause || 'Network request failed');

  const error = makeError(message, {
    status: cause && cause.status !== undefined ? cause.status : null,
    code: cause && cause.code ? cause.code : 'ENETWORK',
    cause: cause instanceof Error ? cause : undefined,
    retryable: true
  });

  if (cause && cause.name && cause.name !== 'Error') error.name = cause.name;
  return error;
}

function timeoutError(timeoutMs) {
  const error = makeError(`Request timed out after ${timeoutMs}ms`, {
    code: 'ETIMEDOUT',
    retryable: true
  });
  error.name = 'TimeoutError';
  return error;
}

function extractContent(payload) {
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.choices)) {
    return null;
  }

  const choice = payload.choices[0];
  if (!choice || typeof choice !== 'object') return null;

  const content = choice.message && choice.message.content;
  if (typeof content === 'string') return content;

  if (Array.isArray(content)) {
    const parts = content
      .map((part) => {
        if (typeof part === 'string') return part;
        return part && typeof part.text === 'string' ? part.text : null;
      })
      .filter((part) => part !== null);

    return parts.length ? parts.join('') : null;
  }

  return typeof choice.text === 'string' ? choice.text : null;
}

function tokenCount(value) {
  const count = Number(value);
  return Number.isFinite(count) && count >= 0 ? count : 0;
}

async function performRequest(fetchImpl, endpoint, requestOptions, signal) {
  let response;
  try {
    response = await fetchImpl(endpoint, { ...requestOptions, signal });
  } catch (cause) {
    throw networkError(cause);
  }

  if (!response || typeof response !== 'object') {
    throw protocolError('LLM API returned an invalid response', null);
  }

  const status = responseStatus(response);
  const ok = typeof response.ok === 'boolean'
    ? response.ok
    : status !== null && status >= 200 && status < 300;

  if (!ok) {
    let body;
    try {
      body = await readErrorBody(response);
    } catch (cause) {
      throw networkError(cause);
    }
    throw httpError(status, body);
  }

  let payload;
  try {
    if (typeof response.json === 'function') {
      payload = await response.json();
    } else if (typeof response.text === 'function') {
      payload = JSON.parse(await response.text());
    } else {
      throw protocolError('LLM API response has no JSON body', status);
    }
  } catch (cause) {
    if (cause && cause.code === 'EPROTOCOL') throw cause;
    if (cause instanceof SyntaxError) {
      throw protocolError('LLM API returned invalid JSON', status, cause);
    }
    throw networkError(cause);
  }

  const content = extractContent(payload);
  if (content === null) {
    throw protocolError('LLM API response did not include message content', status);
  }

  // R6.2: surface finish_reason so the structured router can tell a
  // completion-cap truncation ('length') from a merely misshapen
  // response and escalate the cap instead of burning repair calls.
  const finishReason = payload && Array.isArray(payload.choices) &&
    payload.choices[0] && typeof payload.choices[0].finish_reason === 'string'
    ? payload.choices[0].finish_reason
    : null;

  const rawUsage = payload && payload.usage && typeof payload.usage === 'object'
    ? payload.usage
    : {};

  return {
    content,
    finishReason,
    usage: {
      promptTokens: tokenCount(
        rawUsage.prompt_tokens ?? rawUsage.promptTokens ?? rawUsage.input_tokens
      ),
      completionTokens: tokenCount(
        rawUsage.completion_tokens ?? rawUsage.completionTokens ?? rawUsage.output_tokens
      )
    }
  };
}

async function requestWithTimeout(fetchImpl, endpoint, requestOptions, timeoutMs) {
  const controller = new AbortController();
  const request = performRequest(fetchImpl, endpoint, requestOptions, controller.signal);

  if (!timeoutMs) return request;

  let timer;
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      reject(timeoutError(timeoutMs));
      controller.abort();
    }, timeoutMs);
  });

  try {
    return await Promise.race([request, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function ensureError(error) {
  if (error instanceof Error) {
    if (error.status === undefined) error.status = null;
    return error;
  }

  return makeError(String(error), {
    status: error && error.status !== undefined ? error.status : null,
    cause: error && typeof error === 'object' ? error : undefined
  });
}

function isRetryable(error) {
  if (error.retryable === true) return true;
  if (error.retryable === false) return false;

  const status = error.status === null ? null : Number(error.status);
  if (status === null || !Number.isFinite(status)) return true;
  return status === 429 || (status >= 500 && status < 600);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function chat(options = {}) {
  if (!options || typeof options !== 'object') options = {};

  const {
    baseUrl,
    apiKey,
    model,
    messages,
    timeoutMs: requestedTimeout,
    maxRetries: requestedMaxRetries
  } = options;
  // Callers with tight step budgets cap transport retries: the default
  // 6 attempts x per-call timeout otherwise multiplies into step-budget
  // blowouts on a slow upstream (r3.1g researcher timeouts).
  const maxRetries = Number.isInteger(requestedMaxRetries) && requestedMaxRetries >= 0
    ? Math.min(requestedMaxRetries, RETRY_DELAYS.length)
    : RETRY_DELAYS.length;

  const endpoint = buildEndpoint(baseUrl);

  if (typeof model !== 'string' || !model.trim()) {
    throw inputError('model must be a non-empty string');
  }
  if (!Array.isArray(messages)) {
    throw inputError('messages must be an array');
  }
  if (apiKey !== undefined && apiKey !== null && typeof apiKey !== 'string') {
    throw inputError('apiKey must be a string');
  }

  const timeoutMs = normalizeTimeout(
    requestedTimeout === undefined ? DEFAULT_TIMEOUT_MS : requestedTimeout
  );

  // Lane-B2 completion cap: maxTokens bounds reasoning + output
  // tokens per call (the dominant token cost in the BEFORE profile).
  // Only sent when the caller sets a finite positive cap.
  const payload = { model: model.trim(), messages };
  const maxTokens = Number(options.maxTokens);
  if (Number.isFinite(maxTokens) && maxTokens > 0) {
    payload.max_tokens = Math.floor(maxTokens);
  }

  let body;
  try {
    body = JSON.stringify(payload);
  } catch (cause) {
    throw inputError('messages could not be serialized as JSON', cause);
  }

  const fetchImpl = globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw makeError('This Node.js runtime does not provide fetch', {
      code: 'ENOTSUP'
    });
  }

  const headers = {
    Accept: 'application/json',
    'Content-Type': 'application/json'
  };
  const key = typeof apiKey === 'string' ? apiKey.trim() : '';
  if (key) headers.Authorization = `Bearer ${key}`;

  const requestOptions = {
    method: 'POST',
    headers,
    body
  };

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      return await requestWithTimeout(fetchImpl, endpoint, requestOptions, timeoutMs);
    } catch (caught) {
      const error = ensureError(caught);
      if (!isRetryable(error) || attempt === maxRetries) throw error;
      await sleep(RETRY_DELAYS[attempt]);
    }
  }

  throw makeError('LLM API request failed', { code: 'EHTTP' });
}

module.exports = { chat };
