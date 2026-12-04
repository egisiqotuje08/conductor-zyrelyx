// bench/judge.mjs — independent re-judging with two model families.
// Usage: node bench/judge.mjs <model> <outfile>
import fs from 'node:fs';
import path from 'node:path';

const model = process.argv[2];
const outfile = process.argv[3] || `judge-${model}.md`;
const MULTOS = process.env.MULTOS_BASE || 'http://127.0.0.1:18091/v1';
const pack = fs.readFileSync(path.join(import.meta.dirname, 'judge-pack.md'), 'utf8');

const system = [
  'You are an independent hackathon judge: a practicing engineer evaluating entries for a $15,000 winner-takes-all prize among 236 participants.',
  'Score strictly by the official rubric. Be calibrated and skeptical: 9.5+ means near-flawless evidence on that criterion; 7 means competent prototype; 5 means generic demo.',
  'Judge only the evidence in the pack. Do not reward claims without artifacts. Penalize unproven assertions.',
  'Output format exactly:',
  'Architecture: X.X/10 — justification',
  'Innovation: X.X/10 — justification',
  'Utility: X.X/10 — justification',
  'Demo: X.X/10 — justification',
  'Weighted total: X.XX/10',
  'Rank prediction: N of 236 (range A–B)',
  'Weakest points & fixes: numbered list, most damaging first, each with a concrete fix',
  'Verdict: one paragraph — would this win? what single change would most raise the score?',
].join('\n');

const res = await fetch(`${MULTOS}/chat/completions`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(process.env.MULTOS_KEY ? { Authorization: `Bearer ${process.env.MULTOS_KEY}` } : {}) },
  body: JSON.stringify({
    model,
    stream: false,
    temperature: 0.2,
    max_tokens: 8000,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: pack },
    ],
  }),
});
if (!res.ok) throw new Error(`judge HTTP ${res.status}: ${await res.text()}`);
const data = await res.json();
const _msg = data.choices?.[0]?.message || {}; if (!_msg.content && _msg.reasoning_content) _msg.content = _msg.reasoning_content;
const content = data.choices?.[0]?.message?.content || '';
fs.writeFileSync(path.join(import.meta.dirname, outfile), `# Independent judge: ${model}\n\n${content}\n`);
console.log(content.slice(0, 2500));
