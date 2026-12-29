import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { ZyloDevError } from './errors.js';
import { parseSafeJsonText, type VectorBackend } from './profile-core.js';
import {
  DEFAULT_VECTOR_DIM,
  DEFAULT_VECTOR_TOP_K,
  MAX_PORTABLE_VECTOR_BYTES,
  cosineSimilarity,
  embedTextLocal,
  openIndexedDbVectorStore,
  openMemoryVectorStore,
  openOpfsVectorStore,
  openPortableJsonVectorStore,
  validateFloatVector,
  type VectorDocument,
  type VectorSearchHit,
  type VectorStore,
} from './vector-core.js';

export * from './vector-core.js';

const PROTECTED_CORE_FILES = new Set(['base_map.json', 'manifest.json', 'renderer.json', '.zylo_lock']);

export interface LocalVectorStore extends VectorStore {
  readonly backend: 'sqlite' | 'json';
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
  const store = await openPortableJsonVectorStore({
    backend: 'json',
    dbPath,
    dim,
    persistence: {
      async readText() {
        try {
          const st = await fs.lstat(dbPath);
          if (st.size > MAX_PORTABLE_VECTOR_BYTES) {
            throw new ZyloDevError('INVALID_VECTOR_DB', `JSON vector store exceeds ${MAX_PORTABLE_VECTOR_BYTES} bytes`);
          }
          return await fs.readFile(dbPath, 'utf8');
        } catch (err) {
          if (isEnoent(err)) return null;
          throw err;
        }
      },
      async writeText(text) {
        const tmp = `${dbPath}.tmp.${process.pid}.${Date.now()}`;
        await fs.writeFile(tmp, text, 'utf8');
        await fs.rename(tmp, dbPath);
      },
    },
  });
  return store as LocalVectorStore;
}

export async function openLocalVectorStore(options: {
  worldDir?: string;
  dbPath?: string;
  backend?: VectorBackend;
  dim?: number;
  vssExtensionPath?: string | null;
}): Promise<VectorStore> {
  const dim = options.dim ?? DEFAULT_VECTOR_DIM;
  const backend = options.backend ?? 'auto';
  if (backend === 'memory') {
    return openMemoryVectorStore({ dbPath: options.dbPath ?? 'memory://vectors', dim });
  }
  if (backend === 'indexeddb') {
    return openIndexedDbVectorStore({ dim });
  }
  if (backend === 'opfs') {
    throw new ZyloDevError(
      'OPFS_HANDLE_REQUIRED',
      'Use openOpfsVectorStore({ directory }) directly in browser/WebView runtimes',
    );
  }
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

export { openOpfsVectorStore, openIndexedDbVectorStore, openMemoryVectorStore };
