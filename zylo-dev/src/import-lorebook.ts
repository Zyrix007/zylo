import type { BaseMapNodeKind, JsonValue } from 'zylo-core';
import { ZyloDevError } from './init.js';
import { isPlainObject } from './renderer.js';
import {
  asciiCompare,
  collectUnknownKeys,
  hasPotentialDynamicMarkup,
  prepareValueForBaseMap,
  sanitizeBaseMapTags,
  type ImportNodeRegistry,
  type ImportWarning,
  type MappedImportPayload,
  type PreservedFieldRecord,
  type SourceFileRecord,
  type UnsupportedFieldRecord,
} from './import-common.js';
import { ImportNodeRegistry as NodeRegistry } from './import-common.js';

const KNOWN_BOOK_META_KEYS = new Set([
  'name',
  'description',
  'scan_depth',
  'token_budget',
  'recursive_scanning',
  'extensions',
  'entries',
  'lorebook',
  'items',
  'kind',
  'originalData',
]);

const KNOWN_ENTRY_KEYS = new Set([
  'uid',
  'id',
  'key',
  'keys',
  'keysecondary',
  'secondary_keys',
  'keywords',
  'comment',
  'name',
  'title',
  'content',
  'entry',
  'text',
  'enabled',
  'disable',
  'disabled',
  'constant',
  'selective',
  'selectiveLogic',
  'selective_logic',
  'order',
  'insertion_order',
  'priority',
  'position',
  'depth',
  'role',
  'probability',
  'useProbability',
  'use_probability',
  'case_sensitive',
  'caseSensitive',
  'excludeRecursion',
  'exclude_recursion',
  'preventRecursion',
  'prevent_recursion',
  'delayUntilRecursion',
  'cooldown',
  'sticky',
  'delay',
  'group',
  'groupWeight',
  'group_weight',
  'groupOverride',
  'scanDepth',
  'matchWholeWords',
  'useGroupScoring',
  'automationId',
  'vectorized',
  'addMemo',
  'displayIndex',
  'tags',
  'kind',
  'type',
  'extensions',
]);

function normalizeStringArray(val: unknown): { items: string[]; nonStringPreserved: boolean } {
  if (val === undefined || val === null) return { items: [], nonStringPreserved: false };
  if (typeof val === 'string') {
    const trimmed = val.trim();
    return { items: trimmed.length > 0 ? [trimmed] : [], nonStringPreserved: false };
  }
  if (!Array.isArray(val)) return { items: [], nonStringPreserved: true };
  const items: string[] = [];
  let nonStringPreserved = false;
  for (const item of val) {
    if (typeof item === 'string') {
      items.push(item);
    } else {
      nonStringPreserved = true;
    }
  }
  return { items, nonStringPreserved };
}

function classifyLorebookEntry(
  rawKind: unknown,
  title: string,
  tags: readonly string[],
): { kind: BaseMapNodeKind; basis: string } {
  if (typeof rawKind === 'string') {
    const lower = rawKind.trim().toLowerCase();
    if (lower === 'character' || lower === 'npc') return { kind: 'character', basis: `explicit_kind:${lower}` };
    if (lower === 'location' || lower === 'place') return { kind: 'location', basis: `explicit_kind:${lower}` };
    if (lower === 'event' || lower === 'hook') return { kind: 'event', basis: `explicit_kind:${lower}` };
    if (lower === 'world_fact' || lower === 'lore' || lower === 'fact') {
      return { kind: 'world_fact', basis: `explicit_kind:${lower}` };
    }
  }

  for (const tag of tags) {
    const lower = tag.toLowerCase();
    if (lower === 'character' || lower === 'npc') return { kind: 'character', basis: `tag:${lower}` };
    if (lower === 'location' || lower === 'place') return { kind: 'location', basis: `tag:${lower}` };
    if (lower === 'event' || lower === 'opening_hook') return { kind: 'event', basis: `tag:${lower}` };
  }

  const trimmedTitle = title.trim();
  if (/^(character|npc)\s*:/i.test(trimmedTitle)) {
    return { kind: 'character', basis: 'title_prefix' };
  }
  if (/^(location|place)\s*:/i.test(trimmedTitle)) {
    return { kind: 'location', basis: 'title_prefix' };
  }
  if (/^(event|hook)\s*:/i.test(trimmedTitle)) {
    return { kind: 'event', basis: 'title_prefix' };
  }

  return { kind: 'world_fact', basis: 'default_world_fact' };
}

export function looksLikeLorebookObject(value: unknown): boolean {
  if (Array.isArray(value)) {
    return (
      value.length > 0 &&
      value.every(
        (item) =>
          isPlainObject(item) &&
          ('content' in item || 'entry' in item || 'text' in item) &&
          ('key' in item || 'keys' in item || 'keywords' in item || 'keysecondary' in item),
      )
    );
  }
  if (!isPlainObject(value)) return false;
  if ('spec' in value && (value['spec'] === 'chara_card_v2' || value['spec'] === 'chara_card_v3')) {
    return false;
  }
  if (Array.isArray(value['lorebook'])) return true;
  if (Array.isArray(value['entries'])) {
    if (value['entries'].length === 0) return true;
    return value['entries'].some(
      (item) =>
        isPlainObject(item) &&
        ('keys' in item || 'key' in item || 'keywords' in item || 'content' in item || 'entry' in item),
    );
  }
  if (isPlainObject(value['entries'])) {
    const vals = Object.values(value['entries']);
    if (vals.length === 0) return true;
    return vals.some(
      (item) =>
        isPlainObject(item) &&
        ('key' in item || 'keys' in item || 'keywords' in item || 'content' in item || 'insertion_order' in item),
    );
  }
  return false;
}

export interface LorebookMappingResult {
  readonly subformat: string;
  readonly bookName: string | null;
  readonly entryCount: number;
  readonly mappedFields: string[];
}

/**
 * Maps a SillyTavern World Info, Character Card embedded `character_book`,
 * or Agnai Memory Book / Lorebook JSON object into an existing `ImportNodeRegistry`
 * without dropping disabled entries, trigger metadata, or unknown fields.
 */
export function mapLorebookIntoRegistry(params: {
  readonly input: unknown;
  readonly sourcePrefix: string;
  readonly registry: ImportNodeRegistry;
  readonly mappedFields: string[];
  readonly preservedRawFields: PreservedFieldRecord[];
  readonly unsupportedFields: UnsupportedFieldRecord[];
  readonly warnings: ImportWarning[];
  readonly isEmbedded?: boolean;
}): LorebookMappingResult {
  const { input, sourcePrefix, registry, mappedFields, preservedRawFields, unsupportedFields, warnings } = params;

  let rawEntries: { entryKey: string; value: unknown }[] = [];
  let bookObj: Record<string, unknown> | null = null;
  let subformat = 'st_world_info';

  if (Array.isArray(input)) {
    subformat = 'lorebook_array';
    rawEntries = input.map((v, idx) => ({ entryKey: String(idx), value: v }));
  } else if (isPlainObject(input)) {
    bookObj = input;
    if (isPlainObject(input['entries'])) {
      subformat = 'st_world_info_map';
      rawEntries = Object.keys(input['entries'])
        .sort(asciiCompare)
        .map((k) => ({ entryKey: k, value: (input['entries'] as Record<string, unknown>)[k] }));
    } else if (Array.isArray(input['entries'])) {
      subformat = input['kind'] === 'memory' ? 'agnai_memory_book' : params.isEmbedded ? 'character_book_v2_v3' : 'lorebook_entries_array';
      rawEntries = input['entries'].map((v, idx) => ({ entryKey: String(idx), value: v }));
    } else if (Array.isArray(input['lorebook'])) {
      subformat = 'agnai_lorebook';
      rawEntries = input['lorebook'].map((v, idx) => ({ entryKey: String(idx), value: v }));
    } else if (Array.isArray(input['items'])) {
      subformat = 'lorebook_items_array';
      rawEntries = input['items'].map((v, idx) => ({ entryKey: String(idx), value: v }));
    } else {
      throw new ZyloDevError(
        'INVALID_LOREBOOK',
        `Expected lorebook object with "entries" (object or array), "lorebook", or "items" at "${sourcePrefix}"`,
      );
    }
  } else {
    throw new ZyloDevError('INVALID_LOREBOOK', `Lorebook at "${sourcePrefix}" must be a JSON object or array`);
  }

  let bookName: string | null = null;
  if (bookObj) {
    if (typeof bookObj['name'] === 'string' && bookObj['name'].trim().length > 0) {
      bookName = bookObj['name'].trim();
    }
    const metaData: Record<string, JsonValue> = {
      source_subformat: subformat,
      entry_count: rawEntries.length,
    };
    let hasMeta = Boolean(params.isEmbedded);
    for (const metaKey of ['name', 'description', 'scan_depth', 'token_budget', 'recursive_scanning', 'kind', 'extensions', 'originalData'] as const) {
      if (metaKey in bookObj) {
        hasMeta = true;
        metaData[metaKey] = prepareValueForBaseMap(bookObj[metaKey], `${sourcePrefix}.${metaKey}`, warnings);
        mappedFields.push(`${sourcePrefix}.${metaKey}`);
      }
    }
    const bookExtras = collectUnknownKeys(
      bookObj,
      KNOWN_BOOK_META_KEYS,
      sourcePrefix,
      'world_facts.lorebook_metadata',
      preservedRawFields,
      warnings,
    );
    if (bookExtras) {
      hasMeta = true;
      metaData['extra_fields'] = bookExtras;
    }
    if (hasMeta) {
      const metaNode = registry.addNode({
        kind: 'world_fact',
        preferredSlug: params.isEmbedded ? 'lorebook_metadata' : bookName ?? 'lorebook_metadata',
        fallbackSlug: 'lorebook_metadata',
        title: bookName ? `Lorebook Metadata: ${bookName}` : 'Lorebook Metadata',
        structural: true,
        data: metaData,
        tags: ['lorebook', 'metadata'],
        warnings,
        sourcePath: sourcePrefix,
      });
      if (bookExtras) {
        for (let j = preservedRawFields.length - 1; j >= 0; j--) {
          const rec = preservedRawFields[j]!;
          if (rec.stored_at === 'world_facts.lorebook_metadata') {
            preservedRawFields[j] = {
              ...rec,
              stored_at: `${metaNode.target_path}.extra_fields`,
            };
          }
        }
      }
    }
  }

  if (rawEntries.length === 0) {
    warnings.push({
      code: 'EMPTY_LOREBOOK',
      path: sourcePrefix,
      message: 'Lorebook contained zero entries',
    });
  }

  for (let i = 0; i < rawEntries.length; i++) {
    const { entryKey, value } = rawEntries[i]!;
    const entryPath = `${sourcePrefix}.entries[${entryKey}]`;
    if (!isPlainObject(value)) {
      throw new ZyloDevError('INVALID_LOREBOOK_ENTRY', `Lorebook entry at "${entryPath}" must be a plain object`);
    }

    const keysRaw = value['keys'] ?? value['key'] ?? value['keywords'];
    const secKeysRaw = value['secondary_keys'] ?? value['keysecondary'];
    const { items: keys, nonStringPreserved: badKeys } = normalizeStringArray(keysRaw);
    const { items: secondaryKeys, nonStringPreserved: badSecKeys } = normalizeStringArray(secKeysRaw);
    if (badKeys) {
      warnings.push({
        code: 'LOREBOOK_NON_STRING_KEYS',
        path: `${entryPath}.keys`,
        message: 'Non-string trigger key values preserved in raw_keys',
      });
    }
    if (badSecKeys) {
      warnings.push({
        code: 'LOREBOOK_NON_STRING_KEYS',
        path: `${entryPath}.secondary_keys`,
        message: 'Non-string secondary key values preserved in raw_secondary_keys',
      });
    }

    const contentRaw = value['content'] ?? value['entry'] ?? value['text'] ?? '';
    const content = typeof contentRaw === 'string' ? contentRaw : '';
    if (typeof contentRaw !== 'string' && contentRaw !== undefined && contentRaw !== null) {
      warnings.push({
        code: 'NON_STRING_CONTENT',
        path: `${entryPath}.content`,
        message: 'Non-string lorebook entry content preserved verbatim in raw_content',
      });
    }
    if (content.length === 0) {
      warnings.push({
        code: 'EMPTY_ENTRY_CONTENT',
        path: `${entryPath}.content`,
        message: 'Lorebook entry has empty content and was preserved without loss',
      });
    }
    if (hasPotentialDynamicMarkup(content)) {
      unsupportedFields.push({
        field: `${entryPath}.content`,
        reason: 'dynamic_macro_or_markup_kept_as_inert_text',
        preserved_at: null,
      });
    }

    const titleCandidate =
      typeof value['comment'] === 'string' && value['comment'].trim().length > 0
        ? value['comment']
        : typeof value['name'] === 'string' && value['name'].trim().length > 0
          ? value['name']
          : typeof value['title'] === 'string' && value['title'].trim().length > 0
            ? value['title']
            : keys[0] ?? `Lore Entry ${entryKey}`;

    const enabled =
      typeof value['enabled'] === 'boolean'
        ? value['enabled']
        : typeof value['disable'] === 'boolean'
          ? !value['disable']
          : typeof value['disabled'] === 'boolean'
            ? !value['disabled']
            : true;

    const tagInfo = sanitizeBaseMapTags(value['tags'], `${entryPath}.tags`, warnings);
    const { kind, basis } = classifyLorebookEntry(value['kind'] ?? value['type'], titleCandidate, tagInfo.tags);

    const nodeTags = new Set<string>(['lorebook', ...tagInfo.tags]);
    if (!enabled) {
      nodeTags.add('disabled');
      warnings.push({
        code: 'DISABLED_ENTRY_PRESERVED',
        path: entryPath,
        message: `Disabled lorebook entry "${titleCandidate.trim() || entryKey}" preserved with structural=false`,
      });
    }
    if (value['constant'] === true) {
      nodeTags.add('constant');
    }

    const data: Record<string, JsonValue> = {
      source_entry_id: value['uid'] !== undefined
        ? prepareValueForBaseMap(value['uid'], `${entryPath}.uid`, warnings)
        : value['id'] !== undefined
          ? prepareValueForBaseMap(value['id'], `${entryPath}.id`, warnings)
          : entryKey,
      source_map_key: entryKey,
      classification_basis: basis,
      enabled,
      keys,
      secondary_keys: secondaryKeys,
      content,
    };

    if (badKeys) {
      data['raw_keys'] = prepareValueForBaseMap(keysRaw, `${entryPath}.keys`, warnings);
    }
    if (badSecKeys) {
      data['raw_secondary_keys'] = prepareValueForBaseMap(secKeysRaw, `${entryPath}.secondary_keys`, warnings);
    }
    if (typeof contentRaw !== 'string' && contentRaw !== undefined && contentRaw !== null) {
      data['raw_content'] = prepareValueForBaseMap(contentRaw, `${entryPath}.content`, warnings);
    }
    if (tagInfo.rawPreserved) {
      data['raw_tags'] = prepareValueForBaseMap(value['tags'], `${entryPath}.tags`, warnings);
    }

    // Preserve every known SillyTavern/Agnai trigger/scoring field verbatim.
    for (const k of KNOWN_ENTRY_KEYS) {
      if (
        k === 'keys' ||
        k === 'key' ||
        k === 'keywords' ||
        k === 'secondary_keys' ||
        k === 'keysecondary' ||
        k === 'content' ||
        k === 'entry' ||
        k === 'text' ||
        k === 'tags'
      ) {
        continue;
      }
      if (k in value) {
        data[k] = prepareValueForBaseMap(value[k], `${entryPath}.${k}`, warnings);
        mappedFields.push(`${entryPath}.${k}`);
      }
    }

    const preferredSlug =
      typeof value['name'] === 'string' && value['name'].trim().length > 0
        ? value['name']
        : typeof value['comment'] === 'string' && value['comment'].trim().length > 0
          ? value['comment']
          : typeof value['title'] === 'string' && value['title'].trim().length > 0
            ? value['title']
            : keys[0] ?? `entry_${entryKey}`;

    const extras = collectUnknownKeys(
      value,
      KNOWN_ENTRY_KEYS,
      entryPath,
      `${kind === 'character' ? 'characters' : kind === 'location' ? 'locations' : kind === 'event' ? 'events' : 'world_facts'}.<node>.extra_fields`,
      preservedRawFields,
      warnings,
    );
    if (extras) {
      data['extra_fields'] = extras;
    }

    const createdNode = registry.addNode({
      kind,
      preferredSlug: params.isEmbedded ? `lore_${preferredSlug}` : preferredSlug,
      fallbackSlug: `lore_entry_${entryKey}`,
      title: titleCandidate,
      structural: enabled && (value['constant'] === true || keys.length > 0),
      data,
      tags: [...nodeTags],
      warnings,
      sourcePath: entryPath,
    });

    // Fix preserved_raw_fields placeholder pointer to exact created target_path.
    if (extras) {
      for (let j = preservedRawFields.length - 1; j >= 0; j--) {
        const rec = preservedRawFields[j]!;
        if (rec.field.startsWith(`${entryPath}.`) && rec.stored_at.includes('<node>')) {
          preservedRawFields[j] = {
            ...rec,
            stored_at: `${createdNode.target_path}.extra_fields`,
          };
        }
      }
    }
    if (hasPotentialDynamicMarkup(content)) {
      for (let j = unsupportedFields.length - 1; j >= 0; j--) {
        const rec = unsupportedFields[j]!;
        if (rec.field === `${entryPath}.content` && rec.preserved_at === null) {
          unsupportedFields[j] = {
            ...rec,
            preserved_at: `${createdNode.target_path}.content`,
          };
        }
      }
    }
  }

  mappedFields.push(`${sourcePrefix}.entries`);
  return { subformat, bookName, entryCount: rawEntries.length, mappedFields };
}

export function importLorebookJson(
  parsed: unknown,
  sourceFiles: readonly SourceFileRecord[],
): MappedImportPayload {
  const registry = new NodeRegistry();
  const mappedFields: string[] = [];
  const preservedRawFields: PreservedFieldRecord[] = [];
  const unsupportedFields: UnsupportedFieldRecord[] = [];
  const warnings: ImportWarning[] = [];

  const res = mapLorebookIntoRegistry({
    input: parsed,
    sourcePrefix: 'lorebook',
    registry,
    mappedFields,
    preservedRawFields,
    unsupportedFields,
    warnings,
  });

  return {
    format: 'lorebook',
    subformat: res.subformat,
    suggestedTitle: res.bookName ?? 'Imported Lorebook',
    suggestedOrigin: 'lorebook',
    suggestedAdherence: 'strict_bible',
    suggestedPreset: 'immersive_world',
    suggestedMaxActiveNpcs: 2,
    reasoning: [
      'Lorebook/World Info imports default to origin="lorebook", adherence="strict_bible", and preset="immersive_world" to honor canonical world entries.',
      'Trigger keys, secondary keys, selective logic, recursion flags, weights, and disabled entries are preserved verbatim in node.data.',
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
