import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  DEFAULT_EYE_TOPOLOGY,
  auditObserverText,
  collectAllLaneBObserverStrings,
  collectAllObserverStrings,
} from '../dist/index.js';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(TEST_DIR, '..', '..', '..');

describe('Observer persona, zero-dep, and A4 bundle-graph audit', () => {
  it('enforces zero exclamation marks and zero praise across all Lane A + Lane B Observer strings', () => {
    const lines = [...collectAllObserverStrings(), ...collectAllLaneBObserverStrings()];
    assert.ok(lines.length >= 60);
    for (const line of lines) {
      const issues = auditObserverText(line);
      assert.deepEqual(issues, [], `Observer copy violation in "${line}": ${JSON.stringify(issues)}`);
    }
    assert.equal(auditObserverText('Great job!').length, 2);
    assert.equal(auditObserverText('Zylo is watching.').length, 0);
  });

  it('keeps topology and Observer copy free of narrative/canon semantics', () => {
    const forbidden = /\b(dracula|vampire|castle|transylvania|jonathan|harker|mina|sword|tavern|dragon|quest|mana)\b/i;
    for (const line of [...collectAllObserverStrings(), ...collectAllLaneBObserverStrings()]) {
      assert.equal(forbidden.test(line), false, `Narrative term leaked into Observer line: ${line}`);
    }
    for (const node of DEFAULT_EYE_TOPOLOGY.nodes) {
      assert.equal(forbidden.test(node.label), false, `Narrative term in node label: ${node.label}`);
      assert.equal(forbidden.test(node.id), false, `Narrative term in node id: ${node.id}`);
    }
  });

  it('keeps zero runtime dependencies in root and apps/eye', () => {
    const rootPkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
    };
    assert.equal(rootPkg.dependencies, undefined, 'Root package.json must have zero runtime dependencies');
    assert.equal(
      fs.existsSync(path.join(REPO_ROOT, 'apps', 'eye', 'package.json')),
      false,
      'apps/eye must not introduce separate runtime dependencies',
    );
  });

  it('passes extended A4 CI bundle-graph audit on repo root', async () => {
    const auditModUrl = pathToFileURL(
      path.join(REPO_ROOT, 'zylo-dev', 'scripts', 'audit-core-node-imports.mjs'),
    ).href;
    const auditMod = (await import(auditModUrl)) as {
      runAudit: (rootDir?: string) => {
        ok: boolean;
        total_violations: number;
        graphs: Array<{ graph: string; files_audited: number; violations: unknown[] }>;
        violations: unknown[];
        eye_static_assets?: { bytes: number; limit_bytes: number; files: number };
      };
    };
    const res = auditMod.runAudit(REPO_ROOT);
    assert.equal(res.ok, true, `Audit violations: ${JSON.stringify(res.violations)}`);
    assert.equal(res.total_violations, 0);
    const graphNames = res.graphs.map((g) => g.graph);
    assert.ok(graphNames.includes('eye:src'));
    assert.ok(graphNames.includes('eye:dist'));
    assert.ok((res.graphs.find((g) => g.graph === 'eye:src')?.files_audited ?? 0) >= 10);
    assert.ok((res.graphs.find((g) => g.graph === 'eye:dist')?.files_audited ?? 0) >= 10);
    assert.ok(res.eye_static_assets);
    assert.ok(res.eye_static_assets.bytes > 0);
    assert.ok(res.eye_static_assets.bytes <= res.eye_static_assets.limit_bytes);
  });

  it('A4 audit catches node: imports, bare specifiers outside importmap, and leaked dev-server.mjs', async () => {
    const auditModUrl = pathToFileURL(
      path.join(REPO_ROOT, 'zylo-dev', 'scripts', 'audit-core-node-imports.mjs'),
    ).href;
    const auditMod = (await import(auditModUrl)) as {
      runAudit: (rootDir?: string) => {
        ok: boolean;
        violations: Array<{ graph: string; specifier: string; reason?: string }>;
      };
    };
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zylo-eye-audit-'));
    try {
      fs.mkdirSync(path.join(tmp, 'apps', 'eye', 'src'), { recursive: true });
      fs.mkdirSync(path.join(tmp, 'apps', 'eye', 'dist'), { recursive: true });
      fs.writeFileSync(
        path.join(tmp, 'apps', 'eye', 'index.html'),
        '<script type="importmap">{"imports":{"zylo-core":"../../dist/index.js"}}</script>',
      );
      fs.writeFileSync(
        path.join(tmp, 'apps', 'eye', 'src', 'bad.ts'),
        `import * as fs from 'node:fs';\nimport React from 'react';\nimport './dev-server.mjs';\nexport { fs, React };\n`,
      );
      fs.writeFileSync(path.join(tmp, 'apps', 'eye', 'dist', 'dev-server.mjs'), '// leaked\n');

      const res = auditMod.runAudit(tmp);
      assert.equal(res.ok, false);
      const reasons = new Set(res.violations.map((v) => v.reason));
      assert.ok(reasons.has('node_builtin'), 'must catch node:fs');
      assert.ok(reasons.has('bare_specifier_outside_importmap'), 'must catch react');
      assert.ok(reasons.has('dev_server_reference'), 'must catch dev-server.mjs import');
      assert.ok(reasons.has('dev_server_leaked_into_dist'), 'must catch dev-server.mjs in dist');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('dev-server.mjs enforces static containment, refuses serving itself, and proxies loopback only', async () => {
    const devModUrl = pathToFileURL(path.join(REPO_ROOT, 'apps', 'eye', 'dev-server.mjs')).href;
    const { createDevServer } = (await import(devModUrl)) as {
      createDevServer: (opts?: { proxyTarget?: URL | null }) => http.Server;
    };

    const upstream = http.createServer((req, res) => {
      if (req.url === '/echo') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, method: req.method }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    const upstreamAddr = upstream.address();
    assert.ok(upstreamAddr && typeof upstreamAddr === 'object');

    const devServer = createDevServer({ proxyTarget: new URL(`http://127.0.0.1:${upstreamAddr.port}`) });
    await new Promise<void>((resolve) => devServer.listen(0, '127.0.0.1', resolve));
    const devAddr = devServer.address();
    assert.ok(devAddr && typeof devAddr === 'object');
    const base = `http://127.0.0.1:${devAddr.port}`;

    try {
      const okHtml = await fetch(`${base}/`);
      assert.equal(okHtml.status, 200);
      assert.ok((await okHtml.text()).includes('importmap'));

      const traversal = await fetch(`${base}/../../package.json`);
      assert.equal(traversal.status, 404);

      const selfReq = await fetch(`${base}/apps/eye/dev-server.mjs`);
      assert.equal(selfReq.status, 404);

      const proxied = await fetch(`${base}/proxy/echo`, { method: 'POST' });
      assert.equal(proxied.status, 200);
      assert.equal(proxied.headers.get('x-zylo-dev-proxy'), 'loopback-only');
      assert.deepEqual(await proxied.json(), { ok: true, method: 'POST' });
    } finally {
      await new Promise<void>((resolve) => devServer.close(() => resolve()));
      await new Promise<void>((resolve) => upstream.close(() => resolve()));
    }
  });
});
