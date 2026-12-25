/**
 * Zylo Base Map + Current Report Diff Overlay Types (v1.0.0)
 *
 * Implements `ac_3`: immutable canonical Base Map, append-only Current Report
 * diff overlay, deterministic EffectiveWorldState merger, and Just-in-Time
 * Crystallization Gate wired to `ac_2` manifest policy and `ac_1` `world_delta`
 * events.
 */

import type {
  JsonObject,
  JsonValue,
  WorldDeltaEvent,
  ZyloCanonBasis,
  ZyloEpistemicStatus,
  ZyloWorldDeltaOperation,
} from '../events/types.js';
import type { PcmDecisionRecord, PcmMemoryRecord, PcmReceiptRecord } from '../pcm/types.js';

export const ZYLO_WORLD_SCHEMA_VERSION = '1.0.0' as const;

export const ZYLO_BASE_MAP_NODE_KINDS = [
  'event',
  'location',
  'character',
  'world_fact',
] as const;
export type BaseMapNodeKind = (typeof ZYLO_BASE_MAP_NODE_KINDS)[number];

export const ZYLO_OVERLAY_ENTRY_KINDS = [
  'override',
  'ripple',
  'crystallization',
] as const;
export type OverlayEntryKind = (typeof ZYLO_OVERLAY_ENTRY_KINDS)[number];

export const ZYLO_OVERLAY_CATEGORIES = [
  'structural',
  'personal',
  'prop',
  'flavor',
] as const;
export type OverlayCategory = (typeof ZYLO_OVERLAY_CATEGORIES)[number];

export interface BaseMapNode {
  readonly node_id: string;
  readonly kind: BaseMapNodeKind;
  readonly target_path: string;
  readonly title: string;
  readonly data: JsonObject;
  readonly structural: boolean;
  readonly tags?: readonly string[];
}

export interface BaseMap {
  readonly schema_version: typeof ZYLO_WORLD_SCHEMA_VERSION;
  readonly base_map_id: string;
  readonly project_id: string;
  readonly version: number;
  readonly title: string;
  readonly nodes: Readonly<Record<string, BaseMapNode>>;
  readonly created_at: string;
}

export type OverlaySourceLink =
  | { readonly kind: 'base_map_node'; readonly node_id: string }
  | { readonly kind: 'world_gap'; readonly gap_key: string };

export interface CurrentReportEntry {
  readonly entry_id: string;
  readonly canonical_key: string;
  readonly entry_kind: OverlayEntryKind;
  readonly category: OverlayCategory;
  readonly link: OverlaySourceLink;
  readonly target_path: string;
  readonly operation: ZyloWorldDeltaOperation;
  readonly previous_value: JsonValue;
  readonly new_value: JsonValue;
  readonly canon_basis: ZyloCanonBasis;
  readonly epistemic_status: ZyloEpistemicStatus;
  readonly relevance_reason: string;
  readonly episode_id: string;
  readonly turn: number;
  readonly timestamp: string;
  readonly decision_id?: string;
  readonly memory_id?: string;
  readonly receipt_id?: string;
  readonly supersedes_entry_id?: string | null;
  readonly energy_score?: number;
  readonly mention_count?: number;
}

export interface CurrentReport {
  readonly schema_version: typeof ZYLO_WORLD_SCHEMA_VERSION;
  readonly project_id: string;
  readonly base_map_id: string;
  readonly base_map_version: number;
  readonly entries: readonly CurrentReportEntry[];
}

export type EffectiveEntryLineage = 'base_map' | 'override' | 'ripple' | 'crystallized';

export interface EffectiveWorldEntry {
  readonly target_path: string;
  readonly value: JsonValue;
  readonly lineage: EffectiveEntryLineage;
  readonly base_node_id: string | null;
  readonly base_value: JsonValue | null;
  readonly active_entry_id: string | null;
  readonly epistemic_status: ZyloEpistemicStatus;
  readonly canon_basis: ZyloCanonBasis;
  readonly category: OverlayCategory | null;
  readonly applied_entry_ids: readonly string[];
}

export interface EffectiveWorldState {
  readonly base_map_id: string;
  readonly base_map_version: number;
  readonly project_id: string;
  readonly overlay_entry_count: number;
  readonly divergence_count: number;
  readonly crystallization_count: number;
  readonly entries: Readonly<Record<string, EffectiveWorldEntry>>;
  readonly resolved_tree: JsonObject;
}

export interface CrystallizationCandidate {
  readonly candidate_id: string;
  readonly canonical_key?: string;
  readonly category: OverlayCategory;
  readonly link: OverlaySourceLink;
  readonly target_path: string;
  readonly operation: ZyloWorldDeltaOperation;
  readonly previous_value?: JsonValue;
  readonly new_value: JsonValue;
  readonly epistemic_status: ZyloEpistemicStatus;
  readonly relevance_reason: string;
  readonly relevance_score: number;
  readonly user_energy_score: number;
  readonly mention_count: number;
  readonly session_id: string;
  readonly episode_id: string;
  readonly sequence: number;
  readonly turn: number;
  readonly timestamp: string;
  readonly world_time?: string | null;
  readonly model_id?: string;
  readonly supersedes_entry_id?: string | null;
}

export interface CrystallizationThresholds {
  readonly relevance_threshold?: number;
  readonly user_energy_threshold?: number;
  readonly mention_threshold?: number;
  readonly working_note_ttl_turns?: number;
}

export type CrystallizationDisposition =
  | 'crystallize'
  | 'working_note'
  | 'discard'
  | 'duplicate_skipped';

export interface CrystallizationEvaluation {
  readonly disposition: CrystallizationDisposition;
  readonly reason: string;
  readonly canonical_key: string;
  readonly existing_entry_id?: string;
  readonly supersedes_entry_id?: string;
  readonly working_note_ttl_turns?: number;
}

export interface CrystallizationResult {
  readonly evaluation: CrystallizationEvaluation;
  readonly report: CurrentReport;
  readonly entry?: CurrentReportEntry;
  readonly world_delta_event?: WorldDeltaEvent;
  readonly decision?: PcmDecisionRecord;
  readonly memory?: PcmMemoryRecord;
  readonly working_note_memory?: PcmMemoryRecord;
  readonly receipt?: PcmReceiptRecord;
}

export type CurrentReportSliceSelector =
  | { readonly upToEntryId: string }
  | { readonly upToIndex: number }
  | { readonly upToTurn: number };

export interface LineageDiffRecord {
  readonly target_path: string;
  readonly lineage: EffectiveEntryLineage;
  readonly base_node_id: string | null;
  readonly base_value: JsonValue | null;
  readonly current_value: JsonValue;
  readonly active_entry_id: string | null;
  readonly epistemic_status: ZyloEpistemicStatus;
  readonly canon_basis: ZyloCanonBasis;
  readonly superseded_entry_ids: readonly string[];
  readonly chain: readonly CurrentReportEntry[];
}

export interface PendingWorkingNoteView {
  readonly memory_id: string;
  readonly canonical_key: string;
  readonly target_path: string;
  readonly category: OverlayCategory;
  readonly value: JsonValue;
  readonly relevance_reason: string;
  readonly ttl_turns: number | null;
  readonly created_turn: number | null;
  readonly created_at: string;
  readonly expires_at: string | null;
}
