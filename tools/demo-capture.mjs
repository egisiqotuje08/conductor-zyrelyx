// tools/demo-capture.mjs — fresh screenshots + demo video of the live site.
// Drives https://conductor.xawd.my.id through a real vendor_diligence run:
// home -> benchmark panel -> plan checkpoint -> live trace -> evidence ->
// final briefing. Writes bench/evidence/shots/*.png and a raw webm +
// segment timestamps (JSON) for the ffmpeg render step.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);
const pw = require('/home/hatch/workspace/news-ads/node_modules/playwright-core');

const SITE = 'https://conductor.xawd.my.id';
const shotsDir = path.join(import.meta.dirname, '..', 'bench', 'evidence', 'shots');
const videoDir = '/home/hatch/workspace/zyrelyx/video/raw-v2';
fs.mkdirSync(shotsDir, { recursive: true });
fs.mkdirSync(videoDir, { recursive: true });

const segments = [];
const t0 = Date.now();
const mark = (name) => { segments.push({ name, atSec: (Date.now() - t0) / 1000 }); console.log(`[seg] ${name} @ ${((Date.now() - t0) / 1000).toFixed(1)}s`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function launch() {
  // Chromium reaches the live site through tools/proxy-relay.mjs (127.0.0.1:18080),
  // which chains to this VM's authenticated egress proxy.
  return pw.chromium.launch({
    executablePath: '/home/hatch/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome',
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
    proxy: { server: 'http://127.0.0.1:18080' },
  });
}

const browser = await launch();
try {
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    recordVideo: { dir: videoDir, size: { width: 1280, height: 800 } },
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(60000);

  mark('home');
  await page.goto(SITE, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#health-status');
  await sleep(2500);
  await page.screenshot({ path: path.join(shotsDir, '01-home.png') });

  mark('benchmark');
  await page.locator('#benchmark-heading').scrollIntoViewIfNeeded();
  await sleep(2000);
  await page.screenshot({ path: path.join(shotsDir, '02-benchmark.png') });

  mark('start-run');
  await page.locator('#run-form').scrollIntoViewIfNeeded();
  await page.selectOption('#workflow', 'vendor_diligence');
  await page.fill('#goal', 'Audit Cloudflare as a vendor: extract its service scope, pricing model, and reliability commitments, with verbatim evidence for every claim.');
  await page.fill('#sources', 'https://www.cloudflare.com/plans/');
  const auto = await page.isChecked('#auto-approve');
  if (auto) await page.uncheck('#auto-approve');
  await sleep(1200);
  await page.click('#run-button');

  mark('checkpoint');
  await page.waitForSelector('#checkpoint-panel:not([hidden])', { timeout: 180000 }).catch(async () => {
    await page.waitForFunction(() => {
      const el = document.querySelector('#checkpoint-panel');
      return el && !el.hidden && el.offsetParent !== null;
    }, null, { timeout: 180000 });
  });
  await page.locator('#checkpoint-panel').scrollIntoViewIfNeeded();
  await sleep(2500);
  await page.screenshot({ path: path.join(shotsDir, '03-checkpoint.png') });
  await page.click('#approve-button');

  mark('trace');
  await sleep(8000);
  await page.locator('#dag-svg').scrollIntoViewIfNeeded().catch(() => {});
  await sleep(4000);
  await page.screenshot({ path: path.join(shotsDir, '04-trace-running.png') });

  // Wait for the run to complete: briefing content appears.
  await page.waitForFunction(() => {
    const el = document.querySelector('#briefing-content');
    return el && el.textContent && el.textContent.trim().length > 200;
  }, null, { timeout: 900000 });
  mark('briefing');
  await page.locator('#briefing-heading').scrollIntoViewIfNeeded();
  await sleep(2500);
  await page.screenshot({ path: path.join(shotsDir, '05-briefing.png') });

  // Evidence: click the first citation/claim affordance if present, else show outputs.
  mark('evidence');
  const clicked = await page.evaluate(() => {
    const sels = ['[data-claim]', '.claim', '.citation', 'a[href^="#evidence"]', '#agent-outputs button', '#agent-outputs summary'];
    for (const s of sels) { const el = document.querySelector(s); if (el) { el.scrollIntoView(); el.click(); return s; } }
    return null;
  });
  console.log('evidence click:', clicked);
  await sleep(2500);
  await page.locator('#agent-outputs').scrollIntoViewIfNeeded().catch(() => {});
  await sleep(1500);
  await page.screenshot({ path: path.join(shotsDir, '06-evidence.png') });

  mark('benchmark-final');
  await page.locator('#benchmark-heading').scrollIntoViewIfNeeded();
  await sleep(3000);
  await page.screenshot({ path: path.join(shotsDir, '07-benchmark-final.png') });
  mark('end');
  await sleep(1500);

  const video = page.video();
  await ctx.close();
  const vp = await video.path();
  fs.renameSync(vp, path.join(videoDir, 'demo-raw.webm'));
  console.log('video:', path.join(videoDir, 'demo-raw.webm'));

  // Mobile home screenshot (separate context, no video).
  const mctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const mpage = await mctx.newPage();
  await mpage.goto(SITE, { waitUntil: 'domcontentloaded' });
  await sleep(2500);
  await mpage.screenshot({ path: path.join(shotsDir, '08-mobile-home.png') });
  await mctx.close();
} finally {
  await browser.close();
}

fs.writeFileSync(path.join(videoDir, 'segments.json'), JSON.stringify({ totalSec: (Date.now() - t0) / 1000, segments }, null, 2));
console.log('segments written');
