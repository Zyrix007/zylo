import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import {
  FileSystemPcmStore,
  GRAVITY_DEFAULTS,
  RULESET_PRESETS,
  ZYLO_GRAVITIES,
  ZYLO_STAGES,
  createBaseMap,
  resolveRulesetManifest,
  type BaseMap,
  type ZyloGravity,
  type ZyloRulesetManifest,
  type ZyloStage,
} from 'zylo-core';
import {
  IMPORT_FORMATS,
  IMPORT_PROVENANCE_SCHEMA_VERSION,
  MAX_IMPORT_FILE_BYTES,
  countNodesByKind,
  isControlOnlyOrInvalidPath,
  parseStrictImportJson,
  readBinaryRegularFileNoFollow,
  readImportTextFileNoFollow,
  sha256Hex,
  slugifySafeSegment,
  type ImportFormat,
  type ImportFormatSelection,
  type ImportProvenanceReport,
  type MappedImportPayload,
} from './import-common.js';
import { importCharacterCard, looksLikeCharacterCardObject } from './import-card.js';
import { importLorebookJson, looksLikeLorebookObject } from './import-lorebook.js';
import { importMarkdownSource } from './import-markdown.js';
import { importPerchanceJson, importPerchanceTxt, looksLikePerchanceObject } from './import-perchance.js';
import { isPngBuffer, extractPngCharacterCardData } from './import-png.js';
import {
  WORLD_FILES,
  ZyloDevError,
  assertNoSymlinkAt,
  isUnsafeForceSystemDir,
  resetExistingWorldUnderLock,
  writeAtomicDirect,
} from './init.js';
import { MAX_STORE_FILE_BYTES, createNodeFsAdapter } from './node-fs.js';

export const IMPORT_REPORT_FILE = 'import_report.json' as const;

export interface ImportWorldOptions {
  readonly source: string;
  readonly dir?: string;
  readonly format?: ImportFormatSelection;
  readonly preset?: ZyloStage;
  readonly gravity?: ZyloGravity;
  readonly title?: string;
  readonly reportPath?: string;
  readonly force?: boolean;
  readonly dryRun?: boolean;
  readonly now?: () => string;
}

export interface ImportWorldResult {
  readonly ok: true;
  readonly dry_run: boolean;
  readonly root_dir: string | null;
  readonly report_path: string | null;
  readonly source_format: ImportFormat;
  readonly source_subformat: string;
  readonly manifest: ZyloRulesetManifest;
  readonly base_map: BaseMap;
  readonly provenance: ImportProvenanceReport;
  readonly created_files: readonly string[];
  readonly forced_reinit: boolean;
  readonly preserved_entries: readonly string[];
}

function serializeBoundedJson(value: unknown, label: string, maxBytes: number): { json: string; compacted: boolean } {
  const pretty = `${JSON.stringify(value, null, 2)}\n`;
  if (Buffer.byteLength(pretty, 'utf8') <= maxBytes) {
    return { json: pretty, compacted: false };
  }
  const compact = `${JSON.stringify(value)}\n`;
  if (Buffer.byteLength(compact, 'utf8') <= maxBytes) {
    return { json: compact, compacted: true };
  }
  throw new ZyloDevError(
    'BASE_MAP_TOO_LARGE',
    `Serialized "${label}" (${Buffer.byteLength(compact, 'utf8')} bytes) exceeds store limit of ${maxBytes} bytes`,
  );
}

async function detectAndParseSource(
  resolvedSource: string,
  requestedFormat: ImportFormatSelection,
): Promise<MappedImportPayload> {
  const stat = await fs.lstat(resolvedSource);
  if (stat.isSymbolicLink()) {
    throw new ZyloDevError('SYMLINK_REJECTED', `Symlink rejected at --source "${resolvedSource}"`);
  }

  const ext = path.extname(resolvedSource).toLowerCase();
  const baseName = path.basename(resolvedSource);

  // Directory sources are strictly Markdown/Wiki dumps.
  if (stat.isDirectory()) {
    if (requestedFormat !== 'auto' && requestedFormat !== 'markdown') {
      throw new ZyloDevError(
        'FORMAT_MISMATCH',
        `Directory source "${resolvedSource}" can only be imported as --format markdown (got "${requestedFormat}")`,
      );
    }
    return importMarkdownSource(resolvedSource);
  }

  if (!stat.isFile()) {
    throw new ZyloDevError('INVALID_ENTRY_TYPE', `Expected regular file or directory at --source "${resolvedSource}"`);
  }

  // Explicit markdown file.
  if (requestedFormat === 'markdown' || (requestedFormat === 'auto' && (ext === '.md' || ext === '.markdown'))) {
    return importMarkdownSource(resolvedSource);
  }

  // Explicit or magic-byte PNG character card.
  if (ext === '.png') {
    if (requestedFormat !== 'auto' && requestedFormat !== 'st-card') {
      throw new ZyloDevError(
        'FORMAT_MISMATCH',
        `PNG source "${baseName}" can only be imported as --format st-card (got "${requestedFormat}")`,
      );
    }
    const buf = await readBinaryRegularFileNoFollow(resolvedSource, baseName, MAX_IMPORT_FILE_BYTES);
    const pngInfo = extractPngCharacterCardData(buf, baseName);
    return importCharacterCard({
      parsedJson: pngInfo.parsedJson,
      sourceFiles: [{ path: baseName, bytes: buf.length, sha256: sha256Hex(buf) }],
      pngInfo,
    });
  }

  // For unknown extensions in auto mode (or explicit st-card), inspect magic bytes first.
  if (requestedFormat === 'st-card' || (requestedFormat === 'auto' && ext !== '.json' && ext !== '.txt')) {
    const buf = await readBinaryRegularFileNoFollow(resolvedSource, baseName, MAX_IMPORT_FILE_BYTES);
    if (isPngBuffer(buf)) {
      const pngInfo = extractPngCharacterCardData(buf, baseName);
      return importCharacterCard({
        parsedJson: pngInfo.parsedJson,
        sourceFiles: [{ path: baseName, bytes: buf.length, sha256: sha256Hex(buf) }],
        pngInfo,
      });
    }
    if (requestedFormat === 'auto') {
      throw new ZyloDevError(
        'UNSUPPORTED_FORMAT',
        `Cannot auto-detect format for "${baseName}". Supported: .png, .json, .txt, .md/.markdown, or directory of .md files.`,
      );
    }
    // Explicit st-card non-PNG -> parse as JSON.
    const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
    let text: string;
    try {
      text = decoder.decode(buf);
    } catch {
      throw new ZyloDevError('INVALID_UTF8', `"${baseName}" contains invalid UTF-8 bytes`);
    }
    const parsed = parseStrictImportJson(text, baseName);
    return importCharacterCard({
      parsedJson: parsed,
      sourceFiles: [{ path: baseName, bytes: buf.length, sha256: sha256Hex(buf) }],
    });
  }

  // Structured .txt (Perchance).
  if (ext === '.txt' || (requestedFormat === 'perchance' && ext !== '.json')) {
    if (requestedFormat !== 'auto' && requestedFormat !== 'perchance') {
      throw new ZyloDevError(
        'FORMAT_MISMATCH',
        `Text source "${baseName}" is only supported with --format perchance (got "${requestedFormat}")`,
      );
    }
    const rawText = await readImportTextFileNoFollow(resolvedSource, baseName, MAX_IMPORT_FILE_BYTES);
    return importPerchanceTxt(rawText, [
      { path: baseName, bytes: Buffer.byteLength(rawText, 'utf8'), sha256: sha256Hex(rawText) },
    ]);
  }

  // JSON sources: st-card, lorebook, or perchance.
  const rawText = await readImportTextFileNoFollow(resolvedSource, baseName, MAX_IMPORT_FILE_BYTES);
  const sourceFiles = [{ path: baseName, bytes: Buffer.byteLength(rawText, 'utf8'), sha256: sha256Hex(rawText) }];
  const parsed = parseStrictImportJson(rawText, baseName);

  let effectiveFormat: ImportFormat;
  if (requestedFormat === 'auto') {
    const isCard = looksLikeCharacterCardObject(parsed);
    const isLore = looksLikeLorebookObject(parsed);
    const isPerchance = looksLikePerchanceObject(parsed);
    const matches = [
      isCard ? 'st-card' : null,
      isLore ? 'lorebook' : null,
      isPerchance ? 'perchance' : null,
    ].filter((x): x is ImportFormat => x !== null);

    if (matches.length === 0) {
      throw new ZyloDevError(
        'AMBIGUOUS_FORMAT',
        `Could not auto-detect JSON format for "${baseName}". Pass --format st-card|lorebook|perchance explicitly.`,
      );
    }
    if (matches.length > 1) {
      // Unambiguous tie-break only for explicit V2/V3 spec card envelopes;
      // otherwise refuse to guess silently.
      if (
        isCard &&
        typeof parsed === 'object' &&
        parsed !== null &&
        ('spec' in parsed) &&
        ((parsed as Record<string, unknown>)['spec'] === 'chara_card_v2' ||
          (parsed as Record<string, unknown>)['spec'] === 'chara_card_v3')
      ) {
        effectiveFormat = 'st-card';
      } else {
        throw new ZyloDevError(
          'AMBIGUOUS_FORMAT',
          `JSON source "${baseName}" matches multiple formats (${matches.join(', ')}). Pass --format explicitly.`,
        );
      }
    } else {
      effectiveFormat = matches[0]!;
    }
  } else {
    effectiveFormat = requestedFormat;
  }

  switch (effectiveFormat) {
    case 'st-card':
      return importCharacterCard({ parsedJson: parsed, sourceFiles });
    case 'lorebook':
      return importLorebookJson(parsed, sourceFiles);
    case 'perchance':
      return importPerchanceJson(parsed, sourceFiles);
    case 'markdown':
      throw new ZyloDevError('FORMAT_MISMATCH', `JSON source "${baseName}" cannot be imported as markdown`);
  }
}

/**
 * Imports community worldbuilding formats cleanly into a validated Zylo world
 * (`manifest.json`, `base_map.json`, `import_report.json`, and `FileSystemPcmStore` layout)
 * with zero silent data loss and strict symlink/path/lock safety.
 */
export async function importWorld(options: ImportWorldOptions): Promise<ImportWorldResult> {
  if (!options || isControlOnlyOrInvalidPath(options.source)) {
    throw new ZyloDevError('INVALID_SOURCE', '--source must be a valid non-empty file or directory path');
  }
  const dryRun = options.dryRun === true;
  if (!dryRun && (typeof options.dir !== 'string' || isControlOnlyOrInvalidPath(options.dir))) {
    throw new ZyloDevError('INVALID_DIR', '--dir must be a valid non-empty directory path (or pass --dry-run)');
  }
  if (options.dir !== undefined && isControlOnlyOrInvalidPath(options.dir)) {
    throw new ZyloDevError('INVALID_DIR', '--dir must be a valid non-empty directory path');
  }
  const requestedFormat: ImportFormatSelection = options.format ?? 'auto';
  if (requestedFormat !== 'auto' && !IMPORT_FORMATS.includes(requestedFormat)) {
    throw new ZyloDevError(
      'INVALID_FORMAT',
      `Invalid --format "${String(requestedFormat)}". Expected one of: auto, ${IMPORT_FORMATS.join(', ')}`,
    );
  }
  if (options.preset !== undefined && !ZYLO_STAGES.includes(options.preset)) {
    throw new ZyloDevError(
      'INVALID_PRESET',
      `Invalid --preset "${String(options.preset)}". Expected one of: ${ZYLO_STAGES.join(', ')}`,
    );
  }
  if (options.gravity !== undefined && !ZYLO_GRAVITIES.includes(options.gravity)) {
    throw new ZyloDevError(
      'INVALID_GRAVITY',
      `Invalid --gravity "${String(options.gravity)}". Expected one of: ${ZYLO_GRAVITIES.join(', ')}`,
    );
  }
  if (options.reportPath !== undefined && isControlOnlyOrInvalidPath(options.reportPath)) {
    throw new ZyloDevError('INVALID_REPORT_PATH', '--report must be a valid non-empty file path');
  }

  const resolvedSource = path.resolve(options.source);
  const resolvedDir = options.dir !== undefined ? path.resolve(options.dir) : null;
  if (resolvedDir !== null && resolvedDir === path.parse(resolvedDir).root) {
    throw new ZyloDevError('INVALID_DIR', `Refusing to write into filesystem root "${resolvedDir}"`);
  }

  const resolvedExternalReport = options.reportPath !== undefined ? path.resolve(options.reportPath) : null;
  if (resolvedExternalReport !== null) {
    if (resolvedExternalReport === path.parse(resolvedExternalReport).root) {
      throw new ZyloDevError('INVALID_REPORT_PATH', 'Refusing to write report to filesystem root');
    }
    if (resolvedDir !== null) {
      for (const wf of [...WORLD_FILES, '.zylo_lock', 'renderer.json']) {
        if (resolvedExternalReport === path.join(resolvedDir, wf)) {
          throw new ZyloDevError(
            'INVALID_REPORT_PATH',
            `Refusing to overwrite core world file "${wf}" with --report`,
          );
        }
      }
    }
    if (!dryRun) {
      const parentDir = path.dirname(resolvedExternalReport);
      const parentKind = await assertNoSymlinkAt(parentDir, parentDir);
      if (parentKind === 'file') {
        throw new ZyloDevError('INVALID_REPORT_PATH', `Report parent path "${parentDir}" is a file`);
      }
      const repKind = await assertNoSymlinkAt(resolvedExternalReport, resolvedExternalReport);
      if (repKind === 'dir') {
        throw new ZyloDevError('INVALID_REPORT_PATH', `Report path "${resolvedExternalReport}" is a directory`);
      }
    }
  }

  // Fully read & parse source into memory BEFORE mutating any target directory.
  const payload = await detectAndParseSource(resolvedSource, requestedFormat);

  const rawTitle = options.title ?? payload.suggestedTitle;
  if (
    typeof rawTitle !== 'string' ||
    rawTitle.trim().length === 0 ||
    rawTitle.length > 200 ||
    /[\x00-\x1F\x7F]/.test(rawTitle)
  ) {
    throw new ZyloDevError(
      'INVALID_TITLE',
      '--title must be a non-empty string up to 200 printable characters',
    );
  }
  const title = rawTitle.trim();
  const slug = slugifySafeSegment(title, payload.format, 64);
  const createdAt = (options.now ?? (() => new Date().toISOString()))();

  const stage: ZyloStage = options.preset ?? payload.suggestedPreset;
  const presetObj = RULESET_PRESETS[stage];
  const adherence =
    options.gravity !== undefined
      ? GRAVITY_DEFAULTS[options.gravity].adherence
      : payload.suggestedAdherence;
  const reasoning = [...payload.reasoning];
  if (options.gravity !== undefined) {
    reasoning.push(
      `Explicit --gravity "${options.gravity}" overrode default adherence to "${adherence}".`,
    );
  }
  if (options.preset !== undefined) {
    reasoning.push(`Explicit --preset "${options.preset}" selected stage "${stage}".`);
  }

  const manifest: ZyloRulesetManifest = resolveRulesetManifest(presetObj, {
    id: `manifest_${slug}`,
    name: `${title} Ruleset`,
    ...(options.gravity !== undefined ? { gravity: options.gravity } : {}),
    source_and_depth: {
      origin: payload.suggestedOrigin,
      adherence,
    },
    narration_guardrails: {
      pov: presetObj.narration_guardrails.pov,
      forbid_god_modding: true,
      max_active_npcs_per_turn: payload.suggestedMaxActiveNpcs,
    },
  });

  const baseMap: BaseMap = createBaseMap({
    schema_version: '1.0.0',
    base_map_id: `bmap_${slug}_v1`,
    project_id: `proj_${slug}`,
    version: 1,
    title,
    created_at: createdAt,
    nodes: payload.nodes,
  });

  const warnings = [...payload.warnings];
  const serializedBaseMap = serializeBoundedJson(baseMap, 'base_map.json', MAX_STORE_FILE_BYTES);
  if (serializedBaseMap.compacted) {
    warnings.push({
      code: 'COMPACT_BASE_MAP_SERIALIZATION',
      path: 'base_map.json',
      message: `base_map.json exceeded ${MAX_STORE_FILE_BYTES} bytes when pretty-printed; wrote compact JSON to stay within store read cap`,
    });
  }

  const nodeCounts = countNodesByKind(baseMap.nodes);
  const provenance: ImportProvenanceReport = {
    schema_version: IMPORT_PROVENANCE_SCHEMA_VERSION,
    source_format: payload.format,
    source_subformat: payload.subformat,
    source_path: resolvedSource,
    source_files: payload.sourceFiles,
    imported_at: createdAt,
    base_map_id: baseMap.base_map_id,
    manifest_id: manifest.id ?? `manifest_${slug}`,
    node_counts: nodeCounts,
    manifest_mapping: {
      origin: manifest.source_and_depth.origin,
      adherence: manifest.source_and_depth.adherence,
      pov: manifest.narration_guardrails.pov,
      forbid_god_modding: manifest.narration_guardrails.forbid_god_modding,
      max_active_npcs_per_turn: manifest.narration_guardrails.max_active_npcs_per_turn,
      reasoning,
    },
    mapped_fields: payload.mappedFields,
    preserved_raw_fields: payload.preservedRawFields,
    unsupported_fields: payload.unsupportedFields,
    warnings,
    ignored_or_overridden_chunks: payload.ignoredOrOverriddenChunks,
    raw_preserved_count: payload.preservedRawFields.length,
  };

  const serializedReport = serializeBoundedJson(provenance, IMPORT_REPORT_FILE, MAX_STORE_FILE_BYTES);

  if (dryRun || resolvedDir === null) {
    return {
      ok: true,
      dry_run: true,
      root_dir: resolvedDir,
      report_path: null,
      source_format: payload.format,
      source_subformat: payload.subformat,
      manifest,
      base_map: baseMap,
      provenance,
      created_files: [],
      forced_reinit: false,
      preserved_entries: [],
    };
  }

  const rootKind = await assertNoSymlinkAt(resolvedDir, resolvedDir);
  if (rootKind === 'file') {
    throw new ZyloDevError('NOT_A_DIRECTORY', `Target path "${resolvedDir}" exists and is not a directory`);
  }

  const force = options.force === true;
  let preservedEntries: string[] = [];
  let replacedExisting = false;

  if (rootKind === 'dir' && (await fs.readdir(resolvedDir)).length > 0) {
    if (!force) {
      throw new ZyloDevError(
        'WORLD_DIR_NOT_EMPTY',
        `Target directory "${resolvedDir}" is not empty. Pass --force to replace Zylo world files safely.`,
      );
    }
    if (await isUnsafeForceSystemDir(resolvedDir)) {
      throw new ZyloDevError('INVALID_DIR', `Refusing --force on system directory "${resolvedDir}"`);
    }
    const resetRes = await resetExistingWorldUnderLock(resolvedDir, manifest, baseMap, {
      baseMapJson: serializedBaseMap.json,
      extraFiles: [{ fileName: IMPORT_REPORT_FILE, content: serializedReport.json }],
    });
    preservedEntries = resetRes.preservedEntries;
    replacedExisting = resetRes.replacedExisting;
  } else {
    if (rootKind === 'missing') {
      await fs.mkdir(resolvedDir, { recursive: true });
      await assertNoSymlinkAt(resolvedDir, resolvedDir);
    }
    const store = new FileSystemPcmStore({ fs: createNodeFsAdapter(resolvedDir) });
    await store.initLayout();
    await store.writeManifest(manifest);
    if (serializedBaseMap.compacted) {
      await writeAtomicDirect(path.join(resolvedDir, 'base_map.json'), serializedBaseMap.json);
    } else {
      await store.writeBaseMap(baseMap);
    }
    await writeAtomicDirect(path.join(resolvedDir, IMPORT_REPORT_FILE), serializedReport.json);
  }

  if (resolvedExternalReport !== null && resolvedExternalReport !== path.join(resolvedDir, IMPORT_REPORT_FILE)) {
    await fs.mkdir(path.dirname(resolvedExternalReport), { recursive: true });
    await assertNoSymlinkAt(resolvedExternalReport, resolvedExternalReport);
    await writeAtomicDirect(resolvedExternalReport, serializedReport.json);
  }

  return {
    ok: true,
    dry_run: false,
    root_dir: resolvedDir,
    report_path: resolvedExternalReport ?? path.join(resolvedDir, IMPORT_REPORT_FILE),
    source_format: payload.format,
    source_subformat: payload.subformat,
    manifest,
    base_map: baseMap,
    provenance,
    created_files: [
      'manifest.json',
      'base_map.json',
      IMPORT_REPORT_FILE,
      'current_report/',
      'memories/',
      'episodes/',
      'receipts.jsonl',
      '.zylo_idempotency.json',
    ],
    forced_reinit: replacedExisting,
    preserved_entries: preservedEntries,
  };
}
