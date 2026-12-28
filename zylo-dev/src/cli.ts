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
import { REPLAY_MAX_DELAY_MS, replayAdapterEvents, type ReplayResult } from './replay.js';

interface ParsedArgs {
  readonly command: string;
  readonly subcommand?: string;
  readonly valueFlags: Map<string, string>;
  readonly boolFlags: Set<string>;
}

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
]);
const BOOL_FLAGS = new Set([
  '--force',
  '--strict',
  '--json',
  '--dry-run',
  '--silent',
  '--no-fallback',
  '--preview-text',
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

function parseCliArgs(argv: readonly string[]): ParsedArgs {
  if (argv.length === 0) {
    throw new ZyloDevError(
      'INVALID_ARGS',
      'Missing command. Expected: init | check | import | adapter (or --help)',
    );
  }
  const command = argv[0]!;
  if (command === '--help' || command === '-h') {
    return { command: 'help', valueFlags: new Map(), boolFlags: new Set() };
  }
  if (command !== 'init' && command !== 'check' && command !== 'import' && command !== 'adapter') {
    throw new ZyloDevError(
      'UNKNOWN_COMMAND',
      `Unknown command "${command}". Expected: init | check | import | adapter`,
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
    '',
    'Output semantics:',
    '  --json    Emit strictly valid JSON on stdout (compact when combined with --silent).',
    '  --silent  Suppress stdout on success (exit 0). Intended for Tauri button launches.',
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
