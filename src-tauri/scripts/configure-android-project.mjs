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

  // Pin release identity versionName alongside tauri.conf.json
  if (/versionName\s*=\s*"[^"]*"/.test(txt)) {
    txt = txt.replace(/versionName\s*=\s*"[^"]*"/, 'versionName = "1.0.0-rc.1"');
  }

  // Ensure uncompressed 16 KB-aligned native libs + no Google encrypted dependency block
  // Enable R8 minification & resource shrinking for release with explicit Tauri/plugin/LiteRT keep rules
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
    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro",
            )
        }
    }
}
`;
    txt += extra;
  }
  fs.writeFileSync(gradlePath, txt, 'utf8');
  console.log(`Patched ${gradlePath} (compileSdk=36, targetSdk=36, minSdk=24, versionName=1.0.0-rc.1, useLegacyPackaging=false, r8=true)`);
}

function ensureAppDeps(gradlePath) {
  let txt = fs.readFileSync(gradlePath, 'utf8');
  const wanted = [
    'implementation("androidx.activity:activity-ktx:1.9.3")',
    'implementation("androidx.core:core-ktx:1.15.0")',
    'implementation("androidx.core:core-splashscreen:1.0.1")',
    'implementation("com.google.ai.edge.litertlm:litertlm-android:0.21.0")',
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
    console.log(`Added AndroidX + LiteRT-LM 0.21.0 deps to ${gradlePath}`);
  }
}

function findFiles(dir, fileName, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) findFiles(full, fileName, out);
    else if (ent.isFile() && ent.name === fileName) out.push(full);
  }
  return out;
}

function patchBuildTasks() {
  const buildSrcDir = path.join(GEN_ANDROID, 'buildSrc');
  const buildTasks = findFiles(buildSrcDir, 'BuildTask.kt');
  if (buildTasks.length === 0) {
    console.log(`No BuildTask.kt found under ${buildSrcDir}`);
    return;
  }

  for (const file of buildTasks) {
    const original = fs.readFileSync(file, 'utf8');
    let txt = original;

    const relevantBefore = original
      .split('\n')
      .map((line, i) => `${i + 1}: ${line}`)
      .filter((l) => /executable|runTauriCli|listOf\(|mutableListOf\(|"npm"|"npx"|"tauri"/.test(l))
      .join('\n');
    console.log(`Inspecting ${file} before patch:\n${relevantBefore}`);

    // If BuildTask.kt invokes npm/npx/node or passes "run", "tauri" (with optional "--"),
    // rewrite it to call the globally installed `tauri` binary directly so Gradle never
    // requires a `"tauri"` script in the frozen root package.json.
    const callsNpmLike =
      /val\s+executable\s*=\s*(?:"""|")[^"]*(?:npm|npx|node)(?:\.cmd|\.exe)?(?:"""|")/i.test(txt) ||
      /(?:mutable)?[Ll]istOf\s*\([^)]*"run"[^)]*"tauri"/.test(txt);

    if (callsNpmLike) {
      txt = txt.replace(
        /val\s+executable\s*=\s*(?:"""([^"]*)"""|"([^"]*)")/g,
        (match, tripleVal, singleVal) => {
          const val = tripleVal ?? singleVal ?? '';
          if (/(?:^|[\\/])(?:npm|npx|node)(?:\.cmd|\.exe)?$/i.test(val)) {
            return 'val executable = """tauri"""';
          }
          return match;
        }
      );

      txt = txt.replace(
        /((?:val\s+|var\s+)?args(?:\s*:\s*[^=]+)?\s*=\s*(?:mutable)?[Ll]istOf\s*\()([^)]*)(\))/g,
        (match, prefix, rawItems, suffix) => {
          if (!rawItems.includes('"android"')) return match;
          const items = rawItems.match(/"(?:\\.|[^"\\])*"/g);
          if (!items) return match;
          const unquoted = items.map((s) => s.slice(1, -1));
          const androidIdx = unquoted.indexOf('android');
          if (androidIdx <= 0) return match;
          const prefixTokens = unquoted.slice(0, androidIdx);
          if (
            prefixTokens.some(
              (t) =>
                t === 'run' ||
                t === '--' ||
                t.includes('@tauri-apps/cli') ||
                /(?:^|[\\/])tauri(?:\.js)?$/i.test(t)
            )
          ) {
            const trimmed = items.slice(androidIdx).join(', ');
            return `${prefix}${trimmed}${suffix}`;
          }
          return match;
        }
      );
    }

    if (txt !== original) {
      fs.writeFileSync(file, txt, 'utf8');
      const relevantAfter = txt
        .split('\n')
        .map((line, i) => `${i + 1}: ${line}`)
        .filter((l) => /executable|runTauriCli|listOf\(|mutableListOf\(|"npm"|"npx"|"tauri"/.test(l))
        .join('\n');
      console.log(`Patched ${file}:\n${relevantAfter}`);
    } else {
      console.log(`No BuildTask.kt rewrite needed for ${file}`);
    }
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
  patchBuildTasks();
  console.log('Android overlay applied cleanly.');
}

main();
