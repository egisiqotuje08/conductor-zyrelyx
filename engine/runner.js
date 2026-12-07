'use strict';

const definitions = require('../agents/definitions');
const prompts = require('../agents/prompts');
const fetchUrlModule = require('../tools/fetch_url');
const structured = require('../llm/structured');
const routerModule = require('../llm/router');
const entailment = require('./entailment');
const coverage = require('./coverage');
const compact = require('./compact');
const { EntailmentCache, sharedEntailmentCache } = require('./entailment-cache');
const freshness = require('./freshness');
const workflows = require('../workflows');

const AGENTS = definitions.AGENTS || definitions;
const buildPrompt = prompts.buildPrompt || prompts;
const fetchUrl = fetchUrlModule.fetchUrl || fetchUrlModule;
const validate = structured.validate;
const RETRY_DELAYS_MS = [1000, 3000, 8000];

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

function recordUsage(run, rawUsage, tier, llm, response, stage) {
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

  // Per-stage accounting (lane-B measurement): every LLM call — agent
  // steps, gap-research, and CLBE-SF blind phases — lands in
  // usage.byStage so latency/token profiles are measured, not guessed.
  // Blind-phase calls were previously unrecorded, which understated
  // published token totals; totals now include them.
  if (typeof stage === 'string' && stage) {
    if (!run.usage.byStage || typeof run.usage.byStage !== 'object') run.usage.byStage = {};
    const bucket = run.usage.byStage[stage] || { promptTokens: 0, completionTokens: 0, calls: 0 };
    bucket.promptTokens += usage.promptTokens;
    bucket.completionTokens += usage.completionTokens;
    bucket.calls += 1;
    run.usage.byStage[stage] = bucket;
  }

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
  // Planner contract (agents/prompts.js): the step's own page is
  // input.sourceUrl (singular). Older plans used input.urls / input.sources.
  // Scoping matters: round-2 runs fetched EVERY source in EVERY researcher
  // step, which tripled prompt size, duplicated findings across steps, and
  // timed out the pricing/status researchers (bench/recall-diagnosis.md).
  const input = (step && step.input) || {};
  const stepUrls = [
    ...normalizeUrls(input.sourceUrl),
    ...normalizeUrls(input.urls),
    ...normalizeUrls(input.sources),
  ];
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
  // Freshness: capture timestamp + archive hash travel with the trace so
  // reviewers can age-check evidence without re-fetching.
  const meta = result && (result.snapshot || (result.capturedAt ? result : null));
  if (meta && meta.capturedAt) {
    summary.capturedAt = meta.capturedAt;
    summary.sha256Short = meta.sha256Short || String(meta.sha256 || '').slice(0, 12);
    summary.freshness = meta.freshness || freshness.freshnessOf(meta.capturedAt);
  }

  if (text) summary.textPreview = text.slice(0, 500);
  return summary;
}

function normalizeForSpanCheck(text) {
  return String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

// Keep fetched page texts on the run so later stages (critic falsification
// hop, evidence inspector) can audit claims against the full corpus.
function recordCorpus(run, toolResults) {
  if (!run.corpus || typeof run.corpus !== 'object' || Array.isArray(run.corpus)) {
    run.corpus = {};
  }
  if (!run.corpusMeta || typeof run.corpusMeta !== 'object' || Array.isArray(run.corpusMeta)) {
    run.corpusMeta = {};
  }
  for (const result of Array.isArray(toolResults) ? toolResults : []) {
    if (!result || typeof result.text !== 'string' || !result.text) continue;
    const text = result.text.slice(0, 30000);
    // Snapshot metadata (capturedAt + sha256 of the archived text). Real
    // fetches carry it; injected fetchers (tests/demo) get it computed
    // here so freshness is always present on persisted runs.
    const meta = result.snapshot && result.snapshot.capturedAt
      ? result.snapshot
      : freshness.snapshotMeta(text, {
          url: result.url || '',
          finalUrl: result.finalUrl || result.url || '',
          status: result.status ?? null,
          title: result.title || '',
          capturedAt: result.capturedAt || null,
        });
    for (const key of [result.url, result.finalUrl]) {
      if (typeof key === 'string' && key) {
        run.corpus[key] = text;
        run.corpusMeta[key] = meta;
      }
    }
  }
}

function workflowLimits(run) {
  const wf = run && workflows[run.workflow];
  return (wf && wf.limits) || {};
}

function corpusTexts(run) {
  if (!run.corpus || typeof run.corpus !== 'object') return [];
  return [...new Set(Object.values(run.corpus).filter((t) => typeof t === 'string' && t))];
}

function collectFindings(run) {
  const findings = [];
  const steps = run && run.steps && typeof run.steps === 'object' ? run.steps : {};
  for (const state of Object.values(steps)) {
    const output = state && typeof state === 'object' ? state.output : null;
    if (output && Array.isArray(output.findings)) findings.push(...output.findings);
  }
  return findings;
}

// CLBE-SF audit of critic verdicts: each verdict is re-checked blind
// (claim + cited evidence only) plus a deterministic falsification hop over
// Find the verbatim corpus sentence a (possibly paraphrased) span refers to.
// Returns the original span when it already appears verbatim or when no
// sentence matches strongly enough.
function snapSpanToCorpus(span, pageText) {
  if (!span || !pageText) return span;
  const norm = (t) => t.replace(/[“”«»]/g, '"').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim().toLowerCase();
  const needle = norm(span);
  const haystack = norm(pageText);
  if (needle && haystack.includes(needle)) return span;
  const sentences = pageText.split(/(?<=[.!?])\s+|\n+|;\s+/).map((s) => s.trim()).filter((s) => s.length >= 15);
  let best = null;
  let bestScore = 0;
  for (const sentence of sentences) {
    const forward = entailment.lexicalOverlap(span, sentence);
    if (forward < 0.7) continue;
    const backward = entailment.lexicalOverlap(sentence, span);
    const score = forward + backward;
    if (backward >= 0.25 && score > bestScore) {
      best = sentence;
      bestScore = score;
    }
  }
  if (best) return best;
  // Fallback: window around the span's rarest content token.
  const tokens = [...new Set(span.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [])].filter((t) => t.length > 3);
  const lower = pageText.toLowerCase();
  for (const token of tokens.sort((a, b) => b.length - a.length)) {
    const at = lower.indexOf(token);
    if (at < 0) continue;
    const window = pageText.slice(Math.max(0, at - 100), at + 160).trim();
    if (entailment.lexicalOverlap(span, window) >= 0.7) return window;
  }
  return span;
}

// the fetched corpus. The combined status replaces the critic's raw status.
//
// Blind entailment is batched: up to BLIND_BATCH_SIZE independent
// claim/evidence pairs share one verifier call (each pair still judged
// span-only), batches run with bounded concurrency, and any pair whose
// batched label is missing/invalid falls back to a dedicated per-pair
// call. Deterministic scoring and the falsification hop stay per-verdict.
// r4 latency: larger batches + wider fan-out (labels stay span-only
// per pair; batching is transport, not semantics). Confirm-blind
// below uses the same batched transport with a fresh independent
// call, preserving the dual-check gate at a fraction of the latency.

// JSON pricing-matrix pages (Cloudflare plans) serialize feature rows
// and plan tiers as RSC flight debris; span snapping often lands on a
// fragment like ":[0,true]}" that no verifier can read. When a snapped
// span is matrix debris, expand it to the enclosing feature row / tier
// object (a verbatim substring of the page, so the span check still
// passes) and let cleanEvidence render it readably.
function expandMatrixSpan(span, pageText) {
  if (!span || !pageText) return span;
  const debris = /\[0,|":\[/.test(span);
  // Researcher evidence sometimes arrives as a quoted-token list
  // ('"Business" "Uptime SLA" "100%"') pointing at a matrix row.
  const quoted = [...span.matchAll(/"([^"\\]{2,60})"/g)].map((m) => m[1]);
  let at = -1;
  if (!debris && quoted.length >= 2) {
    for (const marker of ['"feature":[0,"', '"name":[0,"']) {
      for (const q of quoted) {
        const idx = pageText.indexOf(`${marker}${q}"`);
        if (idx >= 0) { at = idx; break; }
      }
      if (at >= 0) break;
    }
    if (at < 0) return span;
  }
  if (!debris && at < 0) return span;
  const probe = span.trim().slice(0, 60);
  if (at < 0) at = probe ? pageText.indexOf(probe) : -1;
  if (at < 0) {
    const token = (span.match(/[\p{L}][\p{L}\p{N} ]{5,}/u) || [''])[0].trim();
    if (token) at = pageText.indexOf(token);
  }
  if (at < 0) return span;
  const starts = ['{"feature"', '{"slug"', '"feature"', '"slug"'];
  let start = -1;
  for (const marker of starts) {
    const idx = pageText.lastIndexOf(marker, at);
    if (idx > start && at - idx <= 1200) start = idx;
  }
  if (start < 0) return span;
  if (pageText[start] !== '{') start = Math.max(0, start - 1);
  let end = pageText.indexOf(']}]}', start);
  end = end >= 0 ? end + 5 : -1;
  if (end < 0 || end - start > 1600) {
    const nextRow = Math.min(
      ...['{"feature"', '{"slug"'].map((m) => { const i = pageText.indexOf(m, start + 10); return i < 0 ? Infinity : i; }),
    );
    end = Number.isFinite(nextRow) ? nextRow : Math.min(pageText.length, start + 1200);
  }
  const expanded = pageText.slice(start, end);
  return expanded.length > span.length ? expanded : span;
}

// Lane-B transport tuning: larger blind batches amortize the fixed
// per-call gateway/prompt overhead (labels stay span-only per pair;
// misalignment still falls back to per-pair calls). Both values are
// env-configurable for provider rate-limit tuning.
function envInt(name, fallback, min, max) {
  const value = Number(process.env[name]);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(value)));
}
// Lane-B2: batch 24 amortizes per-call fixed cost further (median
// audit carries ~22 verdicts, so phase-1 fits one call). Labels stay
// span-only per pair with index alignment + per-pair fallback, so
// batch size is transport, not semantics.
const BLIND_BATCH_SIZE = envInt('CONDUCTOR_BLIND_BATCH_SIZE', 24, 1, 64);
const BLIND_BATCH_CONCURRENCY = envInt('CONDUCTOR_BLIND_CONCURRENCY', 8, 1, 32);
const BLIND_MAX_TOKENS = envInt('CONDUCTOR_MAX_TOKENS_BLIND', 1400, 256, 8000);
// R6.2: the batch cap scales with batch size — a flat 1400 for 24
// labels (~840 tokens of label JSON + reasoning) truncated batches
// into per-pair fallback storms (R6 blind_fast max 62,974 tokens in
// one run). Per-pair singles keep the flat cap.
function blindBatchMaxTokens(batchSize) {
  const n = Number.isFinite(batchSize) && batchSize > 0 ? Math.floor(batchSize) : 1;
  return Math.min(8000, Math.max(BLIND_MAX_TOKENS, 400 + 140 * n));
}
// R6.2 (smoke r62c): gap completions averaged 8.8k/call on verbose
// generations — a 7000 ceiling truncated into cap escalations that
// resend the full prompt and double-count tokens. 11000 sits above
// observed reasoning+output so the first generation fits.
const GAP_MAX_TOKENS = envInt('CONDUCTOR_MAX_TOKENS_GAP', 11000, 512, 16000);
// Gap findings cap per source. Measured on final-round raws against
// gold: cap 3 (and 4) drops 2 gold-matched gap findings; cap 5 drops
// none (49/49 gold-matched findings retained). R6.2 raises the
// default to 6: final-round gap yield averaged 5.25 findings/target
// (210 over 40 target-runs), so cap 5 clipped live yield even where
// it was gold-lossless; the gate-adaptation gx pass remains a second
// chance for topics still without a supported claim.
const GAP_MAX_FINDINGS = envInt('CONDUCTOR_GAP_MAX_FINDINGS', 6, 1, 12);
const GAP_MAX_FINDINGS_EMPTY_SOURCE = envInt('CONDUCTOR_GAP_MAX_FINDINGS_EMPTY_SOURCE', 8, 1, 16);

// Per-agent completion cap: definition default, env override
// CONDUCTOR_MAX_TOKENS_<AGENT>. Undefined stays uncapped (tests and
// custom agents without a cap keep legacy behavior).
function agentMaxTokens(agentName, definition) {
  const envValue = Number(process.env[`CONDUCTOR_MAX_TOKENS_${String(agentName || '').toUpperCase()}`]);
  if (Number.isFinite(envValue) && envValue > 0) return Math.floor(envValue);
  const cap = definition && Number(definition.maxTokens);
  return Number.isFinite(cap) && cap > 0 ? Math.floor(cap) : undefined;
}

function entailmentKey(claim, evidence, tier = 'fast') {
  return entailment.entailmentCacheKey(claim, evidence, tier);
}

// Cache resolution: explicit dependency wins (tests inject a temp-file
// cache); the production Router path uses the persistent shared cache
// (cross-run/repetition hits); plain-object test LLMs get an ephemeral
// per-audit cache so unit tests stay isolated. run.config can disable
// persistence (entailmentCache: false) or point at a custom file.
const pathCaches = new Map();
function resolveEntailmentCache(dependencies, run, llm) {
  if (dependencies && dependencies.entailmentCache &&
      typeof dependencies.entailmentCache.get === 'function') {
    return dependencies.entailmentCache;
  }
  const runConfig = (run && typeof run.config === 'object' && run.config) || {};
  if (runConfig.entailmentCache === false) return new EntailmentCache({ filePath: null });
  if (typeof runConfig.entailmentCachePath === 'string' && runConfig.entailmentCachePath) {
    if (!pathCaches.has(runConfig.entailmentCachePath)) {
      pathCaches.set(runConfig.entailmentCachePath, new EntailmentCache({ filePath: runConfig.entailmentCachePath }));
    }
    return pathCaches.get(runConfig.entailmentCachePath);
  }
  const looksLikeRouter = llm && typeof llm === 'object' &&
    llm.fast && typeof llm.fast === 'object' && llm.strong && typeof llm.strong === 'object';
  if (looksLikeRouter) return sharedEntailmentCache();
  return new EntailmentCache({ filePath: null });
}

function stepMode(run, configKey, envName) {
  const runConfig = (run && typeof run.config === 'object' && run.config) || {};
  const value = runConfig[configKey] ?? process.env[envName];
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

async function auditCriticVerdicts(dependencies, run, data) {
  if (!data || !Array.isArray(data.verdicts) || !data.verdicts.length) return null;
  const findings = collectFindings(run);
  const texts = corpusTexts(run);
  const llm = dependencies.llm;
  const blindEnabled = llm && typeof llm.completeStructured === 'function' && llm.mock !== true;
  const pageText = texts.join('\n');
  const cache = resolveEntailmentCache(dependencies, run, llm);
  const cacheBefore = cache.snapshotStats();

  const blindContext = { goal: '', workflow: run.workflow, sources: [], step: null, inputs: {}, toolResults: [] };
  const verifyBlindSingle = async (claim, evidence, tier) => {
    const prompt = entailment.blindEntailmentPrompt(claim, evidence);
    const response = await llm.completeStructured({
      tier,
      system: prompt.system,
      user: prompt.user,
      schema: entailment.BLIND_SCHEMA,
      tools: [],
      agent: 'critic',
      maxTokens: BLIND_MAX_TOKENS,
      context: blindContext,
      run,
    });
    recordUsage(run, response && response.usage, tier, llm, response, tier === 'strong' ? 'blind_strong' : 'blind_fast');
    const blind = response && hasOwn(response, 'data') ? response.data : response;
    return blind && typeof blind.label === 'string'
      ? { ...blind, modelUsed: (response && response.modelUsed) || null }
      : null;
  };

  // Prepare per-verdict evidence + deterministic layers first (no model).
  const prepared = [];
  for (const verdict of data.verdicts) {
    if (!verdict || typeof verdict.point !== 'string') continue;
    const evidenceSpans = Array.isArray(verdict.evidenceSpans) && verdict.evidenceSpans.length
      ? verdict.evidenceSpans.filter((s) => typeof s === 'string' && s.trim())
      : findings
          .filter((f) => f && typeof f.evidence === 'string')
          .filter((f) => entailment.lexicalOverlap(verdict.point, f.evidence) >= 0.35)
          .map((f) => f.evidence)
          .slice(0, 3);
    // Snap paraphrased spans to the verbatim corpus sentence they refer to:
    // critics often reword excerpts, which would fail the verbatim span
    // check even when the underlying sentence exists in the fetched page.
    const snappedSpans = evidenceSpans.map((span) => expandMatrixSpan(snapSpanToCorpus(span, pageText), pageText));
    // Round-3.1: blind verifiers and downstream auditors read the
    // cleaned (human-readable) evidence; deterministic span checks keep
    // the verbatim snapped spans. JSON-blob evidence (Cloudflare plans
    // matrix) otherwise reads as unverifiable to entailment labelers.
    const cleanedSpans = snappedSpans.map((span) => coverage.cleanEvidence(span));
    const cleanedEvidence = cleanedSpans.join('\n');
    // Source support for freshness/citation surfaces: findings whose
    // evidence matches the point (verdicts themselves carry no URLs).
    if (!Array.isArray(verdict.support) || !verdict.support.length) {
      verdict.support = [...new Set(findings
        .filter((f) => f && typeof f.evidence === 'string' && f.sourceUrl &&
          entailment.lexicalOverlap(verdict.point, f.evidence) >= 0.35)
        .map((f) => f.sourceUrl))];
    }
    prepared.push({
      verdict,
      snappedSpans,
      cleanedSpans,
      evidence: snappedSpans.join('\n'),
      // Lane-B prompt trim: the verifier sees a span-centered window
      // of long evidence; deterministic gate inputs below always use
      // the full cleaned evidence and verbatim snapped spans.
      blindEvidence: entailment.windowEvidence(verdict.point, cleanedEvidence),
      deterministic: entailment.deterministicScore(verdict.point, cleanedEvidence, pageText, { spanSpans: snappedSpans }),
      falsifications: entailment.falsificationCandidates(verdict.point, texts),
      isFragment: coverage.isFragmentClaim(verdict.point),
      blind: null,
      blindConfirm: null,
      confirmSkipped: null,
      batchCacheHit: false,
      confirmCacheHit: false,
    });
  }

  const stats = {
    batchPairs: 0,
    confirmPairs: 0,
    fastPathPairs: 0,
    skippedConfirmPairs: 0,
    blindCalls: 0,
  };

  if (blindEnabled) {
    // Tiered blind phases (lane-B): phase-1 batch-blind on the fast
    // tier; strong-tier confirm ONLY for pairs where needsConfirm
    // says it can change the supported decision (borderline overlap
    // band or borderline batch confidence). Content-addressed cache
    // hits (claim + sent evidence + tier) skip the LLM entirely and
    // persist across runs/repetitions; tier is part of the key, so a
    // fast label can never alias as its own strong confirmation.
    const runPool = async (items, limit, worker) => {
      let next = 0;
      const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => {
        while (next < items.length) {
          const index = next; next += 1;
          await worker(items[index], index);
        }
      });
      await Promise.all(lanes);
    };
    const runBlindPhase = async (targets, tier, assign) => {
      const stage = tier === 'strong' ? 'blind_strong' : 'blind_fast';
      const unique = [];
      const seen = new Set();
      for (const p of targets) {
        const key = entailmentKey(p.verdict.point, p.blindEvidence || p.evidence, tier);
        p._phaseKey = key;
        if (!seen.has(key)) { seen.add(key); unique.push(p); }
      }
      const misses = [];
      for (const p of unique) {
        const hit = cache.get(p._phaseKey);
        if (hit) {
          p._phaseLabel = hit;
          p._phaseCacheHit = true;
        } else {
          misses.push(p);
        }
      }
      const batches = [];
      for (let i = 0; i < misses.length; i += BLIND_BATCH_SIZE) {
        batches.push(misses.slice(i, i + BLIND_BATCH_SIZE));
      }
      await runPool(batches, BLIND_BATCH_CONCURRENCY, async (batch) => {
        let labels = null;
        let modelUsed = null;
        try {
          const prompt = entailment.blindBatchPrompt(
            batch.map((p) => ({ claim: p.verdict.point, evidence: p.blindEvidence || p.evidence })),
          );
          const response = await llm.completeStructured({
            tier,
            system: prompt.system,
            user: prompt.user,
            schema: entailment.BATCH_BLIND_SCHEMA,
            tools: [],
            agent: 'critic',
            maxTokens: blindBatchMaxTokens(batch.length),
            context: blindContext,
            run,
          });
          stats.blindCalls += 1;
          recordUsage(run, response && response.usage, tier, llm, response, stage);
          modelUsed = (response && response.modelUsed) || null;
          const parsed = response && hasOwn(response, 'data') ? response.data : response;
          if (parsed && Array.isArray(parsed.labels)) labels = parsed.labels;
        } catch {
          labels = null;
        }
        const byIndex = new Map();
        for (const entry of labels || []) {
          if (entry && Number.isInteger(entry.index) && typeof entry.label === 'string' &&
              entry.index >= 0 && entry.index < batch.length && !byIndex.has(entry.index)) {
            byIndex.set(entry.index, entry);
          }
        }
        await runPool(batch, BLIND_BATCH_CONCURRENCY, async (p, index) => {
          const batched = byIndex.get(index);
          if (batched) {
            p._phaseLabel = { ...batched, modelUsed };
            cache.set(p._phaseKey, p._phaseLabel, { tier, modelUsed });
            return;
          }
          try {
            stats.blindCalls += 1;
            const single = await verifyBlindSingle(p.verdict.point, p.blindEvidence || p.evidence, tier);
            p._phaseLabel = single;
            if (single) cache.set(p._phaseKey, single, { tier, modelUsed: single.modelUsed });
          } catch {
            p._phaseLabel = null;
          }
        });
      });
      const byKey = new Map(unique.map((p) => [p._phaseKey, p]));
      for (const p of targets) {
        const source = byKey.get(p._phaseKey);
        const label = source ? source._phaseLabel : null;
        assign(p, label && typeof label.label === 'string' ? { ...label } : null, Boolean(source && source._phaseCacheHit));
        delete p._phaseKey;
      }
      for (const p of unique) { delete p._phaseLabel; delete p._phaseCacheHit; }
    };

    const withEvidence = prepared.filter((p) => p.evidence);
    stats.batchPairs = withEvidence.length;
    await runBlindPhase(withEvidence, 'fast', (p, label, cacheHit) => {
      p.blind = label;
      p.batchCacheHit = cacheHit;
    });

    const toConfirm = [];
    for (const p of withEvidence) {
      const decision = entailment.needsConfirm({
        deterministic: p.deterministic,
        blind: p.blind,
        isFragment: p.isFragment,
        falsifications: p.falsifications,
        claim: p.verdict.point,
      });
      if (decision.confirm) {
        toConfirm.push(p);
      } else {
        p.confirmSkipped = decision.skipReason;
        if (decision.skipReason === 'fast_path_high_overlap') stats.fastPathPairs += 1;
        else stats.skippedConfirmPairs += 1;
      }
    }
    stats.confirmPairs = toConfirm.length;
    await runBlindPhase(toConfirm, 'strong', (p, label, cacheHit) => {
      p.blindConfirm = label;
      p.confirmCacheHit = cacheHit;
    });
    cache.flush();
  }

  for (const p of prepared) {
    const combined = entailment.combineVerdict({
      deterministic: p.deterministic,
      blind: p.blind,
      blindConfirm: p.blindConfirm || null,
      falsifications: p.falsifications,
      isFragment: p.isFragment,
      claim: p.verdict.point,
      confirmSkipped: p.confirmSkipped,
    });
    p.verdict.status = combined.status;
    p.verdict.confidenceBand = combined.confidenceBand;
    p.verdict.gateFailures = combined.gateFailures;
    p.verdict.overlapThreshold = combined.overlapThreshold;
    p.verdict.claimType = combined.claimType;
    p.verdict.confirmSkipped = combined.confirmSkipped;
    p.verdict.entailmentScore = Number(combined.score.toFixed(3));
    p.verdict.spanMatch = p.deterministic.spanMatch;
    p.verdict.blindLabel = p.blind ? p.blind.label : null;
    p.verdict.blindConfirm = p.blindConfirm ? p.blindConfirm.label : null;
    p.verdict.blindConfidence = p.blind && typeof p.blind.confidence === 'number' ? p.blind.confidence : null;
    p.verdict.batchCacheHit = p.batchCacheHit;
    p.verdict.confirmCacheHit = p.confirmCacheHit;
    p.verdict.lexicalOverlap = Number(p.deterministic.overlap.toFixed(3));
    p.verdict.falsifications = p.falsifications;
    p.verdict.evidenceSpans = p.cleanedSpans || p.snappedSpans;
    // Freshness per cited source (lane D): entailment is judged against
    // the captured snapshot, so the verdict carries its age + hash.
    p.verdict.sourceFreshness = freshness.verdictFreshness(p.verdict, run.corpusMeta);
    const auditNote = combined.reasons.length ? ` [CLBE-SF: ${combined.reasons.join(' ')}]` : '';
    p.verdict.reason = `${p.verdict.reason || ''}${auditNote}`.trim();
  }

  const cacheAfter = cache.snapshotStats();
  const auditStats = {
    ...stats,
    cache: {
      hits: cacheAfter.hits - cacheBefore.hits,
      misses: cacheAfter.misses - cacheBefore.misses,
      stores: cacheAfter.stores - cacheBefore.stores,
      entries: cacheAfter.entries,
      persistent: cacheAfter.persistent,
    },
    supported: prepared.filter((p) => p.verdict.status === 'supported_by_cited_evidence').length,
    candidates: prepared.length,
  };
  data.entailment = auditStats;
  return auditStats;
}

// Gap-research pass (engine step, traced): after the analyst builds the
// ledger, deterministic topic coverage decides whether research must run
// again. Targets are sources that produced no findings (failed/timed-out
// researchers) and sources whose fetched corpus mentions a thin topic.
// Each target gets a focused researcher extraction over the already
// fetched corpus (refetched only when the corpus is missing), recorded
// as a synthetic grN step plus gap_research_* events, and the merged
// findings flow through coverage-diff before the critic runs.
const MAX_GAP_TARGETS = 3;

async function runGapResearch(dependencies, run, analystData, metadata, options = {}) {
  // R6.2 terminal guard: a straggler gap pass must not write step
  // state into a run that already finished.
  if (run && (run.status === 'completed' || run.status === 'failed')) {
    return { ran: false, targets: [], newFindings: [], thinTopicsBefore: [], skipped: 'run-terminal' };
  }
  // Fast-audit scope: the gap-research pass is the main latency tail, so
  // scoped workflows opt out via limits.skipGapResearch (thin topics are
  // still reported as gaps by the analyst coverage block).
  if (workflowLimits(run).skipGapResearch) {
    const findings0 = collectFindings(run);
    const before0 = coverage.topicCoverage(findings0, analystData.keyPoints);
    return { ran: false, targets: [], newFindings: [], thinTopicsBefore: before0.thinTopics, skipped: 'workflow-scope' };
  }
  const findings = collectFindings(run);
  const before = coverage.topicCoverage(findings, analystData.keyPoints);
  // Lane-B adaptive gate reuses this pass with an explicit thin-topic
  // override (topics with no supported claim) and its own step prefix.
  const thinTopics = Array.isArray(options.thinTopics) && options.thinTopics.length
    ? options.thinTopics
    : before.thinTopics;
  const maxTargets = Number.isFinite(options.maxTargets) ? options.maxTargets : MAX_GAP_TARGETS;
  const stepPrefix = typeof options.stepPrefix === 'string' && options.stepPrefix ? options.stepPrefix : 'gr';
  const targets = coverage.gapTargets({
    sources: Array.isArray(run.sources) ? run.sources : [],
    findings,
    corpus: run.corpus || {},
    thinTopics,
  }).slice(0, maxTargets);

  if (!targets.length) {
    return { ran: false, targets: [], newFindings: [], thinTopicsBefore: before.thinTopics };
  }

  await emitEvent(dependencies.events, run.id, 'gap_research_started', {
    ...metadata,
    targets: targets.map((t) => ({ url: t.url, reason: t.reason, topics: t.topics })),
    thinTopics,
  });

  // R6.2 gap pass: per-target extraction calls over the FULL fetched
  // text (final-round mechanics, which yielded 210 gap findings).
  // The R6 batched call had to emit 15-24 findings inside one
  // 2800-token completion and truncated/failed into fallback singles
  // (gap yield fell to 95); per-target calls bound each output to one
  // source's cap and run in parallel. Findings stay source-tagged
  // and are re-attributed deterministically: evidence is matched
  // verbatim against the target corpus, span verification + CLBE-SF
  // audit run downstream exactly as before, and unattributable
  // findings are dropped rather than credited to the wrong source.
  const topicLabel = (id) => (coverage.TOPICS.find((t) => t.id === id) || {}).label || id;
  const gapCapFor = (url) => {
    const firstPass = findings.filter((f) => f && f.sourceUrl === url).length;
    const base = firstPass === 0 ? GAP_MAX_FINDINGS_EMPTY_SOURCE : GAP_MAX_FINDINGS;
    return Number.isFinite(options.maxFindingsCap) && options.maxFindingsCap > 0
      ? Math.min(base, Math.floor(options.maxFindingsCap))
      : base;
  };

  const prepareTarget = async (target, index) => {
    let stepId = `${stepPrefix}${index + 1}`;
    let suffix = 1;
    while (run.steps && hasOwn(run.steps, stepId)) {
      suffix += 1;
      stepId = `${stepPrefix}${index + 1}-${suffix}`;
    }
    const gapMeta = { stepId, agent: 'researcher', title: `Gap research: ${target.url}` };
    const state = ensureStepState(run, stepId);
    state.status = 'running';
    state.attempts = 1;
    state.startedAt = new Date().toISOString();
    state.finishedAt = null;
    state.error = null;
    state.gapPass = true;
    await emitEvent(dependencies.events, run.id, 'step_started', { ...gapMeta, attempt: 1, gapPass: true });
    let text = run.corpus && typeof run.corpus[target.url] === 'string' ? run.corpus[target.url] : '';
    let toolResults;
    if (text) {
      toolResults = [{ url: target.url, finalUrl: target.url, status: 200, title: '', text }];
    } else {
      const result = await dependencies.fetchUrl(target.url);
      toolResults = [result];
      recordCorpus(run, toolResults);
      text = result && typeof result.text === 'string' ? result.text : '';
    }
    if (!text) throw new Error(`Gap research: no fetched text for ${target.url}`);
    const topicIds = target.topics && target.topics.length ? target.topics : thinTopics;
    return {
      target,
      stepId,
      gapMeta,
      state,
      text,
      toolResults,
      topicIds,
      // R6.2: full text, not a topic excerpt — fetched pages are
      // capped at 8000 chars (~2k tokens), so the excerpt saved
      // little while segment re-joining risked verbatim evidence.
      // Conservative compaction only (debris strip + dedupe, the
      // same measured-lossless transform the researcher prompt
      // uses); span verification still runs against the full
      // corpus in run.corpus.
      excerpt: compact.researcherPromptText(text),
      cap: gapCapFor(target.url),
      existingClaims: findings.filter((f) => f && f.sourceUrl === target.url).map((f) => f.claim),
    };
  };

  const failTarget = async (prep, error) => {
    prep.state.status = 'failed';
    prep.state.error = errorMessage(error);
    prep.state.finishedAt = new Date().toISOString();
    await emitEvent(dependencies.events, run.id, 'gap_research_failed', {
      ...prep.gapMeta,
      url: prep.target.url,
      error: errorMessage(error),
    });
  };

  const completeTarget = async (prep, fresh) => {
    if (run.status === 'completed' || run.status === 'failed') return;
    prep.state.status = 'completed';
    prep.state.fetchedAt = new Date().toISOString();
    prep.state.corpusReused = Boolean(run.corpus && run.corpus[prep.target.url]);
    prep.state.output = { findings: fresh, gapTopics: prep.target.topics || [], sourceUrl: prep.target.url };
    prep.state.error = null;
    prep.state.finishedAt = new Date().toISOString();
    await emitEvent(dependencies.events, run.id, 'step_completed', {
      ...prep.gapMeta,
      output: prep.state.output,
      gapPass: true,
      attempts: 1,
    });
    await emitEvent(dependencies.events, run.id, 'gap_research_completed', {
      ...prep.gapMeta,
      url: prep.target.url,
      newFindings: fresh.length,
    });
  };

  // Shared finding processing for single + batched extraction:
  // verbatim re-attribution to the target corpus that actually
  // contains the evidence, deterministic scoring, dedupe against
  // existing findings and within the batch, then the per-source cap
  // (strongest evidence first). Returns findings grouped by target.
  const processGapFindings = (rawFindings, preps) => {
    const allToolResults = preps.flatMap((p) => p.toolResults);
    const list = (Array.isArray(rawFindings) ? rawFindings : [])
      .filter((f) => f && typeof f === 'object' && typeof f.claim === 'string' && f.claim.trim());
    annotateEvidenceSpans(list, allToolResults);
    const byUrl = new Map(preps.map((p) => [p.target.url, []]));
    for (const finding of list) {
      const evidenceNorm = normalizeForSpanCheck(finding.evidence);
      const containing = evidenceNorm
        ? preps.filter((p) => normalizeForSpanCheck(p.text).includes(evidenceNorm))
        : [];
      if (containing.length) {
        const keepTag = containing.find((p) => p.target.url === finding.sourceUrl);
        finding.sourceUrl = (keepTag || containing[0]).target.url;
      } else if (!byUrl.has(finding.sourceUrl)) {
        // Evidence verbatim in no target corpus and tagged outside
        // the target set: cannot attribute — drop (fail-closed).
        continue;
      }
      const pageText = (run.corpus && run.corpus[finding.sourceUrl]) || '';
      const det = entailment.deterministicScore(finding.claim, finding.evidence, pageText);
      finding.entailmentScore = Number(det.score.toFixed(3));
      finding.numericOk = det.numericOk;
      byUrl.get(finding.sourceUrl).push(finding);
    }
    const grouped = new Map();
    for (const prep of preps) {
      const bucket = byUrl.get(prep.target.url) || [];
      const fresh = [];
      for (const finding of bucket) {
        const dupExisting = findings.some(
          (f) => coverage.matchesClaim(finding.claim, f.claim) || coverage.matchesClaim(f.claim, finding.claim),
        );
        const dupBatch = fresh.some(
          (f) => coverage.matchesClaim(finding.claim, f.claim) || coverage.matchesClaim(f.claim, finding.claim),
        );
        if (!dupExisting && !dupBatch) fresh.push(finding);
      }
      fresh.sort((a, b) => {
        const av = a.evidenceVerified ? 1 : 0;
        const bv = b.evidenceVerified ? 1 : 0;
        if (av !== bv) return bv - av;
        return (b.entailmentScore || 0) - (a.entailmentScore || 0);
      });
      grouped.set(prep.target.url, fresh.slice(0, prep.cap));
    }
    return grouped;
  };

  const callGapLlm = async (gapStep, toolResults) => {
    const prompt = buildPrompt('researcher', {
      goal: run.goal || '',
      workflow: run.workflow,
      sources: Array.isArray(run.sources) ? run.sources : [],
      step: gapStep,
      inputs: {},
      toolResults,
    });
    const definition = AGENTS.researcher;
    // Round-3.1: hard 420s race per gap call (r3.1d). Round-3 gap calls hung
    // past the analyst budget under load; the race records the
    // failure and lets the analyst proceed.
    let gapTimer;
    const response = await Promise.race([
      dependencies.llm.completeStructured({
        // r4 latency: gap extraction is a bounded re-read; fast tier
        // halves its wall time. Findings still pass deterministic
        // span verification + CLBE-SF downstream.
        tier: 'fast',
        system: prompt.system,
        user: prompt.user,
        schema: definition.schema,
        tools: [],
        agent: 'researcher',
        timeoutMs: 240_000,
        maxRetries: 1,
        maxTokens: Number.isFinite(options.maxTokens) && options.maxTokens > 0
          ? Math.floor(options.maxTokens)
          : GAP_MAX_TOKENS,
        context: {
          goal: run.goal || '',
          workflow: run.workflow,
          sources: Array.isArray(run.sources) ? run.sources : [],
          step: gapStep,
          inputs: {},
          toolResults,
        },
        run,
      }),
      new Promise((_, reject) => {
        gapTimer = setTimeout(() => reject(new Error('Gap research target timed out after 420000ms')), 420_000);
        if (typeof gapTimer.unref === 'function') gapTimer.unref();
      }),
    ]).finally(() => clearTimeout(gapTimer));
    recordUsage(run, response && response.usage, 'fast', dependencies.llm, response, 'gap_research');
    const data = response && hasOwn(response, 'data') ? response.data : response;
    const validation = validate(definition.schema, data);
    if (!validation || validation.ok !== true) {
      throw makeValidationError('researcher', validation && validation.errors);
    }
    return data;
  };

  const runSingle = async (prep) => {
    const topicLabels = prep.topicIds.map(topicLabel).join(', ');
    const existing = prep.existingClaims.join(' | ').slice(0, 600);
    const gapStep = {
      id: prep.stepId,
      agent: 'researcher',
      title: prep.gapMeta.title,
      dependsOn: [],
      input: {
        sourceUrl: prep.target.url,
        task: [
          `Gap-research pass: the first research pass left these diligence topics thin or empty: ${topicLabels || 'coverage checklist topics'}.`,
          `Re-read ONLY this page and extract every concrete atomic fact for those topics, plus any checklist fact (pricing, SLA/uptime, security/compliance, data handling, support, limits, status/incidents/maintenance, integrations/products) not already listed. Return at most ${prep.cap} findings, strongest evidence first. Emit the JSON object directly with minimal internal reasoning; do not enumerate or draft candidate findings before emitting.`,
          existing
            ? `Already extracted from this source (do not repeat): ${existing}`
            : 'No findings were extracted from this source in the first pass.',
        ].join(' '),
      },
    };
    const toolResults = prep.toolResults.map((r) => ({ ...r, text: prep.excerpt }));
    const data = await callGapLlm(gapStep, toolResults);
    return Array.isArray(data.findings) ? data.findings : [];
  };

  const preps = [];
  for (let i = 0; i < targets.length; i += 1) {
    try {
      // eslint-disable-next-line no-await-in-loop
      preps.push(await prepareTarget(targets[i], i));
    } catch (error) {
      // prepareTarget may have created the step state before failing
      // (fetch error); record the failure on that state when present.
      const stepId = `${stepPrefix}${i + 1}`;
      const state = run.steps && hasOwn(run.steps, stepId) ? run.steps[stepId] : null;
      if (state) {
        await failTarget(
          { target: targets[i], state, gapMeta: { stepId, agent: 'researcher', title: `Gap research: ${targets[i].url}` } },
          error,
        );
      }
    }
  }

  const newFindings = [];
  // R6.2: per-target singles in parallel (targets are capped at 3).
  // Each call emits at most one source's findings cap, so no single
  // completion carries the multi-source truncation risk that sank
  // the R6 batch; a failed target fails alone. Raw findings are
  // then processed jointly so verbatim re-attribution and dedupe
  // keep their cross-source semantics.
  const settled = await Promise.all(preps.map(async (prep) => {
    try {
      return { prep, raw: await runSingle(prep), error: null };
    } catch (error) {
      return { prep, raw: null, error };
    }
  }));
  const okPreps = settled.filter((s) => !s.error).map((s) => s.prep);
  const grouped = okPreps.length
    ? processGapFindings(settled.flatMap((s) => s.raw || []), okPreps)
    : new Map();
  for (const { prep, error } of settled) {
    if (error) {
      // eslint-disable-next-line no-await-in-loop
      await failTarget(prep, error);
    } else {
      const fresh = grouped.get(prep.target.url) || [];
      // eslint-disable-next-line no-await-in-loop
      await completeTarget(prep, fresh);
      newFindings.push(...fresh);
    }
  }

  return { ran: true, targets, newFindings, thinTopicsBefore: before.thinTopics };
}

// Adaptive supported-gate (lane-B anti-silence): when the fail-closed
// gate leaves supported volume below a floor (Railway held-out: 2
// claims asserted, 0 supported), the system must not silently emit a
// near-empty briefing. One targeted re-extraction round runs against
// topics with no supported claim, new points are audited through the
// same CLBE-SF gate (cache makes re-audit cheap), and the briefing
// carries per-claim confidence bands either way. R6.2: the trigger
// is ABSOLUTE supported volume only (supported < gateMinSupported,
// default 3). The R6 ratio trigger (supported/candidates < 0.2)
// fired on healthy runs (vercel r2: 3/19 supported, re-extraction
// added 4 points and 0 supported) and burned wall/tokens for no
// gain; a low ratio with >=3 supported is a conservative gate
// working as designed, not silence. gateMinRatio is still reported
// in thresholds for observability but no longer triggers.
function gateThresholds(run) {
  const runConfig = (run && typeof run.config === 'object' && run.config) || {};
  const minSupported = Number(runConfig.gateMinSupported ?? process.env.CONDUCTOR_GATE_MIN_SUPPORTED);
  const minRatio = Number(runConfig.gateMinRatio ?? process.env.CONDUCTOR_GATE_MIN_RATIO);
  return {
    minSupported: Number.isFinite(minSupported) && minSupported >= 0 ? minSupported : 3,
    minRatio: Number.isFinite(minRatio) && minRatio >= 0 && minRatio <= 1 ? minRatio : 0.2,
  };
}

function supportedStats(verdicts) {
  const list = Array.isArray(verdicts) ? verdicts : [];
  const supported = list.filter((v) => v && v.status === 'supported_by_cited_evidence').length;
  return { supported, candidates: list.length, ratio: list.length ? supported / list.length : 0 };
}

function gateAdaptationNeeded(verdicts, run) {
  const stats = supportedStats(verdicts);
  const thresholds = gateThresholds(run);
  const triggered = stats.candidates > 0 && stats.supported < thresholds.minSupported;
  return { triggered, ...stats, thresholds };
}

function emptySupportedTopics(run, verdicts) {
  const supportedTopics = new Set();
  const pointedTopics = new Set();
  for (const verdict of Array.isArray(verdicts) ? verdicts : []) {
    if (!verdict || typeof verdict.point !== 'string') continue;
    for (const id of coverage.classifyTopics(verdict.point)) {
      pointedTopics.add(id);
      if (verdict.status === 'supported_by_cited_evidence') supportedTopics.add(id);
    }
  }
  const corpus = corpusTexts(run).join('\n');
  return coverage.TOPIC_IDS.filter((id) => {
    if (supportedTopics.has(id)) return false;
    if (pointedTopics.has(id)) return true;
    const topic = coverage.TOPICS.find((t) => t.id === id);
    return Boolean(topic && corpus && topic.pattern.test(corpus));
  });
}

async function runGateAdaptation(dependencies, run, data, metadata) {
  const need = gateAdaptationNeeded(data.verdicts, run);
  if (!need.triggered) {
    data.gateAdaptation = { triggered: false, supported: need.supported, candidates: need.candidates };
    return data.gateAdaptation;
  }
  const llm = dependencies.llm;
  const blindEnabled = llm && typeof llm.completeStructured === 'function' && llm.mock !== true;
  const emptyTopics = emptySupportedTopics(run, data.verdicts);
  const base = {
    triggered: true,
    supportedBefore: need.supported,
    candidatesBefore: need.candidates,
    thresholds: need.thresholds,
    emptyTopics,
  };
  if (!blindEnabled) {
    data.gateAdaptation = { ...base, ran: false, reason: 'blind entailment disabled (offline/demo); confidence bands still reported' };
    return data.gateAdaptation;
  }
  if (workflowLimits(run).skipGapResearch) {
    data.gateAdaptation = { ...base, ran: false, reason: 'workflow scope skips re-extraction; confidence bands still reported' };
    return data.gateAdaptation;
  }
  await emitEvent(dependencies.events, run.id, 'gate_adaptation_started', {
    ...metadata,
    supportedBefore: need.supported,
    candidatesBefore: need.candidates,
    emptyTopics,
  });
  try {
    const keyPoints = data.verdicts
      .filter((v) => v && typeof v.point === 'string')
      .map((v) => ({ point: v.point, support: [] }));
    const gap = await runGapResearch(dependencies, run, { keyPoints }, metadata, {
      thinTopics: emptyTopics,
      stepPrefix: 'gx',
      // R6.2 token bounds: at most 2 targets, at most 5 findings
      // each — re-extraction is a rescue round for empty topics, not
      // a second full research pass. The 8000 ceiling (smoke r62c)
      // avoids truncation escalations that resend the prompt.
      maxTargets: 2,
      maxFindingsCap: 5,
      maxTokens: 8000,
    });
    let newPoints = 0;
    if (gap.newFindings && gap.newFindings.length) {
      const diff = coverage.coverageDiff(collectFindings(run), keyPoints);
      const fresh = diff.autoAdded.map((kp) => ({
        point: kp.point,
        status: 'unsupported',
        reason: 'Adaptive-gate re-extraction point; CLBE-SF audit assigns the final status.',
        evidenceSpans: [],
      }));
      if (fresh.length) {
        const temp = { verdicts: fresh };
        await auditCriticVerdicts(dependencies, run, temp);
        data.verdicts.push(...temp.verdicts);
        data.gateEntailment = temp.entailment;
        newPoints = fresh.length;
      }
    }
    const after = supportedStats(data.verdicts);
    data.gateAdaptation = {
      ...base,
      ran: true,
      targets: (gap.targets || []).map((t) => ({ url: t.url, reason: t.reason, topics: t.topics })),
      newFindings: gap.newFindings ? gap.newFindings.length : 0,
      newPoints,
      supportedAfter: after.supported,
      candidatesAfter: after.candidates,
      stillBelowThreshold: gateAdaptationNeeded(data.verdicts, run).triggered,
    };
    await emitEvent(dependencies.events, run.id, 'gate_adaptation_completed', {
      ...metadata,
      ...data.gateAdaptation,
    });
  } catch (error) {
    data.gateAdaptation = { ...base, ran: false, error: errorMessage(error) };
    await emitEvent(dependencies.events, run.id, 'gate_adaptation_failed', {
      ...metadata,
      error: errorMessage(error),
    });
  }
  return data.gateAdaptation;
}

// R6.2 critic-empty guard: a completed run must never carry
// findings without verdicts. R6 github r1 lost its verdicts to a
// duplicate-execution race and the audit fell back to raw findings
// (10 false-support — the entire R6 false-support count); snowflake
// completed with verdicts:[] from an LLM critic call. When the
// critic produces 0 verdicts while findings exist, verdicts are
// rebuilt deterministically from the findings (atomicized points +
// corpus spans, max 2 attempts) and re-audited through CLBE-SF. If
// verdicts are still empty, the run is marked degraded explicitly
// and the briefing states the audit is incomplete — findings are
// never published as final claims without a verdict.
async function ensureCriticVerdicts(dependencies, run, data, metadata) {
  if (!data || !Array.isArray(data.verdicts)) return null;
  if (data.verdicts.length) return { rebuilt: false, degraded: false };
  const findings = collectFindings(run);
  if (!findings.length) {
    data.noFindings = true;
    return { rebuilt: false, degraded: false, noFindings: true };
  }
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const derived = [];
    for (const f of findings) {
      if (!f || typeof f.claim !== 'string' || !f.claim.trim()) continue;
      for (const atom of coverage.atomicize(f.claim)) {
        if (derived.length >= 32) break;
        if (derived.some((d) => coverage.matchesClaim(d.point, atom))) continue;
        derived.push({ point: atom, support: f.sourceUrl ? [f.sourceUrl] : [] });
      }
      if (derived.length >= 32) break;
    }
    if (!derived.length) break;
    const skeleton = deterministicCriticVerdicts({ a1: { keyPoints: derived } }, run);
    if (!skeleton || !Array.isArray(skeleton.verdicts) || !skeleton.verdicts.length) break;
    data.verdicts = skeleton.verdicts;
    // eslint-disable-next-line no-await-in-loop
    await auditCriticVerdicts(dependencies, run, data);
    if (data.verdicts.length) {
      data.criticRebuilt = true;
      data.criticRebuildAttempts = attempt;
      await emitEvent(dependencies.events, run.id, 'critic_verdicts_rebuilt', {
        ...metadata,
        attempt,
        verdicts: data.verdicts.length,
        findings: findings.length,
      });
      return { rebuilt: true, degraded: false, attempts: attempt };
    }
  }
  data.auditIncomplete = true;
  run.degraded = {
    reason: 'critic-empty',
    findings: findings.length,
    at: new Date().toISOString(),
  };
  await emitEvent(dependencies.events, run.id, 'critic_empty_degraded', {
    ...metadata,
    findings: findings.length,
    reason: 'critic produced 0 verdicts after 2 rebuild attempts; findings are not published as claims',
  });
  return { rebuilt: false, degraded: true };
}

// Deterministic step data (lane-B): planner, critic skeleton, and
// formatter have deterministic cores that the LLM versions only
// re-derived at full call cost (planner output is normalized into
// this exact shape by the scheduler; critic statuses are overwritten
// by CLBE-SF; formatting is rendering). Each keeps an LLM opt-in via
// run.config.<agent>Mode='llm' or CONDUCTOR_<AGENT>_MODE=llm.
function buildDeterministicPlan(run) {
  const sources = normalizeUrls(run && run.sources);
  if (!sources.length) return null;
  const steps = sources.map((url, index) => ({
    id: `r${index + 1}`,
    agent: 'researcher',
    title: `Research ${url}`,
    dependsOn: [],
    input: {
      sourceUrl: url,
      task: 'Extract atomic, page-supported claims with verbatim evidence (coverage checklist: pricing, SLA/uptime, security/compliance, data handling, support, limits, status/incidents/maintenance, integrations/products).',
    },
  }));
  const researcherIds = steps.map((s) => s.id);
  steps.push(
    { id: 'a1', agent: 'analyst', title: 'Analyze findings', dependsOn: researcherIds, input: {} },
    { id: 'c1', agent: 'critic', title: 'Blind-check claims', dependsOn: ['a1'], input: {} },
    { id: 'w1', agent: 'writer', title: 'Write briefing', dependsOn: ['a1', 'c1'], input: {} },
    { id: 'f1', agent: 'formatter', title: 'Format briefing', dependsOn: ['w1'], input: {} },
  );
  return { steps };
}

function deterministicCriticVerdicts(inputs, run) {
  const analystOut = Object.values(inputs || {}).find((v) => v && Array.isArray(v.keyPoints));
  const points = analystOut
    ? analystOut.keyPoints.filter((kp) => kp && typeof kp.point === 'string' && kp.point.trim())
    : [];
  if (!points.length) return null;
  // Evidence spans come from the fetched corpus itself (verbatim
  // sentences sharing the point's terms), so the skeleton is grounded
  // even when researcher findings are unavailable; the audit still
  // snaps, verifies verbatim, and blind-checks every span.
  const sentences = corpusTexts(run || {})
    .flatMap((text) => text.split(/(?<=[.!?])\s+|\n+|;\s+/).map((s) => s.trim()).filter((s) => s.length >= 15));
  return {
    verdicts: points.map((kp) => ({
      point: kp.point,
      status: 'unsupported',
      reason: 'Deterministic critic skeleton; CLBE-SF blind audit assigns the final status.',
      evidenceSpans: sentences
        .map((sentence) => ({ sentence, overlap: entailment.lexicalOverlap(kp.point, sentence) }))
        .filter((entry) => entry.overlap >= 0.35)
        .sort((a, b) => b.overlap - a.overlap)
        .slice(0, 3)
        .map((entry) => entry.sentence),
    })),
  };
}

function criticOutputOf(run) {
  const steps = run && run.steps && typeof run.steps === 'object' ? run.steps : {};
  for (const state of Object.values(steps)) {
    const output = state && typeof state === 'object' ? state.output : null;
    if (output && Array.isArray(output.verdicts)) return output;
  }
  return null;
}

function renderBriefingMarkdown(writer, criticOutput) {
  const title = typeof writer.title === 'string' && writer.title.trim() ? writer.title.trim() : 'Briefing';
  const lines = [`# ${title}`, ''];
  if (typeof writer.summary === 'string' && writer.summary.trim()) lines.push(writer.summary.trim(), '');
  for (const section of Array.isArray(writer.sections) ? writer.sections : []) {
    if (!section || typeof section !== 'object') continue;
    lines.push(`## ${section.heading || 'Section'}`, '');
    if (typeof section.body === 'string' && section.body.trim()) lines.push(section.body.trim(), '');
    const citations = Array.isArray(section.citations) ? section.citations.filter(Boolean) : [];
    if (citations.length) lines.push(`Citations: ${citations.join(' · ')}`, '');
  }
  const verdicts = criticOutput && Array.isArray(criticOutput.verdicts) ? criticOutput.verdicts : [];
  // R6.2: an incomplete audit is stated plainly and unverdicted
  // findings are never rendered as claims; a run with no extracted
  // findings asserts nothing.
  if (criticOutput && criticOutput.auditIncomplete) {
    lines.push('## Audit incomplete', '');
    lines.push('The critic produced no verdicts for this run, so the claim audit did not complete. Extracted findings are withheld rather than published as claims; treat every vendor statement in this briefing as unverified and re-run the audit before relying on it.', '');
  } else if (!verdicts.length) {
    lines.push('## Claim confidence ledger', '');
    lines.push('No claims were extracted from the supplied sources, so nothing is asserted as supported. See the evidence gaps above.', '');
  }
  if (verdicts.length) {
    const stats = supportedStats(verdicts);
    lines.push('## Claim confidence ledger', '');
    lines.push(`Supported by cited evidence: ${stats.supported}/${stats.candidates} claims. Bands: supported = entailed by cited span under the fail-closed gate; partially_supported:high = near-miss (verbatim span, numeric ok, entailed signal); partially_supported:low = weak or unconfirmed.`, '');
    const gate = criticOutput.gateAdaptation;
    if (gate && gate.triggered) {
      lines.push(gate.ran
        ? `Adaptive gate: supported volume was below threshold (${gate.supportedBefore}/${gate.candidatesBefore}); one targeted re-extraction round added ${gate.newPoints || 0} points, reaching ${gate.supportedAfter}/${gate.candidatesAfter} supported.`
        : `Adaptive gate: supported volume below threshold (${gate.supportedBefore}/${gate.candidatesBefore}); re-extraction did not run (${gate.reason || gate.error || 'see run events'}). Weak claims are banded, not asserted.`, '');
    }
    lines.push('| Claim | Status | Confidence band | Overlap |', '|---|---|---|---|');
    for (const verdict of verdicts) {
      const claim = String(verdict.point || '').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
      const overlap = typeof verdict.lexicalOverlap === 'number' ? verdict.lexicalOverlap.toFixed(2) : '';
      lines.push(`| ${claim} | ${verdict.status || ''} | ${verdict.confidenceBand || ''} | ${overlap} |`);
    }
    lines.push('');
  }
  const openQuestions = Array.isArray(writer.openQuestions) ? writer.openQuestions.filter(Boolean) : [];
  if (openQuestions.length) {
    lines.push('## Open questions', '');
    for (const question of openQuestions) lines.push(`- ${question}`);
    lines.push('');
  }
  return lines.join('\n').trim() + '\n';
}

function buildDeterministicStepData(agentName, run, inputs) {
  if (agentName === 'planner' && stepMode(run, 'plannerMode', 'CONDUCTOR_PLANNER_MODE') !== 'llm') {
    return buildDeterministicPlan(run);
  }
  if (agentName === 'critic' && stepMode(run, 'criticMode', 'CONDUCTOR_CRITIC_MODE') !== 'llm') {
    return deterministicCriticVerdicts(inputs, run);
  }
  if (agentName === 'formatter' && stepMode(run, 'formatterMode', 'CONDUCTOR_FORMATTER_MODE') !== 'llm') {
    const writer = Object.values(inputs || {}).find(
      (v) => v && Array.isArray(v.sections) && typeof v.title === 'string',
    );
    if (writer) return { markdown: renderBriefingMarkdown(writer, criticOutputOf(run)) };
  }
  return null;
}

// Writer input projection (lane-B prompt trim; lane-B2 tightens the
// ledger further): the writer needs points, verdicts with bands, and
// one short evidence span — not coverage accounting, falsification
// dumps, numeric overlap, or full CLBE-SF reason strings. The
// deterministic formatter prints the full claim ledger (with overlap)
// from run state, so nothing is lost from the briefing.
function projectWriterInputs(inputs) {
  const projected = {};
  for (const [id, value] of Object.entries(inputs || {})) {
    if (value && Array.isArray(value.verdicts)) {
      projected[id] = {
        verdicts: value.verdicts.map((v) => ({
          point: v.point,
          status: v.status,
          confidenceBand: v.confidenceBand,
          evidenceSpans: (Array.isArray(v.evidenceSpans) ? v.evidenceSpans : [])
            .slice(0, 1).map((s) => String(s).slice(0, 160)),
          reason: typeof v.reason === 'string' ? v.reason.slice(0, 100) : '',
        })),
        ...(value.gateAdaptation ? { gateAdaptation: value.gateAdaptation } : {}),
      };
    } else if (value && Array.isArray(value.keyPoints)) {
      projected[id] = {
        keyPoints: value.keyPoints,
        tensions: value.tensions || [],
        gaps: value.gaps || [],
      };
    } else {
      projected[id] = value;
    }
  }
  return projected;
}

// Analyst input projection (lane-B2): findings reach the analyst as
// claim + short span + source, deduped across sources (identical /
// near-identical evidence collapses to one representative carrying
// alsoSupportedBy URLs), fragment claims dropped. The coverage-diff
// auto-add floor still runs on the FULL findings after the analyst
// returns, so projection cannot remove a represented claim.
function projectAnalystInputs(inputs) {
  const projected = {};
  const allFindings = [];
  for (const value of Object.values(inputs || {})) {
    if (value && Array.isArray(value.findings)) allFindings.push(...value.findings);
  }
  const projectedFindings = compact.projectFindingsForAnalyst(allFindings);
  let assigned = false;
  for (const [id, value] of Object.entries(inputs || {})) {
    if (value && Array.isArray(value.findings)) {
      // The deduped set rides on the first findings-bearing input;
      // sibling inputs keep their shape with empty findings so step
      // structure (and mock consumers) stay intact.
      projected[id] = { findings: assigned ? [] : projectedFindings };
      assigned = true;
    } else {
      projected[id] = value;
    }
  }
  return projected;
}

function projectCriticInputs(inputs) {
  const projected = {};
  for (const [id, value] of Object.entries(inputs || {})) {
    if (value && Array.isArray(value.keyPoints)) {
      projected[id] = { keyPoints: value.keyPoints, tensions: value.tensions || [], gaps: value.gaps || [] };
    } else {
      projected[id] = value;
    }
  }
  return projected;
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
  // Fresh execution generation (R6.2): every execution bumps
  // state._gen and captures its token. A zombie execution (scheduler
  // timeout, duplicate run execution, post-terminal straggler) holds
  // a stale token and must not write state, usage, or events — the
  // old abandoned-flag reset let a zombie revive itself when a fresh
  // execution cleared the flag on the shared state object (R6
  // github r1: late analyst completion reset the critic after the
  // run had already completed).
  state._gen = (Number.isFinite(state._gen) ? state._gen : 0) + 1;
  const generation = state._gen;
  state.abandoned = false;
  delete state.output;

  await emitEvent(dependencies.events, runId, 'step_started', {
    ...metadata,
    attempt: 1,
  });

  let lastError;

  const throwIfAbandoned = () => {
    if (state.abandoned || state._gen !== generation ||
        run.status === 'completed' || run.status === 'failed') {
      const error = new Error(`Step ${stepId} abandoned (stale execution generation)`);
      error.code = 'STEP_ABANDONED';
      throw error;
    }
  };

  for (let attempt = 1; attempt <= RETRY_DELAYS_MS.length + 1; attempt += 1) {
    throwIfAbandoned();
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
      // Resilience: if the analyst step failed or produced no key points,
      // derive atomic points directly from researcher findings so the critic
      // still audits real claims instead of an empty set.
      if (agentName === 'critic') {
        const analystOut = Object.values(inputs).find((v) => v && Array.isArray(v.keyPoints));
        if (!analystOut || !analystOut.keyPoints.length) {
          const derived = [];
          for (const f of collectFindings(run)) {
            if (!f || typeof f.claim !== 'string' || !f.claim.trim()) continue;
            for (const atom of coverage.atomicize(f.claim)) {
              if (derived.length >= 32) break;
              if (derived.some((d) => coverage.matchesClaim(d.point, atom))) continue;
              derived.push({ point: atom, support: f.sourceUrl ? [f.sourceUrl] : [] });
            }
            if (derived.length >= 32) break;
          }
          if (derived.length) {
            inputs.a1 = { keyPoints: derived, tensions: [], gaps: ['Analyst synthesis unavailable; points derived directly from researcher findings.'] };
          }
        }
      }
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

      // Lane-B input projections + deterministic step cores: writer
      // and critic prompts carry only decision-relevant fields, and
      // planner/critic-skeleton/formatter steps with a deterministic
      // core skip their LLM call entirely (opt-in via <agent>Mode=llm).
      const promptInputs = agentName === 'writer'
        ? projectWriterInputs(inputs)
        : agentName === 'critic'
          ? projectCriticInputs(inputs)
          : agentName === 'analyst'
            ? projectAnalystInputs(inputs)
            : inputs;
      // Lane-B2 researcher prompt text: conservative compaction (or a
      // decisive topic window when it genuinely shrinks the page).
      // run.corpus and span annotation keep the FULL fetched text;
      // only the model-facing copy is compacted.
      const promptToolResults = agentName === 'researcher'
        ? toolResults.map((r) => (r && typeof r.text === 'string' && r.text
          ? { ...r, text: compact.researcherPromptText(r.text) }
          : r))
        : toolResults;
      const deterministicData = buildDeterministicStepData(agentName, run, inputs);
      let response = null;
      let accounting;
      let data;
      if (deterministicData) {
        data = deterministicData;
        accounting = { usage: { promptTokens: 0, completionTokens: 0 }, costUsd: 0 };
        response = { modelUsed: 'deterministic', repaired: false };
      } else {
        const prompt = buildPrompt(agentName, {
          goal: run.goal || '',
          workflow: run.workflow,
          sources: Array.isArray(run.sources) ? run.sources : [],
          step: currentStep,
          inputs: promptInputs,
          toolResults: promptToolResults,
        });

        if (!prompt || typeof prompt.system !== 'string' || typeof prompt.user !== 'string') {
          throw new Error(`Prompt builder returned an invalid prompt for ${agentName}`);
        }

        const tools = Array.isArray(definition.tools) ? definition.tools.slice() : [];
        response = await dependencies.llm.completeStructured({
          tier: definition.tier,
          system: prompt.system,
          user: prompt.user,
          schema: definition.schema,
          tools,
          agent: agentName,
          // Round-3.1: per-call caps make stalled calls fail over to the
          // other tier instead of burning whole step budgets on hung
          // attempts (round-3 researcher timeouts under load). Researcher
          // extractions on large pages legitimately need >90s on a slow
          // upstream (r3.1b Cloudflare r1/r3 timeouts), so researcher and
          // analyst get 150s; the small planner call gets 90s.
          ...(agentName === 'planner' ? { timeoutMs: 90_000 } : {}),
          // Researcher: one transport retry max (r3.1g) — the default
          // 6-attempt retry chain multiplied 150s caps into 600s step
          // timeouts; failing fast redraws a fresh upstream account via
          // tier fallback / step retry instead.
          ...(agentName === 'researcher' ? { timeoutMs: 240_000, maxRetries: 1 } : {}),
          ...(agentName === 'analyst' ? { timeoutMs: 150_000 } : {}),
          // Lane-B2 completion cap per agent (definitions.maxTokens,
          // env-overridable). Bounds reasoning+output tokens — the
          // dominant BEFORE cost — while local/LLM repair and tier
          // fallback still guard truncated output.
          ...(agentMaxTokens(agentName, definition) ? { maxTokens: agentMaxTokens(agentName, definition) } : {}),
          context: {
            goal: run.goal || '',
            workflow: run.workflow,
            sources: Array.isArray(run.sources) ? run.sources : [],
            step: currentStep,
            inputs: promptInputs,
            toolResults: promptToolResults,
          },
          run,
        });

        throwIfAbandoned();
        accounting = recordUsage(
          run,
          response && response.usage,
          definition.tier,
          dependencies.llm,
          response,
          agentName,
        );
        data = response && hasOwn(response, 'data') ? response.data : response;
      }
      const validation = validate(definition.schema, data);

      if (!validation || validation.ok !== true) {
        throw makeValidationError(agentName, validation && validation.errors);
      }

      if (agentName === 'researcher' && data && Array.isArray(data.findings)) {
        recordCorpus(run, toolResults);
        annotateEvidenceSpans(data.findings, toolResults);
        for (const finding of data.findings) {
          if (!finding || typeof finding !== 'object') continue;
          const pageText = (run.corpus && run.corpus[finding.sourceUrl]) || '';
          const det = entailment.deterministicScore(finding.claim, finding.evidence, pageText);
          finding.entailmentScore = Number(det.score.toFixed(3));
          finding.numericOk = det.numericOk;
          const meta = run.corpusMeta && run.corpusMeta[finding.sourceUrl];
          if (meta) {
            finding.sourceCapturedAt = meta.capturedAt;
            finding.sourceSha256Short = meta.sha256Short;
            finding.sourceFreshness = freshness.freshnessOf(meta.capturedAt);
          }
        }
        // Dedupe near-identical findings and cap per source (8, r3.1f:
        // shorter generations complete reliably; gap-research extracts
        // more when coverage is thin).
        const deduped = [];
        const maxFindings = workflowLimits(run).maxFindingsPerSource || 8;
        for (const finding of data.findings) {
          if (!finding || typeof finding.claim !== 'string' || !finding.claim.trim()) continue;
          if (deduped.some((f) => coverage.matchesClaim(finding.claim, f.claim) || coverage.matchesClaim(f.claim, finding.claim))) continue;
          deduped.push(finding);
          if (deduped.length >= maxFindings) break;
        }
        data.findings = deduped;
      }

      if (agentName === 'analyst' && data && Array.isArray(data.keyPoints)) {
        // Coverage-diff: no finding may vanish silently. Unrepresented
        // findings become atomic keyPoints (critic/CLBE-SF still decides
        // their support status, so precision is unaffected).
        let diff = coverage.coverageDiff(collectFindings(run), data.keyPoints);
        data.keyPoints = diff.keyPoints;
        // Gap-research pass: thin topics / empty sources trigger targeted
        // re-extraction, then coverage-diff merges the new findings.
        const gap = await runGapResearch(dependencies, run, data, metadata);
        throwIfAbandoned();
        if (gap.newFindings.length) {
          diff = coverage.coverageDiff(collectFindings(run), data.keyPoints);
          data.keyPoints = diff.keyPoints;
        }
        const tc = coverage.topicCoverage(collectFindings(run), data.keyPoints);
        data.coverage = {
          findingsTotal: diff.findingsTotal,
          represented: diff.represented,
          autoAdded: diff.autoAdded.length,
          gapResearch: {
            ran: gap.ran,
            targets: gap.targets.map((t) => ({ url: t.url, reason: t.reason, topics: t.topics })),
            newFindings: gap.newFindings.length,
            thinTopicsBefore: gap.thinTopicsBefore,
          },
          topics: tc.topics,
          thinTopics: tc.thinTopics,
        };
        run.coverage = data.coverage;
        const thinLines = tc.thinTopics.map((id) => {
          const label = (coverage.TOPICS.find((t) => t.id === id) || {}).label || id;
          return `No represented claim for topic: ${label}.`;
        });
        const existingGaps = Array.isArray(data.gaps) ? data.gaps : [];
        data.gaps = [...new Set([...existingGaps, ...thinLines])].slice(0, 8);
      }

      if (agentName === 'critic' && data && Array.isArray(data.verdicts)) {
        await auditCriticVerdicts(dependencies, run, data);
        // Adaptive anti-silence gate: below-threshold supported volume
        // triggers one targeted re-extraction round + re-audit.
        await runGateAdaptation(dependencies, run, data, metadata);
        // R6.2: never complete with findings but no verdicts — rebuild
        // verdicts from findings, or mark the run degraded explicitly.
        await ensureCriticVerdicts(dependencies, run, data, metadata);
        if (data.auditIncomplete) {
          // Re-run the gate bookkeeping so the briefing's adaptive
          // gate note reflects the final (empty) verdict set.
          data.gateAdaptation = data.gateAdaptation || { triggered: false, supported: 0, candidates: 0 };
        }
      }

      // R6.2: a stale generation (timeout zombie / duplicate
      // execution / post-terminal straggler) writes nothing.
      throwIfAbandoned();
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
      // Zombie execution after a scheduler timeout: write nothing, emit
      // nothing — the scheduler already recorded the timeout failure.
      if (state.abandoned || (error && error.code === 'STEP_ABANDONED')) throw error;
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
  _internals: {
    researcherUrls, runGapResearch, collectFindings, auditCriticVerdicts, entailmentKey, expandMatrixSpan,
    buildDeterministicPlan, deterministicCriticVerdicts, renderBriefingMarkdown,
    gateAdaptationNeeded, emptySupportedTopics, runGateAdaptation,
    projectWriterInputs, projectCriticInputs, projectAnalystInputs, agentMaxTokens,
    resolveEntailmentCache, supportedStats, ensureCriticVerdicts, blindBatchMaxTokens,
  },
};
