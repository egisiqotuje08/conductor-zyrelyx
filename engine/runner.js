'use strict';

const definitions = require('../agents/definitions');
const prompts = require('../agents/prompts');
const fetchUrlModule = require('../tools/fetch_url');
const structured = require('../llm/structured');
const routerModule = require('../llm/router');
const entailment = require('./entailment');
const coverage = require('./coverage');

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
  for (const result of Array.isArray(toolResults) ? toolResults : []) {
    if (!result || typeof result.text !== 'string' || !result.text) continue;
    const text = result.text.slice(0, 30000);
    for (const key of [result.url, result.finalUrl]) {
      if (typeof key === 'string' && key) run.corpus[key] = text;
    }
  }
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

const BLIND_BATCH_SIZE = 8;
const BLIND_BATCH_CONCURRENCY = 6;
const crypto = require('node:crypto');
function entailmentKey(claim, evidence) {
  return crypto.createHash('sha256').update(String(claim || '')).update('\n').update(String(evidence || '')).digest('hex');
}

async function auditCriticVerdicts(dependencies, run, data) {
  if (!data || !Array.isArray(data.verdicts) || !data.verdicts.length) return;
  const findings = collectFindings(run);
  const texts = corpusTexts(run);
  const llm = dependencies.llm;
  const blindEnabled = llm && typeof llm.completeStructured === 'function' && llm.mock !== true;
  const pageText = texts.join('\n');

  const blindContext = { goal: '', workflow: run.workflow, sources: [], step: null, inputs: {}, toolResults: [] };
  const verifyBlindSingle = async (claim, evidence) => {
    const prompt = entailment.blindEntailmentPrompt(claim, evidence);
    const response = await llm.completeStructured({
      tier: 'fast',
      system: prompt.system,
      user: prompt.user,
      schema: entailment.BLIND_SCHEMA,
      tools: [],
      agent: 'critic',
      context: blindContext,
      run,
    });
    const blind = response && hasOwn(response, 'data') ? response.data : response;
    return blind && typeof blind.label === 'string' ? blind : null;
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
    prepared.push({
      verdict,
      snappedSpans,
      cleanedSpans,
      evidence: snappedSpans.join('\n'),
      blindEvidence: cleanedSpans.join('\n'),
      deterministic: entailment.deterministicScore(verdict.point, cleanedSpans.join('\n'), pageText, { spanEvidence: snappedSpans.join('\n') }),
      falsifications: entailment.falsificationCandidates(verdict.point, texts),
      blind: null,
    });
  }

  if (blindEnabled) {
    // r4 latency: bounded-concurrency pool (no chunk barrier: a slow
    // batch never blocks queued batches) + per-phase entailment cache
    // keyed by sha256(claim + evidence). Identical pairs inside one
    // phase share one verifier slot, so duplicate claims cost one
    // judgment and always receive the identical label. The batch and
    // confirm phases use SEPARATE caches and fresh calls: confirm
    // independence (dual-check gate) is never served from the batch
    // cache. Labels remain span-only per pair; pooling/caching is
    // transport, not semantics.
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
    const runBlindPhase = async (targets, assign) => {
      const cache = new Map(); // key -> Promise<label|null>
      const unique = [];
      const seen = new Set();
      for (const p of targets) {
        const key = entailmentKey(p.verdict.point, p.blindEvidence || p.evidence);
        p._phaseKey = key;
        if (!seen.has(key)) { seen.add(key); unique.push(p); }
      }
      const batches = [];
      for (let i = 0; i < unique.length; i += BLIND_BATCH_SIZE) {
        batches.push(unique.slice(i, i + BLIND_BATCH_SIZE));
      }
      const singleCached = (p) => {
        if (!cache.has(p._phaseKey)) {
          cache.set(p._phaseKey, (async () => {
            try { return await verifyBlindSingle(p.verdict.point, p.blindEvidence || p.evidence); }
            catch { return null; }
          })());
        }
        return cache.get(p._phaseKey);
      };
      await runPool(batches, BLIND_BATCH_CONCURRENCY, async (batch) => {
        let labels = null;
        try {
          const prompt = entailment.blindBatchPrompt(
            batch.map((p) => ({ claim: p.verdict.point, evidence: p.blindEvidence || p.evidence })),
          );
          const response = await llm.completeStructured({
            tier: 'fast',
            system: prompt.system,
            user: prompt.user,
            schema: entailment.BATCH_BLIND_SCHEMA,
            tools: [],
            agent: 'critic',
            context: blindContext,
            run,
          });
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
            cache.set(p._phaseKey, Promise.resolve(batched));
            return;
          }
          await singleCached(p);
        });
      });
      for (const p of targets) {
        const label = cache.has(p._phaseKey) ? await cache.get(p._phaseKey) : null;
        assign(p, label && typeof label.label === 'string' ? { ...label } : null);
        delete p._phaseKey;
      }
    };

    await runBlindPhase(prepared.filter((p) => p.evidence), (p, label) => { p.blind = label; });

    // Round-3.1 confirm-blind + r3.2 fail-closed gate: every batched
    // 'entailed' gets a FRESH independent confirmation phase (own
    // cache, own calls); supported requires both phases to agree.
    const toConfirm = prepared.filter((p) => p.blind && p.blind.label === 'entailed');
    await runBlindPhase(toConfirm, (p, label) => { p.blindConfirm = label; });
  }

  for (const p of prepared) {
    const combined = entailment.combineVerdict({
      deterministic: p.deterministic,
      blind: p.blind,
      blindConfirm: p.blindConfirm || null,
      falsifications: p.falsifications,
      isFragment: coverage.isFragmentClaim(p.verdict.point),
    });
    p.verdict.status = combined.status;
    p.verdict.entailmentScore = Number(combined.score.toFixed(3));
    p.verdict.spanMatch = p.deterministic.spanMatch;
    p.verdict.blindLabel = p.blind ? p.blind.label : null;
    p.verdict.blindConfirm = p.blindConfirm ? p.blindConfirm.label : null;
    p.verdict.lexicalOverlap = Number(p.deterministic.overlap.toFixed(3));
    p.verdict.falsifications = p.falsifications;
    p.verdict.evidenceSpans = p.cleanedSpans || p.snappedSpans;
    const auditNote = combined.reasons.length ? ` [CLBE-SF: ${combined.reasons.join(' ')}]` : '';
    p.verdict.reason = `${p.verdict.reason || ''}${auditNote}`.trim();
  }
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

async function runGapResearch(dependencies, run, analystData, metadata) {
  const findings = collectFindings(run);
  const before = coverage.topicCoverage(findings, analystData.keyPoints);
  const targets = coverage.gapTargets({
    sources: Array.isArray(run.sources) ? run.sources : [],
    findings,
    corpus: run.corpus || {},
    thinTopics: before.thinTopics,
  }).slice(0, MAX_GAP_TARGETS);

  if (!targets.length) {
    return { ran: false, targets: [], newFindings: [], thinTopicsBefore: before.thinTopics };
  }

  await emitEvent(dependencies.events, run.id, 'gap_research_started', {
    ...metadata,
    targets: targets.map((t) => ({ url: t.url, reason: t.reason, topics: t.topics })),
    thinTopics: before.thinTopics,
  });

  const newFindings = [];
  // Gap targets run at most 2 concurrently (r3.1e): three parallel
  // extractions saturate upstream rotation and stall together.
  const runTarget = async (target, index) => {
    let stepId = `gr${index + 1}`;
    let suffix = 1;
    while (run.steps && hasOwn(run.steps, stepId)) {
      suffix += 1;
      stepId = `gr${index + 1}-${suffix}`;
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

    try {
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

      const existingClaims = findings
        .filter((f) => f && f.sourceUrl === target.url)
        .map((f) => f.claim);
      const topicLabels = (target.topics && target.topics.length ? target.topics : before.thinTopics)
        .map((id) => (coverage.TOPICS.find((t) => t.id === id) || {}).label || id)
        .join(', ');
      const gapStep = {
        id: stepId,
        agent: 'researcher',
        title: gapMeta.title,
        dependsOn: [],
        input: {
          sourceUrl: target.url,
          task: [
            `Gap-research pass: the first research pass left these diligence topics thin or empty: ${topicLabels || 'coverage checklist topics'}.`,
            'Re-read ONLY this page and extract every concrete atomic fact for those topics, plus any checklist fact (pricing, SLA/uptime, security/compliance, data handling, support, limits, status/incidents/maintenance, integrations/products) not already listed.',
            existingClaims.length
              ? `Already extracted from this source (do not repeat): ${existingClaims.join(' | ')}`
              : 'No findings were extracted from this source in the first pass.',
          ].join(' '),
        },
      };
      const prompt = buildPrompt('researcher', {
        goal: run.goal || '',
        workflow: run.workflow,
        sources: Array.isArray(run.sources) ? run.sources : [],
        step: gapStep,
        inputs: {},
        toolResults,
      });
      const definition = AGENTS.researcher;
      // Round-3.1: hard 420s race per gap target (r3.1d). Round-3 gap calls hung
      // past the analyst budget under load (analyst timeouts at 600s
      // with gap_research_failed only after full retry exhaustion);
      // the race records the failure and lets the analyst proceed.
      let gapTimer;
      const response = await Promise.race([
        dependencies.llm.completeStructured({
        // r4 latency: gap extraction is a bounded re-read of one
        // page; fast tier halves its wall time. Findings still pass
        // deterministic span verification + CLBE-SF downstream.
        tier: 'fast',
        system: prompt.system,
        user: prompt.user,
        schema: definition.schema,
        tools: [],
        agent: 'researcher',
        timeoutMs: 240_000,
        maxRetries: 1,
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
      recordUsage(run, response && response.usage, definition.tier, dependencies.llm, response);
      const data = response && hasOwn(response, 'data') ? response.data : response;
      const validation = validate(definition.schema, data);
      if (!validation || validation.ok !== true) {
        throw makeValidationError('researcher', validation && validation.errors);
      }

      annotateEvidenceSpans(data.findings, toolResults);
      for (const finding of data.findings) {
        if (!finding || typeof finding !== 'object') continue;
        const pageText = (run.corpus && run.corpus[finding.sourceUrl]) || text;
        const det = entailment.deterministicScore(finding.claim, finding.evidence, pageText);
        finding.entailmentScore = Number(det.score.toFixed(3));
        finding.numericOk = det.numericOk;
      }
      const fresh = data.findings.filter((finding) => {
        if (!finding || typeof finding.claim !== 'string' || !finding.claim.trim()) return false;
        return !findings.some(
          (f) => coverage.matchesClaim(finding.claim, f.claim) || coverage.matchesClaim(f.claim, finding.claim),
        );
      });

      state.status = 'completed';
      state.fetchedAt = new Date().toISOString();
      state.corpusReused = Boolean(run.corpus && run.corpus[target.url]);
      state.output = { findings: fresh, gapTopics: target.topics || [], sourceUrl: target.url };
      state.error = null;
      state.finishedAt = new Date().toISOString();
      newFindings.push(...fresh);
      await emitEvent(dependencies.events, run.id, 'step_completed', {
        ...gapMeta,
        output: state.output,
        gapPass: true,
        attempts: 1,
      });
      await emitEvent(dependencies.events, run.id, 'gap_research_completed', {
        ...gapMeta,
        url: target.url,
        newFindings: fresh.length,
      });
    } catch (error) {
      state.status = 'failed';
      state.error = errorMessage(error);
      state.finishedAt = new Date().toISOString();
      await emitEvent(dependencies.events, run.id, 'gap_research_failed', {
        ...gapMeta,
        url: target.url,
        error: errorMessage(error),
      });
    }
  };
  for (let i = 0; i < targets.length; i += 2) {
    // eslint-disable-next-line no-await-in-loop
    await Promise.all(targets.slice(i, i + 2).map((target, j) => runTarget(target, i + j)));
  }

  return { ran: true, targets, newFindings, thinTopicsBefore: before.thinTopics };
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
  // Fresh execution generation: the scheduler sets state.abandoned=true
  // when this step times out; from then on this (zombie) execution must
  // not write state, usage, or events — downstream steps already moved on.
  state.abandoned = false;
  delete state.output;

  await emitEvent(dependencies.events, runId, 'step_started', {
    ...metadata,
    attempt: 1,
  });

  let lastError;

  const throwIfAbandoned = () => {
    if (state.abandoned) {
      const error = new Error(`Step ${stepId} abandoned after scheduler timeout`);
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

      throwIfAbandoned();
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
        recordCorpus(run, toolResults);
        annotateEvidenceSpans(data.findings, toolResults);
        for (const finding of data.findings) {
          if (!finding || typeof finding !== 'object') continue;
          const pageText = (run.corpus && run.corpus[finding.sourceUrl]) || '';
          const det = entailment.deterministicScore(finding.claim, finding.evidence, pageText);
          finding.entailmentScore = Number(det.score.toFixed(3));
          finding.numericOk = det.numericOk;
        }
        // Dedupe near-identical findings and cap per source (8, r3.1f:
        // shorter generations complete reliably; gap-research extracts
        // more when coverage is thin).
        const deduped = [];
        for (const finding of data.findings) {
          if (!finding || typeof finding.claim !== 'string' || !finding.claim.trim()) continue;
          if (deduped.some((f) => coverage.matchesClaim(finding.claim, f.claim) || coverage.matchesClaim(f.claim, finding.claim))) continue;
          deduped.push(finding);
          if (deduped.length >= 8) break;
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
  _internals: { researcherUrls, runGapResearch, collectFindings, auditCriticVerdicts, entailmentKey, expandMatrixSpan },
};
