#!/usr/bin/env node
import { ZYLO_GRAVITIES, ZYLO_STAGES, type ZyloGravity, type ZyloStage } from 'zylo-core';
import { checkWorld, type WorldCheckReport } from './check.js';
import { importWorld, type ImportWorldResult } from './import.js';
import { IMPORT_FORMATS, type ImportFormatSelection } from './import-common.js';
import { ZyloDevError, initWorld } from './init.js';

interface ParsedArgs {
  readonly command: string;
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
]);
const BOOL_FLAGS = new Set(['--force', '--strict', '--json', '--dry-run']);

const INIT_VALUE_FLAGS = new Set(['--dir', '--preset', '--gravity', '--title']);
const INIT_BOOL_FLAGS = new Set(['--force', '--json']);
const CHECK_VALUE_FLAGS = new Set(['--dir']);
const CHECK_BOOL_FLAGS = new Set(['--strict', '--json']);
const IMPORT_VALUE_FLAGS = new Set(['--source', '--dir', '--format', '--preset', '--gravity', '--title', '--report']);
const IMPORT_BOOL_FLAGS = new Set(['--force', '--dry-run', '--json']);

function parseCliArgs(argv: readonly string[]): ParsedArgs {
  if (argv.length === 0) {
    throw new ZyloDevError('INVALID_ARGS', 'Missing command. Expected: init | check | import (or --help)');
  }
  const command = argv[0]!;
  if (command === '--help' || command === '-h') {
    return { command: 'help', valueFlags: new Map(), boolFlags: new Set() };
  }
  if (command !== 'init' && command !== 'check' && command !== 'import') {
    throw new ZyloDevError('UNKNOWN_COMMAND', `Unknown command "${command}". Expected: init | check | import`);
  }

  const allowedValues =
    command === 'init'
      ? INIT_VALUE_FLAGS
      : command === 'check'
        ? CHECK_VALUE_FLAGS
        : IMPORT_VALUE_FLAGS;
  const allowedBools =
    command === 'init'
      ? INIT_BOOL_FLAGS
      : command === 'check'
        ? CHECK_BOOL_FLAGS
        : IMPORT_BOOL_FLAGS;

  const valueFlags = new Map<string, string>();
  const boolFlags = new Set<string>();

  for (let i = 1; i < argv.length; i++) {
    const token = argv[i]!;
    if (token === '--help' || token === '-h') {
      return { command: 'help', valueFlags: new Map(), boolFlags: new Set() };
    }
    if (!token.startsWith('-')) {
      throw new ZyloDevError('UNEXPECTED_ARG', `Unexpected positional argument "${token}"`);
    }
    if (BOOL_FLAGS.has(token)) {
      if (!allowedBools.has(token)) {
        throw new ZyloDevError('INVALID_FLAG', `Flag "${token}" is not supported by "${command}"`);
      }
      if (boolFlags.has(token)) {
        throw new ZyloDevError('DUPLICATE_FLAG', `Duplicate flag "${token}"`);
      }
      boolFlags.add(token);
      continue;
    }
    if (VALUE_FLAGS.has(token)) {
      if (!allowedValues.has(token)) {
        throw new ZyloDevError('INVALID_FLAG', `Flag "${token}" is not supported by "${command}"`);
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
    throw new ZyloDevError('UNKNOWN_FLAG', `Unknown flag "${token}" for command "${command}"`);
  }

  return { command, valueFlags, boolFlags };
}

function formatHelp(): string {
  return [
    'zylo-dev — Workshop CLI for Zylo local world folders',
    '',
    'Usage:',
    '  zylo-dev init --dir <world-dir> --preset <single_character|sandbox|immersive_world|episode_mode> [--gravity <freefall|balanced|deep_immersive>] [--title <name>] [--force] [--json]',
    '  zylo-dev check --dir <world-dir> [--strict] [--json]',
    '  zylo-dev import --source <file-or-dir> [--dir <world-dir>] [--format <auto|st-card|lorebook|perchance|markdown>] [--preset <stage>] [--gravity <gravity>] [--title <name>] [--report <path>] [--dry-run] [--force] [--json]',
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

async function main(): Promise<void> {
  const parsed = parseCliArgs(process.argv.slice(2));

  if (parsed.command === 'help') {
    process.stdout.write(formatHelp());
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
