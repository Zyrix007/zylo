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
    walkGraph(coreSrcEntries, 'zylo-core:src'),
    walkGraph(coreDistEntries, 'zylo-core:dist'),
    walkGraph(bridgeSrcEntries, 'bridge:src'),
    walkGraph(bridgeDistEntries, 'bridge:dist'),
  ];

  const violations = graphs.flatMap((g) => g.violations);
  return {
    ok: violations.length === 0,
    total_violations: violations.length,
    graphs,
    violations,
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
      process.stdout.write(`Audit clean [${g.graph}]: ${g.files_audited} files, 0 node: builtins.\n`);
    }
  } else {
    process.stderr.write(`Observing.\nAudit failed: ${result.total_violations} node: builtin import(s) detected.\n`);
    for (const v of result.violations) {
      process.stderr.write(`  [${v.graph}] ${v.file} -> ${v.specifier}\n`);
    }
  }
  if (!result.ok) {
    process.exit(1);
  }
}
