/**
 * Test-only Node ESM loader hook that reads `apps/eye/index.html`'s `<script type="importmap">`
 * so `node --test` resolves the exact same bare specifiers (`zylo-core`, `zylo-bridge`)
 * that browsers resolve. Never imported by `apps/eye/src/` or emitted to `apps/eye/dist/`.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const LOADER_DIR = path.dirname(fileURLToPath(import.meta.url));
const EYE_DIR = path.resolve(LOADER_DIR, '..');
const INDEX_HTML = path.join(EYE_DIR, 'index.html');

function readImportMap() {
  const html = fs.readFileSync(INDEX_HTML, 'utf8');
  const match = html.match(/<script\s+type=["']importmap["'][^>]*>([\s\S]*?)<\/script>/i);
  if (!match?.[1]) {
    throw new Error(`Missing <script type="importmap"> in ${INDEX_HTML}`);
  }
  const parsed = JSON.parse(match[1]);
  const imports = parsed?.imports ?? {};
  const map = new Map();
  for (const [spec, rel] of Object.entries(imports)) {
    if (typeof rel === 'string') {
      map.set(spec, pathToFileURL(path.resolve(EYE_DIR, rel)).href);
    }
  }
  return map;
}

const IMPORT_MAP = readImportMap();

export async function resolve(specifier, context, nextResolve) {
  const mapped = IMPORT_MAP.get(specifier);
  if (mapped) {
    return { url: mapped, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
