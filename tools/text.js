'use strict';

const STOP_WORDS = new Set([
  'a', 'about', 'above', 'after', 'again', 'against', 'all', 'also', 'am',
  'an', 'and', 'any', 'are', 'as', 'at', 'be', 'because', 'been', 'before',
  'being', 'below', 'between', 'both', 'but', 'by', 'can', 'could', 'did',
  'do', 'does', 'doing', 'down', 'during', 'each', 'few', 'for', 'from',
  'further', 'had', 'has', 'have', 'having', 'he', 'her', 'here', 'hers',
  'herself', 'him', 'himself', 'his', 'how', 'i', 'if', 'in', 'into', 'is',
  'it', 'its', 'itself', 'just', 'may', 'me', 'might', 'more', 'most', 'must',
  'my', 'myself', 'no', 'nor', 'not', 'of', 'off', 'on', 'once', 'only', 'or',
  'other', 'our', 'ours', 'ourselves', 'out', 'over', 'own', 'same', 'she',
  'should', 'so', 'some', 'such', 'than', 'that', 'the', 'their', 'theirs',
  'them', 'themselves', 'then', 'there', 'these', 'they', 'this', 'those',
  'through', 'to', 'too', 'under', 'until', 'up', 'very', 'was', 'we', 'were',
  'what', 'when', 'where', 'which', 'while', 'who', 'whom', 'why', 'will',
  'with', 'would', 'you', 'your', 'yours', 'yourself', 'yourselves'
]);

const ENTITY_MAP = Object.freeze({
  amp: '&',
  AMP: '&',
  apos: "'",
  bdquo: '„',
  bull: '•',
  cent: '¢',
  copy: '©',
  deg: '°',
  divide: '÷',
  emsp: '\u2003',
  ensp: '\u2002',
  euro: '€',
  frac12: '½',
  frac14: '¼',
  frac34: '¾',
  gt: '>',
  GT: '>',
  hellip: '…',
  laquo: '«',
  ldquo: '“',
  lsquo: '‘',
  lt: '<',
  LT: '<',
  mdash: '—',
  micro: 'µ',
  middot: '·',
  nbsp: '\u00a0',
  ndash: '–',
  para: '¶',
  plusmn: '±',
  pound: '£',
  quot: '"',
  reg: '®',
  rdquo: '”',
  rsquo: '’',
  sect: '§',
  shy: '\u00ad',
  thinsp: '\u2009',
  trade: '™',
  times: '×',
  yen: '¥',
  Tab: '\t',
  NewLine: '\n'
});

const SENTENCE_ENDINGS = new Set(['.', '!', '?', '。', '！', '？', '…']);
const CLOSING_MARKS = new Set([
  '"', "'", ')', ']', '}', '”', '’', '»', '›', '」', '』', '）', '】', '》'
]);
const COMMON_ABBREVIATIONS = new Set([
  'adm', 'al', 'apr', 'aug', 'capt', 'cmdr', 'col', 'dec', 'dept', 'dr',
  'e.g', 'est', 'etc', 'feb', 'fig', 'gen', 'gov', 'i.e', 'inc', 'jan', 'jr',
  'jul', 'jun', 'lt', 'ltd', 'mar', 'may', 'mrs', 'ms', 'mr', 'nov', 'oct',
  'p.m', 'prof', 'rep', 'rev', 'sen', 'sep', 'sept', 'sgt', 'sr', 'st',
  'u.k', 'u.n', 'u.s', 'vs', 'vol', 'a.m'
]);

const WORD_PATTERN = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu;

function asString(value) {
  return value == null ? '' : String(value);
}

function decodeEntities(value) {
  return value.replace(
    /&(#(?:x[0-9a-f]+|\d+);?|[a-z][a-z0-9]+;)/gi,
    (match, entity) => {
      const body = entity.endsWith(';') ? entity.slice(0, -1) : entity;

      if (body[0] === '#') {
        const hex = /^#x/i.test(body);
        const codePoint = Number.parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10);

        if (
          !Number.isInteger(codePoint) ||
          codePoint === 0 ||
          codePoint > 0x10ffff ||
          (codePoint >= 0xd800 && codePoint <= 0xdfff)
        ) {
          return '\ufffd';
        }

        return String.fromCodePoint(codePoint);
      }

      return Object.prototype.hasOwnProperty.call(ENTITY_MAP, body)
        ? ENTITY_MAP[body]
        : match;
    }
  );
}

function cleanHtmlText(fragment) {
  const withoutMarkup = asString(fragment)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ')
    .replace(/<[^>]*>/g, ' ');

  return decodeEntities(withoutMarkup).replace(/\s+/gu, ' ').trim();
}

function stripHtml(html) {
  const source = asString(html);
  const titleMatch = source.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i);

  return {
    title: titleMatch ? cleanHtmlText(titleMatch[1]) : '',
    text: cleanHtmlText(source)
  };
}

function isAbbreviation(text, start, periodIndex) {
  const before = text.slice(start, periodIndex);
  const match = before.match(/([\p{L}]+(?:\.[\p{L}]+)*)$/u);

  if (!match) {
    return false;
  }

  const token = match[1].toLowerCase();
  if (COMMON_ABBREVIATIONS.has(token)) {
    return true;
  }

  if (/^[\p{L}]$/u.test(token)) {
    let next = periodIndex + 1;
    while (next < text.length && /\s/u.test(text[next])) {
      next += 1;
    }
    return /^\p{Lu}/u.test(text.slice(next));
  }

  return false;
}

function splitSentences(text) {
  const sentences = [];
  let start = 0;

  for (let i = 0; i < text.length; i += 1) {
    const character = text[i];
    if (!SENTENCE_ENDINGS.has(character)) {
      continue;
    }

    if (
      character === '.' &&
      i > 0 &&
      i + 1 < text.length &&
      /\d/u.test(text[i - 1]) &&
      /\d/u.test(text[i + 1])
    ) {
      continue;
    }

    if (character === '.' && /^\s*\d+$/u.test(text.slice(start, i))) {
      continue;
    }

    let end = i + 1;
    while (end < text.length && CLOSING_MARKS.has(text[end])) {
      end += 1;
    }

    if (end < text.length && !/\s/u.test(text[end])) {
      continue;
    }

    if (character === '.' && isAbbreviation(text, start, i)) {
      continue;
    }

    const sentence = text.slice(start, end).trim();
    if (sentence) {
      sentences.push(sentence);
    }

    start = end;
    i = end - 1;
  }

  const remainder = text.slice(start).trim();
  if (remainder) {
    sentences.push(remainder);
  }

  return sentences;
}

function extractSentences(text, maxSentences = 10) {
  const normalized = asString(text).replace(/\s+/gu, ' ').trim();
  if (!normalized) {
    return [];
  }

  const sentences = splitSentences(normalized);
  if (!sentences.length) {
    return [];
  }

  const requested = Number(maxSentences);
  const limit = Number.isFinite(requested)
    ? Math.max(0, Math.floor(requested))
    : sentences.length;

  if (limit === 0) {
    return [];
  }

  const analyses = sentences.map((sentence, index) => {
    const tokens = sentence.match(WORD_PATTERN) || [];
    const keywords = new Set();

    for (const rawToken of tokens) {
      const token = rawToken.toLowerCase();
      const acronym = rawToken.length >= 2 && rawToken === rawToken.toUpperCase();

      if (
        !STOP_WORDS.has(token) &&
        (token.length >= 3 || acronym || /\d/u.test(token))
      ) {
        keywords.add(token);
      }
    }

    return { sentence, index, tokens, keywords };
  });

  const frequency = new Map();
  for (const analysis of analyses) {
    for (const keyword of analysis.keywords) {
      frequency.set(keyword, (frequency.get(keyword) || 0) + 1);
    }
  }

  const ranked = analyses.map((analysis) => {
    let keywordWeight = 0;
    for (const keyword of analysis.keywords) {
      keywordWeight += 1 + Math.log(frequency.get(keyword) || 1);
    }

    const wordCount = analysis.tokens.length;
    const density = keywordWeight / Math.max(1, wordCount);
    const lengthScore = Math.min(wordCount, 30) / 30;

    return {
      sentence: analysis.sentence,
      index: analysis.index,
      score: density * 0.85 + lengthScore * 0.15
    };
  });

  return ranked
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, limit)
    .sort((a, b) => a.index - b.index)
    .map((item) => item.sentence);
}

function truncate(text, maxChars) {
  const value = asString(text);
  const requested = Number(maxChars);

  if (!Number.isFinite(requested)) {
    return value;
  }

  const limit = Math.max(0, Math.floor(requested));
  if (value.length <= limit) {
    return value;
  }
  if (limit === 0) {
    return '';
  }
  if (limit === 1) {
    return '…';
  }

  let end = limit - 1;
  if (
    end > 0 &&
    end < value.length &&
    /[\uD800-\uDBFF]/u.test(value[end - 1]) &&
    /[\uDC00-\uDFFF]/u.test(value[end])
  ) {
    end -= 1;
  }

  let prefix = value.slice(0, end);
  if (end < value.length && !/\s/u.test(value[end])) {
    const lastWhitespace = prefix.search(/\s+\S*$/u);
    if (lastWhitespace === -1) {
      return '…';
    }
    prefix = prefix.slice(0, lastWhitespace);
  }

  prefix = prefix.trimEnd();
  return prefix ? `${prefix}…` : '…';
}

module.exports = {
  extractSentences,
  truncate,
  stripHtml
};
