import type { JsonObject, JsonValue } from '../events/types.js';
import { assertBaseMapImmutable } from '../world/base-map.js';
import { mergeEffectiveWorldState } from '../world/merge.js';
import { validateCurrentReport } from '../world/overlay.js';
import {
  FORBIDDEN_WORLD_KEYS,
  WorldValidationError,
  checkAllowedKeys,
  deepCloneJson,
  deepFreeze,
  hasOwn,
  isPlainObject,
  requireBoolean,
  requireNonEmptyString,
  validateJsonValue,
  type WorldValidationIssue,
  type WorldValidationResult,
} from '../world/shared.js';
import type { BaseMap, CurrentReport, CurrentReportEntry, EffectiveWorldState } from '../world/types.js';
import {
  ZYLO_DUAL_PROJECTION_KIND,
  ZYLO_PROVIDER_TIERS,
  type DualProjectionPayload,
  type HandoffWorkingNote,
  type ProjectedDualValue,
  type ProjectedHandoffWorkingNote,
  type ProviderTier,
} from './types.js';
import { validateHandoffWorkingNote } from './ttl.js';

const DUAL_KEYS = new Set([
  'projection_kind',
  'full_detail',
  'clinical_summary',
  'standard_summary',
  'sensitive',
  'explicit_tokens_redacted',
]);

function validateProviderTier(tier: unknown): ProviderTier {
  if (typeof tier !== 'string' || !ZYLO_PROVIDER_TIERS.includes(tier as ProviderTier)) {
    throw new WorldValidationError([
      {
        path: 'provider_tier',
        code: typeof tier === 'string' ? 'INVALID_ENUM' : 'INVALID_TYPE',
        message: `Expected provider_tier to be one of: ${ZYLO_PROVIDER_TIERS.join(', ')}`,
      },
    ]);
  }
  return tier as ProviderTier;
}

export function validateDualProjectionPayload(
  input: unknown,
  basePath = 'dual_projection',
): WorldValidationResult<DualProjectionPayload> {
  const issues: WorldValidationIssue[] = [];
  if (!isPlainObject(input)) {
    return {
      ok: false,
      issues: [{ path: basePath, code: 'INVALID_TYPE', message: 'Expected plain DualProjectionPayload object' }],
    };
  }
  checkAllowedKeys(input, DUAL_KEYS, basePath, issues);
  if (!hasOwn(input, 'projection_kind')) {
    issues.push({
      path: `${basePath}.projection_kind`,
      code: 'MISSING_FIELD',
      message: 'Required field "projection_kind" is missing',
    });
  } else if (input['projection_kind'] !== ZYLO_DUAL_PROJECTION_KIND) {
    issues.push({
      path: `${basePath}.projection_kind`,
      code: 'INVALID_ENUM',
      message: `Expected projection_kind "${ZYLO_DUAL_PROJECTION_KIND}"`,
    });
  }

  if (!hasOwn(input, 'full_detail')) {
    issues.push({
      path: `${basePath}.full_detail`,
      code: 'MISSING_FIELD',
      message: 'Required field "full_detail" is missing',
    });
  } else {
    validateJsonValue(input['full_detail'], `${basePath}.full_detail`, issues);
  }

  const clinicalSummary = requireNonEmptyString(input, 'clinical_summary', basePath, issues);
  if (hasOwn(input, 'standard_summary')) {
    requireNonEmptyString(input, 'standard_summary', basePath, issues);
  }
  requireBoolean(input, 'sensitive', basePath, issues);

  // Guard against accidental copy-paste of raw sensitive string into clinical_summary.
  if (
    input['sensitive'] === true &&
    clinicalSummary !== null &&
    typeof input['full_detail'] === 'string' &&
    input['full_detail'].trim() === clinicalSummary.trim()
  ) {
    issues.push({
      path: `${basePath}.clinical_summary`,
      code: 'CROSS_FIELD_INVARIANT',
      message: 'clinical_summary must abstract sensitive full_detail rather than copying it verbatim',
    });
  }

  // Also guard standard_summary when sensitive=true and identical to string full_detail.
  if (
    input['sensitive'] === true &&
    hasOwn(input, 'standard_summary') &&
    typeof input['standard_summary'] === 'string' &&
    typeof input['full_detail'] === 'string' &&
    input['standard_summary'].trim() === input['full_detail'].trim()
  ) {
    issues.push({
      path: `${basePath}.standard_summary`,
      code: 'CROSS_FIELD_INVARIANT',
      message: 'standard_summary must abstract sensitive full_detail rather than copying it verbatim',
    });
  }

  if (hasOwn(input, 'explicit_tokens_redacted')) {
    const arr = input['explicit_tokens_redacted'];
    if (!Array.isArray(arr)) {
      issues.push({
        path: `${basePath}.explicit_tokens_redacted`,
        code: 'INVALID_TYPE',
        message: 'Expected string array',
      });
    } else {
      for (let i = 0; i < arr.length; i++) {
        if (typeof arr[i] !== 'string' || (arr[i] as string).trim().length === 0) {
          issues.push({
            path: `${basePath}.explicit_tokens_redacted[${i}]`,
            code: 'EMPTY_STRING',
            message: 'Expected non-empty redacted token label',
          });
        }
      }
    }
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }
  return { ok: true, value: deepCloneJson(input) as unknown as DualProjectionPayload };
}

export function createDualProjection(
  input: Omit<DualProjectionPayload, 'projection_kind'>,
): DualProjectionPayload {
  if (!isPlainObject(input)) {
    throw new WorldValidationError([
      { path: 'dual_projection', code: 'INVALID_TYPE', message: 'Expected plain object' },
    ]);
  }
  const obj = input as unknown as Record<string, unknown>;
  const forbiddenCheck: WorldValidationIssue[] = [];
  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_WORLD_KEYS.has(key)) {
      forbiddenCheck.push({ path: key, code: 'FORBIDDEN_KEY', message: `Forbidden key "${key}"` });
    }
  }
  if (forbiddenCheck.length > 0) {
    throw new WorldValidationError(forbiddenCheck);
  }
  const res = validateDualProjectionPayload({
    ...obj,
    projection_kind: ZYLO_DUAL_PROJECTION_KIND,
  });
  if (!res.ok) {
    throw new WorldValidationError(res.issues);
  }
  return deepFreeze(res.value);
}

export function isDualProjectionPayload(value: unknown): value is DualProjectionPayload {
  if (!isPlainObject(value) || value['projection_kind'] !== ZYLO_DUAL_PROJECTION_KIND) {
    return false;
  }
  return validateDualProjectionPayload(value).ok;
}

/**
 * Projects a dual-projection value strictly for the target BYOM provider tier.
 *
 * Security / continuity invariant (per mem_7a07ef93):
 * - `permissive`: returns exact `full_detail`.
 * - `standard`: returns `full_detail` when `sensitive === false`, else
 *   `standard_summary ?? clinical_summary`.
 * - `strict`: ALWAYS returns `clinical_summary` with zero `full_detail` or
 *   `explicit_tokens_redacted` keys anywhere in the projected result.
 */
export function projectDualValue(
  payload: DualProjectionPayload,
  providerTier: ProviderTier,
): ProjectedDualValue {
  const tier = validateProviderTier(providerTier);
  const res = validateDualProjectionPayload(payload);
  if (!res.ok) {
    throw new WorldValidationError(res.issues);
  }
  const valid = res.value;

  if (tier === 'permissive') {
    return deepFreeze({
      provider_tier: tier,
      sensitive: valid.sensitive,
      abstracted: false,
      projection_mode: 'full',
      value: deepCloneJson(valid.full_detail),
    });
  }

  if (tier === 'standard' && !valid.sensitive) {
    return deepFreeze({
      provider_tier: tier,
      sensitive: false,
      abstracted: false,
      projection_mode: 'full',
      value: deepCloneJson(valid.full_detail),
    });
  }

  if (tier === 'standard') {
    return deepFreeze({
      provider_tier: tier,
      sensitive: true,
      abstracted: true,
      projection_mode: 'standard',
      value: valid.standard_summary ?? valid.clinical_summary,
    });
  }

  // strict tier ALWAYS receives clinical_summary abstraction.
  return deepFreeze({
    provider_tier: 'strict',
    sensitive: valid.sensitive,
    abstracted: true,
    projection_mode: 'clinical',
    value: valid.clinical_summary,
  });
}

function projectJsonValueRecursively(
  value: JsonValue,
  tier: ProviderTier,
  stats: { abstracted: boolean },
): JsonValue {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => projectJsonValueRecursively(item, tier, stats));
  }
  if (isPlainObject(value) && value['projection_kind'] === ZYLO_DUAL_PROJECTION_KIND) {
    const res = validateDualProjectionPayload(value);
    if (!res.ok) {
      // Fail closed on corrupted dual-projection payload rather than leaking raw full_detail.
      throw new WorldValidationError(res.issues);
    }
    const projected = projectDualValue(res.value, tier);
    if (projected.abstracted) stats.abstracted = true;
    return projected.value;
  }
  const out: Record<string, JsonValue> = {};
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_WORLD_KEYS.has(key)) {
      throw new WorldValidationError([
        { path: key, code: 'FORBIDDEN_KEY', message: `Forbidden key "${key}"` },
      ]);
    }
    // Defense in depth: strip raw explicit token metadata keys in strict mode even outside wrapper.
    if (tier === 'strict' && (key === 'full_detail' || key === 'explicit_tokens_redacted')) {
      stats.abstracted = true;
      continue;
    }
    out[key] = projectJsonValueRecursively((value as JsonObject)[key]!, tier, stats);
  }
  return out;
}

/**
 * Projects a structured `HandoffWorkingNote` strictly for the target provider
 * tier, ensuring `full_detail` and `explicit_tokens_redacted` never survive into
 * `strict` (or sensitive `standard`) contexts.
 */
export function projectHandoffNoteForProvider(
  note: HandoffWorkingNote,
  providerTier: ProviderTier,
): ProjectedHandoffWorkingNote {
  const tier = validateProviderTier(providerTier);
  if (!isPlainObject(note)) {
    throw new WorldValidationError([
      { path: 'note', code: 'INVALID_TYPE', message: 'Expected plain HandoffWorkingNote object' },
    ]);
  }
  const noteCheck = validateHandoffWorkingNote(note);
  if (!noteCheck.ok) {
    throw new WorldValidationError(noteCheck.issues);
  }
  const validNote = noteCheck.value;
  let abstracted = false;
  let projectionMode: 'full' | 'standard' | 'clinical' = 'full';
  let subtextSummary = validNote.subtext_summary;
  let detailValue: JsonValue | undefined;

  if (validNote.dual_projection !== undefined) {
    const projected = projectDualValue(validNote.dual_projection, tier);
    abstracted = projected.abstracted;
    projectionMode = projected.projection_mode;
    detailValue = projected.value;
    if (projected.abstracted && typeof projected.value === 'string') {
      subtextSummary = projected.value;
    }
  }

  const out: Record<string, unknown> = {
    provider_tier: tier,
    abstracted,
    projection_mode: projectionMode,
    handoff_id: note.handoff_id,
    project_id: note.project_id,
    task_id: note.task_id,
    episode_id: note.episode_id,
    reason: note.reason,
    created_turn: note.created_turn,
    ttl_turns: note.ttl_turns,
    last_refreshed_turn: note.last_refreshed_turn,
    expires_at_turn: note.expires_at_turn,
    active_scene_id: note.active_scene_id,
    active_mood: note.active_mood,
    subtext_summary: subtextSummary,
    created_at: note.created_at,
  };
  if (detailValue !== undefined) out['detail_value'] = detailValue;
  if (note.canonical_key !== undefined) out['canonical_key'] = note.canonical_key;
  if (note.target_path !== undefined) out['target_path'] = note.target_path;
  if (note.category !== undefined) out['category'] = note.category;
  if (note.epistemic_status !== undefined) out['epistemic_status'] = note.epistemic_status;
  if (note.from_model_id !== undefined) out['from_model_id'] = note.from_model_id;
  if (note.to_model_id !== undefined) out['to_model_id'] = note.to_model_id;

  return deepFreeze(out as unknown as ProjectedHandoffWorkingNote);
}

/**
 * Returns a brand-new deeply frozen `CurrentReport` view with all embedded
 * `zylo_dual_v1` values (and nested `full_detail`/`explicit_tokens_redacted`
 * keys in `strict` mode) projected for the active BYOM provider tier.
 * Never mutates `baseMap` or `report`.
 */
export function projectCurrentReportForProvider(
  baseMap: BaseMap,
  report: CurrentReport,
  providerTier: ProviderTier,
): CurrentReport {
  const tier = validateProviderTier(providerTier);
  assertBaseMapImmutable(baseMap);
  const reportRes = validateCurrentReport(report);
  if (!reportRes.ok) {
    throw new WorldValidationError(reportRes.issues);
  }
  const stats = { abstracted: false };
  const projectedEntries: CurrentReportEntry[] = reportRes.value.entries.map((entry) => ({
    ...deepCloneJson(entry),
    previous_value: projectJsonValueRecursively(entry.previous_value, tier, stats),
    new_value: projectJsonValueRecursively(entry.new_value, tier, stats),
  }));

  return deepFreeze({
    schema_version: reportRes.value.schema_version,
    project_id: reportRes.value.project_id,
    base_map_id: reportRes.value.base_map_id,
    base_map_version: reportRes.value.base_map_version,
    entries: projectedEntries,
  });
}

/**
 * Merges a provider-tier-filtered `CurrentReport` view over the immutable
 * `BaseMap` so strict models and strict Archivist passes receive full
 * continuity with zero explicit token leakage.
 */
export function projectEffectiveWorldStateForProvider(
  baseMap: BaseMap,
  report: CurrentReport,
  providerTier: ProviderTier,
): EffectiveWorldState {
  const projected = projectCurrentReportForProvider(baseMap, report, providerTier);
  return mergeEffectiveWorldState(baseMap, projected);
}
