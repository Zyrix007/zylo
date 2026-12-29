import { constants as fsConstants } from 'node:fs';
import * as fs from 'node:fs/promises';
import { PcmStoreError } from 'zylo-core';
import { ZyloDevError } from './errors.js';
import { MAX_IMPORT_FILE_BYTES, decodeBase64StrictBytes } from './import-core.js';
import { isEloop, readUtf8RegularFileNoFollow } from './node-fs.js';

export * from './import-core.js';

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
 * typed `ZyloDevError`.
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
 * Node Buffer wrapper around runtime-agnostic `decodeBase64StrictBytes`.
 */
export function decodeBase64Strict(raw: string, label: string): Buffer {
  return Buffer.from(decodeBase64StrictBytes(raw, label));
}
