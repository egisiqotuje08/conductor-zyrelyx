'use strict';

// Coverage engine — deterministic recall guardrails around the LLM stages.
//
// Round-2 diagnosis (bench/recall-diagnosis.md): gold claims were lost
// because (1) researchers extracted compound claims that fail lexical
// matching, (2) the analyst silently dropped findings under a 10-point
// cap, and (3) nothing re-ran research when a topic came back empty.
// This module provides the deterministic machinery that closes those
// holes without touching the audit's matching rules:
//
//   - TOPICS + classifyTopics: keyword classification of claims into the
//     eight diligence topics (no model involved, fully reproducible).
//   - matchesClaim: the same lexical criterion the benchmark audit uses
//     (forward overlap >= 0.5, backward >= 0.35), reused so "represented"
//     means exactly what the audit will later count.
//   - atomicize: split compound claims into single-fact claims so each
//     fact is independently matchable and independently auditable.
//   - coverageDiff: every researcher finding must be represented by a
//     keyPoint; unrepresented findings are auto-added (atomicized) with
//     their source support. The critic/CLBE-SF still decides support
//     status, so auto-adding cannot inflate precision.
//   - topicCoverage / gapTargets: which topics are thin and which source
//     URLs should be re-researched by the gap-research pass.

const entailment = require('./entailment');

const TOPICS = Object.freeze([
  {
    id: 'pricing',
    label: 'Pricing',
    pattern: /\b(price|pricing|cost|costs|plan|tier|per (seat|user|month)|billed|billing|free|usd|\$\s?\d|vat|tax|fee|fees|charge|subscription)\b/i,
  },
  {
    id: 'sla_uptime',
    label: 'SLA / uptime',
    pattern: /\b(sla|uptime|availability|service credit|guarantee|guaranteed|99\.\d|100%|downtime)\b/i,
  },
  {
    id: 'security_compliance',
    label: 'Security / compliance',
    pattern: /\b(security|soc ?[123]|iso|gdpr|pci|hipaa|compliance|certif|audit|encryption|encrypt|tls|aes|mtls|penetration|vulnerabilit|secret scanning|leak prevention)\b/i,
  },
  {
    id: 'data_handling',
    label: 'Data handling',
    pattern: /\b(data (residency|retention|deletion|processing|protection|privacy)|privacy|subprocessor|dpa|personal data|backup|region|residency|retention|deletion)\b/i,
  },
  {
    id: 'support',
    label: 'Support',
    pattern: /\b(support|help ?desk|ticket|chat|phone|response time|24x7|24\/7|community forums|documentation|docs)\b/i,
  },
  {
    id: 'limits',
    label: 'Limits',
    pattern: /\b(limit|limits|quota|unlimited|maximum|max\b|included|usage|overage|seat|member|issue|team|storage|bandwidth|requests?)\b/i,
  },
  {
    id: 'status_incidents',
    label: 'Status / incidents / maintenance',
    pattern: /\b(status page|incident|maintenance|operational|outage|identified|investigating|monitoring|resolved|past 90 days|historical uptime|system status|active incidents|scheduled)\b/i,
  },
  {
    id: 'integrations',
    label: 'Integrations / products',
    pattern: /\b(integration|integrates|api|codespaces|secret protection|product|platform|offers|provides|development environments|cloud development|marketplace|plugin|extension)\b/i,
  },
]);

const TOPIC_IDS = TOPICS.map((t) => t.id);

function classifyTopics(text) {
  const value = String(text || '');
  if (!value.trim()) return [];
  return TOPICS.filter((topic) => topic.pattern.test(value)).map((topic) => topic.id);
}

// Same criterion as bench/audit.mjs matches(): a system claim counts as
// representing a reference claim when forward overlap >= 0.5 and backward
// overlap >= 0.35. Reusing it here means coverage decisions line up with
// what an external audit will count.
function matchesClaim(systemClaim, referenceClaim) {
  if (!systemClaim || !referenceClaim) return false;
  return (
    entailment.lexicalOverlap(systemClaim, referenceClaim) >= 0.5 &&
    entailment.lexicalOverlap(referenceClaim, systemClaim) >= 0.35
  );
}

const FRAMING_PREFIX = /^(the\s+(page|site|pricing page|security page|status page|comparison|listing|fetched [^.]*?)\s+(states|says|lists|reports|shows|describes|claims|asserts|notes)\s*(that\s+)?)/i;
const VENDOR_FRAMING = /^([A-Z][\w .&-]{0,30}?)\s+(states|says|claims|asserts|reports|notes)\s+(that\s+)?/;

function stripFraming(claim) {
  let text = String(claim || '').trim();
  text = text.replace(FRAMING_PREFIX, '');
  const vendor = text.match(VENDOR_FRAMING);
  if (vendor && vendor[1].split(/\s+/).length <= 3) {
    // "Stripe says SOC 1..." -> keep subject, drop the reporting verb:
    // "Stripe SOC 1 and SOC 2 Type II reports are produced annually" is
    // acceptable ledger shorthand and preserves every content token.
    // A following pronoun ("says it blocks...") is dropped too.
    const rest = text.slice(vendor[0].length).replace(/^it\s+/i, '');
    text = `${vendor[1].trim()} ${rest}`.trim();
  }
  if (text) text = text[0].toUpperCase() + text.slice(1);
  return text;
}

function wordCount(text) {
  return String(text || '').trim().split(/\s+/).filter(Boolean).length;
}

function hasNumber(text) {
  return /\d/.test(String(text || ''));
}

function hasCapitalizedToken(text) {
  // A capitalized word that is not sentence-initial (plan/product names).
  const words = String(text || '').split(/\s+/).slice(1);
  return words.some((w) => /^[A-Z][a-zA-Z0-9]/.test(w));
}

// Split a compound claim into single-fact claims. Conservative: only
// split on ';' or ', and' / ' and ' when both sides carry a number or a
// capitalized plan/product token (i.e. both sides state a fact, not a
// qualifier). Numbers are never altered. Returns [claim] when unsure.
// Guards (front-tier review): never split on 'and' when a negation
// governs the compound (scope would change) or when 'and' sits inside a
// quoted product name.
function atomicize(claim) {
  const original = stripFraming(claim);
  if (!original) return [];
  if (!original.includes(';') && wordCount(original) <= 8) return [original];

  const negated = /\b(does not|do not|is not|are not|not support|never|without|no longer)\b/i.test(original);
  const quotedAnd = /["“][^"”]*\band\b[^"”]*["”]/i.test(original);
  const allowAndSplit = !negated && !quotedAnd;

  const segments = [];
  for (const semi of original.split(/;\s+/)) {
    const parts = allowAndSplit
      ? semi.split(/,\s+and\s+|\s+and\s+(?=[A-Z0-9$]|(?:includes|adds|offers|provides|supports|contains|lists|charges|has|is|are|encrypts|undergoes|operates|serves|advertises|features)\b)/)
      : [semi];
    if (parts.length === 1) {
      segments.push(semi.trim());
      continue;
    }
    // Re-join fragments that do not look like independent facts. A
    // fragment is fact-like when it carries a number, a capitalized
    // plan/product token, or starts with a fact verb.
    const FACT_VERB_START = /^(includes|adds|offers|provides|supports|contains|lists|charges|encrypts|undergoes|operates|serves|advertises|features|has|is|are)\b/i;
    const isFactLike = (text) => hasNumber(text) || hasCapitalizedToken(text) || FACT_VERB_START.test(text.trim());
    let buffer = parts[0].trim();
    for (let i = 1; i < parts.length; i += 1) {
      const next = parts[i].trim();
      if (isFactLike(next) && wordCount(buffer) >= 4 && wordCount(next) >= 3) {
        segments.push(buffer);
        buffer = next;
      } else {
        buffer = `${buffer} and ${next}`;
      }
    }
    segments.push(buffer);
  }

  const cleaned = segments
    .map((s) => s.replace(/\s+/g, ' ').trim().replace(/\.+$/, ''))
    .filter((s) => wordCount(s) >= 3);
  if (!cleaned.length) return [original];
  // Subject inheritance: a fragment without a subject ("4 cores",
  // "includes 5 teams") inherits the first segment's subject (and its
  // verb when the fragment starts with a bare value).
  const subject = (cleaned[0].match(/^([A-Z][\w'’.-]*(?:\s+[A-Z][\w'’.-]*){0,2})/) || [])[1];
  const verb = (cleaned[0].match(/^[A-Z][\w'’.-]*(?:\s+[A-Z][\w'’.-]*){0,2}\s+(has|is|are|includes|costs|offers|provides|supports|lists|charges|contains)\b/i) || [])[1];
  const INHERIT_START = /^(includes|adds|offers|provides|supports|contains|lists|charges|encrypts|undergoes|operates|serves|advertises|features|has|is|are)\b/i;
  return cleaned.map((s, i) => {
    let out = s;
    if (i > 0 && subject && (/^\d/.test(out) || INHERIT_START.test(out))) {
      out = verb && /^\d/.test(out) ? `${subject} ${verb} ${out}` : `${subject} ${out}`;
    }
    if (out) out = out[0].toUpperCase() + out.slice(1);
    return out.endsWith('.') ? out : `${out}.`;
  });
}

function isRepresented(finding, keyPoints) {
  if (!finding || typeof finding.claim !== 'string') return true;
  return (keyPoints || []).some(
    (kp) => kp && typeof kp.point === 'string' && matchesClaim(kp.point, finding.claim),
  );
}

// Strong representation (round-3.1): a point that only weakly matches a
// finding (forward overlap < 0.75; r3.1i raised from 0.65 after
// "A 99.99% SLA is listed" hid the Enterprise subject at 0.67)
// usually rephrased it with framing or
// qualifiers that dilute external lexical matching — e.g. analyst point
// "The security page states that data is encrypted in transit..." vs
// finding "Notion encrypts data in transit using TLS 1.2 or higher."
// Weak-only representation triggers an auto-add of the atomic finding
// claim so the crisp form is also in the ledger.
const STRONG_FORWARD = 0.75;

function stronglyRepresents(point, claim) {
  return matchesClaim(point, claim) &&
    entailment.lexicalOverlap(point, claim) >= STRONG_FORWARD;
}

// Fragment claims (r3.1j, extended r3.2): navigation/component
// fragments such as "Five Core Services components." or "Enterprise
// Search." are not independently verifiable propositions; entailment
// labelers mark them not_entailed and they only dilute precision. A
// point is a fragment when it has fewer than 4 content tokens with no
// verb, or up to 8 content tokens with no verb and no number (table
// cell enumerations such as "Login and user accounts and view and
// edit content." slipped past the old <6 rule). Price/number-bearing
// short claims ("Pro costs $20.") carry a verb and survive.
const VERB_TOKENS = new Set([
  'is', 'are', 'was', 'were', 'has', 'have', 'had', 'includes', 'include',
  'offers', 'offer', 'provides', 'provide', 'supports', 'support', 'costs',
  'cost', 'lists', 'list', 'shows', 'show', 'reports', 'report', 'uses',
  'use', 'encrypts', 'undergoes', 'achieved', 'requires', 'allows',
  'contains', 'covers', 'runs', 'keeps', 'stores', 'integrates', 'tests',
  'performs', 'maintains', 'enforces', 'blocks', 'detects', 'resolved',
  'operational', 'available', 'certified', 'audited', 'aligned',
  'encrypted', 'priced', 'billed', 'listed', 'shown', 'reported',
  'stored', 'rotated', 'verified', 'protected', 'managed', 'built',
  'controls', 'enables', 'monitors', 'records', 'generates', 'exports',
  'imports', 'receives', 'creates', 'shares', 'accesses', 'restricts',
  'limits', 'tracks', 'logs', 'sends', 'deletes', 'updates', 'uploads',
  'downloads', 'authenticates', 'authorizes', 'notifies', 'alerts',
  'scans', 'patches', 'revokes', 'issues', 'signs', 'publishes',
  'hosts', 'serves', 'processes', 'handles', 'collects', 'retains',
  // Base + 3rd-person diligence verbs (r3.2b: the r3.2 extension
  // over-flagged legit claims such as "Linear forces HTTPS on all
  // connections." and "Stripe's privacy practices comply with CBPR").
  'force', 'forces', 'stay', 'stays', 'remain', 'remains', 'apply',
  'applies', 'comply', 'complies', 'mandate', 'mandates', 'let', 'lets',
  'secure', 'secures', 'protect', 'protects', 'integrate', 'restrict',
  'limit', 'track', 'log', 'send', 'create', 'share', 'access',
  'receive', 'generate', 'export', 'import', 'monitor', 'record',
  'enable', 'control', 'notify', 'alert', 'scan', 'patch', 'revoke',
  'issue', 'sign', 'publish', 'host', 'serve', 'process', 'handle',
  'collect', 'retain', 'delete', 'update', 'upload', 'download',
  'agree', 'agrees', 'achieve', 'achieves', 'guarantee', 'guarantees',
  'respond', 'responds', 'resolve', 'resolves', 'charge', 'charges',
  'bill', 'bills', 'include', 'allow', 'require', 'perform', 'test',
  'audit', 'audits', 'certify', 'certifies', 'verify', 'verifies',
  'encrypt', 'decrypt', 'store', 'keep', 'run', 'cover', 'contain',
  'enforce', 'block', 'detect', 'maintain', 'rotate', 'rotates',
  'back', 'backs', 'sync', 'syncs', 'provision', 'provisions',
]);

function isFragmentClaim(text) {
  const tokens = [...entailment.contentTokens(text)];
  const hasVerb = tokens.some((t) => VERB_TOKENS.has(t) || (t.length > 4 && t.endsWith('ed')));
  // Digit check on raw text: contentTokens drops single digits ("SOC 2").
  const hasDigit = /\d/.test(String(text || ''));
  if (tokens.length < 4) return !hasVerb;
  if (tokens.length <= 8 && !hasVerb && !hasDigit) return true;
  return false;
}

function isStronglyRepresented(finding, keyPoints) {
  if (!finding || typeof finding.claim !== 'string') return true;
  return (keyPoints || []).some(
    (kp) => kp && typeof kp.point === 'string' && stronglyRepresents(kp.point, finding.claim),
  );
}

// Evidence cleanup (round-3.1): some pages (Cloudflare plans) embed
// pricing matrices as JSON blobs; researchers quoted raw JSON fragments
// as evidence, which entailment labelers cannot reliably verify. When
// evidence looks like JSON, extract its human-readable string values.
function cleanEvidence(evidence) {
  const text = String(evidence || '');
  if (!/["']\s*:\s*\[|^\s*\{|"\w+"\s*:/.test(text)) return text;
  // Pricing-matrix extraction: JSON/RSC plan matrices (Cloudflare)
  // bury plan/feature facts as [0,"$20"] pairs and per-plan value maps.
  // Emit readable lines so blind verifiers can entail pricing/SLA
  // claims instead of seeing JSON debris. Deterministic,
  // order-preserving, values copied verbatim (never inferred).
  const planName = (slug) => slug.charAt(0).toUpperCase() + slug.slice(1).toLowerCase();
  // Feature rows: "feature":[0,"Uptime SLA"],"values":[0,{"business":[0,"100%"],...}]
  const featureLines = [];
  const featureRe = /"feature"\s*:\s*(?:\[0,\s*)?"([^"]+)"\]?\s*,\s*"values"\s*:\s*(?:\[0,\s*)?\{([^}]+)\}/g;
  for (const m of text.matchAll(featureRe)) {
    const valueRe = /"(free|pro|business|contract|enterprise|hobby|plus|team|starter|growth|scale|premium|standard|basic)"\s*:\s*(?:\[0,\s*)?(?:"([^"]*)"|(true|false))/gi;
    const byValue = new Map();
    for (const v of m[2].matchAll(valueRe)) {
      if (v[3] === 'false') continue;
      const value = v[3] === 'true' ? 'included' : v[2];
      if (!byValue.has(value)) byValue.set(value, []);
      byValue.get(value).push(planName(v[1]));
    }
    const groups = [...byValue.entries()].map(([value, plans]) =>
      `${plans.join(' and ')} ${plans.length > 1 ? 'plans' : 'plan'} ${value}`);
    if (groups.length) featureLines.push(`${m[1]}: ${groups.join('; ')}`);
  }
  // Tier objects: "name":[0,"Pro"],...,"price":[0,"$20"],"billing":[0,"/mo billed annually..."]
  const tierLines = [];
  const tierRe = /"name"\s*:\s*(?:\[0,\s*)?"([^"]+)"\]?[^}]*?"price"\s*:\s*(?:\[0,\s*)?"([^"]*)"\]?(?:\s*,\s*"billing"\s*:\s*(?:\[0,\s*)?"([^"]*)")?/g;
  for (const m of text.matchAll(tierRe)) {
    const billing = m[3] ? (m[3].startsWith('/') ? m[3] : ` ${m[3]}`) : '';
    tierLines.push(`${m[1]} plan ${m[2]}${billing}`.replace(/\s+/g, ' ').trim());
  }
  // Loose plan/price token walk (legacy fallback).
  const pricingLines = [];
  const tokenRe = /"(free|pro|business|contract|enterprise|hobby|plus|team|starter|growth|scale|premium|standard|basic)"|"\$([\d.,]+)"|\$([\d.,]+)\s*\/?\s*(mo|month|yr|year|seat)?/gi;
  let lastPlan = '';
  for (const m of text.matchAll(tokenRe)) {
    if (m[1]) { lastPlan = planName(m[1]); continue; }
    const amount = m[2] || m[3];
    if (amount) pricingLines.push(lastPlan ? `${lastPlan} $${amount}` : `$${amount}`);
  }
  const strings = [...text.matchAll(/"([^"\\]{2,120})"/g)]
    .map((m) => m[1].trim())
    .filter((s) => /[a-zA-Z]/.test(s) && !/^(slug|name|description|feature|values|free|pro|business|contract)$/i.test(s));
  const readable = strings.filter((s) => s.split(/\s+/).length >= 2 || /\d/.test(s));
  const parts = [...new Set([...featureLines, ...tierLines, ...pricingLines, ...readable])];
  if (!parts.length) return text;
  return parts.join('; ');
}

// Meta-points (r4): analyst hedges like "X claim is unverified" are
// statements about the evidence, not diligence facts. Blind
// entailment correctly refuses to support them, and they crowd out
// factual points (Cloudflare r3.2: 0 supported claims). Such topics
// belong in gaps (thinTopics), never in the claim ledger.
const META_POINT_RE = /\b(unverified|unsupported|not (stated|supported|verified|listed)|no evidence|claim is|reported .* claim|is not (stated|supported))\b/i;
function isMetaPoint(point) {
  return typeof point === 'string' && META_POINT_RE.test(point);
}

// Merge analyst keyPoints with auto-added points for every unrepresented
// finding. Returns the merged ledger plus coverage accounting. Existing
// analyst points are never removed; duplicates (by matchesClaim) are
// skipped. Auto points are atomicized finding claims with source support.
function coverageDiff(findings, keyPoints, options = {}) {
  // Round-3.1: engine cap 32 (analyst prompt still targets <=24). Round-3
  // benchmark: analyst filled all 24 slots, so gap-research findings
  // (Linear Basic $10) could not be auto-added and gold was lost.
  const maxPoints = Number.isFinite(options.maxPoints) ? options.maxPoints : 32;
  const merged = (Array.isArray(keyPoints) ? keyPoints : [])
    .filter((kp) => kp && typeof kp.point === 'string' && kp.point.trim() && !isFragmentClaim(kp.point) && !isMetaPoint(kp.point))
    .map((kp) => ({
      // Strip reporting framing ("The security page states that...") from
      // every ledger point: framing tokens dilute lexical matching and
      // make entailment labelers treat the point as a meta-claim about
      // the page instead of the underlying fact (Notion round-3: 16 of
      // 34 false supports carried framing).
      point: stripFraming(kp.point.trim()),
      support: Array.isArray(kp.support) ? [...kp.support] : [],
      ...(kp.auto ? { auto: true } : {}),
    }));

  const validFindings = (Array.isArray(findings) ? findings : []).filter(
    (f) => f && typeof f.claim === 'string' && f.claim.trim(),
  );

  // Strongest evidence first: verbatim-verified findings, then higher
  // deterministic entailment score.
  const ordered = [...validFindings].sort((a, b) => {
    const av = a.evidenceVerified ? 1 : 0;
    const bv = b.evidenceVerified ? 1 : 0;
    if (av !== bv) return bv - av;
    return (b.entailmentScore || 0) - (a.entailmentScore || 0);
  });

  const autoAdded = [];
  let represented = 0;
  for (const finding of ordered) {
    if (isStronglyRepresented(finding, merged)) {
      represented += 1;
      continue;
    }
    if (merged.length >= maxPoints) continue;
    let addedForFinding = false;
    for (const atom of atomicize(finding.claim)) {
      if (merged.length >= maxPoints) break;
      if (isFragmentClaim(atom)) continue;
      // Dedup only against strongly-matching points: a weak paraphrase
      // must not block the crisp atomic form from entering the ledger.
      if (merged.some((kp) => stronglyRepresents(kp.point, atom) || stronglyRepresents(atom, kp.point))) continue;
      const point = {
        point: atom,
        support: finding.sourceUrl ? [finding.sourceUrl] : [],
        auto: true,
      };
      merged.push(point);
      autoAdded.push(point);
      addedForFinding = true;
    }
    if (addedForFinding) represented += 1;
  }

  return {
    keyPoints: merged,
    autoAdded,
    represented,
    findingsTotal: validFindings.length,
    unrepresented: validFindings.length - represented,
  };
}

// Substance predicates (round-3.1): a topic with points can still be
// substantively empty — Vercel round-3 had pricing points but no SLA
// figure, so the gap pass never targeted the pricing page for SLA and
// the Enterprise 99.99% SLA gold was lost. A topic counts as covered
// only when at least one point carries its decisive substance.
const SUBSTANCE = Object.freeze({
  pricing: /(\$\s?\d|\bfree\b|\bcustom\b|\bper (seat|user|month)\b|\bbilled\b)/i,
  sla_uptime: /\b(sla|uptime|99\.\d|100%|service credit)\b/i,
  security_compliance: /\b(soc ?[123]|iso|gdpr|pci|hipaa|encrypt|tls|aes|certif|penetration|audit)\b/i,
  status_incidents: /\b(incident|operational|maintenance|outage|uptime|status|resolved|investigating)\b/i,
});

// Per-topic coverage over represented points and raw findings.
function topicCoverage(findings, keyPoints) {
  const topics = {};
  for (const id of TOPIC_IDS) topics[id] = { points: 0, findings: 0, substance: false };
  for (const kp of keyPoints || []) {
    if (!kp || typeof kp.point !== 'string') continue;
    for (const id of classifyTopics(kp.point)) {
      topics[id].points += 1;
      if (SUBSTANCE[id] && SUBSTANCE[id].test(kp.point)) topics[id].substance = true;
    }
  }
  for (const f of findings || []) {
    if (!f || typeof f.claim !== 'string') continue;
    for (const id of classifyTopics(`${f.claim} ${f.evidence || ''}`)) topics[id].findings += 1;
  }
  const thinTopics = TOPIC_IDS.filter((id) =>
    topics[id].points === 0 || (SUBSTANCE[id] && !topics[id].substance));
  const emptyTopics = TOPIC_IDS.filter((id) => topics[id].findings === 0 && topics[id].points === 0);
  return { topics, thinTopics, emptyTopics };
}

// Decide gap-research targets: sources that produced no findings (failed
// or timed-out researchers) plus sources whose fetched corpus mentions a
// thin topic. Deterministic; capped by the caller.
function gapTargets({ sources, findings, corpus, thinTopics }) {
  const targets = [];
  const urls = Array.isArray(sources) ? sources : [];
  const findingUrls = new Set(
    (findings || []).map((f) => f && f.sourceUrl).filter(Boolean),
  );
  const corpusByUrl = corpus && typeof corpus === 'object' ? corpus : {};

  for (const url of urls) {
    if (!findingUrls.has(url)) {
      targets.push({ url, reason: 'no findings from this source', topics: thinTopics || [] });
    }
  }
  if (thinTopics && thinTopics.length) {
    for (const url of urls) {
      if (targets.some((t) => t.url === url)) continue;
      const text = corpusByUrl[url] || '';
      if (!text) continue;
      const hitTopics = thinTopics.filter((id) =>
        TOPICS.find((t) => t.id === id).pattern.test(text),
      );
      if (hitTopics.length) {
        targets.push({ url, reason: 'corpus mentions thin topics', topics: hitTopics });
      }
    }
  }
  return targets;
}

module.exports = {
  TOPICS,
  TOPIC_IDS,
  atomicize,
  classifyTopics,
  cleanEvidence,
  isMetaPoint,
  coverageDiff,
  gapTargets,
  isFragmentClaim,
  isRepresented,
  isStronglyRepresented,
  matchesClaim,
  stronglyRepresents,
  stripFraming,
  topicCoverage,
};
