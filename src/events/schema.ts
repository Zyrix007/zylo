import {
  ZYLO_CANON_BASES,
  ZYLO_DIALOGUE_DELIVERIES,
  ZYLO_EPISTEMIC_STATUSES,
  ZYLO_EPISODE_SOURCE_TIERS,
  ZYLO_EVENT_SCHEMA_VERSION,
  ZYLO_EVENT_SOURCE_LAYERS,
  ZYLO_MICRO_CHECKPOINT_REASONS,
  ZYLO_NARRATION_PERSPECTIVES,
  ZYLO_SCENE_TRANSITIONS,
  ZYLO_WORLD_DELTA_KINDS,
  ZYLO_WORLD_DELTA_OPERATIONS,
} from './types.js';

const nonEmptyString = { type: 'string', minLength: 1, pattern: '\\S' } as const;
const nullableNonEmptyString = { anyOf: [nonEmptyString, { type: 'null' }] } as const;
const nonEmptyStringArray = {
  type: 'array',
  items: nonEmptyString,
  uniqueItems: true,
} as const;
const isoUtcTimestamp = {
  type: 'string',
  format: 'date-time',
  pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(?:\\.\\d{1,3})?Z$',
} as const;

const baseEnvelopeProps = {
  schema_version: { const: ZYLO_EVENT_SCHEMA_VERSION },
  event_id: nonEmptyString,
  session_id: nonEmptyString,
  project_id: nonEmptyString,
  episode_id: nonEmptyString,
  sequence: { type: 'integer', minimum: 0 },
  turn: { type: 'integer', minimum: 0 },
  world_time: nullableNonEmptyString,
  timestamp: isoUtcTimestamp,
  source: {
    type: 'object',
    additionalProperties: false,
    required: ['layer'],
    properties: {
      layer: { enum: [...ZYLO_EVENT_SOURCE_LAYERS] },
      model_id: nonEmptyString,
      receipt_id: nonEmptyString,
    },
  },
  metadata: {
    type: 'object',
    additionalProperties: true,
  },
} as const;

const baseRequired = [
  'schema_version',
  'event_id',
  'session_id',
  'project_id',
  'episode_id',
  'sequence',
  'turn',
  'timestamp',
  'source',
  'type',
  'payload',
] as const;

/**
 * Canonical JSON Schema (Draft 2020-12) for the Zylo Event Stream v1.0.0.
 * Intended for cross-language renderer adapters (Android/Kotlin, Ren'Py/Python,
 * Godot/GDScript, Three.js, Roblox/Luau) to validate events or generate bindings.
 */
export const ZYLO_EVENT_STREAM_JSON_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'https://zylo.dev/schemas/event-stream-1.0.0.schema.json',
  title: 'Zylo Event Stream Event',
  version: ZYLO_EVENT_SCHEMA_VERSION,
  oneOf: [
    {
      type: 'object',
      additionalProperties: false,
      required: [...baseRequired],
      properties: {
        ...baseEnvelopeProps,
        type: { const: 'dialogue' },
        payload: {
          type: 'object',
          additionalProperties: false,
          required: ['speaker_id', 'speaker_name', 'text'],
          properties: {
            speaker_id: nonEmptyString,
            speaker_name: nonEmptyString,
            text: nonEmptyString,
            action: nonEmptyString,
            emotion: nonEmptyString,
            addressee_ids: nonEmptyStringArray,
            delivery: { enum: [...ZYLO_DIALOGUE_DELIVERIES] },
            cue_id: nonEmptyString,
          },
        },
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: [...baseRequired],
      properties: {
        ...baseEnvelopeProps,
        type: { const: 'narration' },
        payload: {
          type: 'object',
          additionalProperties: false,
          required: ['text'],
          properties: {
            text: nonEmptyString,
            perspective: { enum: [...ZYLO_NARRATION_PERSPECTIVES] },
            focus_entity_ids: nonEmptyStringArray,
            action: nonEmptyString,
            is_beat_silent: { type: 'boolean' },
          },
        },
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: [...baseRequired],
      properties: {
        ...baseEnvelopeProps,
        type: { const: 'emotion_shift' },
        payload: {
          type: 'object',
          additionalProperties: false,
          required: ['entity_id', 'from_emotion', 'to_emotion', 'intensity'],
          properties: {
            entity_id: nonEmptyString,
            entity_name: nonEmptyString,
            from_emotion: nullableNonEmptyString,
            to_emotion: nonEmptyString,
            intensity: { type: 'number', minimum: 0, maximum: 1 },
            trigger_reason: nonEmptyString,
            expression_hint: nonEmptyString,
          },
        },
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: [...baseRequired],
      properties: {
        ...baseEnvelopeProps,
        type: { const: 'scene_change' },
        payload: {
          type: 'object',
          additionalProperties: false,
          required: ['from_scene_id', 'to_scene_id', 'location_id', 'location_name', 'participants', 'transition'],
          properties: {
            from_scene_id: nullableNonEmptyString,
            to_scene_id: nonEmptyString,
            location_id: nonEmptyString,
            location_name: nonEmptyString,
            time_phase: nonEmptyString,
            mood: nonEmptyString,
            participants: nonEmptyStringArray,
            transition: { enum: [...ZYLO_SCENE_TRANSITIONS] },
            summary: nonEmptyString,
            triggers_handoff: { type: 'boolean' },
          },
        },
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: [...baseRequired],
      properties: {
        ...baseEnvelopeProps,
        type: { const: 'micro_checkpoint' },
        payload: {
          type: 'object',
          additionalProperties: false,
          required: [
            'checkpoint_id',
            'episode_id',
            'turn_start',
            'turn_end',
            'reason',
            'summary',
            'active_scene_id',
            'crystallized_fact_refs',
            'silent',
          ],
          properties: {
            checkpoint_id: nonEmptyString,
            episode_id: nonEmptyString,
            turn_start: { type: 'integer', minimum: 0 },
            turn_end: { type: 'integer', minimum: 0 },
            reason: { enum: [...ZYLO_MICRO_CHECKPOINT_REASONS] },
            summary: nonEmptyString,
            active_scene_id: nonEmptyString,
            crystallized_fact_refs: nonEmptyStringArray,
            working_note_ref: nonEmptyString,
            pcm_receipt_id: nonEmptyString,
            silent: { type: 'boolean' },
          },
        },
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: [...baseRequired],
      properties: {
        ...baseEnvelopeProps,
        type: { const: 'episode_closed' },
        payload: {
          type: 'object',
          additionalProperties: false,
          required: [
            'episode_id',
            'episode_number',
            'title',
            'source_tier',
            'turn_start',
            'turn_end',
            'summary',
            'artifact_id',
            'receipt_id',
            'divergence_count',
            'redrafted_draft_episode_ids',
          ],
          properties: {
            episode_id: nonEmptyString,
            episode_number: { type: 'integer', minimum: 1 },
            title: nonEmptyString,
            source_tier: { enum: [...ZYLO_EPISODE_SOURCE_TIERS] },
            turn_start: { type: 'integer', minimum: 0 },
            turn_end: { type: 'integer', minimum: 0 },
            summary: nonEmptyString,
            artifact_id: nonEmptyString,
            receipt_id: nonEmptyString,
            divergence_count: { type: 'integer', minimum: 0 },
            next_episode_id: nullableNonEmptyString,
            redrafted_draft_episode_ids: nonEmptyStringArray,
          },
        },
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: [...baseRequired],
      properties: {
        ...baseEnvelopeProps,
        type: { const: 'world_delta' },
        payload: {
          type: 'object',
          additionalProperties: false,
          required: [
            'delta_id',
            'delta_kind',
            'target_path',
            'operation',
            'previous_value',
            'new_value',
            'canon_basis',
            'epistemic_status',
            'relevance_reason',
          ],
          properties: {
            delta_id: nonEmptyString,
            delta_kind: { enum: [...ZYLO_WORLD_DELTA_KINDS] },
            target_path: nonEmptyString,
            operation: { enum: [...ZYLO_WORLD_DELTA_OPERATIONS] },
            previous_value: {},
            new_value: {},
            canon_basis: { enum: [...ZYLO_CANON_BASES] },
            epistemic_status: { enum: [...ZYLO_EPISTEMIC_STATUSES] },
            decision_id: nonEmptyString,
            memory_id: nonEmptyString,
            receipt_id: nonEmptyString,
            relevance_reason: nonEmptyString,
          },
        },
      },
    },
  ],
} as const;
