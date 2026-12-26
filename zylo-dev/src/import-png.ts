import { inflateSync } from 'node:zlib';
import { ZyloDevError } from './init.js';
import {
  MAX_PNG_CHUNKS,
  MAX_PNG_DECOMPRESSED_BYTES,
  decodeBase64Strict,
  decodeUtf8Fatal,
  parseStrictImportJson,
  sha256Hex,
  type IgnoredChunkRecord,
  type ImportWarning,
} from './import-common.js';

export const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// Standard IEEE 802.3 CRC-32 lookup table (clean-room, zero deps).
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

export function computeCrc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export interface PngTextChunk {
  readonly chunk_type: 'tEXt' | 'zTXt' | 'iTXt';
  readonly keyword: string;
  readonly text: string;
  readonly bytes: number;
  readonly sha256: string;
  readonly language_tag?: string;
  readonly translated_keyword?: string;
  readonly compressed: boolean;
}

export interface ExtractedPngCardData {
  readonly selectedKeyword: 'ccv3' | 'chara';
  readonly selectedChunkType: 'tEXt' | 'zTXt' | 'iTXt';
  readonly parsedJson: unknown;
  readonly selectedChunkSha256: string;
  readonly selectedChunkBytes: number;
  readonly overriddenCharaJson: unknown | null;
  readonly otherTextChunks: readonly PngTextChunk[];
  readonly ignoredOrOverriddenChunks: readonly IgnoredChunkRecord[];
  readonly warnings: readonly ImportWarning[];
  readonly totalChunks: number;
  readonly totalDecompressedBytes: number;
}

export function isPngBuffer(buf: Buffer): boolean {
  return buf.length >= PNG_SIGNATURE.length && buf.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE);
}

function inflateWithBudget(
  compressed: Buffer,
  remainingBudget: number,
  label: string,
): Buffer {
  if (remainingBudget <= 0) {
    throw new ZyloDevError(
      'PNG_DECOMPRESSION_LIMIT',
      `PNG cumulative decompression budget (${MAX_PNG_DECOMPRESSED_BYTES} bytes) exhausted before "${label}"`,
    );
  }
  try {
    return inflateSync(compressed, { maxOutputLength: remainingBudget });
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';
    if (code === 'ERR_BUFFER_TOO_LARGE') {
      throw new ZyloDevError(
        'PNG_DECOMPRESSION_LIMIT',
        `Compressed PNG chunk "${label}" exceeded decompression cap (${remainingBudget} bytes remaining)`,
      );
    }
    throw new ZyloDevError(
      'PNG_CORRUPT_ZLIB',
      `Failed to decompress zlib data in PNG chunk "${label}"`,
    );
  }
}

function validateKeyword(keyword: string, chunkType: string): void {
  if (keyword.length === 0 || keyword.length > 79) {
    throw new ZyloDevError(
      'PNG_INVALID_TEXT_CHUNK',
      `Invalid ${chunkType} keyword length (${keyword.length}); expected 1..79 bytes`,
    );
  }
}

function parseTextChunk(
  chunkType: 'tEXt' | 'zTXt' | 'iTXt',
  data: Buffer,
  remainingBudget: number,
  label: string,
): { chunk: PngTextChunk; decompressedBytes: number } {
  const nulIdx = data.indexOf(0x00);
  if (nulIdx < 0) {
    throw new ZyloDevError('PNG_INVALID_TEXT_CHUNK', `Missing NUL separator in ${chunkType} chunk`);
  }
  const keyword = data.subarray(0, nulIdx).toString('latin1');
  validateKeyword(keyword, chunkType);

  if (chunkType === 'tEXt') {
    const textBuf = data.subarray(nulIdx + 1);
    const text = textBuf.toString('latin1');
    return {
      chunk: {
        chunk_type: 'tEXt',
        keyword,
        text,
        bytes: textBuf.length,
        sha256: sha256Hex(textBuf),
        compressed: false,
      },
      decompressedBytes: 0,
    };
  }

  if (chunkType === 'zTXt') {
    if (nulIdx + 1 >= data.length) {
      throw new ZyloDevError('PNG_INVALID_TEXT_CHUNK', `Truncated zTXt chunk "${keyword}"`);
    }
    const method = data[nulIdx + 1]!;
    if (method !== 0) {
      throw new ZyloDevError(
        'PNG_UNSUPPORTED_COMPRESSION',
        `Unsupported zTXt compression method ${method} in "${keyword}"`,
      );
    }
    const compressed = data.subarray(nulIdx + 2);
    const inflated = inflateWithBudget(compressed, remainingBudget, `${label}:${keyword}`);
    return {
      chunk: {
        chunk_type: 'zTXt',
        keyword,
        text: inflated.toString('latin1'),
        bytes: inflated.length,
        sha256: sha256Hex(inflated),
        compressed: true,
      },
      decompressedBytes: inflated.length,
    };
  }

  // iTXt: keyword\0 compressionFlag(1) compressionMethod(1) langTag\0 translatedKeyword\0 text
  if (nulIdx + 2 >= data.length) {
    throw new ZyloDevError('PNG_INVALID_TEXT_CHUNK', `Truncated iTXt header for "${keyword}"`);
  }
  const compressionFlag = data[nulIdx + 1]!;
  const compressionMethod = data[nulIdx + 2]!;
  if (compressionFlag !== 0 && compressionFlag !== 1) {
    throw new ZyloDevError(
      'PNG_INVALID_TEXT_CHUNK',
      `Invalid iTXt compression flag ${compressionFlag} in "${keyword}"`,
    );
  }
  if (compressionFlag === 1 && compressionMethod !== 0) {
    throw new ZyloDevError(
      'PNG_UNSUPPORTED_COMPRESSION',
      `Unsupported iTXt compression method ${compressionMethod} in "${keyword}"`,
    );
  }

  const langEnd = data.indexOf(0x00, nulIdx + 3);
  if (langEnd < 0) {
    throw new ZyloDevError('PNG_INVALID_TEXT_CHUNK', `Missing iTXt language terminator in "${keyword}"`);
  }
  const languageTag = data.subarray(nulIdx + 3, langEnd).toString('latin1');

  const transEnd = data.indexOf(0x00, langEnd + 1);
  if (transEnd < 0) {
    throw new ZyloDevError(
      'PNG_INVALID_TEXT_CHUNK',
      `Missing iTXt translated keyword terminator in "${keyword}"`,
    );
  }
  const translatedKeyword = decodeUtf8Fatal(
    data.subarray(langEnd + 1, transEnd),
    `${label}:${keyword}.translated_keyword`,
  );

  const payload = data.subarray(transEnd + 1);
  if (compressionFlag === 1) {
    const inflated = inflateWithBudget(payload, remainingBudget, `${label}:${keyword}`);
    const text = decodeUtf8Fatal(inflated, `${label}:${keyword}`);
    return {
      chunk: {
        chunk_type: 'iTXt',
        keyword,
        text,
        bytes: inflated.length,
        sha256: sha256Hex(inflated),
        ...(languageTag ? { language_tag: languageTag } : {}),
        ...(translatedKeyword ? { translated_keyword: translatedKeyword } : {}),
        compressed: true,
      },
      decompressedBytes: inflated.length,
    };
  }

  const text = decodeUtf8Fatal(payload, `${label}:${keyword}`);
  return {
    chunk: {
      chunk_type: 'iTXt',
      keyword,
      text,
      bytes: payload.length,
      sha256: sha256Hex(payload),
      ...(languageTag ? { language_tag: languageTag } : {}),
      ...(translatedKeyword ? { translated_keyword: translatedKeyword } : {}),
      compressed: false,
    },
    decompressedBytes: 0,
  };
}

/**
 * Clean-room PNG chunk reader for Character Card V2/V3 metadata (`ccv3` / `chara`).
 * Strictly validates signature, `IHDR` first chunk, CRC-32 per chunk, chunk bounds,
 * `IEND` terminator (rejecting trailing bytes), chunk count, and cumulative zlib
 * decompression budget.
 */
export function extractPngCharacterCardData(buf: Buffer, label: string): ExtractedPngCardData {
  if (!isPngBuffer(buf)) {
    throw new ZyloDevError('INVALID_PNG', `"${label}" does not start with a valid PNG signature`);
  }

  const warnings: ImportWarning[] = [];
  const ignoredOrOverriddenChunks: IgnoredChunkRecord[] = [];
  const otherTextChunks: PngTextChunk[] = [];

  let charaChunk: PngTextChunk | null = null;
  let ccv3Chunk: PngTextChunk | null = null;

  let offset = PNG_SIGNATURE.length;
  let chunkCount = 0;
  let sawIhdr = false;
  let sawIend = false;
  let totalDecompressed = 0;

  while (offset < buf.length) {
    if (chunkCount >= MAX_PNG_CHUNKS) {
      throw new ZyloDevError(
        'PNG_TOO_MANY_CHUNKS',
        `"${label}" exceeds max PNG chunk limit (${MAX_PNG_CHUNKS})`,
      );
    }
    if (offset + 12 > buf.length) {
      throw new ZyloDevError('PNG_TRUNCATED', `Truncated PNG chunk header in "${label}" at byte ${offset}`);
    }

    const length = buf.readUInt32BE(offset);
    const typeBuf = buf.subarray(offset + 4, offset + 8);
    for (let i = 0; i < 4; i++) {
      const byte = typeBuf[i]!;
      const isAlpha = (byte >= 0x41 && byte <= 0x5a) || (byte >= 0x61 && byte <= 0x7a);
      if (!isAlpha) {
        throw new ZyloDevError('PNG_INVALID_CHUNK_TYPE', `Invalid PNG chunk type byte at offset ${offset + 4 + i}`);
      }
    }
    const chunkType = typeBuf.toString('ascii');
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    const crcOffset = dataEnd;
    if (crcOffset + 4 > buf.length) {
      throw new ZyloDevError(
        'PNG_TRUNCATED',
        `Truncated PNG chunk "${chunkType}" in "${label}" (claims ${length} bytes at offset ${offset})`,
      );
    }

    const crcInput = buf.subarray(offset + 4, crcOffset);
    const expectedCrc = buf.readUInt32BE(crcOffset);
    const actualCrc = computeCrc32(crcInput);
    if (actualCrc !== expectedCrc) {
      throw new ZyloDevError(
        'PNG_BAD_CRC',
        `CRC-32 mismatch in PNG chunk "${chunkType}" in "${label}" (expected 0x${expectedCrc.toString(16)}, got 0x${actualCrc.toString(16)})`,
      );
    }

    const data = buf.subarray(dataStart, dataEnd);
    chunkCount += 1;

    if (chunkCount === 1) {
      if (chunkType !== 'IHDR' || length !== 13) {
        throw new ZyloDevError('PNG_INVALID_HEADER', `First PNG chunk in "${label}" must be 13-byte IHDR`);
      }
      sawIhdr = true;
    } else if (chunkType === 'IHDR') {
      throw new ZyloDevError('PNG_INVALID_HEADER', `Duplicate IHDR chunk in "${label}"`);
    }

    if (chunkType === 'tEXt' || chunkType === 'zTXt' || chunkType === 'iTXt') {
      const remaining = MAX_PNG_DECOMPRESSED_BYTES - totalDecompressed;
      const parsed = parseTextChunk(chunkType, data, remaining, label);
      totalDecompressed += parsed.decompressedBytes;
      const chunk = parsed.chunk;

      if (chunk.keyword === 'ccv3') {
        if (ccv3Chunk !== null) {
          if (ccv3Chunk.sha256 === chunk.sha256) {
            warnings.push({
              code: 'PNG_DUPLICATE_IDENTICAL_CHUNK',
              path: `${label}:ccv3`,
              message: 'Duplicate identical "ccv3" chunk deduplicated',
            });
          } else {
            throw new ZyloDevError(
              'PNG_CONFLICTING_CARD_CHUNKS',
              `Conflicting duplicate "ccv3" chunks found in "${label}"`,
            );
          }
        } else {
          ccv3Chunk = chunk;
        }
      } else if (chunk.keyword === 'chara') {
        if (charaChunk !== null) {
          if (charaChunk.sha256 === chunk.sha256) {
            warnings.push({
              code: 'PNG_DUPLICATE_IDENTICAL_CHUNK',
              path: `${label}:chara`,
              message: 'Duplicate identical "chara" chunk deduplicated',
            });
          } else {
            throw new ZyloDevError(
              'PNG_CONFLICTING_CARD_CHUNKS',
              `Conflicting duplicate "chara" chunks found in "${label}"`,
            );
          }
        } else {
          charaChunk = chunk;
        }
      } else {
        if (chunk.keyword.toLowerCase() === 'chara' || chunk.keyword.toLowerCase() === 'ccv3') {
          warnings.push({
            code: 'PNG_CASE_VARIANT_KEYWORD',
            path: `${label}:${chunk.keyword}`,
            message: `Non-canonical keyword casing "${chunk.keyword}" preserved under other text metadata`,
          });
        }
        otherTextChunks.push(chunk);
        ignoredOrOverriddenChunks.push({
          chunk_type: chunk.chunk_type,
          keyword: chunk.keyword,
          reason: 'non_card_text_chunk_preserved_as_metadata',
          bytes: chunk.bytes,
          sha256: chunk.sha256,
        });
      }
    }

    offset = crcOffset + 4;
    if (chunkType === 'IEND') {
      if (length !== 0) {
        throw new ZyloDevError('PNG_INVALID_IEND', `IEND chunk in "${label}" must have length 0`);
      }
      sawIend = true;
      break;
    }
  }

  if (!sawIhdr || !sawIend) {
    throw new ZyloDevError('PNG_TRUNCATED', `PNG "${label}" is missing required IHDR or IEND chunk`);
  }
  if (offset < buf.length) {
    throw new ZyloDevError(
      'PNG_TRAILING_DATA',
      `PNG "${label}" contains ${buf.length - offset} unexpected trailing byte(s) after IEND`,
    );
  }

  if (ccv3Chunk === null && charaChunk === null) {
    throw new ZyloDevError(
      'PNG_MISSING_CARD_METADATA',
      `PNG "${label}" contains neither "ccv3" nor "chara" metadata chunk`,
    );
  }

  const decodeCardChunk = (chunk: PngTextChunk): unknown => {
    const rawBytes = decodeBase64Strict(chunk.text, `${label}:${chunk.keyword}`);
    const jsonText = decodeUtf8Fatal(rawBytes, `${label}:${chunk.keyword}`);
    return parseStrictImportJson(jsonText, `${label}:${chunk.keyword}`);
  };

  let selected: PngTextChunk;
  let overriddenCharaJson: unknown | null = null;
  if (ccv3Chunk !== null) {
    selected = ccv3Chunk;
    if (charaChunk !== null) {
      ignoredOrOverriddenChunks.push({
        chunk_type: charaChunk.chunk_type,
        keyword: 'chara',
        reason: 'overridden_by_ccv3_chunk',
        bytes: charaChunk.bytes,
        sha256: charaChunk.sha256,
      });
      warnings.push({
        code: 'PNG_CHARA_OVERRIDDEN_BY_CCV3',
        path: `${label}:chara`,
        message: 'Both "ccv3" and "chara" chunks were present; "ccv3" selected and "chara" recorded in provenance',
      });
      try {
        overriddenCharaJson = decodeCardChunk(charaChunk);
      } catch (err) {
        warnings.push({
          code: 'PNG_OVERRIDDEN_CHARA_UNPARSEABLE',
          path: `${label}:chara`,
          message: `Overridden "chara" chunk could not be decoded as valid JSON: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    }
  } else {
    selected = charaChunk!;
  }

  const parsedJson = decodeCardChunk(selected);
  return {
    selectedKeyword: selected.keyword as 'ccv3' | 'chara',
    selectedChunkType: selected.chunk_type,
    parsedJson,
    selectedChunkSha256: selected.sha256,
    selectedChunkBytes: selected.bytes,
    overriddenCharaJson,
    otherTextChunks,
    ignoredOrOverriddenChunks,
    warnings,
    totalChunks: chunkCount,
    totalDecompressedBytes: totalDecompressed,
  };
}
