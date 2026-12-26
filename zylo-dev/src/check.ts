import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import {
  FileSystemPcmStore,
  PCM_MEMORY_SCOPES,
  PCM_MEMORY_TYPES,
  PCM_PRIVACY_CLASSIFICATIONS,
  PcmStoreError,
  createBaseMap,
  mergeEffectiveWorldState,
  parseRulesetManifest,
  rehydrateCurrentReportFromPcm,
  verifyEpisodeClosePacket,
  type BaseMap,
  type PcmDecisionRecord,
  type ZyloRulesetManifest,
} from 'zylo-core';
import {
  createNodeFsAdapter,
  createReadOnlyFsAdapter,
  isEnoent,
  readUtf8RegularFileNoFollow,
} from './node-fs.js';
import { FORBIDDEN_KEYS, isPlainObject, scanJsonSafety, validateRendererConfig } from './renderer.js';

export type CheckSeverity = 'error' | 'warning';

export interface CheckIssue {
  readonly code: string;
  readonly severity: CheckSeverity;
  readonly path: string;
  readonly message: string;
}

export interface CheckWorldOptions {
  readonly strict?: boolean;
}

export interface WorldCheckReport {
  readonly ok: boolean;
  readonly root_dir: string;
  readonly strict: boolean;
  readonly manifest: {
    readonly valid: boolean;
    readonly stage: string | null;
    readonly gravity: string | null;
    readonly id: string | null;
  };
  readonly base_map: {
    readonly valid: boolean;
    readonly base_map_id: string | null;
    readonly version: number | null;
    readonly node_count: number;
  };
  readonly store: {
    readonly decisions_count: number;
    readonly memories_count: number;
    readonly active_memories_count: number;
    readonly archived_memories_count: number;
    readonly episodes_count: number;
    readonly receipts_count: number;
    readonly idempotency_entries_count: number;
    readonly rehydration_ok: boolean;
    readonly merge_ok: boolean;
    readonly divergence_count: number | null;
  };
  readonly lock: {
    readonly lock_present: boolean;
    readonly temp_files: readonly string[];
  };
  readonly renderer: {
    readonly present: boolean;
    readonly valid: boolean | null;
    readonly type: string | null;
  };
  readonly summary: {
    readonly error_count: number;
    readonly warning_count: number;
  };
  readonly issues: readonly CheckIssue[];
}

const SAFE_SEGMENT_REGEX = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
const VALID_OUTCOMES = new Set(['success', 'failure', 'conflict']);
const WORLD_DIRS = ['current_report', 'memories', 'episodes'] as const;
const LOCK_FILE = '.zylo_lock';
const FILE_MANIFEST = 'manifest.json';
const FILE_BASE_MAP = 'base_map.json';
const FILE_RECEIPTS = 'receipts.jsonl';
const FILE_IDEMPOTENCY = '.zylo_idempotency.json';
const FILE_RENDERER = 'renderer.json';

function isSafeStem(stem: string): boolean {
  return SAFE_SEGMENT_REGEX.test(stem) && !stem.includes('..') && !FORBIDDEN_KEYS.has(stem);
}

type EntryKind = 'missing' | 'file' | 'dir' | 'symlink' | 'other';

async function inspectEntry(fullPath: string): Promise<EntryKind> {
  try {
    const stat = await fs.lstat(fullPath);
    if (stat.isSymbolicLink()) return 'symlink';
    if (stat.isDirectory()) return 'dir';
    if (stat.isFile()) return 'file';
    return 'other';
  } catch (err) {
    if (isEnoent(err)) return 'missing';
    throw err;
  }
}

async function safeReadUtf8(
  absPath: string,
  relPath: string,
  issues: CheckIssue[],
  maxBytes?: number,
): Promise<string | null> {
  try {
    return await readUtf8RegularFileNoFollow(absPath, relPath, maxBytes);
  } catch (err) {
    if (err instanceof PcmStoreError) {
      const code =
        err.code === 'SYMLINK_REJECTED'
          ? 'SYMLINK_DETECTED'
          : err.code === 'INVALID_INPUT'
            ? 'INVALID_ENTRY_TYPE'
            : err.code;
      issues.push({ code, severity: 'error', path: relPath, message: err.message });
      return null;
    }
    issues.push({
      code: 'READ_ERROR',
      severity: 'error',
      path: relPath,
      message: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

function parseStrictJson(
  raw: string,
  relPath: string,
  issues: CheckIssue[],
  corruptCode: string,
): { ok: true; value: unknown } | { ok: false } {
  if (raw.charCodeAt(0) === 0xfeff) {
    issues.push({
      code: corruptCode,
      severity: 'error',
      path: relPath,
      message: `Unexpected UTF-8 BOM in "${relPath}"`,
    });
    return { ok: false };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    issues.push({ code: corruptCode, severity: 'error', path: relPath, message: `Malformed JSON in "${relPath}"` });
    return { ok: false };
  }
  const safetyIssues: { path: string; code: string; message: string }[] = [];
  scanJsonSafety(parsed, relPath, safetyIssues);
  if (safetyIssues.length > 0) {
    for (const si of safetyIssues) {
      issues.push({ code: si.code, severity: 'error', path: si.path, message: si.message });
    }
    return { ok: false };
  }
  return { ok: true, value: parsed };
}

function isNonEmptyString(val: unknown): val is string {
  return typeof val === 'string' && val.trim().length > 0;
}

function isStringArray(val: unknown): val is string[] {
  return Array.isArray(val) && val.every((item) => typeof item === 'string');
}

/**
 * Strictly read-only pre-flight validator for Zylo local world folders.
 * Validates `manifest.json`, `base_map.json`, `current_report/`, `memories/`,
 * `episodes/`, `receipts.jsonl`, `.zylo_idempotency.json`, `.zylo_lock`/temp-file
 * hygiene, cross-record overlay rehydration/merge, and optional `renderer.json`.
 */
export async function checkWorld(
  dir: string,
  options: CheckWorldOptions = {},
): Promise<WorldCheckReport> {
  const strict = options.strict === true;
  const issues: CheckIssue[] = [];
  const tempFiles: string[] = [];

  const addIssue = (code: string, severity: CheckSeverity, relPath: string, message: string): void => {
    issues.push({
      code,
      severity: strict && severity === 'warning' ? 'error' : severity,
      path: relPath,
      message,
    });
  };

  if (typeof dir !== 'string' || dir.trim().length === 0 || dir.includes('\0')) {
    addIssue('INVALID_DIR', 'error', '', '--dir must be a non-empty directory path');
    return buildReport('', strict, null, null, 0, 0, 0, 0, 0, 0, 0, false, false, null, false, [], false, null, null, issues);
  }

  const rootDir = path.resolve(dir);

  let rootStat: Awaited<ReturnType<typeof fs.lstat>>;
  try {
    rootStat = await fs.lstat(rootDir);
  } catch (err) {
    if (isEnoent(err)) {
      addIssue('MISSING_DIR', 'error', rootDir, `World directory "${rootDir}" does not exist`);
    } else {
      addIssue('UNREADABLE_DIR', 'error', rootDir, err instanceof Error ? err.message : String(err));
    }
    return buildReport(rootDir, strict, null, null, 0, 0, 0, 0, 0, 0, 0, false, false, null, false, [], false, null, null, issues);
  }
  if (rootStat.isSymbolicLink()) {
    addIssue('SYMLINK_REJECTED', 'error', rootDir, `World directory "${rootDir}" must not be a symlink`);
    return buildReport(rootDir, strict, null, null, 0, 0, 0, 0, 0, 0, 0, false, false, null, false, [], false, null, null, issues);
  }
  if (!rootStat.isDirectory()) {
    addIssue('NOT_A_DIRECTORY', 'error', rootDir, `"${rootDir}" is not a directory`);
    return buildReport(rootDir, strict, null, null, 0, 0, 0, 0, 0, 0, 0, false, false, null, false, [], false, null, null, issues);
  }

  // Root-level temp file & lock audit
  let rootEntries: string[] = [];
  try {
    rootEntries = await fs.readdir(rootDir);
  } catch (err) {
    addIssue('UNREADABLE_DIR', 'error', rootDir, err instanceof Error ? err.message : String(err));
  }
  for (const name of rootEntries.sort()) {
    if (name.includes('.tmp.')) {
      const k = await inspectEntry(path.join(rootDir, name));
      if (k === 'symlink') {
        addIssue('SYMLINK_DETECTED', 'error', name, `Symlink rejected at temp path "${name}"`);
      } else {
        tempFiles.push(name);
        addIssue('TEMP_FILE_LEFTOVER', 'warning', name, `Leftover atomic temp file "${name}" found in world root`);
      }
    }
  }

  const lockKind = await inspectEntry(path.join(rootDir, LOCK_FILE));
  let lockPresent = false;
  if (lockKind === 'symlink') {
    lockPresent = true;
    addIssue('SYMLINK_DETECTED', 'error', LOCK_FILE, `Symlink detected at "${LOCK_FILE}"`);
  } else if (lockKind !== 'missing') {
    lockPresent = true;
    let holderNote = '';
    if (lockKind === 'file') {
      try {
        const rawLock = (await readUtf8RegularFileNoFollow(path.join(rootDir, LOCK_FILE), LOCK_FILE, 4096))
          .trim()
          .slice(0, 120);
        if (rawLock.length > 0) holderNote = ` (content: ${rawLock})`;
      } catch {
        // Leave holderNote empty if unreadable or invalid UTF-8.
      }
    }
    addIssue(
      'STORE_LOCK_PRESENT',
      'error',
      LOCK_FILE,
      `Store lock "${LOCK_FILE}" is present; a write is active or crashed${holderNote}`,
    );
  }

  // 1. manifest.json
  let manifest: ZyloRulesetManifest | null = null;
  const manifestKind = await inspectEntry(path.join(rootDir, FILE_MANIFEST));
  if (manifestKind === 'missing') {
    addIssue('MISSING_MANIFEST', 'error', FILE_MANIFEST, `Required file "${FILE_MANIFEST}" is missing`);
  } else if (manifestKind === 'symlink') {
    addIssue('SYMLINK_DETECTED', 'error', FILE_MANIFEST, `Symlink rejected at "${FILE_MANIFEST}"`);
  } else if (manifestKind !== 'file') {
    addIssue('INVALID_ENTRY_TYPE', 'error', FILE_MANIFEST, `Expected regular file at "${FILE_MANIFEST}"`);
  } else {
    const raw = await safeReadUtf8(path.join(rootDir, FILE_MANIFEST), FILE_MANIFEST, issues);
    if (raw !== null) {
      const parsed = parseStrictJson(raw, FILE_MANIFEST, issues, 'CORRUPT_MANIFEST');
      if (parsed.ok) {
        try {
          manifest = parseRulesetManifest(parsed.value);
        } catch (err) {
          addIssue('INVALID_MANIFEST', 'error', FILE_MANIFEST, err instanceof Error ? err.message : String(err));
        }
      }
    }
  }

  // 2. base_map.json
  let baseMap: BaseMap | null = null;
  const baseMapKind = await inspectEntry(path.join(rootDir, FILE_BASE_MAP));
  if (baseMapKind === 'missing') {
    addIssue('MISSING_BASE_MAP', 'error', FILE_BASE_MAP, `Required file "${FILE_BASE_MAP}" is missing`);
  } else if (baseMapKind === 'symlink') {
    addIssue('SYMLINK_DETECTED', 'error', FILE_BASE_MAP, `Symlink rejected at "${FILE_BASE_MAP}"`);
  } else if (baseMapKind !== 'file') {
    addIssue('INVALID_ENTRY_TYPE', 'error', FILE_BASE_MAP, `Expected regular file at "${FILE_BASE_MAP}"`);
  } else {
    const raw = await safeReadUtf8(path.join(rootDir, FILE_BASE_MAP), FILE_BASE_MAP, issues);
    if (raw !== null) {
      const parsed = parseStrictJson(raw, FILE_BASE_MAP, issues, 'CORRUPT_BASE_MAP');
      if (parsed.ok) {
        try {
          baseMap = createBaseMap(parsed.value);
        } catch (err) {
          addIssue('INVALID_BASE_MAP', 'error', FILE_BASE_MAP, err instanceof Error ? err.message : String(err));
        }
      }
    }
  }

  // 3. World subdirectories audit
  const dirJsonFiles: Record<(typeof WORLD_DIRS)[number], string[]> = {
    current_report: [],
    memories: [],
    episodes: [],
  };
  for (const dirName of WORLD_DIRS) {
    const fullDir = path.join(rootDir, dirName);
    const kind = await inspectEntry(fullDir);
    if (kind === 'missing') {
      addIssue('MISSING_DIRECTORY', 'warning', dirName, `Expected directory "${dirName}/" is missing`);
      continue;
    }
    if (kind === 'symlink') {
      addIssue('SYMLINK_DETECTED', 'error', dirName, `Symlink rejected at directory "${dirName}/"`);
      continue;
    }
    if (kind !== 'dir') {
      addIssue('INVALID_DIRECTORY', 'error', dirName, `Expected directory at "${dirName}", found non-directory`);
      continue;
    }

    const entries = (await fs.readdir(fullDir)).sort();
    for (const entryName of entries) {
      const relPath = `${dirName}/${entryName}`;
      const entryKind = await inspectEntry(path.join(fullDir, entryName));
      if (entryKind === 'symlink') {
        addIssue('SYMLINK_DETECTED', 'error', relPath, `Symlink rejected at "${relPath}"`);
        continue;
      }
      if (entryName.includes('.tmp.')) {
        tempFiles.push(relPath);
        addIssue('TEMP_FILE_LEFTOVER', 'warning', relPath, `Leftover atomic temp file "${relPath}"`);
        continue;
      }
      if (entryKind !== 'file' || !entryName.endsWith('.json')) {
        addIssue('UNEXPECTED_ENTRY', 'warning', relPath, `Unexpected non-JSON or non-file entry "${relPath}"`);
        continue;
      }
      const stem = entryName.slice(0, -5);
      if (!isSafeStem(stem)) {
        addIssue('UNSAFE_FILENAME', 'error', relPath, `Unsafe entity filename "${entryName}"`);
        continue;
      }
      dirJsonFiles[dirName].push(stem);
    }
  }

  // 4. Validate current_report/*.json
  const decisionIds = new Set<string>();
  const decisionTaskIds = new Set<string>();
  let entityCorruptionFound = false;

  for (const id of dirJsonFiles.current_report) {
    const relPath = `current_report/${id}.json`;
    const raw = await safeReadUtf8(path.join(rootDir, relPath), relPath, issues);
    if (raw === null) {
      entityCorruptionFound = true;
      continue;
    }
    const parsed = parseStrictJson(raw, relPath, issues, 'CORRUPT_DECISION');
    if (!parsed.ok) {
      entityCorruptionFound = true;
      continue;
    }
    const obj = parsed.value;
    if (!isPlainObject(obj)) {
      entityCorruptionFound = true;
      addIssue('INVALID_DECISION', 'error', relPath, 'Decision record must be a JSON object');
      continue;
    }
    if (obj['id'] !== id) {
      entityCorruptionFound = true;
      addIssue('ID_MISMATCH', 'error', relPath, `Decision id "${String(obj['id'])}" does not match filename "${id}"`);
    }
    if (!isNonEmptyString(obj['task_id'])) {
      entityCorruptionFound = true;
      addIssue('INVALID_DECISION', 'error', relPath, 'Decision task_id must be a non-empty string');
    } else {
      decisionTaskIds.add(obj['task_id']);
    }
    if (
      typeof obj['state_version_observed'] !== 'number' ||
      !Number.isSafeInteger(obj['state_version_observed']) ||
      obj['state_version_observed'] < 1
    ) {
      entityCorruptionFound = true;
      addIssue('INVALID_DECISION', 'error', relPath, 'state_version_observed must be an integer >= 1');
    }
    if (!isNonEmptyString(obj['objective'])) {
      entityCorruptionFound = true;
      addIssue('INVALID_DECISION', 'error', relPath, 'Decision objective must be a non-empty string');
    }
    const opts = obj['options'];
    if (
      !Array.isArray(opts) ||
      opts.length === 0 ||
      opts.some(
        (opt) =>
          !isPlainObject(opt) ||
          !isNonEmptyString(opt['option_id']) ||
          typeof opt['description'] !== 'string',
      )
    ) {
      entityCorruptionFound = true;
      addIssue('INVALID_DECISION', 'error', relPath, 'Decision options must be a non-empty array of valid option objects');
    } else if (!opts.some((opt) => (opt as Record<string, unknown>)['option_id'] === obj['chosen_option'])) {
      entityCorruptionFound = true;
      addIssue('INVALID_DECISION', 'error', relPath, 'Decision chosen_option must match one of options[].option_id');
    }
    if (!isStringArray(obj['evidence_refs'])) {
      entityCorruptionFound = true;
      addIssue('INVALID_DECISION', 'error', relPath, 'Decision evidence_refs must be an array of strings');
    }
    if (!isNonEmptyString(obj['created_at'])) {
      entityCorruptionFound = true;
      addIssue('INVALID_DECISION', 'error', relPath, 'Decision created_at must be a non-empty string');
    }
    decisionIds.add(id);
  }

  // 5. Validate memories/*.json
  const memoryIds = new Set<string>();
  let activeMemoriesCount = 0;
  let archivedMemoriesCount = 0;

  for (const id of dirJsonFiles.memories) {
    const relPath = `memories/${id}.json`;
    const raw = await safeReadUtf8(path.join(rootDir, relPath), relPath, issues);
    if (raw === null) {
      entityCorruptionFound = true;
      continue;
    }
    const parsed = parseStrictJson(raw, relPath, issues, 'CORRUPT_MEMORY');
    if (!parsed.ok) {
      entityCorruptionFound = true;
      continue;
    }
    const obj = parsed.value;
    if (!isPlainObject(obj)) {
      entityCorruptionFound = true;
      addIssue('INVALID_MEMORY', 'error', relPath, 'Memory record must be a JSON object');
      continue;
    }
    if (obj['id'] !== id) {
      entityCorruptionFound = true;
      addIssue('ID_MISMATCH', 'error', relPath, `Memory id "${String(obj['id'])}" does not match filename "${id}"`);
    }
    if (!isNonEmptyString(obj['content'])) {
      entityCorruptionFound = true;
      addIssue('INVALID_MEMORY', 'error', relPath, 'Memory content must be a non-empty string');
    }
    if (typeof obj['type'] !== 'string' || !PCM_MEMORY_TYPES.includes(obj['type'] as (typeof PCM_MEMORY_TYPES)[number])) {
      entityCorruptionFound = true;
      addIssue('INVALID_MEMORY', 'error', relPath, `Invalid memory type "${String(obj['type'])}"`);
    }
    const scope = obj['scope'];
    if (typeof scope !== 'string' || !PCM_MEMORY_SCOPES.includes(scope as (typeof PCM_MEMORY_SCOPES)[number])) {
      entityCorruptionFound = true;
      addIssue('INVALID_MEMORY', 'error', relPath, `Invalid memory scope "${String(scope)}"`);
    } else if (scope === 'user' && (obj['project_id'] !== null || obj['task_id'] !== null)) {
      entityCorruptionFound = true;
      addIssue('INVALID_MEMORY', 'error', relPath, 'scope="user" memories must have null project_id and task_id');
    }
    if (
      typeof obj['privacy_classification'] !== 'string' ||
      !PCM_PRIVACY_CLASSIFICATIONS.includes(
        obj['privacy_classification'] as (typeof PCM_PRIVACY_CLASSIFICATIONS)[number],
      )
    ) {
      entityCorruptionFound = true;
      addIssue('INVALID_MEMORY', 'error', relPath, `Invalid privacy_classification "${String(obj['privacy_classification'])}"`);
    }
    const conf = obj['confidence'];
    if (conf !== null && (typeof conf !== 'number' || !Number.isFinite(conf) || conf < 0 || conf > 1)) {
      entityCorruptionFound = true;
      addIssue('INVALID_MEMORY', 'error', relPath, 'Memory confidence must be null or a finite number in [0, 1]');
    }
    if (!isStringArray(obj['tags'])) {
      entityCorruptionFound = true;
      addIssue('INVALID_MEMORY', 'error', relPath, 'Memory tags must be an array of strings');
    }
    if (typeof obj['version'] !== 'number' || !Number.isSafeInteger(obj['version']) || obj['version'] < 1) {
      entityCorruptionFound = true;
      addIssue('INVALID_MEMORY', 'error', relPath, 'Memory version must be an integer >= 1');
    }
    if (!isNonEmptyString(obj['created_at']) || !isNonEmptyString(obj['updated_at'])) {
      entityCorruptionFound = true;
      addIssue('INVALID_MEMORY', 'error', relPath, 'Memory created_at and updated_at must be non-empty strings');
    }
    const status = obj['status'];
    if (status === 'active') activeMemoriesCount += 1;
    else if (status === 'archived') archivedMemoriesCount += 1;
    else {
      entityCorruptionFound = true;
      addIssue('INVALID_MEMORY', 'error', relPath, `Invalid memory status "${String(status)}"`);
    }
    memoryIds.add(id);
  }

  // 6. Validate episodes/*.json
  let episodesCount = 0;
  for (const id of dirJsonFiles.episodes) {
    const relPath = `episodes/${id}.json`;
    const raw = await safeReadUtf8(path.join(rootDir, relPath), relPath, issues);
    if (raw === null) continue;
    const parsed = parseStrictJson(raw, relPath, issues, 'CORRUPT_EPISODE');
    if (!parsed.ok) continue;
    if (!verifyEpisodeClosePacket(parsed.value)) {
      addIssue('INVALID_EPISODE', 'error', relPath, `EpisodeClosePacket "${relPath}" failed integrity verification`);
      continue;
    }
    const pkt = parsed.value as Record<string, unknown>;
    if (pkt['episode_id'] !== id) {
      addIssue(
        'ID_MISMATCH',
        'error',
        relPath,
        `Episode packet episode_id "${String(pkt['episode_id'])}" does not match filename "${id}"`,
      );
      continue;
    }
    episodesCount += 1;
  }

  // 7. Validate receipts.jsonl
  let receiptsCount = 0;
  const seenReceiptIds = new Set<string>();
  const receiptsKind = await inspectEntry(path.join(rootDir, FILE_RECEIPTS));
  if (receiptsKind === 'missing') {
    addIssue('MISSING_RECEIPTS', 'warning', FILE_RECEIPTS, `File "${FILE_RECEIPTS}" is missing`);
  } else if (receiptsKind === 'symlink') {
    addIssue('SYMLINK_DETECTED', 'error', FILE_RECEIPTS, `Symlink rejected at "${FILE_RECEIPTS}"`);
  } else if (receiptsKind !== 'file') {
    addIssue('INVALID_ENTRY_TYPE', 'error', FILE_RECEIPTS, `Expected regular file at "${FILE_RECEIPTS}"`);
  } else {
    const raw = await safeReadUtf8(path.join(rootDir, FILE_RECEIPTS), FILE_RECEIPTS, issues);
    if (raw !== null) {
      const lines = raw.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!.trim();
        if (!line) continue;
        const linePath = `${FILE_RECEIPTS}:${i + 1}`;
        const parsed = parseStrictJson(line, linePath, issues, 'CORRUPT_RECEIPT');
        if (!parsed.ok) continue;
        const rec = parsed.value;
        if (!isPlainObject(rec)) {
          addIssue('INVALID_RECEIPT', 'error', linePath, 'Receipt line must be a JSON object');
          continue;
        }
        if (!isNonEmptyString(rec['id'])) {
          addIssue('INVALID_RECEIPT', 'error', linePath, 'Receipt id must be a non-empty string');
        } else if (seenReceiptIds.has(rec['id'])) {
          addIssue('DUPLICATE_RECEIPT_ID', 'error', linePath, `Duplicate receipt id "${rec['id']}"`);
        } else {
          seenReceiptIds.add(rec['id']);
        }
        if (
          !isNonEmptyString(rec['event_type']) ||
          !isNonEmptyString(rec['operation']) ||
          !isNonEmptyString(rec['timestamp']) ||
          typeof rec['summary'] !== 'string' ||
          typeof rec['outcome'] !== 'string' ||
          !VALID_OUTCOMES.has(rec['outcome'])
        ) {
          addIssue('INVALID_RECEIPT', 'error', linePath, 'Receipt record is missing required fields or has invalid outcome');
        }
        const sv = rec['state_versions'];
        if (!isPlainObject(sv)) {
          addIssue('INVALID_RECEIPT', 'error', linePath, 'Receipt state_versions must be a plain object');
        } else {
          for (const [k, v] of Object.entries(sv)) {
            if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 1) {
              addIssue('INVALID_RECEIPT', 'error', `${linePath}.${k}`, 'state_versions entry must be an integer >= 1');
              continue;
            }
            if (k.startsWith('decision:')) {
              const decId = k.slice('decision:'.length);
              if (!decisionIds.has(decId)) {
                addIssue('DANGLING_RECEIPT_REF', 'warning', linePath, `Receipt references missing decision "${decId}"`);
              }
            } else if (k.startsWith('memory:')) {
              const memId = k.slice('memory:'.length);
              if (!memoryIds.has(memId)) {
                addIssue('DANGLING_RECEIPT_REF', 'warning', linePath, `Receipt references missing memory "${memId}"`);
              }
            }
          }
        }
        receiptsCount += 1;
      }
    }
  }

  // 8. Validate .zylo_idempotency.json
  let idempotencyEntriesCount = 0;
  const idemKind = await inspectEntry(path.join(rootDir, FILE_IDEMPOTENCY));
  if (idemKind === 'missing') {
    addIssue('MISSING_IDEMPOTENCY', 'warning', FILE_IDEMPOTENCY, `File "${FILE_IDEMPOTENCY}" is missing`);
  } else if (idemKind === 'symlink') {
    addIssue('SYMLINK_DETECTED', 'error', FILE_IDEMPOTENCY, `Symlink rejected at "${FILE_IDEMPOTENCY}"`);
  } else if (idemKind !== 'file') {
    addIssue('INVALID_ENTRY_TYPE', 'error', FILE_IDEMPOTENCY, `Expected regular file at "${FILE_IDEMPOTENCY}"`);
  } else {
    const raw = await safeReadUtf8(path.join(rootDir, FILE_IDEMPOTENCY), FILE_IDEMPOTENCY, issues);
    if (raw !== null) {
      const parsed = parseStrictJson(raw, FILE_IDEMPOTENCY, issues, 'CORRUPT_IDEMPOTENCY');
      if (parsed.ok) {
        if (!isPlainObject(parsed.value)) {
          addIssue('INVALID_IDEMPOTENCY', 'error', FILE_IDEMPOTENCY, `${FILE_IDEMPOTENCY} must contain a JSON object`);
        } else {
          for (const [k, v] of Object.entries(parsed.value)) {
            if (
              !isPlainObject(v) ||
              !isNonEmptyString(v['operation']) ||
              !isNonEmptyString(v['payloadHash']) ||
              !isNonEmptyString(v['entityId']) ||
              !isPlainObject(v['response'])
            ) {
              addIssue('INVALID_IDEMPOTENCY', 'error', `${FILE_IDEMPOTENCY}.${k}`, `Malformed idempotency entry "${k}"`);
            } else {
              idempotencyEntriesCount += 1;
            }
          }
        }
      }
    }
  }

  // 9. Cross-record rehydration & EffectiveWorldState merge (strictly read-only)
  let rehydrationOk = false;
  let mergeOk = false;
  let divergenceCount: number | null = null;

  if (baseMap && !entityCorruptionFound) {
    try {
      const readOnlyStore = new FileSystemPcmStore({
        fs: createReadOnlyFsAdapter(createNodeFsAdapter(rootDir)),
      });
      const taskIdList = [...decisionTaskIds].sort();
      if (taskIdList.length <= 1) {
        const report = await rehydrateCurrentReportFromPcm({
          pcmStore: readOnlyStore,
          baseMap,
          ...(taskIdList[0] ? { task_id: taskIdList[0] } : {}),
        });
        rehydrationOk = true;
        const merged = mergeEffectiveWorldState(baseMap, report);
        mergeOk = true;
        divergenceCount = merged.divergence_count;
      } else {
        addIssue(
          'MULTIPLE_TASK_IDS',
          'warning',
          'current_report',
          `Found decisions spanning ${taskIdList.length} distinct task_ids (${taskIdList.join(', ')})`,
        );
        const allDecisions: PcmDecisionRecord[] = [];
        for (const taskId of taskIdList) {
          for (let page = 0; page < 100; page++) {
            const batch = await readOnlyStore.listDecisions({
              task_id: taskId,
              limit: 100,
              offset: page * 100,
            });
            allDecisions.push(...batch);
            if (batch.length < 100) break;
          }
        }
        allDecisions.sort((a, b) =>
          a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
        );
        const unifiedStore = {
          appendDecision: readOnlyStore.appendDecision.bind(readOnlyStore),
          createMemory: readOnlyStore.createMemory.bind(readOnlyStore),
          updateMemory: readOnlyStore.updateMemory.bind(readOnlyStore),
          forgetMemory: readOnlyStore.forgetMemory.bind(readOnlyStore),
          searchMemories: readOnlyStore.searchMemories.bind(readOnlyStore),
          async listDecisions(params: { readonly task_id: string; readonly limit?: number; readonly offset?: number }) {
            const start = params.offset ?? 0;
            const limit = params.limit ?? 100;
            return allDecisions.slice(start, start + limit);
          },
        };
        const report = await rehydrateCurrentReportFromPcm({
          pcmStore: unifiedStore,
          baseMap,
          task_id: '__multi_task_check__',
        });
        rehydrationOk = true;
        const merged = mergeEffectiveWorldState(baseMap, report);
        mergeOk = true;
        divergenceCount = merged.divergence_count;
      }
    } catch (err) {
      addIssue(
        'REHYDRATION_FAILED',
        'error',
        'current_report',
        `Overlay rehydration/merge failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // 10. Optional renderer.json
  let rendererPresent = false;
  let rendererValid: boolean | null = null;
  let rendererType: string | null = null;
  const rendererKind = await inspectEntry(path.join(rootDir, FILE_RENDERER));
  if (rendererKind === 'symlink') {
    rendererPresent = true;
    rendererValid = false;
    addIssue('SYMLINK_DETECTED', 'error', FILE_RENDERER, `Symlink rejected at "${FILE_RENDERER}"`);
  } else if (rendererKind !== 'missing' && rendererKind !== 'file') {
    rendererPresent = true;
    rendererValid = false;
    addIssue('INVALID_ENTRY_TYPE', 'error', FILE_RENDERER, `Expected regular file at "${FILE_RENDERER}"`);
  } else if (rendererKind === 'file') {
    rendererPresent = true;
    const raw = await safeReadUtf8(path.join(rootDir, FILE_RENDERER), FILE_RENDERER, issues);
    if (raw === null) {
      rendererValid = false;
    } else {
      const parsed = parseStrictJson(raw, FILE_RENDERER, issues, 'CORRUPT_RENDERER');
      if (!parsed.ok) {
        rendererValid = false;
      } else {
        const res = validateRendererConfig(parsed.value);
        if (!res.ok) {
          rendererValid = false;
          for (const ri of res.issues) {
            addIssue(
              `INVALID_RENDERER_${ri.code}`,
              'error',
              ri.path ? `${FILE_RENDERER}.${ri.path}` : FILE_RENDERER,
              ri.message,
            );
          }
        } else {
          rendererValid = true;
          rendererType = res.value.type;
        }
      }
    }
  }

  return buildReport(
    rootDir,
    strict,
    manifest,
    baseMap,
    decisionIds.size,
    memoryIds.size,
    activeMemoriesCount,
    archivedMemoriesCount,
    episodesCount,
    receiptsCount,
    idempotencyEntriesCount,
    rehydrationOk,
    mergeOk,
    divergenceCount,
    lockPresent,
    tempFiles.sort(),
    rendererPresent,
    rendererValid,
    rendererType,
    issues,
  );
}

function buildReport(
  rootDir: string,
  strict: boolean,
  manifest: ZyloRulesetManifest | null,
  baseMap: BaseMap | null,
  decisionsCount: number,
  memoriesCount: number,
  activeMemoriesCount: number,
  archivedMemoriesCount: number,
  episodesCount: number,
  receiptsCount: number,
  idempotencyEntriesCount: number,
  rehydrationOk: boolean,
  mergeOk: boolean,
  divergenceCount: number | null,
  lockPresent: boolean,
  tempFiles: string[],
  rendererPresent: boolean,
  rendererValid: boolean | null,
  rendererType: string | null,
  issues: CheckIssue[],
): WorldCheckReport {
  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;
  return {
    ok: errorCount === 0,
    root_dir: rootDir,
    strict,
    manifest: {
      valid: manifest !== null,
      stage: manifest?.stage ?? null,
      gravity: manifest?.gravity ?? null,
      id: manifest?.id ?? null,
    },
    base_map: {
      valid: baseMap !== null,
      base_map_id: baseMap?.base_map_id ?? null,
      version: baseMap?.version ?? null,
      node_count: baseMap ? Object.keys(baseMap.nodes).length : 0,
    },
    store: {
      decisions_count: decisionsCount,
      memories_count: memoriesCount,
      active_memories_count: activeMemoriesCount,
      archived_memories_count: archivedMemoriesCount,
      episodes_count: episodesCount,
      receipts_count: receiptsCount,
      idempotency_entries_count: idempotencyEntriesCount,
      rehydration_ok: rehydrationOk,
      merge_ok: mergeOk,
      divergence_count: divergenceCount,
    },
    lock: {
      lock_present: lockPresent,
      temp_files: tempFiles,
    },
    renderer: {
      present: rendererPresent,
      valid: rendererValid,
      type: rendererType,
    },
    summary: {
      error_count: errorCount,
      warning_count: warningCount,
    },
    issues,
  };
}
