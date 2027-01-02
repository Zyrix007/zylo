/**
 * Clean-room browser/WebView importer pipe connecting SAF `content://` staged bytes
 * (or web `<input type="file">`) directly into `zylo-bridge`'s zero-Node importers.
 *
 * Supports:
 * - SillyTavern V2/V3 Character Card JSON & PNG (`tEXt`/`iTXt` `ccv3`/`chara` chunks)
 * - Worldbook / Lorebook JSON
 * - Perchance JSON & TXT
 * - Markdown / Wiki notes -> deterministic `BaseMapNode` entries
 */
import {
  RULESET_PRESETS,
  createBaseMap,
  resolveRulesetManifest,
  type BaseMap,
  type BaseMapNode,
  type ZyloRulesetManifest,
} from 'zylo-core';
import {
  importAutoJsonTextPure,
  importCardJsonTextPure,
  importPerchanceTextPure,
  slugifySafeSegment,
  type PureWorldImportResult,
} from 'zylo-bridge';

export interface SimpleImportedWorld {
  readonly baseMap: BaseMap;
  readonly manifest: ZyloRulesetManifest;
  readonly format: string;
  readonly nodeCount: number;
  readonly title: string;
}

function fromBase64(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, '');
  const bin = globalThis.atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function bytesToUtf8(bytes: Uint8Array): string {
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

/**
 * Pure PNG `tEXt` / `iTXt` extractor for SillyTavern `ccv3` (preferred) and `chara` chunks.
 * Zero Node deps. Rejects non-PNG headers and respects bounded chunk traversal.
 */
export function extractPngCharacterCardJson(pngBytes: Uint8Array): string | null {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (pngBytes.length < 16) return null;
  for (let i = 0; i < sig.length; i += 1) {
    if (pngBytes[i] !== sig[i]) return null;
  }

  const view = new DataView(pngBytes.buffer, pngBytes.byteOffset, pngBytes.byteLength);
  let pos = 8;
  let ccv3Json: string | null = null;
  let charaJson: string | null = null;

  while (pos + 12 <= pngBytes.length) {
    const len = view.getUint32(pos, false);
    if (pos + 12 + len > pngBytes.length) break;
    const type = String.fromCharCode(
      pngBytes[pos + 4]!,
      pngBytes[pos + 5]!,
      pngBytes[pos + 6]!,
      pngBytes[pos + 7]!,
    );
    const data = pngBytes.subarray(pos + 8, pos + 8 + len);

    if (type === 'tEXt') {
      const nul = data.indexOf(0);
      if (nul > 0) {
        const keyword = bytesToUtf8(data.subarray(0, nul)).toLowerCase();
        if (keyword === 'ccv3' || keyword === 'chara') {
          const val = bytesToUtf8(data.subarray(nul + 1)).trim();
          try {
            const decoded = bytesToUtf8(fromBase64(val));
            if (keyword === 'ccv3') ccv3Json = decoded;
            else charaJson = decoded;
          } catch {
            // Skip malformed base64 chunk.
          }
        }
      }
    } else if (type === 'iTXt') {
      const nul1 = data.indexOf(0);
      if (nul1 > 0 && nul1 + 3 < data.length) {
        const keyword = bytesToUtf8(data.subarray(0, nul1)).toLowerCase();
        const compFlag = data[nul1 + 1]!;
        if ((keyword === 'ccv3' || keyword === 'chara') && compFlag === 0) {
          let p = nul1 + 3;
          const nul2 = data.indexOf(0, p);
          if (nul2 >= 0) {
            const nul3 = data.indexOf(0, nul2 + 1);
            if (nul3 >= 0) {
              const val = bytesToUtf8(data.subarray(nul3 + 1)).trim();
              try {
                const decoded = bytesToUtf8(fromBase64(val));
                if (keyword === 'ccv3') ccv3Json = decoded;
                else charaJson = decoded;
              } catch {
                // Skip malformed chunk.
              }
            }
          }
        }
      }
    } else if (type === 'IEND') {
      break;
    }
    pos += 12 + len;
  }

  return ccv3Json ?? charaJson;
}

export function importMarkdownToWorld(mdText: string, sourceLabel: string): SimpleImportedWorld {
  const titleBase = sourceLabel.replace(/\.(md|markdown|txt)$/i, '').replace(/[_-]+/g, ' ').trim() || 'Imported Notes';
  const slug = slugifySafeSegment(titleBase, 'md', 48);
  const sections = mdText.split(/\n(?=#{1,3}\s+)/);
  const nodes: Record<string, BaseMapNode> = {};
  let index = 0;

  for (const raw of sections) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    index += 1;
    const lines = trimmed.split('\n');
    const headingMatch = lines[0]?.match(/^#{1,3}\s+(.+)$/);
    const title = (headingMatch ? headingMatch[1] : `${titleBase} ${index}`)?.trim() || `Note ${index}`;
    const body = (headingMatch ? lines.slice(1).join('\n') : trimmed).trim();
    const nodeId = `node_md_${slug}_${index}`;
    nodes[nodeId] = {
      node_id: nodeId,
      kind: 'world_fact',
      target_path: `notes/${slug}/${index}`,
      title,
      data: {
        summary: body.slice(0, 1200),
        source_file: sourceLabel,
      },
      structural: false,
      tags: ['imported', 'markdown'],
    };
  }

  const baseMap = createBaseMap({
    schema_version: '1.0.0',
    base_map_id: `bmap_md_${slug}_v1`,
    project_id: `proj_${slug}`,
    version: 1,
    title: titleBase,
    created_at: new Date().toISOString(),
    nodes,
  });
  const preset = RULESET_PRESETS.immersive_world;
  const manifest = resolveRulesetManifest(preset, {
    id: `manifest_${slug}`,
    name: `${titleBase} Ruleset`,
  });

  return {
    baseMap,
    manifest,
    format: 'markdown',
    nodeCount: Object.keys(baseMap.nodes).length,
    title: baseMap.title,
  };
}

export function importCleanRoomPayload(input: {
  readonly fileName: string;
  readonly encoding: 'utf8' | 'base64';
  readonly data: string;
}): SimpleImportedWorld {
  const lower = input.fileName.toLowerCase();
  if (lower.endsWith('.png') || input.encoding === 'base64') {
    const bytes = fromBase64(input.data);
    const cardJson = extractPngCharacterCardJson(bytes);
    if (!cardJson) {
      throw new Error('PNG contains no readable SillyTavern chara or ccv3 metadata chunk.');
    }
    const res: PureWorldImportResult = importCardJsonTextPure(cardJson, input.fileName);
    return {
      baseMap: res.baseMap,
      manifest: res.manifest,
      format: `${res.provenance.source_format}_png`,
      nodeCount: Object.keys(res.baseMap.nodes).length,
      title: res.baseMap.title,
    };
  }

  if (lower.endsWith('.md') || lower.endsWith('.markdown')) {
    return importMarkdownToWorld(input.data, input.fileName);
  }

  const trimmed = input.data.trim();
  if (lower.endsWith('.json') || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const res = importAutoJsonTextPure(input.data, input.fileName);
    return {
      baseMap: res.baseMap,
      manifest: res.manifest,
      format: res.provenance.source_format,
      nodeCount: Object.keys(res.baseMap.nodes).length,
      title: res.baseMap.title,
    };
  }

  const perchance = importPerchanceTextPure(input.data, input.fileName);
  return {
    baseMap: perchance.baseMap,
    manifest: perchance.manifest,
    format: perchance.provenance.source_format,
    nodeCount: Object.keys(perchance.baseMap.nodes).length,
    title: perchance.baseMap.title,
  };
}
