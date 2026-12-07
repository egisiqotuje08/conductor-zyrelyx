'use strict';

// Lane-B2 prompt compaction (2026-12-06): measured on the final-round
// raws (20 runs, 437 findings), fetched pages are dense <=8000-char
// blobs, so aggressive topic windowing of researcher input barely
// shrinks text (ratio ~0.98) while risking extraction recall. The
// measured levers are therefore: conservative compaction here
// (CSS/JS debris strip + duplicate-segment dedupe, token-containment
// retention 100% on raws), decisive-pattern excerpts for the
// gap-research pass (containment 100% on the 210 gap findings), and
// findings projection for the analyst (dedupe + short spans; the
// coverage-diff auto-add floor still runs on FULL findings, so
// projection can never drop a represented claim). Completion caps
// and call batching (runner/router) carry the rest of the saving.

const coverage = require('./coverage');
const entailment = require('./entailment');

// Decisive per-topic signals for excerpts: narrower than the broad
// coverage.TOPICS patterns (whose limits/integrations patterns match
// half a page), focused on the tokens that carry diligence facts.
const DECISIVE_PATTERNS = Object.freeze({
  pricing: /(\$\s?\d|\bprice|\bpricing|\bcost|\bbilled|\bbilling|\bfree\b|\bcustom pricing|\bper (seat|user|month)|\bvat\b|\bfees?\b|\bsubscription)/i,
  sla_uptime: /(\bsla\b|\buptime|99\.\d|100%|\bservice credit|\bavailability|\bdowntime)/i,
  security_compliance: /(\bsoc ?[123]\b|\biso\b|\bgdpr\b|\bpci\b|\bhipaa\b|\bencrypt|\btls\b|\baes\b|\bcertif|\baudit|\bpenetration|\bvulnerabilit|\bcompliance|\bsecurity)/i,
  data_handling: /(\bresidency|\bretention|\bdeletion|\bsubprocessor|\bprivacy|\bdpa\b|\bpersonal data|\bdata (residency|retention|deletion|processing|protection)|\bbackup|\bregion)/i,
  support: /(\bsupport\b|\bresponse time|24x7|24\/7|\bticket|\bhelp ?desk|\bphone|\bchat\b)/i,
  limits: /(\blimits?\b|\bquota|\bunlimited|\bmaximum|\boverage|\bincluded|\busage|\bseats?\b|\bmembers?\b|\bstorage|\bbandwidth)/i,
  status_incidents: /(\bincident|\bmaintenance|\boperational|\boutage|\bstatus page|\binvestigating|\bresolved|\bmonitoring|\bscheduled)/i,
  integrations: /(\bintegration|\bintegrates|\bapi\b|\bmarketplace|\bplugin|\bextension|\bproducts?\b|\bplatform)/i,
});

const PRODUCT_LIKE = /\b[A-Z][a-zA-Z]+(?:\s+[A-Z][a-zA-Z]+){1,4}\b/;
const SHORT_TEXT_CHARS = 2500;

function segmentsOf(text) {
  return String(text || '')
    .split(/(?<=[.!?])\s+|\s+—\s+|\s+\|\s+|;\s+|\n+/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

// CSS/JS debris (e.g. ".rich-text-renderer{font-weight:700}") carries
// no diligence prose. Two detectors: brace-bearing segments with no
// JSON quotes and CSS punctuation (pricing-matrix JSON is quote-dense
// and survives), plus a symbol-density floor for other debris.
function isDebrisSegment(segment) {
  const seg = String(segment || '');
  if (seg.length <= 20) return false;
  if (/[{}]/.test(seg) && !seg.includes('"') && /[:;]/.test(seg)) return true;
  const symbols = (seg.match(/[{}<>=@#$%^&*+\\/~`]/g) || []).length;
  return symbols / seg.length > 0.12;
}

// Conservative page compaction for researcher prompts: debris strip +
// exact-duplicate segment dedupe + whitespace collapse. Identity for
// short texts (unit tests, thin pages). Never drops a segment for
// lacking topic signal — extraction recall is the researcher's job,
// and the full text remains in run.corpus for span verification.
function compactPageText(text) {
  const full = String(text || '');
  if (full.length <= SHORT_TEXT_CHARS) return full;
  const seen = new Set();
  const out = [];
  for (const seg of segmentsOf(full)) {
    if (isDebrisSegment(seg)) continue;
    const key = seg.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(seg);
  }
  const joined = out.join('. ');
  return joined.length < full.length ? joined : full;
}

// Decisive-pattern excerpt: segments carrying a target topic's
// decisive signal, any digit, or a product-like name, each with
// neighbor context, plus a short head block (page structure). Used
// for gap-research (per thin topic) and as the researcher window
// candidate. No tail truncation: measured on the final-round raws,
// hard char caps cut evidence-bearing tail segments (containment
// fell to ~50%), while the uncapped excerpt keeps 100% of gap
// findings' evidence tokens. On dense <=8000-char pages the excerpt
// retains ~98% of chars (decisive signals saturate diligence pages);
// its token value grows on noisier pages, and gap savings here come
// mainly from batching + caps. Falls back to the full text when the
// excerpt would not shrink it.
function topicExcerpt(text, topicIds, options = {}) {
  const full = String(text || '');
  if (full.length <= SHORT_TEXT_CHARS) return full;
  const neighbors = Number.isFinite(options.neighbors) ? options.neighbors : 2;
  const ids = (Array.isArray(topicIds) && topicIds.length ? topicIds : coverage.TOPIC_IDS)
    .filter((id) => DECISIVE_PATTERNS[id]);
  const patterns = ids.map((id) => DECISIVE_PATTERNS[id]);
  const segs = segmentsOf(full).filter((s) => !isDebrisSegment(s));
  if (!segs.length) return full;
  const keep = new Set();
  segs.forEach((seg, i) => {
    const hit = patterns.some((p) => p.test(seg)) || /\d/.test(seg) || PRODUCT_LIKE.test(seg);
    if (!hit) return;
    for (let j = Math.max(0, i - neighbors); j <= Math.min(segs.length - 1, i + neighbors); j += 1) {
      keep.add(j);
    }
  });
  const head = segs.slice(0, 2).join('. ');
  const body = segs.filter((_, i) => keep.has(i)).join('. ');
  const out = `${head}. ${body}`.trim();
  return out.length < full.length ? out : full;
}

// Researcher prompt text (R6.2): conservative compaction only for
// fetched pages (fetch caps text at 8000 chars ≈ 2k tokens, so
// windowing saved at most ~1k tokens per call while dropping
// no-signal segments that can carry evidence — R6 r2/r3 first-pass
// yield fell 45-50% vs the final round's full-text extraction).
// The decisive-topic window is reserved for very long live pages
// (>12000 chars) where it genuinely pays.
const WINDOW_MIN_CHARS = 12000;
function researcherPromptText(text) {
  const full = String(text || '');
  if (full.length <= SHORT_TEXT_CHARS) return full;
  if (full.length > WINDOW_MIN_CHARS) {
    const windowed = topicExcerpt(full, coverage.TOPIC_IDS);
    const ratio = windowed.length / full.length;
    if (ratio >= 0.4 && ratio < 0.8) return windowed;
  }
  return compactPageText(full);
}

// Short evidence span for analyst prompts: keep the excerpt as-is
// when short (raws median 62 chars); otherwise take the
// span-centered window, preserving every claim number present in the
// full evidence (windowEvidence invariants), with a hard trim that
// also refuses to drop claim numbers.
function shortEvidenceSpan(claim, evidence, maxChars = 140) {
  const full = String(evidence || '');
  if (full.length <= maxChars) return full;
  const windowed = entailment.windowEvidence(claim, full, { maxChars });
  if (windowed.length <= maxChars + 20) return windowed;
  const trimmed = windowed.slice(0, maxChars + 20);
  const fullNumeric = entailment.numericConsistency(claim, full);
  const trimNumeric = entailment.numericConsistency(claim, trimmed);
  if (fullNumeric.ok && !trimNumeric.ok) return windowed;
  return trimmed;
}

// Analyst findings projection (lane-B2): dedupe identical /
// near-identical evidence across sources, drop fragment claims
// (coverage-diff filters them from the ledger anyway, so they can
// never become represented points), and send claim + short span +
// source only. The representative keeps the highest deterministic
// entailment score; other sources ride along as alsoSupportedBy so
// the analyst can still credit every supporting URL. Safety floor:
// coverage-diff auto-add runs on the FULL findings afterwards, so a
// projection mistake cannot remove a claim from the ledger.
function projectFindingsForAnalyst(findings) {
  const list = (Array.isArray(findings) ? findings : []).filter(
    (f) => f && typeof f.claim === 'string' && f.claim.trim(),
  );
  const kept = [];
  for (const finding of list) {
    if (coverage.isFragmentClaim(finding.claim)) continue;
    const evidenceKey = entailment.normalizeText(finding.evidence || '');
    const dup = kept.find((k) => {
      if (evidenceKey && k._evidenceKey === evidenceKey) return true;
      return coverage.matchesClaim(finding.claim, k.claim) && coverage.matchesClaim(k.claim, finding.claim);
    });
    if (dup) {
      const score = typeof finding.entailmentScore === 'number' ? finding.entailmentScore : 0;
      const dupScore = typeof dup._score === 'number' ? dup._score : 0;
      const otherUrl = finding.sourceUrl && finding.sourceUrl !== dup.sourceUrl ? finding.sourceUrl : null;
      if (score > dupScore) {
        const previousUrl = dup.sourceUrl;
        dup.claim = finding.claim;
        dup.evidence = shortEvidenceSpan(finding.claim, finding.evidence);
        dup.sourceUrl = finding.sourceUrl;
        dup._score = score;
        dup._evidenceKey = evidenceKey;
        if (previousUrl && previousUrl !== dup.sourceUrl) {
          dup.alsoSupportedBy = [...new Set([...(dup.alsoSupportedBy || []), previousUrl])];
        }
      } else if (otherUrl) {
        dup.alsoSupportedBy = [...new Set([...(dup.alsoSupportedBy || []), otherUrl])];
      }
      continue;
    }
    kept.push({
      claim: finding.claim,
      evidence: shortEvidenceSpan(finding.claim, finding.evidence),
      sourceUrl: finding.sourceUrl,
      _score: typeof finding.entailmentScore === 'number' ? finding.entailmentScore : 0,
      _evidenceKey: evidenceKey,
    });
  }
  return kept.map((k) => {
    const out = { claim: k.claim, evidence: k.evidence, sourceUrl: k.sourceUrl };
    if (k.alsoSupportedBy && k.alsoSupportedBy.length) out.alsoSupportedBy = k.alsoSupportedBy;
    return out;
  });
}

module.exports = {
  DECISIVE_PATTERNS,
  compactPageText,
  isDebrisSegment,
  projectFindingsForAnalyst,
  researcherPromptText,
  segmentsOf,
  shortEvidenceSpan,
  topicExcerpt,
};
