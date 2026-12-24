import {
  ZYLO_GRAVITIES,
  ZYLO_RULESET_MANIFEST_SCHEMA_VERSION,
  ZYLO_STAGES,
  type PartialRulesetManifestInput,
  type ZyloGravity,
  type ZyloGravityDefaults,
  type ZyloRulesetManifest,
  type ZyloStage,
} from './types.js';
import {
  BOUNDARY_ANALYSIS_KEYS,
  CRYSTALLIZATION_KEYS,
  FORBIDDEN_MANIFEST_KEYS,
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

function deepCloneJson<T>(value: T, seen = new WeakSet<object>()): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (seen.has(value as object)) {
    throw new ZyloRulesetManifestValidationError([
      { path: '', code: 'INVALID_JSON', message: 'Circular reference is not valid JSON' },
    ]);
  }
  if (Array.isArray(value)) {
    seen.add(value);
    const copy = value.map((item) => deepCloneJson(item, seen));
    seen.delete(value);
    return copy as unknown as T;
  }
  if (!isPlainObject(value)) {
    return value;
  }
  seen.add(value);
  const copy: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    if (FORBIDDEN_MANIFEST_KEYS.has(key)) {
      throw new ZyloRulesetManifestValidationError([
        { path: key, code: 'FORBIDDEN_KEY', message: `Forbidden object key "${key}"` },
      ]);
    }
    copy[key] = deepCloneJson(value[key], seen);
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
    if (!basePath && nestedAllowed && value !== null && isPlainObject(value)) {
      assertSafePartialKeys(value, nestedAllowed, path, issues);
    }
  }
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
    if (key === 'style_module') {
      target[key] = nextValue === null ? null : isPlainObject(nextValue) ? deepCloneJson(nextValue) : nextValue;
      continue;
    }
    const isMergeableSection =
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

/**
 * Resolve a starter preset, partial manifest input, or full manifest into a
 * validated `ZyloRulesetManifest`.
 *
 * Resolution precedence (lowest -> highest):
 * 1. Stage starter preset (`RULESET_PRESETS[stage]`)
 * 2. Gravity defaults (`GRAVITY_DEFAULTS[gravity]`) whenever `gravity` is
 *    applied to a partial input or changed via `overrides`
 * 3. Explicit fields on `presetOrInput`
 * 4. Explicit partial `overrides`
 *
 * Always returns a fresh object without mutating frozen presets or inputs,
 * and rejects invalid/unknown/forbidden/contradictory configurations.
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

    if (safeOverrides && hasOwn(safeOverrides, 'gravity')) {
      const nextGravity = safeOverrides['gravity'];
      if (isGravity(nextGravity)) {
        if (nextGravity !== resolved['gravity']) {
          applyGravityDefaults(resolved, nextGravity);
        }
      } else {
        issues.push({
          path: 'gravity',
          code: typeof nextGravity === 'string' ? 'INVALID_ENUM' : 'INVALID_TYPE',
          message:
            typeof nextGravity === 'string'
              ? `Expected one of: ${ZYLO_GRAVITIES.join(', ')}`
              : 'Expected string',
        });
      }
    }
    if (safeOverrides) {
      mergePartialInto(resolved, safeOverrides);
    }
  } else if (isPlainObject(presetOrInput)) {
    assertSafePartialKeys(presetOrInput, MANIFEST_TOP_LEVEL_KEYS, '', issues);

    if (isFullManifestCandidate(presetOrInput)) {
      resolved = deepCloneJson(presetOrInput);
      if (safeOverrides && hasOwn(safeOverrides, 'gravity')) {
        const nextGravity = safeOverrides['gravity'];
        if (isGravity(nextGravity)) {
          if (nextGravity !== resolved['gravity']) {
            applyGravityDefaults(resolved, nextGravity);
          }
        } else {
          issues.push({
            path: 'gravity',
            code: typeof nextGravity === 'string' ? 'INVALID_ENUM' : 'INVALID_TYPE',
            message:
              typeof nextGravity === 'string'
                ? `Expected one of: ${ZYLO_GRAVITIES.join(', ')}`
                : 'Expected string',
          });
        }
      }
      if (safeOverrides) {
        mergePartialInto(resolved, safeOverrides);
      }
    } else {
      const requestedStage =
        hasOwn(presetOrInput, 'stage') ? presetOrInput['stage'] : undefined;
      const overrideStage =
        safeOverrides && hasOwn(safeOverrides, 'stage') ? safeOverrides['stage'] : undefined;
      const effectiveStage = overrideStage !== undefined ? overrideStage : requestedStage;

      if (!isStage(effectiveStage)) {
        if (effectiveStage === undefined) {
          issues.push({
            path: 'stage',
            code: 'MISSING_FIELD',
            message: 'Required field "stage" is missing',
          });
        } else {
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

      const baseGravity = hasOwn(presetOrInput, 'gravity') ? presetOrInput['gravity'] : undefined;
      const overrideGravity =
        safeOverrides && hasOwn(safeOverrides, 'gravity') ? safeOverrides['gravity'] : undefined;
      const effectiveGravity = overrideGravity !== undefined ? overrideGravity : baseGravity;

      if (effectiveGravity !== undefined) {
        if (isGravity(effectiveGravity)) {
          if (effectiveGravity !== resolved['gravity']) {
            applyGravityDefaults(resolved, effectiveGravity);
          }
        } else {
          issues.push({
            path: 'gravity',
            code: typeof effectiveGravity === 'string' ? 'INVALID_ENUM' : 'INVALID_TYPE',
            message:
              typeof effectiveGravity === 'string'
                ? `Expected one of: ${ZYLO_GRAVITIES.join(', ')}`
                : 'Expected string',
          });
        }
      }

      mergePartialInto(resolved, presetOrInput);
      if (safeOverrides) {
        mergePartialInto(resolved, safeOverrides);
      }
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

  if (issues.length > 0) {
    throw new ZyloRulesetManifestValidationError(issues);
  }

  return parseRulesetManifest(resolved);
}
