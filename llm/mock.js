'use strict';

const { extractSentences } = require('../tools/text');
const { validate } = require('./structured');

const SOURCE_KEYS = new Set([
  'sources',
  'sourceurls',
  'source_urls',
  'urls',
  'url',
  'sourceurl',
  'source_url',
]);

const SCHEMA_META_KEYS = new Set([
  'type',
  'required',
  'properties',
  'items',
  'enum',
  'minLength',
  'minItems',
  'maxLength',
  'maxItems',
  'minimum',
  'maximum',
  'description',
  'title',
  'default',
  'additionalProperties',
  'definitions',
  '$schema',
  '$id',
]);

const STOP_WORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'been', 'being', 'but', 'by',
  'for', 'from', 'had', 'has', 'have', 'he', 'her', 'here', 'hers', 'him',
  'his', 'i', 'if', 'in', 'into', 'is', 'it', 'its', 'me', 'my', 'of', 'on',
  'or', 'our', 'ours', 'she', 'so', 'that', 'the', 'their', 'theirs', 'them',
  'there', 'these', 'they', 'this', 'those', 'to', 'was', 'we', 'were', 'what',
  'when', 'where', 'which', 'who', 'will', 'with', 'you', 'your',
]);

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function firstString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function uniqueStrings(...values) {
  const result = [];
  const seen = new Set();

  for (const value of values) {
    const items = Array.isArray(value) ? value : [value];
    for (const item of items) {
      if (typeof item !== 'string') continue;
      const text = item.trim();
      if (!text || seen.has(text)) continue;
      seen.add(text);
      result.push(text);
    }
  }

  return result;
}

function walkObjects(root, visit, maxDepth = 12) {
  const seen = new Set();

  function walk(value, depth) {
    if (!value || typeof value !== 'object' || depth > maxDepth) return;
    if (seen.has(value)) return;
    seen.add(value);

    visit(value);

    if (Array.isArray(value)) {
      for (const item of value) walk(item, depth + 1);
    } else {
      for (const child of Object.values(value)) walk(child, depth + 1);
    }
  }

  walk(root, 0);
}

function collectArrayProperty(root, property) {
  const result = [];
  walkObjects(root, (value) => {
    if (Array.isArray(value[property])) result.push(...value[property]);
  });
  return result;
}

function collectStringArrayProperty(root, property) {
  return uniqueStrings(
    collectArrayProperty(root, property).filter((value) => typeof value === 'string')
  );
}

function collectToolRecords(root) {
  const records = [];
  const seen = new Set();

  function visit(value, inheritedUrl = '', depth = 0) {
    if (!value || typeof value !== 'object' || depth > 12) return;
    if (seen.has(value)) return;
    seen.add(value);

    if (Array.isArray(value)) {
      for (const item of value) visit(item, inheritedUrl, depth + 1);
      return;
    }

    const url = firstString(value.finalUrl, value.url, value.sourceUrl, value.source_url, inheritedUrl);
    if (typeof value.text === 'string' && url) {
      records.push({ url, text: value.text });
      return;
    }

    for (const child of Object.values(value)) {
      if (child && typeof child === 'object') visit(child, url, depth + 1);
    }
  }

  visit(root);

  const unique = [];
  const recordKeys = new Set();
  for (const record of records) {
    const key = `${record.url}\u0000${record.text}`;
    if (recordKeys.has(key)) continue;
    recordKeys.add(key);
    unique.push(record);
  }
  return unique;
}

function collapseWhitespaceWithOffsets(text) {
  const chars = [];
  const offsets = [];
  let inWhitespace = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (/\s/u.test(char)) {
      if (chars.length && !inWhitespace) {
        chars.push(' ');
        offsets.push(index);
      }
      inWhitespace = true;
      continue;
    }

    chars.push(char);
    offsets.push(index);
    inWhitespace = false;
  }

  while (chars.length && chars[chars.length - 1] === ' ') {
    chars.pop();
    offsets.pop();
  }

  return { text: chars.join(''), offsets };
}

function findVerbatimExcerpt(text, sentence) {
  if (typeof text !== 'string' || typeof sentence !== 'string') return '';
  const candidate = sentence.trim();
  if (!candidate) return '';

  const directIndex = text.indexOf(candidate);
  if (directIndex !== -1) {
    return text.slice(directIndex, directIndex + candidate.length).trim();
  }

  const normalizedCandidate = candidate.replace(/\s+/gu, ' ').trim();
  if (!normalizedCandidate) return '';

  const normalizedText = collapseWhitespaceWithOffsets(text);
  const normalizedIndex = normalizedText.text.indexOf(normalizedCandidate);
  if (normalizedIndex === -1) return '';

  const start = normalizedText.offsets[normalizedIndex];
  const lastIndex = normalizedIndex + normalizedCandidate.length - 1;
  const end = normalizedText.offsets[lastIndex];
  if (typeof start !== 'number' || typeof end !== 'number') return '';

  return text.slice(start, end + 1).trim();
}

function recordsToFindings(records) {
  const findings = [];

  for (const record of records) {
    if (!record.url || typeof record.text !== 'string' || !record.text.trim()) continue;

    let sentences = [];
    try {
      const extracted = extractSentences(record.text, 8);
      if (Array.isArray(extracted)) sentences = extracted;
    } catch {
      sentences = [];
    }

    const seenSentences = new Set();
    for (const sentence of sentences) {
      if (typeof sentence !== 'string') continue;
      const excerpt = findVerbatimExcerpt(record.text, sentence);
      if (!excerpt) continue;

      const key = excerpt.toLowerCase();
      if (seenSentences.has(key)) continue;
      seenSentences.add(key);

      findings.push({
        claim: excerpt,
        sourceUrl: record.url,
        evidence: excerpt,
      });
    }
  }

  return dedupeFindings(findings);
}

function normalizeFinding(value) {
  if (!isObject(value)) return null;

  const claim = firstString(value.claim, value.point, value.evidence);
  const evidence = firstString(value.evidence, value.claim, value.point);
  const sourceUrl = firstString(value.sourceUrl, value.source_url, value.url);

  if (!claim && !evidence) return null;
  return {
    claim: claim || evidence,
    sourceUrl,
    evidence: evidence || claim,
  };
}

function dedupeFindings(findings) {
  const result = [];
  const seen = new Set();

  for (const raw of findings) {
    const finding = normalizeFinding(raw);
    if (!finding) continue;

    const key = `${finding.claim.toLowerCase()}\u0000${finding.sourceUrl}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(finding);
  }

  return result;
}

function collectContextFindings(context) {
  const inputs = context && context.inputs;
  const structured = collectArrayProperty(inputs, 'findings')
    .map(normalizeFinding)
    .filter(Boolean);

  const records = [
    ...collectToolRecords(inputs),
    ...collectToolRecords(context && context.toolResults),
  ];

  return dedupeFindings([...structured, ...recordsToFindings(records)]);
}

function normalizePointKey(point) {
  return point.trim().toLowerCase().replace(/\s+/gu, ' ');
}

function collectKeyPoints(inputs, findings = []) {
  const points = [];
  const byKey = new Map();

  function add(point, support = []) {
    if (typeof point !== 'string' || !point.trim()) return;

    const cleanPoint = point.trim();
    const key = normalizePointKey(cleanPoint);
    let existing = byKey.get(key);

    if (!existing) {
      existing = { point: cleanPoint, support: [] };
      byKey.set(key, existing);
      points.push(existing);
    }

    existing.support = uniqueStrings(existing.support, support);
  }

  for (const raw of collectArrayProperty(inputs, 'keyPoints')) {
    if (typeof raw === 'string') {
      add(raw);
      continue;
    }
    if (!isObject(raw)) continue;

    add(
      firstString(raw.point, raw.claim),
      uniqueStrings(raw.support, raw.sourceUrl, raw.sourceUrls)
    );
  }

  for (const finding of findings) {
    if (!finding) continue;
    add(finding.claim, finding.sourceUrl);
  }

  return points;
}

function collectGoalText(value) {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (!isObject(value)) return '';

  for (const key of ['goal', 'prompt', 'query', 'text']) {
    const found = collectGoalText(value[key]);
    if (found) return found;
  }
  return '';
}

function getGoal(context) {
  const ctx = isObject(context) ? context : {};
  const stepInput = isObject(ctx.step) && isObject(ctx.step.input) ? ctx.step.input : {};

  return (
    collectGoalText(ctx.goal) ||
    collectGoalText(ctx.inputs) ||
    collectGoalText(ctx.step) ||
    collectGoalText(stepInput) ||
    ''
  );
}

function cleanUrlCandidate(candidate) {
  let value = candidate.trim().replace(/^[([{<]+/u, '');
  while (/[.,!?;:)\]}]$/u.test(value)) value = value.slice(0, -1);
  if (!/^https?:\/\//iu.test(value)) return '';

  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return value;
  } catch {
    return '';
  }
}

function addUrlsFromText(value, output, seen) {
  if (typeof value !== 'string') return;

  const matches = value.match(/https?:\/\/[^\s<>"'`]+/giu) || [];
  for (const match of matches) {
    const url = cleanUrlCandidate(match);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    output.push(url);
  }
}

function addSourceValue(value, output, seen, depth = 0) {
  if (depth > 8 || value == null) return;

  if (typeof value === 'string') {
    addUrlsFromText(value, output, seen);
    return;
  }

  if (Array.isArray(value)) {
    for (const item of value) addSourceValue(item, output, seen, depth + 1);
    return;
  }

  if (isObject(value)) {
    for (const child of Object.values(value)) {
      addSourceValue(child, output, seen, depth + 1);
    }
  }
}

function collectPlannerSources(context) {
  const ctx = isObject(context) ? context : {};
  const sources = [];
  const seen = new Set();

  function walkNamed(value, parentKey = '', depth = 0) {
    if (depth > 10 || value == null) return;

    if (typeof value === 'string') {
      if (SOURCE_KEYS.has(parentKey.toLowerCase())) {
        addUrlsFromText(value, sources, seen);
      }
      return;
    }

    if (Array.isArray(value)) {
      for (const item of value) walkNamed(item, parentKey, depth + 1);
      return;
    }

    if (!isObject(value)) return;

    for (const [key, child] of Object.entries(value)) {
      const normalizedKey = key.toLowerCase();
      if (SOURCE_KEYS.has(normalizedKey)) {
        addSourceValue(child, sources, seen);
      } else {
        walkNamed(child, normalizedKey, depth + 1);
      }
    }
  }

  walkNamed(ctx.inputs);
  walkNamed(ctx.step);
  walkNamed(ctx.sources, 'sources');
  walkNamed(ctx.goal);

  addUrlsFromText(getGoal(ctx), sources, seen);
  return sources;
}

function buildPlanner(context) {
  const sources = collectPlannerSources(context);
  const researchSources = sources.length ? sources : [null, null];
  const researchIds = researchSources.map((_, index) => `research-${index + 1}`);

  const steps = researchSources.map((source, index) => ({
    id: researchIds[index],
    agent: 'researcher',
    title: source ? `Research source ${index + 1}` : `Research stream ${index + 1}`,
    dependsOn: [],
    input: { sources: source ? [source] : [] },
  }));

  steps.push(
    {
      id: 'analyst',
      agent: 'analyst',
      title: 'Analyze the findings',
      dependsOn: researchIds,
    },
    {
      id: 'critic',
      agent: 'critic',
      title: 'Check claims against evidence',
      dependsOn: ['analyst'],
    },
    {
      id: 'writer',
      agent: 'writer',
      title: 'Write the briefing',
      dependsOn: ['analyst', 'critic'],
    },
    {
      id: 'formatter',
      agent: 'formatter',
      title: 'Format the briefing',
      dependsOn: ['writer'],
    }
  );

  return { steps };
}

function buildResearcher(context) {
  const ctx = isObject(context) ? context : {};
  const records = [
    ...collectToolRecords(ctx.toolResults),
    ...collectToolRecords(ctx.inputs),
  ];
  const findings = recordsToFindings(records);
  if (findings.length) return { findings };

  // Offline/demo fallback: no source text could be fetched (network blocked or
  // no sources supplied). Derive findings from the goal itself so the critic
  // and writer stages still demonstrate the full verification pipeline. These
  // findings are explicitly labeled as goal-derived, never as fetched evidence.
  const goal = typeof ctx.goal === 'string' ? ctx.goal.trim() : '';
  const stepTitle =
    ctx.step && typeof ctx.step.title === 'string' ? ctx.step.title.trim() : '';
  const seedText = [goal, stepTitle].filter(Boolean).join('. ');
  if (!seedText) return { findings: [] };

  let sentences = [];
  try {
    sentences = extractSentences(seedText, 6);
  } catch {
    sentences = [];
  }
  if (!sentences.length) sentences = [seedText];

  return {
    findings: sentences.slice(0, 6).map((sentence) => ({
      claim: sentence,
      sourceUrl: 'user-provided goal (no source fetched in demo mode)',
      evidence: sentence,
    })),
  };
}

function buildAnalyst(context) {
  const findings = collectContextFindings(context);
  const keyPoints = collectKeyPoints(context && context.inputs, findings);

  return {
    keyPoints,
    tensions: [],
    gaps: keyPoints.length ? [] : ['No fetched source text was available for analysis.'],
  };
}

function getPointKeywords(point) {
  const tokens = point.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  return [...new Set(tokens.filter((token) => !STOP_WORDS.has(token)))];
}

function evidenceSupportsPoint(point, evidence) {
  if (typeof point !== 'string' || typeof evidence !== 'string') return false;

  const normalizedPoint = point.toLowerCase().replace(/\s+/gu, ' ').trim();
  const normalizedEvidence = evidence.toLowerCase().replace(/\s+/gu, ' ').trim();
  if (!normalizedPoint || !normalizedEvidence) return false;
  if (normalizedEvidence.includes(normalizedPoint)) return true;

  const keywords = getPointKeywords(point);
  if (!keywords.length) return false;

  const evidenceTokens = new Set(normalizedEvidence.match(/[\p{L}\p{N}]+/gu) || []);
  return keywords.every((keyword) => evidenceTokens.has(keyword));
}

function matchingEvidence(point, findings) {
  const supportedSources = new Set(uniqueStrings(point && point.support));
  return findings.filter((finding) => {
    if (supportedSources.size && (!finding.sourceUrl || !supportedSources.has(finding.sourceUrl))) {
      return false;
    }

    return evidenceSupportsPoint(point && point.point, finding.evidence || finding.claim);
  });
}

function buildCritic(context) {
  const findings = collectContextFindings(context);
  const points = collectKeyPoints(context && context.inputs, findings);

  return {
    verdicts: points.map((point) => {
      const evidence = matchingEvidence(point, findings);
      const sourceUrls = uniqueStrings(evidence.map((item) => item.sourceUrl));
      const supported = evidence.length > 0;

      let reason;
      if (supported && sourceUrls.length) {
        reason = `Matching keywords were found in fetched evidence from ${sourceUrls.join(', ')}.`;
      } else if (supported) {
        reason = 'Matching keywords were found in fetched evidence.';
      } else {
        reason = 'No fetched evidence contained the key terms for this point.';
      }

      return {
        point: point.point,
        status: supported ? 'supported_by_cited_evidence' : 'partially_supported',
        reason,
        evidenceSpans: evidence.map((item) => item.evidence || item.claim).filter(Boolean),
      };
    }),
  };
}

function titleFromGoal(context) {
  const goal = getGoal(context).replace(/\s+/gu, ' ').trim();
  if (!goal) return 'Research Briefing';
  if (goal.length <= 120) return goal;
  return `${goal.slice(0, 117).trimEnd()}…`;
}

function collectVerdicts(inputs) {
  const allowed = new Set([
    'supported_by_cited_evidence',
    'partially_supported',
    'unsupported',
    'contradicted',
  ]);
  const verdicts = [];
  const seen = new Set();

  for (const raw of collectArrayProperty(inputs, 'verdicts')) {
    if (!isObject(raw) || typeof raw.point !== 'string') continue;
    if (!allowed.has(raw.status)) continue;

    const verdict = {
      point: raw.point.trim(),
      status: raw.status,
      reason: typeof raw.reason === 'string' ? raw.reason.trim() : '',
    };
    if (!verdict.point) continue;

    const key = `${verdict.point.toLowerCase()}\u0000${verdict.status}`;
    if (seen.has(key)) continue;
    seen.add(key);
    verdicts.push(verdict);
  }

  return verdicts;
}

function buildWriter(context) {
  const ctx = isObject(context) ? context : {};
  const findings = collectContextFindings(ctx);
  const points = collectKeyPoints(ctx.inputs, findings);
  const gaps = collectStringArrayProperty(ctx.inputs, 'gaps');
  const verdicts = collectVerdicts(ctx.inputs);

  const sections = points.map((point, index) => {
    const evidence = matchingEvidence(point, findings);
    const citations = uniqueStrings(
      point.support,
      evidence.map((item) => item.sourceUrl)
    );

    let body = point.point;
    const excerpt = evidence
      .map((item) => item.evidence || item.claim)
      .find((item) => item && item.trim() !== point.point.trim());

    if (excerpt) body += `\n\nEvidence: “${excerpt}”`;

    return {
      heading: `Finding ${index + 1}`,
      body,
      citations,
    };
  });

  if (!sections.length) {
    sections.push({
      heading: 'Evidence status',
      body: 'No fetched source evidence was available to summarize.',
      citations: [],
    });
  }

  const allCitations = uniqueStrings(sections.map((section) => section.citations));
  let summary;
  if (points.length && allCitations.length) {
    summary = `This briefing summarizes ${points.length} key point${points.length === 1 ? '' : 's'} and cites ${allCitations.length} source${allCitations.length === 1 ? '' : 's'}.`;
  } else if (points.length) {
    summary = `This briefing summarizes ${points.length} key point${points.length === 1 ? '' : 's'} from the supplied research inputs; no source URLs were available.`;
  } else {
    summary = 'No source-backed findings were available to summarize from the supplied research inputs.';
  }

  const openQuestions = [...gaps];
  for (const verdict of verdicts) {
    if (verdict.status !== 'supported_by_cited_evidence') {
      openQuestions.push(`Verify this claim: ${verdict.point}`);
    }
  }
  if (!points.length && !openQuestions.length) {
    openQuestions.push('What sources should be reviewed to substantiate the goal?');
  }

  return {
    title: titleFromGoal(ctx),
    summary,
    sections,
    openQuestions: uniqueStrings(openQuestions),
  };
}

function findWriterOutput(inputs) {
  let found = null;

  walkObjects(inputs, (value) => {
    if (
      !found &&
      Array.isArray(value.sections) &&
      typeof value.title === 'string' &&
      typeof value.summary === 'string'
    ) {
      found = value;
    }
  });

  return found;
}

function buildFormatter(context) {
  const ctx = isObject(context) ? context : {};
  const writer = findWriterOutput(ctx.inputs) || buildWriter(ctx);
  const title = firstString(writer.title, 'Research Briefing').replace(/\s+/gu, ' ');
  const summary = typeof writer.summary === 'string' ? writer.summary.trim() : '';
  const lines = [`# ${title}`, ''];

  if (summary) lines.push(summary);

  for (const section of Array.isArray(writer.sections) ? writer.sections : []) {
    if (!isObject(section)) continue;

    const heading = firstString(section.heading, 'Section');
    const body = typeof section.body === 'string' ? section.body.trim() : '';
    lines.push('', `## ${heading}`);
    if (body) lines.push('', body);

    const citations = uniqueStrings(section.citations);
    if (citations.length) {
      lines.push('', `Sources: ${citations.map((url) => `[${url}](${url})`).join('; ')}`);
    }
  }

  const openQuestions = uniqueStrings(writer.openQuestions);
  if (openQuestions.length) {
    lines.push('', '## Open questions');
    for (const question of openQuestions) lines.push(`- ${question}`);
  }

  const flags = collectVerdicts(ctx.inputs).filter((verdict) => verdict.status !== 'supported_by_cited_evidence');
  if (flags.length) {
    lines.push('', '## Critic flags');
    for (const flag of flags) {
      const reason = flag.reason ? ` — ${flag.reason}` : '';
      lines.push(`- **${flag.status}**: ${flag.point}${reason}`);
    }
  }

  const markdown = lines.join('\n').trim();
  return { markdown: markdown || '# Research Briefing' };
}

function schemaProperties(schema) {
  if (!isObject(schema)) return {};
  if (isObject(schema.properties)) return schema.properties;

  const properties = {};
  for (const [key, value] of Object.entries(schema)) {
    if (!SCHEMA_META_KEYS.has(key) && isObject(value)) properties[key] = value;
  }
  return properties;
}

function schemaType(schema) {
  if (!isObject(schema)) return undefined;
  if (typeof schema.type === 'string') return schema.type;

  if (Array.isArray(schema.enum) && schema.enum.length) {
    const value = schema.enum[0];
    if (Array.isArray(value)) return 'array';
    if (isObject(value)) return 'object';
    if (value === null) return 'null';
    return typeof value;
  }

  if (Object.prototype.hasOwnProperty.call(schema, 'items') || schema.minItems != null) {
    return 'array';
  }
  if (schema.minLength != null) return 'string';
  if (Object.keys(schemaProperties(schema)).length || Array.isArray(schema.required)) {
    return 'object';
  }
  return undefined;
}

function defaultForSchema(schema) {
  if (!isObject(schema)) return '';

  if (Array.isArray(schema.enum) && schema.enum.length) return schema.enum[0];

  const type = schemaType(schema);
  if (type === 'object') {
    const result = {};
    const properties = schemaProperties(schema);
    for (const key of Array.isArray(schema.required) ? schema.required : []) {
      result[key] = defaultForSchema(properties[key]);
    }
    return result;
  }

  if (type === 'array') {
    const result = [];
    const minItems = Math.max(0, Number(schema.minItems) || 0);
    for (let index = 0; index < minItems; index += 1) {
      result.push(defaultForSchema(schema.items));
    }
    return result;
  }

  if (type === 'string') {
    const minLength = Math.max(0, Number(schema.minLength) || 0);
    return 'x'.repeat(minLength);
  }

  if (type === 'number') return 0;
  if (type === 'boolean') return false;
  return null;
}

function normalizeForSchema(schema, value) {
  if (!isObject(schema)) return value;

  if (
    Array.isArray(schema.enum) &&
    schema.enum.length &&
    !schema.enum.some((item) => item === value)
  ) {
    value = schema.enum[0];
  }

  const type = schemaType(schema);

  if (type === 'object') {
    const result = isObject(value) ? { ...value } : {};
    const properties = schemaProperties(schema);

    for (const [key, propertySchema] of Object.entries(properties)) {
      if (Object.prototype.hasOwnProperty.call(result, key)) {
        result[key] = normalizeForSchema(propertySchema, result[key]);
      }
    }

    for (const key of Array.isArray(schema.required) ? schema.required : []) {
      if (!Object.prototype.hasOwnProperty.call(result, key)) {
        result[key] = defaultForSchema(properties[key]);
      }
    }
    return result;
  }

  if (type === 'array') {
    const items = Array.isArray(value) ? value : [];
    const result = items.map((item) => normalizeForSchema(schema.items, item));
    const minItems = Math.max(0, Number(schema.minItems) || 0);
    while (result.length < minItems) result.push(defaultForSchema(schema.items));
    return result;
  }

  if (type === 'string') {
    let result = typeof value === 'string' ? value : '';
    if (Array.isArray(schema.enum) && !schema.enum.includes(result)) {
      result = schema.enum.find((item) => typeof item === 'string') ?? schema.enum[0];
    }
    const minLength = Math.max(0, Number(schema.minLength) || 0);
    if (result.length < minLength) result += 'x'.repeat(minLength - result.length);
    return result;
  }

  if (type === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      value = Array.isArray(schema.enum)
        ? schema.enum.find((item) => typeof item === 'number') ?? 0
        : 0;
    }
    return value;
  }

  if (type === 'boolean') {
    if (typeof value !== 'boolean') {
      value = Array.isArray(schema.enum)
        ? schema.enum.find((item) => typeof item === 'boolean') ?? false
        : false;
    }
    return value;
  }

  return value;
}

function checkSchema(schema, value) {
  try {
    const result = validate(schema, value);
    if (result && typeof result === 'object' && typeof result.ok === 'boolean') {
      return result;
    }
    return { ok: result === true, errors: [] };
  } catch (error) {
    return {
      ok: false,
      errors: [error && error.message ? error.message : String(error)],
    };
  }
}

function ensureSchemaValid(schema, value, agentName) {
  if (!isObject(schema)) return value;

  const normalized = normalizeForSchema(schema, value);
  const firstCheck = checkSchema(schema, normalized);
  if (firstCheck.ok) return normalized;

  const fallback = normalizeForSchema(schema, defaultForSchema(schema));
  const fallbackCheck = checkSchema(schema, fallback);
  if (fallbackCheck.ok) return fallback;

  const errors = Array.isArray(fallbackCheck.errors)
    ? fallbackCheck.errors.join('; ')
    : 'unknown validation error';
  throw new Error(`Mock output for ${agentName} did not match its schema: ${errors}`);
}

async function completeStructured(options = {}) {
  const agent = options.agent;
  const schema = options.schema;
  const context = isObject(options.context) ? options.context : {};
  const agentName =
    typeof agent === 'string'
      ? agent.toLowerCase()
      : firstString(agent && agent.name, agent && agent.agent, agent && agent.id).toLowerCase();

  let data;
  switch (agentName) {
    case 'planner':
    case 'plan':
      data = buildPlanner(context);
      break;
    case 'researcher':
      data = buildResearcher(context);
      break;
    case 'analyst':
      data = buildAnalyst(context);
      break;
    case 'critic':
      data = buildCritic(context);
      break;
    case 'writer':
      data = buildWriter(context);
      break;
    case 'formatter':
      data = buildFormatter(context);
      break;
    default:
      data = defaultForSchema(schema);
      break;
  }

  data = ensureSchemaValid(schema, data, agentName || 'unknown');

  return {
    data,
    usage: {
      promptTokens: 0,
      completionTokens: 0,
    },
  };
}

module.exports = { completeStructured };
