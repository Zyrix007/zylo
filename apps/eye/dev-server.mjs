#!/usr/bin/env node
/**
 * Dev-only loopback static server and optional same-origin CORS proxy for `apps/eye/`.
 *
 * Strictly EXCLUDED from `apps/eye/dist/` and Tauri release APKs (verified by A4 CI audit).
 * Never binds to non-loopback interfaces; proxy only forwards to 127.0.0.1 / localhost / [::1].
 * Never logs Authorization headers or API keys.
 */
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..', '..');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

function parseArgs(argv) {
  let port = 4173;
  let proxyTarget = null;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--port' && argv[i + 1]) {
      const p = Number(argv[++i]);
      if (!Number.isSafeInteger(p) || p < 1 || p > 65535) {
        throw new Error(`Invalid --port: ${p}`);
      }
      port = p;
    } else if (arg === '--proxy-target' && argv[i + 1]) {
      const u = new URL(argv[++i]);
      if (u.protocol !== 'http:' || !LOOPBACK_HOSTS.has(u.hostname.toLowerCase())) {
        throw new Error('Proxy target must be an http:// loopback URL (127.0.0.1, localhost, or [::1]).');
      }
      proxyTarget = u;
    } else if (arg === '--help') {
      process.stdout.write(
        'Usage: node apps/eye/dev-server.mjs [--port 4173] [--proxy-target http://127.0.0.1:8000]\n',
      );
      process.exit(0);
    }
  }
  return { port, proxyTarget };
}

function safeResolveRepoPath(urlPath) {
  const decoded = decodeURIComponent(urlPath.split('?')[0] ?? '/');
  if (decoded.includes('\0') || decoded.includes('\\')) return null;
  const rel = decoded === '/' ? 'apps/eye/index.html' : decoded.replace(/^\/+/, '');
  const resolved = path.resolve(REPO_ROOT, rel);
  const check = path.relative(REPO_ROOT, resolved);
  if (check.startsWith('..') || path.isAbsolute(check)) return null;
  // Restrict served paths to apps/eye/, dist/, and zylo-dev/dist/ only.
  const allowed =
    check.startsWith(`apps${path.sep}eye${path.sep}`) ||
    check.startsWith(`dist${path.sep}`) ||
    check.startsWith(`zylo-dev${path.sep}dist${path.sep}`);
  if (!allowed) return null;
  // Refuse serving dev-server.mjs itself.
  if (check === path.join('apps', 'eye', 'dev-server.mjs')) return null;
  return resolved;
}

async function handleProxy(req, res, proxyTarget) {
  const prefix = '/proxy';
  const suffix = (req.url ?? '/').slice(prefix.length) || '/';
  const upstreamUrl = new URL(suffix, proxyTarget);
  if (upstreamUrl.origin !== proxyTarget.origin || !LOOPBACK_HOSTS.has(upstreamUrl.hostname.toLowerCase())) {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Proxy origin violation.' }));
    return;
  }

  const upstreamHeaders = {};
  for (const [k, v] of Object.entries(req.headers)) {
    const lower = k.toLowerCase();
    if (lower === 'host' || lower === 'connection' || lower === 'origin') continue;
    if (typeof v === 'string') upstreamHeaders[k] = v;
  }

  const method = req.method ?? 'GET';
  const chunks = [];
  if (method !== 'GET' && method !== 'HEAD') {
    for await (const chunk of req) chunks.push(chunk);
  }
  const body = chunks.length > 0 ? Buffer.concat(chunks) : undefined;

  const ctrl = new AbortController();
  req.on('close', () => ctrl.abort());

  try {
    const upstreamRes = await fetch(upstreamUrl, {
      method,
      headers: upstreamHeaders,
      ...(body ? { body } : {}),
      signal: ctrl.signal,
    });
    const ct = upstreamRes.headers.get('content-type') ?? 'application/octet-stream';
    res.writeHead(upstreamRes.status, {
      'Content-Type': ct,
      'Cache-Control': 'no-store',
      'X-Zylo-Dev-Proxy': 'loopback-only',
    });
    if (!upstreamRes.body) {
      res.end();
      return;
    }
    const reader = upstreamRes.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        res.write(value);
      }
    } finally {
      reader.releaseLock();
      res.end();
    }
  } catch (err) {
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          error: 'Upstream loopback endpoint unreachable.',
          detail: err instanceof Error ? err.message : String(err),
        }),
      );
    } else {
      res.end();
    }
  }
}

export function createDevServer(options = {}) {
  const proxyTarget = options.proxyTarget ?? null;
  return http.createServer((req, res) => {
    const reqUrl = req.url ?? '/';
    const urlPath = reqUrl.split('?')[0] ?? '/';
    const querySuffix = reqUrl.includes('?') ? reqUrl.slice(reqUrl.indexOf('?')) : '';
    if (reqUrl === '/proxy' || reqUrl.startsWith('/proxy/')) {
      if (!proxyTarget) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Proxy disabled. Start with --proxy-target http://127.0.0.1:<port>.' }));
        return;
      }
      void handleProxy(req, res, proxyTarget);
      return;
    }

    if (urlPath === '/' || urlPath === '/apps/eye') {
      res.writeHead(302, {
        Location: `/apps/eye/${querySuffix}`,
        'Cache-Control': 'no-store',
      });
      res.end();
      return;
    }

    const mappedUrl = urlPath === '/apps/eye/' ? '/apps/eye/index.html' : reqUrl;
    const filePath = safeResolveRepoPath(mappedUrl);
    if (!filePath || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found.\n');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    fs.createReadStream(filePath).pipe(res);
  });
}

const isCli =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isCli) {
  const { port, proxyTarget } = parseArgs(process.argv.slice(2));
  const server = createDevServer({ proxyTarget });
  server.listen(port, '127.0.0.1', () => {
    const proxyNote = proxyTarget ? ` | proxy=/proxy -> ${proxyTarget.origin}` : ' | proxy=off';
    process.stdout.write(`Observing.\nDev server: http://127.0.0.1:${port}/apps/eye/${proxyNote}\n`);
  });
}
