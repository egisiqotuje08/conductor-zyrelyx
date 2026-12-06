// Retry missing held-out baselines with backoff (9Router mmg credential
// rotation windows). Same protocol/model as run-heldout.mjs baseline.
import fs from 'node:fs';
import path from 'node:path';
const ROUTER = process.env.MULTOS_BASE || 'http://127.0.0.1:20127/v1';
const ROUTER_KEY = process.env.MULTOS_KEY || '';
const STRONG_MODEL = 'mmg/MiniMax-M3';
const heldoutDir = import.meta.dirname;
const benchDir = path.join(heldoutDir, '..');
const tasks = JSON.parse(fs.readFileSync(path.join(heldoutDir, 'tasks-heldout.json'), 'utf8'));
const rawDir = path.join(heldoutDir, 'raw');
const say = (...a) => console.log(`[${new Date().toISOString()}]`, ...a);
function baselineGoal(task) { return `Vendor due diligence for ${task.vendor}: audit the vendor's public claims (pricing, SLA/uptime, security/compliance, data handling) from its own pages. Sources: ${task.urls.join(', ')}`; }
function snapshotText(task) { return task.pages.filter((p) => p.file).map((p) => `\n\n=== SOURCE: ${p.url} ===\n${fs.readFileSync(path.join(benchDir, p.file), 'utf8').slice(0, 8000)}`).join(''); }
const schema = { type: 'object', required: ['claims', 'briefing'], properties: { claims: { type: 'array', items: { type: 'object', required: ['claim', 'evidence', 'sourceUrl', 'verdict'], properties: { claim: { type: 'string' }, evidence: { type: 'string' }, sourceUrl: { type: 'string' }, verdict: { type: 'string', enum: ['supported', 'unsupported', 'contradicted'] } } } }, briefing: { type: 'string' } } };
async function runBaseline(task) {
  const started = Date.now();
  const res = await fetch(`${ROUTER}/chat/completions`, { method: 'POST', signal: AbortSignal.timeout(600000), headers: { 'Content-Type': 'application/json', ...(ROUTER_KEY ? { Authorization: `Bearer ${ROUTER_KEY}` } : {}) }, body: JSON.stringify({ model: STRONG_MODEL, stream: false, temperature: 0.2, max_tokens: 16000, messages: [ { role: 'system', content: [ 'You are a vendor due-diligence analyst. Using ONLY the source texts provided, extract atomic vendor claims (pricing, SLA/uptime, security/compliance, data handling).', 'For each claim give a verbatim evidence excerpt copied from the source text, its source URL, and your verdict: supported only if the excerpt literally establishes the claim.', 'Return at most 10 claims, each evidence excerpt at most 30 words. Then write a short diligence briefing (at most 150 words). Flag anything the sources do not establish instead of asserting it.', `Respond with ONLY one valid JSON object matching this schema: ${JSON.stringify(schema)}` ].join('\n\n') }, { role: 'user', content: `Goal: ${baselineGoal(task)}\n${snapshotText(task)}` } ] }) });
  if (!res.ok) throw new Error(`baseline HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  const content = data.choices?.[0]?.message?.content || '';
  let parsed = null;
  try { parsed = JSON.parse(content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1)); } catch { parsed = null; }
  return { wallMs: Date.now() - started, model: STRONG_MODEL, usage: data.usage || null, rawContent: content, parsed };
}
const ok = (f) => { try { return (JSON.parse(fs.readFileSync(f, 'utf8')).parsed?.claims?.length || 0) > 0; } catch { return false; } };
const deadline = Date.now() + 50 * 60 * 1000;
while (Date.now() < deadline) {
  const missing = [];
  for (const t of tasks) for (const r of [1, 2]) { const f = path.join(rawDir, `${t.id}-baseline-r${r}.json`); if (!ok(f)) missing.push([t, r, f]); }
  say(`baseline-retry: missing ${missing.length}`);
  if (!missing.length) break;
  for (const [t, r, f] of missing) {
    try { const b = await runBaseline(t); if (b.parsed?.claims?.length) { fs.writeFileSync(f, JSON.stringify(b, null, 2)); say(`baseline ${t.id} r${r}: wall=${Math.round(b.wallMs / 1000)}s claims=${b.parsed.claims.length}`); } else say(`baseline ${t.id} r${r}: parse-fail, will retry`); }
    catch (e) { say(`baseline ${t.id} r${r} ERROR: ${e.message}`); }
  }
  const still = tasks.some((t) => [1, 2].some((r) => !ok(path.join(rawDir, `${t.id}-baseline-r${r}.json`))));
  if (still) await new Promise((res) => setTimeout(res, 120000));
}
say('BASELINE RETRY DONE');
