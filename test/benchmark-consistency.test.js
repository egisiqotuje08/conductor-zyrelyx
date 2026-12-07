'use strict';

// CI consistency gate (R6.2): benchmark numbers in the docs must be
// generated from the R6.2 result files — headline pair (GLM+Kimi) from
// bench/results-headline-glm-kimi.json, sensitivity pair (GLM+MiniMax)
// from bench/results-r62-minimax-l2.json — every figure must name its
// pair and round, and no "100%" may appear without a
// sensitivity/headline label on the same line. Both audits must cover
// the identical 565 claims with identical GLM labels and zero nulls.
// Regenerate with: node tools/gen-benchmark-tables.mjs

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const results = JSON.parse(read('bench/results.json'));
const headline = JSON.parse(read('bench/results-headline-glm-kimi.json'));
const sensitivity = JSON.parse(read('bench/results-r62-minimax-l2.json'));
const DOCS = ['bench/BENCHMARK.md', 'ARCHITECTURE.md', 'README.md'];

function pct(x) { return `${(x * 100).toFixed(1)}%`; }
function counts(sys) {
  const n = sys.claimsSupportedBySystem;
  return `${Math.round(sys.supportedClaimPrecision * n)}/${n}`;
}

function benchBlock(doc) {
  const begin = doc.indexOf('<!-- BENCH:BEGIN -->');
  const end = doc.indexOf('<!-- BENCH:END -->');
  assert.ok(begin !== -1 && end !== -1 && end > begin, 'BENCH markers present');
  return doc.slice(begin, end);
}

test('generator --check passes (docs match the R6.2 result files)', () => {
  execFileSync('node', ['tools/gen-benchmark-tables.mjs', '--check'], { cwd: root, stdio: 'pipe' });
});

test('results.json is the R6.2 headline audit (single source of truth)', () => {
  assert.equal(results.generatedAt, headline.generatedAt, 'results.json generatedAt == headline file');
  assert.equal(results.conductor.supportedClaimPrecision, headline.conductor.supportedClaimPrecision);
  assert.equal(results.baseline.supportedClaimPrecision, headline.baseline.supportedClaimPrecision);
  assert.equal(results.auditRows.length, headline.auditRows.length);
});

test('headline and sensitivity audits cover identical claims with identical GLM labels, zero nulls', () => {
  assert.equal(headline.auditRows.length, 565, 'headline rows');
  assert.equal(sensitivity.auditRows.length, 565, 'sensitivity rows');
  for (let i = 0; i < headline.auditRows.length; i += 1) {
    const h = headline.auditRows[i];
    const s = sensitivity.auditRows[i];
    assert.equal(s.task, h.task, `row ${i} task`);
    assert.equal(s.rep, h.rep, `row ${i} rep`);
    assert.equal(s.system, h.system, `row ${i} system`);
    assert.equal(s.claim, h.claim, `row ${i} claim`);
    assert.equal(s.evidence, h.evidence, `row ${i} evidence`);
    assert.equal(s.systemVerdict, h.systemVerdict, `row ${i} systemVerdict`);
    assert.equal(s.labeler1, h.labeler1, `row ${i} GLM label shared`);
    assert.ok(h.labeler1 && h.labeler2, `row ${i} headline labels non-null`);
    assert.ok(s.labeler1 && s.labeler2, `row ${i} sensitivity labels non-null`);
  }
});

test('generated blocks carry R6.2 headline + sensitivity numbers with pair labels', () => {
  for (const rel of DOCS) {
    const block = benchBlock(read(rel));
    for (const [name, r] of [['headline', headline], ['sensitivity', sensitivity]]) {
      assert.ok(block.includes(`${pct(r.conductor.supportedClaimPrecision)}`), `${rel}: conductor ${name} precision`);
      assert.ok(block.includes(counts(r.conductor)), `${rel}: conductor ${name} counts`);
      assert.ok(block.includes(`${pct(r.baseline.supportedClaimPrecision)}`), `${rel}: baseline ${name} precision`);
      assert.ok(block.includes(counts(r.baseline)), `${rel}: baseline ${name} counts`);
      assert.ok(block.includes(`${pct(r.conductor.falseSupportRate)}`), `${rel}: conductor ${name} false-support`);
      assert.ok(block.includes(`${r.labelerAgreement.agreements}/${r.labelerAgreement.pairs}`), `${rel}: ${name} agreement counts`);
    }
    assert.ok(block.includes(`${pct(headline.conductor.goldRecall)}`), `${rel}: gold recall`);
    assert.ok(block.includes(`${headline.conductor.goldFound}/${headline.conductor.goldTotal}`), `${rel}: gold counts`);
    assert.ok(block.includes(`${headline.conductor.medianLatencySec}s`), `${rel}: latency`);
    assert.ok(/headline pair \(GLM-5\.3-Flash \+ Kimi-K3\.1-Pro\), R6\.2/.test(block), `${rel}: headline pair + round named`);
    assert.ok(/sensitivity pair \(GLM-5\.3-Flash \+ MiniMax-M3\.1-Flash\), R6\.2/.test(block), `${rel}: sensitivity pair + round named`);
    assert.ok(!/not claimed/.test(block), `${rel}: no pending/not-claimed headline in R6.2 block`);
  }
});

test('no precision figure without a pair + round label on its line', () => {
  for (const rel of DOCS) {
    const block = benchBlock(read(rel));
    for (const line of block.split('\n')) {
      if (/precision/i.test(line) && /%/.test(line)) {
        assert.ok(/sensitivity|headline/i.test(line), `${rel}: precision line lacks pair label: ${line}`);
        assert.ok(/R6\.2/.test(line), `${rel}: precision line lacks round label: ${line}`);
      }
    }
  }
});

test('no bare 100% anywhere in the three docs', () => {
  for (const rel of DOCS) {
    for (const line of read(rel).split('\n')) {
      if (line.includes('100%') || line.includes('100.0%')) {
        assert.ok(/sensitivity|headline/i.test(line), `${rel}: bare 100% line: ${line}`);
      }
    }
  }
});

test('ARCHITECTURE presents the R6.2 headline as claimed and sensitivity as a bound', () => {
  const arch = read('ARCHITECTURE.md');
  assert.ok(!/Final round: supported-claim precision\s*\n?100/.test(arch), 'old unqualified sentence gone');
  assert.ok(/sensitivity-pair precision below is not the headline/.test(arch), 'sensitivity-not-headline qualification present');
  assert.ok(/headline pair \(GLM\+Kimi, R6\.2\) is claimed/.test(arch), 'R6.2 headline claimed statement present');
  assert.ok(!/labeling pending/.test(arch), 'no stale pending-headline claim');
});

// R6.3: runtime numbers in prose docs must equal docs/CONFIG-REFERENCE.md
// (generated from code by tools/gen-config-ref.mjs). Any drift fails here.
test('doc runtime numbers match CONFIG-REFERENCE (no timeout/concurrency drift)', () => {
  const cfg = read('docs/CONFIG-REFERENCE.md');
  const grab = (re, name) => {
    const m = cfg.match(re);
    assert.ok(m, `CONFIG-REFERENCE carries ${name}`);
    return m[1];
  };
  const researcher = grab(/\|\s*researcher\s*\|\s*(\d+)s\s*\|/, 'researcher timeout');
  const critic = grab(/\|\s*critic\s*\|\s*(\d+)s\s*\|/, 'critic timeout');
  const maxConc = grab(/Max concurrent steps[^|]*\|\s*\*\*(\d+)\*\*/, 'max concurrent steps');
  const resCap = grab(/Researcher concurrency cap \(default\)\s*\|\s*(\d+)/, 'researcher cap');
  const fetchDeadline = grab(/Total deadline \(DNS \+ redirects \+ body\)\s*\|\s*(\d+)s/, 'fetch deadline');
  const docs = { 'ARCHITECTURE.md': read('ARCHITECTURE.md'), 'README.md': read('README.md'), 'SCALING.md': read('SCALING.md') };
  for (const [name, doc] of Object.entries(docs)) {
    assert.ok(!/420s researcher/.test(doc), `${name}: no stale 420s researcher timeout`);
    assert.ok(!/researcher`?\s+420s/.test(doc), `${name}: no stale researcher 420s`);
    assert.ok(!/8s`?\s+(total\s+)?(timeout|deadline)/.test(doc), `${name}: no stale 8s fetch timeout`);
    assert.ok(!/max 4 concurrent/.test(doc), `${name}: no stale max-4 concurrency`);
    assert.ok(!/up to 4 concurrent steps/.test(doc), `${name}: no stale up-to-4 concurrency`);
  }
  for (const name of ['ARCHITECTURE.md', 'README.md']) {
    assert.ok(docs[name].includes(`${researcher}s researcher`) || docs[name].includes(`researcher` + '`/' ) || docs[name].includes(`${researcher}s`) && docs[name].includes('researcher'),
      `${name}: states researcher timeout ${researcher}s`);
    assert.ok(docs[name].includes(`${maxConc} concurrent`), `${name}: states ${maxConc} concurrent steps`);
    assert.ok(docs[name].includes(`researcher`) && docs[name].includes(`cap ${resCap}`), `${name}: states researcher cap ${resCap}`);
  }
  assert.ok(docs['README.md'].includes(`${fetchDeadline}s`), `README: states fetch deadline ${fetchDeadline}s`);
  assert.ok(docs['README.md'].includes(`critic\` ${critic}s`), `README: states critic timeout ${critic}s`);
});
