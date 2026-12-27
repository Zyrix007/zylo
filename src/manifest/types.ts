/**
 * Zylo Ruleset Manifest Contract (v1.0.0)
 *
 * Declarative configuration contract allowing one headless Zylo Core engine
 * to run all 4 play modes (single_character, sandbox, immersive_world,
 * episode_mode) via config rather than separate engine codepaths.
 *
 * Zero runtime dependencies and zero imports from PCM internals.
 */

import type { JsonObject } from '../events/types.js';

export const ZYLO_RULESET_MANIFEST_SCHEMA_VERSION = '1.0.0' as const;

export const ZYLO_STAGES = [
  'single_character',
  'sandbox',
  'immersive_world',
  'episode_mode',
] as const;

export type ZyloStage = (typeof ZYLO_STAGES)[number];

export const ZYLO_GRAVITIES = [
  'freefall',
  'balanced',
  'deep_immersive',
] as const;

export type ZyloGravity = (typeof ZYLO_GRAVITIES)[number];

export const ZYLO_SOURCE_ORIGINS = [
  'blank',
  'character_sheet',
  'lorebook',
  'wiki_import',
] as const;

export type ZyloSourceOrigin = (typeof ZYLO_SOURCE_ORIGINS)[number];

export const ZYLO_SOURCE_ADHERENCES = [
  'strict_bible',
  'balanced_canon',
  'loose_inspiration',
] as const;

export type ZyloSourceAdherence = (typeof ZYLO_SOURCE_ADHERENCES)[number];

export const ZYLO_CRYSTALLIZATION_POLICIES = [
  'off',
  'personal_and_props',
  'structural_only',
  'strict',
] as const;

export type ZyloCrystallizationPolicy = (typeof ZYLO_CRYSTALLIZATION_POLICIES)[number];

export const ZYLO_CHECKPOINT_TRIGGER_MODES = [
  'turns',
  'energy',
  'first_reached',
  'off',
] as const;

export type ZyloCheckpointTriggerMode = (typeof ZYLO_CHECKPOINT_TRIGGER_MODES)[number];

export const ZYLO_WORLD_CLOCK_MODES = [
  'off',
  'manual',
  'hybrid_auto',
] as const;

export type ZyloWorldClockMode = (typeof ZYLO_WORLD_CLOCK_MODES)[number];

export const ZYLO_GUARDRAIL_POVS = [
  'first',
  'second',
  'third_limited',
] as const;

export type ZyloGuardrailPov = (typeof ZYLO_GUARDRAIL_POVS)[number];

export const ZYLO_BOUNDARY_ANALYZER_KEYS = [
  'user_energy_map',
  'character_drift',
  'divergence_ripple',
  'working_note_triage',
  'hanging_threads',
  'secret_room_audit',
  'undo_friction_signal',
] as const;

export type ZyloBoundaryAnalyzerKey = (typeof ZYLO_BOUNDARY_ANALYZER_KEYS)[number];

export interface ZyloSourceAndDepth {
  readonly origin: ZyloSourceOrigin;
  readonly adherence: ZyloSourceAdherence;
}

export interface ZyloCrystallizationConfig {
  readonly policy: ZyloCrystallizationPolicy;
  readonly use_user_energy_signal: boolean;
  readonly require_relevance_filter: boolean;
}

export interface ZyloMicroCheckpointTrigger {
  readonly mode: ZyloCheckpointTriggerMode;
  readonly turn_interval: number | null;
  readonly energy_threshold: number | null;
}

export interface ZyloNarrationGuardrails {
  readonly pov: ZyloGuardrailPov;
  readonly forbid_god_modding: boolean;
  readonly max_active_npcs_per_turn: number;
}

/**
 * Optional plug-in slot reserved for `ac_7` (Selective Actor-Refiner +
 * Turn Router + opt-in User Quick Polish style module).
 */
export interface ZyloStyleModuleConfig {
  readonly id: string;
  readonly enabled: boolean;
  readonly version?: string;
  readonly options?: JsonObject;
}

export interface ZyloBoundaryAnalysisSwitchboard {
  readonly user_energy_map: boolean;
  readonly character_drift: boolean;
  readonly divergence_ripple: boolean;
  readonly working_note_triage: boolean;
  readonly hanging_threads: boolean;
  readonly secret_room_audit: boolean;
  readonly undo_friction_signal: boolean;
}

export const ZYLO_DIFFICULTY_TIERS = [
  'L1',
  'L2',
  'L3',
  'L4',
  'L5',
] as const;

export type ZyloDifficultyTier = (typeof ZYLO_DIFFICULTY_TIERS)[number];

export const ZYLO_IMMERSION_NAMES = [
  'casual',
  'guided',
  'immersive',
  'strict',
  'matrix',
] as const;

export type ZyloImmersionName = (typeof ZYLO_IMMERSION_NAMES)[number];

export const DEFAULT_DIFFICULTY_TIER: ZyloDifficultyTier = 'L3';

export const ZYLO_CANON_ADHERENCE_LEVELS = [
  'low',
  'medium',
  'high',
  'very_high',
  'maximum',
] as const;

export type ZyloCanonAdherenceLevel = (typeof ZYLO_CANON_ADHERENCE_LEVELS)[number];

export const ZYLO_DIVERGENCE_TOLERANCES = [
  'high',
  'medium',
  'low',
  'zero',
] as const;

export type ZyloDivergenceTolerance = (typeof ZYLO_DIVERGENCE_TOLERANCES)[number];

export const ZYLO_TIER_CRYSTALLIZATION_MODES = [
  'off_or_minimal',
  'major_beats',
  'episode_boundaries',
  'scene_level',
  'continuous',
] as const;

export type ZyloTierCrystallizationMode = (typeof ZYLO_TIER_CRYSTALLIZATION_MODES)[number];

export const ZYLO_RIPPLE_RADII = [
  'local',
  'regional',
  'full',
  'deep',
  'total',
] as const;

export type ZyloRippleRadius = (typeof ZYLO_RIPPLE_RADII)[number];

export const ZYLO_PACING_SOURCES = [
  'player_driven',
  'episode_suggested',
  'episode_boundaries',
  'episode_strict',
  'engine_controlled',
] as const;

export type ZyloPacingSource = (typeof ZYLO_PACING_SOURCES)[number];

export interface ZyloImmersionPolicy {
  readonly canon_adherence_level: ZyloCanonAdherenceLevel;
  readonly divergence_tolerance: ZyloDivergenceTolerance;
  readonly crystallization_mode: ZyloTierCrystallizationMode;
  readonly ripple_radius: ZyloRippleRadius;
  readonly pacing_source: ZyloPacingSource;
}

export const MIN_BLIND_WARNING_GATES = 1 as const;
export const MAX_BLIND_WARNING_GATES = 6 as const;
export const RECOMMENDED_BLIND_WARNING_GATES = [2, 3] as const;

export const ZYLO_BLIND_REVEAL_TRIGGER_KINDS = [
  'crystallization',
  'milestone',
  'event',
] as const;

export type ZyloBlindRevealTriggerKind = (typeof ZYLO_BLIND_REVEAL_TRIGGER_KINDS)[number];

/**
 * Layer 2 (Gates): sequential creator warning step that must be acknowledged
 * in strict order (1..N, recorded in PCM receipts) before lifting Blind Mode.
 */
export interface ZyloBlindWarningGate {
  readonly gate_id: string;
  readonly step_index: number;
  readonly title: string;
  readonly warning: string;
  readonly acknowledge_label?: string;
}

/**
 * Layer 3 (Reveals): condition-based progressive reveal unlocking safe
 * player-facing canon text when a crystallization, milestone, or event occurs.
 */
export interface ZyloBlindRevealRule {
  readonly reveal_id: string;
  readonly trigger_kind: ZyloBlindRevealTriggerKind;
  readonly trigger_ref: string;
  readonly label: string;
  readonly summary: string;
  readonly target_path?: string;
  readonly node_id?: string;
}

export interface ZyloBlindModeConfig {
  readonly enabled: boolean;
  readonly title?: string;
  readonly blurb?: string;
  readonly allow_player_opt_in?: boolean;
  readonly persist_on_export?: boolean;
  readonly warning_gates?: readonly ZyloBlindWarningGate[];
  readonly reveal_rules?: readonly ZyloBlindRevealRule[];
}

export interface ZyloRulesetManifest {
  readonly schema_version: typeof ZYLO_RULESET_MANIFEST_SCHEMA_VERSION;
  readonly id?: string;
  readonly name?: string;
  readonly description?: string;
  readonly stage: ZyloStage;
  readonly gravity: ZyloGravity;
  readonly difficulty_tier?: ZyloDifficultyTier;
  readonly immersion_policy?: ZyloImmersionPolicy;
  readonly blind_mode?: ZyloBlindModeConfig | null;
  readonly source_and_depth: ZyloSourceAndDepth;
  readonly crystallization: ZyloCrystallizationConfig;
  readonly micro_checkpoint_trigger: ZyloMicroCheckpointTrigger;
  readonly handoff_note_ttl_turns: number;
  readonly world_clock_mode: ZyloWorldClockMode;
  readonly narration_guardrails: ZyloNarrationGuardrails;
  readonly style_module?: ZyloStyleModuleConfig | null;
  readonly boundary_analysis: ZyloBoundaryAnalysisSwitchboard;
}

export interface PartialRulesetManifestInput {
  readonly schema_version?: typeof ZYLO_RULESET_MANIFEST_SCHEMA_VERSION;
  readonly id?: string;
  readonly name?: string;
  readonly description?: string;
  readonly stage?: ZyloStage;
  readonly gravity?: ZyloGravity;
  readonly difficulty_tier?: ZyloDifficultyTier;
  readonly immersion_policy?: Partial<ZyloImmersionPolicy>;
  readonly blind_mode?: ZyloBlindModeConfig | null;
  readonly source_and_depth?: Partial<ZyloSourceAndDepth>;
  readonly crystallization?: Partial<ZyloCrystallizationConfig>;
  readonly micro_checkpoint_trigger?: Partial<ZyloMicroCheckpointTrigger>;
  readonly handoff_note_ttl_turns?: number;
  readonly world_clock_mode?: ZyloWorldClockMode;
  readonly narration_guardrails?: Partial<ZyloNarrationGuardrails>;
  readonly style_module?: ZyloStyleModuleConfig | null;
  readonly boundary_analysis?: Partial<ZyloBoundaryAnalysisSwitchboard>;
}

/**
 * Gravity-derived defaults applied before explicit partial overrides.
 */
export interface ZyloGravityDefaults {
  readonly adherence: ZyloSourceAdherence;
  readonly crystallization: ZyloCrystallizationConfig;
  readonly micro_checkpoint_trigger: ZyloMicroCheckpointTrigger;
  readonly handoff_note_ttl_turns: number;
  readonly world_clock_mode: ZyloWorldClockMode;
  readonly boundary_analysis: ZyloBoundaryAnalysisSwitchboard;
}

/**
 * Canonical preset spec for one tier on the 5-level Difficulty/Immersion Ladder.
 */
export interface ZyloDifficultyTierSpec {
  readonly tier: ZyloDifficultyTier;
  readonly name: ZyloImmersionName;
  readonly label: string;
  readonly use_case: string;
  readonly default_stage: ZyloStage;
  readonly gravity: ZyloGravity;
  readonly adherence: ZyloSourceAdherence;
  readonly immersion_policy: ZyloImmersionPolicy;
  readonly crystallization: ZyloCrystallizationConfig;
  readonly micro_checkpoint_trigger: ZyloMicroCheckpointTrigger;
  readonly handoff_note_ttl_turns: number;
  readonly world_clock_mode: ZyloWorldClockMode;
  readonly boundary_analysis: ZyloBoundaryAnalysisSwitchboard;
}
