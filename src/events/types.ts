/**
 * Zylo Event Stream Contract (v1.0.0)
 *
 * Renderer-agnostic, JSON-serializable event stream decoupling Zylo Core from
 * CLI/JSON harnesses, mobile clients (Android), 2D VN adapters (Ren'Py/PixiJS),
 * and 3D engines (Godot/Three.js/Roblox).
 *
 * Zero dependencies on PCM internals: connects strictly via logical IDs and
 * receipt references over HTTP/MCP boundaries.
 */

export const ZYLO_EVENT_SCHEMA_VERSION = '1.0.0' as const;

export const ZYLO_EVENT_TYPES = [
  'dialogue',
  'narration',
  'emotion_shift',
  'scene_change',
  'micro_checkpoint',
  'episode_closed',
  'world_delta',
] as const;

export type ZyloEventType = (typeof ZYLO_EVENT_TYPES)[number];

export const ZYLO_EVENT_SOURCE_LAYERS = [
  'kernel',
  'writer',
  'archivist',
  'actor_refiner',
  'system',
] as const;

export type ZyloEventSourceLayer = (typeof ZYLO_EVENT_SOURCE_LAYERS)[number];

export const ZYLO_DIALOGUE_DELIVERIES = [
  'spoken',
  'whispered',
  'shouted',
  'internal',
  'radio',
  'other',
] as const;

export type ZyloDialogueDelivery = (typeof ZYLO_DIALOGUE_DELIVERIES)[number];

export const ZYLO_NARRATION_PERSPECTIVES = [
  'third_limited',
  'third_omniscient',
  'second',
  'first',
] as const;

export type ZyloNarrationPerspective = (typeof ZYLO_NARRATION_PERSPECTIVES)[number];

export const ZYLO_SCENE_TRANSITIONS = [
  'cut',
  'fade',
  'dissolve',
  'wipe',
  'time_skip',
  'location_move',
] as const;

export type ZyloSceneTransition = (typeof ZYLO_SCENE_TRANSITIONS)[number];

export const ZYLO_MICRO_CHECKPOINT_REASONS = [
  'turn_interval',
  'phase_shift',
  'model_switch',
  'manual_save',
  'scene_shift',
] as const;

export type ZyloMicroCheckpointReason = (typeof ZYLO_MICRO_CHECKPOINT_REASONS)[number];

export const ZYLO_EPISODE_SOURCE_TIERS = ['user', 'lorebook', 'ai_draft'] as const;

export type ZyloEpisodeSourceTier = (typeof ZYLO_EPISODE_SOURCE_TIERS)[number];

export const ZYLO_WORLD_DELTA_KINDS = [
  'crystallized_detail',
  'canon_divergence',
  'entity_state',
  'relationship_shift',
  'clock_advance',
  'inventory_change',
  'flag_set',
] as const;

export type ZyloWorldDeltaKind = (typeof ZYLO_WORLD_DELTA_KINDS)[number];

export const ZYLO_WORLD_DELTA_OPERATIONS = [
  'set',
  'append',
  'remove',
  'increment',
] as const;

export type ZyloWorldDeltaOperation = (typeof ZYLO_WORLD_DELTA_OPERATIONS)[number];

export const ZYLO_CANON_BASES = [
  'base_map_preserved',
  'gap_crystallized',
  'player_divergence',
] as const;

export type ZyloCanonBasis = (typeof ZYLO_CANON_BASES)[number];

export const ZYLO_EPISTEMIC_STATUSES = ['confirmed_fact', 'model_claim'] as const;

export type ZyloEpistemicStatus = (typeof ZYLO_EPISTEMIC_STATUSES)[number];

export const ZYLO_RENDERER_KINDS = [
  'cli',
  'android',
  'web',
  'vn',
  'engine_3d',
  'custom',
] as const;

export type ZyloRendererKind = (typeof ZYLO_RENDERER_KINDS)[number];

export const ZYLO_RENDERER_CAPABILITIES = [
  'text',
  'audio',
  'vn_2d',
  'scene_3d',
  'trigger_gates',
  'interactive_controls',
] as const;

export type ZyloRendererCapability = (typeof ZYLO_RENDERER_CAPABILITIES)[number];

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonArray;
export interface JsonObject {
  readonly [key: string]: JsonValue;
}
export interface JsonArray extends ReadonlyArray<JsonValue> {}

/**
 * Attributes an emitted event to the Zylo architectural layer and optional
 * BYOM model / PCM receipt without leaking prompts or credentials.
 */
export interface ZyloEventSource {
  readonly layer: ZyloEventSourceLayer;
  readonly model_id?: string;
  readonly receipt_id?: string;
}

export interface ZyloEventEnvelope<TType extends ZyloEventType, TPayload> {
  readonly schema_version: typeof ZYLO_EVENT_SCHEMA_VERSION;
  readonly event_id: string;
  readonly session_id: string;
  readonly project_id: string;
  readonly episode_id: string;
  readonly sequence: number;
  readonly turn: number;
  readonly world_time?: string | null;
  readonly timestamp: string;
  readonly source: ZyloEventSource;
  readonly type: TType;
  readonly payload: TPayload;
  readonly metadata?: JsonObject;
}

export interface DialoguePayload {
  readonly speaker_id: string;
  readonly speaker_name: string;
  readonly text: string;
  readonly action?: string;
  readonly emotion?: string;
  readonly addressee_ids?: readonly string[];
  readonly delivery?: ZyloDialogueDelivery;
  readonly cue_id?: string;
}

export interface NarrationPayload {
  readonly text: string;
  readonly perspective?: ZyloNarrationPerspective;
  readonly focus_entity_ids?: readonly string[];
  readonly action?: string;
  readonly is_beat_silent?: boolean;
}

export interface EmotionShiftPayload {
  readonly entity_id: string;
  readonly entity_name?: string;
  readonly from_emotion: string | null;
  readonly to_emotion: string;
  readonly intensity: number;
  readonly trigger_reason?: string;
  readonly expression_hint?: string;
}

export interface SceneChangePayload {
  readonly from_scene_id: string | null;
  readonly to_scene_id: string;
  readonly location_id: string;
  readonly location_name: string;
  readonly time_phase?: string;
  readonly mood?: string;
  readonly participants: readonly string[];
  readonly transition: ZyloSceneTransition;
  readonly summary?: string;
  readonly triggers_handoff?: boolean;
}

export interface MicroCheckpointPayload {
  readonly checkpoint_id: string;
  readonly episode_id: string;
  readonly turn_start: number;
  readonly turn_end: number;
  readonly reason: ZyloMicroCheckpointReason;
  readonly summary: string;
  readonly active_scene_id: string;
  readonly crystallized_fact_refs: readonly string[];
  readonly working_note_ref?: string;
  readonly pcm_receipt_id?: string;
  readonly silent: boolean;
}

export interface EpisodeClosedPayload {
  readonly episode_id: string;
  readonly episode_number: number;
  readonly title: string;
  readonly source_tier: ZyloEpisodeSourceTier;
  readonly turn_start: number;
  readonly turn_end: number;
  readonly summary: string;
  readonly artifact_id: string;
  readonly receipt_id: string;
  readonly divergence_count: number;
  readonly next_episode_id?: string | null;
  readonly redrafted_draft_episode_ids: readonly string[];
}

export interface WorldDeltaPayload {
  readonly delta_id: string;
  readonly delta_kind: ZyloWorldDeltaKind;
  readonly target_path: string;
  readonly operation: ZyloWorldDeltaOperation;
  readonly previous_value: JsonValue;
  readonly new_value: JsonValue;
  readonly canon_basis: ZyloCanonBasis;
  readonly epistemic_status: ZyloEpistemicStatus;
  readonly decision_id?: string;
  readonly memory_id?: string;
  readonly receipt_id?: string;
  readonly relevance_reason: string;
}

export type DialogueEvent = ZyloEventEnvelope<'dialogue', DialoguePayload>;
export type NarrationEvent = ZyloEventEnvelope<'narration', NarrationPayload>;
export type EmotionShiftEvent = ZyloEventEnvelope<'emotion_shift', EmotionShiftPayload>;
export type SceneChangeEvent = ZyloEventEnvelope<'scene_change', SceneChangePayload>;
export type MicroCheckpointEvent = ZyloEventEnvelope<'micro_checkpoint', MicroCheckpointPayload>;
export type EpisodeClosedEvent = ZyloEventEnvelope<'episode_closed', EpisodeClosedPayload>;
export type WorldDeltaEvent = ZyloEventEnvelope<'world_delta', WorldDeltaPayload>;

export type ZyloEvent =
  | DialogueEvent
  | NarrationEvent
  | EmotionShiftEvent
  | SceneChangeEvent
  | MicroCheckpointEvent
  | EpisodeClosedEvent
  | WorldDeltaEvent;

export type ZyloEventPayloadMap = {
  readonly dialogue: DialoguePayload;
  readonly narration: NarrationPayload;
  readonly emotion_shift: EmotionShiftPayload;
  readonly scene_change: SceneChangePayload;
  readonly micro_checkpoint: MicroCheckpointPayload;
  readonly episode_closed: EpisodeClosedPayload;
  readonly world_delta: WorldDeltaPayload;
};

/**
 * Contract implemented by any swappable renderer client (CLI/JSON harness,
 * native Android app, 2D VN adapter, or 3D engine adapter with Trigger Gates).
 */
export interface ZyloRendererAdapter {
  readonly id: string;
  readonly kind: ZyloRendererKind;
  readonly capabilities: readonly ZyloRendererCapability[];
  readonly acceptedEventTypes?: readonly ZyloEventType[];
  emit(event: ZyloEvent): void | Promise<void>;
  flush?(): void | Promise<void>;
}
