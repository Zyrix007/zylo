/**
 * Zylo Handoff Triggers, Turn-Based Working Note TTL, Episode Close Triage
 * Executor, and Dual-Projection Clinical State Abstraction Types (v1.0.0)
 *
 * Implements `ac_5` strictly against `confirmed_specification.ac_5_handoff_spec`
 * and `mem_7a07ef93-67d7-42b5-8296-377a345337f9`.
 * Zero runtime dependencies, zero `node:` imports, zero root PCM `src/` imports.
 */

import type {
  EmotionShiftEvent,
  JsonValue,
  MicroCheckpointEvent,
  SceneChangeEvent,
  WorldDeltaEvent,
  ZyloEpistemicStatus,
} from '../events/types.js';
import type { PcmReceiptRecord } from '../pcm/types.js';
import type { CurrentReport, OverlayCategory } from '../world/types.js';

export const ZYLO_HANDOFF_SCHEMA_VERSION = '1.0.0' as const;
export const ZYLO_HANDOFF_ENVELOPE_FORMAT = 'zylo_handoff_v1' as const;
export const ZYLO_HANDOFF_RECORD_TAG = 'zylo_handoff_note' as const;
export const ZYLO_DUAL_PROJECTION_KIND = 'zylo_dual_v1' as const;

export const ZYLO_PROVIDER_TIERS = ['permissive', 'standard', 'strict'] as const;
export type ProviderTier = (typeof ZYLO_PROVIDER_TIERS)[number];

export const ZYLO_HANDOFF_REASONS = [
  'model_switch',
  'scene_shift',
  'vibe_shift',
  'manual',
] as const;
export type HandoffTriggerReason = (typeof ZYLO_HANDOFF_REASONS)[number];

/**
 * Dual-projection container allowing mature/sensitive details to preserve
 * exact continuity on permissive/local models while strictly projecting safe
 * relationship/emotional/aftermath abstractions to strict commercial models.
 */
export interface DualProjectionPayload {
  readonly projection_kind: typeof ZYLO_DUAL_PROJECTION_KIND;
  readonly full_detail: JsonValue;
  readonly clinical_summary: string;
  readonly standard_summary?: string;
  readonly sensitive: boolean;
  readonly explicit_tokens_redacted?: readonly string[];
}

export interface ProjectedDualValue {
  readonly provider_tier: ProviderTier;
  readonly sensitive: boolean;
  readonly abstracted: boolean;
  readonly projection_mode: 'full' | 'standard' | 'clinical';
  readonly value: JsonValue;
}

export interface HandoffWorkingNote {
  readonly format: typeof ZYLO_HANDOFF_ENVELOPE_FORMAT;
  readonly schema_version: typeof ZYLO_HANDOFF_SCHEMA_VERSION;
  readonly handoff_id: string;
  readonly project_id: string;
  readonly task_id: string | null;
  readonly episode_id: string;
  readonly reason: HandoffTriggerReason;
  readonly created_turn: number;
  readonly ttl_turns: number;
  readonly last_refreshed_turn: number;
  readonly expires_at_turn: number;
  readonly active_scene_id: string;
  readonly active_mood: string;
  readonly subtext_summary: string;
  readonly dual_projection?: DualProjectionPayload;
  readonly canonical_key?: string;
  readonly target_path?: string;
  readonly category?: OverlayCategory;
  readonly epistemic_status?: ZyloEpistemicStatus;
  readonly repeat_count?: number;
  readonly from_model_id?: string | null;
  readonly to_model_id?: string | null;
  readonly source_event_id?: string | null;
  readonly superseded_by_entry_id?: string | null;
  readonly created_at: string;
}

export interface ProjectedHandoffWorkingNote {
  readonly provider_tier: ProviderTier;
  readonly abstracted: boolean;
  readonly projection_mode: 'full' | 'standard' | 'clinical';
  readonly handoff_id: string;
  readonly project_id: string;
  readonly task_id: string | null;
  readonly episode_id: string;
  readonly reason: HandoffTriggerReason;
  readonly created_turn: number;
  readonly ttl_turns: number;
  readonly last_refreshed_turn: number;
  readonly expires_at_turn: number;
  readonly active_scene_id: string;
  readonly active_mood: string;
  readonly subtext_summary: string;
  readonly detail_value?: JsonValue;
  readonly canonical_key?: string;
  readonly target_path?: string;
  readonly category?: OverlayCategory;
  readonly epistemic_status?: ZyloEpistemicStatus;
  readonly from_model_id?: string | null;
  readonly to_model_id?: string | null;
  readonly created_at: string;
}

export interface StoredHandoffWorkingNote {
  readonly memory_id: string;
  readonly version: number;
  readonly status: 'active' | 'archived';
  readonly note: HandoffWorkingNote;
}

export interface HandoffTriggerInput {
  readonly model_switch?: {
    readonly from_model_id: string;
    readonly to_model_id: string;
  };
  readonly scene_change?: SceneChangeEvent;
  readonly emotion_shift?: EmotionShiftEvent;
  readonly manual?: boolean;
  readonly vibe_intensity_threshold?: number;
}

export interface HandoffTriggerDecision {
  readonly should_handoff: boolean;
  readonly reasons: readonly HandoffTriggerReason[];
  readonly primary_reason: HandoffTriggerReason | null;
  readonly should_emit_checkpoint: boolean;
  readonly checkpoint_reason: 'model_switch' | 'scene_shift' | 'phase_shift' | 'manual_save' | null;
  readonly rationale: string;
}

export interface ExecuteHandoffTriggerResult {
  readonly decision: HandoffTriggerDecision;
  readonly stored?: StoredHandoffWorkingNote;
  readonly projected_note?: ProjectedHandoffWorkingNote;
  readonly micro_checkpoint_event?: MicroCheckpointEvent;
  readonly receipt?: PcmReceiptRecord;
}

export interface TtlSweepResult {
  readonly current_turn: number;
  readonly scanned_count: number;
  readonly expired_memory_ids: readonly string[];
  readonly retained_memory_ids: readonly string[];
  readonly skipped_non_handoff_count: number;
  readonly receipts: readonly PcmReceiptRecord[];
  readonly idempotent_no_op: boolean;
}

export interface TriageExecutionAction {
  readonly note_id: string;
  readonly memory_id: string | null;
  readonly canonical_key: string;
  readonly action: 'expire' | 'promote_to_current_report' | 'retain';
  readonly status: 'applied' | 'skipped_already_handled' | 'skipped_missing';
  readonly entry_id?: string;
  readonly receipt_id?: string;
  readonly reason: string;
}

export interface TriageExecutionResult {
  readonly report: CurrentReport;
  readonly actions: readonly TriageExecutionAction[];
  readonly archived_memory_ids: readonly string[];
  readonly promoted_entry_ids: readonly string[];
  readonly retained_memory_ids: readonly string[];
  readonly world_delta_events: readonly WorldDeltaEvent[];
  readonly receipts: readonly PcmReceiptRecord[];
  readonly base_map_mutated: false;
}
