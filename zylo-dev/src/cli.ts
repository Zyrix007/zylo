#!/usr/bin/env node
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import {
  ZYLO_GRAVITIES,
  ZYLO_STAGES,
  createBaseMap,
  parseRulesetManifest,
  type ZyloGravity,
  type ZyloStage,
} from 'zylo-core';
import { initAdapter, type InitAdapterResult } from './adapter.js';
import { checkWorld, type WorldCheckReport } from './check.js';
import { importWorld, type ImportWorldResult } from './import.js';
import { IMPORT_FORMATS, type ImportFormatSelection } from './import-common.js';
import { ZyloDevError, initWorld } from './init.js';
import {
  IPC_DEFAULT_HEARTBEAT_MS,
  IPC_MAX_HEARTBEAT_MS,
  IPC_MIN_HEARTBEAT_MS,
  assertValidLoopbackHost,
  assertValidPort,
  createNdjsonPipeEmitter,
  startHttpSseBridge,
  startWebSocketBridge,
} from './ipc.js';
import { createNodeFsAdapter, createReadOnlyFsAdapter } from './node-fs.js';
import {
  RENDERER_TRANSPORT_MODES,
  RENDERER_TYPES,
  scanJsonSafety,
  type RendererTransportMode,
  type RendererType,
} from './renderer.js';
import { runCrucibleGauntlet } from './gauntlet.js';
import { REPLAY_MAX_DELAY_MS, replayAdapterEvents, type ReplayResult } from './replay.js';
import { startLanHost } from './lan-host.js';
import { runPlayTurn } from './play.js';
import {
  COMPUTE_BACKENDS,
  PROVIDER_CONTENT_TIERS,
  VECTOR_BACKENDS,
  buildDefaultProfile,
  listProfiles,
  loadProfile,
  parseSafeJsonText,
  redactProfileForOutput,
  saveProfile,
  type ComputeBackend,
  type ProviderContentTier,
  type VectorBackend,
} from './profiles.js';
import type { LadderTier } from './router.js';
import {
  DEFAULT_SOAK_BASE_URL,
  DEFAULT_SOAK_MODEL,
  DEFAULT_SOAK_TIMEOUT_MS,
  DEFAULT_SOAK_TURNS,
  SOAK_MAX_TIMEOUT_MS,
  SOAK_MIN_TIMEOUT_MS,
  runOnDeviceSoak,
} from './soak.js';
import {
  SWARM_MAX_TIMEOUT_MS,
  SWARM_MIN_TIMEOUT_MS,
  runEphemeralMicroTask,
} from './swarm.js';
import { buildBaseMapVectorDocs, openLocalVectorStore } from './vector-store.js';

interface ParsedArgs {
  readonly command: string;
  readonly subcommand?: string;
  readonly valueFlags: Map<string, string>;
  readonly boolFlags: Set<string>;
}

const VALID_LADDER_TIERS: readonly LadderTier[] = ['L1', 'L2', 'L3', 'L4', 'L5'];

const VALUE_FLAGS = new Set([
  '--dir',
  '--preset',
  '--gravity',
  '--title',
  '--source',
  '--format',
  '--report',
  '--type',
  '--name',
  '--transport',
  '--host',
  '--port',
  '--heartbeat-ms',
  '--events',
  '--delay-ms',
  '--target',
  '--profile',
  '--profiles-dir',
  '--prompt',
  '--task',
  '--ladder',
  '--vector-db',
  '--top-k',
  '--backend',
  '--timeout-ms',
  '--runner',
  '--runner-args-json',
  '--auth-token-env',
  '--query',
  '--api-base-url',
  '--api-model',
  '--api-key-env',
  '--model',
  '--turns',
  '--swarm-count',
  '--corpus',
  '--base-url',
  '--provider-tier',
  '--genre',
  '--situation',
  '--active-character',
  '--checkpoint-dir',
]);
const BOOL_FLAGS = new Set([
  '--force',
  '--strict',
  '--json',
  '--dry-run',
  '--silent',
  '--no-fallback',
  '--preview-text',
  '--combo',
  '--air-gap',
  '--no-vectors',
  '--stub',
  '--resume',
  '--heavy-reasoning',
  '--episode-boundary',
]);

const INIT_VALUE_FLAGS = new Set(['--dir', '--preset', '--gravity', '--title']);
const INIT_BOOL_FLAGS = new Set(['--force', '--json']);
const CHECK_VALUE_FLAGS = new Set(['--dir']);
const CHECK_BOOL_FLAGS = new Set(['--strict', '--json']);
const IMPORT_VALUE_FLAGS = new Set(['--source', '--dir', '--format', '--preset', '--gravity', '--title', '--report']);
const IMPORT_BOOL_FLAGS = new Set(['--force', '--dry-run', '--json']);

const ADAPTER_INIT_VALUE_FLAGS = new Set([
  '--dir',
  '--type',
  '--name',
  '--transport',
  '--host',
  '--port',
  '--heartbeat-ms',
]);
const ADAPTER_INIT_BOOL_FLAGS = new Set(['--force', '--json', '--silent', '--no-fallback']);

const ADAPTER_REPLAY_VALUE_FLAGS = new Set(['--dir', '--events', '--delay-ms', '--target']);
const ADAPTER_REPLAY_BOOL_FLAGS = new Set(['--preview-text', '--json', '--silent']);

const ADAPTER_SERVE_VALUE_FLAGS = new Set(['--dir', '--transport', '--host', '--port', '--heartbeat-ms']);
const ADAPTER_SERVE_BOOL_FLAGS = new Set(['--json', '--silent']);

const PLAY_VALUE_FLAGS = new Set([
  '--dir',
  '--profile',
  '--profiles-dir',
  '--prompt',
  '--task',
  '--ladder',
  '--vector-db',
  '--top-k',
  '--provider-tier',
  '--genre',
  '--situation',
  '--active-character',
]);
const PLAY_BOOL_FLAGS = new Set([
  '--combo',
  '--air-gap',
  '--dry-run',
  '--no-vectors',
  '--heavy-reasoning',
  '--episode-boundary',
  '--json',
  '--silent',
]);

const TASK_VALUE_FLAGS = new Set([
  '--dir',
  '--task',
  '--prompt',
  '--profile',
  '--profiles-dir',
  '--timeout-ms',
  '--runner',
  '--runner-args-json',
]);
const TASK_BOOL_FLAGS = new Set(['--dry-run', '--json', '--silent']);

const PROFILE_INIT_VALUE_FLAGS = new Set([
  '--name',
  '--profiles-dir',
  '--dir',
  '--backend',
  '--model',
  '--api-base-url',
  '--api-model',
  '--api-key-env',
]);
const PROFILE_INIT_BOOL_FLAGS = new Set(['--force', '--json', '--silent']);
const PROFILE_SHOW_VALUE_FLAGS = new Set(['--name', '--profiles-dir', '--dir']);
const PROFILE_SHOW_BOOL_FLAGS = new Set(['--json', '--silent']);
const PROFILE_LIST_VALUE_FLAGS = new Set(['--profiles-dir', '--dir']);
const PROFILE_LIST_BOOL_FLAGS = new Set(['--json', '--silent']);

const VECTOR_INDEX_VALUE_FLAGS = new Set(['--dir', '--vector-db', '--backend']);
const VECTOR_INDEX_BOOL_FLAGS = new Set(['--json', '--silent']);
const VECTOR_QUERY_VALUE_FLAGS = new Set(['--dir', '--vector-db', '--backend', '--query', '--top-k']);
const VECTOR_QUERY_BOOL_FLAGS = new Set(['--json', '--silent']);

const HOST_VALUE_FLAGS = new Set([
  '--dir',
  '--host',
  '--port',
  '--heartbeat-ms',
  '--profile',
  '--profiles-dir',
  '--auth-token-env',
]);
const HOST_BOOL_FLAGS = new Set(['--json', '--silent']);

const GAUNTLET_VALUE_FLAGS = new Set(['--dir', '--corpus', '--turns', '--swarm-count', '--timeout-ms']);
const GAUNTLET_BOOL_FLAGS = new Set(['--json', '--silent']);

const SOAK_VALUE_FLAGS = new Set([
  '--dir',
  '--turns',
  '--base-url',
  '--model',
  '--timeout-ms',
  '--report',
  '--checkpoint-dir',
]);
const SOAK_BOOL_FLAGS = new Set(['--stub', '--resume', '--json', '--silent']);

const TOP_LEVEL_COMMANDS = new Set([
  'init',
  'check',
  'import',
  'adapter',
  'play',
  'task',
  'spawn',
  'profile',
  'vector',
  'host',
  'gauntlet',
  'soak',
]);

function parseCliArgs(argv: readonly string[]): ParsedArgs {
  if (argv.length === 0) {
    throw new ZyloDevError(
      'INVALID_ARGS',
      'Missing command. Expected: init | check | import | adapter | play | task | spawn | profile | vector | host | gauntlet (or --help)',
    );
  }
  const command = argv[0]!;
  if (command === '--help' || command === '-h') {
    return { command: 'help', valueFlags: new Map(), boolFlags: new Set() };
  }
  if (!TOP_LEVEL_COMMANDS.has(command)) {
    throw new ZyloDevError(
      'UNKNOWN_COMMAND',
      `Unknown command "${command}". Expected: init | check | import | adapter | play | task | spawn | profile | vector | host | gauntlet`,
    );
  }

  let subcommand: string | undefined;
  let startIndex = 1;
  let allowedValues: Set<string>;
  let allowedBools: Set<string>;

  if (command === 'adapter') {
    const sub = argv[1];
    if (!sub || sub === '--help' || sub === '-h') {
      if (!sub) {
        throw new ZyloDevError(
          'INVALID_ARGS',
          'Missing adapter subcommand. Expected: init | replay | serve',
        );
      }
      return { command: 'help', valueFlags: new Map(), boolFlags: new Set() };
    }
    if (sub !== 'init' && sub !== 'replay' && sub !== 'serve') {
      throw new ZyloDevError(
        'UNKNOWN_SUBCOMMAND',
        `Unknown adapter subcommand "${sub}". Expected: init | replay | serve`,
      );
    }
    subcommand = sub;
    startIndex = 2;
    if (sub === 'init') {
      allowedValues = ADAPTER_INIT_VALUE_FLAGS;
      allowedBools = ADAPTER_INIT_BOOL_FLAGS;
    } else if (sub === 'replay') {
      allowedValues = ADAPTER_REPLAY_VALUE_FLAGS;
      allowedBools = ADAPTER_REPLAY_BOOL_FLAGS;
    } else {
      allowedValues = ADAPTER_SERVE_VALUE_FLAGS;
      allowedBools = ADAPTER_SERVE_BOOL_FLAGS;
    }
  } else if (command === 'profile') {
    const sub = argv[1];
    if (!sub || sub === '--help' || sub === '-h') {
      if (!sub) {
        throw new ZyloDevError('INVALID_ARGS', 'Missing profile subcommand. Expected: init | show | list');
      }
      return { command: 'help', valueFlags: new Map(), boolFlags: new Set() };
    }
    if (sub !== 'init' && sub !== 'show' && sub !== 'list') {
      throw new ZyloDevError('UNKNOWN_SUBCOMMAND', `Unknown profile subcommand "${sub}". Expected: init | show | list`);
    }
    subcommand = sub;
    startIndex = 2;
    allowedValues = sub === 'init' ? PROFILE_INIT_VALUE_FLAGS : sub === 'show' ? PROFILE_SHOW_VALUE_FLAGS : PROFILE_LIST_VALUE_FLAGS;
    allowedBools = sub === 'init' ? PROFILE_INIT_BOOL_FLAGS : sub === 'show' ? PROFILE_SHOW_BOOL_FLAGS : PROFILE_LIST_BOOL_FLAGS;
  } else if (command === 'vector') {
    const sub = argv[1];
    if (!sub || sub === '--help' || sub === '-h') {
      if (!sub) {
        throw new ZyloDevError('INVALID_ARGS', 'Missing vector subcommand. Expected: index | query');
      }
      return { command: 'help', valueFlags: new Map(), boolFlags: new Set() };
    }
    if (sub !== 'index' && sub !== 'query') {
      throw new ZyloDevError('UNKNOWN_SUBCOMMAND', `Unknown vector subcommand "${sub}". Expected: index | query`);
    }
    subcommand = sub;
    startIndex = 2;
    allowedValues = sub === 'index' ? VECTOR_INDEX_VALUE_FLAGS : VECTOR_QUERY_VALUE_FLAGS;
    allowedBools = sub === 'index' ? VECTOR_INDEX_BOOL_FLAGS : VECTOR_QUERY_BOOL_FLAGS;
  } else if (command === 'play') {
    allowedValues = PLAY_VALUE_FLAGS;
    allowedBools = PLAY_BOOL_FLAGS;
  } else if (command === 'task' || command === 'spawn') {
    allowedValues = TASK_VALUE_FLAGS;
    allowedBools = TASK_BOOL_FLAGS;
  } else if (command === 'host') {
    allowedValues = HOST_VALUE_FLAGS;
    allowedBools = HOST_BOOL_FLAGS;
  } else if (command === 'gauntlet') {
    allowedValues = GAUNTLET_VALUE_FLAGS;
    allowedBools = GAUNTLET_BOOL_FLAGS;
  } else if (command === 'soak') {
    allowedValues = SOAK_VALUE_FLAGS;
    allowedBools = SOAK_BOOL_FLAGS;
  } else {
    allowedValues =
      command === 'init'
        ? INIT_VALUE_FLAGS
        : command === 'check'
          ? CHECK_VALUE_FLAGS
          : IMPORT_VALUE_FLAGS;
    allowedBools =
      command === 'init'
        ? INIT_BOOL_FLAGS
        : command === 'check'
          ? CHECK_BOOL_FLAGS
          : IMPORT_BOOL_FLAGS;
  }

  const label = subcommand ? `${command} ${subcommand}` : command;
  const valueFlags = new Map<string, string>();
  const boolFlags = new Set<string>();

  for (let i = startIndex; i < argv.length; i++) {
    const token = argv[i]!;
    if (token === '--help' || token === '-h') {
      return { command: 'help', valueFlags: new Map(), boolFlags: new Set() };
    }
    if (!token.startsWith('-')) {
      throw new ZyloDevError('UNEXPECTED_ARG', `Unexpected positional argument "${token}"`);
    }
    if (BOOL_FLAGS.has(token)) {
      if (!allowedBools.has(token)) {
        throw new ZyloDevError('INVALID_FLAG', `Flag "${token}" is not supported by "${label}"`);
      }
      if (boolFlags.has(token)) {
        throw new ZyloDevError('DUPLICATE_FLAG', `Duplicate flag "${token}"`);
      }
      boolFlags.add(token);
      continue;
    }
    if (VALUE_FLAGS.has(token)) {
      if (!allowedValues.has(token)) {
        throw new ZyloDevError('INVALID_FLAG', `Flag "${token}" is not supported by "${label}"`);
      }
      if (valueFlags.has(token)) {
        throw new ZyloDevError('DUPLICATE_FLAG', `Duplicate flag "${token}"`);
      }
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) {
        throw new ZyloDevError('MISSING_VALUE', `Missing value for flag "${token}"`);
      }
      valueFlags.set(token, next);
      i += 1;
      continue;
    }
    throw new ZyloDevError('UNKNOWN_FLAG', `Unknown flag "${token}" for command "${label}"`);
  }

  return {
    command,
    ...(subcommand !== undefined ? { subcommand } : {}),
    valueFlags,
    boolFlags,
  };
}

function parseBoundedIntFlag(raw: string, flagName: string, min: number, max: number): number {
  if (!/^\d+$/.test(raw)) {
    throw new ZyloDevError('INVALID_NUMBER', `${flagName} must be an integer between ${min} and ${max}`);
  }
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < min || n > max) {
    throw new ZyloDevError('INVALID_NUMBER', `${flagName} must be an integer between ${min} and ${max}`);
  }
  return n;
}

function formatHelp(): string {
  return [
    'zylo-dev — Workshop CLI for Zylo local world folders',
    '',
    'Usage:',
    '  zylo-dev init --dir <world-dir> --preset <single_character|sandbox|immersive_world|episode_mode> [--gravity <freefall|balanced|deep_immersive>] [--title <name>] [--force] [--json]',
    '  zylo-dev check --dir <world-dir> [--strict] [--json]',
    '  zylo-dev import --source <file-or-dir> [--dir <world-dir>] [--format <auto|st-card|lorebook|perchance|markdown>] [--preset <stage>] [--gravity <gravity>] [--title <name>] [--report <path>] [--dry-run] [--force] [--json]',
    '  zylo-dev adapter init --type <text|vn|threejs|godot> --dir <world-dir> [--name <name>] [--transport <ndjson_stdio|http_sse|websocket>] [--host <127.0.0.1|localhost>] [--port <1024-65535>] [--heartbeat-ms <n>] [--no-fallback] [--force] [--json] [--silent]',
    '  zylo-dev adapter replay --dir <world-dir> [--events <file.jsonl>] [--delay-ms <n>] [--target <ws://127.0.0.1:PORT>] [--preview-text] [--json] [--silent]',
    '  zylo-dev adapter serve --dir <world-dir> [--transport <ndjson_stdio|http_sse|websocket>] [--host <127.0.0.1|localhost>] [--port <0|1024-65535>] [--heartbeat-ms <n>] [--json] [--silent]',
    '  zylo-dev profile init --name <name> [--profiles-dir <dir>] [--dir <world-dir>] [--backend <auto|vulkan|opencl|cpu>] [--model <name>] [--api-base-url <url>] [--api-model <name>] [--api-key-env <VAR>] [--force] [--json] [--silent]',
    '  zylo-dev profile show --name <name> [--profiles-dir <dir>] [--dir <world-dir>] [--json] [--silent]',
    '  zylo-dev profile list [--profiles-dir <dir>] [--dir <world-dir>] [--json] [--silent]',
    '  zylo-dev vector index --dir <world-dir> [--vector-db <path>] [--backend <auto|sqlite|json>] [--json] [--silent]',
    '  zylo-dev vector query --dir <world-dir> --query <text> [--top-k <n>] [--vector-db <path>] [--backend <auto|sqlite|json>] [--json] [--silent]',
    '  zylo-dev play --dir <world-dir> [--profile <name>] [--profiles-dir <dir>] [--prompt <text>] [--task <class>] [--ladder <L1-L5>] [--provider-tier <permissive|standard|strict>] [--genre <name>] [--situation <name>] [--active-character <id,id>] [--heavy-reasoning] [--episode-boundary] [--combo] [--air-gap] [--dry-run] [--no-vectors] [--vector-db <path>] [--top-k <n>] [--json] [--silent]',
    '  zylo-dev task|spawn --dir <world-dir> --task <name> [--prompt <text>] [--profile <name>] [--profiles-dir <dir>] [--timeout-ms <n>] [--runner <path>] [--runner-args-json <json>] [--dry-run] [--json] [--silent]',
    '  zylo-dev host --dir <world-dir> [--host <ip>] [--port <0|1024-65535>] [--heartbeat-ms <n>] [--profile <name>] [--profiles-dir <dir>] [--auth-token-env <VAR>] [--json] [--silent]',
    '  zylo-dev gauntlet [--dir <world-dir>] [--corpus <dir>] [--turns <n>] [--swarm-count <n>] [--timeout-ms <n>] [--json] [--silent]',
    '  zylo-dev soak [--dir <world-dir>] [--turns <50|100|500>] [--base-url <url>] [--model <name>] [--timeout-ms <ms, default 240000>] [--report <path>] [--checkpoint-dir <dir>] [--resume] [--stub] [--json] [--silent]',
    '',
    'Output semantics:',
    '  --json    Emit strictly valid JSON on stdout (compact when combined with --silent).',
    '  --silent  Suppress stdout on success (exit 0). Intended for Tauri button launches.',
    '  play      In text mode, System (Observer) emits to stderr and Intern prose emits to stdout.',
    '',
  ].join('\n');
}

function formatCheckText(report: WorldCheckReport): string {
  const lines = [
    `OK: ${report.root_dir}`,
    `  manifest: ${report.manifest.stage ?? 'none'} / ${report.manifest.gravity ?? 'none'}`,
    `  base_map: ${report.base_map.base_map_id ?? 'none'} (v${report.base_map.version ?? 0}, ${report.base_map.node_count} nodes)`,
    `  store: ${report.store.decisions_count} decisions, ${report.store.active_memories_count} active / ${report.store.archived_memories_count} archived memories, ${report.store.episodes_count} episodes, ${report.store.receipts_count} receipts`,
    `  renderer: ${report.renderer.present ? `${report.renderer.type ?? 'invalid'} (${report.renderer.valid ? 'valid' : 'invalid'})` : 'none'}`,
    `  warnings: ${report.summary.warning_count}`,
  ];
  for (const issue of report.issues) {
    lines.push(`  [${issue.severity.toUpperCase()}] ${issue.code} (${issue.path}): ${issue.message}`);
  }
  return `${lines.join('\n')}\n`;
}

function formatAdapterInitObserverText(res: InitAdapterResult): string {
  const lines = [
    'Observing.',
    `Adapter initialized: ${res.type} (${res.transport})`,
    `  target: ${res.root_dir}`,
    `  manifest: ${res.renderer_path}`,
    `  entry: ${res.entry}`,
    `  graphics tier: ${res.graphics.tier} (fallback: ${res.graphics.recommended_fallback})`,
    `  heartbeat: ping/pong every ${res.heartbeat.interval_ms}ms (max missed: ${res.heartbeat.max_missed})`,
    `  read_only_subscriber: true`,
  ];
  if (res.fallback_translators.length > 0) {
    lines.push(`  fallbacks bundled: ${res.fallback_translators.join(', ')}`);
  }
  for (const note of res.graphics.driver_notes) {
    lines.push(`  note: ${note}`);
  }
  lines.push('Canon untouched. Waiting for input.');
  return `${lines.join('\n')}\n`;
}

function formatReplayObserverText(res: ReplayResult, previewText: boolean): string {
  const lines: string[] = [];
  if (previewText) {
    lines.push('Observing replay stream.');
    for (const line of res.preview_lines) {
      lines.push(line);
    }
    lines.push(`Replay complete. Events: ${res.delivered_count}. Tokens used: 0. Canon untouched.`);
  } else {
    lines.push('Observing.');
    lines.push(`Replay complete: ${res.delivered_count}/${res.event_count} events (${res.source}).`);
    lines.push(`  types: ${res.event_types_seen.join(', ')}`);
    if (res.target_ws_url) {
      lines.push(`  target: ${res.target_ws_url}`);
    }
    lines.push('  tokens_used: 0');
    lines.push('Canon untouched. Waiting for input.');
  }
  return `${lines.join('\n')}\n`;
}

function formatImportJsonSummary(res: ImportWorldResult): Record<string, unknown> {
  return {
    ok: res.ok,
    dry_run: res.dry_run,
    root_dir: res.root_dir,
    report_path: res.report_path,
    source_format: res.source_format,
    source_subformat: res.source_subformat,
    manifest_id: res.manifest.id ?? null,
    stage: res.manifest.stage,
    gravity: res.manifest.gravity,
    source_and_depth: res.manifest.source_and_depth,
    narration_guardrails: res.manifest.narration_guardrails,
    base_map_id: res.base_map.base_map_id,
    node_counts: res.provenance.node_counts,
    created_files: res.created_files,
    forced_reinit: res.forced_reinit,
    preserved_entries: res.preserved_entries,
    provenance: res.provenance,
  };
}

function writeJsonOutput(data: unknown, compact: boolean): void {
  process.stdout.write(compact ? `${JSON.stringify(data)}\n` : `${JSON.stringify(data, null, 2)}\n`);
}

async function main(): Promise<void> {
  const parsed = parseCliArgs(process.argv.slice(2));

  if (parsed.command === 'help') {
    process.stdout.write(formatHelp());
    return;
  }

  if (parsed.command === 'adapter') {
    const dir = parsed.valueFlags.get('--dir');
    if (!dir) {
      throw new ZyloDevError('MISSING_FLAG', 'Missing required --dir <world-dir> argument');
    }
    const jsonOutput = parsed.boolFlags.has('--json');
    const silent = parsed.boolFlags.has('--silent');

    if (parsed.subcommand === 'init') {
      const typeRaw = parsed.valueFlags.get('--type');
      if (!typeRaw) {
        throw new ZyloDevError(
          'MISSING_FLAG',
          `Missing required --type <${RENDERER_TYPES.join('|')}> argument`,
        );
      }
      if (!RENDERER_TYPES.includes(typeRaw as RendererType)) {
        throw new ZyloDevError(
          'INVALID_ADAPTER_TYPE',
          `Invalid --type "${typeRaw}". Expected one of: ${RENDERER_TYPES.join(', ')}`,
        );
      }
      const transportRaw = parsed.valueFlags.get('--transport') ?? 'ndjson_stdio';
      if (!RENDERER_TRANSPORT_MODES.includes(transportRaw as RendererTransportMode)) {
        throw new ZyloDevError(
          'INVALID_TRANSPORT',
          `Invalid --transport "${transportRaw}". Expected one of: ${RENDERER_TRANSPORT_MODES.join(', ')}`,
        );
      }
      const hostRaw = parsed.valueFlags.get('--host');
      const host = hostRaw !== undefined ? assertValidLoopbackHost(hostRaw) : undefined;
      const portRaw = parsed.valueFlags.get('--port');
      const port = portRaw !== undefined ? parseBoundedIntFlag(portRaw, '--port', 1024, 65_535) : undefined;
      const hbRaw = parsed.valueFlags.get('--heartbeat-ms');
      const heartbeatIntervalMs =
        hbRaw !== undefined
          ? parseBoundedIntFlag(hbRaw, '--heartbeat-ms', IPC_MIN_HEARTBEAT_MS, IPC_MAX_HEARTBEAT_MS)
          : IPC_DEFAULT_HEARTBEAT_MS;
      const name = parsed.valueFlags.get('--name');
      const force = parsed.boolFlags.has('--force');
      const fallbackToText = !parsed.boolFlags.has('--no-fallback');

      const result = await initAdapter({
        dir,
        type: typeRaw as RendererType,
        transport: transportRaw as RendererTransportMode,
        ...(name !== undefined ? { name } : {}),
        ...(host !== undefined ? { host } : {}),
        ...(port !== undefined ? { port } : {}),
        heartbeatIntervalMs,
        fallbackToText,
        force,
      });

      if (jsonOutput) {
        writeJsonOutput(result, silent);
      } else if (!silent) {
        process.stdout.write(formatAdapterInitObserverText(result));
      }
      return;
    }

    if (parsed.subcommand === 'replay') {
      const previewText = parsed.boolFlags.has('--preview-text');
      if (silent && previewText) {
        throw new ZyloDevError(
          'CONFLICTING_FLAGS',
          'Flags --silent and --preview-text cannot be combined',
        );
      }
      const eventsFile = parsed.valueFlags.get('--events');
      const delayRaw = parsed.valueFlags.get('--delay-ms');
      const delayMs =
        delayRaw !== undefined ? parseBoundedIntFlag(delayRaw, '--delay-ms', 0, REPLAY_MAX_DELAY_MS) : 0;
      const targetWsUrl = parsed.valueFlags.get('--target');

      const result = await replayAdapterEvents({
        dir,
        ...(eventsFile !== undefined ? { eventsFile } : {}),
        delayMs,
        ...(targetWsUrl !== undefined ? { targetWsUrl } : {}),
      });

      if (jsonOutput) {
        writeJsonOutput(result, silent);
      } else if (!silent) {
        process.stdout.write(formatReplayObserverText(result, previewText));
      }
      return;
    }

    // adapter serve
    const transportRaw = parsed.valueFlags.get('--transport') ?? 'ndjson_stdio';
    if (!RENDERER_TRANSPORT_MODES.includes(transportRaw as RendererTransportMode)) {
      throw new ZyloDevError(
        'INVALID_TRANSPORT',
        `Invalid --transport "${transportRaw}". Expected one of: ${RENDERER_TRANSPORT_MODES.join(', ')}`,
      );
    }
    const host = assertValidLoopbackHost(parsed.valueFlags.get('--host'));
    const portRaw = parsed.valueFlags.get('--port');
    const port = portRaw !== undefined ? assertValidPort(parseBoundedIntFlag(portRaw, '--port', 0, 65_535), true) : 0;
    const hbRaw = parsed.valueFlags.get('--heartbeat-ms');
    const heartbeatIntervalMs =
      hbRaw !== undefined
        ? parseBoundedIntFlag(hbRaw, '--heartbeat-ms', IPC_MIN_HEARTBEAT_MS, IPC_MAX_HEARTBEAT_MS)
        : IPC_DEFAULT_HEARTBEAT_MS;

    // Validate world folder strictly read-only before opening any socket/pipe.
    const resolvedRoot = path.resolve(dir);
    const stat = await fs.lstat(resolvedRoot);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new ZyloDevError('INVALID_DIR', `Expected real directory at "${dir}"`);
    }
    const roFs = createReadOnlyFsAdapter(createNodeFsAdapter(resolvedRoot));
    const [mRaw, bRaw] = await Promise.all([
      roFs.readFileUtf8('manifest.json'),
      roFs.readFileUtf8('base_map.json'),
    ]);
    if (mRaw === null || bRaw === null) {
      throw new ZyloDevError('INVALID_WORLD', 'Target directory must contain manifest.json and base_map.json');
    }
    if (mRaw.charCodeAt(0) === 0xfeff || bRaw.charCodeAt(0) === 0xfeff) {
      throw new ZyloDevError('CORRUPT_WORLD', 'Unexpected UTF-8 BOM in manifest.json or base_map.json');
    }
    const mParsed = JSON.parse(mRaw) as unknown;
    const bParsed = JSON.parse(bRaw) as unknown;
    const safeIssues: Array<{ path: string; code: string; message: string }> = [];
    scanJsonSafety(mParsed, 'manifest', safeIssues);
    scanJsonSafety(bParsed, 'base_map', safeIssues);
    if (safeIssues.length > 0) {
      throw new ZyloDevError(safeIssues[0]!.code, safeIssues[0]!.message);
    }
    parseRulesetManifest(mParsed);
    createBaseMap(bParsed);

    if (transportRaw === 'ndjson_stdio') {
      const pipe = createNdjsonPipeEmitter({
        output: process.stdout,
        input: process.stdin,
        heartbeatIntervalMs,
      });
      await new Promise<void>((resolve) => {
        const done = (): void => {
          pipe.close();
          resolve();
        };
        process.once('SIGINT', done);
        process.once('SIGTERM', done);
        process.stdin.once('end', done);
        process.stdin.resume();
      });
      return;
    }

    if (transportRaw === 'http_sse') {
      const bridge = await startHttpSseBridge({ host, port, heartbeatIntervalMs });
      if (jsonOutput) {
        writeJsonOutput(
          { ok: true, transport: 'http_sse', url: bridge.url, health_url: bridge.healthUrl, read_only: true },
          silent,
        );
      } else if (!silent) {
        process.stdout.write(`Stream ready: ${bridge.url}\nHealth: ${bridge.healthUrl}\n`);
      }
      await new Promise<void>((resolve) => {
        const done = (): void => {
          void bridge.close().finally(resolve);
        };
        process.once('SIGINT', done);
        process.once('SIGTERM', done);
      });
      return;
    }

    const wsBridge = await startWebSocketBridge({ host, port, heartbeatIntervalMs });
    if (jsonOutput) {
      writeJsonOutput(
        { ok: true, transport: 'websocket', url: wsBridge.url, health_url: wsBridge.healthUrl, read_only: true },
        silent,
      );
    } else if (!silent) {
      process.stdout.write(`Stream ready: ${wsBridge.url}\nHealth: ${wsBridge.healthUrl}\n`);
    }
    await new Promise<void>((resolve) => {
      const done = (): void => {
        void wsBridge.close().finally(resolve);
      };
      process.once('SIGINT', done);
      process.once('SIGTERM', done);
    });
    return;
  }

  if (parsed.command === 'profile') {
    const jsonOutput = parsed.boolFlags.has('--json');
    const silent = parsed.boolFlags.has('--silent');
    const profilesDir = parsed.valueFlags.get('--profiles-dir');
    const worldDir = parsed.valueFlags.get('--dir');

    if (parsed.subcommand === 'list') {
      const names = await listProfiles({
        ...(profilesDir !== undefined ? { profilesDir } : {}),
        ...(worldDir !== undefined ? { worldDir } : {}),
      });
      if (jsonOutput) {
        writeJsonOutput({ ok: true, profiles: names }, silent);
      } else if (!silent) {
        process.stdout.write(names.length > 0 ? `Observing.\nProfiles: ${names.join(', ')}\n` : 'Observing.\nNo profiles configured.\n');
      }
      return;
    }

    const name = parsed.valueFlags.get('--name');
    if (!name) {
      throw new ZyloDevError('MISSING_FLAG', 'Missing required --name <profile-name> argument');
    }

    if (parsed.subcommand === 'show') {
      const loaded = await loadProfile(name, {
        ...(profilesDir !== undefined ? { profilesDir } : {}),
        ...(worldDir !== undefined ? { worldDir } : {}),
      });
      const redacted = redactProfileForOutput(loaded.profile);
      if (jsonOutput) {
        writeJsonOutput({ ok: true, path: loaded.path, profile: redacted }, silent);
      } else if (!silent) {
        process.stdout.write(
          `Observing.\nProfile: ${redacted.name} (${redacted.routing.mode})\n  path: ${loaded.path}\n  local: ${redacted.local.model} [${redacted.local.backend}]\n  api: ${redacted.api.model} (key configured: ${redacted.api.api_key_configured})\n`,
        );
      }
      return;
    }

    const backendRaw = parsed.valueFlags.get('--backend') ?? 'auto';
    if (!COMPUTE_BACKENDS.includes(backendRaw as ComputeBackend)) {
      throw new ZyloDevError('INVALID_BACKEND', `Invalid --backend "${backendRaw}". Expected: ${COMPUTE_BACKENDS.join(', ')}`);
    }
    const model = parsed.valueFlags.get('--model');
    const apiBaseUrl = parsed.valueFlags.get('--api-base-url');
    const apiModel = parsed.valueFlags.get('--api-model');
    const apiKeyEnv = parsed.valueFlags.get('--api-key-env');
    const draft = buildDefaultProfile(name, {
      backend: backendRaw as ComputeBackend,
      ...(model !== undefined ? { model } : {}),
      ...(apiBaseUrl !== undefined ? { apiBaseUrl } : {}),
      ...(apiModel !== undefined ? { apiModel } : {}),
      ...(apiKeyEnv !== undefined ? { apiKeyEnv } : {}),
    });
    const saved = await saveProfile(draft, {
      ...(profilesDir !== undefined ? { profilesDir } : {}),
      ...(worldDir !== undefined ? { worldDir } : {}),
      force: parsed.boolFlags.has('--force'),
    });
    const redacted = redactProfileForOutput(saved.profile);
    if (jsonOutput) {
      writeJsonOutput({ ok: true, path: saved.path, profile: redacted }, silent);
    } else if (!silent) {
      process.stdout.write(`Observing.\nProfile written: ${saved.path}\nWaiting for input.\n`);
    }
    return;
  }

  if (parsed.command === 'vector') {
    const dir = parsed.valueFlags.get('--dir');
    if (!dir) {
      throw new ZyloDevError('MISSING_FLAG', 'Missing required --dir <world-dir> argument');
    }
    const jsonOutput = parsed.boolFlags.has('--json');
    const silent = parsed.boolFlags.has('--silent');
    const vectorDb = parsed.valueFlags.get('--vector-db');
    const backendRaw = parsed.valueFlags.get('--backend') ?? 'auto';
    if (!VECTOR_BACKENDS.includes(backendRaw as VectorBackend)) {
      throw new ZyloDevError('INVALID_BACKEND', `Invalid --backend "${backendRaw}". Expected: ${VECTOR_BACKENDS.join(', ')}`);
    }
    const resolvedDir = path.resolve(dir);
    const ro = createReadOnlyFsAdapter(createNodeFsAdapter(resolvedDir));
    const baseMapRaw = await ro.readFileUtf8('base_map.json');
    if (baseMapRaw === null) {
      throw new ZyloDevError('INVALID_WORLD', 'Target directory must contain base_map.json');
    }
    const baseMap = createBaseMap(parseSafeJsonText(baseMapRaw, 'base_map.json'));

    const store = await openLocalVectorStore({
      worldDir: resolvedDir,
      ...(vectorDb !== undefined ? { dbPath: vectorDb } : {}),
      backend: backendRaw as VectorBackend,
    });
    try {
      if (parsed.subcommand === 'index') {
        const docs = buildBaseMapVectorDocs(baseMap);
        const upserted = docs.length > 0 ? await store.upsertMany(docs) : 0;
        const count = await store.count();
        const res = {
          ok: true,
          backend: store.backend,
          db_path: store.db_path,
          vss_extension_loaded: store.vss_extension_loaded,
          upserted_count: upserted,
          total_count: count,
          read_only_canon: true,
        };
        if (jsonOutput) {
          writeJsonOutput(res, silent);
        } else if (!silent) {
          process.stdout.write(`Observing.\nIndexed ${upserted} nodes (${store.backend}). Total: ${count}. Canon untouched.\n`);
        }
        return;
      }

      const queryText = parsed.valueFlags.get('--query');
      if (!queryText) {
        throw new ZyloDevError('MISSING_FLAG', 'Missing required --query <text> argument');
      }
      const topKRaw = parsed.valueFlags.get('--top-k');
      const topK = topKRaw !== undefined ? parseBoundedIntFlag(topKRaw, '--top-k', 1, 50) : 4;
      const hits = await store.query(queryText, { topK });
      const res = {
        ok: true,
        backend: store.backend,
        db_path: store.db_path,
        query: queryText,
        hits,
        read_only_canon: true,
      };
      if (jsonOutput) {
        writeJsonOutput(res, silent);
      } else if (!silent) {
        process.stdout.write(`Observing.\nHits: ${hits.length} (${store.backend}).\n`);
        for (const h of hits) {
          process.stdout.write(`  [${h.score}] ${h.id}: ${h.text.slice(0, 140)}\n`);
        }
      }
      return;
    } finally {
      await store.close();
    }
  }

  if (parsed.command === 'play') {
    const dir = parsed.valueFlags.get('--dir');
    if (!dir) {
      throw new ZyloDevError('MISSING_FLAG', 'Missing required --dir <world-dir> argument');
    }
    const ladderRaw = parsed.valueFlags.get('--ladder');
    if (ladderRaw !== undefined && !VALID_LADDER_TIERS.includes(ladderRaw as LadderTier)) {
      throw new ZyloDevError('INVALID_LADDER', `Invalid --ladder "${ladderRaw}". Expected: ${VALID_LADDER_TIERS.join(', ')}`);
    }
    const topKRaw = parsed.valueFlags.get('--top-k');
    const topK = topKRaw !== undefined ? parseBoundedIntFlag(topKRaw, '--top-k', 1, 50) : undefined;
    const jsonOutput = parsed.boolFlags.has('--json');
    const silent = parsed.boolFlags.has('--silent');
    const profileName = parsed.valueFlags.get('--profile');
    const profilesDir = parsed.valueFlags.get('--profiles-dir');
    const prompt = parsed.valueFlags.get('--prompt');
    const task = parsed.valueFlags.get('--task');
    const vectorDbPath = parsed.valueFlags.get('--vector-db');
    const providerTierRaw = parsed.valueFlags.get('--provider-tier');
    if (
      providerTierRaw !== undefined &&
      !PROVIDER_CONTENT_TIERS.includes(providerTierRaw as ProviderContentTier)
    ) {
      throw new ZyloDevError(
        'INVALID_PROVIDER_TIER',
        `Invalid --provider-tier "${providerTierRaw}". Expected: ${PROVIDER_CONTENT_TIERS.join(', ')}`,
      );
    }
    const genre = parsed.valueFlags.get('--genre');
    const situation = parsed.valueFlags.get('--situation');
    const activeCharRaw = parsed.valueFlags.get('--active-character');
    const activeCharacterIds =
      activeCharRaw !== undefined
        ? activeCharRaw.split(',').map((s) => s.trim()).filter(Boolean)
        : undefined;

    const result = await runPlayTurn({
      dir,
      ...(profileName !== undefined ? { profileName } : {}),
      ...(profilesDir !== undefined ? { profilesDir } : {}),
      ...(prompt !== undefined ? { prompt } : {}),
      ...(task !== undefined ? { task } : {}),
      ...(ladderRaw !== undefined ? { ladder: ladderRaw as LadderTier } : {}),
      ...(providerTierRaw !== undefined ? { providerTierOverride: providerTierRaw as ProviderContentTier } : {}),
      ...(genre !== undefined ? { genre } : {}),
      ...(situation !== undefined ? { situation } : {}),
      ...(activeCharacterIds !== undefined ? { activeCharacterIds } : {}),
      ...(parsed.boolFlags.has('--heavy-reasoning') ? { heavyReasoning: true } : {}),
      ...(parsed.boolFlags.has('--episode-boundary') ? { isEpisodeBoundary: true } : {}),
      ...(parsed.boolFlags.has('--combo') ? { forceCombo: true } : {}),
      ...(parsed.boolFlags.has('--air-gap') ? { forceAirGap: true } : {}),
      ...(parsed.boolFlags.has('--dry-run') ? { dryRun: true } : {}),
      ...(parsed.boolFlags.has('--no-vectors') ? { useVectors: false } : {}),
      ...(vectorDbPath !== undefined ? { vectorDbPath } : {}),
      ...(topK !== undefined ? { topK } : {}),
    });

    if (jsonOutput) {
      writeJsonOutput(result, silent);
    } else if (!silent) {
      // Strict POSIX stream separation: System (Zylo Observer) -> stderr, Intern (AI) -> stdout.
      for (const line of result.system.messages) {
        process.stderr.write(`[system] ${line}\n`);
      }
      if (result.intern.text) {
        process.stdout.write(`${result.intern.text}\n`);
      }
    }
    if (!result.ok) {
      process.exit(1);
    }
    return;
  }

  if (parsed.command === 'task' || parsed.command === 'spawn') {
    const dir = parsed.valueFlags.get('--dir');
    if (!dir) {
      throw new ZyloDevError('MISSING_FLAG', 'Missing required --dir <world-dir> argument');
    }
    const task = parsed.valueFlags.get('--task');
    if (!task) {
      throw new ZyloDevError('MISSING_FLAG', 'Missing required --task <name> argument');
    }
    const timeoutRaw = parsed.valueFlags.get('--timeout-ms');
    const timeoutMs =
      timeoutRaw !== undefined
        ? parseBoundedIntFlag(timeoutRaw, '--timeout-ms', SWARM_MIN_TIMEOUT_MS, SWARM_MAX_TIMEOUT_MS)
        : undefined;
    const argsJsonRaw = parsed.valueFlags.get('--runner-args-json');
    let runnerArgs: string[] | undefined;
    if (argsJsonRaw !== undefined) {
      const parsedArgs: unknown = parseSafeJsonText(argsJsonRaw, '--runner-args-json');
      if (!Array.isArray(parsedArgs) || !parsedArgs.every((x) => typeof x === 'string')) {
        throw new ZyloDevError('INVALID_ARGS', '--runner-args-json must be a JSON array of strings');
      }
      runnerArgs = parsedArgs;
    }
    const prompt = parsed.valueFlags.get('--prompt');
    const profileName = parsed.valueFlags.get('--profile');
    const profilesDir = parsed.valueFlags.get('--profiles-dir');
    const runner = parsed.valueFlags.get('--runner');
    const jsonOutput = parsed.boolFlags.has('--json');
    const silent = parsed.boolFlags.has('--silent');

    const result = await runEphemeralMicroTask({
      dir,
      task,
      ...(prompt !== undefined ? { prompt } : {}),
      ...(profileName !== undefined ? { profileName } : {}),
      ...(profilesDir !== undefined ? { profilesDir } : {}),
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
      ...(runner !== undefined ? { runner } : {}),
      ...(runnerArgs !== undefined ? { runnerArgs } : {}),
      dryRun: parsed.boolFlags.has('--dry-run'),
    });

    if (jsonOutput) {
      writeJsonOutput(result, silent);
    } else if (!silent) {
      for (const line of result.system_messages) {
        process.stderr.write(`[system] ${line}\n`);
      }
      if (result.result_json !== null) {
        process.stdout.write(`${JSON.stringify(result.result_json, null, 2)}\n`);
      } else if (result.raw_text) {
        process.stdout.write(`${result.raw_text}\n`);
      }
    }
    if (!result.ok) {
      process.exit(1);
    }
    return;
  }

  if (parsed.command === 'host') {
    const dir = parsed.valueFlags.get('--dir');
    if (!dir) {
      throw new ZyloDevError('MISSING_FLAG', 'Missing required --dir <world-dir> argument');
    }
    const jsonOutput = parsed.boolFlags.has('--json');
    const silent = parsed.boolFlags.has('--silent');
    const profileName = parsed.valueFlags.get('--profile');
    const profilesDir = parsed.valueFlags.get('--profiles-dir');
    let profileHost = '0.0.0.0';
    let profilePort = 7420;
    let profileAuthEnv: string | null = null;
    if (profileName) {
      const loaded = await loadProfile(profileName, {
        ...(profilesDir !== undefined ? { profilesDir } : {}),
        worldDir: dir,
      });
      profileHost = loaded.profile.lan_host.host;
      profilePort = loaded.profile.lan_host.port;
      profileAuthEnv = loaded.profile.lan_host.auth_token_env;
    }
    const host = parsed.valueFlags.get('--host') ?? profileHost;
    const portRaw = parsed.valueFlags.get('--port');
    const port = portRaw !== undefined ? parseBoundedIntFlag(portRaw, '--port', 0, 65_535) : profilePort;
    assertValidPort(port);
    const hbRaw = parsed.valueFlags.get('--heartbeat-ms');
    const heartbeatIntervalMs =
      hbRaw !== undefined ? parseBoundedIntFlag(hbRaw, '--heartbeat-ms', IPC_MIN_HEARTBEAT_MS, IPC_MAX_HEARTBEAT_MS) : IPC_DEFAULT_HEARTBEAT_MS;
    const authTokenEnv = parsed.valueFlags.get('--auth-token-env') ?? profileAuthEnv;

    const handle = await startLanHost({
      dir,
      host,
      port,
      heartbeatIntervalMs,
      authTokenEnv,
    });
    if (jsonOutput) {
      writeJsonOutput(
        {
          ok: true,
          mode: 'lan_host',
          ws_url: handle.url,
          sse_url: handle.sseUrl,
          health_url: handle.healthUrl,
          state_url: handle.stateUrl,
          host: handle.host,
          port: handle.port,
          auth_required: handle.authRequired,
          read_only_canon: true,
          warnings: handle.warnings,
        },
        silent,
      );
    } else if (!silent) {
      process.stdout.write(`Observing.\nLAN host ready: ${handle.url}\nSSE: ${handle.sseUrl}\nHealth: ${handle.healthUrl}\nState: ${handle.stateUrl}\n`);
      for (const w of handle.warnings) {
        process.stderr.write(`[system] ${w}\n`);
      }
    }
    await new Promise<void>((resolve) => {
      const done = (): void => {
        void handle.close().finally(resolve);
      };
      process.once('SIGINT', done);
      process.once('SIGTERM', done);
    });
    return;
  }

  if (parsed.command === 'gauntlet') {
    const dir = parsed.valueFlags.get('--dir');
    const corpusDir = parsed.valueFlags.get('--corpus');
    const turnsRaw = parsed.valueFlags.get('--turns');
    const swarmRaw = parsed.valueFlags.get('--swarm-count');
    const timeoutRaw = parsed.valueFlags.get('--timeout-ms');
    const jsonOutput = parsed.boolFlags.has('--json');
    const silent = parsed.boolFlags.has('--silent');

    const enduranceTurns =
      turnsRaw !== undefined ? parseBoundedIntFlag(turnsRaw, '--turns', 1, 5000) : 500;
    const swarmCount =
      swarmRaw !== undefined ? parseBoundedIntFlag(swarmRaw, '--swarm-count', 1, 200) : 50;
    const swarmTimeoutMs =
      timeoutRaw !== undefined
        ? parseBoundedIntFlag(timeoutRaw, '--timeout-ms', SWARM_MIN_TIMEOUT_MS, SWARM_MAX_TIMEOUT_MS)
        : 5_000;

    const report = await runCrucibleGauntlet({
      ...(dir !== undefined ? { worldDir: dir } : {}),
      ...(corpusDir !== undefined ? { corpusDir } : {}),
      enduranceTurns,
      swarmCount,
      swarmTimeoutMs,
    });

    if (jsonOutput) {
      writeJsonOutput(report, silent);
    } else if (!silent) {
      process.stdout.write(
        [
          'Observing.',
          `Crucible status: ${report.status}`,
          `  turns: ${report.turns}`,
          `  canon_violations_rejected: ${report.canon_violations_rejected}`,
          `  spoilers_blocked: ${report.spoilers_blocked}`,
          `  memory_retrievals: ${report.memory_retrievals}`,
          `  swarm_executions: ${report.swarm_executions}`,
          `  api_calls: ${report.api_calls}`,
          `  observer_violations: ${report.observer_violations}`,
          `  base_map_immutable: ${report.base_map_immutable}`,
          `  sqlite_integrity: ${report.endurance.sqlite_integrity}`,
          `  ws_heartbeat_drops: ${report.endurance.ws_heartbeat_drops}`,
          ...report.gaps.map((g) => `  gap: ${g}`),
          '',
        ].join('\n'),
      );
    }
    if (report.status !== 'PASS') {
      process.exit(1);
    }
    return;
  }

  if (parsed.command === 'soak') {
    const dir = parsed.valueFlags.get('--dir');
    const turnsRaw = parsed.valueFlags.get('--turns');
    const baseUrl = parsed.valueFlags.get('--base-url') ?? DEFAULT_SOAK_BASE_URL;
    const model = parsed.valueFlags.get('--model') ?? DEFAULT_SOAK_MODEL;
    const timeoutRaw = parsed.valueFlags.get('--timeout-ms');
    const reportPath = parsed.valueFlags.get('--report');
    const checkpointDir = parsed.valueFlags.get('--checkpoint-dir');
    const resume = parsed.boolFlags.has('--resume');
    const stub = parsed.boolFlags.has('--stub');
    const jsonOutput = parsed.boolFlags.has('--json');
    const silent = parsed.boolFlags.has('--silent');

    const turns = turnsRaw !== undefined ? parseBoundedIntFlag(turnsRaw, '--turns', 1, 5000) : DEFAULT_SOAK_TURNS;
    const timeoutMs =
      timeoutRaw !== undefined
        ? parseBoundedIntFlag(timeoutRaw, '--timeout-ms', SOAK_MIN_TIMEOUT_MS, SOAK_MAX_TIMEOUT_MS)
        : DEFAULT_SOAK_TIMEOUT_MS;

    const report = await runOnDeviceSoak({
      ...(dir !== undefined ? { dir } : {}),
      turns,
      baseUrl,
      model,
      timeoutMs,
      ...(reportPath !== undefined ? { reportPath } : {}),
      ...(checkpointDir !== undefined ? { checkpointDir } : {}),
      resume,
      stub,
      silent,
    });

    if (jsonOutput) {
      writeJsonOutput(report, silent);
    } else if (!silent) {
      process.stdout.write(
        [
          'Observing.',
          `Soak status: ${report.status} (${report.honest_status})`,
          `  mode: ${report.mode}`,
          `  on_device_verified: ${report.on_device_verified}`,
          `  turns: ${report.turns_completed}/${report.turns_requested} (failed: ${report.turns_failed})`,
          `  resumed_from_turn: ${report.resumed_from_turn ?? 'none'} (resume_count: ${report.resume_count})`,
          ...(report.checkpoint_dir !== null ? [`  checkpoint_dir: ${report.checkpoint_dir}`] : []),
          `  timeout_ms: ${report.environment.timeout_ms}`,
          `  latency_ms: min=${report.latency_ms.min} p50=${report.latency_ms.p50} p95=${report.latency_ms.p95} max=${report.latency_ms.max}`,
          `  rss_mb: start=${report.memory_rss_mb.start} peak=${report.memory_rss_mb.peak} end=${report.memory_rss_mb.end}`,
          `  thinking_blocks_observed: ${report.thinking_blocks_observed} (stripped: ${report.thinking_blocks_stripped})`,
          `  observer_violations: ${report.observer_violations}`,
          `  base_map_immutable: ${report.base_map_immutable}`,
          ...report.open_questions.map((oq) => `  open_question: ${oq}`),
          ...report.caveats.map((c) => `  caveat: ${c}`),
          '',
        ].join('\n'),
      );
    }
    if (report.status !== 'PASS') {
      process.exit(1);
    }
    return;
  }

  if (parsed.command === 'import') {
    const source = parsed.valueFlags.get('--source');
    if (!source) {
      throw new ZyloDevError('MISSING_FLAG', 'Missing required --source <file-or-dir> argument');
    }
    const dryRun = parsed.boolFlags.has('--dry-run');
    const dir = parsed.valueFlags.get('--dir');
    if (!dryRun && !dir) {
      throw new ZyloDevError('MISSING_FLAG', 'Missing required --dir <world-dir> argument (or pass --dry-run)');
    }
    const formatRaw = parsed.valueFlags.get('--format') ?? 'auto';
    if (formatRaw !== 'auto' && !IMPORT_FORMATS.includes(formatRaw as (typeof IMPORT_FORMATS)[number])) {
      throw new ZyloDevError(
        'INVALID_FORMAT',
        `Invalid --format "${formatRaw}". Expected one of: auto, ${IMPORT_FORMATS.join(', ')}`,
      );
    }
    const presetRaw = parsed.valueFlags.get('--preset');
    if (presetRaw !== undefined && !ZYLO_STAGES.includes(presetRaw as ZyloStage)) {
      throw new ZyloDevError(
        'INVALID_PRESET',
        `Invalid --preset "${presetRaw}". Expected one of: ${ZYLO_STAGES.join(', ')}`,
      );
    }
    const gravityRaw = parsed.valueFlags.get('--gravity');
    if (gravityRaw !== undefined && !ZYLO_GRAVITIES.includes(gravityRaw as ZyloGravity)) {
      throw new ZyloDevError(
        'INVALID_GRAVITY',
        `Invalid --gravity "${gravityRaw}". Expected one of: ${ZYLO_GRAVITIES.join(', ')}`,
      );
    }
    const title = parsed.valueFlags.get('--title');
    const reportPath = parsed.valueFlags.get('--report');
    const force = parsed.boolFlags.has('--force');

    const result = await importWorld({
      source,
      ...(dir !== undefined ? { dir } : {}),
      format: formatRaw as ImportFormatSelection,
      ...(presetRaw !== undefined ? { preset: presetRaw as ZyloStage } : {}),
      ...(gravityRaw !== undefined ? { gravity: gravityRaw as ZyloGravity } : {}),
      ...(title !== undefined ? { title } : {}),
      ...(reportPath !== undefined ? { reportPath } : {}),
      force,
      dryRun,
    });

    process.stdout.write(`${JSON.stringify(formatImportJsonSummary(result), null, 2)}\n`);
    return;
  }

  const dir = parsed.valueFlags.get('--dir');
  if (!dir) {
    throw new ZyloDevError('MISSING_FLAG', 'Missing required --dir <world-dir> argument');
  }

  if (parsed.command === 'init') {
    const presetRaw = parsed.valueFlags.get('--preset');
    if (!presetRaw) {
      throw new ZyloDevError(
        'MISSING_FLAG',
        `Missing required --preset <${ZYLO_STAGES.join('|')}> argument`,
      );
    }
    if (!ZYLO_STAGES.includes(presetRaw as ZyloStage)) {
      throw new ZyloDevError(
        'INVALID_PRESET',
        `Invalid --preset "${presetRaw}". Expected one of: ${ZYLO_STAGES.join(', ')}`,
      );
    }
    const gravityRaw = parsed.valueFlags.get('--gravity');
    if (gravityRaw !== undefined && !ZYLO_GRAVITIES.includes(gravityRaw as ZyloGravity)) {
      throw new ZyloDevError(
        'INVALID_GRAVITY',
        `Invalid --gravity "${gravityRaw}". Expected one of: ${ZYLO_GRAVITIES.join(', ')}`,
      );
    }
    const title = parsed.valueFlags.get('--title');
    const force = parsed.boolFlags.has('--force');

    const result = await initWorld({
      dir,
      preset: presetRaw as ZyloStage,
      ...(gravityRaw !== undefined ? { gravity: gravityRaw as ZyloGravity } : {}),
      ...(title !== undefined ? { title } : {}),
      force,
    });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }

  const strict = parsed.boolFlags.has('--strict');
  const jsonOutput = parsed.boolFlags.has('--json');
  const report = await checkWorld(dir, { strict });

  if (jsonOutput) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else if (report.ok) {
    process.stdout.write(formatCheckText(report));
  } else {
    process.stderr.write(`${JSON.stringify(report, null, 2)}\n`);
  }

  if (!report.ok) {
    process.exit(1);
  }
}

main().catch((err: unknown) => {
  const code = err instanceof ZyloDevError ? err.code : 'ERROR';
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`${JSON.stringify({ ok: false, code, error: message })}\n`);
  process.exit(1);
});
