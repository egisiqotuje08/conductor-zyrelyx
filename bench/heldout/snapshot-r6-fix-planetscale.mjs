// R6 snapshot fix (2026-12-06): planetscale.com/security returned the site
// 404 page ("Sorry, that page could not be found"), so the PlanetScale
// security slot is re-pinned from https://planetscale.com/docs/security using the
// identical method as snapshot-heldout-r6.mjs (fetchUrl, curl fallback with
// identical UA/headers/caps + verbatim extractPage). Updates
// snapshots/planetscale-1.txt and the planetscale pages[1] entry in
// tasks-heldout-r6.json (url, finalUrl, status, title, chars, sha256,
// sha256Full, capturedAt, transport). No other page is touched.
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
  if (bytes.length > 200 * 1024) bytes = bytes.subarray(0, 200 * 1024);
  const charsetMatch = /\bcharset\s*=\s*["']?([^;"'\s]+)/i.exec(ct.join(' ') || '');
  let html;
  try { html = new TextDecoder(charsetMatch ? charsetMatch[1] : 'utf-8', { fatal: false }).decode(bytes); }
  catch { html = new TextDecoder('utf-8', { fatal: false }).decode(bytes); }
  const page = extractPage(html);
  const text = page.text.length > 8000 ? page.text.slice(0, 8000) : page.text;
  return { finalUrl, status: Number(status), title: page.title, text };
}

const url = 'https://planetscale.com/docs/security';
let r = null, transport = 'fetchUrl';
for (let a = 1; a <= 3 && !r; a++) {
  try { r = await fetchUrl(url); } catch (e) { console.log('planetscale', url, `fetchUrl attempt ${a} FAIL`, String(e.message || e).slice(0, 80)); }
}
if (!r) { transport = 'curl-fallback'; r = curlFetch(url); }
const text = (r.text || '').slice(0, 60000);
const sha256Full = crypto.createHash('sha256').update(text).digest('hex');
const benchDir = path.join(import.meta.dirname, '..');
fs.writeFileSync(path.join(benchDir, 'snapshots/planetscale-1.txt'), text);
const tasksPath = path.join(import.meta.dirname, 'tasks-heldout-r6.json');
const tasks = JSON.parse(fs.readFileSync(tasksPath, 'utf8'));
const ps = tasks.find((t) => t.id === 'planetscale');
ps.urls[1] = url;
ps.pages[1] = { url, finalUrl: r.finalUrl || url, status: r.status, title: r.title || '', chars: text.length, sha256: sha256Full.slice(0, 16), sha256Full, capturedAt: new Date().toISOString(), file: 'snapshots/planetscale-1.txt', transport };
fs.writeFileSync(tasksPath, JSON.stringify(tasks, null, 2));
console.log('planetscale', url, 'OK', transport, text.length, sha256Full.slice(0, 16));
