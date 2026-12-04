// bench/snapshot-append.mjs — append new benchmark tasks without
// re-fetching (and thereby changing) the already-pinned snapshots.
// Usage: node bench/snapshot-append.mjs
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const require = createRequire(import.meta.url);
const { fetchUrl } = require('../tools/fetch_url.js');

const NEW_TASKS = [
  { id: 'datadog', vendor: 'Datadog', urls: ['https://www.datadoghq.com/pricing/', 'https://www.datadoghq.com/security/', 'https://status.datadoghq.com/'] },
  { id: 'pagerduty', vendor: 'PagerDuty', urls: ['https://www.pagerduty.com/pricing/', 'https://www.pagerduty.com/security/', 'https://status.pagerduty.com/'] },
  { id: 'mongodb', vendor: 'MongoDB', urls: ['https://www.mongodb.com/pricing', 'https://www.mongodb.com/security', 'https://status.cloud.mongodb.com/'] },
  { id: 'snowflake', vendor: 'Snowflake', urls: ['https://www.snowflake.com/pricing/', 'https://www.snowflake.com/security/', 'https://status.snowflake.com/'] },
];

const benchDir = import.meta.dirname;
const tasksPath = path.join(benchDir, 'tasks.json');
const tasks = JSON.parse(fs.readFileSync(tasksPath, 'utf8'));
for (const task of NEW_TASKS) {
  if (tasks.some((t) => t.id === task.id)) { console.log(task.id, 'already present, skipping'); continue; }
  const pages = [];
  for (const url of task.urls) {
    try {
      const r = await fetchUrl(url);
      const text = (r.text || '').slice(0, 60000);
      const hash = crypto.createHash('sha256').update(text).digest('hex').slice(0, 16);
      const file = `snapshots/${task.id}-${pages.length}.txt`;
      fs.writeFileSync(path.join(benchDir, file), text);
      pages.push({ url, finalUrl: r.finalUrl || url, status: r.status, title: r.title || '', chars: text.length, sha256: hash, file });
      console.log(task.id, url, 'OK', text.length);
    } catch (e) {
      pages.push({ url, error: String(e.message || e) });
      console.log(task.id, url, 'FAIL', String(e.message || e).slice(0, 120));
    }
  }
  tasks.push({ ...task, pages });
}
fs.writeFileSync(tasksPath, JSON.stringify(tasks, null, 2));
console.log('tasks.json now has', tasks.length, 'tasks');
