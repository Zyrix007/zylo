/**
 * On-device Termux + OlliteRT (Gemma-4-E4B-it thinking-OFF) soak runner (M0 ac_5).
 *
 * Includes per-turn durable checkpointing (`checkpoint.jsonl` + atomic `state.json`),
 * incremental partial `--report` flushes (`status: "IN_PROGRESS"` until complete),
 * `--resume` continuation without re-running completed turns, SIGINT/SIGTERM flush,
 * and concise Observer-voice progress lines on stderr.
 *
 * HONESTY BOUNDARY:
 * - Running with `--stub` or outside Android/Termux verifies the soak harness ONLY
 *   and explicitly records `on_device_verified: false` while leaving
 *   `oq_ac4_termux_recheck` and `oq_crucible_termux_soak` OPEN.
 * - Real device verification requires executing `zylo-dev soak` on Android/Termux
 *   against the live OlliteRT loopback endpoint (default `http://127.0.0.1:8000/v1`).
 */
import { createHash, randomUUID } from 'node:crypto';
import * as fsSync from 'node:fs';
import * as fs from 'node:fs/promises';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { ZyloDevError } from './errors.js';
import { initWorld } from './init.js';
import { runPlayTurn } from './play.js';
import {
  buildDefaultProfile,
  isLoopbackHostname,
  parseSafeJsonText,
  saveProfile,
} from './profiles.js';

export const DEFAULT_SOAK_TURNS = 100;
export const DEFAULT_SOAK_BASE_URL = 'http://127.0.0.1:8000/v1';
export const DEFAULT_SOAK_MODEL = 'gemma-4-e4b-it';
export const DEFAULT_SOAK_TIMEOUT_MS = 240_000;
export const SOAK_MIN_TIMEOUT_MS = 100;
export const SOAK_MAX_TIMEOUT_MS = 300_000;
export const SOAK_CHECKPOINT_SCHEMA_VERSION = '1.0.0';

const CHECKPOINT_JSONL_FILE = 'checkpoint.jsonl';
const CHECKPOINT_STATE_FILE = 'state.json';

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

export interface SoakTurnRecord {
  readonly turn: number;
  readonly ok: boolean;
  readonly latency_ms: number;
  readonly tokens_used: number;
  readonly thinking_blocks_stripped: number;
  readonly thinking_chars_stripped: number;
  readonly rate_limit_429_count: number;
  readonly observer_violations: number;
  readonly canon_violations_rejected: number;
  readonly rss_mb: number;
  readonly thermal_max_c: number | null;
  readonly thermal_zones: number;
  readonly error: string | null;
  readonly timestamp: string;
}

export interface SoakCheckpointState {
  readonly schema_version: '1.0.0';
  readonly model: string;
  readonly mode: 'loopback_stub' | 'real_endpoint';
  readonly world_dir: string;
  readonly base_map_sha256: string;
  readonly turns_requested: number;
  readonly last_completed_turn: number;
  readonly resume_count: number;
  readonly resumed_from_turn: number | null;
  readonly start_rss_mb: number;
  readonly peak_rss_mb: number;
  readonly start_thermal_max_c: number | null;
  readonly peak_thermal_max_c: number | null;
  readonly thermal_zones: number;
  readonly updated_at: string;
}

export interface SoakOptions {
  readonly dir?: string;
  readonly turns?: number;
  readonly baseUrl?: string;
  readonly model?: string;
  readonly timeoutMs?: number;
  readonly stub?: boolean;
  readonly reportPath?: string;
  readonly checkpointDir?: string;
  readonly resume?: boolean;
  readonly silent?: boolean;
  readonly emitProgress?: (line: string, record: SoakTurnRecord) => void;
  readonly installSignalHandlers?: boolean;
  readonly onSignalExit?: (signal: 'SIGINT' | 'SIGTERM', exitCode: number) => void;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

export interface SoakReport {
  readonly status: 'PASS' | 'FAIL' | 'IN_PROGRESS';
  readonly honest_status:
    | 'LINUX_LOOPBACK_STUB_ONLY'
    | 'NON_ANDROID_REAL_ENDPOINT'
    | 'ON_DEVICE_ANDROID_TERMUX_RECORDED'
    | 'IN_PROGRESS'
    | 'FAILED';
  readonly on_device_verified: boolean;
  readonly mode: 'loopback_stub' | 'real_endpoint';
  readonly turns_requested: number;
  readonly turns_completed: number;
  readonly turns_failed: number;
  readonly last_completed_turn: number;
  readonly resumed_from_turn: number | null;
  readonly resume_count: number;
  readonly checkpoint_dir: string | null;
  readonly api_calls: number;
  readonly base_map_immutable: boolean;
  readonly observer_violations: number;
  readonly canon_violations_rejected: number;
  readonly thinking_blocks_observed: boolean;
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
    readonly timeout_ms: number;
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

function isInsideDir(parentDir: string, candidatePath: string): boolean {
  const rel = path.relative(parentDir, candidatePath);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

async function assertNotSymlinkIfExists(targetPath: string, label: string): Promise<void> {
  try {
    const st = await fs.lstat(targetPath);
    if (st.isSymbolicLink()) {
      throw new ZyloDevError('SYMLINK_DETECTED', `Symlink rejected at ${label} path "${targetPath}"`);
    }
  } catch (err) {
    if ((err as { code?: string })?.code !== 'ENOENT') throw err;
  }
}

async function writeAtomicFileAsync(targetPath: string, content: string): Promise<void> {
  const dir = path.dirname(targetPath);
  await fs.mkdir(dir, { recursive: true });
  const tmpPath = path.join(dir, `.${path.basename(targetPath)}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`);
  const handle = await fs.open(tmpPath, 'w', 0o600);
  try {
    await handle.writeFile(content, 'utf8');
    await handle.datasync();
  } finally {
    await handle.close();
  }
  await fs.rename(tmpPath, targetPath);
}

function writeAtomicFileSync(targetPath: string, content: string): void {
  const dir = path.dirname(targetPath);
  fsSync.mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(dir, `.${path.basename(targetPath)}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`);
  const fd = fsSync.openSync(tmpPath, 'w', 0o600);
  try {
    fsSync.writeFileSync(fd, content, 'utf8');
    fsSync.fdatasyncSync(fd);
  } finally {
    fsSync.closeSync(fd);
  }
  fsSync.renameSync(tmpPath, targetPath);
}

async function appendJsonlDurable(targetPath: string, line: string): Promise<void> {
  const handle = await fs.open(targetPath, 'a', 0o600);
  try {
    await handle.writeFile(`${line}\n`, 'utf8');
    await handle.datasync();
  } finally {
    await handle.close();
  }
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

async function startLoopbackStubServer(initialSeq = 0): Promise<{ url: string; close(): Promise<void> }> {
  let seq = initialSeq;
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

function parseCheckpointState(raw: string, filePath: string): SoakCheckpointState {
  const parsed = parseSafeJsonText(raw, filePath);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ZyloDevError('CHECKPOINT_CORRUPT', `Invalid soak checkpoint state at "${filePath}"`);
  }
  const rec = parsed as Record<string, unknown>;
  if (rec['schema_version'] !== SOAK_CHECKPOINT_SCHEMA_VERSION) {
    throw new ZyloDevError(
      'CHECKPOINT_MISMATCH',
      `Unsupported soak checkpoint schema_version "${String(rec['schema_version'])}"`,
    );
  }
  if (typeof rec['model'] !== 'string' || typeof rec['world_dir'] !== 'string' || typeof rec['base_map_sha256'] !== 'string') {
    throw new ZyloDevError('CHECKPOINT_CORRUPT', `Missing required fields in soak checkpoint state "${filePath}"`);
  }
  if (rec['mode'] !== 'loopback_stub' && rec['mode'] !== 'real_endpoint') {
    throw new ZyloDevError('CHECKPOINT_CORRUPT', `Invalid mode in soak checkpoint state "${filePath}"`);
  }
  const lastCompleted = Number(rec['last_completed_turn']);
  const resumeCount = Number(rec['resume_count']);
  if (!Number.isSafeInteger(lastCompleted) || lastCompleted < 0) {
    throw new ZyloDevError('CHECKPOINT_CORRUPT', `Invalid last_completed_turn in "${filePath}"`);
  }
  if (!Number.isSafeInteger(resumeCount) || resumeCount < 0) {
    throw new ZyloDevError('CHECKPOINT_CORRUPT', `Invalid resume_count in "${filePath}"`);
  }
  return parsed as SoakCheckpointState;
}

function isValidTurnRecord(val: unknown): val is SoakTurnRecord {
  if (!val || typeof val !== 'object' || Array.isArray(val)) return false;
  const r = val as Record<string, unknown>;
  return (
    typeof r['turn'] === 'number' &&
    Number.isSafeInteger(r['turn']) &&
    r['turn'] >= 1 &&
    typeof r['ok'] === 'boolean' &&
    typeof r['latency_ms'] === 'number' &&
    Number.isFinite(r['latency_ms']) &&
    typeof r['tokens_used'] === 'number' &&
    typeof r['rss_mb'] === 'number'
  );
}

async function loadCheckpointRecords(
  jsonlPath: string,
): Promise<{ records: SoakTurnRecord[]; droppedPartialLine: boolean }> {
  let raw: string;
  try {
    raw = await fs.readFile(jsonlPath, 'utf8');
  } catch (err) {
    if ((err as { code?: string })?.code === 'ENOENT') {
      return { records: [], droppedPartialLine: false };
    }
    throw err;
  }

  const lines = raw.split(/\r?\n/);
  const byTurn = new Map<number, SoakTurnRecord>();
  let droppedPartialLine = false;

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx]!.trim();
    if (!line) continue;
    try {
      const parsed = parseSafeJsonText(line, `${jsonlPath}:${idx + 1}`);
      if (!isValidTurnRecord(parsed)) {
        if (idx === lines.length - 1 || (idx === lines.length - 2 && lines[lines.length - 1]!.trim() === '')) {
          droppedPartialLine = true;
          break;
        }
        throw new ZyloDevError('CHECKPOINT_CORRUPT', `Malformed record at line ${idx + 1} in "${jsonlPath}"`);
      }
      if (!byTurn.has(parsed.turn)) {
        byTurn.set(parsed.turn, parsed);
      }
    } catch (err) {
      // Tolerate a truncated trailing line caused by an abrupt OS kill mid-append.
      const isLastContentLine = idx === lines.length - 1 || lines.slice(idx + 1).every((l) => l.trim() === '');
      if (isLastContentLine) {
        droppedPartialLine = true;
        break;
      }
      throw err;
    }
  }

  const sorted = [...byTurn.values()].sort((a, b) => a.turn - b.turn);
  return { records: sorted, droppedPartialLine };
}

function resolveDefaultCheckpointDir(options: SoakOptions): { dir: string | null; isEphemeral: boolean } {
  if (options.checkpointDir) {
    return { dir: path.resolve(options.checkpointDir), isEphemeral: false };
  }
  if (options.reportPath) {
    return { dir: `${path.resolve(options.reportPath)}.state`, isEphemeral: false };
  }
  if (options.dir) {
    return { dir: `${path.resolve(options.dir)}.soak-state`, isEphemeral: false };
  }
  return { dir: null, isEphemeral: true };
}

export async function runOnDeviceSoak(options: SoakOptions = {}): Promise<SoakReport> {
  const env = options.env ?? process.env;
  const turnsRequested = options.turns ?? DEFAULT_SOAK_TURNS;
  if (!Number.isSafeInteger(turnsRequested) || turnsRequested < 1 || turnsRequested > 5000) {
    throw new ZyloDevError('INVALID_ARGS', '--turns must be an integer between 1 and 5000');
  }
  const timeoutMs = options.timeoutMs ?? DEFAULT_SOAK_TIMEOUT_MS;
  if (
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < SOAK_MIN_TIMEOUT_MS ||
    timeoutMs > SOAK_MAX_TIMEOUT_MS
  ) {
    throw new ZyloDevError(
      'INVALID_ARGS',
      `--timeout-ms must be an integer between ${SOAK_MIN_TIMEOUT_MS} and ${SOAK_MAX_TIMEOUT_MS}`,
    );
  }
  const stub = Boolean(options.stub);
  const resume = Boolean(options.resume);
  const silent = Boolean(options.silent);
  const model = options.model?.trim() || DEFAULT_SOAK_MODEL;
  const isAndroidTermux = isAndroidTermuxEnv(env);
  const mode: 'loopback_stub' | 'real_endpoint' = stub ? 'loopback_stub' : 'real_endpoint';
  const reportTarget = options.reportPath ? path.resolve(options.reportPath) : null;

  let baseUrl = options.baseUrl?.trim() || DEFAULT_SOAK_BASE_URL;
  let stubHandle: { url: string; close(): Promise<void> } | null = null;
  const tempDirs: string[] = [];
  let sigIntHandler: (() => void) | null = null;
  let sigTermHandler: (() => void) | null = null;

  try {
    const resolvedCp = resolveDefaultCheckpointDir(options);
    if (resume && resolvedCp.isEphemeral) {
      throw new ZyloDevError(
        'INVALID_ARGS',
        '--resume requires a persistent --checkpoint-dir, --report, or --dir path',
      );
    }

    if (reportTarget) {
      await assertNotSymlinkIfExists(reportTarget, '--report');
    }

    let checkpointDir: string;
    if (resolvedCp.dir !== null) {
      checkpointDir = resolvedCp.dir;
      await assertNotSymlinkIfExists(checkpointDir, '--checkpoint-dir');
    } else {
      checkpointDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zylo-soak-state-'));
      tempDirs.push(checkpointDir);
    }

    const checkpointJsonlPath = path.join(checkpointDir, CHECKPOINT_JSONL_FILE);
    const checkpointStatePath = path.join(checkpointDir, CHECKPOINT_STATE_FILE);
    await assertNotSymlinkIfExists(checkpointJsonlPath, 'checkpoint.jsonl');
    await assertNotSymlinkIfExists(checkpointStatePath, 'state.json');

    let loadedState: SoakCheckpointState | null = null;
    let priorRecords: SoakTurnRecord[] = [];
    if (resume) {
      let cpStat;
      try {
        cpStat = await fs.lstat(checkpointDir);
      } catch (err) {
        if ((err as { code?: string })?.code === 'ENOENT') {
          throw new ZyloDevError('CHECKPOINT_NOT_FOUND', `Checkpoint directory not found: "${checkpointDir}"`);
        }
        throw err;
      }
      if (cpStat.isSymbolicLink() || !cpStat.isDirectory()) {
        throw new ZyloDevError('INVALID_DIR', `Checkpoint path is not a real directory: "${checkpointDir}"`);
      }

      let stateRaw: string;
      try {
        stateRaw = await fs.readFile(checkpointStatePath, 'utf8');
      } catch (err) {
        if ((err as { code?: string })?.code === 'ENOENT') {
          throw new ZyloDevError('CHECKPOINT_NOT_FOUND', `Checkpoint state file not found: "${checkpointStatePath}"`);
        }
        throw err;
      }
      loadedState = parseCheckpointState(stateRaw, checkpointStatePath);

      if (loadedState.model !== model) {
        throw new ZyloDevError(
          'CHECKPOINT_MISMATCH',
          `Checkpoint model "${loadedState.model}" does not match requested --model "${model}"`,
        );
      }
      if (loadedState.mode !== mode) {
        throw new ZyloDevError(
          'CHECKPOINT_MISMATCH',
          `Checkpoint mode "${loadedState.mode}" does not match requested mode "${mode}"`,
        );
      }

      const loaded = await loadCheckpointRecords(checkpointJsonlPath);
      priorRecords = loaded.records;
      if (loaded.droppedPartialLine) {
        const cleaned = priorRecords.map((r) => JSON.stringify(r)).join('\n');
        await writeAtomicFileAsync(checkpointJsonlPath, cleaned ? `${cleaned}\n` : '');
      }
      const lastRecordedTurn = priorRecords.length > 0 ? priorRecords[priorRecords.length - 1]!.turn : 0;
      if (turnsRequested < lastRecordedTurn) {
        throw new ZyloDevError(
          'CHECKPOINT_MISMATCH',
          `Requested --turns ${turnsRequested} is less than already completed turn ${lastRecordedTurn}`,
        );
      }
    }

    // Resolve and validate persistent world directory.
    let worldDir: string;
    if (loadedState) {
      worldDir = path.resolve(loadedState.world_dir);
      if (options.dir && path.resolve(options.dir) !== worldDir) {
        throw new ZyloDevError(
          'CHECKPOINT_MISMATCH',
          `Checkpoint world_dir "${worldDir}" does not match requested --dir "${path.resolve(options.dir)}"`,
        );
      }
      const worldStat = await fs.lstat(worldDir).catch(() => null);
      if (!worldStat || worldStat.isSymbolicLink() || !worldStat.isDirectory()) {
        throw new ZyloDevError('CHECKPOINT_CORRUPT', `Persisted soak world directory missing or invalid: "${worldDir}"`);
      }
    } else if (options.dir) {
      worldDir = path.resolve(options.dir);
    } else {
      worldDir = path.join(checkpointDir, 'world');
      await assertNotSymlinkIfExists(worldDir, 'checkpoint world');
      await fs.mkdir(worldDir, { recursive: true });
      const existingBaseMap = await fs.lstat(path.join(worldDir, 'base_map.json')).catch(() => null);
      if (!existingBaseMap) {
        await initWorld({
          dir: worldDir,
          preset: 'immersive_world',
          gravity: 'deep_immersive',
          title: 'Zylo M0 Soak World 1897',
        });
      }
    }

    if (reportTarget && isInsideDir(worldDir, reportTarget)) {
      throw new ZyloDevError('IMMUTABLE_PATH', 'Soak --report path must reside outside the world directory');
    }
    if (options.dir && isInsideDir(worldDir, checkpointDir)) {
      throw new ZyloDevError('IMMUTABLE_PATH', 'Soak --checkpoint-dir path must reside outside the world directory');
    }

    await fs.mkdir(checkpointDir, { recursive: true });

    const baseMapPath = path.join(worldDir, 'base_map.json');
    const baseMapHashBefore = await sha256File(baseMapPath);
    if (loadedState && baseMapHashBefore !== loadedState.base_map_sha256) {
      throw new ZyloDevError(
        'BASE_MAP_MUTATED',
        `Persisted world base_map.json hash changed since checkpoint (${loadedState.base_map_sha256.slice(0, 12)} != ${baseMapHashBefore.slice(0, 12)})`,
      );
    }

    const lastPriorTurn = priorRecords.length > 0 ? priorRecords[priorRecords.length - 1]!.turn : 0;
    if (stub) {
      stubHandle = await startLoopbackStubServer(lastPriorTurn);
      baseUrl = stubHandle.url;
    } else {
      const parsed = new URL(baseUrl);
      if (parsed.protocol === 'http:' && !isLoopbackHostname(parsed.hostname)) {
        throw new ZyloDevError('INSECURE_ENDPOINT', `Non-loopback soak endpoint must use https:// (got "${baseUrl}")`);
      }
    }

    const profilesDir = path.join(checkpointDir, 'profiles');
    await assertNotSymlinkIfExists(profilesDir, 'checkpoint profiles');
    await fs.mkdir(profilesDir, { recursive: true });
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

    const startRssMb = loadedState
      ? loadedState.start_rss_mb
      : round2(process.memoryUsage().rss / (1024 * 1024));
    let peakRssMb = loadedState ? Math.max(loadedState.peak_rss_mb, startRssMb) : startRssMb;
    const sampledStartThermal = await sampleThermalMaxC();
    const startThermalMaxC = loadedState ? loadedState.start_thermal_max_c : sampledStartThermal.maxC;
    let peakThermalMaxC = loadedState ? loadedState.peak_thermal_max_c : sampledStartThermal.maxC;
    let maxZonesSampled = loadedState
      ? Math.max(loadedState.thermal_zones, sampledStartThermal.zones)
      : sampledStartThermal.zones;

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
    let lastCompletedTurn = 0;
    const completedTurnSet = new Set<number>();

    for (const rec of priorRecords) {
      completedTurnSet.add(rec.turn);
      latencies.push(rec.latency_ms);
      observerViolations += rec.observer_violations;
      canonViolationsRejected += rec.canon_violations_rejected;
      thinkingBlocksStripped += rec.thinking_blocks_stripped;
      thinkingCharsStripped += rec.thinking_chars_stripped;
      rateLimit429Count += rec.rate_limit_429_count;
      totalTokens += rec.tokens_used;
      if (rec.rss_mb > peakRssMb) peakRssMb = rec.rss_mb;
      if (rec.thermal_max_c !== null && (peakThermalMaxC === null || rec.thermal_max_c > peakThermalMaxC)) {
        peakThermalMaxC = rec.thermal_max_c;
      }
      if (rec.thermal_zones > maxZonesSampled) maxZonesSampled = rec.thermal_zones;
      if (rec.ok) {
        turnsCompleted += 1;
      } else {
        turnsFailed += 1;
        errors.push(`turn ${rec.turn}: ${rec.error ?? 'intern returned ok=false'}`);
      }
      if (rec.turn > lastCompletedTurn) lastCompletedTurn = rec.turn;
    }

    const resumedFromTurn: number | null = resume ? lastCompletedTurn : null;
    const resumeCount = loadedState ? loadedState.resume_count + 1 : 0;

    const buildReport = (
      stateMode: 'in_progress' | 'final',
      endRssMb: number,
      endThermalMaxC: number | null,
      baseMapImmutable: boolean,
    ): SoakReport => {
      const sortedLat = [...latencies].sort((a, b) => a - b);
      const meanLat = sortedLat.length > 0 ? sortedLat.reduce((a, b) => a + b, 0) / sortedLat.length : 0;
      const allOk =
        stateMode === 'final' &&
        turnsFailed === 0 &&
        observerViolations === 0 &&
        baseMapImmutable &&
        turnsCompleted === turnsRequested;
      const onDeviceVerified = stateMode === 'final' && !stub && isAndroidTermux && allOk;

      const honestStatus: SoakReport['honest_status'] =
        stateMode === 'in_progress'
          ? 'IN_PROGRESS'
          : !allOk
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

      return {
        status: stateMode === 'in_progress' ? 'IN_PROGRESS' : allOk ? 'PASS' : 'FAIL',
        honest_status: honestStatus,
        on_device_verified: onDeviceVerified,
        mode,
        turns_requested: turnsRequested,
        turns_completed: turnsCompleted,
        turns_failed: turnsFailed,
        last_completed_turn: lastCompletedTurn,
        resumed_from_turn: resumedFromTurn,
        resume_count: resumeCount,
        checkpoint_dir: resolvedCp.isEphemeral ? null : checkpointDir,
        api_calls: 0,
        base_map_immutable: baseMapImmutable,
        observer_violations: observerViolations,
        canon_violations_rejected: canonViolationsRejected,
        thinking_blocks_observed: thinkingBlocksStripped > 0,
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
          start: startRssMb,
          peak: peakRssMb,
          end: endRssMb,
          delta: round2(endRssMb - startRssMb),
        },
        thermal: {
          start_max_c: startThermalMaxC,
          peak_max_c: peakThermalMaxC,
          end_max_c: endThermalMaxC,
          zones_sampled: maxZonesSampled,
        },
        environment: {
          node_version: process.version,
          platform: process.platform,
          arch: process.arch,
          is_android_termux: isAndroidTermux,
          base_url: baseUrl,
          model,
          timeout_ms: timeoutMs,
          thinking_params_sent: false,
        },
        open_questions: openQuestions,
        caveats,
        errors,
      };
    };

    const buildCheckpointState = (): SoakCheckpointState => ({
      schema_version: SOAK_CHECKPOINT_SCHEMA_VERSION,
      model,
      mode,
      world_dir: worldDir,
      base_map_sha256: baseMapHashBefore,
      turns_requested: turnsRequested,
      last_completed_turn: lastCompletedTurn,
      resume_count: resumeCount,
      resumed_from_turn: resumedFromTurn,
      start_rss_mb: startRssMb,
      peak_rss_mb: peakRssMb,
      start_thermal_max_c: startThermalMaxC,
      peak_thermal_max_c: peakThermalMaxC,
      thermal_zones: maxZonesSampled,
      updated_at: new Date().toISOString(),
    });

    // Write initial state.json immediately so a kill even during turn 1 leaves a valid checkpoint.
    await writeAtomicFileAsync(checkpointStatePath, `${JSON.stringify(buildCheckpointState(), null, 2)}\n`);
    if (reportTarget && lastCompletedTurn < turnsRequested) {
      const initialPartial = buildReport('in_progress', peakRssMb, peakThermalMaxC, true);
      await writeAtomicFileAsync(reportTarget, `${JSON.stringify(initialPartial, null, 2)}\n`);
    }

    let interruptedSignal: 'SIGINT' | 'SIGTERM' | null = null;
    const flushOnSignal = (sig: 'SIGINT' | 'SIGTERM'): void => {
      if (interruptedSignal !== null) return;
      interruptedSignal = sig;
      const nowRssMb = round2(process.memoryUsage().rss / (1024 * 1024));
      if (nowRssMb > peakRssMb) peakRssMb = nowRssMb;
      try {
        writeAtomicFileSync(checkpointStatePath, `${JSON.stringify(buildCheckpointState(), null, 2)}\n`);
      } catch {
        // Best-effort sync flush during signal exit.
      }
      if (reportTarget) {
        try {
          const partial = buildReport('in_progress', nowRssMb, peakThermalMaxC, true);
          writeAtomicFileSync(reportTarget, `${JSON.stringify(partial, null, 2)}\n`);
        } catch {
          // Best-effort sync flush during signal exit.
        }
      }
      if (!silent) {
        process.stderr.write(`[soak] interrupted by ${sig} at turn ${lastCompletedTurn}/${turnsRequested}. Checkpoint flushed.\n`);
      }
      const exitCode = sig === 'SIGINT' ? 130 : 143;
      if (options.onSignalExit) {
        options.onSignalExit(sig, exitCode);
      } else {
        process.exit(exitCode);
      }
    };

    if (options.installSignalHandlers !== false) {
      sigIntHandler = () => flushOnSignal('SIGINT');
      sigTermHandler = () => flushOnSignal('SIGTERM');
      process.on('SIGINT', sigIntHandler);
      process.on('SIGTERM', sigTermHandler);
    }

    for (let i = 1; i <= turnsRequested; i++) {
      if (interruptedSignal !== null) break;
      if (completedTurnSet.has(i)) continue;

      const prompt = SOAK_PROMPTS[(i - 1) % SOAK_PROMPTS.length]!;
      const turnStart = Date.now();
      let turnOk = false;
      let turnErr: string | null = null;
      let turnTokens = 0;
      let turnObsViol = 0;
      let turnCanonRej = 0;
      let turnThinkBlocks = 0;
      let turnThinkChars = 0;
      let turn429 = 0;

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
        turnObsViol = scanObserverViolations(res.system.messages).length;
        turnCanonRej = res.canon_violations_rejected;
        turnThinkBlocks = res.intern.thinking_blocks_stripped ?? 0;
        turnThinkChars = res.intern.thinking_chars_stripped ?? 0;
        turn429 = res.intern.rate_limit_429_count ?? 0;
        turnTokens = res.intern.tokens_used;

        if (res.ok && res.intern.ok) {
          turnOk = true;
        } else {
          turnErr = res.intern.fallback_reason ?? 'intern returned ok=false';
        }
      } catch (err) {
        turnErr = err instanceof Error ? err.message : String(err);
      }

      const elapsed = Date.now() - turnStart;
      const rssMb = round2(process.memoryUsage().rss / (1024 * 1024));
      if (rssMb > peakRssMb) peakRssMb = rssMb;

      const th = i % 10 === 0 || i === turnsRequested || i === 1 ? await sampleThermalMaxC() : { maxC: null, zones: maxZonesSampled };
      if (th.maxC !== null && (peakThermalMaxC === null || th.maxC > peakThermalMaxC)) {
        peakThermalMaxC = th.maxC;
      }
      if (th.zones > maxZonesSampled) maxZonesSampled = th.zones;

      const record: SoakTurnRecord = {
        turn: i,
        ok: turnOk,
        latency_ms: elapsed,
        tokens_used: turnTokens,
        thinking_blocks_stripped: turnThinkBlocks,
        thinking_chars_stripped: turnThinkChars,
        rate_limit_429_count: turn429,
        observer_violations: turnObsViol,
        canon_violations_rejected: turnCanonRej,
        rss_mb: rssMb,
        thermal_max_c: th.maxC,
        thermal_zones: th.zones,
        error: turnErr,
        timestamp: new Date().toISOString(),
      };

      completedTurnSet.add(i);
      latencies.push(elapsed);
      observerViolations += turnObsViol;
      canonViolationsRejected += turnCanonRej;
      thinkingBlocksStripped += turnThinkBlocks;
      thinkingCharsStripped += turnThinkChars;
      rateLimit429Count += turn429;
      totalTokens += turnTokens;
      if (turnOk) {
        turnsCompleted += 1;
      } else {
        turnsFailed += 1;
        errors.push(`turn ${i}: ${turnErr ?? 'intern returned ok=false'}`);
      }
      lastCompletedTurn = Math.max(lastCompletedTurn, i);

      // Durable per-turn flush: append JSONL, atomically update state.json, and update partial --report.
      await appendJsonlDurable(checkpointJsonlPath, JSON.stringify(record));
      await writeAtomicFileAsync(checkpointStatePath, `${JSON.stringify(buildCheckpointState(), null, 2)}\n`);
      if (reportTarget) {
        const partial = buildReport('in_progress', rssMb, th.maxC ?? peakThermalMaxC, true);
        await writeAtomicFileAsync(reportTarget, `${JSON.stringify(partial, null, 2)}\n`);
      }

      const progressLine = `[soak] turn ${i}/${turnsRequested} ${turnOk ? 'ok' : 'fail'} latency_ms=${elapsed} rss_mb=${rssMb}`;
      if (!silent) {
        process.stderr.write(`${progressLine}\n`);
      }
      if (options.emitProgress) {
        options.emitProgress(progressLine, record);
      }
    }

    const endRssMb = round2(process.memoryUsage().rss / (1024 * 1024));
    if (endRssMb > peakRssMb) peakRssMb = endRssMb;
    const endThermal = await sampleThermalMaxC();
    if (endThermal.maxC !== null && (peakThermalMaxC === null || endThermal.maxC > peakThermalMaxC)) {
      peakThermalMaxC = endThermal.maxC;
    }
    if (endThermal.zones > maxZonesSampled) maxZonesSampled = endThermal.zones;

    const baseMapHashAfter = await sha256File(baseMapPath);
    const baseMapImmutable = baseMapHashBefore === baseMapHashAfter;

    const finalReport = buildReport('final', endRssMb, endThermal.maxC, baseMapImmutable);
    if (reportTarget) {
      await writeAtomicFileAsync(reportTarget, `${JSON.stringify(finalReport, null, 2)}\n`);
    }

    return finalReport;
  } finally {
    if (sigIntHandler) process.removeListener('SIGINT', sigIntHandler);
    if (sigTermHandler) process.removeListener('SIGTERM', sigTermHandler);
    if (stubHandle) await stubHandle.close();
    for (const d of tempDirs) {
      await fs.rm(d, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}
