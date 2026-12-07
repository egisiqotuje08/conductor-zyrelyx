// Held-out R6 snapshot: 4 vendors never used in development, the 10-task
// benchmark (cloudflare, github, stripe, notion, linear, vercel, datadog,
// pagerduty, mongodb, snowflake), or the R5 held-out (supabase, railway):
// Fly.io, Neon, PlanetScale, Render. Vercel was rejected for R6 because it
// is already a 10-task benchmark vendor.
// Pattern: bench/heldout/snapshot-heldout.mjs (fetchUrl from
// tools/fetch_url.js, text capped at 8000 chars by fetchUrl, sha256 first-16
// hex + full sha256 + capture timestamp recorded per page). Sandbox note:
// this VM resolves DNS via a fake-IP proxy, so CONDUCTOR_ALLOW_FAKEIP_DNS=1
// (the opt-in already in tools/fetch_url.js) is required; when fetchUrl's 8s
// deadline still times out through the proxy, transport falls back to curl
// with the identical UA/headers/redirect/body-cap, and extraction uses the
// extractPage/decodeHtmlEntities/normalizeWhitespace code copied verbatim
// from tools/fetch_url.js. Transport per page is recorded in
// tasks-heldout-r6.json. Old tasks-heldout.json / snapshots are untouched.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
const require = createRequire(import.meta.url);
const { fetchUrl } = require('../../tools/fetch_url.js');

// --- extraction code copied verbatim from tools/fetch_url.js ---
const HTML_ENTITIES = new Map([['amp','&'],['lt','<'],['gt','>'],['quot','"'],['apos',"'"],['nbsp',' '],['ensp',' '],['emsp',' '],['thinsp',' '],['ndash','–'],['mdash','—'],['lsquo','‘'],['rsquo','’'],['ldquo','“'],['rdquo','”'],['hellip','…'],['bull','•'],['copy','©'],['reg','®'],['trade','™'],['euro','€'],['pound','£'],['yen','¥'],['cent','¢'],['sect','§'],['para','¶'],['middot','·'],['times','×'],['divide','÷'],['plusmn','±'],['deg','°'],['micro','µ'],['frac12','½'],['frac14','¼'],['frac34','¾']]);
function decodeHtmlEntities(value){return value.replace(/&(#(?:x[0-9a-f]+|\d+)|[a-z][a-z0-9]+);/gi,(match,entity)=>{if(entity[0]!=='#'){return HTML_ENTITIES.get(entity.toLowerCase())??match;}const isHex=entity[1]==='x'||entity[1]==='X';const codePoint=Number.parseInt(entity.slice(isHex?2:1),isHex?16:10);if(!Number.isInteger(codePoint)||codePoint<=0||codePoint>0x10ffff||(codePoint>=0xd800&&codePoint<=0xdfff)){return '�';}try{return String.fromCodePoint(codePoint);}catch{return '�';}});}
function normalizeWhitespace(value){return value.replace(/\s+/gu,' ').trim();}
function extractPage(html){const titleMatch=/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(html);const titleSource=titleMatch?titleMatch[1].replace(/<[^>]*>/g,' '):'';const bodySource=html.replace(/<!--[\s\S]*?-->/g,' ').replace(/<(script|style|noscript|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,' ').replace(/<head\b[^>]*>[\s\S]*?<\/head\s*>/gi,' ').replace(/<title\b[^>]*>[\s\S]*?<\/title\s*>/gi,' ').replace(/<br\b[^>]*\/?>/gi,' ').replace(/<[^>]*>/g,' ');return{title:normalizeWhitespace(decodeHtmlEntities(titleSource)),text:normalizeWhitespace(decodeHtmlEntities(bodySource))};}
// --- end verbatim copy ---

const UA = 'Conductor/1.0 (multi-agent research console; +https://github.com/egisiqotuje08/conductor-zyrelyx)';
function curlFetch(url) {
  const meta = execFileSync('curl', ['-sS', '-m', '60', '-L', '--max-redirs', '3',
    '-A', UA, '-H', 'Accept: text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5', '-H', 'Accept-Language: en',
    '-o', '/tmp/heldout-r6-page.bin', '-w', '%{http_code} %{url_effective} %{content_type}', url], { encoding: 'utf8' });
  const [status, finalUrl, ...ct] = meta.trim().split(' ');
  let bytes = fs.readFileSync('/tmp/heldout-r6-page.bin');
  if (bytes.length > 200 * 1024) bytes = bytes.subarray(0, 200 * 1024); // MAX_BODY_BYTES cap, as readLimitedBody
  const charsetMatch = /\bcharset\s*=\s*["']?([^;"'\s]+)/i.exec(ct.join(' ') || '');
  let html;
  try { html = new TextDecoder(charsetMatch ? charsetMatch[1] : 'utf-8', { fatal: false }).decode(bytes); }
  catch { html = new TextDecoder('utf-8', { fatal: false }).decode(bytes); }
  const page = extractPage(html);
  const text = page.text.length > 8000 ? page.text.slice(0, 8000) : page.text; // MAX_TEXT_CHARS, as fetchUrl
  return { finalUrl, status: Number(status), title: page.title, text };
}

const TASKS = [
  { id: 'flyio', vendor: 'Fly.io', urls: ['https://fly.io/docs/about/pricing/', 'https://fly.io/security', 'https://status.flyio.net/'] },
  { id: 'neon', vendor: 'Neon', urls: ['https://neon.com/pricing', 'https://neon.com/security', 'https://neonstatus.com/'] },
  { id: 'planetscale', vendor: 'PlanetScale', urls: ['https://planetscale.com/pricing', 'https://planetscale.com/docs/security', 'https://www.planetscalestatus.com/'] }, // planetscale.com/security returned the site 404 page on 2026-12-06; trust.planetscale.com returned a 0-char JS shell via both transports on 2026-12-06, so the server-rendered docs security page is used instead
  { id: 'render', vendor: 'Render', urls: ['https://render.com/pricing', 'https://render.com/security', 'https://status.render.com/'] },
];
const benchDir = path.join(import.meta.dirname, '..');
const out = [];
for (const task of TASKS) {
  const pages = [];
  for (const url of task.urls) {
    let r = null, transport = 'fetchUrl';
    for (let a = 1; a <= 3 && !r; a++) {
      try { r = await fetchUrl(url); } catch (e) { console.log(task.id, url, `fetchUrl attempt ${a} FAIL`, String(e.message || e).slice(0, 80)); }
    }
    if (!r) { transport = 'curl-fallback'; try { r = curlFetch(url); } catch (e) { pages.push({ url, error: String(e.message || e), capturedAt: new Date().toISOString() }); console.log(task.id, url, 'curl FAIL', String(e.message || e).slice(0, 120)); continue; } }
    const text = (r.text || '').slice(0, 60000);
    const sha256Full = crypto.createHash('sha256').update(text).digest('hex');
    const hash = sha256Full.slice(0, 16);
    const file = `snapshots/${task.id}-${pages.length}.txt`;
    fs.writeFileSync(path.join(benchDir, file), text);
    pages.push({ url, finalUrl: r.finalUrl || url, status: r.status, title: r.title || '', chars: text.length, sha256: hash, sha256Full, capturedAt: new Date().toISOString(), file, transport });
    console.log(task.id, url, 'OK', transport, text.length, hash);
  }
  out.push({ ...task, pages });
}
fs.writeFileSync(path.join(import.meta.dirname, 'tasks-heldout-r6.json'), JSON.stringify(out, null, 2));
console.log('tasks-heldout-r6.json written');
