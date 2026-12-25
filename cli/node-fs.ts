import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { PcmStoreError, type FsAdapter } from '../src/pcm/index.js';

function isEnoent(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 'ENOENT'
  );
}

/**
 * Node.js 22 `FsAdapter` backing `FileSystemPcmStore`.
 * Strictly confines all paths inside `rootDir` (blocking traversal and
 * symlink escape attacks) and performs atomic temp-file + rename writes.
 */
export function createNodeFsAdapter(rootDir: string): FsAdapter {
  if (typeof rootDir !== 'string' || rootDir.trim().length === 0) {
    throw new PcmStoreError('INVALID_CONFIG', 'rootDir must be a non-empty directory path');
  }
  const resolvedRoot = path.resolve(rootDir);

  async function resolveSafePath(relPath: string): Promise<string> {
    if (
      typeof relPath !== 'string' ||
      relPath.length === 0 ||
      relPath.includes('\0') ||
      relPath.includes('\\')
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
    const target = path.resolve(resolvedRoot, normalized);
    if (target !== resolvedRoot && !target.startsWith(`${resolvedRoot}${path.sep}`)) {
      throw new PcmStoreError('INVALID_INPUT', `Resolved path escaped rootDir: "${relPath}"`);
    }

    // Reject symlinks escaping rootDir if any ancestor or leaf already exists.
    let rootReal = resolvedRoot;
    try {
      rootReal = await fs.realpath(resolvedRoot);
    } catch (err) {
      if (!isEnoent(err)) throw err;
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
      const target = await resolveSafePath(relDir);
      await fs.mkdir(target, { recursive: true });
    },

    async readFileUtf8(relPath: string): Promise<string | null> {
      const target = await resolveSafePath(relPath);
      try {
        return await fs.readFile(target, 'utf8');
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
      await fs.appendFile(target, content, 'utf8');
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
