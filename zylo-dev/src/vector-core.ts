import type { BaseMap } from 'zylo-core';
import { ZyloDevError } from './errors.js';
import { parseSafeJsonText } from './profile-core.js';

export const DEFAULT_VECTOR_DIM = 128;
export const DEFAULT_VECTOR_TOP_K = 4;

export type VectorBackendKind = 'sqlite' | 'json' | 'indexeddb' | 'opfs' | 'memory';

export interface VectorDocument {
  readonly id: string;
  readonly text: string;
  readonly vector?: readonly number[];
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface VectorSearchHit {
  readonly id: string;
  readonly text: string;
  readonly score: number;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly created_at: string;
}

/**
 * Shared runtime-agnostic VectorStore contract (qwen_rev_4).
 * Implemented by Node `sqlite`/`json`, pure-TS `indexeddb`/`opfs`/`memory`,
 * and future M2+ Rust `rusqlite` backends behind identical ranking semantics.
 */
export interface VectorStore {
  readonly backend: VectorBackendKind;
  readonly db_path: string;
  readonly dim: number;
  readonly vss_extension_loaded: boolean;
  upsert(doc: VectorDocument): Promise<void>;
  upsertMany(docs: readonly VectorDocument[]): Promise<number>;
  query(input: string | readonly number[], options?: { topK?: number; minScore?: number }): Promise<VectorSearchHit[]>;
  count(): Promise<number>;
  close(): Promise<void>;
}

export interface StoredVectorEntry {
  readonly id: string;
  readonly text: string;
  readonly vector: readonly number[];
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly created_at: string;
}

function fnv1a(str: string, seed = 0x811c9dc5): number {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function normalizeVector(vec: Float32Array): Float32Array {
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) sumSq += vec[i]! * vec[i]!;
  if (sumSq <= 0) return vec;
  const inv = 1 / Math.sqrt(sumSq);
  for (let i = 0; i < vec.length; i++) vec[i] = vec[i]! * inv;
  return vec;
}

/**
 * Deterministic, air-gapped local text embedding (L2-normalized signed feature hashing
 * over word unigrams, bigrams, and character trigrams). Requires zero network or external model.
 */
export function embedTextLocal(text: string, dim = DEFAULT_VECTOR_DIM): Float32Array {
  if (!Number.isSafeInteger(dim) || dim < 16 || dim > 4096) {
    throw new ZyloDevError('INVALID_VECTOR_DIM', `Vector dimension must be an integer between 16 and 4096 (got ${dim})`);
  }
  const vec = new Float32Array(dim);
  const cleaned = text.toLowerCase().replace(/[^a-z0-9\s]+/g, ' ').trim();
  if (!cleaned) return vec;
  const tokens = cleaned.split(/\s+/).filter(Boolean);

  const addFeature = (feat: string, weight: number): void => {
    const h = fnv1a(feat);
    const idx = h % dim;
    const sign = (fnv1a(feat, 0x9e3779b1) & 1) === 0 ? 1 : -1;
    vec[idx] = (vec[idx] ?? 0) + sign * weight;
  };

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!;
    addFeature(`w:${tok}`, 2.0);
    if (i + 1 < tokens.length) {
      addFeature(`b:${tok}_${tokens[i + 1]!}`, 1.25);
    }
    if (tok.length >= 3) {
      for (let j = 0; j + 3 <= tok.length; j++) {
        addFeature(`c:${tok.slice(j, j + 3)}`, 0.4);
      }
    }
  }
  return normalizeVector(vec);
}

export function validateFloatVector(raw: readonly number[], expectedDim: number): Float32Array {
  if (raw.length !== expectedDim) {
    throw new ZyloDevError(
      'VECTOR_DIM_MISMATCH',
      `Expected vector dimension ${expectedDim}, got ${raw.length}`,
    );
  }
  const out = new Float32Array(expectedDim);
  for (let i = 0; i < expectedDim; i++) {
    const v = raw[i];
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      throw new ZyloDevError('INVALID_VECTOR', `Vector element at index ${i} must be a finite number`);
    }
    out[i] = v;
  }
  return normalizeVector(out);
}

export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const av = a[i]!;
    const bv = b[i]!;
    dot += av * bv;
    normA += av * av;
    normB += bv * bv;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

export function rankExactCosineEntries(
  entries: Iterable<StoredVectorEntry>,
  input: string | readonly number[],
  dim: number,
  options?: { topK?: number; minScore?: number },
): VectorSearchHit[] {
  const topK = Math.max(1, Math.min(options?.topK ?? DEFAULT_VECTOR_TOP_K, 50));
  const minScore = options?.minScore ?? -1;
  const qVec = typeof input === 'string' ? embedTextLocal(input, dim) : validateFloatVector(input, dim);
  const hits: VectorSearchHit[] = [];
  for (const item of entries) {
    if (item.vector.length !== dim) continue;
    const score = cosineSimilarity(qVec, new Float32Array(item.vector));
    if (score >= minScore) {
      hits.push({
        id: item.id,
        text: item.text,
        score: Number(score.toFixed(6)),
        metadata: item.metadata,
        created_at: item.created_at,
      });
    }
  }
  hits.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  return hits.slice(0, topK);
}

function buildStoredEntry(doc: VectorDocument, dim: number): StoredVectorEntry {
  if (!doc.id || doc.id.trim().length === 0) {
    throw new ZyloDevError('INVALID_VECTOR', 'Vector document id must be a non-empty string');
  }
  const vec = doc.vector !== undefined ? validateFloatVector(doc.vector, dim) : embedTextLocal(doc.text, dim);
  const metaJson = JSON.stringify(doc.metadata ?? {});
  parseSafeJsonText(metaJson, 'vector_metadata');
  const safeMeta = JSON.parse(metaJson) as Record<string, unknown>;
  return {
    id: doc.id,
    text: doc.text,
    vector: [...vec],
    metadata: safeMeta,
    created_at: new Date().toISOString(),
  };
}

/**
 * Pure-TS JSON persistence contract used by OPFS and custom storage adapters.
 */
export interface VectorJsonPersistence {
  readText(): Promise<string | null>;
  writeText(text: string): Promise<void>;
  close?(): Promise<void>;
}

/**
 * Structural OPFS directory subset (compiles cleanly without DOM lib dependency).
 */
export interface OpfsFileWritableLike {
  write(data: string): Promise<void>;
  close(): Promise<void>;
}

export interface OpfsFileLike {
  text(): Promise<string>;
}

export interface OpfsFileHandleLike {
  getFile(): Promise<OpfsFileLike>;
  createWritable(): Promise<OpfsFileWritableLike>;
}

export interface OpfsDirectoryHandleLike {
  getFileHandle(name: string, options?: { create?: boolean }): Promise<OpfsFileHandleLike>;
}

/**
 * Structural IndexedDB subset (compiles cleanly without DOM lib dependency).
 */
export interface IdbRequestLike<T = unknown> {
  result: T;
  error: unknown;
  onsuccess: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
}

export interface IdbObjectStoreLike {
  put(value: unknown): IdbRequestLike<unknown>;
  getAll(): IdbRequestLike<unknown[]>;
  count(): IdbRequestLike<number>;
}

export interface IdbTransactionLike {
  objectStore(name: string): IdbObjectStoreLike;
  oncomplete: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onabort: ((ev: unknown) => void) | null;
  error: unknown;
}

export interface IdbDatabaseLike {
  readonly objectStoreNames: { contains(name: string): boolean };
  createObjectStore(name: string, options?: { keyPath?: string }): IdbObjectStoreLike;
  transaction(storeNames: string | readonly string[], mode?: 'readonly' | 'readwrite'): IdbTransactionLike;
  close(): void;
}

export interface IdbOpenRequestLike extends IdbRequestLike<IdbDatabaseLike> {
  onupgradeneeded: ((ev: unknown) => void) | null;
}

export interface IdbFactoryLike {
  open(name: string, version?: number): IdbOpenRequestLike;
}

export const MAX_PORTABLE_VECTOR_BYTES = 32 * 1024 * 1024;
const DEFAULT_IDB_STORE_NAME = 'vectors';

function parseStoredPayload(raw: string, dim: number, label: string): Map<string, StoredVectorEntry> {
  if (raw.length > MAX_PORTABLE_VECTOR_BYTES) {
    throw new ZyloDevError('INVALID_VECTOR_DB', `${label} exceeds ${MAX_PORTABLE_VECTOR_BYTES} bytes`);
  }
  const parsed = parseSafeJsonText(raw, label) as { dim?: number; items?: StoredVectorEntry[] };
  if (parsed.dim !== undefined && parsed.dim !== dim) {
    throw new ZyloDevError('VECTOR_DIM_MISMATCH', `${label} dim ${parsed.dim} != ${dim}`);
  }
  const map = new Map<string, StoredVectorEntry>();
  for (const item of parsed.items ?? []) {
    if (item && typeof item.id === 'string' && Array.isArray(item.vector) && item.vector.length === dim) {
      map.set(item.id, item);
    }
  }
  return map;
}

/**
 * Pure-TS exact-cosine VectorStore backed by an async JSON persistence adapter
 * (matches AC4 JSON fallback recall and ranking semantics identically).
 */
export async function openPortableJsonVectorStore(options: {
  backend: 'json' | 'opfs' | 'memory';
  dbPath: string;
  dim?: number;
  persistence: VectorJsonPersistence;
}): Promise<VectorStore> {
  const dim = options.dim ?? DEFAULT_VECTOR_DIM;
  if (!Number.isSafeInteger(dim) || dim < 16 || dim > 4096) {
    throw new ZyloDevError('INVALID_VECTOR_DIM', `Vector dimension must be an integer between 16 and 4096 (got ${dim})`);
  }
  const existing = await options.persistence.readText();
  const entries = existing !== null && existing.trim().length > 0
    ? parseStoredPayload(existing, dim, options.dbPath)
    : new Map<string, StoredVectorEntry>();

  const flush = async (): Promise<void> => {
    const payload = JSON.stringify({ version: '1.0.0', dim, items: [...entries.values()] });
    if (payload.length > MAX_PORTABLE_VECTOR_BYTES) {
      throw new ZyloDevError('INVALID_VECTOR_DB', `Vector store payload exceeds ${MAX_PORTABLE_VECTOR_BYTES} bytes`);
    }
    await options.persistence.writeText(payload);
  };

  return {
    backend: options.backend,
    db_path: options.dbPath,
    dim,
    vss_extension_loaded: false,
    async upsert(doc) {
      entries.set(doc.id, buildStoredEntry(doc, dim));
      await flush();
    },
    async upsertMany(docs) {
      const staged: StoredVectorEntry[] = [];
      for (const doc of docs) {
        staged.push(buildStoredEntry(doc, dim));
      }
      for (const entry of staged) {
        entries.set(entry.id, entry);
      }
      await flush();
      return staged.length;
    },
    async query(input, queryOptions) {
      return rankExactCosineEntries(entries.values(), input, dim, queryOptions);
    },
    async count() {
      return entries.size;
    },
    async close() {
      await options.persistence.close?.();
    },
  };
}

/**
 * In-memory exact-cosine VectorStore for runtime-agnostic tests and ephemeral WebView sessions.
 */
export async function openMemoryVectorStore(options?: { dbPath?: string; dim?: number }): Promise<VectorStore> {
  let blob: string | null = null;
  return openPortableJsonVectorStore({
    backend: 'memory',
    dbPath: options?.dbPath ?? 'memory://vectors',
    dim: options?.dim ?? DEFAULT_VECTOR_DIM,
    persistence: {
      async readText() {
        return blob;
      },
      async writeText(text) {
        blob = text;
      },
    },
  });
}

/**
 * Pure-TS OPFS-backed exact-cosine VectorStore for browser/Tauri WebView runtimes (qwen_rev_4).
 */
export async function openOpfsVectorStore(options: {
  directory: OpfsDirectoryHandleLike;
  fileName?: string;
  dim?: number;
}): Promise<VectorStore> {
  const fileName = options.fileName ?? 'zylo_vectors.json';
  if (fileName.includes('/') || fileName.includes('\\') || fileName.includes('..')) {
    throw new ZyloDevError('IMMUTABLE_PATH', `OPFS vector file name must be a bare filename (got "${fileName}")`);
  }
  const fileHandle = await options.directory.getFileHandle(fileName, { create: true });
  return openPortableJsonVectorStore({
    backend: 'opfs',
    dbPath: `opfs://${fileName}`,
    dim: options.dim ?? DEFAULT_VECTOR_DIM,
    persistence: {
      async readText() {
        const file = await fileHandle.getFile();
        const text = await file.text();
        return text.trim().length > 0 ? text : null;
      },
      async writeText(text) {
        const writable = await fileHandle.createWritable();
        try {
          await writable.write(text);
        } finally {
          await writable.close();
        }
      },
    },
  });
}

function awaitIdbRequest<T>(req: IdbRequestLike<T>, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(new ZyloDevError('INVALID_VECTOR_DB', `${label} failed: ${String(req.error ?? 'unknown')}`));
  });
}

function awaitIdbTx(tx: IdbTransactionLike, label: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(new ZyloDevError('INVALID_VECTOR_DB', `${label} failed: ${String(tx.error ?? 'unknown')}`));
    tx.onabort = () => reject(new ZyloDevError('INVALID_VECTOR_DB', `${label} aborted: ${String(tx.error ?? 'unknown')}`));
  });
}

/**
 * Pure-TS IndexedDB-backed exact-cosine VectorStore for browser/Tauri WebView runtimes (qwen_rev_4).
 * Reuses the exact same cosine similarity, rounding, and deterministic tie-break as AC4 sqlite/json.
 */
export async function openIndexedDbVectorStore(options?: {
  indexedDb?: IdbFactoryLike;
  dbName?: string;
  storeName?: string;
  dim?: number;
}): Promise<VectorStore> {
  const dim = options?.dim ?? DEFAULT_VECTOR_DIM;
  if (!Number.isSafeInteger(dim) || dim < 16 || dim > 4096) {
    throw new ZyloDevError('INVALID_VECTOR_DIM', `Vector dimension must be an integer between 16 and 4096 (got ${dim})`);
  }
  const dbName = options?.dbName ?? 'zylo_vectors';
  const storeName = options?.storeName ?? DEFAULT_IDB_STORE_NAME;
  const factory =
    options?.indexedDb ??
    ((globalThis as { indexedDB?: IdbFactoryLike }).indexedDB);
  if (!factory || typeof factory.open !== 'function') {
    throw new ZyloDevError('INDEXEDDB_UNAVAILABLE', 'IndexedDB factory is unavailable in this runtime');
  }

  const openReq = factory.open(dbName, 1);
  openReq.onupgradeneeded = () => {
    const upgradeDb = openReq.result;
    if (!upgradeDb.objectStoreNames.contains(storeName)) {
      upgradeDb.createObjectStore(storeName, { keyPath: 'id' });
    }
  };
  const db = await awaitIdbRequest(openReq, 'indexedDB.open');

  return {
    backend: 'indexeddb',
    db_path: `indexeddb://${dbName}/${storeName}`,
    dim,
    vss_extension_loaded: false,
    async upsert(doc) {
      const entry = { ...buildStoredEntry(doc, dim), dim };
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      store.put(entry);
      await awaitIdbTx(tx, 'indexedDB.upsert');
    },
    async upsertMany(docs) {
      const entries = docs.map((doc) => ({ ...buildStoredEntry(doc, dim), dim }));
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      for (const entry of entries) {
        store.put(entry);
      }
      await awaitIdbTx(tx, 'indexedDB.upsertMany');
      return entries.length;
    },
    async query(input, queryOptions) {
      const tx = db.transaction(storeName, 'readonly');
      const rawRows = await awaitIdbRequest(tx.objectStore(storeName).getAll(), 'indexedDB.getAll');
      const entries: StoredVectorEntry[] = [];
      for (const raw of rawRows) {
        const rec = raw as (StoredVectorEntry & { dim?: number }) | null;
        if (
          rec &&
          typeof rec.id === 'string' &&
          typeof rec.text === 'string' &&
          Array.isArray(rec.vector) &&
          rec.vector.length === dim &&
          (rec.dim === undefined || rec.dim === dim)
        ) {
          entries.push(rec);
        }
      }
      return rankExactCosineEntries(entries, input, dim, queryOptions);
    },
    async count() {
      const tx = db.transaction(storeName, 'readonly');
      return awaitIdbRequest(tx.objectStore(storeName).count(), 'indexedDB.count');
    },
    async close() {
      db.close();
    },
  };
}

/**
 * Extracts read-only text documents from a Zylo BaseMap for infinite-memory offline indexing.
 * Never mutates the input BaseMap object or any file in the world directory.
 */
export function buildBaseMapVectorDocs(baseMap: BaseMap): VectorDocument[] {
  const docs: VectorDocument[] = [];
  for (const [id, node] of Object.entries(baseMap.nodes ?? {})) {
    const rec = node as unknown as Record<string, unknown>;
    const tagsText = Array.isArray(rec['tags']) ? rec['tags'].filter((t) => typeof t === 'string').join(' ') : '';
    const summaryParts = [
      typeof rec['title'] === 'string' ? rec['title'] : '',
      typeof rec['kind'] === 'string' ? `(${rec['kind']})` : '',
      typeof rec['target_path'] === 'string' ? rec['target_path'] : '',
      tagsText,
    ].filter(Boolean);
    const data = rec['data'];
    if (data && typeof data === 'object') {
      try {
        summaryParts.push(JSON.stringify(data));
      } catch {
        // ignore unserializable metadata
      }
    }
    const text = summaryParts.join(' ').trim() || id;
    docs.push({
      id: `base:${id}`,
      text,
      metadata: {
        source: 'base_map',
        node_id: id,
        kind: typeof rec['kind'] === 'string' ? rec['kind'] : 'node',
        base_map_id: baseMap.base_map_id,
      },
    });
  }
  return docs;
}
