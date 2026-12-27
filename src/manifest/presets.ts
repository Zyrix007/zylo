import {
  DEFAULT_DIFFICULTY_TIER,
  ZYLO_DIFFICULTY_TIERS,
  ZYLO_GRAVITIES,
  ZYLO_RULESET_MANIFEST_SCHEMA_VERSION,
  ZYLO_STAGES,
  type PartialRulesetManifestInput,
  type ZyloDifficultyTier,
  type ZyloGravity,
  type ZyloGravityDefaults,
  type ZyloImmersionName,
  type ZyloRulesetManifest,
  type ZyloStage,
} from './types.js';
import {
  DIFFICULTY_TIER_PRESETS,
  isDifficultyTier,
  parseDifficultyTier,
} from './tiers.js';
import {
  BLIND_MODE_KEYS,
  BOUNDARY_ANALYSIS_KEYS,
  CRYSTALLIZATION_KEYS,
  FORBIDDEN_MANIFEST_KEYS,
  IMMERSION_POLICY_KEYS,
  MANIFEST_TOP_LEVEL_KEYS,
  MICRO_CHECKPOINT_TRIGGER_KEYS,
  NARRATION_GUARDRAILS_KEYS,
  SOURCE_AND_DEPTH_KEYS,
  STYLE_MODULE_KEYS,
  ZyloRulesetManifestValidationError,
  isPlainObject,
  parseRulesetManifest,
  type ManifestValidationIssue,
} from './validate.js';

function deepFreeze<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  Object.freeze(value);
  for (const key of Object.keys(value as Record<string, unknown>)) {
    deepFreeze((value as Record<string, unknown>)[key]);
  }
  return value;
}

function deepCloneJson<T>(
  value: T,
  basePath = '',
  seen = new WeakSet<object>(),
): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (seen.has(value as object)) {
    throw new ZyloRulesetManifestValidationError([
      { path: basePath, code: 'INVALID_JSON', message: 'Circular reference is not valid JSON' },
    ]);
  }
  if (Array.isArray(value)) {
    seen.add(value);
    const copy = value.map((item, idx) => deepCloneJson(item, `${basePath}[${idx}]`, seen));
    seen.delete(value);
    return copy as unknown as T;
  }
  if (!isPlainObject(value)) {
    return value;
  }
  seen.add(value);
  const copy: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    const childPath = basePath ? `${basePath}.${key}` : key;
    if (FORBIDDEN_MANIFEST_KEYS.has(key)) {
      throw new ZyloRulesetManifestValidationError([
        { path: childPath, code: 'FORBIDDEN_KEY', message: `Forbidden object key "${key}"` },
      ]);
    }
    copy[key] = deepCloneJson(value[key], childPath, seen);
  }
  seen.delete(value);
  return copy as T;
}

/**
 * Default policy bundles driven by the Gravity dial.
 * Applied before explicit partial overrides in `resolveRulesetManifest`.
 */
export const GRAVITY_DEFAULTS: Readonly<Record<ZyloGravity, ZyloGravityDefaults>> = deepFreeze({
  freefall: {
    adherence: 'loose_inspiration',
    crystallization: {
      policy: 'personal_and_props',
      use_user_energy_signal: true,
      require_relevance_filter: true,
    },
    micro_checkpoint_trigger: {
      mode: 'turns',
      turn_interval: 15,
      energy_threshold: null,
    },
    handoff_note_ttl_turns: 4,
    world_clock_mode: 'off',
    boundary_analysis: {
      user_energy_map: false,
      character_drift: false,
      divergence_ripple: false,
      working_note_triage: true,
      hanging_threads: false,
      secret_room_audit: false,
      undo_friction_signal: false,
    },
  },
  balanced: {
    adherence: 'balanced_canon',
    crystallization: {
      policy: 'personal_and_props',
      use_user_energy_signal: true,
      require_relevance_filter: true,
    },
    micro_checkpoint_trigger: {
      mode: 'first_reached',
      turn_interval: 12,
      energy_threshold: 10,
    },
    handoff_note_ttl_turns: 6,
    world_clock_mode: 'hybrid_auto',
    boundary_analysis: {
      user_energy_map: true,
      character_drift: true,
      divergence_ripple: false,
      working_note_triage: true,
      hanging_threads: true,
      secret_room_audit: false,
      undo_friction_signal: true,
    },
  },
  deep_immersive: {
    adherence: 'strict_bible',
    crystallization: {
      policy: 'strict',
      use_user_energy_signal: true,
      require_relevance_filter: true,
    },
    micro_checkpoint_trigger: {
      mode: 'first_reached',
      turn_interval: 10,
      energy_threshold: 8,
    },
    handoff_note_ttl_turns: 10,
    world_clock_mode: 'hybrid_auto',
    boundary_analysis: {
      user_energy_map: true,
      character_drift: true,
      divergence_ripple: true,
      working_note_triage: true,
      hanging_threads: true,
      secret_room_audit: true,
      undo_friction_signal: true,
    },
  },
});

/**
 * 4 one-click starter presets covering every Stage mode via config.
 * Note: Single-Character intentionally defaults crystallization ON
 * (`personal_and_props`) because improvised personal details and props are core
 * continuity assets.
 */
export const RULESET_PRESETS: Readonly<Record<ZyloStage, ZyloRulesetManifest>> = deepFreeze({
  single_character: {
    schema_version: ZYLO_RULESET_MANIFEST_SCHEMA_VERSION,
    id: 'preset_single_character',
    name: 'Single-Character',
    description: 'Focused 1-on-1 character roleplay with personal detail crystallization enabled.',
    stage: 'single_character',
    gravity: 'balanced',
    source_and_depth: {
      origin: 'character_sheet',
      adherence: GRAVITY_DEFAULTS.balanced.adherence,
    },
    crystallization: {
      policy: 'personal_and_props',
      use_user_energy_signal: true,
      require_relevance_filter: true,
    },
    micro_checkpoint_trigger: { ...GRAVITY_DEFAULTS.balanced.micro_checkpoint_trigger },
    handoff_note_ttl_turns: GRAVITY_DEFAULTS.balanced.handoff_note_ttl_turns,
    world_clock_mode: 'off',
    narration_guardrails: {
      pov: 'third_limited',
      forbid_god_modding: true,
      max_active_npcs_per_turn: 1,
    },
    style_module: null,
    boundary_analysis: { ...GRAVITY_DEFAULTS.balanced.boundary_analysis },
  },
  sandbox: {
    schema_version: ZYLO_RULESET_MANIFEST_SCHEMA_VERSION,
    id: 'preset_sandbox',
    name: 'AI Dungeon / Sandbox',
    description: 'Open-ended freeform play with light guardrails and fast turn-based checkpoints.',
    stage: 'sandbox',
    gravity: 'freefall',
    source_and_depth: {
      origin: 'blank',
      adherence: GRAVITY_DEFAULTS.freefall.adherence,
    },
    crystallization: { ...GRAVITY_DEFAULTS.freefall.crystallization },
    micro_checkpoint_trigger: { ...GRAVITY_DEFAULTS.freefall.micro_checkpoint_trigger },
    handoff_note_ttl_turns: GRAVITY_DEFAULTS.freefall.handoff_note_ttl_turns,
    world_clock_mode: GRAVITY_DEFAULTS.freefall.world_clock_mode,
    narration_guardrails: {
      pov: 'second',
      forbid_god_modding: true,
      max_active_npcs_per_turn: 2,
    },
    style_module: null,
    boundary_analysis: { ...GRAVITY_DEFAULTS.freefall.boundary_analysis },
  },
  immersive_world: {
    schema_version: ZYLO_RULESET_MANIFEST_SCHEMA_VERSION,
    id: 'preset_immersive_world',
    name: 'Immersive World',
    description: 'Lore-rich multi-character simulation with strict canon adherence and full boundary auditing.',
    stage: 'immersive_world',
    gravity: 'deep_immersive',
    source_and_depth: {
      origin: 'lorebook',
      adherence: GRAVITY_DEFAULTS.deep_immersive.adherence,
    },
    crystallization: {
      policy: 'structural_only',
      use_user_energy_signal: true,
      require_relevance_filter: true,
    },
    micro_checkpoint_trigger: { ...GRAVITY_DEFAULTS.deep_immersive.micro_checkpoint_trigger },
    handoff_note_ttl_turns: GRAVITY_DEFAULTS.deep_immersive.handoff_note_ttl_turns,
    world_clock_mode: GRAVITY_DEFAULTS.deep_immersive.world_clock_mode,
    narration_guardrails: {
      pov: 'third_limited',
      forbid_god_modding: true,
      max_active_npcs_per_turn: 2,
    },
    style_module: null,
    boundary_analysis: { ...GRAVITY_DEFAULTS.deep_immersive.boundary_analysis },
  },
  episode_mode: {
    schema_version: ZYLO_RULESET_MANIFEST_SCHEMA_VERSION,
    id: 'preset_episode_mode',
    name: 'Episode Mode',
    description: 'Structured episode pacing with Base Map ripple checks and room/secret epistemic auditing.',
    stage: 'episode_mode',
    gravity: 'balanced',
    source_and_depth: {
      origin: 'lorebook',
      adherence: GRAVITY_DEFAULTS.balanced.adherence,
    },
    crystallization: {
      policy: 'structural_only',
      use_user_energy_signal: true,
      require_relevance_filter: true,
    },
    micro_checkpoint_trigger: { ...GRAVITY_DEFAULTS.balanced.micro_checkpoint_trigger },
    handoff_note_ttl_turns: GRAVITY_DEFAULTS.balanced.handoff_note_ttl_turns,
    world_clock_mode: GRAVITY_DEFAULTS.balanced.world_clock_mode,
    narration_guardrails: {
      pov: 'third_limited',
      forbid_god_modding: true,
      max_active_npcs_per_turn: 2,
    },
    style_module: null,
    boundary_analysis: {
      ...GRAVITY_DEFAULTS.balanced.boundary_analysis,
      divergence_ripple: true,
      secret_room_audit: true,
    },
  },
});

const NESTED_ALLOWED_KEYS: Record<string, ReadonlySet<string>> = {
  immersion_policy: IMMERSION_POLICY_KEYS,
  blind_mode: BLIND_MODE_KEYS,
  source_and_depth: SOURCE_AND_DEPTH_KEYS,
  crystallization: CRYSTALLIZATION_KEYS,
  micro_checkpoint_trigger: MICRO_CHECKPOINT_TRIGGER_KEYS,
  narration_guardrails: NARRATION_GUARDRAILS_KEYS,
  style_module: STYLE_MODULE_KEYS,
  boundary_analysis: BOUNDARY_ANALYSIS_KEYS,
};

function hasOwn(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function isStage(value: unknown): value is ZyloStage {
  return typeof value === 'string' && ZYLO_STAGES.includes(value as ZyloStage);
}

function isGravity(value: unknown): value is ZyloGravity {
  return typeof value === 'string' && ZYLO_GRAVITIES.includes(value as ZyloGravity);
}

function assertSafePartialKeys(
  obj: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  basePath: string,
  issues: ManifestValidationIssue[],
): void {
  for (const key of Object.keys(obj)) {
    const path = basePath ? `${basePath}.${key}` : key;
    if (FORBIDDEN_MANIFEST_KEYS.has(key)) {
      issues.push({
        path,
        code: 'FORBIDDEN_KEY',
        message: `Forbidden object key "${key}"`,
      });
      continue;
    }
    if (!allowed.has(key)) {
      issues.push({
        path,
        code: 'UNKNOWN_FIELD',
        message: `Unexpected field "${key}"`,
      });
      continue;
    }
    const nestedAllowed = NESTED_ALLOWED_KEYS[key];
    const value = obj[key];
    if (value === undefined) {
      issues.push({
        path,
        code: 'INVALID_TYPE',
        message: 'Expected defined value, got undefined',
      });
      continue;
    }
    if (!basePath && nestedAllowed && value !== null && isPlainObject(value)) {
      assertSafePartialKeys(value, nestedAllowed, path, issues);
    }
  }
}

function applyTierDefaults(
  target: Record<string, unknown>,
  tier: ZyloDifficultyTier,
): void {
  const spec = DIFFICULTY_TIER_PRESETS[tier];
  target['difficulty_tier'] = tier;
  target['immersion_policy'] = { ...spec.immersion_policy };
  target['gravity'] = spec.gravity;

  const existingSource = isPlainObject(target['source_and_depth'])
    ? target['source_and_depth']
    : {};
  target['source_and_depth'] = {
    ...existingSource,
    adherence: spec.adherence,
  };
  target['crystallization'] = { ...spec.crystallization };
  target['micro_checkpoint_trigger'] = { ...spec.micro_checkpoint_trigger };
  target['handoff_note_ttl_turns'] = spec.handoff_note_ttl_turns;
  target['world_clock_mode'] = spec.world_clock_mode;
  target['boundary_analysis'] = { ...spec.boundary_analysis };
}

function applyGravityDefaults(
  target: Record<string, unknown>,
  gravity: ZyloGravity,
): void {
  const defaults = GRAVITY_DEFAULTS[gravity];
  target['gravity'] = gravity;

  const existingSource = isPlainObject(target['source_and_depth'])
    ? target['source_and_depth']
    : {};
  target['source_and_depth'] = {
    ...existingSource,
    adherence: defaults.adherence,
  };
  target['crystallization'] = { ...defaults.crystallization };
  target['micro_checkpoint_trigger'] = { ...defaults.micro_checkpoint_trigger };
  target['handoff_note_ttl_turns'] = defaults.handoff_note_ttl_turns;
  target['world_clock_mode'] = defaults.world_clock_mode;
  target['boundary_analysis'] = { ...defaults.boundary_analysis };
}

function mergePartialInto(
  target: Record<string, unknown>,
  patch: Record<string, unknown>,
): void {
  for (const key of Object.keys(patch)) {
    if (FORBIDDEN_MANIFEST_KEYS.has(key) || !MANIFEST_TOP_LEVEL_KEYS.has(key)) {
      continue;
    }
    const nextValue = patch[key];
    if (key === 'style_module' || key === 'blind_mode') {
      target[key] =
        nextValue === null
          ? null
          : isPlainObject(nextValue)
            ? deepCloneJson(nextValue, key)
            : nextValue;
      continue;
    }
    const isMergeableSection =
      key === 'immersion_policy' ||
      key === 'source_and_depth' ||
      key === 'crystallization' ||
      key === 'micro_checkpoint_trigger' ||
      key === 'narration_guardrails' ||
      key === 'boundary_analysis';
    if (isMergeableSection && isPlainObject(nextValue) && isPlainObject(target[key])) {
      const mergedSection: Record<string, unknown> = { ...(target[key] as Record<string, unknown>) };
      for (const nestedKey of Object.keys(nextValue)) {
        if (FORBIDDEN_MANIFEST_KEYS.has(nestedKey)) continue;
        mergedSection[nestedKey] = nextValue[nestedKey];
      }
      target[key] = mergedSection;
    } else {
      target[key] = nextValue;
    }
  }
}

function isFullManifestCandidate(obj: Record<string, unknown>): boolean {
  const requiredTop = [
    'schema_version',
    'stage',
    'gravity',
    'source_and_depth',
    'crystallization',
    'micro_checkpoint_trigger',
    'handoff_note_ttl_turns',
    'world_clock_mode',
    'narration_guardrails',
    'boundary_analysis',
  ];
  return requiredTop.every((key) => hasOwn(obj, key));
}

function applyRequestedTier(
  target: Record<string, unknown>,
  source: Record<string, unknown>,
  issues: ManifestValidationIssue[],
): void {
  if (!hasOwn(source, 'difficulty_tier')) return;
  const nextTier = source['difficulty_tier'];
  if (nextTier === undefined) return;
  if (isDifficultyTier(nextTier)) {
    if (nextTier !== target['difficulty_tier']) {
      applyTierDefaults(target, nextTier);
    }
    return;
  }
  issues.push({
    path: 'difficulty_tier',
    code: typeof nextTier === 'string' ? 'INVALID_ENUM' : 'INVALID_TYPE',
    message:
      typeof nextTier === 'string'
        ? `Expected one of: ${ZYLO_DIFFICULTY_TIERS.join(', ')}`
        : 'Expected string',
  });
}

function applyRequestedGravity(
  target: Record<string, unknown>,
  source: Record<string, unknown>,
  issues: ManifestValidationIssue[],
): void {
  if (!hasOwn(source, 'gravity')) return;
  const nextGravity = source['gravity'];
  if (nextGravity === undefined) return;
  if (isGravity(nextGravity)) {
    if (nextGravity !== target['gravity']) {
      applyGravityDefaults(target, nextGravity);
    }
    return;
  }
  issues.push({
    path: 'gravity',
    code: typeof nextGravity === 'string' ? 'INVALID_ENUM' : 'INVALID_TYPE',
    message:
      typeof nextGravity === 'string'
        ? `Expected one of: ${ZYLO_GRAVITIES.join(', ')}`
        : 'Expected string',
  });
}

/**
 * Resolve a starter preset, partial manifest input, or full manifest into a
 * validated `ZyloRulesetManifest`.
 *
 * Resolution precedence (lowest -> highest):
 * 1. Stage starter preset (`RULESET_PRESETS[stage]`)
 * 2. `presetOrInput.difficulty_tier` defaults (when provided on partial inputs)
 * 3. `presetOrInput.gravity` defaults (when different from current gravity)
 * 4. Explicit fields on `presetOrInput`
 * 5. `overrides.difficulty_tier` defaults (when different from resolved tier)
 * 6. `overrides.gravity` defaults (when different from resolved gravity)
 * 7. Explicit partial `overrides`
 *
 * Always returns a fresh object without mutating frozen presets or inputs,
 * and rejects invalid/unknown/forbidden/undefined/contradictory configurations.
 */
export function resolveRulesetManifest(
  presetOrInput: ZyloStage | ZyloRulesetManifest | PartialRulesetManifestInput,
  overrides?: PartialRulesetManifestInput,
): ZyloRulesetManifest {
  const issues: ManifestValidationIssue[] = [];

  if (overrides !== undefined && !isPlainObject(overrides)) {
    throw new ZyloRulesetManifestValidationError([
      { path: 'overrides', code: 'INVALID_TYPE', message: 'Expected plain overrides object' },
    ]);
  }

  const safeOverrides = overrides ? (overrides as Record<string, unknown>) : undefined;
  if (safeOverrides) {
    assertSafePartialKeys(safeOverrides, MANIFEST_TOP_LEVEL_KEYS, '', issues);
  }

  let resolved: Record<string, unknown>;

  if (typeof presetOrInput === 'string') {
    if (!isStage(presetOrInput)) {
      issues.push({
        path: 'stage',
        code: 'INVALID_ENUM',
        message: `Expected one of: ${ZYLO_STAGES.join(', ')}`,
      });
      throw new ZyloRulesetManifestValidationError(issues);
    }
    resolved = deepCloneJson(RULESET_PRESETS[presetOrInput]) as unknown as Record<string, unknown>;
  } else if (isPlainObject(presetOrInput)) {
    assertSafePartialKeys(presetOrInput, MANIFEST_TOP_LEVEL_KEYS, '', issues);

    if (isFullManifestCandidate(presetOrInput)) {
      resolved = deepCloneJson(presetOrInput);
    } else {
      const hasInputStage = hasOwn(presetOrInput, 'stage');
      const requestedStage = hasInputStage ? presetOrInput['stage'] : undefined;
      const overrideStage =
        safeOverrides && hasOwn(safeOverrides, 'stage') ? safeOverrides['stage'] : undefined;
      const inputTier = hasOwn(presetOrInput, 'difficulty_tier')
        ? presetOrInput['difficulty_tier']
        : undefined;
      const overrideTier =
        safeOverrides && hasOwn(safeOverrides, 'difficulty_tier')
          ? safeOverrides['difficulty_tier']
          : undefined;
      const inferredStage = isDifficultyTier(inputTier)
        ? DIFFICULTY_TIER_PRESETS[inputTier].default_stage
        : isDifficultyTier(overrideTier)
          ? DIFFICULTY_TIER_PRESETS[overrideTier].default_stage
          : undefined;
      const effectiveStage = hasInputStage
        ? requestedStage
        : overrideStage !== undefined
          ? overrideStage
          : inferredStage;

      if (!isStage(effectiveStage)) {
        if (
          !hasInputStage &&
          !(safeOverrides && hasOwn(safeOverrides, 'stage')) &&
          inferredStage === undefined
        ) {
          if (hasOwn(presetOrInput, 'difficulty_tier') && inputTier !== undefined && !isDifficultyTier(inputTier)) {
            applyRequestedTier({}, presetOrInput, issues);
          } else if (
            safeOverrides &&
            hasOwn(safeOverrides, 'difficulty_tier') &&
            overrideTier !== undefined &&
            !isDifficultyTier(overrideTier)
          ) {
            applyRequestedTier({}, safeOverrides, issues);
          } else {
            issues.push({
              path: 'stage',
              code: 'MISSING_FIELD',
              message: 'Required field "stage" is missing',
            });
          }
        } else if (effectiveStage !== undefined) {
          issues.push({
            path: 'stage',
            code: typeof effectiveStage === 'string' ? 'INVALID_ENUM' : 'INVALID_TYPE',
            message:
              typeof effectiveStage === 'string'
                ? `Expected one of: ${ZYLO_STAGES.join(', ')}`
                : 'Expected string',
          });
        }
        throw new ZyloRulesetManifestValidationError(issues);
      }

      resolved = deepCloneJson(RULESET_PRESETS[effectiveStage]) as unknown as Record<string, unknown>;
      applyRequestedTier(resolved, presetOrInput, issues);
      applyRequestedGravity(resolved, presetOrInput, issues);
      mergePartialInto(resolved, presetOrInput);
    }
  } else {
    throw new ZyloRulesetManifestValidationError([
      {
        path: '',
        code: 'INVALID_TYPE',
        message: 'Expected a stage preset name or plain manifest object',
      },
    ]);
  }

  if (safeOverrides) {
    applyRequestedTier(resolved, safeOverrides, issues);
    applyRequestedGravity(resolved, safeOverrides, issues);
    mergePartialInto(resolved, safeOverrides);
  }

  if (issues.length > 0) {
    throw new ZyloRulesetManifestValidationError(issues);
  }

  return parseRulesetManifest(resolved);
}

/**
 * Resolves a validated `ZyloRulesetManifest` from a 5-level ladder tier ID
 * (`L1`–`L5`) or named immersion level (`casual`–`matrix`), defaulting to `L3`
 * (`Immersive`). Power users may supply explicit partial `overrides` to hand-tune
 * any dial without losing tier identity.
 */
export function resolveRulesetManifestForTier(
  tierOrName: ZyloDifficultyTier | ZyloImmersionName = DEFAULT_DIFFICULTY_TIER,
  overrides?: PartialRulesetManifestInput,
): ZyloRulesetManifest {
  const tier = parseDifficultyTier(tierOrName);
  if (overrides !== undefined && !isPlainObject(overrides)) {
    throw new ZyloRulesetManifestValidationError([
      { path: 'overrides', code: 'INVALID_TYPE', message: 'Expected plain overrides object' },
    ]);
  }
  if (
    overrides &&
    hasOwn(overrides as Record<string, unknown>, 'difficulty_tier') &&
    overrides.difficulty_tier !== tier
  ) {
    throw new ZyloRulesetManifestValidationError([
      {
        path: 'difficulty_tier',
        code: 'CROSS_FIELD_INVARIANT',
        message: `Conflicting difficulty_tier override "${String(overrides.difficulty_tier)}" for requested tier "${tier}"`,
      },
    ]);
  }
  const spec = DIFFICULTY_TIER_PRESETS[tier];
  const base: PartialRulesetManifestInput = {
    stage: spec.default_stage,
    difficulty_tier: tier,
  };
  return resolveRulesetManifest(base, overrides);
}
