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

export interface ZyloRulesetManifest {
  readonly schema_version: typeof ZYLO_RULESET_MANIFEST_SCHEMA_VERSION;
  readonly id?: string;
  readonly name?: string;
  readonly description?: string;
  readonly stage: ZyloStage;
  readonly gravity: ZyloGravity;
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
