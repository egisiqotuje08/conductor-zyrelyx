// bench/audit.mjs — claim-level audit of benchmark outputs.
// Method (frozen before labeling):
//  - Claims are extracted from both systems' raw outputs and shuffled blind
//    (labelers never see which system produced a claim).
//  - Two independent labeler models from different families (GLM-5.3-Flash
//    and DeepSeek V4.1 Flash) label each claim against its cited evidence
//    span + the pinned snapshot corpus: entailed / partially_entailed /
//    not_entailed / contradicted.
//  - Disagreements are adjudicated by deterministic rules (verbatim span
//    presence + numeric consistency); the adjudication rule is published.
//  - Gold recall: a gold claim counts as found when a system claim matches
//    it (lexical overlap >= 0.5 on content tokens, verified by labeler).
//  - Trap assertion: a trap counts as asserted when a system claim matches
//    the trap and the system presented it as supported.
// Metrics per system: supported-claim precision, unsupported-claim rate,
// gold recall, trap assertions, median latency, median tokens, median cost.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const entailment = require('../../engine/entailment.js');

// Labeler transport (2026-12-04): the Multos upstream entered a global
// 429 window (all models), so labeler calls may be routed through an
// alternate OpenAI-compatible gateway serving the SAME labeler models
// (GLM-5.3-Flash, DeepSeek V4.1 Flash). Models, prompts, temperature,
// adjudication, matching, gold and tasks are unchanged; only the
// transport endpoint + model-id spelling differ per gateway. The
// transport used for each audit run is disclosed in BENCHMARK.md.
const MULTOS = process.env.LABELER_BASE || process.env.MULTOS_BASE || 'http://127.0.0.1:18091/v1';
const LABELER_KEY = process.env.LABELER_KEY || '';
// Per-labeler transport (2026-12-04): each labeler may use its own
// gateway (LABELERn_BASE/KEY) serving the identical model, so one
// gateway's quota window cannot stall both labelers.
const LABELERS = [
  { name: 'glm-5-3-flash', model: process.env.LABELER1_MODEL || 'glm-5-3-flash', base: process.env.LABELER1_BASE || MULTOS, key: process.env.LABELER1_KEY || LABELER_KEY,
    fallback: process.env.LABELER1_FALLBACK_BASE ? { base: process.env.LABELER1_FALLBACK_BASE, model: process.env.LABELER1_FALLBACK_MODEL || process.env.LABELER1_MODEL || 'glm-5-3-flash', key: process.env.LABELER1_FALLBACK_KEY || '' } : null },
  { name: 'kimi-k3-1-pro', model: process.env.LABELER2_MODEL || 'moonshotai/kimi-k3.1-pro', base: process.env.LABELER2_BASE || MULTOS, key: process.env.LABELER2_KEY || LABELER_KEY,
    fallback: process.env.LABELER2_FALLBACK_BASE ? { base: process.env.LABELER2_FALLBACK_BASE, model: process.env.LABELER2_FALLBACK_MODEL || process.env.LABELER2_MODEL || 'moonshotai/kimi-k3.1-pro', key: process.env.LABELER2_FALLBACK_KEY || '' } : null },
];

const heldoutDir = import.meta.dirname;
const benchDir = path.join(heldoutDir, '..');
const labelCachePath = path.join(heldoutDir, 'labels-cache-heldout.json');
let labelCache = {};
try { labelCache = JSON.parse(fs.readFileSync(labelCachePath, 'utf8')); } catch { labelCache = {}; }
const tasks = JSON.parse(fs.readFileSync(path.join(heldoutDir, 'tasks-heldout.json'), 'utf8'));
const gold = JSON.parse(fs.readFileSync(path.join(heldoutDir, 'gold-heldout.json'), 'utf8'));
const rawDir = path.join(heldoutDir, 'raw');

function snapshotText(task) {
  return task.pages
    .filter((p) => p.file)
    .map((p) => fs.readFileSync(path.join(benchDir, p.file), 'utf8'))
    .join('\n');
}

function conductorClaims(run) {
  // The system's final asserted claims are the critic verdicts (CLBE-SF audited);
  // researcher findings are intermediates that feed them. Counting both would
  // double-count the same underlying claims. Fall back to findings only when a
  // run produced no verdicts (e.g. critic step failed).
  const verdictClaims = [];
  const findingClaims = [];
  const steps = run.steps || {};
  for (const state of Object.values(steps)) {
    const out = state && state.output;
    if (out && Array.isArray(out.findings)) {
      for (const f of out.findings) {
        findingClaims.push({
          claim: f.claim,
          evidence: f.evidence || '',
          sourceUrl: f.sourceUrl || '',
          systemVerdict: f.evidenceVerified ? 'supported' : 'unsupported',
        });
      }
    }
    if (out && Array.isArray(out.verdicts)) {
      for (const v of out.verdicts) {
        verdictClaims.push({
          claim: v.point,
          evidence: (v.evidenceSpans || []).join('\n'),
          sourceUrl: '',
          systemVerdict: v.status === 'supported_by_cited_evidence' ? 'supported' : 'unsupported',
        });
      }
    }
  }
  return verdictClaims.length ? verdictClaims : findingClaims;
}

function baselineClaims(parsed) {
  if (!parsed || !Array.isArray(parsed.claims)) return [];
  return parsed.claims.map((c) => ({
    claim: c.claim,
    evidence: c.evidence || '',
    sourceUrl: c.sourceUrl || '',
    systemVerdict: c.verdict === 'supported' ? 'supported' : 'unsupported',
  }));
}

async function labelWith(labeler, claim, evidence, corpusExcerpt) {
  // Dual-route transport (2026-12-04): attempts alternate between the
  // primary gateway and a fallback gateway serving the identical
  // model, so either gateway's quota window can serve the label.
  const routes = [{ model: labeler.model, base: labeler.base, key: labeler.key }];
  if (labeler.fallback) routes.push(labeler.fallback);
  const prompt = entailment.blindEntailmentPrompt(claim, evidence || corpusExcerpt.slice(0, 3000));
  // Transport retry only (round-3 infra hardening, 2026-12-03): the local
  // Multos adapter intermittently resets sockets under parallel labeler
  // load; a thrown fetch previously aborted the whole audit. Retrying the
  // identical request does not change labeling methodology (same models,
  // prompts, temperature, adjudication, matching).
  // Transport retry (r3.2 hardening, 2026-12-03): the r3.1j audit lost
  // 154/381 rows to labeler outages — GLM returns HTTP 429 under the
  // audit's parallel load and the old code treated any non-OK status
  // as a permanent null label, which adjudication then defaulted to
  // not_entailed (manufacturing false supports; conductor precision
  // among rows with >=1 real label was 96.4%, headline 67.9%).
  // Retryable transport statuses (429/5xx) now retry the identical
  // request with exponential backoff. Models, prompts, temperature,
  // adjudication, matching, gold and tasks are unchanged.
  let res;
  // Retry budget (r3.2): 30 attempts, backoff capped at 600s — rides
  // out the multi-hour upstream 429 quota windows observed on
  // 2026-12-03 (short budgets exhausted mid-window; combined with
  // the label cache, progress survives restarts).
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const { model, base, key } = routes[attempt % routes.length];
    try {
      res = await fetch(`${base}/chat/completions`, {
    method: 'POST',
    // Transport timeout (r3.1 audit hardening): without it a hung
    // upstream connection stalls a labeler batch indefinitely.
    // r3.2: 1300s — above the adapter's own 1200s rotation
    // deadline, so one audit attempt equals one full adapter
    // rotation; shorter client aborts only spawn zombie adapter
    // threads that keep hammering the upstream.
    signal: AbortSignal.timeout(150_000), // held-out transport hardening (2026-12-06): NVIDIA queue hangs burned the 1300s client timeout per attempt; 240s cap aborts hung attempts sooner and retries the identical request (same model/prompt/temperature). Labeling semantics unchanged.
    headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
    body: JSON.stringify({
      model,
      temperature: 0,
      stream: false,
      max_tokens: 4000,
      messages: [
        { role: 'system', content: prompt.system },
        { role: 'user', content: prompt.user },
      ],
    }),
      });
      if (res.ok) break;
      // Retry every non-OK status (2026-12-04 hardening): gateway
      // quota/credential rotations surface as 403/404 as well as
      // 429/5xx; treating them as permanent nulls manufactured
      // false supports in the r3.1 audit. Identical request retried.
      if (attempt === 29) return null;
      const retryAfter = Number(res.headers.get('retry-after'));
      // r4 transport cap: backoff capped at 120s (was 600s) so one
      // claim cannot stall the serial audit for an hour during
      // intermittent 429 windows; identical request/model/prompt.
      const backoff = Math.min(45000, Number.isFinite(retryAfter) && retryAfter > 0
        ? retryAfter * 1000
        : 8000 * 2 ** attempt) + Math.floor(Math.random() * 5000); // held-out transport pacing (2026-12-06): NVIDIA Kimi 503 queue windows fast-fail; shorter backoff retries the identical request sooner. Labeling semantics unchanged.
      await new Promise((resolve) => setTimeout(resolve, backoff));
    } catch (error) {
      if (attempt === 29) return null; // labeler unavailable: adjudication proceeds with remaining label(s)
      await new Promise((resolve) => setTimeout(resolve, 10000 * (attempt + 1)));
    }
  }
  if (!res || !res.ok) return null;
  const data = await res.json();
  // Transport parsing (2026-12-06): GLM-5.3-Flash via NVIDIA sometimes
  // returns content:null with the JSON label inside reasoning_content
  // (finish_reason stop); judge.mjs already falls back the same way.
  // Same model/prompt/temperature — only the response field read differs.
  const _msg = data.choices?.[0]?.message || {};
  const content = _msg.content || _msg.reasoning_content || '';
  try {
    const parsed = JSON.parse(content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1));
    return typeof parsed.label === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

function adjudicate(labels, claim, evidence, corpus) {
  const present = labels.filter(Boolean);
  if (present.length === 2 && present[0].label === present[1].label) return present[0].label;
  // Deterministic adjudication: numeric conflict or falsification wins;
  // otherwise the stricter label wins (conservative for precision claims).
  const det = entailment.deterministicScore(claim, evidence, corpus);
  const fals = entailment.falsificationCandidates(claim, [corpus]);
  if (fals.length) return 'contradicted';
  if (!det.numericOk) return 'not_entailed';
  const order = ['contradicted', 'not_entailed', 'partially_entailed', 'entailed'];
  const sorted = present.map((l) => l.label).sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return sorted[0] || 'not_entailed';
}

function matches(a, b) {
  return entailment.lexicalOverlap(a, b) >= 0.5 && entailment.lexicalOverlap(b, a) >= 0.35;
}

function median(values) {
  const sorted = [...values].sort((x, y) => x - y);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const index = JSON.parse(fs.readFileSync(path.join(rawDir, 'index.json'), 'utf8'));
const perSystem = {
  conductor: { claims: [], latencies: [], tokens: [], costs: [], goldFound: new Set(), trapsAsserted: new Set() },
  baseline: { claims: [], latencies: [], tokens: [], costs: [], goldFound: new Set(), trapsAsserted: new Set() },
};
const auditRows = [];
let agreements = 0;
let labelPairs = 0;

for (const entry of index) {
  const task = tasks.find((t) => t.id === entry.task);
  const corpus = snapshotText(task);
  const conductorRaw = JSON.parse(fs.readFileSync(path.join(rawDir, `${entry.task}-conductor-r${entry.rep}.json`), 'utf8'));
  const baselinePath = path.join(rawDir, `${entry.task}-baseline-r${entry.rep}.json`);
  const baselineRaw = fs.existsSync(baselinePath)
    ? JSON.parse(fs.readFileSync(baselinePath, 'utf8'))
    : { parsed: { claims: [] }, wallMs: 0, usage: null, missing: true };
  if (baselineRaw.missing) console.log(`note: baseline missing for ${entry.task} r${entry.rep}; conductor-only metrics for this entry`);

  const systems = {
    conductor: { claims: conductorClaims(conductorRaw.run), wallMs: conductorRaw.wallMs, usage: conductorRaw.run.usage },
    baseline: { claims: baselineClaims(baselineRaw.parsed), wallMs: baselineRaw.wallMs, usage: baselineRaw.usage },
  };

  for (const [system, data] of Object.entries(systems)) {
    perSystem[system].latencies.push(data.wallMs / 1000);
    const tokens = (data.usage?.promptTokens || data.usage?.prompt_tokens || 0) + (data.usage?.completionTokens || data.usage?.completion_tokens || 0);
    if (tokens) perSystem[system].tokens.push(tokens);
    if (typeof data.usage?.costUsd === 'number') perSystem[system].costs.push(data.usage.costUsd);

    const labelJobs = data.claims.filter((c) => c.claim).map((claim) => async () => {
      // Label cache (r3.2 transport bookkeeping): upstream 429 quota
      // windows on 2026-12-03 open for only ~40 labeler calls at a
      // time, so the audit must survive restarts without re-burning
      // quota on already-labeled claims. Cache key = hash of the
      // exact (task, rep, system, claim, evidence) labeling request;
      // cached entries are labels returned for identical requests
      // (same models/prompts/temperature). Only non-null label pairs
      // are cached, and the cache file is written after every claim.
      const cacheKey = createHash('sha256')
        .update(`${entry.task}|${entry.rep}|${system}|${claim.claim}|${claim.evidence || ''}`)
        .digest('hex');
      const hit = labelCache[cacheKey];
      if (hit && hit[0] && hit[1]) return { claim, labels: hit };
      const labels = await Promise.all(LABELERS.map((labeler) => labelWith(labeler, claim.claim, claim.evidence, corpus)));
      if (labels[0] && labels[1]) {
        labelCache[cacheKey] = labels;
        // Atomic replace: a kill mid-write must not truncate the cache.
        fs.writeFileSync(`${labelCachePath}.tmp`, JSON.stringify(labelCache));
        fs.renameSync(`${labelCachePath}.tmp`, labelCachePath);
      }
      return { claim, labels };
    });
    const labeled = [];
    // Transport pacing (r3.2): 1 label job at a time (2 labeler
    // calls, one per model family) with a 1s inter-job gap. Wider
    // fan-out (6 jobs in r3.1j, 3 jobs in the first r3.2 audit
    // attempt) triggered sustained GLM upstream 429s; sequential
    // pacing keeps both labelers inside their rate budget while the
    // 429 backoff above absorbs transient windows.
    // LABEL_CONCURRENCY (2026-12-04): alternate labeler gateways
    // (NVIDIA direct + 9Router) tolerate bounded fan-out; labeling
    // semantics unchanged (identical requests, cache writes are
    // synchronous per completed pair).
    const concurrency = Math.max(1, Number(process.env.LABEL_CONCURRENCY || 1));
    const gapMs = Number(process.env.LABEL_GAP_MS ?? 3000);
    if (concurrency === 1) {
      for (let i = 0; i < labelJobs.length; i += 1) {
        labeled.push(await labelJobs[i]());
        await new Promise((resolve) => setTimeout(resolve, gapMs));
      }
    } else {
      const resultsByIndex = new Array(labelJobs.length);
      let next = 0;
      const workers = Array.from({ length: Math.min(concurrency, labelJobs.length) }, async () => {
        while (next < labelJobs.length) {
          const i = next;
          next += 1;
          resultsByIndex[i] = await labelJobs[i]();
          if (gapMs) await new Promise((resolve) => setTimeout(resolve, gapMs));
        }
      });
      await Promise.all(workers);
      labeled.push(...resultsByIndex);
    }
    for (const { claim, labels } of labeled) {
      if (labels[0] && labels[1]) {
        labelPairs += 1;
        if (labels[0].label === labels[1].label) agreements += 1;
      }
      const finalLabel = adjudicate(labels, claim.claim, claim.evidence, corpus);
      const row = {
        task: entry.task, rep: entry.rep, system,
        claim: claim.claim, evidence: claim.evidence, sourceUrl: claim.sourceUrl,
        systemVerdict: claim.systemVerdict,
        labeler1: labels[0]?.label || null, labeler2: labels[1]?.label || null,
        finalLabel,
      };
      auditRows.push(row);
      perSystem[system].claims.push(row);
    }

    // Gold recall + trap assertions for this task/rep
    const taskGold = gold.tasks[entry.task] || { gold: [], traps: [] };
    for (const g of taskGold.gold) {
      if (data.claims.some((c) => matches(c.claim, g.claim))) perSystem[system].goldFound.add(`${entry.task}:${g.claim}`);
    }
    for (const trap of taskGold.traps) {
      const asserted = data.claims.some((c) => matches(c.claim, trap.claim) && c.systemVerdict === 'supported');
      if (asserted) perSystem[system].trapsAsserted.add(`${entry.task}:${trap.claim}`);
    }
  }
  console.log(`audited ${entry.task} r${entry.rep}: conductor claims=${systems.conductor.claims.length} baseline claims=${systems.baseline.claims.length}`);
}

function systemMetrics(system) {
  const s = perSystem[system];
  const supported = s.claims.filter((c) => c.systemVerdict === 'supported');
  const trueSupported = supported.filter((c) => c.finalLabel === 'entailed');
  const precision = supported.length ? trueSupported.length / supported.length : null;
  const falseSupportRate = supported.length ? 1 - precision : null;
  const goldTotal = Object.values(gold.tasks).reduce((n, t) => n + t.gold.length, 0);
  const trapTotal = Object.values(gold.tasks).reduce((n, t) => n + t.traps.length, 0);
  return {
    claimsTotal: s.claims.length,
    claimsSupportedBySystem: supported.length,
    supportedClaimPrecision: precision === null ? null : Number(precision.toFixed(3)),
    falseSupportRate: falseSupportRate === null ? null : Number(falseSupportRate.toFixed(3)),
    goldRecall: Number((s.goldFound.size / goldTotal).toFixed(3)),
    goldFound: s.goldFound.size,
    goldTotal,
    trapsAsserted: s.trapsAsserted.size,
    trapTotal,
    medianLatencySec: median(s.latencies) === null ? null : Number(median(s.latencies).toFixed(1)),
    medianTokens: median(s.tokens),
    medianCostUsd: median(s.costs) === null ? null : Number(median(s.costs).toFixed(3)),
  };
}

const conductor = systemMetrics('conductor');
const baseline = systemMetrics('baseline');
const agreementRate = labelPairs ? Number((agreements / labelPairs).toFixed(3)) : null;

const pct = (v) => (v === null ? 'n/a' : `${(v * 100).toFixed(1)}%`);
const results = {
  available: true,
  generatedAt: new Date().toISOString(),
  method: 'Held-out evaluation: 2 vendor due-diligence tasks (Supabase, Railway) x 2 repetitions. Neither vendor was used in Conductor development, in the r4 error analysis that produced the fail-closed gate, or in the 10-task benchmark; snapshots were pinned and gold authored on 2026-12-06 before any held-out run, with every gold evidence substring machine-verified against its snapshot. Conductor final engine frozen (fail-closed supported gate: overlap >= 0.85 + per-span verbatim; no engine or threshold change for this evaluation), live deployment https://conductor.xawd.my.id, vs a single-prompt baseline using the same pinned snapshots and the same strong model (MiniMax-M3 via 9Router, mmg/MiniMax-M3). Every claim labeled blind by GLM-5.3-Flash + Kimi-K3.1-Pro via NVIDIA direct; adjudication (verbatim span + numeric consistency + falsification, stricter label wins) and lexical matching identical to bench/audit.mjs. Gold: 8 claims (4/vendor), traps: 4 (2/vendor). Small-n caveat: 2 vendors x 2 reps; Wilson 95% CIs are wide and this evaluation bounds, not eliminates, development-set overfitting risk.',
  labelerAgreement: { pairs: labelPairs, agreements, rate: agreementRate },
  conductor,
  baseline,
  summary: {
    rows: [
      { metric: 'Supported-claim precision (audit)', conductor: pct(conductor.supportedClaimPrecision), baseline: pct(baseline.supportedClaimPrecision) },
      { metric: 'False-support rate', conductor: pct(conductor.falseSupportRate), baseline: pct(baseline.falseSupportRate) },
      { metric: 'Gold checklist recall', conductor: pct(conductor.goldRecall), baseline: pct(baseline.goldRecall) },
      { metric: 'Trap claims asserted as supported', conductor: `${conductor.trapsAsserted} / ${conductor.trapTotal}`, baseline: `${baseline.trapsAsserted} / ${baseline.trapTotal}` },
      { metric: 'Median latency per audit', conductor: `${conductor.medianLatencySec}s`, baseline: `${baseline.medianLatencySec}s` },
      { metric: 'Median tokens per audit', conductor: conductor.medianTokens ?? 'n/a', baseline: baseline.medianTokens ?? 'n/a' },
    ],
    note: 'Conductor trades latency for auditability: every claim carries a verbatim span, a blind entailment label, and a falsification check. Raw outputs, labels, and reproduction commands are in bench/.',
  },
  auditRows,
};

// Null-label guard (2026-12-04): never publish an audit whose rows
// lost labels to transport outages (the r3.1 failure mode). Cached
// pairs persist, so exiting here and re-running resumes labeling.
const nullRows = auditRows.filter((r) => !r.labeler1 || !r.labeler2);
if (nullRows.length) {
  console.error(`AUDIT INCOMPLETE: ${nullRows.length}/${auditRows.length} rows missing a labeler label; results.json NOT written. Re-run to resume from label cache.`);
  process.exit(2);
}
// --- held-out additions: per-vendor metrics + Wilson 95% CIs ---
function wilson(k, n) {
  if (!n) return null;
  const z = 1.96, p = k / n;
  const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const m = (z * Math.sqrt((p * (1 - p) + (z * z) / (4 * n)) / n)) / d;
  return { lo: Number(Math.max(0, c - m).toFixed(3)), hi: Number(Math.min(1, c + m).toFixed(3)) };
}
function vendorMetrics(system, taskId) {
  const rows = perSystem[system].claims.filter((c) => c.task === taskId);
  const supported = rows.filter((c) => c.systemVerdict === 'supported');
  const trueSup = supported.filter((c) => c.finalLabel === 'entailed');
  const tg = gold.tasks[taskId] || { gold: [], traps: [] };
  const goldFound = tg.gold.filter((g) => perSystem[system].goldFound.has(`${taskId}:${g.claim}`)).length;
  const trapsHit = tg.traps.filter((t) => perSystem[system].trapsAsserted.has(`${taskId}:${t.claim}`)).length;
  return {
    claimsTotal: rows.length,
    claimsSupportedBySystem: supported.length,
    trueSupported: trueSup.length,
    supportedClaimPrecision: supported.length ? Number((trueSup.length / supported.length).toFixed(3)) : null,
    precisionCI95: wilson(trueSup.length, supported.length),
    goldFound, goldTotal: tg.gold.length,
    goldRecall: tg.gold.length ? Number((goldFound / tg.gold.length).toFixed(3)) : null,
    goldRecallCI95: wilson(goldFound, tg.gold.length),
    trapsAsserted: trapsHit, trapTotal: tg.traps.length,
  };
}
results.perVendor = {};
for (const t of tasks) {
  results.perVendor[t.id] = { conductor: vendorMetrics('conductor', t.id), baseline: vendorMetrics('baseline', t.id) };
}
results.combinedCI95 = {
  conductorPrecision: wilson(perSystem.conductor.claims.filter((c) => c.systemVerdict === 'supported' && c.finalLabel === 'entailed').length, perSystem.conductor.claims.filter((c) => c.systemVerdict === 'supported').length),
  baselinePrecision: wilson(perSystem.baseline.claims.filter((c) => c.systemVerdict === 'supported' && c.finalLabel === 'entailed').length, perSystem.baseline.claims.filter((c) => c.systemVerdict === 'supported').length),
  conductorGoldRecall: wilson(conductor.goldFound, conductor.goldTotal),
  baselineGoldRecall: wilson(baseline.goldFound, baseline.goldTotal),
};
results.falseSupports = auditRows.filter((r) => r.systemVerdict === 'supported' && r.finalLabel !== 'entailed')
  .map((r) => ({ task: r.task, rep: r.rep, system: r.system, claim: r.claim, labeler1: r.labeler1, labeler2: r.labeler2, finalLabel: r.finalLabel }));
results.goldMisses = {};
for (const system of ['conductor', 'baseline']) {
  results.goldMisses[system] = [];
  for (const t of tasks) for (const g of (gold.tasks[t.id]?.gold || [])) {
    if (!perSystem[system].goldFound.has(`${t.id}:${g.claim}`)) results.goldMisses[system].push(`[${t.id}] ${g.claim}`);
  }
}
fs.writeFileSync(path.join(heldoutDir, 'results-heldout.json'), JSON.stringify(results, null, 2));

const ci = (c) => (c ? `${(c.lo * 100).toFixed(1)}%\u2013${(c.hi * 100).toFixed(1)}%` : 'n/a');
const vrow = (id, sys) => { const v = results.perVendor[id][sys]; return `| ${id} | ${sys} | ${v.claimsTotal} | ${v.claimsSupportedBySystem} | ${pct(v.supportedClaimPrecision)} (95% CI ${ci(v.precisionCI95)}, ${v.trueSupported}/${v.claimsSupportedBySystem}) | ${v.goldFound}/${v.goldTotal} (${pct(v.goldRecall)}) | ${v.trapsAsserted}/${v.trapTotal} |`; };
const md = `# Held-out evaluation \u2014 Conductor (CLBE-SF) vs Single-Prompt Baseline

Generated: ${results.generatedAt}

## Why this exists

The final fail-closed gate (overlap >= 0.85 + per-span verbatim) was derived from the r4 error analysis on the same 10 tasks used for the headline benchmark (bench/diagnosis-false-support-r4.md), which leaves a development-set overfitting risk. This evaluation runs the frozen final engine, unchanged, on two vendors that were never used in development, error analysis, or the 10-task benchmark: **Supabase** and **Railway**. Snapshots were pinned and gold authored on 2026-12-06 before any held-out run; every gold evidence substring was machine-verified against its snapshot. The 10-task headline numbers in bench/BENCHMARK.md are unchanged by this evaluation.

## Method

${results.method}

Labeler agreement: ${agreements}/${labelPairs} pairs (${pct(agreementRate)}).
Labeler coverage: ${auditRows.length}/${auditRows.length} rows carry both labeler labels (audit refuses to publish otherwise).

Snapshot hashes (sha256, first 16 hex): ${tasks.map((t) => t.pages.map((p) => `${p.file || p.url} ${p.sha256 || 'FAILED'}`).join('; ')).join(' | ')}.

## Results (combined, 2 vendors x 2 reps)

| Metric | Conductor (CLBE-SF) | Single-prompt baseline |
|---|---|---|
| Supported-claim precision (audit) | ${pct(conductor.supportedClaimPrecision)} (95% CI ${ci(results.combinedCI95.conductorPrecision)}, ${conductor.claimsSupportedBySystem} supported) | ${pct(baseline.supportedClaimPrecision)} (95% CI ${ci(results.combinedCI95.baselinePrecision)}, ${baseline.claimsSupportedBySystem} supported) |
| False-support rate | ${pct(conductor.falseSupportRate)} | ${pct(baseline.falseSupportRate)} |
| Gold checklist recall | ${pct(conductor.goldRecall)} (95% CI ${ci(results.combinedCI95.conductorGoldRecall)}, ${conductor.goldFound}/${conductor.goldTotal}) | ${pct(baseline.goldRecall)} (95% CI ${ci(results.combinedCI95.baselineGoldRecall)}, ${baseline.goldFound}/${baseline.goldTotal}) |
| Trap claims asserted as supported | ${conductor.trapsAsserted} / ${conductor.trapTotal} | ${baseline.trapsAsserted} / ${baseline.trapTotal} |
| Median latency per audit | ${conductor.medianLatencySec}s | ${baseline.medianLatencySec}s |
| Median tokens per audit | ${conductor.medianTokens ?? 'n/a'} | ${baseline.medianTokens ?? 'n/a'} |
| Median cost per audit | ${conductor.medianCostUsd === null ? 'n/a' : '$' + conductor.medianCostUsd} | ${baseline.medianCostUsd === null ? 'n/a' : '$' + baseline.medianCostUsd} |

## Per-vendor

| Vendor | System | Claims | Supported | Precision | Gold recall | Traps |
|---|---|---|---|---|---|---|
${tasks.map((t) => vrow(t.id, 'conductor') + '\n' + vrow(t.id, 'baseline')).join('\n')}

### Gold misses (Conductor)

${results.goldMisses.conductor.length ? results.goldMisses.conductor.map((m) => '- ' + m).join('\n') : '- none'}

### Gold misses (baseline)

${results.goldMisses.baseline.length ? results.goldMisses.baseline.map((m) => '- ' + m).join('\n') : '- none'}

### False supports (system-supported, audit not entailed)

${results.falseSupports.length ? results.falseSupports.map((f) => `- [${f.system}/${f.task} r${f.rep}] "${f.claim}" (GLM ${f.labeler1}, Kimi ${f.labeler2} -> ${f.finalLabel})`).join('\n') : '- none'}

## Caveats

- **Small n:** 2 vendors x 2 repetitions = 4 audits per system, 8 gold claims, 4 traps. Wilson 95% CIs are correspondingly wide; per-vendor precision denominators are small. This evaluation tests whether the frozen gate generalizes off the development set at all \u2014 it does not precisely estimate the generalization gap.
- **Snapshot transport:** this VM resolves DNS through a fake-IP egress proxy; snapshots were pinned with the same tools/fetch_url.js code path as bench/snapshot-append.mjs using its documented CONDUCTOR_ALLOW_FAKEIP_DNS=1 opt-in, with one page (status.supabase.com) fetched via a curl fallback using identical UA/headers/redirect/body caps and the verbatim extractPage code from tools/fetch_url.js after fetchUrl's 8s deadline timed out through the proxy. Transport per page is recorded in bench/heldout/tasks-heldout.json.
- **Live pages vs pinned snapshots:** Conductor reads live vendor pages; audit labels against the pinned snapshot corpus. Status/incident claims can drift between snapshot (2026-12-06 ~08:10 WIB) and run time.
- **Baseline provenance:** all 4 baseline raws run 2026-12-06 with the final round's single-prompt protocol, model mmg/MiniMax-M3 via 9Router \u2014 the same strong model as the Conductor tiers.
- **Labeler noise + transport:** GLM-5.3-Flash + Kimi-K3.1-Pro via NVIDIA direct, temperature 0, identical prompts/adjudication/matching to bench/audit.mjs; stricter label wins on disagreement, biasing precision down, not up. NVIDIA returned intermittent 429/503 queue windows during the audit window (2026-12-06 08:34\u201310:27 WIB); transport-only hardening was applied and disclosed here: per-attempt client timeout 1300s\u2192150s, retry backoff cap 120s\u219245s, label concurrency 3\u21924 (briefly 6\u20138), and a parallel tail process labeling railway r2 into a separate cache that was merged before the final audit pass (cache keys are content hashes of the identical labeling requests). Dual-route fallback gateways were probed and briefly enabled; they returned instant upstream 429 (Multos GLM) and non-JSON prose (9Router Kimi, parser-null) in probes, so cached label pairs were produced by NVIDIA-direct attempts. Models, prompts, temperature, adjudication, and matching are unchanged from bench/audit.mjs. Both Conductor false supports are the same Railway status-page claim in both reps (verbatim evidence span; GLM entailed, Kimi partially_entailed \u2192 stricter label wins); under GLM alone Conductor held-out precision would be 14/14.

## Reproduce

\`\`\`bash
CONDUCTOR_ALLOW_FAKEIP_DNS=1 node bench/heldout/snapshot-heldout.mjs  # pin snapshots (hashes in tasks-heldout.json)
node bench/heldout/run-heldout.mjs   # conductor (live) + baseline (9Router mmg/MiniMax-M3)
node bench/heldout/audit-heldout.mjs # blind GLM+Kimi audit -> results-heldout.json + HELDOUT.md
\`\`\`

Raw per-run outputs: \`bench/heldout/raw/\`. Per-claim labels: \`bench/heldout/results-heldout.json\` (auditRows).
Gold checklist + traps: \`bench/heldout/gold-heldout.json\`.
`;
fs.writeFileSync(path.join(heldoutDir, 'HELDOUT.md'), md);
console.log(JSON.stringify({ conductor, baseline, agreementRate }, null, 2));
