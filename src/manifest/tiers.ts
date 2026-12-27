import {
  DEFAULT_DIFFICULTY_TIER,
  ZYLO_DIFFICULTY_TIERS,
  ZYLO_IMMERSION_NAMES,
  type ZyloDifficultyTier,
  type ZyloDifficultyTierSpec,
  type ZyloImmersionName,
  type ZyloImmersionPolicy,
  type ZyloRippleRadius,
  type ZyloRulesetManifest,
} from './types.js';
import { ZyloRulesetManifestValidationError } from './validate.js';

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

/**
 * Exact 5-level Difficulty / Immersion Ladder presets (per `mem_decision-5level-ladder`).
 * Maps named tiers (`casual` -> `matrix`) and internal IDs (`L1` -> `L5`) to exact,
 * testable Ruleset Manifest dial combinations. Default is `L3` (`Immersive`).
 */
export const DIFFICULTY_TIER_PRESETS: Readonly<Record<ZyloDifficultyTier, ZyloDifficultyTierSpec>> =
  deepFreeze({
    L1: {
      tier: 'L1',
      name: 'casual',
      label: 'Casual',
      use_case: 'Sandbox exploration, experimental play, "what if" freedom',
      default_stage: 'sandbox',
      gravity: 'freefall',
      adherence: 'loose_inspiration',
      immersion_policy: {
        canon_adherence_level: 'low',
        divergence_tolerance: 'high',
        crystallization_mode: 'off_or_minimal',
        ripple_radius: 'local',
        pacing_source: 'player_driven',
      },
      crystallization: {
        policy: 'off',
        use_user_energy_signal: true,
        require_relevance_filter: true,
      },
      micro_checkpoint_trigger: {
        mode: 'off',
        turn_interval: null,
        energy_threshold: null,
      },
      handoff_note_ttl_turns: 4,
      world_clock_mode: 'off',
      boundary_analysis: {
        user_energy_map: false,
        character_drift: false,
        divergence_ripple: false,
        working_note_triage: false,
        hanging_threads: false,
        secret_room_audit: false,
        undo_friction_signal: false,
      },
    },
    L2: {
      tier: 'L2',
      name: 'guided',
      label: 'Guided',
      use_case: 'Story structure with room to breathe, guided narrative',
      default_stage: 'episode_mode',
      gravity: 'balanced',
      adherence: 'balanced_canon',
      immersion_policy: {
        canon_adherence_level: 'medium',
        divergence_tolerance: 'medium',
        crystallization_mode: 'major_beats',
        ripple_radius: 'regional',
        pacing_source: 'episode_suggested',
      },
      crystallization: {
        policy: 'structural_only',
        use_user_energy_signal: true,
        require_relevance_filter: true,
      },
      micro_checkpoint_trigger: {
        mode: 'turns',
        turn_interval: 15,
        energy_threshold: null,
      },
      handoff_note_ttl_turns: 6,
      world_clock_mode: 'manual',
      boundary_analysis: {
        user_energy_map: true,
        character_drift: false,
        divergence_ripple: true,
        working_note_triage: true,
        hanging_threads: true,
        secret_room_audit: false,
        undo_friction_signal: false,
      },
    },
    L3: {
      tier: 'L3',
      name: 'immersive',
      label: 'Immersive',
      use_case: 'Standard roleplay experience, balanced immersion',
      default_stage: 'immersive_world',
      gravity: 'balanced',
      adherence: 'balanced_canon',
      immersion_policy: {
        canon_adherence_level: 'high',
        divergence_tolerance: 'medium',
        crystallization_mode: 'episode_boundaries',
        ripple_radius: 'full',
        pacing_source: 'episode_boundaries',
      },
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
        divergence_ripple: true,
        working_note_triage: true,
        hanging_threads: true,
        secret_room_audit: false,
        undo_friction_signal: true,
      },
    },
    L4: {
      tier: 'L4',
      name: 'strict',
      label: 'Strict Bible',
      use_case: 'Lore-heavy worlds, canon fidelity, strict immersion',
      default_stage: 'immersive_world',
      gravity: 'deep_immersive',
      adherence: 'strict_bible',
      immersion_policy: {
        canon_adherence_level: 'very_high',
        divergence_tolerance: 'low',
        crystallization_mode: 'scene_level',
        ripple_radius: 'deep',
        pacing_source: 'episode_strict',
      },
      crystallization: {
        policy: 'strict',
        use_user_energy_signal: true,
        require_relevance_filter: true,
      },
      micro_checkpoint_trigger: {
        mode: 'first_reached',
        turn_interval: 8,
        energy_threshold: 6,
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
    L5: {
      tier: 'L5',
      name: 'matrix',
      label: 'The Matrix',
      use_case: 'Full immersion simulation, zero tolerance for drift, "the novel is reality"',
      default_stage: 'immersive_world',
      gravity: 'deep_immersive',
      adherence: 'strict_bible',
      immersion_policy: {
        canon_adherence_level: 'maximum',
        divergence_tolerance: 'zero',
        crystallization_mode: 'continuous',
        ripple_radius: 'total',
        pacing_source: 'engine_controlled',
      },
      crystallization: {
        policy: 'strict',
        use_user_energy_signal: true,
        require_relevance_filter: false,
      },
      micro_checkpoint_trigger: {
        mode: 'turns',
        turn_interval: 1,
        energy_threshold: null,
      },
      handoff_note_ttl_turns: 12,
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

export const IMMERSION_TO_TIER: Readonly<Record<ZyloImmersionName, ZyloDifficultyTier>> = deepFreeze({
  casual: 'L1',
  guided: 'L2',
  immersive: 'L3',
  strict: 'L4',
  matrix: 'L5',
});

export const TIER_TO_IMMERSION: Readonly<Record<ZyloDifficultyTier, ZyloImmersionName>> = deepFreeze({
  L1: 'casual',
  L2: 'guided',
  L3: 'immersive',
  L4: 'strict',
  L5: 'matrix',
});

export function isDifficultyTier(value: unknown): value is ZyloDifficultyTier {
  return typeof value === 'string' && ZYLO_DIFFICULTY_TIERS.includes(value as ZyloDifficultyTier);
}

export function isImmersionName(value: unknown): value is ZyloImmersionName {
  return typeof value === 'string' && ZYLO_IMMERSION_NAMES.includes(value as ZyloImmersionName);
}

/**
 * Parses an internal difficulty tier (`L1`–`L5`, case-insensitive) or a named
 * immersion tier (`casual|guided|immersive|strict|matrix`, case-insensitive).
 */
export function parseDifficultyTier(input: unknown): ZyloDifficultyTier {
  if (typeof input !== 'string') {
    throw new ZyloRulesetManifestValidationError([
      {
        path: 'difficulty_tier',
        code: 'INVALID_TYPE',
        message: 'Expected string difficulty tier (L1-L5) or immersion name',
      },
    ]);
  }
  const trimmed = input.trim();
  if (trimmed.length === 0) {
    throw new ZyloRulesetManifestValidationError([
      {
        path: 'difficulty_tier',
        code: 'EMPTY_STRING',
        message: 'Difficulty tier must be non-empty',
      },
    ]);
  }
  const upper = trimmed.toUpperCase();
  if (isDifficultyTier(upper)) {
    return upper;
  }
  const lower = trimmed.toLowerCase();
  if (isImmersionName(lower)) {
    return IMMERSION_TO_TIER[lower];
  }
  throw new ZyloRulesetManifestValidationError([
    {
      path: 'difficulty_tier',
      code: 'INVALID_ENUM',
      message: `Expected one of ${ZYLO_DIFFICULTY_TIERS.join(', ')} or ${ZYLO_IMMERSION_NAMES.join(', ')}`,
    },
  ]);
}

export function getDifficultyTierSpec(
  tierOrName: ZyloDifficultyTier | ZyloImmersionName = DEFAULT_DIFFICULTY_TIER,
): ZyloDifficultyTierSpec {
  const tier = parseDifficultyTier(tierOrName);
  return DIFFICULTY_TIER_PRESETS[tier];
}

export function getEffectiveDifficultyTier(manifest: ZyloRulesetManifest): ZyloDifficultyTier {
  return manifest.difficulty_tier ?? DEFAULT_DIFFICULTY_TIER;
}

export function getEffectiveImmersionPolicy(manifest: ZyloRulesetManifest): ZyloImmersionPolicy {
  if (manifest.immersion_policy) {
    return manifest.immersion_policy;
  }
  return DIFFICULTY_TIER_PRESETS[getEffectiveDifficultyTier(manifest)].immersion_policy;
}

export interface CrystallizationMomentContext {
  readonly at_episode_boundary?: boolean;
  readonly at_scene_boundary?: boolean;
  readonly is_major_beat?: boolean;
  readonly high_user_energy?: boolean;
}

/**
 * Evaluates whether crystallization runs at the current narrative moment under
 * the manifest's effective `immersion_policy.crystallization_mode`.
 */
export function shouldCrystallizeAtMoment(
  manifest: ZyloRulesetManifest,
  context: CrystallizationMomentContext = {},
): boolean {
  if (manifest.crystallization.policy === 'off') {
    return false;
  }
  const mode = getEffectiveImmersionPolicy(manifest).crystallization_mode;
  switch (mode) {
    case 'off_or_minimal':
      return Boolean(context.high_user_energy && manifest.crystallization.use_user_energy_signal);
    case 'major_beats':
      return Boolean(context.is_major_beat || context.at_episode_boundary);
    case 'episode_boundaries':
      return Boolean(context.at_episode_boundary);
    case 'scene_level':
      return Boolean(context.at_scene_boundary || context.at_episode_boundary);
    case 'continuous':
      return true;
  }
}

export interface DivergencePolicyInput {
  readonly entry_kind: 'override' | 'ripple' | 'crystallization';
  readonly canon_basis: 'base_map_preserved' | 'gap_crystallized' | 'player_divergence';
  readonly epistemic_status: 'confirmed_fact' | 'model_claim';
  readonly relevance_reason: string;
  readonly explicit_what_if?: boolean;
  readonly contradicts_canon?: boolean;
  readonly forbidden_canon_patterns?: readonly string[];
  readonly new_value_text?: string;
}

export interface DivergencePolicyDecision {
  readonly allowed: boolean;
  readonly tier: ZyloDifficultyTier;
  readonly immersion_name: ZyloImmersionName;
  readonly action: 'allow' | 'allow_and_flag' | 'reject';
  readonly requires_receipt_flag: boolean;
  readonly ripple_propagation: ZyloRippleRadius;
  readonly enforce_episode_boundary: boolean;
  readonly immediate_ripple_check: boolean;
  readonly requires_every_turn_validation: boolean;
  readonly violation_code?:
    | 'SILENT_DRIFT_REJECTED'
    | 'UNLABELED_WHAT_IF'
    | 'FORBIDDEN_CANON_ADDITION'
    | 'MODEL_CLAIM_DRIFT_REJECTED';
  readonly matched_forbidden_pattern?: string;
  readonly reason: string;
}

function findForbiddenPatternMatch(
  text: string | undefined,
  patterns: readonly string[] | undefined,
): string | null {
  if (!text || !patterns || patterns.length === 0) return null;
  const hay = text.toLowerCase();
  for (const pattern of patterns) {
    if (typeof pattern === 'string' && pattern.trim().length > 0) {
      if (hay.includes(pattern.trim().toLowerCase())) {
        return pattern;
      }
    }
  }
  return null;
}

/**
 * Deterministic runtime enforcement of the 5-level Difficulty/Immersion Ladder
 * against an overlay mutation or narrative claim.
 *
 * - L1 (`casual`): high tolerance — all divergences allowed, no enforcement.
 * - L2 (`guided`): medium tolerance — contradictions allowed, flagged in receipts.
 * - L3 (`immersive`): medium tolerance — divergences allowed, ripple downstream.
 * - L4 (`strict`): low tolerance — silent drift / unlabeled overrides / model_claim
 *   contradictions rejected; requires explicit labeled what-if (`player_divergence`
 *   + `confirmed_fact` + `explicit_what_if: true`).
 * - L5 (`matrix`): zero tolerance — every turn checked, no silent drift, forbidden
 *   non-canon additions blocked unless explicitly labeled what-if, immediate ripple
 *   checks enabled.
 */
export function evaluateDivergenceForManifest(
  manifest: ZyloRulesetManifest,
  input: DivergencePolicyInput,
): DivergencePolicyDecision {
  const tier = getEffectiveDifficultyTier(manifest);
  const immersionName = TIER_TO_IMMERSION[tier];
  const policy = getEffectiveImmersionPolicy(manifest);
  const isDivergence = input.entry_kind === 'override' || input.contradicts_canon === true;
  const forbiddenMatch = findForbiddenPatternMatch(
    input.new_value_text,
    input.forbidden_canon_patterns,
  );
  const enforceEpisodeBoundary =
    policy.pacing_source === 'episode_boundaries' ||
    policy.pacing_source === 'episode_strict' ||
    policy.pacing_source === 'engine_controlled';
  const immediateRippleCheck = policy.ripple_radius === 'total';
  const requiresEveryTurnValidation =
    policy.crystallization_mode === 'continuous' || policy.pacing_source === 'engine_controlled';

  const base = {
    tier,
    immersion_name: immersionName,
    ripple_propagation: policy.ripple_radius,
    enforce_episode_boundary: enforceEpisodeBoundary,
    immediate_ripple_check: immediateRippleCheck,
    requires_every_turn_validation: requiresEveryTurnValidation,
  };

  if (policy.divergence_tolerance === 'high') {
    return deepFreeze({
      ...base,
      allowed: true,
      action: 'allow',
      requires_receipt_flag: false,
      reason: `Tier ${tier} (${immersionName}) allows high-tolerance divergence with no enforcement.`,
    });
  }

  if (policy.divergence_tolerance === 'medium') {
    const shouldFlag =
      isDivergence || input.entry_kind === 'ripple' || forbiddenMatch !== null;
    return deepFreeze({
      ...base,
      allowed: true,
      action: shouldFlag ? 'allow_and_flag' : 'allow',
      requires_receipt_flag: shouldFlag,
      ...(forbiddenMatch !== null ? { matched_forbidden_pattern: forbiddenMatch } : {}),
      reason: shouldFlag
        ? forbiddenMatch !== null
          ? `Tier ${tier} (${immersionName}) allows divergence matching "${forbiddenMatch}" and flags receipt.`
          : `Tier ${tier} (${immersionName}) allows divergence and flags receipt for ${policy.ripple_radius} ripple tracking.`
        : `Tier ${tier} (${immersionName}) allows non-divergent entry.`,
    });
  }

  // Low (L4) or Zero (L5) divergence tolerance: reject silent drift & forbidden additions.
  if (forbiddenMatch !== null && input.explicit_what_if !== true) {
    return deepFreeze({
      ...base,
      allowed: false,
      action: 'reject',
      requires_receipt_flag: true,
      violation_code: 'FORBIDDEN_CANON_ADDITION',
      matched_forbidden_pattern: forbiddenMatch,
      reason: `Tier ${tier} (${immersionName}) rejected forbidden non-canon addition matching "${forbiddenMatch}".`,
    });
  }

  if (isDivergence || (forbiddenMatch !== null && policy.divergence_tolerance === 'zero')) {
    if (input.epistemic_status === 'model_claim') {
      return deepFreeze({
        ...base,
        allowed: false,
        action: 'reject',
        requires_receipt_flag: true,
        violation_code: 'MODEL_CLAIM_DRIFT_REJECTED',
        reason: `Tier ${tier} (${immersionName}) rejected model_claim canon drift; divergences require confirmed player intent.`,
      });
    }
    if (input.canon_basis !== 'player_divergence') {
      return deepFreeze({
        ...base,
        allowed: false,
        action: 'reject',
        requires_receipt_flag: true,
        violation_code: 'SILENT_DRIFT_REJECTED',
        reason: `Tier ${tier} (${immersionName}) rejected silent drift; canon divergences must declare canon_basis "player_divergence".`,
      });
    }
    if (input.explicit_what_if !== true) {
      return deepFreeze({
        ...base,
        allowed: false,
        action: 'reject',
        requires_receipt_flag: true,
        violation_code: 'UNLABELED_WHAT_IF',
        reason: `Tier ${tier} (${immersionName}) rejected unlabeled override; set explicit_what_if=true to record an explicit divergence.`,
      });
    }
    if (input.relevance_reason.trim().length === 0) {
      return deepFreeze({
        ...base,
        allowed: false,
        action: 'reject',
        requires_receipt_flag: true,
        violation_code: 'UNLABELED_WHAT_IF',
        reason: `Tier ${tier} (${immersionName}) requires a non-empty relevance_reason for explicit what-if divergences.`,
      });
    }

    return deepFreeze({
      ...base,
      allowed: true,
      action: 'allow_and_flag',
      requires_receipt_flag: true,
      ...(forbiddenMatch !== null ? { matched_forbidden_pattern: forbiddenMatch } : {}),
      reason: `Tier ${tier} (${immersionName}) accepted explicit labeled what-if divergence with receipt flag.`,
    });
  }

  return deepFreeze({
    ...base,
    allowed: true,
    action: input.entry_kind === 'ripple' || requiresEveryTurnValidation ? 'allow_and_flag' : 'allow',
    requires_receipt_flag: input.entry_kind === 'ripple' || requiresEveryTurnValidation,
    reason: requiresEveryTurnValidation
      ? `Tier ${tier} (${immersionName}) validated non-divergent entry under continuous enforcement.`
      : `Tier ${tier} (${immersionName}) allowed non-divergent entry.`,
  });
}
