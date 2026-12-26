import { createHash } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import * as fs from 'node:fs/promises';
import {
  PcmStoreError,
  type BaseMapNode,
  type BaseMapNodeKind,
  type JsonObject,
  type JsonValue,
  type ZyloGuardrailPov,
  type ZyloSourceAdherence,
  type ZyloSourceOrigin,
} from 'zylo-core';
import { ZyloDevError } from './init.js';
import { MAX_STORE_FILE_BYTES, isEloop, readUtf8RegularFileNoFollow } from './node-fs.js';
import { FORBIDDEN_KEYS, isPlainObject, scanJsonSafety } from './renderer.js';

export const IMPORT_PROVENANCE_SCHEMA_VERSION = '1.0.0' as const;

export const IMPORT_FORMATS = ['st-card', 'lorebook', 'perchance', 'markdown'] as const;
export type ImportFormat = (typeof IMPORT_FORMATS)[number];
export type ImportFormatSelection = ImportFormat | 'auto';

/**
 * Shared hard safety and resource limits enforced across all `ac_2` importers.
 * Documented in `zylo-dev/IMPORTER_LIMITS.md` and empirically verified by tests.
 */
export const MAX_IMPORT_FILE_BYTES = MAX_STORE_FILE_BYTES; // 16 MiB per file
export const MAX_IMPORT_TOTAL_BYTES = 64 * 1024 * 1024; // 64 MiB cumulative across multi-file dumps
export const MAX_PNG_DECOMPRESSED_BYTES = 16 * 1024 * 1024; // 16 MiB per chunk and cumulative
export const MAX_PNG_CHUNKS = 10_000;
export const MAX_MARKDOWN_FILES = 500;
export const MAX_MARKDOWN_DEPTH = 10;
export const MAX_IMPORT_NODES = 5_000;
export const MAX_BASE_MAP_VALUE_DEPTH = 24;
export const MAX_IMPORT_JSON_DEPTH = 32;

const utf8FatalDecoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export interface SourceFileRecord {
  readonly path: string;
  readonly bytes: number;
  readonly sha256: string;
}

export interface PreservedFieldRecord {
  readonly field: string;
  readonly stored_at: string;
  readonly reason: string;
}

export interface UnsupportedFieldRecord {
  readonly field: string;
  readonly reason: string;
  readonly preserved_at: string | null;
}

export interface ImportWarning {
  readonly code: string;
  readonly path: string;
  readonly message: string;
}

export interface IgnoredChunkRecord {
  readonly chunk_type: string;
  readonly keyword: string;
  readonly reason: string;
  readonly bytes: number;
  readonly sha256: string;
}

export interface ManifestMappingSummary {
  readonly origin: ZyloSourceOrigin;
  readonly adherence: ZyloSourceAdherence;
  readonly pov: ZyloGuardrailPov;
  readonly forbid_god_modding: boolean;
  readonly max_active_npcs_per_turn: number;
  readonly reasoning: readonly string[];
}

export interface ImportProvenanceReport {
  readonly schema_version: typeof IMPORT_PROVENANCE_SCHEMA_VERSION;
  readonly source_format: ImportFormat;
  readonly source_subformat: string;
  readonly source_path: string;
  readonly source_files: readonly SourceFileRecord[];
  readonly imported_at: string;
  readonly base_map_id: string;
  readonly manifest_id: string;
  readonly node_counts: {
    readonly total: number;
    readonly character: number;
    readonly location: number;
    readonly world_fact: number;
    readonly event: number;
  };
  readonly manifest_mapping: ManifestMappingSummary;
  readonly mapped_fields: readonly string[];
  readonly preserved_raw_fields: readonly PreservedFieldRecord[];
  readonly unsupported_fields: readonly UnsupportedFieldRecord[];
  readonly warnings: readonly ImportWarning[];
  readonly ignored_or_overridden_chunks: readonly IgnoredChunkRecord[];
  readonly raw_preserved_count: number;
}

export interface MappedImportPayload {
  readonly format: ImportFormat;
  readonly subformat: string;
  readonly suggestedTitle: string;
  readonly suggestedOrigin: ZyloSourceOrigin;
  readonly suggestedAdherence: ZyloSourceAdherence;
  readonly suggestedPreset: 'single_character' | 'immersive_world';
  readonly suggestedMaxActiveNpcs: number;
  readonly reasoning: readonly string[];
  readonly nodes: Record<string, BaseMapNode>;
  readonly sourceFiles: readonly SourceFileRecord[];
  readonly mappedFields: readonly string[];
  readonly preservedRawFields: readonly PreservedFieldRecord[];
  readonly unsupportedFields: readonly UnsupportedFieldRecord[];
  readonly warnings: readonly ImportWarning[];
  readonly ignoredOrOverriddenChunks: readonly IgnoredChunkRecord[];
}

export function sha256Hex(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

export function decodeUtf8Fatal(buf: Buffer, label: string): string {
  try {
    return utf8FatalDecoder.decode(buf);
  } catch {
    throw new ZyloDevError('INVALID_UTF8', `"${label}" contains invalid UTF-8 bytes`);
  }
}

export function isControlOnlyOrInvalidPath(p: string): boolean {
  return typeof p !== 'string' || p.trim().length === 0 || p.includes('\0') || /[\x00-\x1F\x7F]/.test(p);
}

/**
 * Reads a regular binary file without following symlinks (`O_NOFOLLOW`) or
 * blocking on FIFOs (`O_NONBLOCK`), strictly enforcing `maxBytes`.
 */
export async function readBinaryRegularFileNoFollow(
  absPath: string,
  label: string,
  maxBytes: number = MAX_IMPORT_FILE_BYTES,
): Promise<Buffer> {
  const preStat = await fs.lstat(absPath);
  if (preStat.isSymbolicLink()) {
    throw new ZyloDevError('SYMLINK_REJECTED', `Symlink rejected at "${label}"`);
  }
  if (!preStat.isFile()) {
    throw new ZyloDevError('INVALID_ENTRY_TYPE', `Expected regular file at "${label}"`);
  }
  if (preStat.size > maxBytes) {
    throw new ZyloDevError(
      'FILE_TOO_LARGE',
      `File "${label}" (${preStat.size} bytes) exceeds limit of ${maxBytes} bytes`,
    );
  }

  const flags =
    fsConstants.O_RDONLY |
    (typeof fsConstants.O_NOFOLLOW === 'number' ? fsConstants.O_NOFOLLOW : 0) |
    (typeof fsConstants.O_NONBLOCK === 'number' ? fsConstants.O_NONBLOCK : 0);

  let handle: fs.FileHandle;
  try {
    handle = await fs.open(absPath, flags);
  } catch (err) {
    if (isEloop(err)) {
      throw new ZyloDevError('SYMLINK_REJECTED', `Symlink rejected while opening "${label}"`);
    }
    if (err instanceof PcmStoreError) {
      throw new ZyloDevError(err.code, err.message);
    }
    throw err;
  }

  try {
    const stat = await handle.stat();
    if (!stat.isFile()) {
      throw new ZyloDevError('INVALID_ENTRY_TYPE', `Expected regular file at "${label}"`);
    }
    if (stat.size > maxBytes) {
      throw new ZyloDevError(
        'FILE_TOO_LARGE',
        `File "${label}" (${stat.size} bytes) exceeds limit of ${maxBytes} bytes`,
      );
    }

    const chunks: Buffer[] = [];
    let total = 0;
    const buf = Buffer.allocUnsafe(Math.min(Math.max(stat.size, 1), 65_536));
    while (true) {
      const { bytesRead } = await handle.read(buf, 0, buf.length, null);
      if (bytesRead === 0) break;
      total += bytesRead;
      if (total > maxBytes) {
        throw new ZyloDevError(
          'FILE_TOO_LARGE',
          `File "${label}" exceeded limit of ${maxBytes} bytes while reading`,
        );
      }
      chunks.push(Buffer.from(buf.subarray(0, bytesRead)));
    }
    return Buffer.concat(chunks, total);
  } finally {
    await handle.close().catch(() => undefined);
  }
}

/**
 * Reads a regular UTF-8 text file via `node-fs` (`O_NOFOLLOW | O_NONBLOCK`, fatal
 * UTF-8 with `ignoreBOM: true`, byte cap) and maps any `PcmStoreError` into a
 * typed `ZyloDevError` so CLI error envelopes never fall back to generic `ERROR`.
 */
export async function readImportTextFileNoFollow(
  absPath: string,
  label: string,
  maxBytes: number = MAX_IMPORT_FILE_BYTES,
): Promise<string> {
  try {
    return await readUtf8RegularFileNoFollow(absPath, label, maxBytes);
  } catch (err) {
    if (err instanceof PcmStoreError) {
      const code = err.code === 'INVALID_INPUT' ? 'INVALID_ENTRY_TYPE' : err.code;
      throw new ZyloDevError(code, err.message);
    }
    throw err;
  }
}

/**
 * Strictly parses JSON while rejecting leading UTF-8 BOM, malformed syntax,
 * overflowing numbers (`1e309` -> `Infinity`), circular refs, forbidden
 * prototype-pollution keys, and nesting deeper than `MAX_IMPORT_JSON_DEPTH`.
 */
export function parseStrictImportJson(raw: string, label: string): unknown {
  if (raw.charCodeAt(0) === 0xfeff) {
    throw new ZyloDevError('INVALID_JSON', `Unexpected UTF-8 BOM in "${label}"`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    throw new ZyloDevError('INVALID_JSON', `Malformed JSON in "${label}"`);
  }
  const issues: { path: string; code: string; message: string }[] = [];
  scanJsonSafety(parsed, label, issues);
  if (issues.length > 0) {
    const first = issues[0]!;
    throw new ZyloDevError(first.code, `${first.path}: ${first.message}`);
  }
  return parsed;
}

/**
 * Deterministic ASCII-safe identifier segment resistant to prototype-pollution
 * keywords, path/target-path illegal chars, control chars, and non-ASCII loss.
 */
export function slugifySafeSegment(raw: string, fallback: string, maxLen = 52): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  let base = cleaned.length > 0 ? cleaned : fallback;
  if (FORBIDDEN_KEYS.has(base)) {
    base = `k_${base}`;
  }
  const needsHash =
    cleaned.length === 0 ||
    cleaned.length > maxLen ||
    raw.toLowerCase().trim() !== cleaned.replace(/_/g, ' ');
  if (base.length > maxLen) {
    base = base.slice(0, maxLen).replace(/_+$/g, '');
  }
  if (!base || FORBIDDEN_KEYS.has(base)) {
    base = fallback;
  }
  if (needsHash && cleaned.length === 0) {
    return `${base}_${sha256Hex(raw).slice(0, 8)}`;
  }
  if (cleaned.length > maxLen) {
    return `${base}_${sha256Hex(raw).slice(0, 8)}`;
  }
  return base;
}

/**
 * Sanitizes a display title so `createBaseMap` always receives a non-empty
 * string while preserving original raw strings inside `node.data` when needed.
 */
export function normalizeNodeTitle(raw: string, fallback: string): { title: string; modified: boolean } {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { title: fallback, modified: true };
  }
  if (trimmed.length > 200) {
    return { title: `${trimmed.slice(0, 197)}...`, modified: true };
  }
  return { title: trimmed, modified: trimmed !== raw };
}

/**
 * Measures maximum JSON container nesting depth from `value`.
 */
export function measureJsonDepth(value: unknown, current = 0): number {
  if (value === null || typeof value !== 'object') return current;
  let max = current;
  if (Array.isArray(value)) {
    for (const item of value) {
      const d = measureJsonDepth(item, current + 1);
      if (d > max) max = d;
    }
    return max;
  }
  if (isPlainObject(value)) {
    for (const key of Object.keys(value)) {
      const d = measureJsonDepth(value[key], current + 1);
      if (d > max) max = d;
    }
  }
  return max;
}

/**
 * Ensures any preserved raw value fits safely within `checkWorld`'s
 * `MAX_JSON_DEPTH = 32` once nested inside `base_map.json` (`nodes.<id>.data.<field>`).
 * Overly deep values are wrapped verbatim as a JSON string rather than dropped.
 */
export function prepareValueForBaseMap(
  value: unknown,
  fieldPath: string,
  warnings: ImportWarning[],
  maxDepth: number = MAX_BASE_MAP_VALUE_DEPTH,
): JsonValue {
  if (value === undefined) return null;
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new ZyloDevError('INVALID_NUMBER', `Non-finite number at "${fieldPath}"`);
    }
    return value;
  }
  if (measureJsonDepth(value) > maxDepth) {
    warnings.push({
      code: 'DEEP_FIELD_WRAPPED',
      path: fieldPath,
      message: `Field exceeded BaseMap safe nesting depth (${maxDepth}); preserved verbatim as JSON string`,
    });
    return {
      __zylo_encoding: 'json_string',
      reason: 'exceeds_basemap_depth_limit',
      json: JSON.stringify(value),
    };
  }
  if (Array.isArray(value)) {
    return value.map((item, i) => prepareValueForBaseMap(item, `${fieldPath}[${i}]`, warnings, maxDepth - 1));
  }
  if (isPlainObject(value)) {
    const out: Record<string, JsonValue> = {};
    for (const key of Object.keys(value)) {
      if (FORBIDDEN_KEYS.has(key)) {
        throw new ZyloDevError('FORBIDDEN_KEY', `Forbidden key "${key}" at "${fieldPath}.${key}"`);
      }
      out[key] = prepareValueForBaseMap(value[key], `${fieldPath}.${key}`, warnings, maxDepth - 1);
    }
    return out;
  }
  throw new ZyloDevError('INVALID_TYPE', `Unsupported non-JSON value at "${fieldPath}"`);
}

export function sanitizeBaseMapTags(
  rawTags: unknown,
  fieldPath: string,
  warnings: ImportWarning[],
): { tags: string[]; rawPreserved: boolean } {
  if (rawTags === undefined || rawTags === null) {
    return { tags: [], rawPreserved: false };
  }
  if (!Array.isArray(rawTags)) {
    warnings.push({
      code: 'INVALID_TAGS_PRESERVED',
      path: fieldPath,
      message: 'tags field was not an array; preserved verbatim in node data',
    });
    return { tags: [], rawPreserved: true };
  }
  const seen = new Set<string>();
  const clean: string[] = [];
  let droppedOrModified = false;
  for (let i = 0; i < rawTags.length; i++) {
    const item = rawTags[i];
    if (typeof item !== 'string') {
      droppedOrModified = true;
      continue;
    }
    const trimmed = item.trim();
    if (trimmed.length === 0) {
      droppedOrModified = true;
      continue;
    }
    if (seen.has(trimmed)) {
      droppedOrModified = true;
      continue;
    }
    seen.add(trimmed);
    clean.push(trimmed);
  }
  if (droppedOrModified) {
    warnings.push({
      code: 'TAGS_NORMALIZED',
      path: fieldPath,
      message: 'Empty, non-string, or duplicate tags were removed from node.tags and preserved in node.data.raw_tags',
    });
  }
  return { tags: clean, rawPreserved: droppedOrModified };
}

const KIND_BUCKET: Readonly<Record<BaseMapNodeKind, string>> = {
  character: 'characters',
  location: 'locations',
  world_fact: 'world_facts',
  event: 'events',
};

const NODE_PREFIX: Readonly<Record<BaseMapNodeKind, string>> = {
  character: 'char',
  location: 'loc',
  world_fact: 'fact',
  event: 'evt',
};

/**
 * Deterministic collision-free registry for `BaseMap` nodes.
 * Guarantees unique `node_id`s, unique 2-segment `target_path`s (preventing
 * exact and hierarchical prefix collisions), and `MAX_IMPORT_NODES` bounds.
 */
export class ImportNodeRegistry {
  readonly nodes: Record<string, BaseMapNode> = {};
  private readonly usedIds = new Set<string>();
  private readonly usedPaths = new Set<string>();
  private count = 0;

  addNode(params: {
    readonly kind: BaseMapNodeKind;
    readonly preferredSlug: string;
    readonly fallbackSlug: string;
    readonly title: string;
    readonly structural: boolean;
    readonly data: JsonObject;
    readonly tags?: readonly string[];
    readonly warnings: ImportWarning[];
    readonly sourcePath: string;
  }): BaseMapNode {
    if (this.count >= MAX_IMPORT_NODES) {
      throw new ZyloDevError(
        'TOO_MANY_NODES',
        `Imported world exceeds max node limit of ${MAX_IMPORT_NODES}`,
      );
    }

    const baseSlug = slugifySafeSegment(params.preferredSlug, params.fallbackSlug);
    const bucket = KIND_BUCKET[params.kind];
    const prefix = NODE_PREFIX[params.kind];

    let suffix = '';
    let counter = 1;
    let nodeId = `${prefix}_${baseSlug}`;
    let targetPath = `${bucket}.${baseSlug}`;
    while (this.usedIds.has(nodeId) || this.usedPaths.has(targetPath)) {
      counter += 1;
      suffix = `_${counter}`;
      nodeId = `${prefix}_${baseSlug}${suffix}`;
      targetPath = `${bucket}.${baseSlug}${suffix}`;
    }

    if (counter > 1) {
      params.warnings.push({
        code: 'NODE_ID_DISAMBIGUATED',
        path: params.sourcePath,
        message: `Duplicate slug "${baseSlug}" disambiguated to "${targetPath}"`,
      });
    }

    const { title, modified } = normalizeNodeTitle(params.title, params.fallbackSlug);
    if (modified && params.title.trim().length === 0) {
      params.warnings.push({
        code: 'EMPTY_TITLE_FALLBACK',
        path: params.sourcePath,
        message: `Empty title fell back to "${title}"`,
      });
    }

    const data: Record<string, JsonValue> = { ...params.data };
    if (modified && params.title.length > 0 && !('raw_title' in data)) {
      data['raw_title'] = params.title;
    }

    const node: BaseMapNode = {
      node_id: nodeId,
      kind: params.kind,
      target_path: targetPath,
      title,
      structural: params.structural,
      data,
      ...(params.tags && params.tags.length > 0 ? { tags: [...params.tags] } : {}),
    };

    this.nodes[nodeId] = node;
    this.usedIds.add(nodeId);
    this.usedPaths.add(targetPath);
    this.count += 1;
    return node;
  }

  get total(): number {
    return this.count;
  }
}

export function asciiCompare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function collectUnknownKeys(
  obj: Record<string, unknown>,
  known: ReadonlySet<string>,
  basePath: string,
  storedAt: string,
  preservedRawFields: PreservedFieldRecord[],
  warnings: ImportWarning[],
): Record<string, JsonValue> | null {
  const extras: Record<string, JsonValue> = {};
  let found = false;
  for (const key of Object.keys(obj).sort(asciiCompare)) {
    if (FORBIDDEN_KEYS.has(key)) {
      throw new ZyloDevError('FORBIDDEN_KEY', `Forbidden key "${key}" at "${basePath}.${key}"`);
    }
    if (!known.has(key)) {
      found = true;
      const fieldPath = basePath ? `${basePath}.${key}` : key;
      extras[key] = prepareValueForBaseMap(obj[key], fieldPath, warnings);
      preservedRawFields.push({
        field: fieldPath,
        stored_at: storedAt,
        reason: 'unmapped_source_field_preserved',
      });
    }
  }
  return found ? extras : null;
}

export function countNodesByKind(nodes: Readonly<Record<string, BaseMapNode>>): {
  total: number;
  character: number;
  location: number;
  world_fact: number;
  event: number;
} {
  let character = 0;
  let location = 0;
  let world_fact = 0;
  let event = 0;
  for (const node of Object.values(nodes)) {
    if (node.kind === 'character') character += 1;
    else if (node.kind === 'location') location += 1;
    else if (node.kind === 'world_fact') world_fact += 1;
    else if (node.kind === 'event') event += 1;
  }
  return { total: character + location + world_fact + event, character, location, world_fact, event };
}

export function hasPotentialDynamicMarkup(text: string): boolean {
  return /<script\b/i.test(text) || /\{\{[^}]+\}\}/.test(text) || /\{[^{}|\n]+\|[^{}\n]+\}/.test(text);
}

/**
 * Strict base64 decoder rejecting unexpected characters and invalid padding/lengths.
 */
export function decodeBase64Strict(raw: string, label: string): Buffer {
  const compact = raw.replace(/[ \t\r\n]+/g, '');
  if (compact.length === 0) {
    throw new ZyloDevError('INVALID_BASE64', `Empty base64 payload in "${label}"`);
  }
  if (compact.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(compact)) {
    throw new ZyloDevError('INVALID_BASE64', `Malformed base64 payload in "${label}"`);
  }
  // Reject non-canonical trailing '=' placement already ruled out by regex above;
  // also ensure no data follows '=' and padding length matches remainder.
  const decoded = Buffer.from(compact, 'base64');
  if (decoded.length === 0) {
    throw new ZyloDevError('INVALID_BASE64', `Base64 payload in "${label}" decoded to zero bytes`);
  }
  return decoded;
}

export function asStringOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}
