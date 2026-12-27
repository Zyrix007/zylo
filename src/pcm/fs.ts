import { verifyEpisodeClosePacket } from '../episodes/boundary.js';
import type { EpisodeClosePacket } from '../episodes/types.js';
import type { ZyloRulesetManifest } from '../manifest/types.js';
import { parseRulesetManifest } from '../manifest/validate.js';
import { assertBaseMapImmutable, createBaseMap } from '../world/base-map.js';
import {
  deriveBlindGateProgressFromAudit,
  projectBlindExportSnapshot,
  type BlindExportOptions,
  type BlindGateProgress,
  type BlindPlayerWorldView,
} from '../world/blind.js';
import { assertNoForbiddenKeys, deepCloneJson, isPlainObject } from '../world/shared.js';
import type { BaseMap } from '../world/types.js';
import {
  PCM_MEMORY_SCOPES,
  PCM_MEMORY_TYPES,
  PCM_PRIVACY_CLASSIFICATIONS,
  PcmStoreError,
  type PcmDecisionInput,
  type PcmDecisionListParams,
  type PcmDecisionRecord,
  type PcmMemoryForgetInput,
  type PcmMemoryForgetResult,
  type PcmMemoryInput,
  type PcmMemoryRecord,
  type PcmMemoryScope,
  type PcmMemorySearchParams,
  type PcmMemoryUpdateInput,
  type PcmReceiptRecord,
  type PcmStore,
  type PcmWriteResult,
} from './types.js';

/**
 * Runtime-agnostic local filesystem adapter injected into `FileSystemPcmStore`
 * so `zylo-core` (`zylo/src/`) stays 100% portable (zero `node:` imports) across
 * Node.js, Android/SAF bridges, and in-memory test harnesses.
 */
export interface FsAdapter {
  readFileUtf8(relPath: string): Promise<string | null>;
  writeFileAtomicUtf8(relPath: string, content: string): Promise<void>;
  appendFileUtf8(relPath: string, content: string): Promise<void>;
  /**
   * Creates `relPath` with `content` and rejects if it already exists.
   * Node implementations must reject with `code === 'EEXIST'` on collision;
   * this is used for the cross-process `.zylo_lock` mutex.
   */
  createFileExclusiveUtf8(relPath: string, content: string): Promise<void>;
  deleteFile(relPath: string): Promise<boolean>;
  listFiles(relDir: string): Promise<readonly string[]>;
  ensureDir(relDir: string): Promise<void>;
}

export interface FileSystemPcmStoreOptions {
  readonly fs: FsAdapter;
  readonly now?: () => string;
}

export interface FileSystemWorldSnapshot {
  readonly format: 'zylo_fs_snapshot_v1';
  readonly exported_at: string;
  readonly manifest: ZyloRulesetManifest | null;
  readonly base_map: BaseMap | null;
  readonly decisions: readonly PcmDecisionRecord[];
  readonly memories: readonly PcmMemoryRecord[];
  readonly episodes: readonly EpisodeClosePacket[];
  readonly receipts: readonly PcmReceiptRecord[];
  readonly blind_redacted?: true;
  readonly blind_projection?: BlindPlayerWorldView;
}

export interface SyncToStoreResult {
  readonly decisions_synced: number;
  readonly decisions_replayed: number;
  readonly memories_synced: number;
  readonly memories_replayed: number;
}

const FORBIDDEN_NAMESPACE_KEYS = new Set(['namespace', 'namespace_id']);
const SAFE_SEGMENT_REGEX = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;

/**
 * Cross-instance store lock. `writeChain` serializes operations within a
 * single `FileSystemPcmStore` instance, but two instances pointing at the
 * same `rootDir` (e.g. two Zylo processes sharing one world folder) have
 * independent mutexes and can interleave read-modify-write cycles on
 * `receipts.jsonl` / `.zylo_idempotency.json`, or allocate the same entity id
 * and clobber each other's files. An exclusive lock file (created with the
 * `wx` flag) held for the entire duration of every mutating operation
 * serializes all instances sharing a root directory.
 *
 * Standalone reads are intentionally not locked: they cannot corrupt state
 * and may run concurrently with writes. Callers orchestrating concurrent
 * readers and writers on one rootDir should serialize externally. A crashed
 * holder leaves a stale lock; `acquireLock` bounds the wait and then throws
 * `STORE_LOCKED` rather than blocking forever.
 */
const LOCK_FILE = '.zylo_lock';
const LOCK_ACQUIRE_TIMEOUT_MS = 10_000;
const LOCK_POLL_INTERVAL_MS = 20;

const DIR_CURRENT_REPORT = 'current_report';
const DIR_MEMORIES = 'memories';
const DIR_EPISODES = 'episodes';
const FILE_MANIFEST = 'manifest.json';
const FILE_BASE_MAP = 'base_map.json';
const FILE_RECEIPTS = 'receipts.jsonl';
const FILE_IDEMPOTENCY = '.zylo_idempotency.json';

interface IdempotencyEntry {
  readonly operation: string;
  readonly payloadHash: string;
  readonly entityId: string;
  readonly response: PcmWriteResult<unknown>;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

function assertCleanPayload(value: unknown, path: string): void {
  if (!isPlainObject(value)) {
    throw new PcmStoreError('INVALID_INPUT', `${path} must be a plain object`);
  }
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_NAMESPACE_KEYS.has(key)) {
      throw new PcmStoreError(
        'NAMESPACE_MISMATCH',
        `Caller-supplied "${key}" is forbidden on PCM boundary`,
      );
    }
  }
  assertNoForbiddenKeys(value, path);
}

function assertSafeId(raw: unknown, label: string): string {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new PcmStoreError('INVALID_INPUT', `${label} must be a non-empty string`);
  }
  if (
    !SAFE_SEGMENT_REGEX.test(raw) ||
    raw.includes('..') ||
    raw === '__proto__' ||
    raw === 'constructor' ||
    raw === 'prototype'
  ) {
    throw new PcmStoreError(
      'INVALID_INPUT',
      `${label} "${raw}" contains unsafe filesystem characters`,
    );
  }
  return raw;
}

function parseJsonStrict<T>(raw: string, path: string): T {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    throw new PcmStoreError('CORRUPT_STORE', `Malformed JSON in "${path}"`);
  }
  try {
    assertNoForbiddenKeys(parsed, path);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new PcmStoreError('CORRUPT_STORE', msg);
  }
  return parsed as T;
}

function compareIdsNatural(a: string, b: string): number {
  const ma = /^(.*_)(\d+)$/.exec(a);
  const mb = /^(.*_)(\d+)$/.exec(b);
  if (ma && mb && ma[1] === mb[1]) {
    const na = Number(ma[2]);
    const nb = Number(mb[2]);
    if (Number.isSafeInteger(na) && Number.isSafeInteger(nb) && na !== nb) {
      return na - nb;
    }
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

function assertStringArray(value: unknown, label: string): void {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new PcmStoreError('INVALID_INPUT', `${label} must be an array of strings`);
  }
}

function assertDecisionOptions(value: unknown): void {
  if (!Array.isArray(value) || value.length === 0) {
    throw new PcmStoreError('INVALID_INPUT', 'options must be a non-empty array');
  }
  for (let i = 0; i < value.length; i++) {
    const opt = value[i];
    if (
      !isPlainObject(opt) ||
      typeof opt['option_id'] !== 'string' ||
      opt['option_id'].trim().length === 0 ||
      typeof opt['description'] !== 'string'
    ) {
      throw new PcmStoreError(
        'INVALID_INPUT',
        `options[${i}] must be a plain object with non-empty option_id and string description`,
      );
    }
  }
}

const FORBIDDEN_PROTO_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * Zero-cloud, portable local-folder `PcmStore` implementation.
 *
 * Directory layout (per `ac_6_local_fs_spec`):
 * - `manifest.json`
 * - `base_map.json`
 * - `current_report/<decision_id>.json`
 * - `memories/<memory_id>.json`
 * - `episodes/<episode_id>.json`
 * - `receipts.jsonl`
 * - `.zylo_idempotency.json`
 *
 * Guarantees full parity with `InMemoryPcmStore` and `HttpMcpPcmStore`:
 * - offset/limit pagination,
 * - canonical payload-hashed idempotency replay & `DUPLICATE_IDEMPOTENCY_KEY`,
 * - `VERSION_CONFLICT` optimistic concurrency,
 * - permanent `forgetMemory` purge (file + idempotency + matching receipts),
 * - caller-supplied namespace rejection & prototype-pollution guards,
 * - serialized async write queue preventing concurrent clobbering,
 * - an exclusive `.zylo_lock` file serializing multiple instances that share one `rootDir`,
 * - entity/receipt rollback if a follow-up write fails mid-operation.
 */
export class FileSystemPcmStore implements PcmStore {
  private readonly fs: FsAdapter;
  private readonly now: () => string;
  private lastTimestamp: string;
  private writeChain: Promise<unknown> = Promise.resolve();
  private decisionSeqHighWater = 0;
  private memorySeqHighWater = 0;
  private receiptSeqHighWater = 0;

  constructor(options: FileSystemPcmStoreOptions) {
    if (!options || !options.fs || typeof options.fs.readFileUtf8 !== 'function') {
      throw new PcmStoreError('INVALID_CONFIG', 'FileSystemPcmStore requires a valid FsAdapter');
    }
    this.fs = options.fs;
    let tick = 0;
    this.now =
      options.now ??
      (() => {
        const ms = Date.UTC(2026, 11, 25, 0, 0, 0) + tick * 1000;
        tick += 1;
        return new Date(ms).toISOString();
      });
    this.lastTimestamp = new Date(Date.UTC(2026, 11, 25, 0, 0, 0)).toISOString();
  }

  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const run = this.writeChain.then(
      () => this.withStoreLock(work),
      () => this.withStoreLock(work),
    );
    this.writeChain = run.catch(() => undefined);
    return run;
  }

  private async acquireLock(): Promise<void> {
    const deadline = Date.now() + LOCK_ACQUIRE_TIMEOUT_MS;
    while (Date.now() < deadline) {
      try {
        await this.fs.createFileExclusiveUtf8(
          LOCK_FILE,
          `${typeof process !== 'undefined' && process.pid ? process.pid : 0}-${Date.now()}\n`,
        );
        return;
      } catch (err) {
        const lockContended =
          typeof err === 'object' &&
          err !== null &&
          'code' in err &&
          (err as { readonly code?: string }).code === 'EEXIST';
        if (!lockContended) throw err;
        await new Promise((resolve) => setTimeout(resolve, LOCK_POLL_INTERVAL_MS));
      }
    }
    throw new PcmStoreError(
      'STORE_LOCKED',
      `Exclusive store lock "${LOCK_FILE}" was not released within ${LOCK_ACQUIRE_TIMEOUT_MS}ms; another store instance sharing this rootDir may be stalled`,
    );
  }

  private async releaseLock(): Promise<void> {
    await this.fs.deleteFile(LOCK_FILE).catch(() => undefined);
  }

  private async withStoreLock<T>(work: () => Promise<T>): Promise<T> {
    await this.acquireLock();
    try {
      return await work();
    } finally {
      await this.releaseLock();
    }
  }

  private nextTimestamp(): string {
    const ts = this.now();
    this.lastTimestamp = ts;
    return ts;
  }

  private validateIdempotencyKey(key: unknown): string | undefined {
    if (key === undefined) return undefined;
    if (typeof key !== 'string' || key.trim().length === 0) {
      throw new PcmStoreError('INVALID_INPUT', 'idempotency_key must be a non-empty string');
    }
    if (FORBIDDEN_PROTO_KEYS.has(key)) {
      throw new PcmStoreError('INVALID_INPUT', `idempotency_key "${key}" is forbidden`);
    }
    return key;
  }

  private async ensureLayout(): Promise<void> {
    await this.fs.ensureDir(DIR_CURRENT_REPORT);
    await this.fs.ensureDir(DIR_MEMORIES);
    await this.fs.ensureDir(DIR_EPISODES);
  }

  async initLayout(): Promise<void> {
    return this.enqueue(async () => {
      await this.ensureLayout();
      if ((await this.fs.readFileUtf8(FILE_RECEIPTS)) === null) {
        await this.fs.writeFileAtomicUtf8(FILE_RECEIPTS, '');
      }
      if ((await this.fs.readFileUtf8(FILE_IDEMPOTENCY)) === null) {
        await this.fs.writeFileAtomicUtf8(FILE_IDEMPOTENCY, '{}\n');
      }
    });
  }

  private async readIdempotencyMap(): Promise<Record<string, IdempotencyEntry>> {
    const out = Object.create(null) as Record<string, IdempotencyEntry>;
    const raw = await this.fs.readFileUtf8(FILE_IDEMPOTENCY);
    if (raw === null || raw.trim().length === 0) return out;
    const parsed = parseJsonStrict<unknown>(raw, FILE_IDEMPOTENCY);
    if (!isPlainObject(parsed)) {
      throw new PcmStoreError('CORRUPT_STORE', `${FILE_IDEMPOTENCY} must contain a JSON object`);
    }
    for (const key of Object.keys(parsed)) {
      if (FORBIDDEN_PROTO_KEYS.has(key)) {
        throw new PcmStoreError('CORRUPT_STORE', `Forbidden key "${key}" in ${FILE_IDEMPOTENCY}`);
      }
      out[key] = parsed[key] as IdempotencyEntry;
    }
    return out;
  }

  private async writeIdempotencyMap(map: Record<string, IdempotencyEntry>): Promise<void> {
    await this.fs.writeFileAtomicUtf8(FILE_IDEMPOTENCY, `${JSON.stringify(map, null, 2)}\n`);
  }

  private async readReceiptsInternal(): Promise<PcmReceiptRecord[]> {
    const raw = await this.fs.readFileUtf8(FILE_RECEIPTS);
    if (raw === null || raw.trim().length === 0) return [];
    const lines = raw.split(/\r?\n/);
    const receipts: PcmReceiptRecord[] = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!.trim();
      if (!line) continue;
      const parsed = parseJsonStrict<unknown>(line, `${FILE_RECEIPTS}:${i + 1}`);
      if (!isPlainObject(parsed) || typeof parsed['id'] !== 'string') {
        throw new PcmStoreError(
          'CORRUPT_STORE',
          `Invalid receipt record at ${FILE_RECEIPTS}:${i + 1}`,
        );
      }
      receipts.push(parsed as unknown as PcmReceiptRecord);
    }
    return receipts;
  }

  private checkIdempotencyFromMap<T>(
    map: Record<string, IdempotencyEntry>,
    key: string | undefined,
    operation: string,
    payload: unknown,
  ): PcmWriteResult<T> | null {
    if (!key) return null;
    if (!Object.prototype.hasOwnProperty.call(map, key)) return null;
    const existing = map[key]!;
    const payloadHash = stableStringify(payload);
    if (existing.operation !== operation || existing.payloadHash !== payloadHash) {
      throw new PcmStoreError(
        'DUPLICATE_IDEMPOTENCY_KEY',
        `Idempotency key "${key}" was already used with a different operation or payload`,
      );
    }
    return {
      entity: deepCloneJson(existing.response.entity as T),
      receipt: deepCloneJson(existing.response.receipt),
      idempotent_replay: true,
    };
  }

  private nextSeqId(
    prefix: 'dec_fs' | 'mem_fs',
    existingIds: readonly string[],
  ): string {
    let max = Math.max(
      existingIds.length,
      prefix === 'dec_fs' ? this.decisionSeqHighWater : this.memorySeqHighWater,
    );
    for (const id of existingIds) {
      if (id.startsWith(`${prefix}_`)) {
        const tail = id.slice(prefix.length + 1);
        if (/^\d+$/.test(tail)) {
          const n = Number(tail);
          if (Number.isSafeInteger(n) && n > max) max = n;
        }
      }
    }
    const set = new Set(existingIds);
    let candidate = `${prefix}_${max + 1}`;
    while (set.has(candidate)) {
      max += 1;
      candidate = `${prefix}_${max + 1}`;
    }
    const chosen = max + 1;
    if (prefix === 'dec_fs') this.decisionSeqHighWater = chosen;
    else this.memorySeqHighWater = chosen;
    return candidate;
  }

  private nextReceiptIdFrom(existingReceipts: readonly PcmReceiptRecord[]): string {
    let max = Math.max(existingReceipts.length, this.receiptSeqHighWater);
    for (const r of existingReceipts) {
      if (r.id.startsWith('rcpt_fs_')) {
        const tail = r.id.slice('rcpt_fs_'.length);
        if (/^\d+$/.test(tail)) {
          const n = Number(tail);
          if (Number.isSafeInteger(n) && n > max) max = n;
        }
      }
    }
    this.receiptSeqHighWater = max + 1;
    return `rcpt_fs_${max + 1}`;
  }

  private async listJsonIds(dir: string): Promise<string[]> {
    const files = await this.fs.listFiles(dir);
    return files
      .filter((f) => f.endsWith('.json') && !f.startsWith('.'))
      .map((f) => f.slice(0, -5))
      .sort(compareIdsNatural);
  }

  private async readAllDecisions(): Promise<PcmDecisionRecord[]> {
    const ids = await this.listJsonIds(DIR_CURRENT_REPORT);
    const items: PcmDecisionRecord[] = [];
    for (const id of ids) {
      assertSafeId(id, 'decision_file');
      const rel = `${DIR_CURRENT_REPORT}/${id}.json`;
      const raw = await this.fs.readFileUtf8(rel);
      if (raw === null) continue;
      const parsed = parseJsonStrict<unknown>(raw, rel);
      if (
        !isPlainObject(parsed) ||
        typeof parsed['id'] !== 'string' ||
        parsed['id'] !== id ||
        typeof parsed['task_id'] !== 'string' ||
        typeof parsed['created_at'] !== 'string'
      ) {
        throw new PcmStoreError('CORRUPT_STORE', `Decision record "${rel}" has missing or invalid required fields`);
      }
      items.push(parsed as unknown as PcmDecisionRecord);
    }
    items.sort((a, b) =>
      a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : compareIdsNatural(a.id, b.id),
    );
    return items;
  }

  private async readAllMemories(): Promise<PcmMemoryRecord[]> {
    const ids = await this.listJsonIds(DIR_MEMORIES);
    const items: PcmMemoryRecord[] = [];
    for (const id of ids) {
      assertSafeId(id, 'memory_file');
      const rel = `${DIR_MEMORIES}/${id}.json`;
      const raw = await this.fs.readFileUtf8(rel);
      if (raw === null) continue;
      const parsed = parseJsonStrict<unknown>(raw, rel);
      if (
        !isPlainObject(parsed) ||
        typeof parsed['id'] !== 'string' ||
        parsed['id'] !== id ||
        typeof parsed['content'] !== 'string' ||
        typeof parsed['created_at'] !== 'string' ||
        !Array.isArray(parsed['tags']) ||
        (parsed['status'] !== 'active' && parsed['status'] !== 'archived') ||
        typeof parsed['version'] !== 'number'
      ) {
        throw new PcmStoreError('CORRUPT_STORE', `Memory record "${rel}" has missing or invalid required fields`);
      }
      items.push(parsed as unknown as PcmMemoryRecord);
    }
    items.sort((a, b) =>
      a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : compareIdsNatural(a.id, b.id),
    );
    return items;
  }

  async appendDecision(input: PcmDecisionInput): Promise<PcmWriteResult<PcmDecisionRecord>> {
    return this.enqueue(async () => {
      assertCleanPayload(input, 'decision');
      if (typeof input.task_id !== 'string' || input.task_id.trim().length === 0) {
        throw new PcmStoreError('INVALID_INPUT', 'task_id must be a non-empty string');
      }
      if (!Number.isSafeInteger(input.state_version_observed) || input.state_version_observed < 1) {
        throw new PcmStoreError('INVALID_INPUT', 'state_version_observed must be integer >= 1');
      }
      if (typeof input.objective !== 'string' || input.objective.trim().length === 0) {
        throw new PcmStoreError('INVALID_INPUT', 'objective must be a non-empty string');
      }
      assertDecisionOptions(input.options);
      if (!input.options.some((opt) => opt.option_id === input.chosen_option)) {
        throw new PcmStoreError('INVALID_INPUT', 'chosen_option must match one of options[].option_id');
      }
      if (input.evidence_refs !== undefined) {
        assertStringArray(input.evidence_refs, 'evidence_refs');
      }

      const idemKey = this.validateIdempotencyKey(input.idempotency_key);
      await this.ensureLayout();
      const idemMap = await this.readIdempotencyMap();
      const replay = this.checkIdempotencyFromMap<PcmDecisionRecord>(
        idemMap,
        idemKey,
        'decision_append',
        input,
      );
      if (replay) return replay;

      const existingIds = await this.listJsonIds(DIR_CURRENT_REPORT);
      const id =
        input.id !== undefined
          ? assertSafeId(input.id, 'decision.id')
          : this.nextSeqId('dec_fs', existingIds);
      if (existingIds.includes(id)) {
        throw new PcmStoreError('CONFLICT', `Decision "${id}" already exists`);
      }

      const existingReceipts = await this.readReceiptsInternal();
      const timestamp = this.nextTimestamp();
      const record: PcmDecisionRecord = deepCloneJson({
        id,
        task_id: input.task_id,
        project_id: input.project_id ?? null,
        state_version_observed: input.state_version_observed,
        objective: input.objective,
        options: [...input.options],
        chosen_option: input.chosen_option,
        selection_basis: input.selection_basis ?? null,
        assessment_confidence: input.assessment_confidence ?? null,
        evidence_refs: input.evidence_refs ? [...input.evidence_refs] : [],
        created_at: timestamp,
      });

      const receipt: PcmReceiptRecord = {
        id: this.nextReceiptIdFrom(existingReceipts),
        event_type: 'decision.appended',
        operation: 'decision_append',
        timestamp,
        outcome: 'success',
        summary:
          typeof input.change_summary === 'string' && input.change_summary.trim().length > 0
            ? input.change_summary.trim()
            : `Appended decision ${id} (chosen=${input.chosen_option})`,
        project_id: record.project_id,
        task_id: record.task_id,
        idempotency_key: idemKey ?? null,
        state_versions: { [`decision:${id}`]: 1 },
      };

      const rel = `${DIR_CURRENT_REPORT}/${id}.json`;
      await this.fs.writeFileAtomicUtf8(rel, `${JSON.stringify(record, null, 2)}\n`);
      try {
        await this.fs.appendFileUtf8(FILE_RECEIPTS, `${JSON.stringify(receipt)}\n`);
      } catch (err) {
        await this.fs.deleteFile(rel).catch(() => undefined);
        throw err;
      }

      const result: PcmWriteResult<PcmDecisionRecord> = {
        entity: record,
        receipt,
        idempotent_replay: false,
      };
      if (idemKey) {
        idemMap[idemKey] = {
          operation: 'decision_append',
          payloadHash: stableStringify(input),
          entityId: id,
          response: deepCloneJson(result),
        };
        try {
          await this.writeIdempotencyMap(idemMap);
        } catch (err) {
          const rollbackJsonl = existingReceipts.map((r) => JSON.stringify(r)).join('\n');
          await this.fs
            .writeFileAtomicUtf8(FILE_RECEIPTS, rollbackJsonl ? `${rollbackJsonl}\n` : '')
            .catch(() => undefined);
          await this.fs.deleteFile(rel).catch(() => undefined);
          throw err;
        }
      }
      return deepCloneJson(result);
    });
  }

  async listDecisions(params: PcmDecisionListParams): Promise<readonly PcmDecisionRecord[]> {
    assertCleanPayload(params, 'listDecisions');
    if (typeof params.task_id !== 'string' || params.task_id.trim().length === 0) {
      throw new PcmStoreError('INVALID_INPUT', 'task_id must be a non-empty string');
    }
    const limit = params.limit ?? 100;
    if (!Number.isSafeInteger(limit) || limit < 1) {
      throw new PcmStoreError('INVALID_INPUT', 'limit must be integer >= 1');
    }
    const offset = params.offset ?? 0;
    if (!Number.isSafeInteger(offset) || offset < 0) {
      throw new PcmStoreError('INVALID_INPUT', 'offset must be integer >= 0');
    }

    const all = await this.readAllDecisions();
    const matches: PcmDecisionRecord[] = [];
    let skipped = 0;
    for (const d of all) {
      if (d.task_id !== params.task_id) continue;
      if (skipped < offset) {
        skipped += 1;
        continue;
      }
      matches.push(deepCloneJson(d));
      if (matches.length >= limit) break;
    }
    return matches;
  }

  async createMemory(input: PcmMemoryInput): Promise<PcmWriteResult<PcmMemoryRecord>> {
    return this.enqueue(async () => {
      assertCleanPayload(input, 'memory');
      if (typeof input.content !== 'string' || input.content.trim().length === 0) {
        throw new PcmStoreError('INVALID_INPUT', 'content must be a non-empty string');
      }
      if (!PCM_MEMORY_TYPES.includes(input.type)) {
        throw new PcmStoreError('INVALID_INPUT', `Invalid memory type "${String(input.type)}"`);
      }

      const scope: PcmMemoryScope =
        input.scope ?? (input.task_id ? 'task' : input.project_id ? 'project' : 'user');
      if (!PCM_MEMORY_SCOPES.includes(scope)) {
        throw new PcmStoreError('INVALID_INPUT', `Invalid memory scope "${String(scope)}"`);
      }
      if (scope === 'user' && (input.project_id !== undefined || input.task_id !== undefined)) {
        throw new PcmStoreError(
          'INVALID_INPUT',
          'scope="user" memories must remain strictly global (no project_id or task_id)',
        );
      }

      const privacy = input.privacy_classification ?? 'internal';
      if (!PCM_PRIVACY_CLASSIFICATIONS.includes(privacy)) {
        throw new PcmStoreError(
          'INVALID_INPUT',
          `Invalid privacy_classification "${String(privacy)}"`,
        );
      }
      if (input.tags !== undefined) {
        assertStringArray(input.tags, 'tags');
      }
      if (
        input.confidence !== undefined &&
        (typeof input.confidence !== 'number' ||
          !Number.isFinite(input.confidence) ||
          input.confidence < 0 ||
          input.confidence > 1)
      ) {
        throw new PcmStoreError('INVALID_INPUT', 'confidence must be a finite number in [0, 1]');
      }

      const idemKey = this.validateIdempotencyKey(input.idempotency_key);
      await this.ensureLayout();
      const idemMap = await this.readIdempotencyMap();
      const replay = this.checkIdempotencyFromMap<PcmMemoryRecord>(
        idemMap,
        idemKey,
        'memory_create',
        input,
      );
      if (replay) return replay;

      const existingIds = await this.listJsonIds(DIR_MEMORIES);
      const id =
        input.id !== undefined
          ? assertSafeId(input.id, 'memory.id')
          : this.nextSeqId('mem_fs', existingIds);
      if (existingIds.includes(id)) {
        throw new PcmStoreError('CONFLICT', `Memory "${id}" already exists`);
      }

      const existingReceipts = await this.readReceiptsInternal();
      const timestamp = this.nextTimestamp();
      const record: PcmMemoryRecord = deepCloneJson({
        id,
        content: input.content,
        type: input.type,
        scope,
        project_id: input.project_id ?? null,
        task_id: input.task_id ?? null,
        tags: input.tags ? [...input.tags] : [],
        source_type: input.source_type ?? null,
        source_ref: input.source_ref ?? null,
        confidence: input.confidence ?? null,
        privacy_classification: privacy,
        expires_at: input.expires_at ?? null,
        status: 'active',
        version: 1,
        created_at: timestamp,
        updated_at: timestamp,
      });

      const receipt: PcmReceiptRecord = {
        id: this.nextReceiptIdFrom(existingReceipts),
        event_type: 'memory.created',
        operation: 'memory_create',
        timestamp,
        outcome: 'success',
        summary: `Created ${record.type} memory ${id} (scope=${scope})`,
        project_id: record.project_id,
        task_id: record.task_id,
        idempotency_key: idemKey ?? null,
        state_versions: { [`memory:${id}`]: 1 },
      };

      const rel = `${DIR_MEMORIES}/${id}.json`;
      await this.fs.writeFileAtomicUtf8(rel, `${JSON.stringify(record, null, 2)}\n`);
      try {
        await this.fs.appendFileUtf8(FILE_RECEIPTS, `${JSON.stringify(receipt)}\n`);
      } catch (err) {
        await this.fs.deleteFile(rel).catch(() => undefined);
        throw err;
      }

      const result: PcmWriteResult<PcmMemoryRecord> = {
        entity: record,
        receipt,
        idempotent_replay: false,
      };
      if (idemKey) {
        idemMap[idemKey] = {
          operation: 'memory_create',
          payloadHash: stableStringify(input),
          entityId: id,
          response: deepCloneJson(result),
        };
        try {
          await this.writeIdempotencyMap(idemMap);
        } catch (err) {
          const rollbackJsonl = existingReceipts.map((r) => JSON.stringify(r)).join('\n');
          await this.fs
            .writeFileAtomicUtf8(FILE_RECEIPTS, rollbackJsonl ? `${rollbackJsonl}\n` : '')
            .catch(() => undefined);
          await this.fs.deleteFile(rel).catch(() => undefined);
          throw err;
        }
      }
      return deepCloneJson(result);
    });
  }

  async updateMemory(input: PcmMemoryUpdateInput): Promise<PcmWriteResult<PcmMemoryRecord>> {
    return this.enqueue(async () => {
      assertCleanPayload(input, 'memoryUpdate');
      const id = assertSafeId(input.id, 'memoryUpdate.id');
      if (!Number.isSafeInteger(input.expected_version) || input.expected_version < 1) {
        throw new PcmStoreError('INVALID_INPUT', 'expected_version must be integer >= 1');
      }

      const idemKey = this.validateIdempotencyKey(input.idempotency_key);
      await this.ensureLayout();
      const idemMap = await this.readIdempotencyMap();
      const replay = this.checkIdempotencyFromMap<PcmMemoryRecord>(
        idemMap,
        idemKey,
        'memory_update',
        input,
      );
      if (replay) return replay;

      const rel = `${DIR_MEMORIES}/${id}.json`;
      const raw = await this.fs.readFileUtf8(rel);
      if (raw === null) {
        throw new PcmStoreError('NOT_FOUND', `Memory "${id}" not found`);
      }
      const current = parseJsonStrict<PcmMemoryRecord>(raw, rel);
      if (current.version !== input.expected_version) {
        throw new PcmStoreError(
          'VERSION_CONFLICT',
          `Memory "${id}" version mismatch: expected ${input.expected_version}, actual ${current.version}`,
        );
      }
      if (input.content !== undefined && (typeof input.content !== 'string' || input.content.trim().length === 0)) {
        throw new PcmStoreError('INVALID_INPUT', 'content must be a non-empty string');
      }
      if (input.type !== undefined && !PCM_MEMORY_TYPES.includes(input.type)) {
        throw new PcmStoreError('INVALID_INPUT', `Invalid memory type "${String(input.type)}"`);
      }
      if (
        input.privacy_classification !== undefined &&
        !PCM_PRIVACY_CLASSIFICATIONS.includes(input.privacy_classification)
      ) {
        throw new PcmStoreError(
          'INVALID_INPUT',
          `Invalid privacy_classification "${String(input.privacy_classification)}"`,
        );
      }
      if (input.tags !== undefined) {
        assertStringArray(input.tags, 'tags');
      }
      if (
        input.confidence !== undefined &&
        (typeof input.confidence !== 'number' ||
          !Number.isFinite(input.confidence) ||
          input.confidence < 0 ||
          input.confidence > 1)
      ) {
        throw new PcmStoreError('INVALID_INPUT', 'confidence must be a finite number in [0, 1]');
      }
      if (input.status !== undefined && input.status !== 'active' && input.status !== 'archived') {
        throw new PcmStoreError('INVALID_INPUT', `Invalid memory status "${String(input.status)}"`);
      }

      const existingReceipts = await this.readReceiptsInternal();
      const timestamp = this.nextTimestamp();
      const updated: PcmMemoryRecord = deepCloneJson({
        ...current,
        content: input.content ?? current.content,
        type: input.type ?? current.type,
        tags: input.tags !== undefined ? [...input.tags] : [...current.tags],
        confidence: input.confidence !== undefined ? input.confidence : current.confidence,
        privacy_classification: input.privacy_classification ?? current.privacy_classification,
        expires_at: input.expires_at !== undefined ? input.expires_at : current.expires_at,
        source_type: input.source_type !== undefined ? input.source_type : current.source_type,
        source_ref: input.source_ref !== undefined ? input.source_ref : current.source_ref,
        status: input.status ?? current.status,
        version: current.version + 1,
        updated_at: timestamp,
      });

      const receipt: PcmReceiptRecord = {
        id: this.nextReceiptIdFrom(existingReceipts),
        event_type: 'memory.updated',
        operation: 'memory_update',
        timestamp,
        outcome: 'success',
        summary: `Updated memory ${updated.id} to v${updated.version} (status=${updated.status})`,
        project_id: updated.project_id,
        task_id: updated.task_id,
        idempotency_key: idemKey ?? null,
        state_versions: { [`memory:${updated.id}`]: updated.version },
      };

      await this.fs.writeFileAtomicUtf8(rel, `${JSON.stringify(updated, null, 2)}\n`);
      try {
        await this.fs.appendFileUtf8(FILE_RECEIPTS, `${JSON.stringify(receipt)}\n`);
      } catch (err) {
        await this.fs.writeFileAtomicUtf8(rel, raw).catch(() => undefined);
        throw err;
      }

      const result: PcmWriteResult<PcmMemoryRecord> = {
        entity: updated,
        receipt,
        idempotent_replay: false,
      };
      if (idemKey) {
        idemMap[idemKey] = {
          operation: 'memory_update',
          payloadHash: stableStringify(input),
          entityId: updated.id,
          response: deepCloneJson(result),
        };
        try {
          await this.writeIdempotencyMap(idemMap);
        } catch (err) {
          const rollbackJsonl = existingReceipts.map((r) => JSON.stringify(r)).join('\n');
          await this.fs
            .writeFileAtomicUtf8(FILE_RECEIPTS, rollbackJsonl ? `${rollbackJsonl}\n` : '')
            .catch(() => undefined);
          await this.fs.writeFileAtomicUtf8(rel, raw).catch(() => undefined);
          throw err;
        }
      }
      return deepCloneJson(result);
    });
  }

  async forgetMemory(input: PcmMemoryForgetInput): Promise<PcmWriteResult<PcmMemoryForgetResult>> {
    return this.enqueue(async () => {
      assertCleanPayload(input, 'memoryForget');
      const id = assertSafeId(input.id, 'memoryForget.id');
      if (
        input.confirm_permanent_delete !== true ||
        input.confirmation_phrase !== 'PERMANENTLY_FORGET'
      ) {
        throw new PcmStoreError(
          'INVALID_INPUT',
          'Permanent memory forgetting requires confirm_permanent_delete=true and confirmation_phrase="PERMANENTLY_FORGET"',
        );
      }
      const idemKey = this.validateIdempotencyKey(input.idempotency_key);
      await this.ensureLayout();
      const idemMap = await this.readIdempotencyMap();
      const replay = this.checkIdempotencyFromMap<PcmMemoryForgetResult>(
        idemMap,
        idemKey,
        'memory_forget',
        input,
      );
      if (replay) return replay;

      const rel = `${DIR_MEMORIES}/${id}.json`;
      const raw = await this.fs.readFileUtf8(rel);
      if (raw === null) {
        throw new PcmStoreError('NOT_FOUND', `Memory "${id}" not found`);
      }
      const current = parseJsonStrict<PcmMemoryRecord>(raw, rel);
      if (input.expected_version !== undefined && current.version !== input.expected_version) {
        throw new PcmStoreError(
          'VERSION_CONFLICT',
          `Memory "${id}" version mismatch: expected ${input.expected_version}, actual ${current.version}`,
        );
      }

      const existingReceipts = await this.readReceiptsInternal();
      const keptReceipts = existingReceipts.filter(
        (r) => !Object.prototype.hasOwnProperty.call(r.state_versions, `memory:${id}`),
      );
      const timestamp = this.nextTimestamp();
      const receipt: PcmReceiptRecord = {
        id: this.nextReceiptIdFrom(existingReceipts),
        event_type: 'memory.forgotten',
        operation: 'memory_forget',
        timestamp,
        outcome: 'success',
        summary: `Permanently forgot memory ${id}`,
        project_id: current.project_id,
        task_id: current.task_id,
        idempotency_key: idemKey ?? null,
        state_versions: {},
      };
      keptReceipts.push(receipt);

      // Purge matching idempotency entries.
      for (const k of Object.keys(idemMap)) {
        if (idemMap[k]?.entityId === id) {
          delete idemMap[k];
        }
      }

      const result: PcmWriteResult<PcmMemoryForgetResult> = {
        entity: { forgotten_id: id, purged: true },
        receipt,
        idempotent_replay: false,
      };
      if (idemKey) {
        idemMap[idemKey] = {
          operation: 'memory_forget',
          payloadHash: stableStringify(input),
          entityId: `forgotten:${id}`,
          response: deepCloneJson(result),
        };
      }

      const jsonl = keptReceipts.map((r) => JSON.stringify(r)).join('\n');
      const prevJsonl = existingReceipts.map((r) => JSON.stringify(r)).join('\n');
      await this.fs.deleteFile(rel);
      try {
        await this.fs.writeFileAtomicUtf8(FILE_RECEIPTS, jsonl ? `${jsonl}\n` : '');
      } catch (err) {
        await this.fs.writeFileAtomicUtf8(rel, raw).catch(() => undefined);
        throw err;
      }
      try {
        await this.writeIdempotencyMap(idemMap);
      } catch (err) {
        await this.fs
          .writeFileAtomicUtf8(FILE_RECEIPTS, prevJsonl ? `${prevJsonl}\n` : '')
          .catch(() => undefined);
        await this.fs.writeFileAtomicUtf8(rel, raw).catch(() => undefined);
        throw err;
      }
      return deepCloneJson(result);
    });
  }

  async searchMemories(params: PcmMemorySearchParams): Promise<readonly PcmMemoryRecord[]> {
    assertCleanPayload(params, 'searchMemories');
    const limit = params.limit ?? 100;
    if (!Number.isSafeInteger(limit) || limit < 1) {
      throw new PcmStoreError('INVALID_INPUT', 'limit must be integer >= 1');
    }
    const offset = params.offset ?? 0;
    if (!Number.isSafeInteger(offset) || offset < 0) {
      throw new PcmStoreError('INVALID_INPUT', 'offset must be integer >= 0');
    }
    const queryLower = params.query?.toLowerCase();
    const nowIso = this.lastTimestamp;

    const all = await this.readAllMemories();
    const matches: PcmMemoryRecord[] = [];
    let skipped = 0;
    for (const mem of all) {
      if (mem.status !== 'active') continue;
      if (params.project_id !== undefined && mem.project_id !== params.project_id) continue;
      if (params.task_id !== undefined && mem.task_id !== params.task_id) continue;
      if (params.type !== undefined && mem.type !== params.type) continue;
      if (params.scope !== undefined && mem.scope !== params.scope) continue;
      if (params.tag !== undefined && !mem.tags.includes(params.tag)) continue;
      if (!params.include_expired && mem.expires_at !== null && mem.expires_at <= nowIso) continue;
      if (queryLower !== undefined && !mem.content.toLowerCase().includes(queryLower)) continue;
      if (skipped < offset) {
        skipped += 1;
        continue;
      }
      matches.push(deepCloneJson(mem));
      if (matches.length >= limit) break;
    }
    return matches;
  }

  // --- Portable Local-Folder Helpers (`manifest.json`, `base_map.json`, `episodes/`, `receipts.jsonl`) ---

  async writeManifest(manifest: ZyloRulesetManifest): Promise<void> {
    const valid = parseRulesetManifest(manifest);
    return this.enqueue(async () => {
      await this.fs.writeFileAtomicUtf8(FILE_MANIFEST, `${JSON.stringify(valid, null, 2)}\n`);
    });
  }

  async readManifest(): Promise<ZyloRulesetManifest | null> {
    const raw = await this.fs.readFileUtf8(FILE_MANIFEST);
    if (raw === null) return null;
    const parsed = parseJsonStrict<unknown>(raw, FILE_MANIFEST);
    try {
      return parseRulesetManifest(parsed);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new PcmStoreError('CORRUPT_STORE', `Invalid ${FILE_MANIFEST}: ${msg}`);
    }
  }

  async writeBaseMap(baseMap: BaseMap): Promise<void> {
    assertBaseMapImmutable(baseMap);
    return this.enqueue(async () => {
      const existingRaw = await this.fs.readFileUtf8(FILE_BASE_MAP);
      if (existingRaw !== null) {
        const existing = await this.parseBaseMapStrict(existingRaw);
        if (existing.base_map_id !== baseMap.base_map_id) {
          throw new PcmStoreError(
            'BASE_MAP_IMMUTABLE',
            `Refusing to replace immutable base_map.json (${existing.base_map_id}@v${existing.version}) with different base_map_id "${baseMap.base_map_id}"`,
          );
        }
        if (baseMap.version <= existing.version) {
          throw new PcmStoreError(
            'BASE_MAP_IMMUTABLE',
            `Refusing to overwrite immutable base_map.json (${existing.base_map_id}@v${existing.version}) with version ${baseMap.version}`,
          );
        }
      }
      await this.fs.writeFileAtomicUtf8(FILE_BASE_MAP, `${JSON.stringify(baseMap, null, 2)}\n`);
    });
  }

  private async parseBaseMapStrict(raw: string): Promise<BaseMap> {
    const parsed = parseJsonStrict<unknown>(raw, FILE_BASE_MAP);
    try {
      return createBaseMap(parsed);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new PcmStoreError('CORRUPT_STORE', `Invalid ${FILE_BASE_MAP}: ${msg}`);
    }
  }

  async readBaseMap(): Promise<BaseMap | null> {
    const raw = await this.fs.readFileUtf8(FILE_BASE_MAP);
    if (raw === null) return null;
    return this.parseBaseMapStrict(raw);
  }

  async writeEpisodePacket(packet: EpisodeClosePacket): Promise<void> {
    if (!verifyEpisodeClosePacket(packet)) {
      throw new PcmStoreError(
        'INVALID_INPUT',
        'EpisodeClosePacket failed integrity/switchboard/event verification',
      );
    }
    const epId = assertSafeId(packet.episode_id, 'packet.episode_id');
    return this.enqueue(async () => {
      await this.ensureLayout();
      await this.fs.writeFileAtomicUtf8(
        `${DIR_EPISODES}/${epId}.json`,
        `${JSON.stringify(packet, null, 2)}\n`,
      );
    });
  }

  async readEpisodePacket(episodeId: string): Promise<EpisodeClosePacket | null> {
    const safe = assertSafeId(episodeId, 'episodeId');
    const rel = `${DIR_EPISODES}/${safe}.json`;
    const raw = await this.fs.readFileUtf8(rel);
    if (raw === null) return null;
    const parsed = parseJsonStrict<unknown>(raw, rel);
    if (!verifyEpisodeClosePacket(parsed)) {
      throw new PcmStoreError('CORRUPT_STORE', `EpisodeClosePacket "${rel}" failed tamper verification`);
    }
    const packet = parsed as unknown as EpisodeClosePacket;
    if (packet.episode_id !== safe) {
      throw new PcmStoreError(
        'CORRUPT_STORE',
        `EpisodeClosePacket "${rel}" episode_id "${packet.episode_id}" does not match filename "${safe}"`,
      );
    }
    return packet;
  }

  async readAllEpisodePackets(): Promise<readonly EpisodeClosePacket[]> {
    const ids = await this.listJsonIds(DIR_EPISODES);
    const out: EpisodeClosePacket[] = [];
    for (const id of ids) {
      const pkt = await this.readEpisodePacket(id);
      if (pkt) out.push(pkt);
    }
    out.sort((a, b) => a.episode_number - b.episode_number);
    return out;
  }

  async getReceipts(): Promise<readonly PcmReceiptRecord[]> {
    return deepCloneJson(await this.readReceiptsInternal());
  }

  async readReceiptById(receiptId: string): Promise<PcmReceiptRecord | null> {
    const safe = assertSafeId(receiptId, 'receiptId');
    const receipts = await this.readReceiptsInternal();
    const match = receipts.find((r) => r.id === safe);
    return match ? deepCloneJson(match) : null;
  }

  async readBlindGateProgress(): Promise<BlindGateProgress> {
    const [manifest, decisions, receipts] = await Promise.all([
      this.readManifest(),
      this.readAllDecisions(),
      this.readReceiptsInternal(),
    ]);
    return deriveBlindGateProgressFromAudit(manifest, decisions, receipts);
  }

  async exportSnapshot(options?: BlindExportOptions): Promise<FileSystemWorldSnapshot> {
    const [manifest, baseMap, decisions, memories, episodes, receipts] = await Promise.all([
      this.readManifest(),
      this.readBaseMap(),
      this.readAllDecisions(),
      this.readAllMemories(),
      this.readAllEpisodePackets(),
      this.readReceiptsInternal(),
    ]);
    const rawSnapshot: FileSystemWorldSnapshot = {
      format: 'zylo_fs_snapshot_v1',
      exported_at: this.lastTimestamp,
      manifest,
      base_map: baseMap,
      decisions,
      memories,
      episodes,
      receipts,
    };
    return projectBlindExportSnapshot(rawSnapshot, options);
  }

  /**
   * Idempotently pushes all persisted decisions and active memories from this
   * local folder to another `PcmStore` (e.g., cloud Railway `HttpMcpPcmStore` or
   * a cloned local `FileSystemPcmStore`) using deterministic sync idempotency keys.
   * Note: this migrates v1 snapshots by entity ID; post-sync edits to existing
   * memories are not overwritten as CRDT deltas.
   */
  async syncToStore(target: PcmStore): Promise<SyncToStoreResult> {
    const decisions = await this.readAllDecisions();
    const memories = (await this.readAllMemories()).filter((m) => m.status === 'active');

    let decisionsSynced = 0;
    let decisionsReplayed = 0;
    for (const d of decisions) {
      const res = await target.appendDecision({
        id: d.id,
        task_id: d.task_id,
        ...(d.project_id !== null ? { project_id: d.project_id } : {}),
        state_version_observed: d.state_version_observed,
        objective: d.objective,
        options: d.options,
        chosen_option: d.chosen_option,
        ...(d.selection_basis !== null ? { selection_basis: d.selection_basis } : {}),
        ...(d.assessment_confidence !== null ? { assessment_confidence: d.assessment_confidence } : {}),
        evidence_refs: d.evidence_refs,
        idempotency_key: `zylo:sync:decision:${d.id}`,
      });
      if (res.idempotent_replay) decisionsReplayed += 1;
      else decisionsSynced += 1;
    }

    let memoriesSynced = 0;
    let memoriesReplayed = 0;
    for (const m of memories) {
      const res = await target.createMemory({
        id: m.id,
        content: m.content,
        type: m.type,
        scope: m.scope,
        ...(m.project_id !== null ? { project_id: m.project_id } : {}),
        ...(m.task_id !== null ? { task_id: m.task_id } : {}),
        tags: m.tags,
        ...(m.source_type !== null ? { source_type: m.source_type } : {}),
        ...(m.source_ref !== null ? { source_ref: m.source_ref } : {}),
        ...(m.confidence !== null ? { confidence: m.confidence } : {}),
        privacy_classification: m.privacy_classification,
        ...(m.expires_at !== null ? { expires_at: m.expires_at } : {}),
        idempotency_key: `zylo:sync:memory:${m.id}`,
      });
      if (res.idempotent_replay) memoriesReplayed += 1;
      else memoriesSynced += 1;
    }

    return {
      decisions_synced: decisionsSynced,
      decisions_replayed: decisionsReplayed,
      memories_synced: memoriesSynced,
      memories_replayed: memoriesReplayed,
    };
  }

  /**
   * Idempotently pulls paginated decisions and active memories from another
   * `PcmStore` (e.g., cloud Railway `HttpMcpPcmStore` or another local folder)
   * into this local folder. Records already present locally with identical
   * content are counted as replayed; divergent content raises `CONFLICT`.
   */
  async pullFromStore(
    source: PcmStore,
    params: { readonly task_id: string; readonly project_id?: string; readonly include_expired?: boolean },
  ): Promise<SyncToStoreResult> {
    assertCleanPayload(params, 'pullFromStore');
    if (typeof params.task_id !== 'string' || params.task_id.trim().length === 0) {
      throw new PcmStoreError('INVALID_INPUT', 'task_id must be a non-empty string');
    }
    const pageSize = 100;
    const maxPages = 100;

    const remoteDecisions: PcmDecisionRecord[] = [];
    for (let page = 0; page < maxPages; page++) {
      const batch = await source.listDecisions({
        task_id: params.task_id,
        limit: pageSize,
        offset: page * pageSize,
      });
      remoteDecisions.push(...batch);
      if (batch.length < pageSize) break;
    }

    const remoteMemories: PcmMemoryRecord[] = [];
    for (let page = 0; page < maxPages; page++) {
      const batch = await source.searchMemories({
        task_id: params.task_id,
        ...(params.project_id !== undefined ? { project_id: params.project_id } : {}),
        ...(params.include_expired !== undefined ? { include_expired: params.include_expired } : {}),
        limit: pageSize,
        offset: page * pageSize,
      });
      remoteMemories.push(...batch);
      if (batch.length < pageSize) break;
    }

    const localDecisionById = new Map((await this.readAllDecisions()).map((d) => [d.id, d]));
    const localMemoryById = new Map((await this.readAllMemories()).map((m) => [m.id, m]));

    let decisionsSynced = 0;
    let decisionsReplayed = 0;
    for (const d of remoteDecisions) {
      const existing = localDecisionById.get(d.id);
      if (existing) {
        if (
          existing.chosen_option === d.chosen_option &&
          existing.objective === d.objective &&
          existing.task_id === d.task_id
        ) {
          decisionsReplayed += 1;
          continue;
        }
        throw new PcmStoreError(
          'CONFLICT',
          `Local decision "${d.id}" diverges from remote decision during pullFromStore`,
        );
      }
      const res = await this.appendDecision({
        id: d.id,
        task_id: d.task_id,
        ...(d.project_id !== null ? { project_id: d.project_id } : {}),
        state_version_observed: d.state_version_observed,
        objective: d.objective,
        options: d.options,
        chosen_option: d.chosen_option,
        ...(d.selection_basis !== null ? { selection_basis: d.selection_basis } : {}),
        ...(d.assessment_confidence !== null ? { assessment_confidence: d.assessment_confidence } : {}),
        evidence_refs: d.evidence_refs,
        idempotency_key: `zylo:sync:decision:${d.id}`,
      });
      if (res.idempotent_replay) decisionsReplayed += 1;
      else decisionsSynced += 1;
    }

    let memoriesSynced = 0;
    let memoriesReplayed = 0;
    for (const m of remoteMemories) {
      const existing = localMemoryById.get(m.id);
      if (existing) {
        if (
          existing.content === m.content &&
          existing.type === m.type &&
          existing.scope === m.scope &&
          existing.status === m.status
        ) {
          memoriesReplayed += 1;
          continue;
        }
        throw new PcmStoreError(
          'CONFLICT',
          `Local memory "${m.id}" diverges from remote memory during pullFromStore`,
        );
      }
      const res = await this.createMemory({
        id: m.id,
        content: m.content,
        type: m.type,
        scope: m.scope,
        ...(m.project_id !== null ? { project_id: m.project_id } : {}),
        ...(m.task_id !== null ? { task_id: m.task_id } : {}),
        tags: m.tags,
        ...(m.source_type !== null ? { source_type: m.source_type } : {}),
        ...(m.source_ref !== null ? { source_ref: m.source_ref } : {}),
        ...(m.confidence !== null ? { confidence: m.confidence } : {}),
        privacy_classification: m.privacy_classification,
        ...(m.expires_at !== null ? { expires_at: m.expires_at } : {}),
        idempotency_key: `zylo:sync:memory:${m.id}`,
      });
      if (res.idempotent_replay) memoriesReplayed += 1;
      else memoriesSynced += 1;
    }

    return {
      decisions_synced: decisionsSynced,
      decisions_replayed: decisionsReplayed,
      memories_synced: memoriesSynced,
      memories_replayed: memoriesReplayed,
    };
  }
}
