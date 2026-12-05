import fs from 'node:fs';
import * as entailment from '../engine/entailment.js';
const r = JSON.parse(fs.readFileSync(new URL('./results.json', import.meta.url), 'utf8'));
const ent = r.auditRows.filter(x => x.system === 'conductor' && x.systemVerdict === 'supported' && x.labeler1 === 'entailed' && x.labeler2 === 'not_entailed').slice(0, 6);
const not = r.auditRows.filter(x => x.labeler1 === 'not_entailed' && x.labeler2 === 'not_entailed' && x.evidence).slice(0, 6);
const rows = [...ent.map(x => ({ ...x, expect: 'entailed' })), ...not.map(x => ({ ...x, expect: 'not_entailed' }))];
const nvidiaKey = fs.readFileSync('/home/hatch/.config/zyrelyx/nvidia.key', 'utf8').trim();
const routerKey = fs.readFileSync('/home/hatch/.config/zyrelyx/audit-labeler2.key', 'utf8').trim();
const candidates = [
  { name: 'kimi-k3.1-pro', base: 'https://integrate.api.nvidia.com/v1', model: 'moonshotai/kimi-k3.1-pro', key: nvidiaKey },
  { name: 'mistral-large-4', base: 'https://integrate.api.nvidia.com/v1', model: 'mistralai/mistral-large-4-1t-a52b', key: nvidiaKey },
  { name: 'slm-deepseek-v4-flash', base: 'http://127.0.0.1:20127/v1', model: 'slm/deepseek-v4-flash:free', key: routerKey },
];
async function label(c, claim, evidence) {
  const prompt = entailment.blindEntailmentPrompt(claim, evidence);
  for (let a = 0; a < 4; a += 1) {
    try {
      const res = await fetch(`${c.base}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${c.key}` },
        body: JSON.stringify({ model: c.model, temperature: 0, stream: false, max_tokens: 4000, messages: [{ role: 'system', content: prompt.system }, { role: 'user', content: prompt.user }] }),
        signal: AbortSignal.timeout(180000),
      });
      if (!res.ok) { await new Promise(s => setTimeout(s, 15000)); continue; }
      const d = await res.json();
      const content = d.choices?.[0]?.message?.content || '';
      const p = JSON.parse(content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1));
      return p.label;
    } catch { await new Promise(s => setTimeout(s, 15000)); }
  }
  return null;
}
for (const c of candidates) {
  let ok = 0; const out = [];
  for (const x of rows) {
    const l = await label(c, x.claim, x.evidence);
    const good = l === x.expect || (x.expect === 'not_entailed' && l !== 'entailed' && l !== null);
    if (good) ok += 1;
    out.push(`${x.expect}->${l}`);
  }
  console.log(c.name, `${ok}/12`, out.join(' '));
}
