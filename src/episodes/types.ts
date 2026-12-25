/**
 * Zylo Adaptive Episode System, Micro-Checkpoints, Salience Tiering,
 * Two-Speed Boundary Analysis, and Post-Ending Lifecycle Types (v1.0.0)
 *
 * Implements `ac_4` strictly against `confirmed_specification.ac_4_episode_spec`.
 * Zero runtime dependencies and zero imports from root PCM `src/`.
 */

import type {
  EpisodeClosedEvent,
  JsonObject,
  MicroCheckpointEvent,
  ZyloEpisodeSourceTier,
  ZyloMicroCheckpointReason,
} from '../events/types.js';
import type {
  ZyloBoundaryAnalysisSwitchboard,
  ZyloCheckpointTriggerMode,
  ZyloGravity,
  ZyloWorldClockMode,
} from '../manifest/types.js';
import type {
  BaseMap,
  CurrentReport,
  CurrentReportEntry,
  CurrentReportSliceSelector,
  EffectiveWorldEntry,
  EffectiveWorldState,
} from '../world/types.js';

export const ZYLO_EPISODE_SCHEMA_VERSION = '1.0.0' as const;

export const ZYLO_EPISODE_STATUSES = ['ready', 'draft'] as const;
export type EpisodeStatus = (typeof ZYLO_EPISODE_STATUSES)[number];

export const ZYLO_EXTERNAL_EVENT_PRIORITIES = ['low', 'medium', 'high'] as const;
export type ExternalEventPriority = (typeof ZYLO_EXTERNAL_EVENT_PRIORITIES)[number];

export const ZYLO_SALIENCE_TIERS = ['hot', 'cold'] as const;
export type SalienceTier = (typeof ZYLO_SALIENCE_TIERS)[number];

export interface EpisodeSourceCandidate {
  readonly blueprint_id: string;
  readonly episode_id: string;
  readonly title: string;
  readonly source_tier: ZyloEpisodeSourceTier;
  readonly summary: string;
  readonly soft_beats: readonly string[];
  readonly hook_facts: readonly string[];
  readonly target_scene_ids: readonly string[];
  readonly linked_base_map_node_ids?: readonly string[];
  readonly estimated_turns?: number;
  readonly world_time_hint?: string | null;
}

export interface EpisodeBlueprint {
  readonly schema_version: typeof ZYLO_EPISODE_SCHEMA_VERSION;
  readonly blueprint_id: string;
  readonly episode_id: string;
  readonly episode_number: number;
  readonly title: string;
  readonly source_tier: ZyloEpisodeSourceTier;
  readonly status: EpisodeStatus;
  readonly summary: string;
  readonly soft_beats: readonly string[];
  readonly hook_facts: readonly string[];
  readonly target_scene_ids: readonly string[];
  readonly linked_base_map_node_ids: readonly string[];
  readonly estimated_turns: number;
  readonly facts_not_orders: true;
  readonly world_time_hint: string | null;
  readonly lorebook_density_score?: number;
  readonly affected_by_ripple_entry_ids?: readonly string[];
}

export interface EpisodeSizingSummary {
  readonly estimated_turns: number;
  readonly lorebook_density_score: number;
  readonly lorebook_entry_count: number;
  readonly placed_character_count: number;
  readonly rationale: string;
}

export interface EpisodeResolutionResult {
  readonly blueprint: EpisodeBlueprint;
  readonly tier_used: ZyloEpisodeSourceTier;
  readonly rejected_lower_tier_count: number;
  readonly sizing: EpisodeSizingSummary;
}

export interface PendingExternalEvent {
  readonly event_id: string;
  readonly base_map_node_id: string;
  readonly title: string;
  readonly summary: string;
  readonly min_stretch_turns: number;
  readonly min_world_minutes: number;
  readonly priority: ExternalEventPriority;
  readonly tags?: readonly string[];
}

export interface WorldClockState {
  readonly tick: number;
  readonly scene_stretch_turns: number;
  readonly elapsed_world_minutes: number;
  readonly world_time: string | null;
  readonly knock_cooldown_turns: number;
  readonly external_events_queued: readonly PendingExternalEvent[];
}

export interface KnockReadinessResult {
  readonly clock_mode: ZyloWorldClockMode;
  readonly gravity: ZyloGravity;
  readonly force_scene_cut: false;
  readonly world_clock_advanced: boolean;
  readonly ready_events: readonly PendingExternalEvent[];
  readonly waiting_events: readonly PendingExternalEvent[];
  readonly next_clock_state: WorldClockState;
  readonly rationale: string;
}

export interface KernelLiveCounters {
  readonly episode_id: string;
  readonly turn_start: number;
  readonly current_turn: number;
  readonly turns_elapsed: number;
  readonly last_checkpoint_turn: number;
  readonly turns_since_checkpoint: number;
  readonly user_energy_budget: number;
  readonly energy_by_entity: Readonly<Record<string, number>>;
  readonly mentions_by_entity: Readonly<Record<string, number>>;
  readonly emotion_shift_count: number;
  readonly scene_change_count: number;
  readonly rollback_count: number;
  readonly model_switch_count: number;
  readonly quick_polish_count: number;
  readonly active_scene_id: string;
  readonly crystallized_fact_refs: readonly string[];
  readonly pending_working_note_refs: readonly string[];
  readonly checkpoint_count: number;
}

export type KernelSignalEvent =
  | { readonly kind: 'turn_completed'; readonly turn?: number }
  | { readonly kind: 'entity_mention'; readonly entity_id: string; readonly energy_delta?: number; readonly count?: number }
  | { readonly kind: 'emotion_shift'; readonly entity_id?: string; readonly energy_delta?: number }
  | { readonly kind: 'scene_change'; readonly to_scene_id: string }
  | { readonly kind: 'rollback_undo'; readonly count?: number }
  | { readonly kind: 'model_switch'; readonly count?: number }
  | { readonly kind: 'quick_polish'; readonly count?: number }
  | { readonly kind: 'crystallized_fact'; readonly fact_ref: string }
  | { readonly kind: 'working_note_ref'; readonly note_ref: string };

export interface MicroCheckpointDecision {
  readonly should_checkpoint: boolean;
  readonly reason: ZyloMicroCheckpointReason | null;
  readonly trigger_mode: ZyloCheckpointTriggerMode;
  readonly triggers_fired: readonly ('turns' | 'energy')[];
  readonly turn_interval: number | null;
  readonly energy_threshold: number | null;
  readonly turns_since_checkpoint: number;
  readonly user_energy_budget: number;
}

export interface EmitMicroCheckpointResult {
  readonly event: MicroCheckpointEvent;
  readonly counters: KernelLiveCounters;
  readonly decision: MicroCheckpointDecision;
}

export interface SaliencePolicy {
  readonly dormant_after_turns?: number;
  readonly min_hot_energy?: number;
  readonly pinned_entry_ids?: readonly string[];
  readonly unresolved_target_paths?: readonly string[];
}

export interface SalienceEntryAssessment {
  readonly entry_id: string;
  readonly canonical_key: string;
  readonly target_path: string;
  readonly tier: SalienceTier;
  readonly salience_score: number;
  readonly last_touched_turn: number;
  readonly energy_score: number;
  readonly pinned: boolean;
  readonly reasons: readonly string[];
}

export interface SaliencePartitionResult {
  readonly hot_entries: readonly CurrentReportEntry[];
  readonly cold_entries: readonly CurrentReportEntry[];
  readonly hot_entry_ids: readonly string[];
  readonly cold_entry_ids: readonly string[];
  readonly assessments: readonly SalienceEntryAssessment[];
  readonly preserved_in_storage: true;
  readonly current_report_mutated: false;
}

export interface CharacterSheetBaseline {
  readonly character_id: string;
  readonly target_path: string;
  readonly importance_weight: number;
  readonly baseline_traits: Readonly<Record<string, string | number | boolean>>;
}

export interface WorkingNoteTriageInput {
  readonly note_id: string;
  readonly canonical_key: string;
  readonly target_path: string;
  readonly created_turn: number;
  readonly ttl_turns: number;
  readonly repeat_count: number;
  readonly category: 'structural' | 'personal' | 'prop' | 'flavor';
  readonly summary: string;
}

export interface HangingThreadInput {
  readonly thread_id: string;
  readonly summary: string;
  readonly due_turn: number | null;
  readonly resolved: boolean;
  readonly target_path?: string;
}

export interface RoomKnowledgeClaim {
  readonly claim_id: string;
  readonly speaker_id: string;
  readonly secret_key: string;
  readonly allowed_entity_ids: readonly string[];
  readonly privacy_tag: 'public' | 'private' | 'secret';
  readonly disclosed_in_scene_id: string;
}

export interface UserEnergyMapItem {
  readonly entity_id: string;
  readonly mentions: number;
  readonly energy: number;
  readonly sheet_importance: number;
  readonly ripple_weight: number;
  readonly weighted_score: number;
}

export interface UserEnergyMapReport {
  readonly total_energy: number;
  readonly ranked_entities: readonly UserEnergyMapItem[];
}

export interface CharacterDriftItem {
  readonly character_id: string;
  readonly target_path: string;
  readonly field: string;
  readonly baseline_value: string | number | boolean;
  readonly current_value: string | number | boolean | null;
  readonly classification: 'temporary_crack' | 'permanent_growth_candidate';
  readonly entry_count: number;
}

export interface CharacterDriftReport {
  readonly drifted_characters: readonly CharacterDriftItem[];
}

export interface DivergenceRippleItem {
  readonly draft_episode_id: string;
  readonly draft_title: string;
  readonly matched_node_ids: readonly string[];
  readonly matched_entry_ids: readonly string[];
  readonly impact: 'affected' | 'invalidated';
}

export interface DivergenceRippleReport {
  readonly divergence_count: number;
  readonly impacted_drafts: readonly DivergenceRippleItem[];
  readonly redrafted_draft_episode_ids: readonly string[];
}

export interface WorkingNoteTriageItem {
  readonly note_id: string;
  readonly canonical_key: string;
  readonly action: 'expire' | 'promote_to_current_report' | 'retain';
  readonly reason: string;
}

export interface WorkingNoteTriageReport {
  readonly items: readonly WorkingNoteTriageItem[];
  readonly expired_ids: readonly string[];
  readonly promotion_candidate_ids: readonly string[];
  readonly retained_ids: readonly string[];
}

export interface HangingThreadsReport {
  readonly open_threads: readonly HangingThreadInput[];
  readonly due_threads: readonly HangingThreadInput[];
  readonly resolved_thread_ids: readonly string[];
}

export interface SecretRoomViolation {
  readonly claim_id: string;
  readonly speaker_id: string;
  readonly secret_key: string;
  readonly privacy_tag: 'private' | 'secret';
  readonly scene_id: string;
  readonly reason: string;
}

export interface SecretRoomAuditReport {
  readonly checked_claims: number;
  readonly violations: readonly SecretRoomViolation[];
  readonly clean: boolean;
}

export interface UndoFrictionSignalReport {
  readonly rollback_count: number;
  readonly model_switch_count: number;
  readonly quick_polish_count: number;
  readonly friction_score: number;
  readonly signals: readonly string[];
}

export interface EpisodeCloseAnalyzers {
  readonly user_energy_map: UserEnergyMapReport | null;
  readonly character_drift: CharacterDriftReport | null;
  readonly divergence_ripple: DivergenceRippleReport | null;
  readonly working_note_triage: WorkingNoteTriageReport | null;
  readonly hanging_threads: HangingThreadsReport | null;
  readonly secret_room_audit: SecretRoomAuditReport | null;
  readonly undo_friction_signal: UndoFrictionSignalReport | null;
}

export interface EpisodeClosePacket {
  readonly schema_version: typeof ZYLO_EPISODE_SCHEMA_VERSION;
  readonly packet_kind: 'episode_close_archivist_review';
  readonly project_id: string;
  readonly episode_id: string;
  readonly episode_number: number;
  readonly switchboard: ZyloBoundaryAnalysisSwitchboard;
  readonly analyzers: EpisodeCloseAnalyzers;
  readonly salience: SaliencePartitionResult;
  readonly redrafted_draft_episode_ids: readonly string[];
  readonly episode_closed_event: EpisodeClosedEvent;
  readonly generated_at: string;
  readonly integrity_hash: string;
}

export interface SmartDeskNpcScope {
  readonly character_id: string;
  readonly target_path: string;
  readonly known_secrets: readonly string[];
  readonly effective_data: JsonObject | null;
}

export interface SmartDeskPack {
  readonly active_scene_id: string;
  readonly active_npcs: readonly SmartDeskNpcScope[];
  readonly hot_entries: readonly EffectiveWorldEntry[];
  readonly cold_entry_count_excluded: number;
  readonly high_energy_entities: readonly string[];
  readonly due_hanging_threads: readonly HangingThreadInput[];
  readonly relevant_base_map_node_ids: readonly string[];
}

export interface EpisodeOpenWriterBriefing {
  readonly schema_version: typeof ZYLO_EPISODE_SCHEMA_VERSION;
  readonly packet_kind: 'episode_open_writer_briefing';
  readonly project_id: string;
  readonly episode_id: string;
  readonly episode_number: number;
  readonly active_blueprint: EpisodeBlueprint;
  readonly smart_desk: SmartDeskPack;
  readonly knock_check: KnockReadinessResult;
  readonly refreshed_drafts: readonly EpisodeBlueprint[];
  readonly generated_at: string;
  readonly integrity_hash: string;
}

export interface BaseMapPromotionResult {
  readonly previous_base_map_id: string;
  readonly previous_base_map_version: number;
  readonly promoted_from_entry_count: number;
  readonly promoted_base_map: BaseMap;
  readonly fresh_report: CurrentReport;
  readonly effective_state: EffectiveWorldState;
  readonly promoted_at: string;
}

export interface WhatIfForkResult {
  readonly fork_id: string;
  readonly parent_base_map_id: string;
  readonly parent_base_map_version: number;
  readonly forked_at_selector: CurrentReportSliceSelector;
  readonly forked_at: string;
  readonly base_map: BaseMap;
  readonly report: CurrentReport;
  readonly effective_state: EffectiveWorldState;
}
