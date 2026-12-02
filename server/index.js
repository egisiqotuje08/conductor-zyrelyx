'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const PUBLIC_ROOT = path.resolve(__dirname, '..', 'public');

const CONTENT_TYPES = Object.freeze({
  '.css': 'text/css; charset=utf-8',
  '.gif': 'image/gif',
  '.htm': 'text/html; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
});

const apiModule = require('./api');

function resolveApiHandler(mod) {
  if (typeof mod === 'function') return mod;
  if (!mod || typeof mod !== 'object') return null;

  for (const name of ['handleApi', 'apiHandler', 'handleRequest', 'handler', 'handle']) {
    if (typeof mod[name] === 'function') return mod[name].bind(mod);
  }

  if (typeof mod.default === 'function') return mod.default.bind(mod);

  if (typeof mod.createApi === 'function') {
    try {
      const { SqliteRunStore } = require('../store/sqlite');
      const { EventBus } = require('../engine/events');
      const { Scheduler } = require('../engine/scheduler');
      const runnerModule = require('../engine/runner');
      const { Router } = require('../llm/router');
      const store = new SqliteRunStore();
      const events = new EventBus({ store });
      const runner = {
        executeStep: (run, step) =>
          runnerModule.executeStep(run, step, {
            llm: run.router || run.llm || run._router,
            router: run.router || run.llm || run._router,
            events,
          }),
      };
      const scheduler = new Scheduler({ store, events, runner });
      const handler = mod.createApi({ store, events, scheduler });
      if (typeof handler === 'function') {
        // Crash-resume: runs left non-terminal by a previous process are
        // resumed; completed steps keep their persisted outputs.
        setImmediate(async () => {
          try {
            const interrupted = await store.claimInterrupted();
            for (const run of interrupted) {
              const router = new Router(
                require('./api').buildRouterConfig
                  ? require('./api').buildRouterConfig({})
                  : { mock: true }
              );
              Object.defineProperty(run, 'router', {
                configurable: true, enumerable: false, writable: true, value: router,
              });
              console.log(`[Conductor] Resuming interrupted run ${run.id} (status was ${run.status})`);
              scheduler.run(run).catch((error) =>
                console.error(`[Conductor] Resume of run ${run.id} failed:`, error.message));
            }
          } catch (error) {
            console.error('[Conductor] Boot resume scan failed:', error.message);
          }
        });
        return handler;
      }
    } catch (error) {
      console.error('[Conductor] Could not initialize API handler:', error.message);
    }
  }

  if (typeof mod.createApiHandler === 'function') {
    try {
      const handler = mod.createApiHandler();
      if (typeof handler === 'function') return handler;
    } catch (error) {
      console.error('[Conductor] Could not initialize API handler:', error.message);
    }
  }

  return null;
}

const apiHandler = resolveApiHandler(apiModule);

function getDemoMode() {
  if (process.env.DEMO_MODE !== undefined) {
    return !/^(0|false|no|off)$/i.test(process.env.DEMO_MODE.trim());
  }

  for (const name of ['isDemoMode', 'getDemoMode']) {
    if (typeof apiModule?.[name] === 'function') {
      try {
        const value = apiModule[name]();
        if (typeof value === 'boolean') return value;
      } catch (error) {
        console.error(`[Conductor] Could not read demo-mode status:`, error.message);
      }
    }
  }

  if (typeof apiModule?.demoMode === 'boolean') return apiModule.demoMode;

  const configuredKeys = [
    process.env.OPENAI_API_KEY,
    process.env.LLM_API_KEY,
    process.env.CONDUCTOR_API_KEY,
    process.env.API_KEY,
  ];
  return !configuredKeys.some((key) => typeof key === 'string' && key.trim());
}

const demoMode = getDemoMode();

function sendText(res, status, message, extraHeaders = {}) {
  if (res.headersSent || res.writableEnded) return;

  const body = Buffer.from(`${message}\n`, 'utf8');
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': body.length,
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(body);
}

function sendJson(res, status, value) {
  if (res.headersSent || res.writableEnded) return;

  const body = Buffer.from(JSON.stringify(value), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function isPathWithin(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === '' ||
    (relative !== '..' &&
      !relative.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relative));
}

function getRawPath(req, parsedUrl) {
  const target = String(req.url || '/');

  if (/^[a-z][a-z\d+.-]*:\/\//i.test(target)) {
    return parsedUrl.pathname;
  }

  const queryIndex = target.indexOf('?');
  const hashIndex = target.indexOf('#');
  const end = Math.min(
    queryIndex === -1 ? target.length : queryIndex,
    hashIndex === -1 ? target.length : hashIndex,
  );
  const rawPath = target.slice(0, end) || '/';

  return rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
}

async function serveStatic(req, res, parsedUrl) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    sendText(res, 405, 'Method not allowed', { Allow: 'GET, HEAD' });
    return;
  }

  let pathname;
  try {
    pathname = decodeURIComponent(getRawPath(req, parsedUrl));
  } catch {
    sendText(res, 400, 'Bad request');
    return;
  }

  if (pathname.includes('\0') || pathname.includes('\\')) {
    sendText(res, 403, 'Forbidden');
    return;
  }

  const relativePath = pathname.replace(/^\/+/, '') || 'index.html';
  const candidate = path.resolve(PUBLIC_ROOT, relativePath);

  if (!isPathWithin(PUBLIC_ROOT, candidate)) {
    sendText(res, 403, 'Forbidden');
    return;
  }

  try {
    const realRoot = await fs.promises.realpath(PUBLIC_ROOT);
    let filePath = candidate;
    let stat = await fs.promises.stat(filePath);

    if (stat.isDirectory()) {
      filePath = path.join(filePath, 'index.html');
      stat = await fs.promises.stat(filePath);
    }

    const realFile = await fs.promises.realpath(filePath);
    if (!isPathWithin(realRoot, realFile)) {
      sendText(res, 403, 'Forbidden');
      return;
    }

    stat = await fs.promises.stat(realFile);
    if (!stat.isFile()) {
      sendText(res, 404, 'Not found');
      return;
    }

    const extension = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': CONTENT_TYPES[extension] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Last-Modified': stat.mtime.toUTCString(),
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });

    if (req.method === 'HEAD') {
      res.end();
      return;
    }

    const stream = fs.createReadStream(realFile);
    stream.on('error', (error) => {
      console.error('[Conductor] Static file stream failed:', error.message);
      if (!res.headersSent) sendText(res, 500, 'Internal server error');
      else if (!res.writableEnded) res.destroy();
    });
    stream.pipe(res);
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR' || error.code === 'ELOOP') {
      sendText(res, 404, 'Not found');
    } else if (error.code === 'EACCES' || error.code === 'EPERM') {
      sendText(res, 403, 'Forbidden');
    } else {
      console.error('[Conductor] Static file request failed:', error);
      sendText(res, 500, 'Internal server error');
    }
  }
}

async function handleRequest(req, res) {
  let parsedUrl;
  try {
    parsedUrl = new URL(req.url || '/', 'http://localhost');
  } catch {
    sendText(res, 400, 'Bad request');
    return;
  }

  if (parsedUrl.pathname === '/api' || parsedUrl.pathname.startsWith('/api/')) {
    if (!apiHandler) {
      sendJson(res, 503, { error: 'API handler is unavailable' });
      return;
    }

    try {
      await apiHandler(req, res, parsedUrl);
    } catch (error) {
      console.error('[Conductor] API request failed:', error);
      if (!res.headersSent) sendJson(res, 500, { error: 'Internal server error' });
      else if (!res.writableEnded) res.destroy();
    }
    return;
  }

  await serveStatic(req, res, parsedUrl);
}

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch((error) => {
    console.error('[Conductor] Request failed:', error);
    if (!res.headersSent) sendText(res, 500, 'Internal server error');
    else if (!res.writableEnded) res.destroy();
  });
});

const port = process.env.PORT === undefined || process.env.PORT.trim() === ''
  ? 8787
  : Number(process.env.PORT);

if (!Number.isInteger(port) || port < 0 || port > 65535) {
  throw new Error('PORT must be an integer between 0 and 65535');
}

server.on('error', (error) => {
  console.error('[Conductor] Server error:', error);
  process.exitCode = 1;
});

server.listen(port, () => {
  const address = server.address();
  const listeningPort = address && typeof address === 'object' ? address.port : port;
  console.log(
    `[Conductor] listening on http://localhost:${listeningPort} (demo-mode: ${demoMode ? 'enabled' : 'disabled'})`,
  );
});

module.exports = server;
module.exports.server = server;
module.exports.handleRequest = handleRequest;
module.exports.serveStatic = serveStatic;
module.exports.isPathWithin = isPathWithin;
module.exports.demoMode = demoMode;
