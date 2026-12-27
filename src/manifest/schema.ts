import {
  MAX_BLIND_WARNING_GATES,
  MIN_BLIND_WARNING_GATES,
  ZYLO_BLIND_REVEAL_TRIGGER_KINDS,
  ZYLO_BOUNDARY_ANALYZER_KEYS,
  ZYLO_CANON_ADHERENCE_LEVELS,
  ZYLO_CHECKPOINT_TRIGGER_MODES,
  ZYLO_CRYSTALLIZATION_POLICIES,
  ZYLO_DIFFICULTY_TIERS,
  ZYLO_DIVERGENCE_TOLERANCES,
  ZYLO_GRAVITIES,
  ZYLO_GUARDRAIL_POVS,
  ZYLO_PACING_SOURCES,
  ZYLO_RIPPLE_RADII,
  ZYLO_RULESET_MANIFEST_SCHEMA_VERSION,
  ZYLO_SOURCE_ADHERENCES,
  ZYLO_SOURCE_ORIGINS,
  ZYLO_STAGES,
  ZYLO_TIER_CRYSTALLIZATION_MODES,
  ZYLO_WORLD_CLOCK_MODES,
} from './types.js';

const nonEmptyString = { type: 'string', minLength: 1, pattern: '\\S' } as const;

const styleModuleSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'enabled'],
  properties: {
    id: nonEmptyString,
    enabled: { type: 'boolean' },
    version: nonEmptyString,
    options: {
      type: 'object',
      additionalProperties: true,
    },
  },
} as const;

const immersionPolicySchema = {
  type: 'object',
  additionalProperties: false,
  required: [
    'canon_adherence_level',
    'divergence_tolerance',
    'crystallization_mode',
    'ripple_radius',
    'pacing_source',
  ],
  properties: {
    canon_adherence_level: { enum: [...ZYLO_CANON_ADHERENCE_LEVELS] },
    divergence_tolerance: { enum: [...ZYLO_DIVERGENCE_TOLERANCES] },
    crystallization_mode: { enum: [...ZYLO_TIER_CRYSTALLIZATION_MODES] },
    ripple_radius: { enum: [...ZYLO_RIPPLE_RADII] },
    pacing_source: { enum: [...ZYLO_PACING_SOURCES] },
  },
} as const;

const blindWarningGateSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['gate_id', 'step_index', 'title', 'warning'],
  properties: {
    gate_id: nonEmptyString,
    step_index: {
      type: 'integer',
      minimum: MIN_BLIND_WARNING_GATES,
      maximum: MAX_BLIND_WARNING_GATES,
    },
    title: nonEmptyString,
    warning: nonEmptyString,
    acknowledge_label: nonEmptyString,
  },
} as const;

const blindRevealRuleSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['reveal_id', 'trigger_kind', 'trigger_ref', 'label', 'summary'],
  properties: {
    reveal_id: nonEmptyString,
    trigger_kind: { enum: [...ZYLO_BLIND_REVEAL_TRIGGER_KINDS] },
    trigger_ref: nonEmptyString,
    label: nonEmptyString,
    summary: nonEmptyString,
    target_path: nonEmptyString,
    node_id: nonEmptyString,
  },
} as const;

const blindModeSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['enabled'],
  properties: {
    enabled: { type: 'boolean' },
    title: nonEmptyString,
    blurb: nonEmptyString,
    allow_player_opt_in: { type: 'boolean' },
    persist_on_export: { type: 'boolean' },
    warning_gates: {
      type: 'array',
      minItems: MIN_BLIND_WARNING_GATES,
      maxItems: MAX_BLIND_WARNING_GATES,
      items: blindWarningGateSchema,
    },
    reveal_rules: {
      type: 'array',
      items: blindRevealRuleSchema,
    },
  },
} as const;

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
 * Canonical JSON Schema (Draft 2020-12) for the Zylo Ruleset Manifest v1.0.0.
 * Mirrors `validateRulesetManifest` 1:1 for cross-language tooling (Android,
 * Scenario Studio, VN/3D adapters). Deeply frozen at runtime.
 */
export const ZYLO_RULESET_MANIFEST_JSON_SCHEMA = deepFreeze({
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'https://zylo.dev/schemas/ruleset-manifest-1.0.0.schema.json',
  title: 'Zylo Ruleset Manifest',
  version: ZYLO_RULESET_MANIFEST_SCHEMA_VERSION,
  type: 'object',
  additionalProperties: false,
  required: [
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
  ],
  properties: {
    schema_version: { const: ZYLO_RULESET_MANIFEST_SCHEMA_VERSION },
    id: nonEmptyString,
    name: nonEmptyString,
    description: nonEmptyString,
    stage: { enum: [...ZYLO_STAGES] },
    gravity: { enum: [...ZYLO_GRAVITIES] },
    difficulty_tier: { enum: [...ZYLO_DIFFICULTY_TIERS] },
    immersion_policy: immersionPolicySchema,
    blind_mode: {
      anyOf: [blindModeSchema, { type: 'null' }],
    },
    source_and_depth: {
      type: 'object',
      additionalProperties: false,
      required: ['origin', 'adherence'],
      properties: {
        origin: { enum: [...ZYLO_SOURCE_ORIGINS] },
        adherence: { enum: [...ZYLO_SOURCE_ADHERENCES] },
      },
    },
    crystallization: {
      type: 'object',
      additionalProperties: false,
      required: ['policy', 'use_user_energy_signal', 'require_relevance_filter'],
      properties: {
        policy: { enum: [...ZYLO_CRYSTALLIZATION_POLICIES] },
        use_user_energy_signal: { type: 'boolean' },
        require_relevance_filter: { type: 'boolean' },
      },
    },
    micro_checkpoint_trigger: {
      type: 'object',
      additionalProperties: false,
      required: ['mode', 'turn_interval', 'energy_threshold'],
      properties: {
        mode: { enum: [...ZYLO_CHECKPOINT_TRIGGER_MODES] },
        turn_interval: {
          anyOf: [{ type: 'integer', minimum: 1 }, { type: 'null' }],
        },
        energy_threshold: {
          anyOf: [{ type: 'number', exclusiveMinimum: 0 }, { type: 'null' }],
        },
      },
      allOf: [
        {
          if: { properties: { mode: { const: 'turns' } }, required: ['mode'] },
          then: { properties: { turn_interval: { type: 'integer', minimum: 1 } } },
        },
        {
          if: { properties: { mode: { const: 'energy' } }, required: ['mode'] },
          then: { properties: { energy_threshold: { type: 'number', exclusiveMinimum: 0 } } },
        },
        {
          if: { properties: { mode: { const: 'first_reached' } }, required: ['mode'] },
          then: {
            properties: {
              turn_interval: { type: 'integer', minimum: 1 },
              energy_threshold: { type: 'number', exclusiveMinimum: 0 },
            },
          },
        },
      ],
    },
    handoff_note_ttl_turns: { type: 'integer', minimum: 1 },
    world_clock_mode: { enum: [...ZYLO_WORLD_CLOCK_MODES] },
    narration_guardrails: {
      type: 'object',
      additionalProperties: false,
      required: ['pov', 'forbid_god_modding', 'max_active_npcs_per_turn'],
      properties: {
        pov: { enum: [...ZYLO_GUARDRAIL_POVS] },
        forbid_god_modding: { type: 'boolean' },
        max_active_npcs_per_turn: { type: 'integer', minimum: 1 },
      },
    },
    style_module: {
      anyOf: [styleModuleSchema, { type: 'null' }],
    },
    boundary_analysis: {
      type: 'object',
      additionalProperties: false,
      required: [...ZYLO_BOUNDARY_ANALYZER_KEYS],
      properties: {
        user_energy_map: { type: 'boolean' },
        character_drift: { type: 'boolean' },
        divergence_ripple: { type: 'boolean' },
        working_note_triage: { type: 'boolean' },
        hanging_threads: { type: 'boolean' },
        secret_room_audit: { type: 'boolean' },
        undo_friction_signal: { type: 'boolean' },
      },
    },
  },
} as const);
