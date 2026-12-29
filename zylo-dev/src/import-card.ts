import type { JsonValue } from 'zylo-core';
import { ZyloDevError } from './errors.js';
import { isPlainObject } from './renderer.js';
import {
  ImportNodeRegistry,
  asciiCompare,
  collectUnknownKeys,
  hasPotentialDynamicMarkup,
  prepareValueForBaseMap,
  sanitizeBaseMapTags,
  type IgnoredChunkRecord,
  type ImportWarning,
  type MappedImportPayload,
  type PreservedFieldRecord,
  type SourceFileRecord,
  type UnsupportedFieldRecord,
} from './import-core.js';
import { mapLorebookIntoRegistry } from './import-lorebook.js';
import type { ExtractedPngCardData } from './import-png.js';

const KNOWN_ENVELOPE_KEYS = new Set(['spec', 'spec_version', 'data']);

const KNOWN_CARD_DATA_KEYS = new Set([
  'name',
  'nickname',
  'description',
  'personality',
  'scenario',
  'first_mes',
  'mes_example',
  'creator_notes',
  'creator_notes_multilingual',
  'system_prompt',
  'post_history_instructions',
  'alternate_greetings',
  'group_only_greetings',
  'character_book',
  'tags',
  'creator',
  'character_version',
  'extensions',
  'assets',
  'source',
  'creation_date',
  'modification_date',
  // Legacy V1 fields that occasionally appear inside flat cards:
  'talkativeness',
  'fav',
  'avatar',
  'chat',
  'create_date',
]);

export function looksLikeCharacterCardObject(value: unknown): boolean {
  if (!isPlainObject(value)) return false;
  const spec = value['spec'];
  if (spec === 'chara_card_v2' || spec === 'chara_card_v3') {
    return isPlainObject(value['data']);
  }
  if (typeof value['name'] === 'string') {
    return (
      'first_mes' in value ||
      'personality' in value ||
      'mes_example' in value ||
      'creator_notes' in value ||
      'character_book' in value ||
      'alternate_greetings' in value
    );
  }
  return false;
}

function asText(val: unknown): string {
  return typeof val === 'string' ? val : '';
}

function checkDynamicCardText(
  value: unknown,
  fieldPath: string,
  storedAt: string,
  unsupportedFields: UnsupportedFieldRecord[],
): void {
  if (typeof value === 'string' && hasPotentialDynamicMarkup(value)) {
    unsupportedFields.push({
      field: fieldPath,
      reason: 'dynamic_macro_or_markup_kept_as_inert_text',
      preserved_at: storedAt,
    });
  } else if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      if (typeof value[i] === 'string' && hasPotentialDynamicMarkup(value[i] as string)) {
        unsupportedFields.push({
          field: `${fieldPath}[${i}]`,
          reason: 'dynamic_macro_or_markup_kept_as_inert_text',
          preserved_at: storedAt,
        });
      }
    }
  }
}

/**
 * Clean-room mapper for Character Card V1 (flat JSON), V2 (`chara_card_v2`),
 * and V3 (`chara_card_v3`), sourced from either raw `.json` or PNG chunks.
 */
export function importCharacterCard(params: {
  readonly parsedJson: unknown;
  readonly sourceFiles: readonly SourceFileRecord[];
  readonly pngInfo?: ExtractedPngCardData;
}): MappedImportPayload {
  const { parsedJson, sourceFiles, pngInfo } = params;
  if (!isPlainObject(parsedJson)) {
    throw new ZyloDevError('INVALID_CHARACTER_CARD', 'Character card payload must be a plain JSON object');
  }

  const registry = new ImportNodeRegistry();
  const mappedFields: string[] = [];
  const preservedRawFields: PreservedFieldRecord[] = [];
  const unsupportedFields: UnsupportedFieldRecord[] = [];
  const warnings: ImportWarning[] = [...(pngInfo?.warnings ?? [])];
  const ignoredOrOverriddenChunks: IgnoredChunkRecord[] = [...(pngInfo?.ignoredOrOverriddenChunks ?? [])];

  let specVersion = 'v1';
  let subformat = pngInfo ? 'chara_card_v1_png' : 'chara_card_v1_json';
  let cardData: Record<string, unknown>;
  let envelope: Record<string, unknown> | null = null;

  const spec = parsedJson['spec'];
  if (spec === 'chara_card_v2' || spec === 'chara_card_v3') {
    if (!isPlainObject(parsedJson['data'])) {
      throw new ZyloDevError(
        'INVALID_CHARACTER_CARD',
        `Character card with spec="${spec}" must contain a plain "data" object`,
      );
    }
    envelope = parsedJson;
    cardData = parsedJson['data'];
    specVersion = spec === 'chara_card_v3' ? 'v3' : 'v2';
    const rawSpecVer = parsedJson['spec_version'];
    if (typeof rawSpecVer === 'string') {
      mappedFields.push('spec_version');
      const expectedPrefix = spec === 'chara_card_v3' ? '3' : '2';
      if (!rawSpecVer.startsWith(expectedPrefix)) {
        warnings.push({
          code: 'SPEC_VERSION_MISMATCH',
          path: 'spec_version',
          message: `spec="${spec}" paired with unexpected spec_version="${rawSpecVer}"`,
        });
      }
    }
    subformat = pngInfo
      ? `chara_card_${specVersion}_png_${pngInfo.selectedKeyword}_${pngInfo.selectedChunkType}`
      : `chara_card_${specVersion}_json`;
    mappedFields.push('spec', 'data');
  } else if (typeof spec === 'string') {
    throw new ZyloDevError(
      'UNSUPPORTED_CARD_SPEC',
      `Unsupported character card spec "${spec}". Expected chara_card_v2, chara_card_v3, or flat V1 card.`,
    );
  } else {
    if (!('name' in parsedJson) && !('description' in parsedJson) && !('first_mes' in parsedJson)) {
      throw new ZyloDevError(
        'INVALID_CHARACTER_CARD',
        'Flat V1 character card must contain at least one of: name, description, first_mes',
      );
    }
    cardData = parsedJson;
  }

  const rawName = asText(cardData['name']);
  const name = rawName.trim().length > 0 ? rawName.trim() : 'Unnamed Character';
  if (rawName.trim().length === 0) {
    warnings.push({
      code: 'EMPTY_CHARACTER_NAME',
      path: envelope ? 'data.name' : 'name',
      message: 'Character card had empty or missing name; defaulted to "Unnamed Character"',
    });
  }

  const tagInfo = sanitizeBaseMapTags(cardData['tags'], envelope ? 'data.tags' : 'tags', warnings);
  const charNodeData: Record<string, JsonValue> = {
    source_spec: specVersion,
    name: rawName || name,
  };
  if (pngInfo) {
    charNodeData['png_chunk_keyword'] = pngInfo.selectedKeyword;
    charNodeData['png_chunk_type'] = pngInfo.selectedChunkType;
    charNodeData['png_chunk_sha256'] = pngInfo.selectedChunkSha256;
  }
  if (envelope && typeof envelope['spec_version'] === 'string') {
    charNodeData['spec_version'] = envelope['spec_version'];
  }

  const fieldPrefix = envelope ? 'data' : 'card';
  const scalarAndJsonFields = [
    'nickname',
    'description',
    'personality',
    'scenario',
    'first_mes',
    'mes_example',
    'creator_notes',
    'creator_notes_multilingual',
    'system_prompt',
    'post_history_instructions',
    'alternate_greetings',
    'group_only_greetings',
    'creator',
    'character_version',
    'extensions',
    'source',
    'creation_date',
    'modification_date',
    'talkativeness',
    'fav',
    'avatar',
    'chat',
    'create_date',
  ] as const;

  for (const key of scalarAndJsonFields) {
    if (key in cardData) {
      charNodeData[key] = prepareValueForBaseMap(cardData[key], `${fieldPrefix}.${key}`, warnings);
      mappedFields.push(`${fieldPrefix}.${key}`);
    }
  }

  if (tagInfo.rawPreserved) {
    charNodeData['raw_tags'] = prepareValueForBaseMap(cardData['tags'], `${fieldPrefix}.tags`, warnings);
  }

  if ('assets' in cardData) {
    charNodeData['assets'] = prepareValueForBaseMap(cardData['assets'], `${fieldPrefix}.assets`, warnings);
    mappedFields.push(`${fieldPrefix}.assets`);
    unsupportedFields.push({
      field: `${fieldPrefix}.assets`,
      reason: 'embedded_or_external_asset_extraction_not_supported_metadata_preserved',
      preserved_at: 'characters.<lead>.assets',
    });
  }

  // Flag unknown fields inside card data without dropping anything.
  const dataExtras = collectUnknownKeys(
    cardData,
    KNOWN_CARD_DATA_KEYS,
    fieldPrefix,
    'characters.<lead>.extra_fields',
    preservedRawFields,
    warnings,
  );
  if (dataExtras) {
    charNodeData['extra_fields'] = dataExtras;
  }

  const leadNode = registry.addNode({
    kind: 'character',
    preferredSlug: name,
    fallbackSlug: 'character_lead',
    title: name,
    structural: true,
    data: charNodeData,
    tags: ['imported_card', specVersion, ...tagInfo.tags],
    warnings,
    sourcePath: fieldPrefix,
  });

  // Resolve exact placeholder pointers to leadNode.target_path.
  for (let i = 0; i < preservedRawFields.length; i++) {
    const rec = preservedRawFields[i]!;
    if (rec.stored_at.includes('<lead>')) {
      preservedRawFields[i] = { ...rec, stored_at: rec.stored_at.replace('<lead>', leadNode.target_path.slice('characters.'.length)) };
    }
  }
  for (let i = 0; i < unsupportedFields.length; i++) {
    const rec = unsupportedFields[i]!;
    if (rec.preserved_at?.includes('<lead>')) {
      unsupportedFields[i] = { ...rec, preserved_at: rec.preserved_at.replace('<lead>', leadNode.target_path.slice('characters.'.length)) };
    }
  }

  for (const dynField of ['description', 'personality', 'scenario', 'first_mes', 'mes_example', 'system_prompt', 'post_history_instructions', 'alternate_greetings', 'group_only_greetings'] as const) {
    if (dynField in cardData) {
      checkDynamicCardText(cardData[dynField], `${fieldPrefix}.${dynField}`, `${leadNode.target_path}.${dynField}`, unsupportedFields);
    }
  }

  if (typeof cardData['system_prompt'] === 'string' && cardData['system_prompt'].trim().length > 0) {
    warnings.push({
      code: 'SYSTEM_PROMPT_STORED_AS_DATA',
      path: `${fieldPrefix}.system_prompt`,
      message: 'Card system_prompt is stored as inert canon data and not auto-executed as Zylo core instructions',
    });
  }
  if (typeof cardData['post_history_instructions'] === 'string' && cardData['post_history_instructions'].trim().length > 0) {
    warnings.push({
      code: 'POST_HISTORY_STORED_AS_DATA',
      path: `${fieldPrefix}.post_history_instructions`,
      message: 'Card post_history_instructions stored as inert canon data (facts, not orders)',
    });
  }

  // Opening hook event node if scenario or greetings exist.
  const firstMes = asText(cardData['first_mes']);
  const scenario = asText(cardData['scenario']);
  const altGreetings = Array.isArray(cardData['alternate_greetings']) ? cardData['alternate_greetings'] : [];
  const groupGreetings = Array.isArray(cardData['group_only_greetings']) ? cardData['group_only_greetings'] : [];
  if (firstMes.trim().length > 0 || scenario.trim().length > 0 || altGreetings.length > 0 || groupGreetings.length > 0) {
    registry.addNode({
      kind: 'event',
      preferredSlug: 'opening_hook',
      fallbackSlug: 'opening_hook',
      title: `${name} — Opening Hook`,
      structural: true,
      data: {
        character_node_id: leadNode.node_id,
        scenario_summary: scenario,
        first_message_present: firstMes.trim().length > 0,
        first_message_preview: firstMes.slice(0, 500),
        alternate_greeting_count: altGreetings.length,
        group_only_greeting_count: groupGreetings.length,
        outcome: 'unresolved',
      },
      tags: ['opening_hook', 'imported_card'],
      warnings,
      sourcePath: `${fieldPrefix}.first_mes`,
    });
  }

  // Preserve V2/V3 envelope top-level legacy mirror / extra fields without silent loss.
  if (envelope) {
    const envExtras: Record<string, JsonValue> = {};
    const mirroredMatched: string[] = [];
    for (const key of Object.keys(envelope).sort(asciiCompare)) {
      if (KNOWN_ENVELOPE_KEYS.has(key)) continue;
      if (key in cardData && JSON.stringify(envelope[key]) === JSON.stringify(cardData[key])) {
        mirroredMatched.push(key);
      } else {
        envExtras[key] = prepareValueForBaseMap(envelope[key], `envelope.${key}`, warnings);
        preservedRawFields.push({
          field: `envelope.${key}`,
          stored_at: 'world_facts.source_envelope_extras',
          reason: key in cardData ? 'envelope_value_differs_from_data' : 'unmapped_envelope_field_preserved',
        });
      }
    }
    if (mirroredMatched.length > 0) {
      warnings.push({
        code: 'LEGACY_MIRROR_FIELDS_MATCHED',
        path: 'envelope',
        message: `Top-level legacy mirror field(s) matched data.* identically: ${mirroredMatched.join(', ')}`,
      });
    }
    if (Object.keys(envExtras).length > 0) {
      const envNode = registry.addNode({
        kind: 'world_fact',
        preferredSlug: 'source_envelope_extras',
        fallbackSlug: 'source_envelope_extras',
        title: 'Card Envelope Extra Fields',
        structural: false,
        data: {
          mirrored_matched_keys: mirroredMatched,
          extra_fields: envExtras,
        },
        tags: ['provenance', 'envelope'],
        warnings,
        sourcePath: 'envelope',
      });
      for (let i = 0; i < preservedRawFields.length; i++) {
        const rec = preservedRawFields[i]!;
        if (rec.stored_at === 'world_facts.source_envelope_extras') {
          preservedRawFields[i] = { ...rec, stored_at: envNode.target_path };
        }
      }
    }
  }

  // Embedded character_book (lorebook) mapping.
  let embeddedEntryCount = 0;
  if ('character_book' in cardData && cardData['character_book'] !== null && cardData['character_book'] !== undefined) {
    if (isPlainObject(cardData['character_book']) || Array.isArray(cardData['character_book'])) {
      const bookRes = mapLorebookIntoRegistry({
        input: cardData['character_book'],
        sourcePrefix: `${fieldPrefix}.character_book`,
        registry,
        mappedFields,
        preservedRawFields,
        unsupportedFields,
        warnings,
        isEmbedded: true,
      });
      embeddedEntryCount = bookRes.entryCount;
    } else {
      warnings.push({
        code: 'INVALID_CHARACTER_BOOK_PRESERVED',
        path: `${fieldPrefix}.character_book`,
        message: 'character_book was neither an object nor array; preserved verbatim in world_facts',
      });
      const rawBookNode = registry.addNode({
        kind: 'world_fact',
        preferredSlug: 'raw_character_book',
        fallbackSlug: 'raw_character_book',
        title: 'Raw character_book Payload',
        structural: false,
        data: {
          raw_value: prepareValueForBaseMap(cardData['character_book'], `${fieldPrefix}.character_book`, warnings),
        },
        tags: ['provenance', 'raw_extra'],
        warnings,
        sourcePath: `${fieldPrefix}.character_book`,
      });
      preservedRawFields.push({
        field: `${fieldPrefix}.character_book`,
        stored_at: rawBookNode.target_path,
        reason: 'non_standard_character_book_type_preserved',
      });
    }
  }

  // Preserve PNG non-card text metadata and record overridden chara chunk keys when ccv3 wins.
  if (pngInfo) {
    if (pngInfo.overriddenCharaJson !== null) {
      const diffKeys: string[] = [];
      if (isPlainObject(pngInfo.overriddenCharaJson)) {
        const overriddenData =
          isPlainObject(pngInfo.overriddenCharaJson['data'])
            ? pngInfo.overriddenCharaJson['data']
            : pngInfo.overriddenCharaJson;
        for (const k of Object.keys(overriddenData).sort(asciiCompare)) {
          if (!(k in cardData)) {
            diffKeys.push(k);
          }
        }
      }
      const overrideNode = registry.addNode({
        kind: 'world_fact',
        preferredSlug: 'png_overridden_chara_chunk',
        fallbackSlug: 'png_overridden_chara_chunk',
        title: 'Overridden PNG chara Chunk Snapshot',
        structural: false,
        data: {
          selected_chunk: 'ccv3',
          overridden_keyword: 'chara',
          keys_only_in_chara: diffKeys,
          chara_payload: prepareValueForBaseMap(pngInfo.overriddenCharaJson, 'png.chara', warnings),
        },
        tags: ['provenance', 'png_metadata'],
        warnings,
        sourcePath: 'png.chara',
      });
      preservedRawFields.push({
        field: 'png.chara',
        stored_at: overrideNode.target_path,
        reason: 'overridden_by_ccv3_preserved_for_zero_loss',
      });
    }

    if (pngInfo.otherTextChunks.length > 0) {
      const metaNode = registry.addNode({
        kind: 'world_fact',
        preferredSlug: 'png_text_metadata',
        fallbackSlug: 'png_text_metadata',
        title: 'PNG Auxiliary Text Chunks',
        structural: false,
        data: {
          chunks: pngInfo.otherTextChunks.map((c) => ({
            chunk_type: c.chunk_type,
            keyword: c.keyword,
            bytes: c.bytes,
            sha256: c.sha256,
            compressed: c.compressed,
            ...(c.language_tag ? { language_tag: c.language_tag } : {}),
            ...(c.translated_keyword ? { translated_keyword: c.translated_keyword } : {}),
            text: c.text,
          })),
        },
        tags: ['provenance', 'png_metadata'],
        warnings,
        sourcePath: 'png.text_chunks',
      });
      for (const c of pngInfo.otherTextChunks) {
        unsupportedFields.push({
          field: `png.${c.chunk_type}.${c.keyword}`,
          reason: 'non_card_png_text_chunk_preserved_verbatim',
          preserved_at: metaNode.target_path,
        });
      }
    }
  }

  const hasGroupSignals = groupGreetings.length > 0 || embeddedEntryCount >= 2;
  return {
    format: 'st-card',
    subformat,
    suggestedTitle: name,
    suggestedOrigin: 'character_sheet',
    suggestedAdherence: embeddedEntryCount > 0 ? 'strict_bible' : 'balanced_canon',
    suggestedPreset: hasGroupSignals ? 'immersive_world' : 'single_character',
    suggestedMaxActiveNpcs: hasGroupSignals ? 2 : 1,
    reasoning: [
      `Character card (${specVersion}) maps to origin="character_sheet".`,
      embeddedEntryCount > 0
        ? `Embedded character_book (${embeddedEntryCount} entries) promoted preset="immersive_world", adherence="strict_bible", max_active_npcs_per_turn=2.`
        : hasGroupSignals
          ? 'Group greetings present; promoted preset="immersive_world" and max_active_npcs_per_turn=2.'
          : 'Single-character card uses preset="single_character", adherence="balanced_canon", max_active_npcs_per_turn=1.',
      'Card system_prompt and post_history_instructions are stored as inert world canon data, never auto-executed as engine rules.',
    ],
    nodes: registry.nodes,
    sourceFiles,
    mappedFields,
    preservedRawFields,
    unsupportedFields,
    warnings,
    ignoredOrOverriddenChunks,
  };
}
