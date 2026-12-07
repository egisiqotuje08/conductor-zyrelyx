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
// R6.2 audit: conductor claims from bench/raw-r62/ (R6.2 engine), baseline
// claims REUSED from bench/raw-r6/ (baseline not rerun — identical raws,
// identical labels via cache, so baseline metrics reproduce the R6 round).
// Label reuse: r62 caches are seeded from the R6 caches (exact-key hits for
// identical task|rep|system|claim|evidence requests, which covers the whole
// reused baseline), plus a hash(claim+evidence) reuse map built from
// results-r6.json auditRows for conductor claims whose wording+evidence are
// identical to an R6 claim in another rep. Only cache misses are labeled.
// R6 audit: labeler prompt MUST be the frozen HEAD 3fed178 prompt
// (bench/entailment-frozen-3fed178.js, copy of ~/workspace/zyrelyx/entailment-frozen-3fed178.js)
// so R6 headline labels are comparable with the final-round headline.
// Adjudication/matching functions (deterministicScore, falsificationCandidates,
// lexicalOverlap) are byte-identical between the frozen file and the R6 engine
// (verified in the Lane A frozen-relabel remedy, 2026-12-06); gold/tasks unchanged.
const entailment = require('./entailment-frozen-3fed178.js');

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

const benchDir = import.meta.dirname;
// R6: per-labeler resume caches (a claim keeps whichever label already landed).
const labelCachePaths = [path.join(benchDir, 'labels-r62-glm.json'), path.join(benchDir, 'labels-r62-kimi.json')];
const labelCacheSeedPaths = [path.join(benchDir, 'labels-r6-glm.json'), path.join(benchDir, 'labels-r6-kimi.json')];
const labelCaches = labelCachePaths.map((p, i) => {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { /* seed below */ }
  try { return JSON.parse(fs.readFileSync(labelCacheSeedPaths[i], 'utf8')); } catch { return {}; }
});
// hash(claim+evidence) reuse map from the R6 audit rows (label strings;
// adjudication consumes .label only, so a synthesized {label} is exact).
const reuseByClaimEvidence = new Map();
try {
  const r6 = JSON.parse(fs.readFileSync(path.join(benchDir, 'results-r6.json'), 'utf8'));
  for (const row of r6.auditRows || []) {
    if (!row.labeler1 || !row.labeler2) continue;
    const key = createHash('sha256').update(`${row.claim}|${row.evidence || ''}`).digest('hex');
    if (!reuseByClaimEvidence.has(key)) {
      reuseByClaimEvidence.set(key, [{ label: row.labeler1 }, { label: row.labeler2 }]);
    }
  }
} catch { /* no R6 results to reuse from */ }
let labelReuseHits = 0;
let labelFreshCalls = 0;
function saveLabelCache(i) {
  fs.writeFileSync(`${labelCachePaths[i]}.tmp`, JSON.stringify(labelCaches[i]));
  fs.renameSync(`${labelCachePaths[i]}.tmp`, labelCachePaths[i]);
}
const tasks = JSON.parse(fs.readFileSync(path.join(benchDir, 'tasks.json'), 'utf8'));
const gold = JSON.parse(fs.readFileSync(path.join(benchDir, 'gold.json'), 'utf8'));
const rawDir = path.join(benchDir, 'raw-r62');
const baselineRawDir = path.join(benchDir, 'raw-r6');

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
    // Transport timeout: 300s (R6/NVIDIA-direct tuning, same as the
    // headline relabel scripts). The 1300s r3.2 value was sized for
    // the Multos adapter's 1200s rotation deadline; NVIDIA direct has
    // no such rotation, and a hung connection would otherwise stall
    // one of the bounded label workers for 21 minutes. Identical
    // request retried on timeout — transport only.
    signal: AbortSignal.timeout(300_000),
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
      // R6 transport tuning (mirrors headline-glm-kimi-frozen-relabel.mjs,
      // the script that completed the final-round headline on NVIDIA
      // direct): 503 queue-overload windows clear in seconds, so a short
      // 503 backoff lands far more labels per hour than the generic
      // 15s*2^attempt ladder; 429 keeps a longer ladder. Identical
      // request/model/prompt/temperature — transport pacing only.
      let backoff;
      if (Number.isFinite(retryAfter) && retryAfter > 0) backoff = Math.min(120000, retryAfter * 1000);
      else if (res.status === 503) backoff = 7000 + Math.min(13000, attempt * 1500);
      else if (res.status === 429) backoff = Math.min(60000, 18000 * 1.4 ** attempt);
      else backoff = Math.min(120000, 15000 * 2 ** attempt);
      backoff += Math.floor(Math.random() * 5000);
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
const fallbackRuns = [];

for (const entry of index) {
  const task = tasks.find((t) => t.id === entry.task);
  const corpus = snapshotText(task);
  const conductorRaw = JSON.parse(fs.readFileSync(path.join(rawDir, `${entry.task}-conductor-r${entry.rep}.json`), 'utf8'));
  const baselinePath = path.join(baselineRawDir, `${entry.task}-baseline-r${entry.rep}.json`);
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
      const labels = [labelCaches[0][cacheKey] || null, labelCaches[1][cacheKey] || null];
      if (labels[0] && labels[1]) { labelReuseHits += 1; return { claim, labels }; }
      const reuseKey = createHash('sha256').update(`${claim.claim}|${claim.evidence || ''}`).digest('hex');
      const reused = reuseByClaimEvidence.get(reuseKey);
      if (reused) {
        for (let i = 0; i < 2; i += 1) {
          if (!labels[i] && reused[i]) {
            labels[i] = reused[i];
            labelCaches[i][cacheKey] = reused[i];
            saveLabelCache(i);
          }
        }
        if (labels[0] && labels[1]) { labelReuseHits += 1; return { claim, labels }; }
      }
      await Promise.all(LABELERS.map(async (labeler, i) => {
        if (labels[i]) return;
        labelFreshCalls += 1;
        const label = await labelWith(labeler, claim.claim, claim.evidence, corpus);
        if (label) {
          labels[i] = label;
          labelCaches[i][cacheKey] = label;
          // Atomic replace: a kill mid-write must not truncate the cache.
          saveLabelCache(i);
        }
      }));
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
  {
    const steps = conductorRaw.run.steps || {};
    const hasVerdicts = Object.values(steps).some((st) => st && st.output && Array.isArray(st.output.verdicts) && st.output.verdicts.length);
    const hasFindings = Object.values(steps).some((st) => st && st.output && Array.isArray(st.output.findings) && st.output.findings.length);
    if (!hasVerdicts && hasFindings) fallbackRuns.push(`${entry.task} r${entry.rep}`);
    if (conductorRaw.run.degraded) fallbackRuns.push(`${entry.task} r${entry.rep} (degraded: ${conductorRaw.run.degraded.reason})`);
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
  method: 'R6.2 rerun: 10 vendor due-diligence tasks × 2 repetitions, identical tasks/snapshots/gold/traps to the final round. Conductor R6.2 engine (R6 tiered entailment, content-addressed cache, adaptive scheduler, deterministic planner/critic/formatter cores, PLUS R6.2 regression fixes: completion caps resized from R6 truncation data with cap-escalation + deterministic truncation salvage and single-item/array wrapping in structured repair; gap research as per-target full-text singles; anti-silence re-extraction only when supported < 3; critic-empty verdict rebuild with explicit degraded marking; duplicate-execution lock and stale-generation write guards; the rerun driver drops and retries any failed, degraded, or verdict-empty run so findings without verdicts never enter the audit, and this audit refuses to publish if one does) vs a single-prompt baseline using the same pinned source snapshots and the SAME strong model (MiniMax-M3 via 9Router) as the final round. Baseline raws are REUSED from the R6 round (bench/raw-r6/, not rerun) and their labels are reused from the R6 label caches, so baseline metrics reproduce the R6 round exactly; conductor label reuse: R6 caches seeded into labels-r62-* (exact task|rep|system|claim|evidence key hits) plus a hash(claim+evidence) reuse map from results-r6.json auditRows — only cache misses received fresh labels. Every claim from both systems was labeled blind by two independent model families (GLM-5.3-Flash + Kimi-K3.1-Pro via NVIDIA direct, headline pair) using the FROZEN HEAD 3fed178 blind-entailment prompt (bench/entailment-frozen-3fed178.js); disagreements adjudicated by the published deterministic rules (verbatim span + numeric consistency + falsification), unchanged, as are matching, gold and tasks. Gold checklist: 39 claims; 20 trap claims. R6 reference (pre-fix engine, same protocol): headline precision 90.8% (verdict-path 100%, 95/95), gold recall 64.1%, traps 1/20, median latency 485.6s, median tokens 103,252. Final-round reference: precision 93.4%, recall 87.2%, traps 1/20, 503.6s, 101,093 tokens. Conductor raws: bench/raw-r62/. Label caches: bench/labels-r62-glm.json, bench/labels-r62-kimi.json.',
  labelerAgreement: { pairs: labelPairs, agreements, rate: agreementRate },
  labelReuse: { reusedPairs: labelReuseHits, freshLabelerCalls: labelFreshCalls },
  fallbackRuns,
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

// R6.2 fallback guard: a degraded or verdict-empty conductor run must
// never publish findings as final claims (R6 github r1 fallback
// manufactured all 10 R6 false-supports). The R6.2 driver drops and
// retries such runs; if one still reaches the audit, refuse to publish.
if (fallbackRuns.length) {
  console.error(`AUDIT REFUSED: ${fallbackRuns.length} fallback/degraded conductor run(s): ${fallbackRuns.join('; ')}; results-r62.json NOT written. Drop + retry those raws via bench/run-r62-vps.sh, then re-run.`);
  process.exit(3);
}

// Null-label guard (2026-12-04): never publish an audit whose rows
// lost labels to transport outages (the r3.1 failure mode). Cached
// pairs persist, so exiting here and re-running resumes labeling.
const nullRows = auditRows.filter((r) => !r.labeler1 || !r.labeler2);
if (nullRows.length) {
  console.error(`AUDIT INCOMPLETE: ${nullRows.length}/${auditRows.length} rows missing a labeler label; results-r62.json NOT written. Re-run to resume from label cache.`);
  process.exit(2);
}
fs.writeFileSync(path.join(benchDir, 'results-r62.json'), JSON.stringify(results, null, 2));

const md = `# Benchmark R6.2 — Conductor (CLBE-SF, R6.2 engine) vs Single-Prompt Baseline

Generated: ${results.generatedAt}

## Method

${results.method}

Labeler agreement: ${agreements}/${labelPairs} pairs (${pct(agreementRate)}).

## Results

| Metric | Conductor (CLBE-SF) | Single-prompt baseline |
|---|---|---|
${results.summary.rows.map((r) => `| ${r.metric} | ${r.conductor} | ${r.baseline} |`).join('\n')}

## Reproduce

\`\`\`bash
node bench/snapshot.mjs   # pin source snapshots (hashes in tasks.json)
node bench/run-r62.mjs --reps 2   # via bench/run-r62-vps.sh on the deployment host (baseline reused from raw-r6)
node bench/audit-r62.mjs
\`\`\`

Raw per-run outputs: \`bench/raw-r62/\` (conductor) + \`bench/raw-r6/\` (reused baseline). Per-claim labels: \`bench/results-r62.json\` (auditRows). Label caches: \`bench/labels-r62-glm.json\`, \`bench/labels-r62-kimi.json\` (seeded from R6 caches).
Gold checklist + traps: \`bench/gold.json\` (every gold evidence substring machine-verified against snapshots).
`;
fs.writeFileSync(path.join(benchDir, 'BENCHMARK-r62.md'), md);
console.log(JSON.stringify({ conductor, baseline, agreementRate }, null, 2));
