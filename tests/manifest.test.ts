import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  GRAVITY_DEFAULTS,
  RULESET_PRESETS,
  ZYLO_BOUNDARY_ANALYZER_KEYS,
  ZYLO_CHECKPOINT_TRIGGER_MODES,
  ZYLO_CRYSTALLIZATION_POLICIES,
  ZYLO_GRAVITIES,
  ZYLO_GUARDRAIL_POVS,
  ZYLO_RULESET_MANIFEST_JSON_SCHEMA,
  ZYLO_RULESET_MANIFEST_SCHEMA_VERSION,
  ZYLO_SOURCE_ADHERENCES,
  ZYLO_SOURCE_ORIGINS,
  ZYLO_STAGES,
  ZYLO_WORLD_CLOCK_MODES,
  ZyloRulesetManifestValidationError,
  isRulesetManifest,
  parseRulesetManifest,
  resolveRulesetManifest,
  validateRulesetManifest,
} from '../src/index.js';

describe('Zylo Ruleset Manifest Contract (ac_2)', () => {
  it('validates all 4 deeply frozen starter presets and keeps Single-Character crystallization ON', () => {
    for (const stage of ZYLO_STAGES) {
      const preset = RULESET_PRESETS[stage];
      assert.equal(preset.schema_version, ZYLO_RULESET_MANIFEST_SCHEMA_VERSION);
      assert.equal(preset.stage, stage);
      assert.equal(Object.isFrozen(preset), true);
      assert.equal(Object.isFrozen(preset.boundary_analysis), true);
      assert.equal(Object.isFrozen(preset.crystallization), true);
      assert.equal(Object.isFrozen(preset.micro_checkpoint_trigger), true);
      assert.equal(Object.isFrozen(preset.narration_guardrails), true);
      assert.equal(Object.isFrozen(preset.source_and_depth), true);

      const res = validateRulesetManifest(preset);
      assert.equal(res.ok, true, `Expected preset ${stage} to validate`);
      assert.equal(isRulesetManifest(preset), true);
      assert.equal(parseRulesetManifest(preset).stage, stage);
      assert.equal(preset.style_module, null);
    }

    assert.equal(RULESET_PRESETS.single_character.crystallization.policy, 'personal_and_props');
    assert.equal(RULESET_PRESETS.single_character.crystallization.use_user_energy_signal, true);
    assert.equal(RULESET_PRESETS.single_character.crystallization.require_relevance_filter, true);
    assert.equal(RULESET_PRESETS.single_character.narration_guardrails.max_active_npcs_per_turn, 1);
  });

  it('applies gravity defaults first and then explicit partial overrides without mutating presets', () => {
    const resolved = resolveRulesetManifest('single_character', {
      gravity: 'deep_immersive',
      boundary_analysis: {
        secret_room_audit: false,
      },
      source_and_depth: {
        origin: 'wiki_import',
      },
    });

    assert.equal(resolved.stage, 'single_character');
    assert.equal(resolved.gravity, 'deep_immersive');
    assert.equal(resolved.source_and_depth.origin, 'wiki_import');
    assert.equal(resolved.source_and_depth.adherence, GRAVITY_DEFAULTS.deep_immersive.adherence);
    assert.equal(resolved.crystallization.policy, GRAVITY_DEFAULTS.deep_immersive.crystallization.policy);
    assert.equal(resolved.handoff_note_ttl_turns, GRAVITY_DEFAULTS.deep_immersive.handoff_note_ttl_turns);
    assert.equal(resolved.world_clock_mode, GRAVITY_DEFAULTS.deep_immersive.world_clock_mode);
    assert.equal(resolved.boundary_analysis.divergence_ripple, true);
    assert.equal(resolved.boundary_analysis.secret_room_audit, false);
    assert.equal(resolved.narration_guardrails.max_active_npcs_per_turn, 1);

    // Preset must remain untouched.
    assert.equal(RULESET_PRESETS.single_character.gravity, 'balanced');
    assert.equal(RULESET_PRESETS.single_character.source_and_depth.origin, 'character_sheet');
    assert.equal(RULESET_PRESETS.single_character.boundary_analysis.divergence_ripple, false);

    // Partial object input with explicit gravity + optional ac_7 style_module slot.
    const fromPartial = resolveRulesetManifest({
      stage: 'sandbox',
      gravity: 'balanced',
      style_module: {
        id: 'actor_refiner_v1',
        enabled: true,
        version: '0.1.0',
        options: { beat_max_chars: 400, quick_polish: false },
      },
    });
    assert.equal(fromPartial.stage, 'sandbox');
    assert.equal(fromPartial.gravity, 'balanced');
    assert.equal(fromPartial.micro_checkpoint_trigger.mode, 'first_reached');
    assert.equal(fromPartial.style_module?.id, 'actor_refiner_v1');

    // Full manifest input preserves custom toggles when gravity does not change.
    const tweaked = resolveRulesetManifest(fromPartial, { handoff_note_ttl_turns: 9 });
    assert.equal(tweaked.handoff_note_ttl_turns, 9);
    assert.equal(tweaked.style_module?.id, 'actor_refiner_v1');
  });

  it('maintains 1:1 Draft 2020-12 JSON Schema parity with contract constants', () => {
    const schema = ZYLO_RULESET_MANIFEST_JSON_SCHEMA;
    assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');
    assert.equal(schema.version, ZYLO_RULESET_MANIFEST_SCHEMA_VERSION);
    assert.equal(schema.additionalProperties, false);

    assert.deepEqual(schema.properties.stage.enum, [...ZYLO_STAGES]);
    assert.deepEqual(schema.properties.gravity.enum, [...ZYLO_GRAVITIES]);
    assert.deepEqual(schema.properties.source_and_depth.properties.origin.enum, [...ZYLO_SOURCE_ORIGINS]);
    assert.deepEqual(schema.properties.source_and_depth.properties.adherence.enum, [...ZYLO_SOURCE_ADHERENCES]);
    assert.deepEqual(schema.properties.crystallization.properties.policy.enum, [...ZYLO_CRYSTALLIZATION_POLICIES]);
    assert.deepEqual(
      schema.properties.micro_checkpoint_trigger.properties.mode.enum,
      [...ZYLO_CHECKPOINT_TRIGGER_MODES],
    );
    assert.deepEqual(schema.properties.world_clock_mode.enum, [...ZYLO_WORLD_CLOCK_MODES]);
    assert.deepEqual(schema.properties.narration_guardrails.properties.pov.enum, [...ZYLO_GUARDRAIL_POVS]);
    assert.deepEqual(
      [...schema.properties.boundary_analysis.required],
      [...ZYLO_BOUNDARY_ANALYZER_KEYS],
    );
    assert.equal(schema.properties.micro_checkpoint_trigger.allOf.length, 3);
  });

  it('rejects contradictory micro_checkpoint_trigger configurations', () => {
    const turnsNull = {
      ...RULESET_PRESETS.sandbox,
      micro_checkpoint_trigger: { mode: 'turns', turn_interval: null, energy_threshold: null },
    };
    const r1 = validateRulesetManifest(turnsNull);
    assert.equal(r1.ok, false);
    if (!r1.ok) {
      assert.ok(r1.issues.some((i) => i.code === 'CROSS_FIELD_INVARIANT' && i.path === 'micro_checkpoint_trigger.turn_interval'));
    }

    const energyNull = {
      ...RULESET_PRESETS.sandbox,
      micro_checkpoint_trigger: { mode: 'energy', turn_interval: 10, energy_threshold: null },
    };
    const r2 = validateRulesetManifest(energyNull);
    assert.equal(r2.ok, false);
    if (!r2.ok) {
      assert.ok(r2.issues.some((i) => i.code === 'CROSS_FIELD_INVARIANT' && i.path === 'micro_checkpoint_trigger.energy_threshold'));
    }

    const firstReachedMissingBoth = {
      ...RULESET_PRESETS.sandbox,
      micro_checkpoint_trigger: { mode: 'first_reached', turn_interval: null, energy_threshold: null },
    };
    const r3 = validateRulesetManifest(firstReachedMissingBoth);
    assert.equal(r3.ok, false);
    if (!r3.ok) {
      assert.ok(r3.issues.some((i) => i.path === 'micro_checkpoint_trigger.turn_interval'));
      assert.ok(r3.issues.some((i) => i.path === 'micro_checkpoint_trigger.energy_threshold'));
    }

    // Off mode with nulls is valid; zero/negative values are always invalid.
    const offOk = {
      ...RULESET_PRESETS.sandbox,
      micro_checkpoint_trigger: { mode: 'off', turn_interval: null, energy_threshold: null },
    };
    assert.equal(validateRulesetManifest(offOk).ok, true);

    const zeroInterval = {
      ...RULESET_PRESETS.sandbox,
      micro_checkpoint_trigger: { mode: 'off', turn_interval: 0, energy_threshold: -1 },
    };
    const r4 = validateRulesetManifest(zeroInterval);
    assert.equal(r4.ok, false);
    if (!r4.ok) {
      assert.ok(r4.issues.some((i) => i.path === 'micro_checkpoint_trigger.turn_interval' && i.code === 'OUT_OF_RANGE'));
      assert.ok(r4.issues.some((i) => i.path === 'micro_checkpoint_trigger.energy_threshold' && i.code === 'OUT_OF_RANGE'));
    }

    assert.throws(
      () => resolveRulesetManifest('sandbox', { micro_checkpoint_trigger: { mode: 'energy' } }),
      ZyloRulesetManifestValidationError,
    );
  });

  it('distinguishes INVALID_TYPE vs INVALID_ENUM, blocks unknown/forbidden keys, and accepts Object.create(null)', () => {
    const nonStringEnum = { ...RULESET_PRESETS.single_character, stage: 123 };
    const typeRes = validateRulesetManifest(nonStringEnum);
    assert.equal(typeRes.ok, false);
    if (!typeRes.ok) {
      assert.ok(typeRes.issues.some((i) => i.path === 'stage' && i.code === 'INVALID_TYPE'));
    }

    const badStringEnum = { ...RULESET_PRESETS.single_character, stage: 'unknown_mode' };
    const enumRes = validateRulesetManifest(badStringEnum);
    assert.equal(enumRes.ok, false);
    if (!enumRes.ok) {
      assert.ok(enumRes.issues.some((i) => i.path === 'stage' && i.code === 'INVALID_ENUM'));
    }

    const unknownField = { ...RULESET_PRESETS.single_character, extra_root: true };
    const unknownRes = validateRulesetManifest(unknownField);
    assert.equal(unknownRes.ok, false);
    if (!unknownRes.ok) {
      assert.ok(unknownRes.issues.some((i) => i.path === 'extra_root' && i.code === 'UNKNOWN_FIELD'));
    }

    for (const key of ['__proto__', 'constructor', 'prototype']) {
      const poisoned = JSON.parse(`{"${key}":{"polluted":true}}`) as Record<string, unknown>;
      const badStyle = {
        ...RULESET_PRESETS.single_character,
        style_module: { id: 'mod', enabled: true, options: poisoned },
      };
      const res = validateRulesetManifest(badStyle);
      assert.equal(res.ok, false, `Expected ${key} to fail`);
      if (!res.ok) {
        assert.ok(res.issues.some((i) => i.code === 'FORBIDDEN_KEY'));
      }
    }

    const nullProto = Object.assign(Object.create(null), RULESET_PRESETS.episode_mode);
    assert.equal(validateRulesetManifest(nullProto).ok, true);

    const circularOptions: Record<string, unknown> = {};
    circularOptions['self'] = circularOptions;
    assert.throws(
      () =>
        resolveRulesetManifest('episode_mode', {
          style_module: {
            id: 'circ',
            enabled: true,
            options: circularOptions as Record<string, never>,
          },
        }),
      ZyloRulesetManifestValidationError,
    );
  });
});
