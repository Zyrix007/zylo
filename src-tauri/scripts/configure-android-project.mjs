#!/usr/bin/env node
/**
 * Applies Zylo's authoritative Android overlay (`src-tauri/android-overlay/` + existing
 * adaptive icons & splash drawables) onto the generated `src-tauri/gen/android/` project,
 * and pins Gradle settings for targetSdk 36, minSdk 24, uncompressed 16 KB-aligned jniLibs,
 * and F-Droid/Obtainium-clean dependenciesInfo.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const TAURI_ROOT = path.resolve(SCRIPT_DIR, '..');
const OVERLAY_DIR = path.join(TAURI_ROOT, 'android-overlay');
const GEN_ANDROID = path.join(TAURI_ROOT, 'gen/android');

function copyTree(src, dest) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, ent.name);
    const to = path.join(dest, ent.name);
    if (ent.isDirectory()) copyTree(from, to);
    else if (ent.isFile()) fs.copyFileSync(from, to);
  }
}

function patchGradle(gradlePath) {
  let txt = fs.readFileSync(gradlePath, 'utf8');
  txt = txt.replace(/compileSdk\s*=\s*\d+/, 'compileSdk = 36');
  txt = txt.replace(/targetSdk\s*=\s*\d+/, 'targetSdk = 36');
  txt = txt.replace(/minSdk\s*=\s*\d+/, 'minSdk = 24');

  // Ensure uncompressed 16 KB-aligned native libs + no Google encrypted dependency block
  const marker = '// ZYLO_M2_PACKAGING';
  if (!txt.includes(marker)) {
    const extra = `
android {
    ${marker}
    packaging {
        jniLibs {
            useLegacyPackaging = false
        }
    }
    dependenciesInfo {
        includeInApk = false
        includeInBundle = false
    }
}
`;
    txt += extra;
  }
  fs.writeFileSync(gradlePath, txt, 'utf8');
  console.log(`Patched ${gradlePath} (compileSdk=36, targetSdk=36, minSdk=24, useLegacyPackaging=false)`);
}

function ensureAppDeps(gradlePath) {
  let txt = fs.readFileSync(gradlePath, 'utf8');
  const wanted = [
    'implementation("androidx.activity:activity-ktx:1.9.3")',
    'implementation("androidx.core:core-ktx:1.15.0")',
    'implementation("androidx.core:core-splashscreen:1.0.1")',
  ];
  const depsIdx = txt.indexOf('dependencies {');
  if (depsIdx === -1) return;
  let additions = '';
  for (const line of wanted) {
    const artifact = line.split('"')[1].split(':').slice(0, 2).join(':');
    if (!txt.includes(artifact)) {
      additions += `    ${line}\n`;
    }
  }
  if (additions) {
    const insertAt = depsIdx + 'dependencies {'.length;
    txt = txt.slice(0, insertAt) + '\n' + additions + txt.slice(insertAt);
    fs.writeFileSync(gradlePath, txt, 'utf8');
    console.log(`Added AndroidX deps to ${gradlePath}`);
  }
}

function main() {
  if (!fs.existsSync(GEN_ANDROID)) {
    throw new Error(`Generated Android project not found at ${GEN_ANDROID}. Run 'tauri android init --ci' first.`);
  }
  // Remove any template MainActivity.kt under wrong/default path before copying ours
  copyTree(OVERLAY_DIR, GEN_ANDROID);

  const appGradle = path.join(GEN_ANDROID, 'app/build.gradle.kts');
  if (fs.existsSync(appGradle)) {
    patchGradle(appGradle);
    ensureAppDeps(appGradle);
  }
  console.log('Android overlay applied cleanly.');
}

main();
