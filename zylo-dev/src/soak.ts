/**
 * On-device Termux + OlliteRT (Gemma-4-E4B-it thinking-OFF) soak runner (M0 ac_5).
 *
 * HONESTY BOUNDARY:
 * - Running with `--stub` or outside Android/Termux verifies the soak harness ONLY
 *   and explicitly records `on_device_verified: false` while leaving
 *   `oq_ac4_termux_recheck` and `oq_crucible_termux_soak` OPEN.
 * - Real device verification requires executing `zylo-dev soak` on Android/Termux
 *   against the live OlliteRT loopback endpoint (default `http://127.0.0.1:8000/v1`).
 */
import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { ZyloDevError } from './errors.js';
import { initWorld } from './init.js';
import { runPlayTurn } from './play.js';
import {
  DEFAULT_LOCAL_TIMEOUT_MS,
  buildDefaultProfile,
  isLoopbackHostname,
  saveProfile,
} from './profiles.js';

export const DEFAULT_SOAK_TURNS = 100;
export const DEFAULT_SOAK_BASE_URL = 'http://127.0.0.1:8000/v1';
export const DEFAULT_SOAK_MODEL = 'gemma-4-e4b-it';

const PRAISE_WORDS = [
  'awesome',
  'congrats',
  'congratulations',
  'great job',
  'welcome back',
  'hooray',
  'bravo',
  'amazing',
  'well done',
  'nice job',
  'fantastic',
] as const;

const SOAK_PROMPTS = [
  'Inspect the brass lantern near the front archway.',
  'Note what objects remain on the wooden desk.',
  'Listen quietly by the heavy oak door.',
  'Check the pocket watch and record the hour.',
  'Review the folded letter resting beside the inkwell.',
  'Observe the fog moving beyond the courtyard gate.',
  'Recall the last confirmed clue from the ledger.',
  'Verify the condition of the iron key.',
] as const;

export interface ThermalSample {
  readonly zone: string;
  readonly temp_c: number;
}

export interface SoakOptions {
  readonly dir?: string;
  readonly turns?: number;
  readonly baseUrl?: string;
  readonly model?: string;
  readonly timeoutMs?: number;
  readonly stub?: boolean;
  readonly reportPath?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

export interface SoakReport {
  readonly status: 'PASS' | 'FAIL';
  readonly honest_status:
    | 'LINUX_LOOPBACK_STUB_ONLY'
    | 'NON_ANDROID_REAL_ENDPOINT'
    | 'ON_DEVICE_ANDROID_TERMUX_RECORDED'
    | 'FAILED';
  readonly on_device_verified: boolean;
  readonly mode: 'loopback_stub' | 'real_endpoint';
  readonly turns_requested: number;
  readonly turns_completed: number;
  readonly turns_failed: number;
  readonly api_calls: number;
  readonly base_map_immutable: boolean;
  readonly observer_violations: number;
  readonly canon_violations_rejected: number;
  readonly thinking_blocks_stripped: number;
  readonly thinking_chars_stripped: number;
  readonly rate_limit_429_count: number;
  readonly total_tokens_used: number;
  readonly latency_ms: {
    readonly min: number;
    readonly p50: number;
    readonly p95: number;
    readonly max: number;
    readonly mean: number;
  };
  readonly memory_rss_mb: {
    readonly start: number;
    readonly peak: number;
    readonly end: number;
    readonly delta: number;
  };
  readonly thermal: {
    readonly start_max_c: number | null;
    readonly peak_max_c: number | null;
    readonly end_max_c: number | null;
    readonly zones_sampled: number;
  };
  readonly environment: {
    readonly node_version: string;
    readonly platform: string;
    readonly arch: string;
    readonly is_android_termux: boolean;
    readonly base_url: string;
    readonly model: string;
    readonly thinking_params_sent: false;
  };
  readonly open_questions: readonly string[];
  readonly caveats: readonly string[];
  readonly errors: readonly string[];
}

function round2(n: number): number {
  return Number(n.toFixed(2));
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx]!;
}

async function sha256File(filePath: string): Promise<string> {
  const buf = await fs.readFile(filePath);
  return createHash('sha256').update(buf).digest('hex');
}

function isAndroidTermuxEnv(env: Readonly<Record<string, string | undefined>>): boolean {
  return (
    process.platform === 'android' ||
    Boolean(env['TERMUX_VERSION']?.trim()) ||
    Boolean(env['PREFIX']?.includes('com.termux'))
  );
}

function scanObserverViolations(messages: readonly string[]): string[] {
  const violations: string[] = [];
  for (const m of messages) {
    if (m.includes('!')) {
      violations.push(`EXCLAMATION:${m.slice(0, 80)}`);
      continue;
    }
    const lower = m.toLowerCase();
    for (const word of PRAISE_WORDS) {
      if (lower.includes(word)) {
        violations.push(`PRAISE(${word}):${m.slice(0, 80)}`);
        break;
      }
    }
  }
  return violations;
}

async function sampleThermalMaxC(): Promise<{ maxC: number | null; zones: number }> {
  const thermalRoot = '/sys/class/thermal';
  try {
    const entries = await fs.readdir(thermalRoot);
    const zoneNames = entries.filter((e) => e.startsWith('thermal_zone'));
    let maxC: number | null = null;
    let zones = 0;
    for (const z of zoneNames) {
      try {
        const raw = (await fs.readFile(path.join(thermalRoot, z, 'temp'), 'utf8')).trim();
        const val = Number(raw);
        if (!Number.isFinite(val)) continue;
        // Linux/Android sysfs thermal temps are normally millidegrees Celsius.
        const tempC = val > 200 ? val / 1000 : val;
        if (tempC > -20 && tempC < 150) {
          zones += 1;
          if (maxC === null || tempC > maxC) maxC = tempC;
        }
      } catch {
        // Unreadable zone on non-root Android/Linux is expected.
      }
    }
    return { maxC: maxC !== null ? round2(maxC) : null, zones };
  } catch {
    return { maxC: null, zones: 0 };
  }
}

async function startLoopbackStubServer(): Promise<{ url: string; close(): Promise<void> }> {
  let seq = 0;
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c: Buffer) => {
      raw += c.toString('utf8');
    });
    req.on('end', () => {
      seq += 1;
      const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      // Enforce zero thinking toggle params sent to local OlliteRT endpoint.
      for (const forbidden of [
        'thinking',
        'enable_thinking',
        'reasoning_effort',
        'include_thoughts',
        'think',
        'chat_template_kwargs',
      ]) {
        if (forbidden in body) {
          res.statusCode = 400;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ error: `Forbidden local thinking param: ${forbidden}` }));
          return;
        }
      }
      const includeThink = seq % 7 === 0;
      const text = includeThink
        ? `<think>Checking iron lantern continuity for turn ${seq}.</think>The courtyard remains quiet on turn ${seq}. The iron key and brass lantern rest untouched where last observed.`
        : `Turn ${seq} recorded. The fog drifts past the stone archway while the ledger and brass lantern remain on the desk.`;
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          choices: [{ message: { content: text } }],
          usage: { total_tokens: 28 },
        }),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}/v1`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

export async function runOnDeviceSoak(options: SoakOptions = {}): Promise<SoakReport> {
  const env = options.env ?? process.env;
  const turnsRequested = options.turns ?? DEFAULT_SOAK_TURNS;
  if (!Number.isSafeInteger(turnsRequested) || turnsRequested < 1 || turnsRequested > 5000) {
    throw new ZyloDevError('INVALID_ARGS', '--turns must be an integer between 1 and 5000');
  }
  const timeoutMs = options.timeoutMs ?? DEFAULT_LOCAL_TIMEOUT_MS;
  const stub = Boolean(options.stub);
  const model = options.model?.trim() || DEFAULT_SOAK_MODEL;
  const isAndroidTermux = isAndroidTermuxEnv(env);

  let baseUrl = options.baseUrl?.trim() || DEFAULT_SOAK_BASE_URL;
  let stubHandle: { url: string; close(): Promise<void> } | null = null;
  const tempDirs: string[] = [];

  try {
    if (stub) {
      stubHandle = await startLoopbackStubServer();
      baseUrl = stubHandle.url;
    } else {
      const parsed = new URL(baseUrl);
      if (parsed.protocol === 'http:' && !isLoopbackHostname(parsed.hostname)) {
        throw new ZyloDevError('INSECURE_ENDPOINT', `Non-loopback soak endpoint must use https:// (got "${baseUrl}")`);
      }
    }

    let worldDir: string;
    if (options.dir) {
      worldDir = path.resolve(options.dir);
    } else {
      worldDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zylo-soak-world-'));
      tempDirs.push(worldDir);
      await initWorld({
        dir: worldDir,
        preset: 'immersive_world',
        gravity: 'deep_immersive',
        title: 'Zylo M0 Soak World 1897',
      });
    }

    const profilesDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zylo-soak-prof-'));
    tempDirs.push(profilesDir);
    const prof = buildDefaultProfile('soak-local', {
      backend: 'auto',
      model,
      localBaseUrl: baseUrl,
      apiKeyEnv: null,
    });
    await saveProfile(
      {
        ...prof,
        local: { ...prof.local, enabled: true, base_url: baseUrl, model, timeout_ms: timeoutMs },
        api: { ...prof.api, enabled: false },
        routing: { ...prof.routing, mode: 'local_only', air_gap: true, degrade_to_local: true },
        vector_store: {
          enabled: true,
          backend: 'auto',
          db_path: path.join(worldDir, 'bridge', 'soak_vectors.sqlite'),
          dim: 128,
          top_k: 4,
          vss_extension_path: null,
        },
      },
      { profilesDir, worldDir, force: true },
    );

    const baseMapPath = path.join(worldDir, 'base_map.json');
    const baseMapHashBefore = await sha256File(baseMapPath);
    const startRss = process.memoryUsage().rss;
    let peakRss = startRss;
    const startThermal = await sampleThermalMaxC();
    let peakThermal = startThermal.maxC;

    const latencies: number[] = [];
    const errors: string[] = [];
    let turnsCompleted = 0;
    let turnsFailed = 0;
    let observerViolations = 0;
    let canonViolationsRejected = 0;
    let thinkingBlocksStripped = 0;
    let thinkingCharsStripped = 0;
    let rateLimit429Count = 0;
    let totalTokens = 0;

    for (let i = 1; i <= turnsRequested; i++) {
      const prompt = SOAK_PROMPTS[(i - 1) % SOAK_PROMPTS.length]!;
      const turnStart = Date.now();
      try {
        const res = await runPlayTurn({
          dir: worldDir,
          profileName: 'soak-local',
          profilesDir,
          prompt: `[Turn ${i}] ${prompt}`,
          ladder: i % 5 === 0 ? 'L5' : 'L4',
          task: 'story_turn',
          forceAirGap: true,
          env,
        });
        const elapsed = Date.now() - turnStart;
        latencies.push(elapsed);
        observerViolations += scanObserverViolations(res.system.messages).length;
        canonViolationsRejected += res.canon_violations_rejected;
        thinkingBlocksStripped += res.intern.thinking_blocks_stripped ?? 0;
        thinkingCharsStripped += res.intern.thinking_chars_stripped ?? 0;
        rateLimit429Count += res.intern.rate_limit_429_count ?? 0;
        totalTokens += res.intern.tokens_used;

        if (res.ok && res.intern.ok) {
          turnsCompleted += 1;
        } else {
          turnsFailed += 1;
          errors.push(`turn ${i}: ${res.intern.fallback_reason ?? 'intern returned ok=false'}`);
        }
      } catch (err) {
        turnsFailed += 1;
        errors.push(`turn ${i}: ${err instanceof Error ? err.message : String(err)}`);
      }

      const rss = process.memoryUsage().rss;
      if (rss > peakRss) peakRss = rss;
      if (i % 10 === 0 || i === turnsRequested) {
        const th = await sampleThermalMaxC();
        if (th.maxC !== null && (peakThermal === null || th.maxC > peakThermal)) {
          peakThermal = th.maxC;
        }
      }
    }

    const endRss = process.memoryUsage().rss;
    const endThermal = await sampleThermalMaxC();
    const baseMapHashAfter = await sha256File(baseMapPath);
    const baseMapImmutable = baseMapHashBefore === baseMapHashAfter;

    const sortedLat = [...latencies].sort((a, b) => a - b);
    const meanLat = sortedLat.length > 0 ? sortedLat.reduce((a, b) => a + b, 0) / sortedLat.length : 0;
    const allOk = turnsFailed === 0 && observerViolations === 0 && baseMapImmutable;
    const onDeviceVerified = !stub && isAndroidTermux && allOk;

    const honestStatus: SoakReport['honest_status'] = !allOk
      ? 'FAILED'
      : stub
        ? 'LINUX_LOOPBACK_STUB_ONLY'
        : isAndroidTermux
          ? 'ON_DEVICE_ANDROID_TERMUX_RECORDED'
          : 'NON_ANDROID_REAL_ENDPOINT';

    const openQuestions: string[] = [];
    const caveats: string[] = [];
    if (!onDeviceVerified) {
      openQuestions.push('oq_ac4_termux_recheck', 'oq_crucible_termux_soak');
    }
    if (stub) {
      caveats.push(
        'Loopback stub verification only: zero real OlliteRT/Gemma-4-E4B-it inference exercised. Run on Android/Termux without --stub to resolve open questions.',
      );
    } else if (!isAndroidTermux) {
      caveats.push(
        'Executed against an endpoint on non-Android/Termux hardware; Android thermal/Doze behavior remains unverified.',
      );
    }
    caveats.push(
      'WebView/Doze foreground-service soak is tracked separately in M2 (T5); CLI soak does not substitute for WebView lifecycle testing.',
    );

    const report: SoakReport = {
      status: allOk ? 'PASS' : 'FAIL',
      honest_status: honestStatus,
      on_device_verified: onDeviceVerified,
      mode: stub ? 'loopback_stub' : 'real_endpoint',
      turns_requested: turnsRequested,
      turns_completed: turnsCompleted,
      turns_failed: turnsFailed,
      api_calls: 0,
      base_map_immutable: baseMapImmutable,
      observer_violations: observerViolations,
      canon_violations_rejected: canonViolationsRejected,
      thinking_blocks_stripped: thinkingBlocksStripped,
      thinking_chars_stripped: thinkingCharsStripped,
      rate_limit_429_count: rateLimit429Count,
      total_tokens_used: totalTokens,
      latency_ms: {
        min: sortedLat[0] ?? 0,
        p50: percentile(sortedLat, 50),
        p95: percentile(sortedLat, 95),
        max: sortedLat[sortedLat.length - 1] ?? 0,
        mean: round2(meanLat),
      },
      memory_rss_mb: {
        start: round2(startRss / (1024 * 1024)),
        peak: round2(peakRss / (1024 * 1024)),
        end: round2(endRss / (1024 * 1024)),
        delta: round2((endRss - startRss) / (1024 * 1024)),
      },
      thermal: {
        start_max_c: startThermal.maxC,
        peak_max_c: peakThermal,
        end_max_c: endThermal.maxC,
        zones_sampled: Math.max(startThermal.zones, endThermal.zones),
      },
      environment: {
        node_version: process.version,
        platform: process.platform,
        arch: process.arch,
        is_android_termux: isAndroidTermux,
        base_url: baseUrl,
        model,
        thinking_params_sent: false,
      },
      open_questions: openQuestions,
      caveats,
      errors,
    };

    if (options.reportPath) {
      const target = path.resolve(options.reportPath);
      const rel = path.relative(worldDir, target);
      if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) {
        throw new ZyloDevError('IMMUTABLE_PATH', 'Soak --report path must reside outside the world directory');
      }
      try {
        const st = await fs.lstat(target);
        if (st.isSymbolicLink()) {
          throw new ZyloDevError('SYMLINK_DETECTED', `Symlink rejected at --report path "${target}"`);
        }
      } catch (err) {
        if ((err as { code?: string })?.code !== 'ENOENT') throw err;
      }
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    }

    return report;
  } finally {
    if (stubHandle) await stubHandle.close();
    for (const d of tempDirs) {
      await fs.rm(d, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}
