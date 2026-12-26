import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { BaseMapNodeKind, JsonValue } from 'zylo-core';
import { ZyloDevError } from './init.js';
import { FORBIDDEN_KEYS } from './renderer.js';
import {
  ImportNodeRegistry,
  MAX_IMPORT_FILE_BYTES,
  MAX_IMPORT_TOTAL_BYTES,
  MAX_MARKDOWN_DEPTH,
  MAX_MARKDOWN_FILES,
  asciiCompare,
  hasPotentialDynamicMarkup,
  readImportTextFileNoFollow,
  sha256Hex,
  type ImportWarning,
  type MappedImportPayload,
  type PreservedFieldRecord,
  type SourceFileRecord,
  type UnsupportedFieldRecord,
} from './import-common.js';

interface FrontmatterResult {
  readonly data: Record<string, JsonValue>;
  readonly raw: string | null;
  readonly body: string;
  readonly complexConstructs: boolean;
}

function parseScalar(raw: string): JsonValue {
  const trimmed = raw.trim();
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (trimmed === 'null' || trimmed === '~') return null;
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    return trimmed.slice(1, -1);
  }
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(trimmed)) {
    const n = Number(trimmed);
    if (Number.isFinite(n)) return n;
  }
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    const inner = trimmed.slice(1, -1).trim();
    if (inner.length === 0) return [];
    return inner.split(',').map((item) => parseScalar(item));
  }
  return trimmed;
}

/**
 * YAML-lite frontmatter parser (`--- ... ---`).
 * Handles flat `key: value`, inline `[a, b]` arrays, and simple `- item` lists.
 * Complex YAML (nested maps, anchors, multiline scalars, tags) is preserved
 * verbatim as `raw_frontmatter` and flagged in provenance instead of mangled.
 */
function parseFrontmatter(
  text: string,
  relPath: string,
  warnings: ImportWarning[],
  unsupportedFields: UnsupportedFieldRecord[],
): FrontmatterResult {
  if (!text.startsWith('---\n')) {
    return { data: {}, raw: null, body: text, complexConstructs: false };
  }
  const closeIdx = text.indexOf('\n---', 4);
  if (closeIdx < 0) {
    return { data: {}, raw: null, body: text, complexConstructs: false };
  }
  const afterClose = closeIdx + 4;
  if (afterClose < text.length && text[afterClose] !== '\n') {
    return { data: {}, raw: null, body: text, complexConstructs: false };
  }

  const rawBlock = text.slice(4, closeIdx);
  const body = afterClose < text.length ? text.slice(afterClose + 1) : '';
  const data: Record<string, JsonValue> = {};
  let complexConstructs = false;
  let activeListKey: string | null = null;
  let activeList: JsonValue[] = [];

  const flushList = (): void => {
    if (activeListKey !== null) {
      data[activeListKey] = activeList;
      activeListKey = null;
      activeList = [];
    }
  };

  for (const line of rawBlock.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) continue;

    if (activeListKey !== null && /^\s*-\s+/.test(line)) {
      const itemText = line.replace(/^\s*-\s+/, '');
      if (/^(\s*[&*]|!!)/.test(itemText) || /:\s/.test(itemText)) {
        complexConstructs = true;
      }
      activeList.push(parseScalar(itemText));
      continue;
    }

    if (/^\s+/.test(line)) {
      complexConstructs = true;
      continue;
    }

    flushList();

    const kv = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (!kv) {
      complexConstructs = true;
      continue;
    }
    const key = kv[1]!;
    if (FORBIDDEN_KEYS.has(key)) {
      throw new ZyloDevError('FORBIDDEN_KEY', `Forbidden frontmatter key "${key}" in "${relPath}"`);
    }
    const valRaw = kv[2]!.trim();
    if (valRaw.length === 0) {
      activeListKey = key;
      activeList = [];
      continue;
    }
    if (/^[|>][+-]?$/.test(valRaw) || /^[&*]/.test(valRaw) || valRaw.startsWith('!!')) {
      complexConstructs = true;
      data[key] = valRaw;
      continue;
    }
    data[key] = parseScalar(valRaw);
  }
  flushList();

  if (Object.keys(data).length === 0 && !rawBlock.split('\n').some((l) => /^[A-Za-z0-9_-]+\s*:/.test(l))) {
    return { data: {}, raw: null, body: text, complexConstructs: false };
  }

  if (complexConstructs) {
    warnings.push({
      code: 'YAML_COMPLEX_CONSTRUCT_RAW_PRESERVED',
      path: `${relPath}#frontmatter`,
      message: 'Frontmatter contains YAML features outside the YAML-lite subset; raw frontmatter preserved verbatim',
    });
    unsupportedFields.push({
      field: `${relPath}#frontmatter`,
      reason: 'yaml_beyond_lite_subset_preserved_as_raw_frontmatter',
      preserved_at: null,
    });
  }

  return { data, raw: rawBlock, body, complexConstructs };
}

function extractWikiLinks(text: string): string[] {
  const regex = /\[\[([^\]|\r\n]+)(?:\|[^\]\r\n]+)?\]\]/g;
  const links = new Set<string>();
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const target = match[1]!.trim();
    if (target.length > 0) links.add(target);
  }
  return [...links].sort(asciiCompare);
}

interface MarkdownSection {
  readonly level: number;
  readonly heading: string;
  readonly parentHeadings: readonly string[];
  readonly content: string;
  readonly isPreamble: boolean;
}

/**
 * Splits Markdown by ATX headings (`#`–`######`) while ignoring `#` inside
 * fenced code blocks (`` ``` `` or `~~~`, matching fence char and length).
 */
function splitMarkdownByHeadings(body: string): MarkdownSection[] {
  const lines = body.split('\n');
  const sections: MarkdownSection[] = [];
  const headingStack: { level: number; text: string }[] = [];

  let currentLevel = 0;
  let currentHeading = '';
  let currentParents: string[] = [];
  let currentIsPreamble = true;
  let buffer: string[] = [];

  let fenceChar: string | null = null;
  let fenceLen = 0;

  const flush = (): void => {
    const joined = buffer.join('\n').trim();
    if (currentIsPreamble && joined.length === 0) {
      buffer = [];
      return;
    }
    sections.push({
      level: currentLevel,
      heading: currentHeading,
      parentHeadings: [...currentParents],
      content: joined,
      isPreamble: currentIsPreamble,
    });
    buffer = [];
  };

  for (const line of lines) {
    if (fenceChar !== null) {
      const closeMatch = new RegExp(`^ {0,3}${fenceChar}{${fenceLen},}[ \\t]*$`).exec(line);
      buffer.push(line);
      if (closeMatch) {
        fenceChar = null;
        fenceLen = 0;
      }
      continue;
    }

    const openMatch = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (openMatch) {
      const marker = openMatch[1]!;
      fenceChar = marker[0]!;
      fenceLen = marker.length;
      buffer.push(line);
      continue;
    }

    const headingMatch = /^ {0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+[ \t]*)?$/.exec(line);
    if (headingMatch) {
      flush();
      const level = headingMatch[1]!.length;
      const text = headingMatch[2]!.trim();
      while (headingStack.length > 0 && headingStack[headingStack.length - 1]!.level >= level) {
        headingStack.pop();
      }
      currentParents = headingStack.map((h) => h.text);
      headingStack.push({ level, text });
      currentLevel = level;
      currentHeading = text;
      currentIsPreamble = false;
      continue;
    }

    buffer.push(line);
  }
  flush();
  return sections;
}

function classifyMarkdownNode(
  frontmatter: Record<string, JsonValue>,
  title: string,
): { kind: BaseMapNodeKind; basis: string } {
  const fmKind = frontmatter['kind'] ?? frontmatter['type'];
  if (typeof fmKind === 'string') {
    const lower = fmKind.trim().toLowerCase();
    if (lower === 'character' || lower === 'npc') return { kind: 'character', basis: `frontmatter:${lower}` };
    if (lower === 'location' || lower === 'place') return { kind: 'location', basis: `frontmatter:${lower}` };
    if (lower === 'event' || lower === 'hook') return { kind: 'event', basis: `frontmatter:${lower}` };
    if (lower === 'world_fact' || lower === 'lore' || lower === 'wiki') {
      return { kind: 'world_fact', basis: `frontmatter:${lower}` };
    }
  }
  const trimmed = title.trim();
  if (/^(character|npc)\s*:/i.test(trimmed)) return { kind: 'character', basis: 'heading_prefix' };
  if (/^(location|place)\s*:/i.test(trimmed)) return { kind: 'location', basis: 'heading_prefix' };
  if (/^(event|hook)\s*:/i.test(trimmed)) return { kind: 'event', basis: 'heading_prefix' };
  return { kind: 'world_fact', basis: 'default_world_fact' };
}

function isMarkdownExt(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return lower.endsWith('.md') || lower.endsWith('.markdown');
}

function ingestMarkdownFile(params: {
  readonly relPath: string;
  readonly rawText: string;
  readonly registry: ImportNodeRegistry;
  readonly mappedFields: string[];
  readonly preservedRawFields: PreservedFieldRecord[];
  readonly unsupportedFields: UnsupportedFieldRecord[];
  readonly warnings: ImportWarning[];
}): { titleCandidate: string | null } {
  const { relPath, rawText, registry, mappedFields, preservedRawFields, unsupportedFields, warnings } = params;
  let text = rawText;
  if (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1);
    warnings.push({
      code: 'UTF8_BOM_STRIPPED',
      path: relPath,
      message: `Leading UTF-8 BOM stripped in "${relPath}"`,
    });
  }
  text = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  const fm = parseFrontmatter(text, relPath, warnings, unsupportedFields);
  const sections = splitMarkdownByHeadings(fm.body);
  const fileStem = path.basename(relPath, path.extname(relPath));

  if (sections.length === 0) {
    warnings.push({
      code: 'EMPTY_MARKDOWN_FILE',
      path: relPath,
      message: `Markdown file "${relPath}" had no body content`,
    });
    const node = registry.addNode({
      kind: classifyMarkdownNode(fm.data, fileStem).kind,
      preferredSlug: relPath.replace(/\.[^.]+$/, ''),
      fallbackSlug: fileStem || 'markdown_empty',
      title: typeof fm.data['title'] === 'string' && fm.data['title'].trim() ? fm.data['title'].trim() : fileStem,
      structural: false,
      data: {
        source_file: relPath,
        content: '',
        ...(Object.keys(fm.data).length > 0 ? { frontmatter: fm.data } : {}),
        ...(fm.raw !== null ? { raw_frontmatter: fm.raw } : {}),
      },
      tags: ['markdown', 'wiki'],
      warnings,
      sourcePath: relPath,
    });
    if (fm.complexConstructs) {
      patchUnsupportedPointer(unsupportedFields, `${relPath}#frontmatter`, `${node.target_path}.raw_frontmatter`);
    }
    return { titleCandidate: node.title };
  }

  let titleCandidate: string | null =
    typeof fm.data['title'] === 'string' && fm.data['title'].trim() ? fm.data['title'].trim() : null;

  for (let i = 0; i < sections.length; i++) {
    const sec = sections[i]!;
    const sectionTitle = sec.isPreamble
      ? sections.length === 1
        ? (typeof fm.data['title'] === 'string' && fm.data['title'].trim() ? fm.data['title'].trim() : fileStem)
        : `${fileStem} (Preamble)`
      : sec.heading;
    if (titleCandidate === null && !sec.isPreamble && sec.level === 1) {
      titleCandidate = sec.heading;
    }

    const { kind, basis } = classifyMarkdownNode(i === 0 ? fm.data : {}, sectionTitle);
    const wikilinks = extractWikiLinks(sec.content);
    const hasEmbedOrHtml = /!\[[^\]]*\]\([^)]+\)|<[a-zA-Z][^>]*>/.test(sec.content) || hasPotentialDynamicMarkup(sec.content);

    const data: Record<string, JsonValue> = {
      source_file: relPath,
      heading_level: sec.level,
      parent_headings: [...sec.parentHeadings],
      classification_basis: basis,
      content: sec.content,
      ...(wikilinks.length > 0 ? { wikilinks } : {}),
      ...(i === 0 && Object.keys(fm.data).length > 0 ? { frontmatter: fm.data } : {}),
      ...(i === 0 && fm.raw !== null && fm.complexConstructs ? { raw_frontmatter: fm.raw } : {}),
    };

    const rawTags = i === 0 && Array.isArray(fm.data['tags'])
      ? (fm.data['tags'] as JsonValue[]).filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
      : [];
    const nodeTags = new Set<string>(['markdown', 'wiki', ...rawTags]);

    const slugBase = sec.isPreamble
      ? sections.length === 1
        ? relPath.replace(/\.[^.]+$/, '')
        : `${relPath.replace(/\.[^.]+$/, '')}_preamble`
      : sec.parentHeadings.length > 0
        ? `${fileStem}_${sec.parentHeadings[sec.parentHeadings.length - 1]}_${sec.heading}`
        : `${fileStem}_${sec.heading}`;

    const node = registry.addNode({
      kind,
      preferredSlug: slugBase,
      fallbackSlug: `${fileStem}_sec_${i + 1}`,
      title: sectionTitle,
      structural: !sec.isPreamble || sections.length === 1,
      data,
      tags: [...nodeTags],
      warnings,
      sourcePath: `${relPath}#sec${i + 1}`,
    });

    if (i === 0 && fm.complexConstructs) {
      patchUnsupportedPointer(unsupportedFields, `${relPath}#frontmatter`, `${node.target_path}.raw_frontmatter`);
    }
    if (i === 0 && fm.raw !== null && !fm.complexConstructs) {
      preservedRawFields.push({
        field: `${relPath}#frontmatter`,
        stored_at: `${node.target_path}.frontmatter`,
        reason: 'yaml_lite_frontmatter_mapped',
      });
    }
    if (hasEmbedOrHtml) {
      unsupportedFields.push({
        field: `${relPath}#${sec.heading || 'preamble'}`,
        reason: 'markdown_html_or_image_embed_kept_as_inert_text',
        preserved_at: `${node.target_path}.content`,
      });
    }
    mappedFields.push(`${relPath}#${sec.heading || 'preamble'}`);
  }

  return { titleCandidate };
}

function patchUnsupportedPointer(
  unsupportedFields: UnsupportedFieldRecord[],
  field: string,
  preservedAt: string,
): void {
  for (let i = unsupportedFields.length - 1; i >= 0; i--) {
    const rec = unsupportedFields[i]!;
    if (rec.field === field && rec.preserved_at === null) {
      unsupportedFields[i] = { ...rec, preserved_at: preservedAt };
    }
  }
}

export async function importMarkdownSource(sourcePath: string): Promise<MappedImportPayload> {
  const resolved = path.resolve(sourcePath);
  const stat = await fs.lstat(resolved);
  if (stat.isSymbolicLink()) {
    throw new ZyloDevError('SYMLINK_REJECTED', `Symlink rejected at markdown source "${sourcePath}"`);
  }

  const registry = new ImportNodeRegistry();
  const mappedFields: string[] = [];
  const preservedRawFields: PreservedFieldRecord[] = [];
  const unsupportedFields: UnsupportedFieldRecord[] = [];
  const warnings: ImportWarning[] = [];
  const sourceFiles: SourceFileRecord[] = [];

  let suggestedTitle: string | null = null;
  let subformat = 'markdown_single';

  if (stat.isFile()) {
    const content = await readImportTextFileNoFollow(resolved, path.basename(resolved), MAX_IMPORT_FILE_BYTES);
    const bufBytes = Buffer.byteLength(content, 'utf8');
    sourceFiles.push({
      path: path.basename(resolved),
      bytes: bufBytes,
      sha256: sha256Hex(content),
    });
    const res = ingestMarkdownFile({
      relPath: path.basename(resolved),
      rawText: content,
      registry,
      mappedFields,
      preservedRawFields,
      unsupportedFields,
      warnings,
    });
    suggestedTitle = res.titleCandidate ?? path.basename(resolved, path.extname(resolved));
  } else if (stat.isDirectory()) {
    subformat = 'markdown_directory';
    let totalBytes = 0;
    let mdCount = 0;

    const walk = async (dirAbs: string, relDir: string, depth: number): Promise<void> => {
      if (depth > MAX_MARKDOWN_DEPTH) {
        throw new ZyloDevError(
          'MAX_DIR_DEPTH_EXCEEDED',
          `Markdown directory exceeds max recursion depth (${MAX_MARKDOWN_DEPTH}) at "${relDir}"`,
        );
      }
      const entries = (await fs.readdir(dirAbs)).sort(asciiCompare);
      for (const name of entries) {
        const full = path.join(dirAbs, name);
        const rel = relDir ? `${relDir}/${name}` : name;
        const entryStat = await fs.lstat(full);

        if (entryStat.isSymbolicLink()) {
          throw new ZyloDevError('SYMLINK_REJECTED', `Symlink rejected inside markdown dump at "${rel}"`);
        }
        if (name.startsWith('.')) {
          unsupportedFields.push({
            field: rel,
            reason: 'hidden_entry_skipped_not_traversed',
            preserved_at: null,
          });
          warnings.push({
            code: 'HIDDEN_ENTRY_SKIPPED',
            path: rel,
            message: `Hidden entry "${rel}" skipped during wiki import`,
          });
          continue;
        }
        if (entryStat.isDirectory()) {
          await walk(full, rel, depth + 1);
          continue;
        }
        if (!entryStat.isFile()) {
          throw new ZyloDevError('INVALID_ENTRY_TYPE', `Special non-regular file rejected at "${rel}"`);
        }
        if (!isMarkdownExt(name)) {
          unsupportedFields.push({
            field: rel,
            reason: 'non_markdown_file_skipped',
            preserved_at: null,
          });
          warnings.push({
            code: 'NON_MARKDOWN_SKIPPED',
            path: rel,
            message: `Non-Markdown file "${rel}" (${entryStat.size} bytes) skipped and flagged in provenance`,
          });
          continue;
        }

        mdCount += 1;
        if (mdCount > MAX_MARKDOWN_FILES) {
          throw new ZyloDevError(
            'TOO_MANY_FILES',
            `Markdown dump exceeds max file count (${MAX_MARKDOWN_FILES})`,
          );
        }

        const content = await readImportTextFileNoFollow(full, rel, MAX_IMPORT_FILE_BYTES);
        const bytes = Buffer.byteLength(content, 'utf8');
        totalBytes += bytes;
        if (totalBytes > MAX_IMPORT_TOTAL_BYTES) {
          throw new ZyloDevError(
            'IMPORT_TOO_LARGE',
            `Markdown dump exceeds total byte cap (${MAX_IMPORT_TOTAL_BYTES} bytes)`,
          );
        }

        sourceFiles.push({ path: rel, bytes, sha256: sha256Hex(content) });
        const res = ingestMarkdownFile({
          relPath: rel,
          rawText: content,
          registry,
          mappedFields,
          preservedRawFields,
          unsupportedFields,
          warnings,
        });
        if (suggestedTitle === null && res.titleCandidate) {
          suggestedTitle = res.titleCandidate;
        }
      }
    };

    await walk(resolved, '', 0);
    if (mdCount === 0) {
      throw new ZyloDevError(
        'EMPTY_SOURCE',
        `Markdown directory "${sourcePath}" contains zero .md/.markdown files`,
      );
    }
    suggestedTitle = path.basename(resolved) || suggestedTitle || 'Imported Wiki';
  } else {
    throw new ZyloDevError('INVALID_ENTRY_TYPE', `Expected regular file or directory at "${sourcePath}"`);
  }

  return {
    format: 'markdown',
    subformat,
    suggestedTitle: suggestedTitle ?? 'Imported Wiki',
    suggestedOrigin: 'wiki_import',
    suggestedAdherence: 'strict_bible',
    suggestedPreset: 'immersive_world',
    suggestedMaxActiveNpcs: 2,
    reasoning: [
      'Markdown/Wiki imports default to origin="wiki_import", adherence="strict_bible", preset="immersive_world".',
      'Headings inside fenced code blocks (``` / ~~~) are ignored; preambles, wikilinks, and YAML-lite frontmatter are preserved.',
    ],
    nodes: registry.nodes,
    sourceFiles,
    mappedFields,
    preservedRawFields,
    unsupportedFields,
    warnings,
    ignoredOrOverriddenChunks: [],
  };
}
