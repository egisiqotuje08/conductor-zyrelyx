import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const require = createRequire(import.meta.url);
const { fetchUrl } = require('../tools/fetch_url.js');

const TASKS = [
  { id: 'cloudflare', vendor: 'Cloudflare', urls: ['https://www.cloudflare.com/plans/', 'https://www.cloudflare.com/trust-hub/', 'https://www.cloudflarestatus.com/'] },
  { id: 'github', vendor: 'GitHub', urls: ['https://github.com/pricing', 'https://github.com/security', 'https://www.githubstatus.com/'] },
  { id: 'stripe', vendor: 'Stripe', urls: ['https://stripe.com/pricing', 'https://stripe.com/security', 'https://status.stripe.com/'] },
  { id: 'notion', vendor: 'Notion', urls: ['https://www.notion.com/pricing', 'https://www.notion.com/security', 'https://status.notion.so/'] },
  { id: 'linear', vendor: 'Linear', urls: ['https://linear.app/pricing', 'https://linear.app/security'] },
  { id: 'vercel', vendor: 'Vercel', urls: ['https://vercel.com/pricing', 'https://vercel.com/security', 'https://www.vercel-status.com/'] },
];

fs.mkdirSync(path.join(import.meta.dirname, 'snapshots'), { recursive: true });
const out = [];
for (const task of TASKS) {
  const pages = [];
  for (const url of task.urls) {
    try {
      const r = await fetchUrl(url);
      const text = (r.text || '').slice(0, 60000);
      const hash = crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);
      const file = `snapshots/${task.id}-${pages.length}.txt`;
      fs.writeFileSync(path.join(import.meta.dirname, file), text);
      pages.push({ url, finalUrl: r.finalUrl || url, status: r.status, title: r.title || '', chars: text.length, sha256: hash, file });
      console.log(task.id, url, 'OK', text.length);
    } catch (e) {
      pages.push({ url, error: String(e.message || e) });
      console.log(task.id, url, 'FAIL', String(e.message || e).slice(0, 120));
    }
  }
  out.push({ ...task, pages });
}
fs.writeFileSync(path.join(import.meta.dirname, 'tasks.json'), JSON.stringify(out, null, 2));
console.log('tasks.json written');
