import {
  ZYLO_EPISODE_SOURCE_TIERS,
  type ZyloEpisodeSourceTier,
} from '../events/types.js';
import {
  WorldValidationError,
  checkAllowedKeys,
  deepCloneJson,
  deepFreeze,
  hasOwn,
  isPlainObject,
  optionalNullableNonEmptyString,
  optionalSafeInt,
  optionalUnitNumber,
  requireEnum,
  requireNonEmptyString,
  requireSafeInt,
  type WorldValidationIssue,
  type WorldValidationResult,
} from '../world/shared.js';
import {
  ZYLO_EPISODE_SCHEMA_VERSION,
  ZYLO_EPISODE_STATUSES,
  type EpisodeBlueprint,
  type EpisodeResolutionResult,
  type EpisodeSizingSummary,
  type EpisodeSourceCandidate,
} from './types.js';

const CANDIDATE_KEYS = new Set([
  'blueprint_id',
  'episode_id',
  'title',
  'source_tier',
  'summary',
  'soft_beats',
  'hook_facts',
  'target_scene_ids',
  'linked_base_map_node_ids',
  'estimated_turns',
  'world_time_hint',
]);

const BLUEPRINT_KEYS = new Set([
  'schema_version',
  'blueprint_id',
  'episode_id',
  'episode_number',
  'title',
  'source_tier',
  'status',
  'summary',
  'soft_beats',
  'hook_facts',
  'target_scene_ids',
  'linked_base_map_node_ids',
  'estimated_turns',
  'facts_not_orders',
  'world_time_hint',
  'lorebook_density_score',
  'affected_by_ripple_entry_ids',
]);

const RESOLVE_PARAMS_KEYS = new Set([
  'episode_number',
  'user_candidates',
  'lorebook_candidates',
  'ai_draft_candidates',
  'lorebook_entry_count',
  'placed_character_count',
]);

function validateStringArray(
  obj: Record<string, unknown>,
  key: string,
  basePath: string,
  required: boolean,
  issues: WorldValidationIssue[],
): string[] {
  const path = basePath ? `${basePath}.${key}` : key;
  if (!hasOwn(obj, key)) {
    if (required) {
      issues.push({ path, code: 'MISSING_FIELD', message: `Required field "${key}" is missing` });
    }
    return [];
  }
  const value = obj[key];
  if (!Array.isArray(value)) {
    issues.push({ path, code: 'INVALID_TYPE', message: `Expected string array for "${key}"` });
    return [];
  }
  const out: string[] = [];
  for (let i = 0; i < value.length; i++) {
    const item = value[i];
    if (typeof item !== 'string') {
      issues.push({ path: `${path}[${i}]`, code: 'INVALID_TYPE', message: 'Expected string item' });
    } else if (item.trim().length === 0) {
      issues.push({
        path: `${path}[${i}]`,
        code: 'EMPTY_STRING',
        message: 'Expected non-empty string item',
      });
    } else {
      out.push(item);
    }
  }
  return out;
}

export function validateEpisodeSourceCandidate(
  input: unknown,
  basePath = 'candidate',
  expectedTier?: ZyloEpisodeSourceTier,
): WorldValidationResult<EpisodeSourceCandidate> {
  const issues: WorldValidationIssue[] = [];
  if (!isPlainObject(input)) {
    return {
      ok: false,
      issues: [{ path: basePath, code: 'INVALID_TYPE', message: 'Expected plain EpisodeSourceCandidate object' }],
    };
  }
  checkAllowedKeys(input, CANDIDATE_KEYS, basePath, issues);
  requireNonEmptyString(input, 'blueprint_id', basePath, issues);
  requireNonEmptyString(input, 'episode_id', basePath, issues);
  requireNonEmptyString(input, 'title', basePath, issues);
  const tier = requireEnum(input, 'source_tier', ZYLO_EPISODE_SOURCE_TIERS, basePath, issues);
  if (expectedTier !== undefined && tier !== null && tier !== expectedTier) {
    issues.push({
      path: `${basePath}.source_tier`,
      code: 'CROSS_FIELD_INVARIANT',
      message: `Expected source_tier "${expectedTier}" in ${expectedTier}_candidates bucket, got "${tier}"`,
    });
  }
  requireNonEmptyString(input, 'summary', basePath, issues);
  validateStringArray(input, 'soft_beats', basePath, true, issues);
  validateStringArray(input, 'hook_facts', basePath, true, issues);
  const targetScenes = validateStringArray(input, 'target_scene_ids', basePath, true, issues);
  if (hasOwn(input, 'target_scene_ids') && targetScenes.length === 0) {
    issues.push({
      path: `${basePath}.target_scene_ids`,
      code: 'OUT_OF_RANGE',
      message: 'target_scene_ids must contain at least one scene id',
    });
  }
  validateStringArray(input, 'linked_base_map_node_ids', basePath, false, issues);
  optionalSafeInt(input, 'estimated_turns', basePath, 1, issues);
  optionalNullableNonEmptyString(input, 'world_time_hint', basePath, issues);

  if (issues.length > 0) {
    return { ok: false, issues };
  }
  return { ok: true, value: deepCloneJson(input) as unknown as EpisodeSourceCandidate };
}

export function validateEpisodeBlueprint(
  input: unknown,
  basePath = 'blueprint',
): WorldValidationResult<EpisodeBlueprint> {
  const issues: WorldValidationIssue[] = [];
  if (!isPlainObject(input)) {
    return {
      ok: false,
      issues: [{ path: basePath, code: 'INVALID_TYPE', message: 'Expected plain EpisodeBlueprint object' }],
    };
  }
  checkAllowedKeys(input, BLUEPRINT_KEYS, basePath, issues);
  if (!hasOwn(input, 'schema_version')) {
    issues.push({
      path: `${basePath}.schema_version`,
      code: 'MISSING_FIELD',
      message: 'Required field "schema_version" is missing',
    });
  } else if (typeof input['schema_version'] !== 'string') {
    issues.push({
      path: `${basePath}.schema_version`,
      code: 'INVALID_TYPE',
      message: 'Expected string',
    });
  } else if (input['schema_version'] !== ZYLO_EPISODE_SCHEMA_VERSION) {
    issues.push({
      path: `${basePath}.schema_version`,
      code: 'INVALID_ENUM',
      message: `Expected schema_version "${ZYLO_EPISODE_SCHEMA_VERSION}"`,
    });
  }
  requireNonEmptyString(input, 'blueprint_id', basePath, issues);
  requireNonEmptyString(input, 'episode_id', basePath, issues);
  requireSafeInt(input, 'episode_number', basePath, 1, issues);
  requireNonEmptyString(input, 'title', basePath, issues);
  const tier = requireEnum(input, 'source_tier', ZYLO_EPISODE_SOURCE_TIERS, basePath, issues);
  const status = requireEnum(input, 'status', ZYLO_EPISODE_STATUSES, basePath, issues);
  if (tier === 'ai_draft' && status !== null && status !== 'draft') {
    issues.push({
      path: `${basePath}.status`,
      code: 'CROSS_FIELD_INVARIANT',
      message: 'ai_draft episodes must always stay in "draft" status',
    });
  }
  requireNonEmptyString(input, 'summary', basePath, issues);
  validateStringArray(input, 'soft_beats', basePath, true, issues);
  validateStringArray(input, 'hook_facts', basePath, true, issues);
  const scenes = validateStringArray(input, 'target_scene_ids', basePath, true, issues);
  if (hasOwn(input, 'target_scene_ids') && scenes.length === 0) {
    issues.push({
      path: `${basePath}.target_scene_ids`,
      code: 'OUT_OF_RANGE',
      message: 'target_scene_ids must contain at least one scene id',
    });
  }
  validateStringArray(input, 'linked_base_map_node_ids', basePath, true, issues);
  requireSafeInt(input, 'estimated_turns', basePath, 1, issues);
  if (!hasOwn(input, 'facts_not_orders')) {
    issues.push({
      path: `${basePath}.facts_not_orders`,
      code: 'MISSING_FIELD',
      message: 'Required field "facts_not_orders" is missing',
    });
  } else if (input['facts_not_orders'] !== true) {
    issues.push({
      path: `${basePath}.facts_not_orders`,
      code: 'CROSS_FIELD_INVARIANT',
      message: 'facts_not_orders must always be true (never railroad player agency)',
    });
  }
  optionalNullableNonEmptyString(input, 'world_time_hint', basePath, issues);
  if (!hasOwn(input, 'world_time_hint')) {
    issues.push({
      path: `${basePath}.world_time_hint`,
      code: 'MISSING_FIELD',
      message: 'Required field "world_time_hint" is missing (use null if unset)',
    });
  }
  optionalUnitNumber(input, 'lorebook_density_score', basePath, issues);
  validateStringArray(input, 'affected_by_ripple_entry_ids', basePath, false, issues);

  if (issues.length > 0) {
    return { ok: false, issues };
  }
  return { ok: true, value: deepCloneJson(input) as unknown as EpisodeBlueprint };
}

export interface ResolveEpisodeSourceParams {
  readonly episode_number: number;
  readonly user_candidates?: readonly EpisodeSourceCandidate[];
  readonly lorebook_candidates?: readonly EpisodeSourceCandidate[];
  readonly ai_draft_candidates?: readonly EpisodeSourceCandidate[];
  readonly lorebook_entry_count?: number;
  readonly placed_character_count?: number;
}

function computeDraftSizing(
  lorebookEntryCount: number,
  placedCharacterCount: number,
  overrideTurns?: number,
): EpisodeSizingSummary {
  const rawDensity = Math.min(1, Number(((lorebookEntryCount + placedCharacterCount * 2) / 24).toFixed(4)));
  const computedTurns = Math.min(40, Math.max(6, Math.round(8 + lorebookEntryCount * 0.6 + placedCharacterCount * 2)));
  const estimatedTurns = overrideTurns ?? computedTurns;
  return {
    estimated_turns: estimatedTurns,
    lorebook_density_score: rawDensity,
    lorebook_entry_count: lorebookEntryCount,
    placed_character_count: placedCharacterCount,
    rationale: overrideTurns
      ? `Explicit candidate estimated_turns=${overrideTurns} (density=${rawDensity}, lorebook=${lorebookEntryCount}, chars=${placedCharacterCount}).`
      : `Sized from lorebook_entry_count=${lorebookEntryCount} and placed_character_count=${placedCharacterCount} (density=${rawDensity} -> ${estimatedTurns} turns).`,
  };
}

/**
 * Resolves the active Episode Blueprint using strict 3-tier priority:
 *   1. `user` (ready)
 *   2. `lorebook` (ready)
 *   3. `ai_draft` (always kept in `draft` status, sized from lorebook density + character placement)
 *
 * Output is deeply frozen with `facts_not_orders: true`.
 */
export function resolveEpisodeSource(params: ResolveEpisodeSourceParams): EpisodeResolutionResult {
  const issues: WorldValidationIssue[] = [];
  if (!isPlainObject(params)) {
    throw new WorldValidationError([
      { path: 'params', code: 'INVALID_TYPE', message: 'Expected plain ResolveEpisodeSourceParams object' },
    ]);
  }
  checkAllowedKeys(params as unknown as Record<string, unknown>, RESOLVE_PARAMS_KEYS, 'params', issues);
  const episodeNumber = requireSafeInt(
    params as unknown as Record<string, unknown>,
    'episode_number',
    'params',
    1,
    issues,
  );
  const lorebookEntryCount = hasOwn(params as unknown as Record<string, unknown>, 'lorebook_entry_count')
    ? requireSafeInt(params as unknown as Record<string, unknown>, 'lorebook_entry_count', 'params', 0, issues)
    : 0;
  const placedCharacterCount = hasOwn(params as unknown as Record<string, unknown>, 'placed_character_count')
    ? requireSafeInt(params as unknown as Record<string, unknown>, 'placed_character_count', 'params', 0, issues)
    : 0;

  const validateBucket = (
    key: 'user_candidates' | 'lorebook_candidates' | 'ai_draft_candidates',
    tier: ZyloEpisodeSourceTier,
  ): EpisodeSourceCandidate[] => {
    const raw = (params as unknown as Record<string, unknown>)[key];
    if (raw === undefined) return [];
    if (!Array.isArray(raw)) {
      issues.push({ path: `params.${key}`, code: 'INVALID_TYPE', message: `Expected array for ${key}` });
      return [];
    }
    const out: EpisodeSourceCandidate[] = [];
    for (let i = 0; i < raw.length; i++) {
      const res = validateEpisodeSourceCandidate(raw[i], `params.${key}[${i}]`, tier);
      if (!res.ok) {
        issues.push(...res.issues);
      } else {
        out.push(res.value);
      }
    }
    return out;
  };

  const userList = validateBucket('user_candidates', 'user');
  const lorebookList = validateBucket('lorebook_candidates', 'lorebook');
  const draftList = validateBucket('ai_draft_candidates', 'ai_draft');

  if (issues.length > 0) {
    throw new WorldValidationError(issues);
  }

  let chosen: EpisodeSourceCandidate | undefined;
  let rejectedLowerTierCount = 0;
  if (userList.length > 0) {
    chosen = userList[0]!;
    rejectedLowerTierCount = lorebookList.length + draftList.length;
  } else if (lorebookList.length > 0) {
    chosen = lorebookList[0]!;
    rejectedLowerTierCount = draftList.length;
  } else if (draftList.length > 0) {
    chosen = draftList[0]!;
    rejectedLowerTierCount = 0;
  } else {
    throw new WorldValidationError([
      {
        path: 'params',
        code: 'MISSING_FIELD',
        message: 'At least one episode candidate (user, lorebook, or ai_draft) is required',
      },
    ]);
  }

  const sizing = computeDraftSizing(
    lorebookEntryCount ?? 0,
    placedCharacterCount ?? 0,
    chosen.estimated_turns,
  );

  const blueprint: EpisodeBlueprint = {
    schema_version: ZYLO_EPISODE_SCHEMA_VERSION,
    blueprint_id: chosen.blueprint_id,
    episode_id: chosen.episode_id,
    episode_number: episodeNumber!,
    title: chosen.title,
    source_tier: chosen.source_tier,
    status: chosen.source_tier === 'ai_draft' ? 'draft' : 'ready',
    summary: chosen.summary,
    soft_beats: [...chosen.soft_beats],
    hook_facts: [...chosen.hook_facts],
    target_scene_ids: [...chosen.target_scene_ids],
    linked_base_map_node_ids: [...(chosen.linked_base_map_node_ids ?? [])],
    estimated_turns: sizing.estimated_turns,
    facts_not_orders: true,
    world_time_hint: chosen.world_time_hint ?? null,
    lorebook_density_score: sizing.lorebook_density_score,
  };

  return deepFreeze({
    blueprint,
    tier_used: chosen.source_tier,
    rejected_lower_tier_count: rejectedLowerTierCount,
    sizing,
  });
}
