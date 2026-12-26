import { randomBytes } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { PcmStoreError, type FsAdapter } from 'zylo-core';

export const MAX_STORE_FILE_BYTES = 16 * 1024 * 1024;
const utf8FatalDecoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export function isEnoent(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 'ENOENT'
  );
}

export function isEloop(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 'ELOOP'
  );
}

export function isEexist(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 'EEXIST'
  );
}

/**
 * Opens a regular file without following symlinks (`O_NOFOLLOW`) or blocking
 * on FIFOs (`O_NONBLOCK`), enforces a byte cap, and decodes UTF-8 fatally with
 * `ignoreBOM: true` so leading BOM bytes are preserved for strict JSON checks.
 */
export async function readUtf8RegularFileNoFollow(
  absPath: string,
  label: string,
  maxBytes: number = MAX_STORE_FILE_BYTES,
): Promise<string> {
  const preStat = await fs.lstat(absPath);
  if (preStat.isSymbolicLink()) {
    throw new PcmStoreError('SYMLINK_REJECTED', `Symlink rejected at "${label}"`);
  }
  if (!preStat.isFile()) {
    throw new PcmStoreError('INVALID_INPUT', `Expected regular file at "${label}"`);
  }
  if (preStat.size > maxBytes) {
    throw new PcmStoreError(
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
      throw new PcmStoreError('SYMLINK_REJECTED', `Symlink rejected while opening "${label}"`);
    }
    throw err;
  }

  try {
    const stat = await handle.stat();
    if (!stat.isFile()) {
      throw new PcmStoreError('INVALID_INPUT', `Expected regular file at "${label}"`);
    }
    if (stat.size > maxBytes) {
      throw new PcmStoreError(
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
        throw new PcmStoreError(
          'FILE_TOO_LARGE',
          `File "${label}" exceeded limit of ${maxBytes} bytes while reading`,
        );
      }
      chunks.push(Buffer.from(buf.subarray(0, bytesRead)));
    }

    const combined = Buffer.concat(chunks, total);
    try {
      return utf8FatalDecoder.decode(combined);
    } catch {
      throw new PcmStoreError('INVALID_UTF8', `File "${label}" contains invalid UTF-8 bytes`);
    }
  } finally {
    await handle.close().catch(() => undefined);
  }
}

/**
 * Node.js 22 `FsAdapter` for `zylo-dev`, strictly implementing the public
 * `FsAdapter` interface from `zylo-core`.
 *
 * Security guarantees:
 * - Rejects null bytes, control chars, backslashes, absolute paths, and `..` traversal.
 * - Rejects symlinked `rootDir` (including dangling symlinks) via `lstat(resolvedRoot)`
 *   and rejects symlinks anywhere inside `rootDir`.
 * - Reads files with `O_NOFOLLOW | O_NONBLOCK`, fatal UTF-8 decoding (`ignoreBOM: true`),
 *   and size limits to prevent symlink-swap/FIFO hangs and OOMs.
 * - Performs atomic temp-file (`wx`) + `rename` writes and `O_NOFOLLOW` appends.
 */
export function createNodeFsAdapter(rootDir: string): FsAdapter {
  if (
    typeof rootDir !== 'string' ||
    rootDir.trim().length === 0 ||
    rootDir.includes('\0') ||
    /[\x00-\x1F\x7F]/.test(rootDir)
  ) {
    throw new PcmStoreError('INVALID_CONFIG', 'rootDir must be a non-empty directory path');
  }
  const resolvedRoot = path.resolve(rootDir);

  async function ensureRootNotSymlink(): Promise<string> {
    let rootStat;
    try {
      rootStat = await fs.lstat(resolvedRoot);
    } catch (err) {
      if (isEnoent(err)) {
        return resolvedRoot;
      }
      throw err;
    }
    if (rootStat.isSymbolicLink()) {
      throw new PcmStoreError('INVALID_INPUT', `Symlink rootDir rejected: "${rootDir}"`);
    }
    if (!rootStat.isDirectory()) {
      throw new PcmStoreError('INVALID_INPUT', `rootDir is not a directory: "${rootDir}"`);
    }
    return fs.realpath(resolvedRoot);
  }

  async function resolveSafePath(relPath: string): Promise<string> {
    if (
      typeof relPath !== 'string' ||
      relPath.length === 0 ||
      relPath.includes('\0') ||
      relPath.includes('\\') ||
      /[\x00-\x1F\x7F]/.test(relPath)
    ) {
      throw new PcmStoreError('INVALID_INPUT', 'Invalid relative filesystem path');
    }
    if (path.isAbsolute(relPath)) {
      throw new PcmStoreError('INVALID_INPUT', `Absolute paths are forbidden: "${relPath}"`);
    }
    const normalized = path.normalize(relPath);
    if (normalized === '..' || normalized.startsWith(`..${path.sep}`)) {
      throw new PcmStoreError('INVALID_INPUT', `Path traversal rejected: "${relPath}"`);
    }

    const rootReal = await ensureRootNotSymlink();
    const target = path.resolve(resolvedRoot, normalized);
    if (target !== resolvedRoot && !target.startsWith(`${resolvedRoot}${path.sep}`)) {
      throw new PcmStoreError('INVALID_INPUT', `Resolved path escaped rootDir: "${relPath}"`);
    }

    let checkPath = target;
    while (checkPath !== resolvedRoot) {
      try {
        const stat = await fs.lstat(checkPath);
        if (stat.isSymbolicLink()) {
          throw new PcmStoreError('INVALID_INPUT', `Symlink path rejected inside store: "${relPath}"`);
        }
        const real = await fs.realpath(checkPath);
        if (real !== rootReal && !real.startsWith(`${rootReal}${path.sep}`)) {
          throw new PcmStoreError('INVALID_INPUT', `Realpath escaped rootDir: "${relPath}"`);
        }
      } catch (err) {
        if (!isEnoent(err)) throw err;
      }
      const parent = path.dirname(checkPath);
      if (parent === checkPath) break;
      checkPath = parent;
    }

    return target;
  }

  return {
    async ensureDir(relDir: string): Promise<void> {
      await ensureRootNotSymlink();
      const target = await resolveSafePath(relDir);
      await fs.mkdir(target, { recursive: true });
    },

    async readFileUtf8(relPath: string): Promise<string | null> {
      const target = await resolveSafePath(relPath);
      try {
        return await readUtf8RegularFileNoFollow(target, relPath);
      } catch (err) {
        if (isEnoent(err)) return null;
        throw err;
      }
    },

    async writeFileAtomicUtf8(relPath: string, content: string): Promise<void> {
      const target = await resolveSafePath(relPath);
      await fs.mkdir(path.dirname(target), { recursive: true });
      const nonce = `${process.pid}-${Date.now()}-${randomBytes(4).toString('hex')}`;
      const tmpPath = `${target}.tmp.${nonce}`;
      try {
        await fs.writeFile(tmpPath, content, { encoding: 'utf8', flag: 'wx' });
        await fs.rename(tmpPath, target);
      } catch (err) {
        await fs.unlink(tmpPath).catch(() => undefined);
        throw err;
      }
    },

    async createFileExclusiveUtf8(relPath: string, content: string): Promise<void> {
      const target = await resolveSafePath(relPath);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, content, { encoding: 'utf8', flag: 'wx' });
    },

    async appendFileUtf8(relPath: string, content: string): Promise<void> {
      const target = await resolveSafePath(relPath);
      await fs.mkdir(path.dirname(target), { recursive: true });
      const flags =
        fsConstants.O_WRONLY |
        fsConstants.O_APPEND |
        fsConstants.O_CREAT |
        (typeof fsConstants.O_NOFOLLOW === 'number' ? fsConstants.O_NOFOLLOW : 0);
      const handle = await fs.open(target, flags, 0o644);
      try {
        await handle.writeFile(content, 'utf8');
      } finally {
        await handle.close().catch(() => undefined);
      }
    },

    async deleteFile(relPath: string): Promise<boolean> {
      const target = await resolveSafePath(relPath);
      try {
        await fs.unlink(target);
        return true;
      } catch (err) {
        if (isEnoent(err)) return false;
        throw err;
      }
    },

    async listFiles(relDir: string): Promise<readonly string[]> {
      const target = await resolveSafePath(relDir);
      try {
        const entries = await fs.readdir(target, { withFileTypes: true });
        return entries
          .filter((e) => e.isFile())
          .map((e) => e.name)
          .sort();
      } catch (err) {
        if (isEnoent(err)) return [];
        throw err;
      }
    },
  };
}

/**
 * Wraps an `FsAdapter` so every mutating method throws `READ_ONLY_STORE`.
 * Guarantees `zylo-dev check` cannot modify a world folder under any codepath.
 */
export function createReadOnlyFsAdapter(inner: FsAdapter): FsAdapter {
  const deny = (op: string): never => {
    throw new PcmStoreError('READ_ONLY_STORE', `Refusing mutating operation "${op}" in read-only check mode`);
  };
  return {
    readFileUtf8: (relPath) => inner.readFileUtf8(relPath),
    listFiles: (relDir) => inner.listFiles(relDir),
    writeFileAtomicUtf8: async () => deny('writeFileAtomicUtf8'),
    createFileExclusiveUtf8: async () => deny('createFileExclusiveUtf8'),
    appendFileUtf8: async () => deny('appendFileUtf8'),
    deleteFile: async () => deny('deleteFile'),
    ensureDir: async () => deny('ensureDir'),
  };
}
