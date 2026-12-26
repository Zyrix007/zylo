import type { JsonValue } from 'zylo-core';
import { ZyloDevError } from './init.js';
import { isPlainObject } from './renderer.js';
import {
  ImportNodeRegistry,
  asciiCompare,
  collectUnknownKeys,
  hasPotentialDynamicMarkup,
  prepareValueForBaseMap,
  sanitizeBaseMapTags,
  type ImportWarning,
  type MappedImportPayload,
  type PreservedFieldRecord,
  type SourceFileRecord,
  type UnsupportedFieldRecord,
} from './import-common.js';

const KNOWN_PERCHANCE_ROOT_KEYS = new Set([
  'name',
  'charName',
  'title',
  'persona',
  'description',
  'charDescription',
  'personality',
  'scenario',
  'setting',
  'instruction',
  'systemPrompt',
  'system_prompt',
  'reminder',
  'reminders',
  'reminderMessage',
  'style',
  'writingStyle',
  'summary',
  'initialMessages',
  'initial_messages',
  'firstMessage',
  'first_mes',
  'greeting',
  'starter',
  'mes_example',
  'exampleDialogue',
  'tags',
  'lore',
  'loreEntries',
  'world',
  'characters',
  'locations',
  'threads',
  'messages',
  'notes',
  'avatar',
]);

const KNOWN_PERCHANCE_CHAR_KEYS = new Set([
  'id',
  'name',
  'charName',
  'role',
  'description',
  'persona',
  'personality',
  'instruction',
  'systemPrompt',
  'reminder',
  'reminderMessage',
  'initialMessages',
  'firstMessage',
  'greeting',
  'exampleDialogue',
  'tags',
  'lore',
  'avatar',
  'notes',
  'writingStyle',
  'scenario',
]);

const TXT_KEY_MAP = new Map<string, string>([
  ['name', 'name'],
  ['character', 'name'],
  ['character name', 'name'],
  ['title', 'title'],
  ['persona', 'persona'],
  ['description', 'description'],
  ['personality', 'personality'],
  ['scenario', 'scenario'],
  ['setting', 'setting'],
  ['location', 'location'],
  ['lore', 'lore'],
  ['world', 'lore'],
  ['world info', 'lore'],
  ['first message', 'first_message'],
  ['greeting', 'first_message'],
  ['starter', 'first_message'],
  ['opening', 'first_message'],
  ['example', 'example'],
  ['example dialogue', 'example'],
  ['reminder', 'reminder'],
  ['reminders', 'reminder'],
  ['instruction', 'instruction'],
  ['system', 'instruction'],
  ['system prompt', 'instruction'],
  ['style', 'style'],
  ['writing style', 'style'],
  ['tags', 'tags'],
  ['notes', 'notes'],
  ['summary', 'summary'],
]);

export function looksLikePerchanceObject(value: unknown): boolean {
  if (Array.isArray(value)) {
    return (
      value.length > 0 &&
      value.every(
        (item) =>
          isPlainObject(item) &&
          ('persona' in item || 'charName' in item || 'charDescription' in item || 'initialMessages' in item || 'reminderMessage' in item),
      )
    );
  }
  if (!isPlainObject(value)) return false;
  return (
    Array.isArray(value['characters']) ||
    Array.isArray(value['threads']) ||
    Array.isArray(value['initialMessages']) ||
    'persona' in value ||
    'charName' in value ||
    'charDescription' in value ||
    'reminderMessage' in value ||
    'reminders' in value ||
    ('summary' in value && 'lore' in value)
  );
}

function scanPerchanceDynamicSyntax(
  value: unknown,
  fieldPath: string,
  storedAt: string,
  unsupportedFields: UnsupportedFieldRecord[],
): void {
  if (typeof value === 'string') {
    if (hasPotentialDynamicMarkup(value) || /\[[a-zA-Z_][a-zA-Z0-9_.]*\s*=/.test(value)) {
      unsupportedFields.push({
        field: fieldPath,
        reason: 'perchance_template_or_script_syntax_not_evaluated_preserved_verbatim',
        preserved_at: storedAt,
      });
    }
  } else if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      scanPerchanceDynamicSyntax(value[i], `${fieldPath}[${i}]`, storedAt, unsupportedFields);
    }
  }
}

function mapSinglePerchanceCharacter(params: {
  readonly obj: Record<string, unknown>;
  readonly sourcePath: string;
  readonly fallbackSlug: string;
  readonly registry: ImportNodeRegistry;
  readonly mappedFields: string[];
  readonly preservedRawFields: PreservedFieldRecord[];
  readonly unsupportedFields: UnsupportedFieldRecord[];
  readonly warnings: ImportWarning[];
}): string {
  const { obj, sourcePath, fallbackSlug, registry, mappedFields, preservedRawFields, unsupportedFields, warnings } = params;
  const rawName = typeof obj['name'] === 'string'
    ? obj['name']
    : typeof obj['charName'] === 'string'
      ? obj['charName']
      : '';
  const name = rawName.trim() || fallbackSlug;
  const tagInfo = sanitizeBaseMapTags(obj['tags'], `${sourcePath}.tags`, warnings);

  const data: Record<string, JsonValue> = {
    source_format: 'perchance',
    name: rawName || name,
  };
  for (const key of KNOWN_PERCHANCE_CHAR_KEYS) {
    if (key === 'tags' || !(key in obj)) continue;
    data[key] = prepareValueForBaseMap(obj[key], `${sourcePath}.${key}`, warnings);
    mappedFields.push(`${sourcePath}.${key}`);
  }
  if (tagInfo.rawPreserved) {
    data['raw_tags'] = prepareValueForBaseMap(obj['tags'], `${sourcePath}.tags`, warnings);
  }
  const extras = collectUnknownKeys(
    obj,
    KNOWN_PERCHANCE_CHAR_KEYS,
    sourcePath,
    `characters.<node>.extra_fields`,
    preservedRawFields,
    warnings,
  );
  if (extras) {
    data['extra_fields'] = extras;
  }

  const node = registry.addNode({
    kind: 'character',
    preferredSlug: name,
    fallbackSlug,
    title: name,
    structural: true,
    data,
    tags: ['perchance', ...tagInfo.tags],
    warnings,
    sourcePath,
  });

  if (extras) {
    for (let i = preservedRawFields.length - 1; i >= 0; i--) {
      const rec = preservedRawFields[i]!;
      if (rec.field.startsWith(`${sourcePath}.`) && rec.stored_at === 'characters.<node>.extra_fields') {
        preservedRawFields[i] = { ...rec, stored_at: `${node.target_path}.extra_fields` };
      }
    }
  }
  for (const key of Object.keys(obj)) {
    scanPerchanceDynamicSyntax(obj[key], `${sourcePath}.${key}`, `${node.target_path}.${key}`, unsupportedFields);
  }
  return node.node_id;
}

/**
 * Clean-room mapper for Perchance JSON character/story/chat exports.
 * Preserves characters, lore, locations, settings, threads/history, and every
 * unknown field without evaluating dynamic Perchance macros or scripts.
 */
export function importPerchanceJson(
  parsed: unknown,
  sourceFiles: readonly SourceFileRecord[],
): MappedImportPayload {
  const registry = new ImportNodeRegistry();
  const mappedFields: string[] = [];
  const preservedRawFields: PreservedFieldRecord[] = [];
  const unsupportedFields: UnsupportedFieldRecord[] = [];
  const warnings: ImportWarning[] = [];

  let charCount = 0;
  let suggestedTitle = 'Imported Perchance World';

  if (Array.isArray(parsed)) {
    for (let i = 0; i < parsed.length; i++) {
      const item = parsed[i];
      if (!isPlainObject(item)) {
        throw new ZyloDevError('INVALID_PERCHANCE', `Perchance array entry [${i}] must be a plain object`);
      }
      mapSinglePerchanceCharacter({
        obj: item,
        sourcePath: `perchance[${i}]`,
        fallbackSlug: `character_${i + 1}`,
        registry,
        mappedFields,
        preservedRawFields,
        unsupportedFields,
        warnings,
      });
      charCount += 1;
    }
    if (charCount === 1) {
      const first = Object.values(registry.nodes)[0];
      if (first) suggestedTitle = first.title;
    }
  } else if (isPlainObject(parsed)) {
    const titleCandidate =
      typeof parsed['title'] === 'string' && parsed['title'].trim().length > 0
        ? parsed['title'].trim()
        : typeof parsed['name'] === 'string' && parsed['name'].trim().length > 0
          ? parsed['name'].trim()
          : typeof parsed['charName'] === 'string' && parsed['charName'].trim().length > 0
            ? parsed['charName'].trim()
            : null;
    if (titleCandidate) suggestedTitle = titleCandidate;

    if (Array.isArray(parsed['characters'])) {
      for (let i = 0; i < parsed['characters'].length; i++) {
        const ch = parsed['characters'][i];
        if (!isPlainObject(ch)) {
          throw new ZyloDevError('INVALID_PERCHANCE', `characters[${i}] must be a plain object`);
        }
        mapSinglePerchanceCharacter({
          obj: ch,
          sourcePath: `perchance.characters[${i}]`,
          fallbackSlug: `character_${i + 1}`,
          registry,
          mappedFields,
          preservedRawFields,
          unsupportedFields,
          warnings,
        });
        charCount += 1;
      }
    } else if (
      'persona' in parsed ||
      'charDescription' in parsed ||
      'charName' in parsed ||
      'name' in parsed ||
      'description' in parsed
    ) {
      mapSinglePerchanceCharacter({
        obj: parsed,
        sourcePath: 'perchance',
        fallbackSlug: 'perchance_lead',
        registry,
        mappedFields,
        preservedRawFields,
        unsupportedFields,
        warnings,
      });
      charCount += 1;
    }

    // Lore items (array or plain object or string).
    if ('lore' in parsed || 'loreEntries' in parsed || 'world' in parsed) {
      const loreKey = 'lore' in parsed ? 'lore' : 'loreEntries' in parsed ? 'loreEntries' : 'world';
      const loreVal = parsed[loreKey];
      if (Array.isArray(loreVal)) {
        for (let i = 0; i < loreVal.length; i++) {
          const item = loreVal[i];
          const itemPath = `perchance.${loreKey}[${i}]`;
          if (typeof item === 'string') {
            const node = registry.addNode({
              kind: 'world_fact',
              preferredSlug: `lore_${i + 1}`,
              fallbackSlug: `lore_${i + 1}`,
              title: `Lore Entry ${i + 1}`,
              structural: true,
              data: { content: item },
              tags: ['perchance', 'lore'],
              warnings,
              sourcePath: itemPath,
            });
            scanPerchanceDynamicSyntax(item, itemPath, `${node.target_path}.content`, unsupportedFields);
          } else if (isPlainObject(item)) {
            const title =
              typeof item['title'] === 'string' && item['title'].trim().length > 0
                ? item['title'].trim()
                : typeof item['name'] === 'string' && item['name'].trim().length > 0
                  ? item['name'].trim()
                  : `Lore Entry ${i + 1}`;
            const node = registry.addNode({
              kind: 'world_fact',
              preferredSlug: title,
              fallbackSlug: `lore_${i + 1}`,
              title,
              structural: true,
              data: {
                entry: prepareValueForBaseMap(item, itemPath, warnings),
              },
              tags: ['perchance', 'lore'],
              warnings,
              sourcePath: itemPath,
            });
            scanPerchanceDynamicSyntax(item['text'] ?? item['content'] ?? '', itemPath, `${node.target_path}.entry`, unsupportedFields);
          } else {
            registry.addNode({
              kind: 'world_fact',
              preferredSlug: `lore_raw_${i + 1}`,
              fallbackSlug: `lore_raw_${i + 1}`,
              title: `Lore Entry ${i + 1}`,
              structural: false,
              data: { raw_value: prepareValueForBaseMap(item, itemPath, warnings) },
              tags: ['perchance', 'lore', 'raw_extra'],
              warnings,
              sourcePath: itemPath,
            });
          }
        }
      } else if (loreVal !== null && loreVal !== undefined) {
        const node = registry.addNode({
          kind: 'world_fact',
          preferredSlug: `world_lore`,
          fallbackSlug: `world_lore`,
          title: 'Imported Lore',
          structural: true,
          data: { content: prepareValueForBaseMap(loreVal, `perchance.${loreKey}`, warnings) },
          tags: ['perchance', 'lore'],
          warnings,
          sourcePath: `perchance.${loreKey}`,
        });
        scanPerchanceDynamicSyntax(loreVal, `perchance.${loreKey}`, `${node.target_path}.content`, unsupportedFields);
      }
      mappedFields.push(`perchance.${loreKey}`);
    }

    // Locations array if present.
    if (Array.isArray(parsed['locations'])) {
      for (let i = 0; i < parsed['locations'].length; i++) {
        const loc = parsed['locations'][i];
        const locPath = `perchance.locations[${i}]`;
        if (typeof loc === 'string') {
          registry.addNode({
            kind: 'location',
            preferredSlug: loc,
            fallbackSlug: `location_${i + 1}`,
            title: loc,
            structural: true,
            data: { description: loc },
            tags: ['perchance'],
            warnings,
            sourcePath: locPath,
          });
        } else if (isPlainObject(loc)) {
          const locName =
            typeof loc['name'] === 'string' && loc['name'].trim().length > 0
              ? loc['name'].trim()
              : `Location ${i + 1}`;
          registry.addNode({
            kind: 'location',
            preferredSlug: locName,
            fallbackSlug: `location_${i + 1}`,
            title: locName,
            structural: true,
            data: prepareValueForBaseMap(loc, locPath, warnings) as Record<string, JsonValue>,
            tags: ['perchance'],
            warnings,
            sourcePath: locPath,
          });
        }
      }
      mappedFields.push('perchance.locations');
    }

    // Settings/reminders/summary/scenario.
    const settingsData: Record<string, JsonValue> = {};
    for (const sk of ['scenario', 'setting', 'summary', 'instruction', 'systemPrompt', 'system_prompt', 'reminder', 'reminders', 'reminderMessage', 'style', 'writingStyle', 'notes'] as const) {
      if (sk in parsed) {
        settingsData[sk] = prepareValueForBaseMap(parsed[sk], `perchance.${sk}`, warnings);
        mappedFields.push(`perchance.${sk}`);
      }
    }
    if (Object.keys(settingsData).length > 0) {
      const settingsNode = registry.addNode({
        kind: 'world_fact',
        preferredSlug: 'perchance_settings',
        fallbackSlug: 'perchance_settings',
        title: 'Perchance Story Settings',
        structural: true,
        data: settingsData,
        tags: ['perchance', 'settings'],
        warnings,
        sourcePath: 'perchance.settings',
      });
      for (const sk of Object.keys(settingsData)) {
        scanPerchanceDynamicSyntax(parsed[sk], `perchance.${sk}`, `${settingsNode.target_path}.${sk}`, unsupportedFields);
      }
    }

    // Opening messages / starter.
    const starter = parsed['initialMessages'] ?? parsed['initial_messages'] ?? parsed['firstMessage'] ?? parsed['first_mes'] ?? parsed['greeting'] ?? parsed['starter'];
    if (starter !== undefined && starter !== null) {
      registry.addNode({
        kind: 'event',
        preferredSlug: 'opening_hook',
        fallbackSlug: 'opening_hook',
        title: 'Opening Starter',
        structural: true,
        data: {
          outcome: 'unresolved',
          starter: prepareValueForBaseMap(starter, 'perchance.starter', warnings),
        },
        tags: ['perchance', 'opening_hook'],
        warnings,
        sourcePath: 'perchance.starter',
      });
      mappedFields.push('perchance.starter');
    }

    // Threads / message transcripts preserved as archived event nodes (not live overlay).
    for (const tk of ['threads', 'messages'] as const) {
      if (tk in parsed && parsed[tk] !== null && parsed[tk] !== undefined) {
        const node = registry.addNode({
          kind: 'event',
          preferredSlug: `imported_${tk}`,
          fallbackSlug: `imported_${tk}`,
          title: `Imported ${tk === 'threads' ? 'Chat Threads' : 'Messages'} (Archived Reference)`,
          structural: false,
          data: {
            archived_transcript: true,
            payload: prepareValueForBaseMap(parsed[tk], `perchance.${tk}`, warnings),
          },
          tags: ['perchance', 'archived_transcript'],
          warnings,
          sourcePath: `perchance.${tk}`,
        });
        unsupportedFields.push({
          field: `perchance.${tk}`,
          reason: 'historical_chat_transcript_archived_not_replayed_into_current_report',
          preserved_at: node.target_path,
        });
        warnings.push({
          code: 'TRANSCRIPT_ARCHIVED_AS_REFERENCE',
          path: `perchance.${tk}`,
          message: `Imported ${tk} preserved as inert archived reference node "${node.target_path}"`,
        });
      }
    }

    // Any remaining unknown root keys preserved verbatim.
    const extras = collectUnknownKeys(
      parsed,
      KNOWN_PERCHANCE_ROOT_KEYS,
      'perchance',
      'world_facts.source_extras',
      preservedRawFields,
      warnings,
    );
    if (extras) {
      const extraNode = registry.addNode({
        kind: 'world_fact',
        preferredSlug: 'source_extras',
        fallbackSlug: 'source_extras',
        title: 'Perchance Unmapped Root Fields',
        structural: false,
        data: { extra_fields: extras },
        tags: ['perchance', 'provenance', 'raw_extra'],
        warnings,
        sourcePath: 'perchance',
      });
      for (let i = 0; i < preservedRawFields.length; i++) {
        const rec = preservedRawFields[i]!;
        if (rec.stored_at === 'world_facts.source_extras') {
          preservedRawFields[i] = { ...rec, stored_at: extraNode.target_path };
        }
      }
    }
  } else {
    throw new ZyloDevError('INVALID_PERCHANCE', 'Perchance JSON export must be a plain object or array');
  }

  if (registry.total === 0) {
    warnings.push({
      code: 'EMPTY_PERCHANCE_EXPORT',
      path: 'perchance',
      message: 'Perchance JSON contained no recognizable fields; preserved raw object',
    });
    registry.addNode({
      kind: 'world_fact',
      preferredSlug: 'raw_perchance',
      fallbackSlug: 'raw_perchance',
      title: 'Raw Perchance Export',
      structural: false,
      data: { raw_value: prepareValueForBaseMap(parsed, 'perchance', warnings) },
      tags: ['perchance', 'raw_extra'],
      warnings,
      sourcePath: 'perchance',
    });
  }

  const isMulti = charCount > 1;
  return {
    format: 'perchance',
    subformat: Array.isArray(parsed) ? 'perchance_json_array' : 'perchance_json_object',
    suggestedTitle,
    suggestedOrigin: isMulti ? 'wiki_import' : 'character_sheet',
    suggestedAdherence: 'balanced_canon',
    suggestedPreset: isMulti ? 'immersive_world' : 'single_character',
    suggestedMaxActiveNpcs: isMulti ? 2 : 1,
    reasoning: [
      isMulti
        ? `Multi-character Perchance export (${charCount} characters) maps to origin="wiki_import", preset="immersive_world".`
        : 'Single-character/story Perchance export maps to origin="character_sheet", preset="single_character".',
      'Dynamic Perchance macros/scripts ({a|b}, [x = ...], <script>) are never evaluated and remain inert data strings.',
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

interface TxtBlock {
  section: string | null;
  entries: Map<string, string[]>;
  unparsedLines: string[];
}

/**
 * Clean-room parser for structured Perchance `.txt` exports supporting
 * `[Section]` / `=== Section ===` headers, `---` / `***` record separators,
 * `Key: Value` labels with multi-line continuations, and freeform fallbacks.
 */
export function importPerchanceTxt(
  rawText: string,
  sourceFiles: readonly SourceFileRecord[],
): MappedImportPayload {
  const warnings: ImportWarning[] = [];
  const mappedFields: string[] = [];
  const preservedRawFields: PreservedFieldRecord[] = [];
  const unsupportedFields: UnsupportedFieldRecord[] = [];
  const registry = new ImportNodeRegistry();

  let text = rawText;
  if (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1);
    warnings.push({
      code: 'UTF8_BOM_STRIPPED',
      path: sourceFiles[0]?.path ?? 'source.txt',
      message: 'Leading UTF-8 BOM stripped before parsing structured text',
    });
  }
  if (text.trim().length === 0) {
    throw new ZyloDevError('EMPTY_SOURCE', 'Perchance .txt source file is empty');
  }

  const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const blocks: TxtBlock[] = [];
  let current: TxtBlock = { section: null, entries: new Map(), unparsedLines: [] };
  let activeKey: string | null = null;

  const flushBlock = (): void => {
    if (current.section !== null || current.entries.size > 0 || current.unparsedLines.length > 0) {
      blocks.push(current);
    }
    current = { section: null, entries: new Map(), unparsedLines: [] };
    activeKey = null;
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^(-{3,}|\*{3,})$/.test(trimmed)) {
      flushBlock();
      continue;
    }
    const bracketHeader = /^\[([^\]\r\n]{1,120})\]$/.exec(trimmed);
    const equalsHeader = /^={2,}\s*([^=\r\n]{1,120}?)\s*={2,}$/.exec(trimmed);
    if (bracketHeader || equalsHeader) {
      flushBlock();
      current.section = (bracketHeader?.[1] ?? equalsHeader?.[1] ?? '').trim();
      continue;
    }

    const kvMatch = /^([A-Za-z][A-Za-z0-9 _-]{0,40}):\s*(.*)$/.exec(line);
    if (kvMatch) {
      const rawKey = kvMatch[1]!.trim();
      const val = kvMatch[2]!;
      activeKey = rawKey;
      const existing = current.entries.get(rawKey) ?? [];
      existing.push(val);
      current.entries.set(rawKey, existing);
      continue;
    }

    if (activeKey !== null) {
      const existing = current.entries.get(activeKey)!;
      existing.push(line);
    } else if (trimmed.length > 0) {
      current.unparsedLines.push(line);
    }
  }
  flushBlock();

  let charCount = 0;
  let suggestedTitle = 'Imported Perchance Text';

  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i]!;
    const blockPath = `txt.block[${i}]`;
    const canonicalFields: Record<string, string> = {};
    const extraFields: Record<string, JsonValue> = {};

    for (const rawKey of [...block.entries.keys()].sort(asciiCompare)) {
      const joined = block.entries.get(rawKey)!.join('\n').trim();
      const mapped = TXT_KEY_MAP.get(rawKey.toLowerCase());
      if (mapped) {
        canonicalFields[mapped] = canonicalFields[mapped]
          ? `${canonicalFields[mapped]}\n\n${joined}`
          : joined;
        mappedFields.push(`${blockPath}.${rawKey}`);
      } else {
        extraFields[rawKey] = joined;
        preservedRawFields.push({
          field: `${blockPath}.${rawKey}`,
          stored_at: `block[${i}].extra_fields`,
          reason: 'unrecognized_txt_label_preserved',
        });
      }
    }

    const sectionLower = block.section?.toLowerCase() ?? '';
    const isLocation = sectionLower === 'location' || sectionLower === 'setting' || 'location' in canonicalFields && !('name' in canonicalFields);
    const isLore = sectionLower === 'lore' || sectionLower === 'world' || sectionLower === 'world info' || ('lore' in canonicalFields && !('name' in canonicalFields));
    const isCharacter =
      'name' in canonicalFields ||
      'persona' in canonicalFields ||
      'personality' in canonicalFields ||
      sectionLower === 'character' ||
      sectionLower.startsWith('character:');

    const rawTitle =
      canonicalFields['name'] ??
      canonicalFields['title'] ??
      block.section ??
      (isLocation ? `Location ${i + 1}` : isLore ? `Lore ${i + 1}` : `Imported Text Block ${i + 1}`);

    const data: Record<string, JsonValue> = {
      source_format: 'perchance_txt',
      ...(block.section ? { section: block.section } : {}),
      ...canonicalFields,
    };
    if (Object.keys(extraFields).length > 0) {
      data['extra_fields'] = extraFields;
    }
    if (block.unparsedLines.length > 0) {
      data['freeform_text'] = block.unparsedLines.join('\n');
      preservedRawFields.push({
        field: `${blockPath}.freeform_text`,
        stored_at: `block[${i}].freeform_text`,
        reason: 'freeform_text_outside_key_value_labels_preserved',
      });
      warnings.push({
        code: 'FREEFORM_TEXT_PRESERVED',
        path: blockPath,
        message: `Preserved ${block.unparsedLines.length} freeform line(s) outside Key: Value labels`,
      });
    }

    const tags = ['perchance', 'txt'];
    if (typeof canonicalFields['tags'] === 'string' && canonicalFields['tags'].length > 0) {
      const splitTags = canonicalFields['tags']
        .split(',')
        .map((t) => t.trim())
        .filter((t) => t.length > 0);
      for (const st of splitTags) {
        if (!tags.includes(st)) tags.push(st);
      }
    }

    const kind = isCharacter ? 'character' : isLocation ? 'location' : 'world_fact';
    const node = registry.addNode({
      kind,
      preferredSlug: rawTitle,
      fallbackSlug: `txt_block_${i + 1}`,
      title: rawTitle,
      structural: isCharacter || isLocation || isLore || Object.keys(canonicalFields).length > 0,
      data,
      tags,
      warnings,
      sourcePath: blockPath,
    });

    if (isCharacter) {
      charCount += 1;
      if (charCount === 1) suggestedTitle = node.title;
    } else if (suggestedTitle === 'Imported Perchance Text' && node.title !== `Imported Text Block ${i + 1}`) {
      suggestedTitle = node.title;
    }

    for (let j = 0; j < preservedRawFields.length; j++) {
      const rec = preservedRawFields[j]!;
      if (rec.stored_at === `block[${i}].extra_fields`) {
        preservedRawFields[j] = { ...rec, stored_at: `${node.target_path}.extra_fields` };
      } else if (rec.stored_at === `block[${i}].freeform_text`) {
        preservedRawFields[j] = { ...rec, stored_at: `${node.target_path}.freeform_text` };
      }
    }

    scanPerchanceDynamicSyntax(block.unparsedLines.join('\n'), `${blockPath}.freeform_text`, `${node.target_path}.freeform_text`, unsupportedFields);
    for (const [k, v] of Object.entries(canonicalFields)) {
      scanPerchanceDynamicSyntax(v, `${blockPath}.${k}`, `${node.target_path}.${k}`, unsupportedFields);
    }
    for (const [k, v] of Object.entries(extraFields)) {
      scanPerchanceDynamicSyntax(v, `${blockPath}.${k}`, `${node.target_path}.extra_fields.${k}`, unsupportedFields);
    }

    if (canonicalFields['first_message']) {
      registry.addNode({
        kind: 'event',
        preferredSlug: 'opening_hook',
        fallbackSlug: 'opening_hook',
        title: `${node.title} — Opening Hook`,
        structural: true,
        data: {
          outcome: 'unresolved',
          source_node_id: node.node_id,
          first_message: canonicalFields['first_message'],
        },
        tags: ['perchance', 'opening_hook'],
        warnings,
        sourcePath: `${blockPath}.first_message`,
      });
    }
  }

  const isMulti = charCount > 1;
  return {
    format: 'perchance',
    subformat: 'perchance_structured_txt',
    suggestedTitle,
    suggestedOrigin: isMulti ? 'wiki_import' : 'character_sheet',
    suggestedAdherence: 'balanced_canon',
    suggestedPreset: isMulti ? 'immersive_world' : 'single_character',
    suggestedMaxActiveNpcs: isMulti ? 2 : 1,
    reasoning: [
      'Structured Perchance .txt export parsed via [Section], ---, and Key: Value rules; freeform prose preserved verbatim.',
      'Dynamic Perchance macros/scripts are never evaluated.',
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
