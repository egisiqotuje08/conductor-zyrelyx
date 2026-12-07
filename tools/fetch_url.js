'use strict';

const dns = require('node:dns');
const net = require('node:net');
const { URL } = require('node:url');
const { TextDecoder } = require('node:util');

// R6.2: 20s total deadline (DNS + redirects + body). The old 8s
// budget zeroed whole sources when a vendor CDN answered slowly
// (snowflake smoke: 3/3 fetches ETIMEDOUT at ~9s), which reads as
// "no claims" downstream. One retry on transient network errors.
const TIMEOUT_MS = 20_000;
const TRANSIENT_CODES = new Set(['ETIMEDOUT', 'ECONNRESET', 'EAI_AGAIN', 'ECONNREFUSED']);
const MAX_REDIRECTS = 3;
const MAX_BODY_BYTES = 200 * 1024;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function codedError(message, code, cause) {
  const error = new Error(message);
  error.code = code;
  if (cause !== undefined) error.cause = cause;
  return error;
}

function timeoutError(message = 'Request timed out', cause) {
  return codedError(message, 'ETIMEDOUT', cause);
}

function remainingMs(deadline) {
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw timeoutError();
  return Math.max(1, Math.ceil(remaining));
}

function ipv4ToBigInt(address) {
  const parts = address.split('.');
  if (parts.length !== 4) return null;

  let value = 0n;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    value = (value << 8n) | BigInt(octet);
  }
  return value;
}

function ipv6ToBigInt(address) {
  let source = address.toLowerCase();
  const zoneIndex = source.indexOf('%');
  if (zoneIndex !== -1) source = source.slice(0, zoneIndex);

  if (source.includes('.')) {
    const lastColon = source.lastIndexOf(':');
    if (lastColon === -1) return null;

    const embedded = ipv4ToBigInt(source.slice(lastColon + 1));
    if (embedded === null) return null;

    const firstGroup = Number((embedded >> 16n) & 0xffffn).toString(16);
    const secondGroup = Number(embedded & 0xffffn).toString(16);
    source = `${source.slice(0, lastColon + 1)}${firstGroup}:${secondGroup}`;
  }

  const compressionIndex = source.indexOf('::');
  if (compressionIndex !== source.lastIndexOf('::')) return null;

  let groups;
  if (compressionIndex !== -1) {
    const leftSource = source.slice(0, compressionIndex);
    const rightSource = source.slice(compressionIndex + 2);
    const left = leftSource ? leftSource.split(':') : [];
    const right = rightSource ? rightSource.split(':') : [];
    const missing = 8 - left.length - right.length;
    if (missing < 1) return null;
    groups = [...left, ...Array(missing).fill('0'), ...right];
  } else {
    groups = source.split(':');
    if (groups.length !== 8) return null;
  }

  if (groups.length !== 8) return null;

  let value = 0n;
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
    value = (value << 16n) | BigInt(parseInt(group, 16));
  }
  return value;
}

function inCidr(value, network, prefix, bitLength) {
  const shift = BigInt(bitLength - prefix);
  return (value >> shift) === (network >> shift);
}

const IPV4_BLOCKED_CIDRS = [
  ['0.0.0.0', 8],       // This network
  ['10.0.0.0', 8],      // Private
  ['100.64.0.0', 10],   // Shared address space
  ['127.0.0.0', 8],     // Loopback
  ['169.254.0.0', 16],  // Link-local
  ['172.16.0.0', 12],   // Private
  ['192.0.0.0', 24],    // IETF protocol assignments
  ['192.0.2.0', 24],    // Documentation
  ['192.88.99.0', 24],  // Deprecated relay anycast
  ['192.168.0.0', 16],  // Private
  ['198.18.0.0', 15],   // Benchmarking
  ['198.51.100.0', 24], // Documentation
  ['203.0.113.0', 24],  // Documentation
  ['224.0.0.0', 4],     // Multicast
  ['240.0.0.0', 4]      // Reserved, including broadcast
].map(([address, prefix]) => ({
  network: ipv4ToBigInt(address),
  prefix
}));

const IPV6_GLOBAL_UNICAST = {
  network: ipv6ToBigInt('2000::'),
  prefix: 3
};

const IPV6_BLOCKED_CIDRS = [
  ['2001::', 23],     // IETF protocol assignments
  ['2001:db8::', 32], // Documentation
  ['2002::', 16],     // Deprecated 6to4
  ['3fff::', 20]      // Documentation
].map(([address, prefix]) => ({
  network: ipv6ToBigInt(address),
  prefix
}));

function isPrivateIp(ip) {
  if (typeof ip !== 'string') return true;

  const family = net.isIP(ip);
  if (family === 4) {
    const value = ipv4ToBigInt(ip);
    if (value === null) return true;
    return IPV4_BLOCKED_CIDRS.some(({ network, prefix }) =>
      inCidr(value, network, prefix, 32)
    );
  }

  if (family === 6) {
    const value = ipv6ToBigInt(ip);
    if (value === null) return true;

    // Only global-unicast IPv6 is accepted; special ranges are denied conservatively.
    if (!inCidr(value, IPV6_GLOBAL_UNICAST.network, IPV6_GLOBAL_UNICAST.prefix, 128)) {
      return true;
    }

    return IPV6_BLOCKED_CIDRS.some(({ network, prefix }) =>
      inCidr(value, network, prefix, 128)
    );
  }

  // Fail closed for malformed or unsupported address strings.
  return true;
}

function inputToString(input) {
  try {
    return input instanceof URL ? input.href : String(input);
  } catch (error) {
    throw codedError('Invalid URL', 'ERR_INVALID_URL', error);
  }
}

function parseUrl(input) {
  try {
    return new URL(inputToString(input));
  } catch (error) {
    if (error && error.code === 'ERR_INVALID_URL') throw error;
    throw codedError('Invalid URL', 'ERR_INVALID_URL', error);
  }
}

function withTimeout(promise, ms, message) {
  if (ms <= 0) return Promise.reject(timeoutError(message));

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(timeoutError(message)), ms);
    Promise.resolve(promise).then(
      value => {
        clearTimeout(timer);
        resolve(value);
      },
      error => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

async function assertPublicUrlUntil(input, deadline) {
  const parsed = parseUrl(input);

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw codedError('Only HTTP and HTTPS URLs are allowed', 'ERR_SSRF_BLOCKED');
  }
  if (parsed.username || parsed.password) {
    throw codedError('URLs containing credentials are not allowed', 'ERR_SSRF_BLOCKED');
  }

  let hostname = parsed.hostname;
  if (hostname.startsWith('[') && hostname.endsWith(']')) {
    hostname = hostname.slice(1, -1);
  }
  if (!hostname) {
    throw codedError('URL has no hostname', 'ERR_INVALID_URL');
  }

  const canonicalHost = hostname.toLowerCase().replace(/\.+$/, '');
  if (canonicalHost === 'localhost' || canonicalHost.endsWith('.localhost')) {
    throw codedError('Localhost URLs are not allowed', 'ERR_SSRF_BLOCKED');
  }

  let records;
  try {
    const lookup = dns.promises.lookup(hostname, { all: true, verbatim: true });
    records = await withTimeout(
      lookup,
      remainingMs(deadline),
      'DNS lookup timed out'
    );
  } catch (error) {
    if (error && error.code === 'ETIMEDOUT') throw error;
    const code = error && typeof error.code === 'string'
      ? error.code
      : 'ERR_DNS_LOOKUP';
    throw codedError('Unable to resolve URL hostname', code, error);
  }

  const addresses = Array.isArray(records) ? records : [records];
  if (addresses.length === 0) {
    throw codedError('URL hostname resolved to no addresses', 'ERR_SSRF_BLOCKED');
  }

  for (const record of addresses) {
    const address = typeof record === 'string' ? record : record && record.address;
    if (typeof address !== 'string' || isPrivateIp(address)) {
      // Fake-IP DNS proxies (some sandboxed egress setups) resolve every
      // hostname into 198.18.0.0/15 and route at the proxy layer. Operators
      // in such environments may opt in explicitly; the default stays strict.
      const fakeIpAllowed =
        process.env.CONDUCTOR_ALLOW_FAKEIP_DNS === '1' &&
        typeof address === 'string' &&
        /^198\.(18|19)\./.test(address);
      if (!fakeIpAllowed) {
        throw codedError('URL resolves to a non-public IP address', 'ERR_SSRF_BLOCKED');
      }
    }
  }

  return parsed;
}

async function assertPublicUrl(input) {
  return assertPublicUrlUntil(input, Date.now() + TIMEOUT_MS);
}

async function startRequest(url, deadline) {
  if (typeof globalThis.fetch !== 'function') {
    throw codedError('Global fetch is unavailable', 'ERR_FETCH_UNAVAILABLE');
  }

  const controller = new AbortController();
  const timeout = remainingMs(deadline);
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeout);

  try {
    const response = await globalThis.fetch(url.href, {
      method: 'GET',
      redirect: 'manual',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Conductor/1.0 (multi-agent research console; +https://github.com/egisiqotuje08/conductor-zyrelyx)',
        Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5',
        'Accept-Language': 'en'
      }
    });

    return {
      response,
      timedOut: () => timedOut,
      clear: () => clearTimeout(timer)
    };
  } catch (error) {
    clearTimeout(timer);
    if (timedOut || (error && (error.name === 'AbortError' || error.name === 'TimeoutError'))) {
      throw timeoutError('URL request timed out', error);
    }

    const causeCode = error && error.cause && error.cause.code;
    const code = error && typeof error.code === 'string'
      ? error.code
      : typeof causeCode === 'string'
        ? causeCode
        : 'ERR_FETCH';
    throw codedError('URL request failed', code, error);
  }
}

async function cancelResponseBody(response) {
  if (!response.body) return;
  try {
    await response.body.cancel();
  } catch {
    // The redirect response body is discarded.
  }
}

async function readLimitedBody(response) {
  if (!response.body || typeof response.body.getReader !== 'function') {
    return Buffer.alloc(0);
  }

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  let completed = false;

  try {
    while (total < MAX_BODY_BYTES) {
      const { done, value } = await reader.read();
      if (done) {
        completed = true;
        break;
      }
      if (!value || value.byteLength === 0) continue;

      const available = MAX_BODY_BYTES - total;
      const length = Math.min(value.byteLength, available);
      chunks.push(Buffer.from(value.subarray(0, length)));
      total += length;

      if (length < value.byteLength) break;
    }

    if (!completed && total >= MAX_BODY_BYTES) {
      try {
        await reader.cancel();
      } catch {
        // The body has been capped and is discarded.
      }
    }

    return Buffer.concat(chunks, total);
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Ignore errors while releasing an already-closed stream.
    }
  }
}

function decodeResponseBody(bytes, contentType) {
  const charsetMatch = /\bcharset\s*=\s*["']?([^;"'\s]+)/i.exec(contentType || '');
  if (charsetMatch) {
    try {
      return new TextDecoder(charsetMatch[1], { fatal: false }).decode(bytes);
    } catch {
      // Fall back to UTF-8 for unknown or unsupported labels.
    }
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

const HTML_ENTITIES = new Map([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  ['nbsp', '\u00a0'],
  ['ensp', '\u2002'],
  ['emsp', '\u2003'],
  ['thinsp', '\u2009'],
  ['ndash', '\u2013'],
  ['mdash', '\u2014'],
  ['lsquo', '\u2018'],
  ['rsquo', '\u2019'],
  ['ldquo', '\u201c'],
  ['rdquo', '\u201d'],
  ['hellip', '\u2026'],
  ['bull', '\u2022'],
  ['copy', '\u00a9'],
  ['reg', '\u00ae'],
  ['trade', '\u2122'],
  ['euro', '\u20ac'],
  ['pound', '\u00a3'],
  ['yen', '\u00a5'],
  ['cent', '\u00a2'],
  ['sect', '\u00a7'],
  ['para', '\u00b6'],
  ['middot', '\u00b7'],
  ['times', '\u00d7'],
  ['divide', '\u00f7'],
  ['plusmn', '\u00b1'],
  ['deg', '\u00b0'],
  ['micro', '\u00b5'],
  ['frac12', '\u00bd'],
  ['frac14', '\u00bc'],
  ['frac34', '\u00be']
]);

function decodeHtmlEntities(value) {
  return value.replace(/&(#(?:x[0-9a-f]+|\d+)|[a-z][a-z0-9]+);/gi, (match, entity) => {
    if (entity[0] !== '#') {
      return HTML_ENTITIES.get(entity.toLowerCase()) ?? match;
    }

    const isHex = entity[1] === 'x' || entity[1] === 'X';
    const codePoint = Number.parseInt(entity.slice(isHex ? 2 : 1), isHex ? 16 : 10);
    if (
      !Number.isInteger(codePoint) ||
      codePoint <= 0 ||
      codePoint > 0x10ffff ||
      (codePoint >= 0xd800 && codePoint <= 0xdfff)
    ) {
      return '\ufffd';
    }

    try {
      return String.fromCodePoint(codePoint);
    } catch {
      return '\ufffd';
    }
  });
}

function normalizeWhitespace(value) {
  return value.replace(/\s+/gu, ' ').trim();
}

function extractPage(html) {
  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(html);
  const titleSource = titleMatch
    ? titleMatch[1].replace(/<[^>]*>/g, ' ')
    : '';

  const bodySource = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<head\b[^>]*>[\s\S]*?<\/head\s*>/gi, ' ')
    .replace(/<title\b[^>]*>[\s\S]*?<\/title\s*>/gi, ' ')
    .replace(/<br\b[^>]*\/?>/gi, ' ')
    .replace(/<[^>]*>/g, ' ');

  return {
    title: normalizeWhitespace(decodeHtmlEntities(titleSource)),
    text: normalizeWhitespace(decodeHtmlEntities(bodySource))
  };
}

async function fetchUrl(input) {
  try {
    return await fetchUrlOnce(input);
  } catch (error) {
    if (!error || !TRANSIENT_CODES.has(error.code)) throw error;
    await new Promise((resolve) => setTimeout(resolve, 1500));
    return fetchUrlOnce(input);
  }
}

async function fetchUrlOnce(input) {
  const originalUrl = inputToString(input);
  const deadline = Date.now() + TIMEOUT_MS;
  let current = await assertPublicUrlUntil(originalUrl, deadline);
  let redirects = 0;

  while (true) {
    const request = await startRequest(current, deadline);

    try {
      const { response } = request;
      const location = response.headers && typeof response.headers.get === 'function'
        ? response.headers.get('location')
        : null;

      if (REDIRECT_STATUSES.has(response.status) && location !== null) {
        await cancelResponseBody(response);
        if (request.timedOut()) throw timeoutError('URL request timed out');

        if (redirects >= MAX_REDIRECTS) {
          throw codedError('Too many redirects', 'ERR_TOO_MANY_REDIRECTS');
        }

        let target;
        try {
          target = new URL(location, current);
        } catch (error) {
          throw codedError('Invalid redirect URL', 'ERR_INVALID_URL', error);
        }

        request.clear();
        current = await assertPublicUrlUntil(target, deadline);
        redirects += 1;
        continue;
      }

      const bytes = await readLimitedBody(response);
      if (request.timedOut()) throw timeoutError('URL request timed out');

      const contentType = response.headers && typeof response.headers.get === 'function'
        ? response.headers.get('content-type') || ''
        : '';
      const html = decodeResponseBody(bytes, contentType);
      const page = extractPage(html);

      const MAX_TEXT_CHARS = 8000;
      const text = page.text.length > MAX_TEXT_CHARS
        ? page.text.slice(0, MAX_TEXT_CHARS)
        : page.text;

      // Snapshot metadata: capture time + archive hash of the exact
      // extracted text, so evidence freshness is auditable downstream
      // ("supported" = literal entailment, not current truth).
      const { snapshotMeta } = require('../engine/freshness');
      const meta = snapshotMeta(text, {
        url: originalUrl,
        finalUrl: current.href,
        status: response.status,
        title: page.title,
      });
      return {
        url: originalUrl,
        finalUrl: current.href,
        status: response.status,
        title: page.title,
        text,
        truncated: page.text.length > MAX_TEXT_CHARS,
        capturedAt: meta.capturedAt,
        sha256: meta.sha256,
        sha256Short: meta.sha256Short,
        freshness: meta.freshness,
        snapshot: meta,
      };
    } catch (error) {
      if (request.timedOut()) {
        throw timeoutError('URL request timed out', error);
      }
      if (error && typeof error.code === 'string') throw error;

      const causeCode = error && error.cause && error.cause.code;
      const code = typeof causeCode === 'string' ? causeCode : 'ERR_FETCH';
      throw codedError('Failed to read URL response', code, error);
    } finally {
      request.clear();
    }
  }
}

module.exports = {
  fetchUrl,
  isPrivateIp,
  assertPublicUrl
};
