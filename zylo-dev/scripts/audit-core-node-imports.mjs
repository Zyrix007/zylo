#!/usr/bin/env node
/**
 * CI bundle-graph audit (qwen_rev_1a):
 * Verifies zero `node:` builtin imports, zero bare Node builtin specifiers,
 * and zero `require()` calls targeting Node builtins in BOTH:
 *   1. Frozen `zylo-core` (`src/` and compiled `dist/`)
 *   2. Runtime-agnostic Bridge graph (`zylo-dev/src/bridge.ts` and every transitive local import)
 *
 * Exits with code 0 on clean pass, code 1 on any violation.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { builtinModules } from 'node:module';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..', '..');

const NODE_BUILTINS = new Set([
  ...builtinModules,
  ...builtinModules.map((m) => (m.startsWith('node:') ? m.slice(5) : `node:${m}`)),
]);

const STATIC_IMPORT_RE =
  /(?:^|[\s;])(?:import|export)\s+(?!type\b)(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/gm;
const DYNAMIC_IMPORT_RE = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
const REQUIRE_RE = /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

function isNodeBuiltin(spec) {
  if (spec.startsWith('node:')) return true;
  return NODE_BUILTINS.has(spec);
}

function resolveLocalModule(fromFile, spec) {
  if (!spec.startsWith('.')) return null;
  const base = path.resolve(path.dirname(fromFile), spec);
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.js`,
    base.replace(/\.js$/, '.ts'),
    path.join(base, 'index.ts'),
    path.join(base, 'index.js'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  }
  return null;
}

function extractRuntimeImports(source) {
  const cleaned = stripComments(source);
  const found = [];
  for (const re of [STATIC_IMPORT_RE, DYNAMIC_IMPORT_RE, REQUIRE_RE]) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(cleaned)) !== null) {
      found.push(m[1]);
    }
  }
  return found;
}

function walkGraph(entrypoints, label) {
  const visited = new Set();
  const queue = entrypoints.map((p) => path.resolve(p));
  const violations = [];

  while (queue.length > 0) {
    const file = queue.shift();
    if (!file || visited.has(file)) continue;
    if (!fs.existsSync(file)) continue;
    visited.add(file);

    const src = fs.readFileSync(file, 'utf8');
    const imports = extractRuntimeImports(src);
    for (const spec of imports) {
      if (isNodeBuiltin(spec)) {
        violations.push({
          graph: label,
          file: path.relative(REPO_ROOT, file),
          specifier: spec,
        });
        continue;
      }
      if (spec.startsWith('.')) {
        const next = resolveLocalModule(file, spec);
        if (next && !visited.has(next)) {
          queue.push(next);
        }
      }
    }
  }

  return {
    graph: label,
    files_audited: visited.size,
    files: [...visited].map((f) => path.relative(REPO_ROOT, f)).sort(),
    violations,
  };
}

const MAX_EYE_STATIC_BYTES = 1024 * 1024; // 1 MiB uncompressed T3 asset budget

function readEyeImportMapSpecifiers(rootDir) {
  const htmlPath = path.join(rootDir, 'apps', 'eye', 'index.html');
  if (!fs.existsSync(htmlPath)) {
    return { exists: false, specifiers: new Set(), error: null };
  }
  const html = fs.readFileSync(htmlPath, 'utf8');
  const match = html.match(/<script\s+type=["']importmap["'][^>]*>([\s\S]*?)<\/script>/i);
  if (!match?.[1]) {
    return { exists: true, specifiers: new Set(), error: 'Missing <script type="importmap"> in apps/eye/index.html' };
  }
  try {
    const parsed = JSON.parse(match[1]);
    const imports = parsed && typeof parsed === 'object' ? parsed.imports : null;
    if (!imports || typeof imports !== 'object' || Array.isArray(imports)) {
      return { exists: true, specifiers: new Set(), error: 'Importmap JSON must define an "imports" object' };
    }
    return { exists: true, specifiers: new Set(Object.keys(imports)), error: null };
  } catch (err) {
    return {
      exists: true,
      specifiers: new Set(),
      error: `Invalid importmap JSON: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

function listFilesRecursive(dir, extFilter) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listFilesRecursive(full, extFilter));
    } else if (entry.isFile() && (!extFilter || extFilter(entry.name))) {
      results.push(full);
    }
  }
  return results;
}

function walkGraphWithOptions(entrypoints, label, rootDir, graphOpts = {}) {
  const visited = new Set();
  const queue = entrypoints.map((p) => path.resolve(p));
  const violations = [];
  const allowedBare = graphOpts.allowedBareSpecifiers ?? null;
  const forbidDevServer = Boolean(graphOpts.forbidDevServer);

  while (queue.length > 0) {
    const file = queue.shift();
    if (!file || visited.has(file)) continue;
    if (!fs.existsSync(file)) continue;
    visited.add(file);

    const src = fs.readFileSync(file, 'utf8');
    const imports = extractRuntimeImports(src);
    for (const spec of imports) {
      if (isNodeBuiltin(spec)) {
        violations.push({
          graph: label,
          file: path.relative(rootDir, file),
          specifier: spec,
          reason: 'node_builtin',
        });
        continue;
      }
      if (forbidDevServer && /dev-server(\.mjs|\.js)?$/i.test(spec)) {
        violations.push({
          graph: label,
          file: path.relative(rootDir, file),
          specifier: spec,
          reason: 'dev_server_reference',
        });
        continue;
      }
      if (spec.startsWith('.')) {
        const next = resolveLocalModule(file, spec);
        if (next && !visited.has(next)) {
          queue.push(next);
        }
      } else if (allowedBare && !allowedBare.has(spec)) {
        violations.push({
          graph: label,
          file: path.relative(rootDir, file),
          specifier: spec,
          reason: 'bare_specifier_outside_importmap',
        });
      }
    }
  }

  return {
    graph: label,
    files_audited: visited.size,
    files: [...visited].map((f) => path.relative(rootDir, f)).sort(),
    violations,
  };
}

function measureEyeStaticAssets(rootDir) {
  const eyeRoot = path.join(rootDir, 'apps', 'eye');
  const htmlPath = path.join(eyeRoot, 'index.html');
  const cssFiles = listFilesRecursive(path.join(eyeRoot, 'styles'), (n) => n.endsWith('.css'));
  const distJsFiles = listFilesRecursive(path.join(eyeRoot, 'dist'), (n) => n.endsWith('.js'));
  let totalBytes = 0;
  if (fs.existsSync(htmlPath)) totalBytes += fs.statSync(htmlPath).size;
  for (const f of [...cssFiles, ...distJsFiles]) {
    totalBytes += fs.statSync(f).size;
  }
  return {
    bytes: totalBytes,
    limit_bytes: MAX_EYE_STATIC_BYTES,
    files: (fs.existsSync(htmlPath) ? 1 : 0) + cssFiles.length + distJsFiles.length,
  };
}

export function runAudit(rootDir = REPO_ROOT, opts = {}) {
  const coreSrcEntries = opts.coreSrcEntries ?? [
    path.join(rootDir, 'src', 'index.ts'),
    path.join(rootDir, 'src', 'events', 'index.ts'),
    path.join(rootDir, 'src', 'manifest', 'index.ts'),
    path.join(rootDir, 'src', 'pcm', 'index.ts'),
    path.join(rootDir, 'src', 'world', 'index.ts'),
    path.join(rootDir, 'src', 'episodes', 'index.ts'),
    path.join(rootDir, 'src', 'handoffs', 'index.ts'),
  ];
  const coreDistEntries = opts.coreDistEntries ?? [
    path.join(rootDir, 'dist', 'index.js'),
  ];
  const bridgeSrcEntries = opts.bridgeSrcEntries ?? [
    path.join(rootDir, 'zylo-dev', 'src', 'bridge.ts'),
  ];
  const bridgeDistEntries = opts.bridgeDistEntries ?? [
    path.join(rootDir, 'zylo-dev', 'dist', 'bridge.js'),
  ];

  const graphs = [
    walkGraphWithOptions(coreSrcEntries, 'zylo-core:src', rootDir),
    walkGraphWithOptions(coreDistEntries, 'zylo-core:dist', rootDir),
    walkGraphWithOptions(bridgeSrcEntries, 'bridge:src', rootDir),
    walkGraphWithOptions(bridgeDistEntries, 'bridge:dist', rootDir),
  ];

  const eyeDir = path.join(rootDir, 'apps', 'eye');
  let eyeStaticAssets = null;

  if (fs.existsSync(eyeDir) || opts.includeEye) {
    const importMapInfo = readEyeImportMapSpecifiers(rootDir);
    const extraEyeViolations = [];
    if (importMapInfo.error) {
      extraEyeViolations.push({
        graph: 'eye:importmap',
        file: path.join('apps', 'eye', 'index.html'),
        specifier: 'importmap',
        reason: importMapInfo.error,
      });
    }

    const eyeSrcFiles = listFilesRecursive(path.join(eyeDir, 'src'), (n) => n.endsWith('.ts'));
    const eyeDistDir = path.join(eyeDir, 'dist');
    const eyeDistJsFiles = listFilesRecursive(eyeDistDir, (n) => n.endsWith('.js'));

    const eyeSrcGraph = walkGraphWithOptions(eyeSrcFiles, 'eye:src', rootDir, {
      allowedBareSpecifiers: importMapInfo.specifiers,
      forbidDevServer: true,
    });
    const eyeDistGraph = walkGraphWithOptions(eyeDistJsFiles, 'eye:dist', rootDir, {
      allowedBareSpecifiers: importMapInfo.specifiers,
      forbidDevServer: true,
    });

    // A4: Assert dev-server.mjs is excluded from build output.
    const leakedDevServers = listFilesRecursive(eyeDistDir, (n) => /dev-server/i.test(n));
    for (const leaked of leakedDevServers) {
      eyeDistGraph.violations.push({
        graph: 'eye:dist',
        file: path.relative(rootDir, leaked),
        specifier: path.basename(leaked),
        reason: 'dev_server_leaked_into_dist',
      });
    }

    eyeStaticAssets = measureEyeStaticAssets(rootDir);
    if (eyeStaticAssets.bytes > eyeStaticAssets.limit_bytes) {
      extraEyeViolations.push({
        graph: 'eye:assets',
        file: path.join('apps', 'eye'),
        specifier: `${eyeStaticAssets.bytes} > ${eyeStaticAssets.limit_bytes}`,
        reason: 'eye_static_asset_budget_exceeded',
      });
    }

    if (extraEyeViolations.length > 0) {
      eyeSrcGraph.violations.push(...extraEyeViolations);
    }

    graphs.push(eyeSrcGraph, eyeDistGraph);
  }

  const violations = graphs.flatMap((g) => g.violations);
  return {
    ok: violations.length === 0,
    total_violations: violations.length,
    graphs,
    violations,
    ...(eyeStaticAssets ? { eye_static_assets: eyeStaticAssets } : {}),
  };
}

const isCli =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isCli) {
  const args = process.argv.slice(2);
  const jsonFlag = args.includes('--json');
  const rootIdx = args.indexOf('--root');
  const customRoot = rootIdx >= 0 && args[rootIdx + 1] ? path.resolve(args[rootIdx + 1]) : REPO_ROOT;
  const result = runAudit(customRoot);

  if (jsonFlag) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else if (result.ok) {
    process.stdout.write('Observing.\n');
    for (const g of result.graphs) {
      process.stdout.write(`Audit clean [${g.graph}]: ${g.files_audited} files, 0 violations.\n`);
    }
    if (result.eye_static_assets) {
      process.stdout.write(
        `Eye static assets: ${result.eye_static_assets.bytes} / ${result.eye_static_assets.limit_bytes} bytes (${result.eye_static_assets.files} files).\n`,
      );
    }
  } else {
    process.stderr.write(`Observing.\nAudit failed: ${result.total_violations} violation(s) detected.\n`);
    for (const v of result.violations) {
      process.stderr.write(`  [${v.graph}] ${v.file} -> ${v.specifier} (${v.reason ?? 'violation'})\n`);
    }
  }
  if (!result.ok) {
    process.exit(1);
  }
}
