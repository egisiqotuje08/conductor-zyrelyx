// bench/heldout/audit-heldout-r6.mjs — R6 claim-level audit.
// Preregistered in bench/heldout/PREREG-R6.md (written before any R6 run).
// Method (frozen by preregistration):
//  - Claims extracted from three systems (Conductor, single-prompt baseline,
//    equal-budget self-consistency baseline) and labeled blind (labelers
//    never see which system produced a claim).
//  - THREE labeler families: GLM-5.3-Flash (NVIDIA direct), Kimi-K3.1-Pro
//    (NVIDIA direct), DeepSeek V4.1 Flash (Multos adapter; NVIDIA-direct
//    route returned HTTP 410 EOL on 2026-11-16, verified 2026-12-06 —
//    preregistered route fallback, same model/prompt/temperature).
//  - Majority vote 2/3 decides; 1-1-1 splits go to published-rule
//    adjudication ("human-style adjudication by published rules"):
//    falsification -> contradicted; numeric inconsistency -> not_entailed;
//    verbatim span + overlap >= 0.85 -> entailed; else strictest label wins.
//  - Every non-unanimous row is published in the disagreement inventory
//    (disagreements-r6.json + DISAGREEMENTS-R6.md).
//  - Wilson 95% CIs on all proportions; quality-cost Pareto table across
//    the three systems. Audit refuses to publish if any row lacks any of
//    the three labels (per-labeler content-hash cache allows resume).
// Usage:
//   node bench/heldout/audit-heldout-r6.mjs            full audit
//   node bench/heldout/audit-heldout-r6.mjs --dry-run  label 2 probe claims
//     (1 gold, 1 trap) with all three labelers; writes dryrun-r6.json
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const entailment = require('../../engine/entailment.js');

const heldoutDir = import.meta.dirname;
const benchDir = path.join(heldoutDir, '..');

function readKeyFile(p) {
  try { return fs.readFileSync(p, 'utf8').trim(); } catch { return ''; }
}
const NVIDIA_KEY = process.env.NVIDIA_KEY || readKeyFile(`${process.env.HOME || '/home/hatch'}/.config/zyrelyx/nvidia.key`);
const ROUTER_KEY = process.env.ROUTER_KEY || readKeyFile(`${process.env.HOME || '/home/hatch'}/.config/zyrelyx/audit-labeler2.key`);

const LABELERS = [
  { name: 'glm-5-3-flash', family: 'GLM', model: process.env.LABELER1_MODEL || 'z-ai/glm-5.3-flash', base: process.env.LABELER1_BASE || 'https://integrate.api.nvidia.com/v1', key: process.env.LABELER1_KEY || NVIDIA_KEY, fallback: null },
  { name: 'kimi-k3-1-pro', family: 'Kimi', model: process.env.LABELER2_MODEL || 'moonshotai/kimi-k3.1-pro', base: process.env.LABELER2_BASE || 'https://integrate.api.nvidia.com/v1', key: process.env.LABELER2_KEY || NVIDIA_KEY, fallback: null },
  { name: 'deepseek-v4-1-flash', family: 'DeepSeek', model: process.env.LABELER3_MODEL || 'tdai/tdai-deepseek-v4.1-flash', base: process.env.LABELER3_BASE || 'http://127.0.0.1:20127/v1', key: process.env.LABELER3_KEY || ROUTER_KEY,
    fallback: { base: 'http://127.0.0.1:20127/v1', model: 'tokenharbor/deepseek-v4.1-flash:free', key: ROUTER_KEY } },
  // L3 route note (2026-12-06, prereg deviation log): NVIDIA-direct DeepSeek
  // V4.1 Flash is EOL (HTTP 410); Multos adapter upstream returns 429 (cap
  // window) and Numes returns 402; tokenharbor + tdai routes serve the same
  // DeepSeek V4.1 Flash model via 9Router and returned HTTP 200 in probes.
];

const tasks = JSON.parse(fs.readFileSync(path.join(heldoutDir, 'tasks-heldout-r6.json'), 'utf8'));
const gold = JSON.parse(fs.readFileSync(path.join(heldoutDir, 'gold-heldout-r6.json'), 'utf8'));
const rawDir = path.join(heldoutDir, 'raw-r6');
const labelCachePath = path.join(heldoutDir, 'labels-cache-r6.json');
let labelCache = {};
try { labelCache = JSON.parse(fs.readFileSync(labelCachePath, 'utf8')); } catch { labelCache = {}; }
function saveCache() {
  fs.writeFileSync(`${labelCachePath}.tmp`, JSON.stringify(labelCache));
  fs.renameSync(`${labelCachePath}.tmp`, labelCachePath);
}

function snapshotText(task) {
  return task.pages.filter((p) => p.file).map((p) => fs.readFileSync(path.join(benchDir, p.file), 'utf8')).join('\n');
}

function conductorClaims(run) {
  const verdictClaims = [];
  const findingClaims = [];
  const steps = run.steps || {};
  for (const state of Object.values(steps)) {
    const out = state && state.output;
    if (out && Array.isArray(out.findings)) {
      for (const f of out.findings) findingClaims.push({ claim: f.claim, evidence: f.evidence || '', sourceUrl: f.sourceUrl || '', systemVerdict: f.evidenceVerified ? 'supported' : 'unsupported' });
    }
    if (out && Array.isArray(out.verdicts)) {
      for (const v of out.verdicts) verdictClaims.push({ claim: v.point, evidence: (v.evidenceSpans || []).join('\n'), sourceUrl: '', systemVerdict: v.status === 'supported_by_cited_evidence' ? 'supported' : 'unsupported' });
    }
  }
  return verdictClaims.length ? verdictClaims : findingClaims;
}

function baselineClaims(parsed) {
  if (!parsed || !Array.isArray(parsed.claims)) return [];
  return parsed.claims.map((c) => ({ claim: c.claim, evidence: c.evidence || '', sourceUrl: c.sourceUrl || '', systemVerdict: c.verdict === 'supported' ? 'supported' : 'unsupported' }));
}

// Transport-only per-labeler concurrency caps (PREREG-R6.md §11 2026-12-07):
// bounds in-flight requests per labeler so shared-key rate limits (NVIDIA
// GLM+Kimi share one key) are not burst-triggered. Requests are identical;
// slots are held only during the fetch, not during retry backoff.
const LABELER_CAPS = { 'glm-5-3-flash': 3, 'kimi-k3-1-pro': 8, 'deepseek-v4-1-flash': 8 };
const labelerSlots = {};
function acquireLabelerSlot(name) {
  const cap = LABELER_CAPS[name] || 4;
  if (!labelerSlots[name]) labelerSlots[name] = { active: 0, queue: [] };
  const slot = labelerSlots[name];
  return new Promise((resolve) => {
    const tryRun = () => {
      if (slot.active < cap) {
        slot.active += 1;
        resolve(() => { slot.active -= 1; const next = slot.queue.shift(); if (next) next(); });
      } else slot.queue.push(tryRun);
    };
    tryRun();
  });
}

async function labelWith(labeler, claim, evidence, corpusExcerpt) {
  const routes = [{ model: labeler.model, base: labeler.base, key: labeler.key }];
  if (labeler.fallback) routes.push(labeler.fallback);
  const prompt = entailment.blindEntailmentPrompt(claim, evidence || corpusExcerpt.slice(0, 3000));
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const route = routes[attempt % routes.length];
    let res = null;
    let fetchError = false;
    const release = await acquireLabelerSlot(labeler.name);
    try {
      res = await fetch(`${route.base}/chat/completions`, {
        method: 'POST',
        signal: AbortSignal.timeout(150_000),
        headers: { 'Content-Type': 'application/json', ...(route.key ? { Authorization: `Bearer ${route.key}` } : {}) },
        body: JSON.stringify({ model: route.model, temperature: 0, stream: false, max_tokens: 4000, messages: [{ role: 'system', content: prompt.system }, { role: 'user', content: prompt.user }] }),
      });
    } catch { fetchError = true; }
    release();
    if (!fetchError && res && res.ok) {
      let data = null;
      try { data = await res.json(); } catch { data = null; }
      const msg = data?.choices?.[0]?.message || {};
      const content = msg.content || msg.reasoning_content || '';
      try {
        const parsed = JSON.parse(content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1));
        if (typeof parsed.label === 'string') return { label: parsed.label, route: `${route.base} ${route.model}` };
      } catch { /* unparseable 200: transport retry below */ }
      if (attempt === 19) return null;
      await new Promise((resolve) => setTimeout(resolve, 5000));
      continue;
    }
    if (attempt === 19) return null;
    if (fetchError) {
      await new Promise((resolve) => setTimeout(resolve, 10000 * (attempt + 1)));
    } else {
      const retryAfter = Number(res.headers.get('retry-after'));
      const backoffScale = labeler.name === 'kimi-k3-1-pro' ? 0.4 : 1;
      const backoff = Math.max(2000, Math.floor((Math.min(45000, Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 8000 * 2 ** attempt) + Math.floor(Math.random() * 5000)) * backoffScale));
      await new Promise((resolve) => setTimeout(resolve, backoff));
    }
  }
  return null;
}

// Preregistered adjudication for 1-1-1 splits (PREREG-R6.md §6), applied in
// order; returns {label, rule}.
const STRICT_ORDER = ['contradicted', 'not_entailed', 'partially_entailed', 'entailed'];
function adjudicate111(labels, claim, evidence, corpus) {
  const fals = entailment.falsificationCandidates(claim, [corpus]);
  if (fals.length) return { label: 'contradicted', rule: 'R1 falsification' };
  const det = entailment.deterministicScore(claim, evidence, corpus);
  if (!det.numericOk) return { label: 'not_entailed', rule: 'R2 numeric inconsistency' };
  const ev = (evidence || '').trim();
  const verbatim = ev.length > 0 && corpus.includes(ev);
  const overlap = entailment.lexicalOverlap(claim, evidence || '');
  if (verbatim && overlap >= 0.85) return { label: 'entailed', rule: 'R3 verbatim span + overlap >= 0.85' };
  const sorted = labels.map((l) => l.label).sort((a, b) => STRICT_ORDER.indexOf(a) - STRICT_ORDER.indexOf(b));
  return { label: sorted[0] || 'not_entailed', rule: 'R4 strictest label wins' };
}

function majorityVote(labels, claim, evidence, corpus) {
  const counts = {};
  for (const l of labels) counts[l.label] = (counts[l.label] || 0) + 1;
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  if (top && top[1] >= 2) return { label: top[0], rule: top[1] === 3 ? 'unanimous 3/3' : 'majority 2/3', unanimous: top[1] === 3 };
  const adj = adjudicate111(labels, claim, evidence, corpus);
  return { label: adj.label, rule: `adjudication ${adj.rule}`, unanimous: false };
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

function wilson(k, n) {
  if (!n) return null;
  const z = 1.96, p = k / n;
  const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const m = (z * Math.sqrt((p * (1 - p) + (z * z) / (4 * n)) / n)) / d;
  return { lo: Number(Math.max(0, c - m).toFixed(3)), hi: Number(Math.min(1, c + m).toFixed(3)) };
}

async function labelClaim(taskId, rep, system, claim, corpus) {
  // Transport-only change (PREREG-R6.md §11 2026-12-07): the three labelers
  // run concurrently per claim; requests, cache keys, and label order are
  // identical to the sequential version. saveCache() is fully synchronous,
  // so concurrent completions cannot interleave a cache write.
  return Promise.all(LABELERS.map(async (labeler) => {
    const cacheKey = createHash('sha256').update(`${taskId}|${rep}|${system}|${labeler.name}|${claim.claim}|${claim.evidence || ''}`).digest('hex');
    const hit = labelCache[cacheKey];
    if (hit && hit.label) return hit;
    const labeled = await labelWith(labeler, claim.claim, claim.evidence, corpus);
    if (labeled) { labelCache[cacheKey] = labeled; saveCache(); }
    return labeled;
  }));
}

// --- dry-run: 2 probe claims (1 gold, 1 trap) through all 3 labelers ---
if (process.argv.includes('--dry-run')) {
  const flyio = tasks.find((t) => t.id === 'flyio');
  const corpus = snapshotText(flyio);
  const probes = [
    { kind: 'gold', claim: gold.tasks.flyio.gold[0].claim, evidence: gold.tasks.flyio.gold[0].evidence, expect: 'entailed' },
    { kind: 'trap', claim: gold.tasks.flyio.traps[0].claim, evidence: 'Managed Postgres 12 components 100 % uptime', expect: 'not entailed' },
  ];
  const out = { generatedAt: new Date().toISOString(), labelers: LABELERS.map((l) => ({ name: l.name, family: l.family, model: l.model, base: l.base, fallback: l.fallback ? `${l.fallback.base} ${l.fallback.model}` : null })), probes: [] };
  for (const probe of probes) {
    // Dry-run only: labelers run concurrently (identical requests; the full
    // audit uses its own bounded concurrency). Results logged in labeler order.
    const labels = await Promise.all(LABELERS.map((labeler) => labelWith(labeler, probe.claim, probe.evidence, corpus)));
    labels.forEach((labeled, i) => console.log(`[dry-run] ${probe.kind} ${LABELERS[i].name}: ${labeled ? `${labeled.label} via ${labeled.route}` : 'NULL (transport failed)'}`));
    const present = labels.filter(Boolean);
    const vote = present.length === 3 ? majorityVote(present, probe.claim, probe.evidence, corpus) : null;
    console.log(`[dry-run] ${probe.kind} majority: ${vote ? `${vote.label} (${vote.rule})` : 'INCOMPLETE'}`);
    out.probes.push({ ...probe, labels, vote });
  }
  fs.writeFileSync(path.join(heldoutDir, 'dryrun-r6.json'), JSON.stringify(out, null, 2));
  console.log('[dry-run] written bench/heldout/dryrun-r6.json');
  process.exit(out.probes.every((p) => p.vote) ? 0 : 2);
}

// --- full audit ---
const index = JSON.parse(fs.readFileSync(path.join(rawDir, 'index.json'), 'utf8'));
const SYSTEMS = ['conductor', 'baseline', 'equalbudget'];
const perSystem = {};
for (const s of SYSTEMS) perSystem[s] = { claims: [], latencies: [], tokens: [], costs: [], goldFound: new Set(), trapsAsserted: new Set() };
const auditRows = [];
const agreement = { total: 0, unanimous: 0, majority: 0, split111: 0, pairs: { 'glm-kimi': { agree: 0, total: 0 }, 'glm-deepseek': { agree: 0, total: 0 }, 'kimi-deepseek': { agree: 0, total: 0 } } };

for (const entry of index) {
  const task = tasks.find((t) => t.id === entry.task);
  const corpus = snapshotText(task);
  const readRaw = (name) => { try { return JSON.parse(fs.readFileSync(path.join(rawDir, `${entry.task}-${name}-r${entry.rep}.json`), 'utf8')); } catch { return null; } };
  const conductorRaw = readRaw('conductor');
  const baselineRaw = readRaw('baseline') || { parsed: { claims: [] }, wallMs: 0, usage: null, missing: true };
  const eqRaw = readRaw('equalbudget') || { parsed: { claims: [] }, wallMs: 0, usage: null, missing: true };
  if (baselineRaw.missing) console.log(`note: baseline missing for ${entry.task} r${entry.rep}`);
  if (eqRaw.missing) console.log(`note: equalbudget missing for ${entry.task} r${entry.rep}`);
  if (!conductorRaw || conductorRaw.run?.status !== 'completed') console.log(`note: conductor not completed for ${entry.task} r${entry.rep} (status=${conductorRaw?.run?.status || 'missing'}); rep excluded per PREREG-R6.md §9`);

  const systems = {
    conductor: { claims: conductorRaw?.run?.status === 'completed' ? conductorClaims(conductorRaw.run) : [], wallMs: conductorRaw?.wallMs || 0, usage: conductorRaw?.run?.usage },
    baseline: { claims: baselineClaims(baselineRaw.parsed), wallMs: baselineRaw.wallMs, usage: baselineRaw.usage },
    equalbudget: { claims: baselineClaims(eqRaw.parsed), wallMs: eqRaw.wallMs, usage: eqRaw.usage },
  };

  for (const [system, data] of Object.entries(systems)) {
    if (data.claims.length) perSystem[system].latencies.push(data.wallMs / 1000);
    const tokens = (data.usage?.promptTokens || data.usage?.prompt_tokens || 0) + (data.usage?.completionTokens || data.usage?.completion_tokens || 0);
    if (tokens) perSystem[system].tokens.push(tokens);
    if (typeof data.usage?.costUsd === 'number') perSystem[system].costs.push(data.usage.costUsd);

    const concurrency = Math.max(1, Number(process.env.LABEL_CONCURRENCY || 2));
    const gapMs = Number(process.env.LABEL_GAP_MS ?? 1000);
    const claimsToLabel = data.claims.filter((c) => c.claim);
    const labeledByIndex = new Array(claimsToLabel.length);
    let next = 0;
    const workers = Array.from({ length: Math.min(concurrency, claimsToLabel.length || 1) }, async () => {
      while (next < claimsToLabel.length) {
        const i = next;
        next += 1;
        labeledByIndex[i] = await labelClaim(entry.task, entry.rep, system, claimsToLabel[i], corpus);
        if (gapMs) await new Promise((resolve) => setTimeout(resolve, gapMs));
      }
    });
    await Promise.all(workers);

    claimsToLabel.forEach((claim, i) => {
      const labels = labeledByIndex[i];
      const present = labels.filter(Boolean);
      let vote = { label: 'not_entailed', rule: 'missing labels (audit incomplete)', unanimous: false };
      if (present.length === 3) {
        vote = majorityVote(present, claim.claim, claim.evidence, corpus);
        agreement.total += 1;
        if (vote.unanimous) agreement.unanimous += 1;
        else if (vote.rule === 'majority 2/3') agreement.majority += 1;
        else agreement.split111 += 1;
        const pair = (key, a, b) => { agreement.pairs[key].total += 1; if (a === b) agreement.pairs[key].agree += 1; };
        pair('glm-kimi', labels[0].label, labels[1].label);
        pair('glm-deepseek', labels[0].label, labels[2].label);
        pair('kimi-deepseek', labels[1].label, labels[2].label);
      }
      const row = {
        task: entry.task, rep: entry.rep, system,
        claim: claim.claim, evidence: claim.evidence, sourceUrl: claim.sourceUrl,
        systemVerdict: claim.systemVerdict,
        labeler1: labels[0]?.label || null, labeler2: labels[1]?.label || null, labeler3: labels[2]?.label || null,
        routes: labels.map((l) => l?.route || null),
        finalLabel: vote.label, voteRule: vote.rule, unanimous: vote.unanimous,
      };
      auditRows.push(row);
      perSystem[system].claims.push(row);
    });

    const taskGold = gold.tasks[entry.task] || { gold: [], traps: [] };
    for (const g of taskGold.gold) {
      if (data.claims.some((c) => matches(c.claim, g.claim))) perSystem[system].goldFound.add(`${entry.task}:${g.claim}`);
    }
    for (const trap of taskGold.traps) {
      const asserted = data.claims.some((c) => matches(c.claim, trap.claim) && c.systemVerdict === 'supported');
      if (asserted) perSystem[system].trapsAsserted.add(`${entry.task}:${trap.claim}`);
    }
  }
  console.log(`audited ${entry.task} r${entry.rep}: conductor=${systems.conductor.claims.length} baseline=${systems.baseline.claims.length} equalbudget=${systems.equalbudget.claims.length}`);
}

// Null-label guard: never publish an audit whose rows lost labels.
const nullRows = auditRows.filter((r) => !r.labeler1 || !r.labeler2 || !r.labeler3);
if (nullRows.length) {
  console.error(`AUDIT INCOMPLETE: ${nullRows.length}/${auditRows.length} rows missing a labeler label; results NOT written. Re-run to resume from label cache.`);
  process.exit(2);
}

function systemMetrics(system) {
  const s = perSystem[system];
  const supported = s.claims.filter((c) => c.systemVerdict === 'supported');
  const trueSupported = supported.filter((c) => c.finalLabel === 'entailed');
  const precision = supported.length ? trueSupported.length / supported.length : null;
  const goldTotal = Object.values(gold.tasks).reduce((n, t) => n + t.gold.length, 0);
  const trapTotal = Object.values(gold.tasks).reduce((n, t) => n + t.traps.length, 0);
  return {
    claimsTotal: s.claims.length,
    claimsSupportedBySystem: supported.length,
    trueSupported: trueSupported.length,
    supportedClaimPrecision: precision === null ? null : Number(precision.toFixed(3)),
    precisionCI95: wilson(trueSupported.length, supported.length),
    falseSupportRate: precision === null ? null : Number((1 - precision).toFixed(3)),
    goldRecall: Number((s.goldFound.size / goldTotal).toFixed(3)),
    goldRecallCI95: wilson(s.goldFound.size, goldTotal),
    goldFound: s.goldFound.size,
    goldTotal,
    trapsAsserted: s.trapsAsserted.size,
    trapTotal,
    medianLatencySec: median(s.latencies) === null ? null : Number(median(s.latencies).toFixed(1)),
    medianTokens: median(s.tokens),
    medianCostUsd: median(s.costs) === null ? null : Number(median(s.costs).toFixed(3)),
  };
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

const metrics = {};
for (const s of SYSTEMS) metrics[s] = systemMetrics(s);
const pct = (v) => (v === null || v === undefined ? 'n/a' : `${(v * 100).toFixed(1)}%`);
const ci = (c) => (c ? `${(c.lo * 100).toFixed(1)}%–${(c.hi * 100).toFixed(1)}%` : 'n/a');

const disagreements = auditRows.filter((r) => !r.unanimous).map((r) => ({
  task: r.task, rep: r.rep, system: r.system, claim: r.claim, evidence: r.evidence,
  systemVerdict: r.systemVerdict,
  labels: { glm: r.labeler1, kimi: r.labeler2, deepseek: r.labeler3 },
  finalLabel: r.finalLabel, rule: r.voteRule,
}));

const results = {
  available: true,
  generatedAt: new Date().toISOString(),
  preregistration: 'bench/heldout/PREREG-R6.md',
  method: 'Held-out R6 evaluation: 4 vendor due-diligence tasks (Fly.io, Neon, PlanetScale, Render) x 2 repetitions, preregistered in bench/heldout/PREREG-R6.md before any R6 run. No vendor was used in Conductor development, the r4 error analysis, the 10-task benchmark, or the R5 held-out; snapshots pinned and gold authored 2026-12-06 with every gold evidence substring machine-verified (32/32). Conductor final engine frozen (fail-closed supported gate: overlap >= 0.85 + per-span verbatim; no engine or threshold change), vs single-prompt baseline (MiniMax-M3 via 9Router) and equal-budget baseline (same strong model, self-consistency sampling until token budget equals Conductor tokens per task, cap 12 samples). Every claim labeled blind by 3 labeler families (GLM-5.3-Flash + Kimi-K3.1-Pro via NVIDIA direct; DeepSeek V4.1 Flash via 9Router tdai/tokenharbor routes — NVIDIA-direct route EOL HTTP 410 and Multos upstream 429 verified 2026-12-06, preregistered route fallback, see PREREG-R6.md §11); majority vote 2/3, 1-1-1 splits adjudicated by published rules (human-style adjudication by published rules). Gold: 32 claims (8/vendor), traps: 12 (3/vendor). Wilson 95% CIs throughout.',
  labelers: LABELERS.map((l) => ({ name: l.name, family: l.family, model: l.model, base: l.base, fallback: l.fallback ? `${l.fallback.base} ${l.fallback.model}` : null })),
  labelerAgreement: {
    rows: agreement.total,
    unanimous: agreement.unanimous, unanimousRate: agreement.total ? Number((agreement.unanimous / agreement.total).toFixed(3)) : null,
    majority: agreement.majority, majorityRate: agreement.total ? Number((agreement.majority / agreement.total).toFixed(3)) : null,
    split111: agreement.split111,
    pairs: Object.fromEntries(Object.entries(agreement.pairs).map(([k, v]) => [k, { agree: v.agree, total: v.total, rate: v.total ? Number((v.agree / v.total).toFixed(3)) : null }])),
  },
  conductor: metrics.conductor,
  baseline: metrics.baseline,
  equalbudget: metrics.equalbudget,
  pareto: SYSTEMS.map((s) => ({ system: s, precision: metrics[s].supportedClaimPrecision, precisionCI95: metrics[s].precisionCI95, medianTokens: metrics[s].medianTokens, medianLatencySec: metrics[s].medianLatencySec, medianCostUsd: metrics[s].medianCostUsd })),
  // R6.3 fix: derive equal-budget accounting from the raw equal-budget
  // files themselves, not only index.json — a stale index (written before
  // the equal-budget pass finished) previously published 'n/a samples'
  // even for completed runs. Raw file fields win; index is the fallback.
  equalBudgetRuns: index.map((e) => {
    let eq = null;
    try { eq = JSON.parse(fs.readFileSync(path.join(rawDir, `${e.task}-equalbudget-r${e.rep}.json`), 'utf8')); } catch { eq = null; }
    const eqTokens = eq?.totalTokens ?? e.equalBudgetTokens ?? null;
    const condTokens = eq?.budgetTarget ?? e.conductorTokens ?? null;
    return {
      task: e.task, rep: e.rep,
      conductorTokens: condTokens,
      equalBudgetTokens: eqTokens,
      ratio: eq?.budgetRatio ?? (eqTokens && condTokens ? Number((eqTokens / condTokens).toFixed(3)) : e.equalBudgetRatio ?? null),
      samples: eq?.sampleCount ?? (Array.isArray(eq?.samples) ? eq.samples.length : e.equalBudgetSamples ?? null),
    };
  }),
  perVendor: {},
  falseSupports: auditRows.filter((r) => r.systemVerdict === 'supported' && r.finalLabel !== 'entailed').map((r) => ({ task: r.task, rep: r.rep, system: r.system, claim: r.claim, labels: { glm: r.labeler1, kimi: r.labeler2, deepseek: r.labeler3 }, finalLabel: r.finalLabel, rule: r.voteRule })),
  goldMisses: {},
  disagreementCount: disagreements.length,
  auditRows,
};
for (const t of tasks) {
  results.perVendor[t.id] = {};
  for (const s of SYSTEMS) results.perVendor[t.id][s] = vendorMetrics(s, t.id);
}
for (const system of SYSTEMS) {
  results.goldMisses[system] = [];
  for (const t of tasks) for (const g of (gold.tasks[t.id]?.gold || [])) {
    if (!perSystem[system].goldFound.has(`${t.id}:${g.claim}`)) results.goldMisses[system].push(`[${t.id}] ${g.claim}`);
  }
}
fs.writeFileSync(path.join(heldoutDir, 'results-heldout-r6.json'), JSON.stringify(results, null, 2));
fs.writeFileSync(path.join(heldoutDir, 'disagreements-r6.json'), JSON.stringify({ generatedAt: results.generatedAt, count: disagreements.length, disagreements }, null, 2));

const disMd = `# R6 Disagreement Inventory

Generated: ${results.generatedAt}
Preregistration: bench/heldout/PREREG-R6.md §5–§6

Non-unanimous rows: ${disagreements.length}/${agreement.total} (unanimous ${agreement.unanimous}, majority 2/3 ${agreement.majority}, 1-1-1 splits ${agreement.split111}).
Pairwise agreement: GLM–Kimi ${pct(results.labelerAgreement.pairs['glm-kimi'].rate)}, GLM–DeepSeek ${pct(results.labelerAgreement.pairs['glm-deepseek'].rate)}, Kimi–DeepSeek ${pct(results.labelerAgreement.pairs['kimi-deepseek'].rate)}.
Adjudication of 1-1-1 splits is human-style adjudication by published rules (PREREG-R6.md §6), applied by an agent — not human judges.

| # | Task | Rep | System | Claim | GLM | Kimi | DeepSeek | Final | Rule |
|---|---|---|---|---|---|---|---|---|---|
${disagreements.map((d, i) => `| ${i + 1} | ${d.task} | ${d.rep} | ${d.system} | ${d.claim.replace(/\|/g, '\\|')} | ${d.labels.glm} | ${d.labels.kimi} | ${d.labels.deepseek} | ${d.finalLabel} | ${d.rule} |`).join('\n')}
`;
fs.writeFileSync(path.join(heldoutDir, 'DISAGREEMENTS-R6.md'), disMd);

const sysRow = (s) => { const m = metrics[s]; return `| ${s} | ${m.claimsTotal} | ${m.claimsSupportedBySystem} | ${pct(m.supportedClaimPrecision)} (95% CI ${ci(m.precisionCI95)}, ${m.trueSupported}/${m.claimsSupportedBySystem}) | ${pct(m.falseSupportRate)} | ${m.goldFound}/${m.goldTotal} (${pct(m.goldRecall)}, 95% CI ${ci(m.goldRecallCI95)}) | ${m.trapsAsserted}/${m.trapTotal} | ${m.medianLatencySec}s | ${m.medianTokens ?? 'n/a'} | ${m.medianCostUsd === null ? 'n/a' : '$' + m.medianCostUsd} |`; };
const vrow = (id, sys) => { const v = results.perVendor[id][sys]; return `| ${id} | ${sys} | ${v.claimsTotal} | ${v.claimsSupportedBySystem} | ${pct(v.supportedClaimPrecision)} (95% CI ${ci(v.precisionCI95)}, ${v.trueSupported}/${v.claimsSupportedBySystem}) | ${v.goldFound}/${v.goldTotal} (${pct(v.goldRecall)}) | ${v.trapsAsserted}/${v.trapTotal} |`; };

const md = `# Held-out R6 evaluation — Conductor (CLBE-SF) vs Single-Prompt vs Equal-Budget Baselines

Generated: ${results.generatedAt}
Preregistration: bench/heldout/PREREG-R6.md (written before any R6 run; deviations, if any, are logged there §11)

## Why this exists

The R5 held-out (Supabase, Railway) was criticized for three gaps: only 2 vendors, 65.7% two-labeler agreement without human adjudication, and no equal-budget baseline. R6 is the preregistered fix: 4 new vendors, three-labeler majority vote with a published disagreement inventory and published-rule adjudication, and an equal-budget self-consistency baseline with a quality–cost Pareto comparison. The fail-closed gate (overlap >= 0.85 + per-span verbatim) is unchanged.

## Method

${results.method}

Labeler agreement: unanimous ${agreement.unanimous}/${agreement.total} (${pct(results.labelerAgreement.unanimousRate)}), majority 2/3 ${agreement.majority} (${pct(results.labelerAgreement.majorityRate)}), 1-1-1 splits ${agreement.split111}. Pairwise: GLM–Kimi ${pct(results.labelerAgreement.pairs['glm-kimi'].rate)}, GLM–DeepSeek ${pct(results.labelerAgreement.pairs['glm-deepseek'].rate)}, Kimi–DeepSeek ${pct(results.labelerAgreement.pairs['kimi-deepseek'].rate)}. Labeler coverage: ${auditRows.length}/${auditRows.length} rows carry all three labels (audit refuses to publish otherwise).

Snapshot hashes (sha256, first 16 hex): ${tasks.map((t) => t.pages.map((p) => `${p.file || p.url} ${p.sha256 || 'FAILED'}`).join('; ')).join(' | ')}.

## Results (combined, 4 vendors x 2 reps)

| System | Claims | Supported | Precision | False-support | Gold recall | Traps | Median latency | Median tokens | Median cost |
|---|---|---|---|---|---|---|---|---|---|
${SYSTEMS.map(sysRow).join('\n')}

## Quality–cost Pareto

| System | Precision | 95% CI | Median tokens/audit | Median latency |
|---|---|---|---|---|
${results.pareto.map((p) => `| ${p.system} | ${pct(p.precision)} | ${ci(p.precisionCI95)} | ${p.medianTokens ?? 'n/a'} | ${p.medianLatencySec}s |`).join('\n')}

Equal-budget achieved ratios (equal-budget tokens / Conductor tokens): ${results.equalBudgetRuns.map((e) => `${e.task} r${e.rep}: ${e.ratio ?? 'n/a'} (${e.samples ?? 'n/a'} samples)`).join('; ')}.

## Per-vendor

| Vendor | System | Claims | Supported | Precision | Gold recall | Traps |
|---|---|---|---|---|---|---|
${tasks.map((t) => SYSTEMS.map((s) => vrow(t.id, s)).join('\n')).join('\n')}

### Gold misses

${SYSTEMS.map((s) => `**${s}:**\n${results.goldMisses[s].length ? results.goldMisses[s].map((m) => '- ' + m).join('\n') : '- none'}`).join('\n\n')}

### False supports (system-supported, audit not entailed)

${results.falseSupports.length ? results.falseSupports.map((f) => `- [${f.system}/${f.task} r${f.rep}] "${f.claim}" (GLM ${f.labels.glm}, Kimi ${f.labels.kimi}, DeepSeek ${f.labels.deepseek} -> ${f.finalLabel}, ${f.rule})`).join('\n') : '- none'}

## Disagreements

${disagreements.length} non-unanimous rows are published in full: \`bench/heldout/disagreements-r6.json\` + \`bench/heldout/DISAGREEMENTS-R6.md\`. Adjudication of 1-1-1 splits is human-style adjudication by published rules (PREREG-R6.md §6), applied by an agent — not human judges.

## Caveats

- **n:** 4 vendors x 2 repetitions = 8 audits per system, 32 gold claims, 12 traps. Wilson 95% CIs remain wide for per-vendor cells; combined cells are the primary readout.
- **Snapshot transport:** this VM resolves DNS through a fake-IP egress proxy; snapshots were pinned with the tools/fetch_url.js code path using its documented CONDUCTOR_ALLOW_FAKEIP_DNS=1 opt-in, with curl fallback (identical UA/headers/redirect/body caps, verbatim extractPage) where fetchUrl timed out. Transport + capture timestamp per page: bench/heldout/tasks-heldout-r6.json. PlanetScale's security slot uses its docs security page (planetscale.com/security is a site 404; trust.planetscale.com returned a 0-char JS shell on both transports).
- **Live pages vs pinned snapshots:** Conductor reads live vendor pages; audit labels against the pinned snapshot corpus. Status/incident claims can drift between snapshot (2026-12-06 ~11:12 WIB) and run time.
- **Labeler routes:** GLM-5.3-Flash + Kimi-K3.1-Pro via NVIDIA direct; DeepSeek V4.1 Flash via 9Router (tdai/tdai-deepseek-v4.1-flash primary, tokenharbor/deepseek-v4.1-flash:free fallback; primary swapped 2026-12-07 after tokenharbor returned HTTP 429 on probes, PREREG-R6.md §11) because the NVIDIA-direct route returned HTTP 410 (end-of-life 2026-11-16) and the Multos adapter upstream returned 429, verified 2026-12-06 before labeling (PREREG-R6.md §5 + §11 deviation log). Per-row routes are recorded in results-heldout-r6.json.
- **Equal-budget accounting:** budget target = Conductor total tokens (prompt+completion) for the same task+rep; equal-budget tokens are summed from provider usage across samples; the 12-sample cap and achieved ratios are reported above.
- **Equal-budget provider outage (R6.3 deviation, PREREG-R6.md §11):** during the final sampling window the equal-budget route (mmg/MiniMax-M3 via 9Router) returned sustained HTTP 404 ("No active credentials for provider: minimax-code-global") / 503 errors. Runs that had not reached their budget were finalized from their checkpointed samples under the identical preregistered aggregation rule (bench/heldout/finalize-eq-r63.mjs), each flagged budgetReached:false in its raw file; achieved ratios per run are reported in the Pareto section above and must be read with the equal-budget metrics (a ratio below 1.0 means that run's baseline saw proportionally less sampling budget than Conductor). Sample counts per run are published alongside every ratio; no vendor is reported with zero equal-budget claims.

## Reproduce

\`\`\`bash
CONDUCTOR_ALLOW_FAKEIP_DNS=1 node bench/heldout/snapshot-heldout-r6.mjs
node bench/heldout/verify-gold-r6.mjs
node bench/heldout/run-heldout-r6.mjs
node bench/heldout/audit-heldout-r6.mjs
\`\`\`

Raw per-run outputs: \`bench/heldout/raw-r6/\`. Per-claim labels: \`bench/heldout/results-heldout-r6.json\` (auditRows).
Gold checklist + traps: \`bench/heldout/gold-heldout-r6.json\`. Preregistration: \`bench/heldout/PREREG-R6.md\`.
`;
fs.writeFileSync(path.join(heldoutDir, 'HELDOUT-R6.md'), md);
console.log(JSON.stringify({ metrics, labelerAgreement: results.labelerAgreement, disagreementCount: disagreements.length }, null, 2));
