#!/usr/bin/env node
/**
 * Stages a self-contained web bundle into `src-tauri/web-dist/` without mutating
 * any file in `apps/eye/`, `src/`, `zylo-dev/`, or root `package.json`.
 *
 * Rewrites ONLY the staged `index.html` importmap so `zylo-core` and `zylo-bridge`
 * resolve inside Tauri's asset root (`./vendor/...`) rather than escaping via `../../`.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const TAURI_ROOT = path.resolve(SCRIPT_DIR, '..');
const REPO_ROOT = path.resolve(TAURI_ROOT, '..');
const OUT_DIR = path.join(TAURI_ROOT, 'web-dist');

function copyDirClean(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.name.endsWith('.map') || entry.name.endsWith('.ts')) continue;
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirClean(from, to);
    } else if (entry.isFile()) {
      fs.copyFileSync(from, to);
    }
  }
}

function main() {
  const required = [
    path.join(REPO_ROOT, 'apps/eye/index.html'),
    path.join(REPO_ROOT, 'apps/eye/dist/ui/shell-v2.js'),
    path.join(REPO_ROOT, 'dist/index.js'),
    path.join(REPO_ROOT, 'zylo-dev/dist/bridge.js'),
  ];
  for (const f of required) {
    if (!fs.existsSync(f)) {
      throw new Error(`Missing built artifact: ${f}. Run root + apps/eye build first.`);
    }
  }

  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });

  // Rewrite importmap strictly inside staged copy
  let html = fs.readFileSync(path.join(REPO_ROOT, 'apps/eye/index.html'), 'utf8');
  html = html
    .replace('"zylo-core": "../../dist/index.js"', '"zylo-core": "./vendor/zylo-core/index.js"')
    .replace('"zylo-bridge": "../../zylo-dev/dist/bridge.js"', '"zylo-bridge": "./vendor/zylo-bridge/bridge.js"');
  if (!html.includes('./vendor/zylo-core/index.js') || !html.includes('./vendor/zylo-bridge/bridge.js')) {
    throw new Error('Failed to rewrite importmap inside staged web-dist/index.html');
  }
  fs.writeFileSync(path.join(OUT_DIR, 'index.html'), html, 'utf8');

  // Active CSS only (exclude legacy eye.css)
  const stylesOut = path.join(OUT_DIR, 'styles');
  fs.mkdirSync(stylesOut, { recursive: true });
  for (const cssName of ['design-tokens.css', 'm2-native.css']) {
    fs.copyFileSync(path.join(REPO_ROOT, 'apps/eye/styles', cssName), path.join(stylesOut, cssName));
  }

  // Self-hosted offline font asset
  const fontsOut = path.join(OUT_DIR, 'assets/fonts');
  fs.mkdirSync(fontsOut, { recursive: true });
  fs.copyFileSync(
    path.join(REPO_ROOT, 'apps/eye/assets/fonts/source-serif-4-latin-400.woff2'),
    path.join(fontsOut, 'source-serif-4-latin-400.woff2'),
  );

  // Compiled JS bundles (zero .ts, zero .map, zero tests)
  copyDirClean(path.join(REPO_ROOT, 'apps/eye/dist'), path.join(OUT_DIR, 'dist'));
  copyDirClean(path.join(REPO_ROOT, 'dist'), path.join(OUT_DIR, 'vendor/zylo-core'));
  copyDirClean(path.join(REPO_ROOT, 'zylo-dev/dist'), path.join(OUT_DIR, 'vendor/zylo-bridge'));

  // Count staged size
  let totalBytes = 0;
  let totalFiles = 0;
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(p);
      else if (ent.isFile()) {
        totalFiles += 1;
        totalBytes += fs.statSync(p).size;
      }
    }
  };
  walk(OUT_DIR);
  console.log(`Staged self-contained web-dist: ${totalFiles} files, ${totalBytes} bytes`);
}

main();
