import { spawn } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { createBaseMap, parseRulesetManifest } from 'zylo-core';
import { ZyloDevError } from './init.js';
import { createNodeFsAdapter, createReadOnlyFsAdapter } from './node-fs.js';
import {
  buildDefaultProfile,
  detectLocalComputeBackend,
  loadProfile,
  parseSafeJsonText,
  redactSecrets,
  type ByomProfile,
  type HardwareComputeReport,
} from './profiles.js';

export const SWARM_DEFAULT_TIMEOUT_MS = 10_000;
export const SWARM_MIN_TIMEOUT_MS = 50;
export const SWARM_MAX_TIMEOUT_MS = 120_000;
export const MAX_SWARM_OUTPUT_BYTES = 1024 * 1024; // 1 MiB

const SECRET_ENV_PATTERN = /(API_KEY|SECRET|TOKEN|PASSWORD|CREDENTIAL|AUTH)/i;

export interface SwarmTaskOptions {
  readonly dir: string;
  readonly task: string;
  readonly prompt?: string;
  readonly profileName?: string;
  readonly profilesDir?: string;
  readonly timeoutMs?: number;
  readonly runner?: string;
  readonly runnerArgs?: readonly string[];
  readonly dryRun?: boolean;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

export interface SwarmTaskResult {
  readonly ok: boolean;
  readonly task: string;
  readonly world_id: string;
  readonly dry_run: boolean;
  readonly runner: string | null;
  readonly pid: number | null;
  readonly exit_code: number | null;
  readonly kill_signal: NodeJS.Signals | null;
  readonly timed_out: boolean;
  readonly terminated: boolean;
  readonly duration_ms: number;
  readonly hardware: HardwareComputeReport;
  readonly result_json: unknown;
  readonly raw_text: string;
  readonly stderr_summary: string;
  readonly tokens_used: 0;
  readonly read_only: true;
  readonly system_messages: readonly string[];
}

function buildSanitizedChildEnv(
  sourceEnv: Readonly<Record<string, string | undefined>>,
  hints: Readonly<Record<string, string>>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(sourceEnv)) {
    if (v === undefined) continue;
    if (SECRET_ENV_PATTERN.test(k)) continue;
    out[k] = v;
  }
  for (const [k, v] of Object.entries(hints)) {
    out[k] = v;
  }
  return out;
}

function buildSwarmPromptPayload(
  task: string,
  userPrompt: string,
  worldTitle: string,
  baseMapId: string,
  nodeCount: number,
): string {
  return JSON.stringify({
    kind: 'zylo_micro_task',
    task,
    prompt: userPrompt,
    world: { title: worldTitle, base_map_id: baseMapId, node_count: nodeCount },
    response_contract: 'Return a single JSON object with the task result.',
  });
}

async function readWorldSummaryReadOnly(worldDir: string): Promise<{
  title: string;
  baseMapId: string;
  nodeCount: number;
}> {
  const resolved = path.resolve(worldDir);
  const st = await fs.lstat(resolved);
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw new ZyloDevError('INVALID_DIR', `Expected real directory at "${worldDir}"`);
  }
  const ro = createReadOnlyFsAdapter(createNodeFsAdapter(resolved));
  const [manifestRaw, baseMapRaw] = await Promise.all([
    ro.readFileUtf8('manifest.json'),
    ro.readFileUtf8('base_map.json'),
  ]);
  if (manifestRaw === null || baseMapRaw === null) {
    throw new ZyloDevError('INVALID_WORLD', 'World directory must contain manifest.json and base_map.json');
  }
  const manifest = parseRulesetManifest(parseSafeJsonText(manifestRaw, 'manifest.json'));
  const baseMap = createBaseMap(parseSafeJsonText(baseMapRaw, 'base_map.json'));
  const nodeCount = Object.keys(baseMap.nodes ?? {}).length;
  return {
    title: String((manifest as unknown as Record<string, unknown>)['title'] ?? baseMap.base_map_id),
    baseMapId: baseMap.base_map_id,
    nodeCount,
  };
}

function tryParseResultJson(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return parseSafeJsonText(trimmed, 'swarm_result');
  } catch {
    return null;
  }
}

/**
 * Ephemeral Micro-Agent Spawner (`zylo-dev task` / `zylo-dev spawn`).
 * Launches a disposable local process with `shell: false`, stripped secret env vars,
 * bounded stdout/stderr buffers, and a strict timeout, ensuring immediate termination.
 */
export async function runEphemeralMicroTask(options: SwarmTaskOptions): Promise<SwarmTaskResult> {
  const task = options.task.trim();
  if (!task || task.length > 160) {
    throw new ZyloDevError('INVALID_TASK', 'Micro-task name/description must be 1-160 characters');
  }
  const timeoutMs = options.timeoutMs ?? SWARM_DEFAULT_TIMEOUT_MS;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < SWARM_MIN_TIMEOUT_MS || timeoutMs > SWARM_MAX_TIMEOUT_MS) {
    throw new ZyloDevError(
      'INVALID_TIMEOUT',
      `--timeout-ms must be an integer between ${SWARM_MIN_TIMEOUT_MS} and ${SWARM_MAX_TIMEOUT_MS}`,
    );
  }

  const world = await readWorldSummaryReadOnly(options.dir);
  const env = options.env ?? process.env;
  let profile: ByomProfile;
  if (options.profileName) {
    profile = (
      await loadProfile(options.profileName, {
        ...(options.profilesDir !== undefined ? { profilesDir: options.profilesDir } : {}),
        worldDir: options.dir,
      })
    ).profile;
  } else {
    profile = buildDefaultProfile('ephemeral-default');
  }

  const hardware = await detectLocalComputeBackend(
    profile.local.backend,
    profile.local.threads,
    profile.local.gpu_layers,
    { env },
  );

  const runner = options.runner ?? profile.local.llama_bin ?? null;
  const promptText = options.prompt?.trim() || `Execute micro-task: ${task}`;
  const stdinPayload = buildSwarmPromptPayload(task, promptText, world.title, world.baseMapId, world.nodeCount);
  const effectiveArgs: string[] = options.runnerArgs
    ? [...options.runnerArgs]
    : runner && profile.local.llama_bin === runner
      ? [
          ...hardware.llama_cpp_args,
          ...(profile.local.model_path ? ['-m', profile.local.model_path] : []),
          ...profile.local.extra_args,
          '-p',
          stdinPayload,
        ]
      : [];

  if (options.dryRun || !runner) {
    const messages = [
      'Observing.',
      options.dryRun
        ? 'Dry-run mode active. No subprocess spawned.'
        : 'No local runner binary configured. Dry payload emitted.',
    ];
    return {
      ok: true,
      task,
      world_id: world.baseMapId,
      dry_run: true,
      runner,
      pid: null,
      exit_code: null,
      kill_signal: null,
      timed_out: false,
      terminated: true,
      duration_ms: 0,
      hardware,
      result_json: {
        task,
        world_id: world.baseMapId,
        prompt: promptText,
        backend: hardware.selected_backend,
        llama_cpp_args: hardware.llama_cpp_args,
        args: effectiveArgs,
      },
      raw_text: '',
      stderr_summary: '',
      tokens_used: 0,
      read_only: true,
      system_messages: messages,
    };
  }

  const secretValues = Object.entries(env)
    .filter(([k]) => SECRET_ENV_PATTERN.test(k))
    .map(([, v]) => v);
  const childEnv = buildSanitizedChildEnv(env, hardware.env_hints);
  const started = Date.now();

  return new Promise<SwarmTaskResult>((resolve) => {
    let stdoutChunks: Buffer[] = [];
    let stdoutLen = 0;
    let stderrChunks: Buffer[] = [];
    let stderrLen = 0;
    let timedOut = false;
    let killSignal: NodeJS.Signals | null = null;
    let settled = false;
    let sigkillTimer: ReturnType<typeof setTimeout> | null = null;

    let child;
    try {
      child = spawn(runner, effectiveArgs, {
        shell: false,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: childEnv,
        cwd: path.resolve(options.dir),
      });
    } catch (err) {
      resolve({
        ok: false,
        task,
        world_id: world.baseMapId,
        dry_run: false,
        runner,
        pid: null,
        exit_code: null,
        kill_signal: null,
        timed_out: false,
        terminated: true,
        duration_ms: Date.now() - started,
        hardware,
        result_json: null,
        raw_text: '',
        stderr_summary: redactSecrets(err instanceof Error ? err.message : String(err), secretValues),
        tokens_used: 0,
        read_only: true,
        system_messages: ['Observing.', 'Micro-agent spawn failed.'],
      });
      return;
    }

    const pid = child.pid ?? null;
    const finish = (exitCode: number | null, signal: NodeJS.Signals | null, spawnErr?: string): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutTimer);
      if (sigkillTimer) clearTimeout(sigkillTimer);
      const rawOut = Buffer.concat(stdoutChunks).toString('utf8');
      const rawErr = spawnErr ?? Buffer.concat(stderrChunks).toString('utf8').slice(0, 1024);
      const scrubbedOut = redactSecrets(rawOut, secretValues);
      const scrubbedErr = redactSecrets(rawErr, secretValues);
      const parsedJson = tryParseResultJson(scrubbedOut);
      const finalSignal = signal ?? killSignal;
      const ok = !timedOut && exitCode === 0 && !spawnErr;
      resolve({
        ok,
        task,
        world_id: world.baseMapId,
        dry_run: false,
        runner,
        pid,
        exit_code: exitCode,
        kill_signal: finalSignal,
        timed_out: timedOut,
        terminated: true,
        duration_ms: Date.now() - started,
        hardware,
        result_json: parsedJson,
        raw_text: scrubbedOut,
        stderr_summary: scrubbedErr.trim(),
        tokens_used: 0,
        read_only: true,
        system_messages: [
          'Observing.',
          timedOut
            ? 'Micro-agent exceeded timeout and was terminated.'
            : ok
              ? 'Micro-agent completed and terminated.'
              : 'Micro-agent exited with error and was terminated.',
        ],
      });
    };

    const timeoutTimer = setTimeout(() => {
      timedOut = true;
      killSignal = 'SIGTERM';
      try {
        child.kill('SIGTERM');
      } catch {
        // already exited
      }
      sigkillTimer = setTimeout(() => {
        if (!settled) {
          killSignal = 'SIGKILL';
          try {
            child.kill('SIGKILL');
          } catch {
            // already exited
          }
        }
      }, 150);
      sigkillTimer.unref();
    }, timeoutMs);
    timeoutTimer.unref();

    child.stdout.on('data', (chunk: Buffer) => {
      if (stdoutLen < MAX_SWARM_OUTPUT_BYTES) {
        const take = Math.min(chunk.length, MAX_SWARM_OUTPUT_BYTES - stdoutLen);
        stdoutChunks.push(chunk.subarray(0, take));
        stdoutLen += take;
      }
    });
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderrLen < MAX_SWARM_OUTPUT_BYTES) {
        const take = Math.min(chunk.length, MAX_SWARM_OUTPUT_BYTES - stderrLen);
        stderrChunks.push(chunk.subarray(0, take));
        stderrLen += take;
      }
    });
    child.stdin.on('error', () => {
      // Child may exit before reading stdin.
    });
    child.once('error', (err) => finish(null, null, err.message));
    child.once('close', (code, signal) => finish(code, signal));

    if (child.stdin.writable) {
      child.stdin.end(`${stdinPayload}\n`);
    }
  });
}
