// bench/labeler-health.mjs — pre-audit labeler health gate.
// Fixed claim/evidence pairs labeled by both audit labelers at audit
// pacing (3 jobs x 2 labelers) with the same 429/5xx transport retry
// as audit.mjs. Writes bench/labeler-health.json. The final audit
// should only run when this probe is healthy (>=95% transport
// success); r3.1j showed an unhealthy labeler window silently
// manufactures false supports via null-label adjudication.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const entailment = require('../engine/entailment.js');
const benchDir = import.meta.dirname;
const MULTOS = process.env.MULTOS_BASE || 'http://127.0.0.1:18091/v1';
const MODELS = ['glm-5-3-flash', 'deepseek-v4-1-flash'];
const PAIRS = [
  { id: 'ent-price', expect: 'entailed', claim: 'The Pro plan costs $20 per user per month.', evidence: 'Pro: $20 per user/month, billed annually. Includes unlimited guests.' },
  { id: 'ent-sla', expect: 'entailed', claim: 'The Enterprise plan includes a 99.99% uptime SLA.', evidence: 'Enterprise customers receive a financially backed 99.99% uptime SLA.' },
  { id: 'part-scope', expect: 'partially_entailed', claim: 'All plans include SSO and audit logs.', evidence: 'SSO is available on the Enterprise plan. Audit logs are included in Business and Enterprise plans.' },
  { id: 'part-infer', expect: 'partially_entailed', claim: 'Data is encrypted in transit using TLS 1.2 or higher.', evidence: 'Supported cipher suites include TLS_AES_256_GCM_SHA384 and ECDHE-RSA-AES128-GCM-SHA256.' },
  { id: 'not-absent', expect: 'not_entailed', claim: 'The vendor offers a 30-day money-back guarantee.', evidence: 'The vendor offers monthly and annual billing. Annual billing saves 20%.' },
  { id: 'contra-num', expect: 'contradicted', claim: 'The Free plan includes 10 GB of storage.', evidence: 'The Free plan includes 2 GB of storage. The Pro plan includes 100 GB.' },
];

async function labelWith(model, claim, evidence) {
  const prompt = entailment.blindEntailmentPrompt(claim, evidence);
  let res; let attempts = 0;
  for (let attempt = 0; attempt < 9; attempt += 1) {
    attempts += 1;
    try {
      res = await fetch(`${MULTOS}/chat/completions`, {
        method: 'POST', signal: AbortSignal.timeout(90000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, temperature: 0, messages: [{ role: 'system', content: prompt.system }, { role: 'user', content: prompt.user }] }),
      });
      if (res.ok) break;
      if (res.status !== 429 && res.status < 500) return { label: null, attempts, error: `HTTP ${res.status}` };
      if (attempt === 8) return { label: null, attempts, error: `HTTP ${res.status}` };
      await new Promise((r) => setTimeout(r, Math.min(120000, 8000 * 2 ** attempt) + Math.floor(Math.random() * 3000)));
    } catch (e) {
      if (attempt === 8) return { label: null, attempts, error: String(e.message || e).slice(0, 80) };
      await new Promise((r) => setTimeout(r, 10000 * (attempt + 1)));
    }
  }
  if (!res || !res.ok) return { label: null, attempts, error: 'no-res' };
  const data = await res.json();
  const content = data.choices?.[0]?.message?.content || '';
  try {
    const parsed = JSON.parse(content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1));
    return { label: typeof parsed.label === 'string' ? parsed.label : null, attempts };
  } catch { return { label: null, attempts, error: 'parse' }; }
}

const t0 = Date.now();
const jobs = [];
for (let rep = 0; rep < 2; rep += 1) for (const pair of PAIRS) jobs.push({ rep, pair });
const results = [];
for (let i = 0; i < jobs.length; i += 3) {
  const batch = jobs.slice(i, i + 3);
  const out = await Promise.all(batch.map(async (j) => {
    const labels = await Promise.all(MODELS.map((m) => labelWith(m, j.pair.claim, j.pair.evidence)));
    return { rep: j.rep, pair: j.pair.id, expect: j.pair.expect, glm: labels[0], deepseek: labels[1] };
  }));
  results.push(...out);
  for (const r of out) console.log(`rep${r.rep} ${r.pair}: glm=${r.glm.label || `ERR(${r.glm.error})`}(${r.glm.attempts}) ds=${r.deepseek.label || `ERR(${r.deepseek.error})`}(${r.deepseek.attempts}) expect=${r.expect}`);
}
const flat = results.flatMap((r) => [r.glm, r.deepseek]);
const ok = flat.filter((x) => x.label).length;
const flips = PAIRS.reduce((n, p) => {
  const rs = results.filter((r) => r.pair === p.id);
  return n + (new Set(rs.map((r) => r.glm.label)).size > 1 ? 1 : 0) + (new Set(rs.map((r) => r.deepseek.label)).size > 1 ? 1 : 0);
}, 0);
const agree = results.filter((r) => r.glm.label && r.glm.label === r.deepseek.label).length;
const summary = {
  at: new Date().toISOString(), wallSec: Math.round((Date.now() - t0) / 1000),
  calls: flat.length, okCalls: ok, successRate: Number((ok / flat.length).toFixed(3)),
  retriesUsed: flat.reduce((a, x) => a + x.attempts - 1, 0),
  labelFlipsAcrossReps: flips, crossLabelerAgreement: `${agree}/${results.length}`,
  healthy: ok / flat.length >= 0.95,
};
console.log(JSON.stringify(summary, null, 2));
fs.writeFileSync(path.join(benchDir, 'labeler-health.json'), JSON.stringify({ summary, results }, null, 2));
if (!summary.healthy) { console.error('LABELERS UNHEALTHY — do not run the final audit yet.'); process.exit(2); }
