/**
 * Runtime-agnostic Clean-Room Importer entrypoint (ac_2, zero `node:` imports).
 * Shared by future `apps/eye/` Tauri WebView app and Node Termux CLI.
 */
import {
  RULESET_PRESETS,
  createBaseMap,
  resolveRulesetManifest,
  type BaseMap,
  type ZyloGravity,
  type ZyloRulesetManifest,
  type ZyloStage,
} from 'zylo-core';
import { ZyloDevError } from './errors.js';
import {
  IMPORT_PROVENANCE_SCHEMA_VERSION,
  countNodesByKind,
  parseStrictImportJson,
  sha256Hex,
  slugifySafeSegment,
  type ImportProvenanceReport,
  type MappedImportPayload,
  type SourceFileRecord,
} from './import-core.js';
import { importCharacterCard, looksLikeCharacterCardObject } from './import-card.js';
import { importLorebookJson, looksLikeLorebookObject } from './import-lorebook.js';
import {
  importPerchanceJson,
  importPerchanceTxt,
  looksLikePerchanceObject,
} from './import-perchance.js';

export interface PureWorldImportResult {
  readonly baseMap: BaseMap;
  readonly manifest: ZyloRulesetManifest;
  readonly provenance: ImportProvenanceReport;
  readonly payload: MappedImportPayload;
}

export interface PureImportBuildOptions {
  readonly preset?: ZyloStage;
  readonly gravity?: ZyloGravity;
  readonly title?: string;
  readonly now?: () => string;
}

function buildSourceFileRecord(label: string, content: string): SourceFileRecord {
  const bytes = new TextEncoder().encode(content).byteLength;
  return {
    path: label,
    bytes,
    sha256: sha256Hex(content),
  };
}

export function buildWorldFromMappedImport(
  payload: MappedImportPayload,
  sourcePath: string,
  options?: PureImportBuildOptions,
): PureWorldImportResult {
  const nowIso = options?.now ? options.now() : new Date().toISOString();
  const stage: ZyloStage = options?.preset ?? payload.suggestedPreset;
  const presetObj = RULESET_PRESETS[stage];
  const title = options?.title?.trim() || payload.suggestedTitle || 'Imported World';
  const slug = slugifySafeSegment(title, payload.format, 64);
  const adherence = payload.suggestedAdherence;
  const reasoning = [...payload.reasoning];
  if (options?.preset !== undefined) {
    reasoning.push(`Explicit preset "${options.preset}" selected stage "${stage}".`);
  }

  const manifest: ZyloRulesetManifest = resolveRulesetManifest(presetObj, {
    id: `manifest_${slug}`,
    name: `${title} Ruleset`,
    ...(options?.gravity !== undefined ? { gravity: options.gravity } : {}),
    source_and_depth: {
      origin: payload.suggestedOrigin,
      adherence,
    },
    narration_guardrails: {
      pov: presetObj.narration_guardrails.pov,
      forbid_god_modding: true,
      max_active_npcs_per_turn: payload.suggestedMaxActiveNpcs,
    },
  });

  const baseMap: BaseMap = createBaseMap({
    schema_version: '1.0.0',
    base_map_id: `bmap_${slug}_v1`,
    project_id: `proj_${slug}`,
    version: 1,
    title,
    created_at: nowIso,
    nodes: payload.nodes,
  });

  const nodeCounts = countNodesByKind(baseMap.nodes);
  const provenance: ImportProvenanceReport = {
    schema_version: IMPORT_PROVENANCE_SCHEMA_VERSION,
    source_format: payload.format,
    source_subformat: payload.subformat,
    source_path: sourcePath,
    source_files: payload.sourceFiles,
    imported_at: nowIso,
    base_map_id: baseMap.base_map_id,
    manifest_id: manifest.id ?? `manifest_${slug}`,
    node_counts: nodeCounts,
    manifest_mapping: {
      origin: manifest.source_and_depth.origin,
      adherence: manifest.source_and_depth.adherence,
      pov: manifest.narration_guardrails.pov,
      forbid_god_modding: manifest.narration_guardrails.forbid_god_modding,
      max_active_npcs_per_turn: manifest.narration_guardrails.max_active_npcs_per_turn,
      reasoning,
    },
    mapped_fields: payload.mappedFields,
    preserved_raw_fields: payload.preservedRawFields,
    unsupported_fields: payload.unsupportedFields,
    warnings: payload.warnings,
    ignored_or_overridden_chunks: payload.ignoredOrOverriddenChunks,
    raw_preserved_count: payload.preservedRawFields.length,
  };

  return { baseMap, manifest, provenance, payload };
}

export function importCardJsonTextPure(
  jsonText: string,
  sourceLabel: string,
  options?: PureImportBuildOptions,
): PureWorldImportResult {
  const parsed = parseStrictImportJson(jsonText, sourceLabel);
  if (!looksLikeCharacterCardObject(parsed)) {
    throw new ZyloDevError('INVALID_CARD', `"${sourceLabel}" is not a valid SillyTavern character card JSON`);
  }
  const src = buildSourceFileRecord(sourceLabel, jsonText);
  const payload = importCharacterCard({ parsedJson: parsed, sourceFiles: [src] });
  return buildWorldFromMappedImport(payload, sourceLabel, options);
}

export function importLorebookJsonTextPure(
  jsonText: string,
  sourceLabel: string,
  options?: PureImportBuildOptions,
): PureWorldImportResult {
  const parsed = parseStrictImportJson(jsonText, sourceLabel);
  if (!looksLikeLorebookObject(parsed)) {
    throw new ZyloDevError('INVALID_LOREBOOK', `"${sourceLabel}" is not a valid lorebook JSON`);
  }
  const src = buildSourceFileRecord(sourceLabel, jsonText);
  const payload = importLorebookJson(parsed, [src]);
  return buildWorldFromMappedImport(payload, sourceLabel, options);
}

export function importPerchanceTextPure(
  rawText: string,
  sourceLabel: string,
  options?: PureImportBuildOptions,
): PureWorldImportResult {
  const trimmed = rawText.trim();
  const src = buildSourceFileRecord(sourceLabel, rawText);
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const parsed = parseStrictImportJson(rawText, sourceLabel);
    if (!looksLikePerchanceObject(parsed)) {
      throw new ZyloDevError('INVALID_PERCHANCE', `"${sourceLabel}" JSON does not match Perchance export shape`);
    }
    const payload = importPerchanceJson(parsed, [src]);
    return buildWorldFromMappedImport(payload, sourceLabel, options);
  }
  const payload = importPerchanceTxt(rawText, [src]);
  return buildWorldFromMappedImport(payload, sourceLabel, options);
}

export function importAutoJsonTextPure(
  jsonText: string,
  sourceLabel: string,
  options?: PureImportBuildOptions,
): PureWorldImportResult {
  const parsed = parseStrictImportJson(jsonText, sourceLabel);
  const src = buildSourceFileRecord(sourceLabel, jsonText);
  if (looksLikeCharacterCardObject(parsed)) {
    return buildWorldFromMappedImport(
      importCharacterCard({ parsedJson: parsed, sourceFiles: [src] }),
      sourceLabel,
      options,
    );
  }
  if (looksLikeLorebookObject(parsed)) {
    return buildWorldFromMappedImport(importLorebookJson(parsed, [src]), sourceLabel, options);
  }
  if (looksLikePerchanceObject(parsed)) {
    return buildWorldFromMappedImport(importPerchanceJson(parsed, [src]), sourceLabel, options);
  }
  throw new ZyloDevError('UNRECOGNIZED_IMPORT_FORMAT', `Unable to detect clean-room import format for "${sourceLabel}"`);
}
