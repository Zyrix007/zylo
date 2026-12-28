import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { BaseMap } from 'zylo-core';
import { ZyloDevError } from './init.js';
import { parseSafeJsonText, type VectorBackend } from './profiles.js';

export const DEFAULT_VECTOR_DIM = 128;
export const DEFAULT_VECTOR_TOP_K = 4;
const MAX_JSON_VECTOR_BYTES = 32 * 1024 * 1024;
const PROTECTED_CORE_FILES = new Set(['base_map.json', 'manifest.json', 'renderer.json', '.zylo_lock']);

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

export interface LocalVectorStore {
  readonly backend: 'sqlite' | 'json';
  readonly db_path: string;
  readonly dim: number;
  readonly vss_extension_loaded: boolean;
  upsert(doc: VectorDocument): Promise<void>;
  upsertMany(docs: readonly VectorDocument[]): Promise<number>;
  query(input: string | readonly number[], options?: { topK?: number; minScore?: number }): Promise<VectorSearchHit[]>;
  count(): Promise<number>;
  close(): Promise<void>;
}

interface StoredJsonEntry {
  id: string;
  text: string;
  vector: number[];
  metadata: Record<string, unknown>;
  created_at: string;
}

function fnv1a(str: string, seed = 0x811c9dc5): number {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function normalizeVector(vec: Float32Array): Float32Array {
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

function validateFloatVector(raw: readonly number[], expectedDim: number): Float32Array {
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

function cosineSimilarity(a: Float32Array, b: Float32Array): number {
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

function isEnoent(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 'ENOENT';
}

function assertSafeVectorDbPath(dbPath: string, worldDir?: string): string {
  const resolved = path.resolve(dbPath);
  const base = path.basename(resolved);
  if (PROTECTED_CORE_FILES.has(base)) {
    throw new ZyloDevError(
      'IMMUTABLE_PATH',
      `Vector store path "${resolved}" must not target protected world file "${base}"`,
    );
  }
  if (worldDir) {
    const currentReportDir = path.resolve(worldDir, 'current_report');
    const rel = path.relative(currentReportDir, resolved);
    if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) {
      throw new ZyloDevError(
        'IMMUTABLE_PATH',
        `Vector store path "${resolved}" must not reside inside current_report/`,
      );
    }
  }
  return resolved;
}

async function assertNoSymlinkPath(filePath: string): Promise<void> {
  try {
    const st = await fs.lstat(filePath);
    if (st.isSymbolicLink()) {
      throw new ZyloDevError('SYMLINK_DETECTED', `Symlink rejected at vector store path "${filePath}"`);
    }
    if (!st.isFile()) {
      throw new ZyloDevError('INVALID_VECTOR_DB', `Vector store path is not a regular file: "${filePath}"`);
    }
  } catch (err) {
    if (!isEnoent(err)) throw err;
  }
}

function toBlob(vec: Float32Array): Uint8Array {
  return new Uint8Array(vec.buffer.slice(vec.byteOffset, vec.byteOffset + vec.byteLength));
}

function fromBlob(raw: unknown, expectedDim: number): Float32Array {
  if (raw instanceof Uint8Array) {
    if (raw.byteLength !== expectedDim * 4) {
      throw new ZyloDevError('VECTOR_DIM_MISMATCH', `Stored vector blob size ${raw.byteLength} != ${expectedDim * 4}`);
    }
    const copy = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
    return new Float32Array(copy);
  }
  throw new ZyloDevError('INVALID_VECTOR_DB', 'Stored vector column is not binary BLOB');
}

function parseMetadata(raw: string): Record<string, unknown> {
  try {
    const parsed: unknown = parseSafeJsonText(raw, 'vector_metadata');
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // ignore corrupt metadata
  }
  return {};
}

async function openSqliteVectorStore(
  dbPath: string,
  dim: number,
  vssExtensionPath?: string | null,
): Promise<LocalVectorStore> {
  const sqliteMod = await import('node:sqlite');
  const db = new sqliteMod.DatabaseSync(dbPath, {
    allowExtension: Boolean(vssExtensionPath),
  });
  let vssLoaded = false;
  if (vssExtensionPath) {
    await assertNoSymlinkPath(path.resolve(vssExtensionPath));
    db.loadExtension(path.resolve(vssExtensionPath));
    vssLoaded = true;
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS vectors (
      id TEXT PRIMARY KEY,
      text TEXT NOT NULL,
      vector BLOB NOT NULL,
      dim INTEGER NOT NULL,
      metadata_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    ) STRICT;
  `);

  const upsertStmt = db.prepare(`
    INSERT INTO vectors (id, text, vector, dim, metadata_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      text = excluded.text,
      vector = excluded.vector,
      dim = excluded.dim,
      metadata_json = excluded.metadata_json,
      created_at = excluded.created_at
  `);
  const selectAllStmt = db.prepare('SELECT id, text, vector, dim, metadata_json, created_at FROM vectors');
  const countStmt = db.prepare('SELECT COUNT(*) AS cnt FROM vectors');

  const writeOne = (doc: VectorDocument): void => {
    if (!doc.id || doc.id.trim().length === 0) {
      throw new ZyloDevError('INVALID_VECTOR', 'Vector document id must be a non-empty string');
    }
    const vec = doc.vector !== undefined ? validateFloatVector(doc.vector, dim) : embedTextLocal(doc.text, dim);
    const metaJson = JSON.stringify(doc.metadata ?? {});
    parseSafeJsonText(metaJson, 'vector_metadata');
    upsertStmt.run(doc.id, doc.text, toBlob(vec), dim, metaJson, new Date().toISOString());
  };

  return {
    backend: 'sqlite',
    db_path: dbPath,
    dim,
    vss_extension_loaded: vssLoaded,
    async upsert(doc) {
      writeOne(doc);
    },
    async upsertMany(docs) {
      db.exec('BEGIN');
      try {
        for (const doc of docs) writeOne(doc);
        db.exec('COMMIT');
        return docs.length;
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
    async query(input, options) {
      const topK = Math.max(1, Math.min(options?.topK ?? DEFAULT_VECTOR_TOP_K, 50));
      const minScore = options?.minScore ?? -1;
      const qVec = typeof input === 'string' ? embedTextLocal(input, dim) : validateFloatVector(input, dim);
      const rows = selectAllStmt.all() as Array<{
        id: string;
        text: string;
        vector: Uint8Array;
        dim: number;
        metadata_json: string;
        created_at: string;
      }>;
      const hits: VectorSearchHit[] = [];
      for (const row of rows) {
        if (row.dim !== dim) continue;
        const score = cosineSimilarity(qVec, fromBlob(row.vector, dim));
        if (score >= minScore) {
          hits.push({
            id: row.id,
            text: row.text,
            score: Number(score.toFixed(6)),
            metadata: parseMetadata(row.metadata_json),
            created_at: row.created_at,
          });
        }
      }
      hits.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
      return hits.slice(0, topK);
    },
    async count() {
      const row = countStmt.get() as { cnt?: number } | undefined;
      return Number(row?.cnt ?? 0);
    },
    async close() {
      db.close();
    },
  };
}

async function openJsonVectorStore(dbPath: string, dim: number): Promise<LocalVectorStore> {
  const entries = new Map<string, StoredJsonEntry>();
  try {
    const st = await fs.lstat(dbPath);
    if (st.size > MAX_JSON_VECTOR_BYTES) {
      throw new ZyloDevError('INVALID_VECTOR_DB', `JSON vector store exceeds ${MAX_JSON_VECTOR_BYTES} bytes`);
    }
    const raw = await fs.readFile(dbPath, 'utf8');
    const parsed = parseSafeJsonText(raw, 'vector_store.json') as { dim?: number; items?: StoredJsonEntry[] };
    if (parsed.dim !== undefined && parsed.dim !== dim) {
      throw new ZyloDevError('VECTOR_DIM_MISMATCH', `JSON vector store dim ${parsed.dim} != ${dim}`);
    }
    for (const item of parsed.items ?? []) {
      if (item && typeof item.id === 'string' && Array.isArray(item.vector) && item.vector.length === dim) {
        entries.set(item.id, item);
      }
    }
  } catch (err) {
    if (!isEnoent(err)) throw err;
  }

  const flush = async (): Promise<void> => {
    const tmp = `${dbPath}.tmp.${process.pid}.${Date.now()}`;
    const payload = JSON.stringify({ version: '1.0.0', dim, items: [...entries.values()] });
    await fs.writeFile(tmp, payload, 'utf8');
    await fs.rename(tmp, dbPath);
  };

  const stageOne = (doc: VectorDocument): void => {
    if (!doc.id || doc.id.trim().length === 0) {
      throw new ZyloDevError('INVALID_VECTOR', 'Vector document id must be a non-empty string');
    }
    const vec = doc.vector !== undefined ? validateFloatVector(doc.vector, dim) : embedTextLocal(doc.text, dim);
    entries.set(doc.id, {
      id: doc.id,
      text: doc.text,
      vector: [...vec],
      metadata: { ...(doc.metadata ?? {}) },
      created_at: new Date().toISOString(),
    });
  };

  return {
    backend: 'json',
    db_path: dbPath,
    dim,
    vss_extension_loaded: false,
    async upsert(doc) {
      stageOne(doc);
      await flush();
    },
    async upsertMany(docs) {
      for (const doc of docs) stageOne(doc);
      await flush();
      return docs.length;
    },
    async query(input, options) {
      const topK = Math.max(1, Math.min(options?.topK ?? DEFAULT_VECTOR_TOP_K, 50));
      const minScore = options?.minScore ?? -1;
      const qVec = typeof input === 'string' ? embedTextLocal(input, dim) : validateFloatVector(input, dim);
      const hits: VectorSearchHit[] = [];
      for (const item of entries.values()) {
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
    },
    async count() {
      return entries.size;
    },
    async close() {
      // Nothing to close for JSON store.
    },
  };
}

export async function openLocalVectorStore(options: {
  worldDir?: string;
  dbPath?: string;
  backend?: VectorBackend;
  dim?: number;
  vssExtensionPath?: string | null;
}): Promise<LocalVectorStore> {
  const dim = options.dim ?? DEFAULT_VECTOR_DIM;
  const backend = options.backend ?? 'auto';
  const defaultName = backend === 'json' ? 'vectors.json' : 'vectors.sqlite';
  const rawPath =
    options.dbPath ??
    (options.worldDir ? path.join(options.worldDir, 'bridge', defaultName) : path.join(process.cwd(), defaultName));
  const resolved = assertSafeVectorDbPath(rawPath, options.worldDir);
  await fs.mkdir(path.dirname(resolved), { recursive: true });
  await assertNoSymlinkPath(resolved);

  if (backend === 'json') {
    return openJsonVectorStore(resolved, dim);
  }
  try {
    return await openSqliteVectorStore(resolved, dim, options.vssExtensionPath);
  } catch (err) {
    if (backend === 'sqlite') {
      throw new ZyloDevError(
        'SQLITE_UNAVAILABLE',
        `SQLite vector backend failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    const jsonFallback = resolved.endsWith('.sqlite') ? resolved.replace(/\.sqlite$/, '.json') : `${resolved}.json`;
    await assertNoSymlinkPath(jsonFallback);
    return openJsonVectorStore(jsonFallback, dim);
  }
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
