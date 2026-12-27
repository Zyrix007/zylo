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

describe('ac_2 Red-Team Adversarial Audit (Ruleset Manifest)', () => {
  describe('Deeply nested partial overrides and Stage/Gravity precedence', () => {
    it('applies overrides.gravity defaults consistently on partial objects just like full manifests', () => {
      const partialBase = {
        stage: 'single_character' as const,
        gravity: 'balanced' as const,
        handoff_note_ttl_turns: 20,
        world_clock_mode: 'manual' as const,
        crystallization: {
          policy: 'strict' as const,
          use_user_energy_signal: true,
          require_relevance_filter: true,
        },
        boundary_analysis: {
          secret_room_audit: true,
          divergence_ripple: true,
        },
      };

      const fullBase = resolveRulesetManifest(partialBase);
      const fromPartial = resolveRulesetManifest(partialBase, {
        gravity: 'freefall',
        boundary_analysis: { hanging_threads: true },
      });
      const fromFull = resolveRulesetManifest(fullBase, {
        gravity: 'freefall',
        boundary_analysis: { hanging_threads: true },
      });

      assert.deepEqual(fromPartial, fromFull);
      assert.equal(fromPartial.gravity, 'freefall');
      assert.equal(fromPartial.handoff_note_ttl_turns, GRAVITY_DEFAULTS.freefall.handoff_note_ttl_turns);
      assert.equal(fromPartial.world_clock_mode, GRAVITY_DEFAULTS.freefall.world_clock_mode);
      assert.equal(fromPartial.crystallization.policy, GRAVITY_DEFAULTS.freefall.crystallization.policy);
      assert.equal(fromPartial.source_and_depth.adherence, GRAVITY_DEFAULTS.freefall.adherence);
      assert.equal(fromPartial.boundary_analysis.secret_room_audit, false);
      assert.equal(fromPartial.boundary_analysis.divergence_ripple, false);
      assert.equal(fromPartial.boundary_analysis.working_note_triage, true);
      assert.equal(fromPartial.boundary_analysis.hanging_threads, true);
    });

    it('rejects explicit undefined properties on presetOrInput instead of letting overrides mask them', () => {
      assert.throws(
        () =>
          resolveRulesetManifest(
            {
              stage: 'single_character',
              gravity: undefined as unknown as 'balanced',
            },
            { gravity: 'freefall' },
          ),
        (err: unknown) =>
          err instanceof ZyloRulesetManifestValidationError &&
          err.issues.some((i) => i.path === 'gravity' && i.code === 'INVALID_TYPE'),
      );

      assert.throws(
        () =>
          resolveRulesetManifest(
            {
              stage: 'single_character',
              source_and_depth: { origin: undefined as unknown as 'blank' },
            },
            { source_and_depth: { origin: 'lorebook' } },
          ),
        (err: unknown) =>
          err instanceof ZyloRulesetManifestValidationError &&
          err.issues.some((i) => i.path === 'source_and_depth.origin' && i.code === 'INVALID_TYPE'),
      );

      assert.throws(
        () =>
          resolveRulesetManifest('sandbox', {
            handoff_note_ttl_turns: undefined as unknown as number,
          }),
        (err: unknown) =>
          err instanceof ZyloRulesetManifestValidationError &&
          err.issues.some((i) => i.path === 'handoff_note_ttl_turns' && i.code === 'INVALID_TYPE'),
      );
    });

    it('preserves sibling nested fields during single-flag partial overrides and empty section overrides', () => {
      const resolved = resolveRulesetManifest('episode_mode', {
        source_and_depth: {},
        crystallization: { require_relevance_filter: false },
        micro_checkpoint_trigger: { turn_interval: 25 },
        narration_guardrails: { max_active_npcs_per_turn: 4 },
        boundary_analysis: { undo_friction_signal: false },
      });

      assert.equal(resolved.source_and_depth.origin, RULESET_PRESETS.episode_mode.source_and_depth.origin);
      assert.equal(resolved.source_and_depth.adherence, RULESET_PRESETS.episode_mode.source_and_depth.adherence);
      assert.equal(resolved.crystallization.policy, 'structural_only');
      assert.equal(resolved.crystallization.use_user_energy_signal, true);
      assert.equal(resolved.crystallization.require_relevance_filter, false);
      assert.equal(resolved.micro_checkpoint_trigger.mode, 'first_reached');
      assert.equal(resolved.micro_checkpoint_trigger.turn_interval, 25);
      assert.equal(resolved.micro_checkpoint_trigger.energy_threshold, 10);
      assert.equal(resolved.narration_guardrails.pov, 'third_limited');
      assert.equal(resolved.narration_guardrails.forbid_god_modding, true);
      assert.equal(resolved.narration_guardrails.max_active_npcs_per_turn, 4);
      assert.equal(resolved.boundary_analysis.divergence_ripple, true);
      assert.equal(resolved.boundary_analysis.secret_room_audit, true);
      assert.equal(resolved.boundary_analysis.undo_friction_signal, false);
    });

    it('rejects contradictory Stage/Gravity/override trigger combinations without fabricating defaults', () => {
      // Sandbox is freefall (energy_threshold: null); switching only mode to energy or first_reached must fail.
      for (const mode of ['energy', 'first_reached'] as const) {
        assert.throws(
          () => resolveRulesetManifest('sandbox', { micro_checkpoint_trigger: { mode } }),
          (err: unknown) =>
            err instanceof ZyloRulesetManifestValidationError &&
            err.issues.some(
              (i) =>
                i.code === 'CROSS_FIELD_INVARIANT' &&
                i.path === 'micro_checkpoint_trigger.energy_threshold',
            ),
        );
      }

      // Dropping balanced preset to freefall clears energy_threshold to null; overriding mode back to energy must fail.
      assert.throws(
        () =>
          resolveRulesetManifest('single_character', {
            gravity: 'freefall',
            micro_checkpoint_trigger: { mode: 'energy' },
          }),
        (err: unknown) =>
          err instanceof ZyloRulesetManifestValidationError &&
          err.issues.some(
            (i) =>
              i.code === 'CROSS_FIELD_INVARIANT' &&
              i.path === 'micro_checkpoint_trigger.energy_threshold',
          ),
      );

      // Explicitly nulling turn_interval while mode stays turns must fail.
      assert.throws(
        () =>
          resolveRulesetManifest('sandbox', {
            micro_checkpoint_trigger: { turn_interval: null },
          }),
        (err: unknown) =>
          err instanceof ZyloRulesetManifestValidationError &&
          err.issues.some(
            (i) =>
              i.code === 'CROSS_FIELD_INVARIANT' &&
              i.path === 'micro_checkpoint_trigger.turn_interval',
          ),
      );

      // Switching stage via override while preserving gravity override stays valid and does not mutate either preset.
      const hybrid = resolveRulesetManifest('sandbox', {
        stage: 'single_character',
        gravity: 'deep_immersive',
        crystallization: { policy: 'personal_and_props' },
      });
      assert.equal(hybrid.stage, 'single_character');
      assert.equal(hybrid.gravity, 'deep_immersive');
      assert.equal(hybrid.crystallization.policy, 'personal_and_props');
      assert.equal(hybrid.narration_guardrails.pov, 'second'); // inherited from sandbox base
    });

    it('replaces style_module wholesale when overriding to avoid stale option leaks', () => {
      const withMod = resolveRulesetManifest('single_character', {
        style_module: {
          id: 'refiner_a',
          enabled: true,
          version: '1.0.0',
          options: { beat_max_chars: 350, nested: { keep: false } },
        },
      });
      const replaced = resolveRulesetManifest(withMod, {
        style_module: { id: 'refiner_b', enabled: false },
      });
      assert.deepEqual(replaced.style_module, { id: 'refiner_b', enabled: false });

      const cleared = resolveRulesetManifest(replaced, { style_module: null });
      assert.equal(cleared.style_module, null);
    });
  });

  describe('Prototype pollution and accurate error paths', () => {
    it('blocks __proto__, constructor, and prototype at root, sections, and deep style_module.options without polluting Object.prototype', () => {
      const keys = ['__proto__', 'constructor', 'prototype'] as const;

      for (const key of keys) {
        const rootPoison = JSON.parse(`{"${key}":{"polluted":true}}`) as Record<string, unknown>;
        assert.throws(
          () => resolveRulesetManifest('single_character', rootPoison),
          (err: unknown) =>
            err instanceof ZyloRulesetManifestValidationError &&
            err.issues.some((i) => i.code === 'FORBIDDEN_KEY' && i.path === key),
        );

        const sectionPoison = JSON.parse(
          `{"boundary_analysis":{"${key}":{"polluted":true}}}`,
        ) as Record<string, unknown>;
        assert.throws(
          () => resolveRulesetManifest('single_character', sectionPoison),
          (err: unknown) =>
            err instanceof ZyloRulesetManifestValidationError &&
            err.issues.some((i) => i.code === 'FORBIDDEN_KEY' && i.path === `boundary_analysis.${key}`),
        );

        const deepPoison = JSON.parse(
          `{"style_module":{"id":"m","enabled":true,"options":{"lvl1":{"lvl2":[{"${key}":{"polluted":true}}]}}}}`,
        ) as Record<string, unknown>;
        assert.throws(
          () => resolveRulesetManifest('single_character', deepPoison),
          (err: unknown) =>
            err instanceof ZyloRulesetManifestValidationError &&
            err.issues.some(
              (i) =>
                i.code === 'FORBIDDEN_KEY' &&
                i.path === `style_module.options.lvl1.lvl2[0].${key}`,
            ),
        );

        const fullManifestPoison = {
          ...RULESET_PRESETS.single_character,
          style_module: JSON.parse(
            `{"id":"m","enabled":true,"options":{"a":{"${key}":{"polluted":true}}}}`,
          ),
        };
        assert.throws(
          () => resolveRulesetManifest(fullManifestPoison),
          (err: unknown) =>
            err instanceof ZyloRulesetManifestValidationError &&
            err.issues.some(
              (i) => i.code === 'FORBIDDEN_KEY' && i.path === `style_module.options.a.${key}`,
            ),
        );
      }

      assert.equal(({} as Record<string, unknown>)['polluted'], undefined);
      assert.equal((Object.prototype as Record<string, unknown>)['polluted'], undefined);
    });

    it('reports accurate path on circular references inside style_module.options', () => {
      const deep: Record<string, unknown> = { nested: {} };
      (deep['nested'] as Record<string, unknown>)['back'] = deep;

      assert.throws(
        () =>
          resolveRulesetManifest('sandbox', {
            style_module: {
              id: 'circ_mod',
              enabled: true,
              options: deep as Record<string, never>,
            },
          }),
        (err: unknown) =>
          err instanceof ZyloRulesetManifestValidationError &&
          err.issues.some(
            (i) =>
              i.code === 'INVALID_JSON' &&
              i.path === 'style_module.options.nested.back',
          ),
      );

      const arr: unknown[] = [1];
      arr.push(arr);
      assert.throws(
        () =>
          resolveRulesetManifest('sandbox', {
            style_module: {
              id: 'circ_arr',
              enabled: true,
              options: { arr } as unknown as Record<string, never>,
            },
          }),
        (err: unknown) =>
          err instanceof ZyloRulesetManifestValidationError &&
          err.issues.some(
            (i) => i.code === 'INVALID_JSON' && i.path === 'style_module.options.arr[1]',
          ),
      );
    });

    it('accepts null-prototype objects everywhere and rejects inherited-prototype objects', () => {
      const nullRoot = Object.create(null) as Record<string, unknown>;
      nullRoot['stage'] = 'immersive_world';
      const nullBoundary = Object.create(null) as Record<string, unknown>;
      nullBoundary['secret_room_audit'] = false;
      nullRoot['boundary_analysis'] = nullBoundary;

      const resolved = resolveRulesetManifest(nullRoot);
      assert.equal(resolved.stage, 'immersive_world');
      assert.equal(resolved.boundary_analysis.secret_room_audit, false);

      const inherited = Object.create(RULESET_PRESETS.sandbox);
      assert.equal(validateRulesetManifest(inherited).ok, false);
      assert.equal(isRulesetManifest(inherited), false);
      assert.throws(
        () => resolveRulesetManifest(inherited),
        ZyloRulesetManifestValidationError,
      );
    });
  });

  describe('Malformed JSON types, boundary numbers, and Unicode whitespace', () => {
    it('rejects non-plain objects, boxed primitives, functions, symbols, BigInt, NaN, Infinity, and sparse arrays', () => {
      const badOptionValues: unknown[] = [
        new Date(),
        /regex/,
        new Map(),
        new Set(),
        new String('boxed'),
        new Number(42),
        new Boolean(true),
        () => 'fn',
        Symbol('sym'),
        BigInt(7),
        undefined,
        Number.NaN,
        Number.POSITIVE_INFINITY,
        Number.NEGATIVE_INFINITY,
      ];

      for (const bad of badOptionValues) {
        const candidate = {
          ...RULESET_PRESETS.single_character,
          style_module: {
            id: 'mod',
            enabled: true,
            options: { bad },
          },
        };
        const res = validateRulesetManifest(candidate);
        assert.equal(res.ok, false, `Expected ${String(bad)} to be rejected in validateRulesetManifest`);
        if (!res.ok) {
          assert.ok(
            res.issues.some((i) => i.code === 'INVALID_JSON' && i.path === 'style_module.options.bad'),
            `Expected INVALID_JSON at style_module.options.bad for ${String(bad)}`,
          );
        }

        // Also ensure resolveRulesetManifest does NOT coerce Date/Map/etc. into {}.
        assert.throws(
          () =>
            resolveRulesetManifest('single_character', {
              style_module: {
                id: 'mod',
                enabled: true,
                options: { bad } as unknown as Record<string, never>,
              },
            }),
          (err: unknown) =>
            err instanceof ZyloRulesetManifestValidationError &&
            err.issues.some((i) => i.code === 'INVALID_JSON' && i.path === 'style_module.options.bad'),
          `Expected resolveRulesetManifest to reject ${String(bad)}`,
        );
      }

      // Sparse array inside style_module.options must fail (hole reads as undefined).
      const sparse = [1, , 3];
      const sparseRes = validateRulesetManifest({
        ...RULESET_PRESETS.sandbox,
        style_module: { id: 'sp', enabled: true, options: { sparse } },
      });
      assert.equal(sparseRes.ok, false);
      if (!sparseRes.ok) {
        assert.ok(
          sparseRes.issues.some(
            (i) => i.code === 'INVALID_JSON' && i.path === 'style_module.options.sparse[1]',
          ),
        );
      }

      // Non-plain overrides container must fail.
      for (const badOverrides of [null, [], new Date(), new Map(), 'str', 123, true]) {
        assert.throws(
          () => resolveRulesetManifest('sandbox', badOverrides as unknown as Record<string, never>),
          (err: unknown) =>
            err instanceof ZyloRulesetManifestValidationError &&
            err.issues.some((i) => i.path === 'overrides' && i.code === 'INVALID_TYPE'),
        );
      }

      // Non-string/non-object presetOrInput must fail.
      for (const badBase of [null, undefined, [], 42, true, new Date(), '']) {
        assert.throws(
          () => resolveRulesetManifest(badBase as unknown as 'sandbox'),
          ZyloRulesetManifestValidationError,
        );
      }
    });

    it('enforces numeric boundaries across ttl, max NPCs, turn_interval, and energy_threshold', () => {
      const badTtls = [0, -0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1, '6', null];
      for (const ttl of badTtls) {
        const res = validateRulesetManifest({
          ...RULESET_PRESETS.sandbox,
          handoff_note_ttl_turns: ttl,
        });
        assert.equal(res.ok, false, `Expected handoff_note_ttl_turns=${String(ttl)} to fail`);
      }

      const badNpcs = [0, -0, -2, 1.1, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1, '1', null];
      for (const max of badNpcs) {
        const res = validateRulesetManifest({
          ...RULESET_PRESETS.sandbox,
          narration_guardrails: {
            ...RULESET_PRESETS.sandbox.narration_guardrails,
            max_active_npcs_per_turn: max,
          },
        });
        assert.equal(res.ok, false, `Expected max_active_npcs_per_turn=${String(max)} to fail`);
      }

      const badEnergy = [0, -0, -0.0001, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, '10'];
      for (const energy of badEnergy) {
        const res = validateRulesetManifest({
          ...RULESET_PRESETS.episode_mode,
          micro_checkpoint_trigger: { mode: 'energy', turn_interval: null, energy_threshold: energy },
        });
        assert.equal(res.ok, false, `Expected energy_threshold=${String(energy)} to fail`);
      }

      // Valid positive boundary values.
      const okEdge = validateRulesetManifest({
        ...RULESET_PRESETS.episode_mode,
        handoff_note_ttl_turns: Number.MAX_SAFE_INTEGER,
        narration_guardrails: {
          ...RULESET_PRESETS.episode_mode.narration_guardrails,
          max_active_npcs_per_turn: 1,
        },
        micro_checkpoint_trigger: {
          mode: 'first_reached',
          turn_interval: 1,
          energy_threshold: Number.MIN_VALUE,
        },
      });
      assert.equal(okEdge.ok, true);

      // Integer-like float 2.0 is valid in JSON Schema type: "integer" and JS Number.isSafeInteger.
      const okFloatInt = validateRulesetManifest({
        ...RULESET_PRESETS.episode_mode,
        handoff_note_ttl_turns: 2.0,
      });
      assert.equal(okFloatInt.ok, true);

      // Float beyond safe integer precision fails.
      const badUnsafeInt = validateRulesetManifest({
        ...RULESET_PRESETS.episode_mode,
        micro_checkpoint_trigger: {
          mode: 'turns',
          turn_interval: 1e20,
          energy_threshold: null,
        },
      });
      assert.equal(badUnsafeInt.ok, false);
    });

    it('rejects empty, ASCII whitespace, NBSP, and BOM-only strings while allowing Unicode/emoji/RTL', () => {
      for (const blank of ['', '   ', '\t\n\r', '\u00A0', '\uFEFF']) {
        const res = validateRulesetManifest({
          ...RULESET_PRESETS.single_character,
          id: blank,
          name: blank,
          description: blank,
          style_module: { id: blank, enabled: true, version: blank },
        });
        assert.equal(res.ok, false, `Expected blank string ${JSON.stringify(blank)} to fail`);
        if (!res.ok) {
          assert.ok(res.issues.some((i) => i.path === 'id' && i.code === 'EMPTY_STRING'));
          assert.ok(res.issues.some((i) => i.path === 'name' && i.code === 'EMPTY_STRING'));
          assert.ok(res.issues.some((i) => i.path === 'description' && i.code === 'EMPTY_STRING'));
          assert.ok(res.issues.some((i) => i.path === 'style_module.id' && i.code === 'EMPTY_STRING'));
          assert.ok(res.issues.some((i) => i.path === 'style_module.version' && i.code === 'EMPTY_STRING'));
        }
      }

      const unicodeOk = resolveRulesetManifest('single_character', {
        id: 'preset_日本語_🎭',
        name: 'مرحبا بالعالم',
        description: 'Line 1\nLine 2 — café',
        style_module: {
          id: 'actor_refiner_✨',
          enabled: true,
          options: { greeting: 'こんにちは', dir: 'rtl' },
        },
      });
      assert.equal(unicodeOk.id, 'preset_日本語_🎭');
      assert.equal(unicodeOk.style_module?.id, 'actor_refiner_✨');
    });

    it('distinguishes INVALID_TYPE vs INVALID_ENUM on every enum field', () => {
      const checks: Array<{ path: string; mutate: (base: Record<string, unknown>, val: unknown) => void }> = [
        { path: 'schema_version', mutate: (b, v) => { b['schema_version'] = v; } },
        { path: 'stage', mutate: (b, v) => { b['stage'] = v; } },
        { path: 'gravity', mutate: (b, v) => { b['gravity'] = v; } },
        { path: 'world_clock_mode', mutate: (b, v) => { b['world_clock_mode'] = v; } },
        { path: 'source_and_depth.origin', mutate: (b, v) => { (b['source_and_depth'] as Record<string, unknown>)['origin'] = v; } },
        { path: 'source_and_depth.adherence', mutate: (b, v) => { (b['source_and_depth'] as Record<string, unknown>)['adherence'] = v; } },
        { path: 'crystallization.policy', mutate: (b, v) => { (b['crystallization'] as Record<string, unknown>)['policy'] = v; } },
        { path: 'micro_checkpoint_trigger.mode', mutate: (b, v) => { (b['micro_checkpoint_trigger'] as Record<string, unknown>)['mode'] = v; } },
        { path: 'narration_guardrails.pov', mutate: (b, v) => { (b['narration_guardrails'] as Record<string, unknown>)['pov'] = v; } },
      ];

      for (const { path, mutate } of checks) {
        for (const nonStr of [null, 42, true, {}, []]) {
          const obj = structuredClone(RULESET_PRESETS.single_character) as unknown as Record<string, unknown>;
          mutate(obj, nonStr);
          const res = validateRulesetManifest(obj);
          assert.equal(res.ok, false);
          if (!res.ok) {
            assert.ok(
              res.issues.some((i) => i.path === path && i.code === 'INVALID_TYPE'),
              `Expected INVALID_TYPE at ${path} for ${JSON.stringify(nonStr)}`,
            );
          }
        }

        const obj = structuredClone(RULESET_PRESETS.single_character) as unknown as Record<string, unknown>;
        mutate(obj, 'not_a_valid_enum_value');
        const res = validateRulesetManifest(obj);
        assert.equal(res.ok, false);
        if (!res.ok) {
          assert.ok(
            res.issues.some((i) => i.path === path && i.code === 'INVALID_ENUM'),
            `Expected INVALID_ENUM at ${path} for invalid string`,
          );
        }
      }
    });
  });

  describe('Immutability and mutation-leak resistance', () => {
    it('deeply freezes GRAVITY_DEFAULTS, RULESET_PRESETS, and ZYLO_RULESET_MANIFEST_JSON_SCHEMA', () => {
      function assertDeepFrozen(value: unknown, trail = 'root'): void {
        if (value === null || typeof value !== 'object') return;
        assert.equal(Object.isFrozen(value), true, `Expected ${trail} to be frozen`);
        for (const key of Object.keys(value as Record<string, unknown>)) {
          assertDeepFrozen((value as Record<string, unknown>)[key], `${trail}.${key}`);
        }
      }

      assertDeepFrozen(GRAVITY_DEFAULTS, 'GRAVITY_DEFAULTS');
      assertDeepFrozen(RULESET_PRESETS, 'RULESET_PRESETS');
      assertDeepFrozen(ZYLO_RULESET_MANIFEST_JSON_SCHEMA, 'ZYLO_RULESET_MANIFEST_JSON_SCHEMA');
    });

    it('isolates resolved manifests from post-call mutations to input objects and style_module.options', () => {
      const styleOptions = { tags: ['a', 'b'], nested: { score: 1 } };
      const input = {
        stage: 'single_character' as const,
        style_module: { id: 'mod', enabled: true, options: styleOptions },
      };

      const resolved = resolveRulesetManifest(input);
      // Mutate original inputs after resolving.
      styleOptions.tags.push('mutated');
      styleOptions.nested.score = 999;

      assert.deepEqual(resolved.style_module?.options, { tags: ['a', 'b'], nested: { score: 1 } });

      // Mutate resolved output and confirm preset and re-resolved manifest stay clean.
      (resolved.boundary_analysis as unknown as Record<string, boolean>)['secret_room_audit'] = true;
      (resolved.narration_guardrails as unknown as Record<string, unknown>)['max_active_npcs_per_turn'] = 99;
      const fresh = resolveRulesetManifest('single_character');
      assert.equal(fresh.boundary_analysis.secret_room_audit, false);
      assert.equal(fresh.narration_guardrails.max_active_npcs_per_turn, 1);

      // parseRulesetManifest throws ZyloRulesetManifestValidationError on invalid input.
      assert.throws(() => parseRulesetManifest({}), ZyloRulesetManifestValidationError);
    });
  });

  describe('Strict 1:1 structural parity with ZYLO_RULESET_MANIFEST_JSON_SCHEMA', () => {
    it('matches every section required/properties/enum/additionalProperties definition and rejects unknown keys everywhere', () => {
      const s = ZYLO_RULESET_MANIFEST_JSON_SCHEMA;
      assert.equal(s.version, ZYLO_RULESET_MANIFEST_SCHEMA_VERSION);
      assert.equal(s.properties.schema_version.const, ZYLO_RULESET_MANIFEST_SCHEMA_VERSION);
      assert.equal(s.additionalProperties, false);

      assert.deepEqual(
        [...s.required].sort(),
        [
          'boundary_analysis',
          'crystallization',
          'gravity',
          'handoff_note_ttl_turns',
          'micro_checkpoint_trigger',
          'narration_guardrails',
          'schema_version',
          'source_and_depth',
          'stage',
          'world_clock_mode',
        ].sort(),
      );

      assert.deepEqual(
        Object.keys(s.properties).sort(),
        [
          'blind_mode',
          'boundary_analysis',
          'crystallization',
          'description',
          'difficulty_tier',
          'gravity',
          'handoff_note_ttl_turns',
          'id',
          'immersion_policy',
          'micro_checkpoint_trigger',
          'name',
          'narration_guardrails',
          'schema_version',
          'source_and_depth',
          'stage',
          'style_module',
          'world_clock_mode',
        ].sort(),
      );

      assert.equal(s.properties.source_and_depth.additionalProperties, false);
      assert.equal(s.properties.crystallization.additionalProperties, false);
      assert.equal(s.properties.micro_checkpoint_trigger.additionalProperties, false);
      assert.equal(s.properties.narration_guardrails.additionalProperties, false);
      assert.equal(s.properties.boundary_analysis.additionalProperties, false);
      assert.equal(s.properties.immersion_policy.additionalProperties, false);
      assert.equal(s.properties.blind_mode.anyOf[0].additionalProperties, false);
      assert.equal(s.properties.style_module.anyOf[0].additionalProperties, false);

      assert.deepEqual(s.properties.stage.enum, [...ZYLO_STAGES]);
      assert.deepEqual(s.properties.gravity.enum, [...ZYLO_GRAVITIES]);
      assert.deepEqual(s.properties.source_and_depth.properties.origin.enum, [...ZYLO_SOURCE_ORIGINS]);
      assert.deepEqual(s.properties.source_and_depth.properties.adherence.enum, [...ZYLO_SOURCE_ADHERENCES]);
      assert.deepEqual(s.properties.crystallization.properties.policy.enum, [...ZYLO_CRYSTALLIZATION_POLICIES]);
      assert.deepEqual(s.properties.micro_checkpoint_trigger.properties.mode.enum, [...ZYLO_CHECKPOINT_TRIGGER_MODES]);
      assert.deepEqual(s.properties.world_clock_mode.enum, [...ZYLO_WORLD_CLOCK_MODES]);
      assert.deepEqual(s.properties.narration_guardrails.properties.pov.enum, [...ZYLO_GUARDRAIL_POVS]);
      assert.deepEqual([...s.properties.boundary_analysis.required], [...ZYLO_BOUNDARY_ANALYZER_KEYS]);

      // Reject unknown fields in every closed nested object.
      for (const section of [
        'source_and_depth',
        'crystallization',
        'micro_checkpoint_trigger',
        'narration_guardrails',
        'boundary_analysis',
      ] as const) {
        const obj = structuredClone(RULESET_PRESETS.single_character) as unknown as Record<string, Record<string, unknown>>;
        obj[section]!['unexpected_key'] = true;
        const res = validateRulesetManifest(obj);
        assert.equal(res.ok, false, `Expected unknown key in ${section} to fail`);
        if (!res.ok) {
          assert.ok(
            res.issues.some((i) => i.path === `${section}.unexpected_key` && i.code === 'UNKNOWN_FIELD'),
          );
        }
      }

      const badStyle = {
        ...RULESET_PRESETS.single_character,
        style_module: { id: 'm', enabled: true, extra_mod_key: 1 },
      };
      const styleRes = validateRulesetManifest(badStyle);
      assert.equal(styleRes.ok, false);
      if (!styleRes.ok) {
        assert.ok(
          styleRes.issues.some((i) => i.path === 'style_module.extra_mod_key' && i.code === 'UNKNOWN_FIELD'),
        );
      }

      // Crystallization policy: "off" retains booleans cleanly without schema/validator drift.
      const offCrystal = validateRulesetManifest({
        ...RULESET_PRESETS.single_character,
        crystallization: {
          policy: 'off',
          use_user_energy_signal: true,
          require_relevance_filter: true,
        },
      });
      assert.equal(offCrystal.ok, true);
    });
  });

  describe('Red-team edge behaviors locked in after ac_2 verification', () => {
    it('string preset + overrides.stage to a different stage keeps base guardrails (documented precedence)', () => {
      const r = resolveRulesetManifest('sandbox', { stage: 'immersive_world', gravity: 'balanced' });
      assert.equal(r.stage, 'immersive_world');
      assert.equal(r.gravity, 'balanced');
      assert.equal(isRulesetManifest(r), true);
      assert.equal(r.narration_guardrails.pov, 'second');
      assert.equal(r.boundary_analysis.divergence_ripple, false);
      assert.equal(r.boundary_analysis.secret_room_audit, false);
    });

    it('off mode with both thresholds non-null is schema-permissive and valid', () => {
      const res = validateRulesetManifest({
        ...RULESET_PRESETS.sandbox,
        micro_checkpoint_trigger: { mode: 'off', turn_interval: 10, energy_threshold: 5 },
      });
      assert.equal(res.ok, true);
    });

    it('turns mode with turn_interval set and energy_threshold null is valid', () => {
      const res = validateRulesetManifest({
        ...RULESET_PRESETS.sandbox,
        micro_checkpoint_trigger: { mode: 'turns', turn_interval: 10, energy_threshold: null },
      });
      assert.equal(res.ok, true);
    });

    it('full manifest + gravity override resets adherence to new gravity default while preserving origin', () => {
      const full = {
        ...RULESET_PRESETS.immersive_world,
        gravity: 'deep_immersive',
        source_and_depth: { origin: 'lorebook', adherence: 'strict_bible' },
      };
      const r = resolveRulesetManifest(full as any, { gravity: 'freefall' });
      assert.equal(r.gravity, 'freefall');
      assert.equal(r.source_and_depth.adherence, GRAVITY_DEFAULTS.freefall.adherence);
      assert.equal(r.source_and_depth.origin, 'lorebook');
      assert.equal(isRulesetManifest(r), true);
    });

    it('partial object with no gravity change keeps explicit source_and_depth.adherence', () => {
      const r = resolveRulesetManifest({
        stage: 'single_character',
        gravity: 'balanced',
        source_and_depth: { origin: 'wiki_import', adherence: 'strict_bible' },
      });
      assert.equal(r.gravity, 'balanced');
      assert.equal(r.source_and_depth.origin, 'wiki_import');
      assert.equal(r.source_and_depth.adherence, 'strict_bible');
    });

    it('every resolved manifest re-validates through validateRulesetManifest', () => {
      const cases = [
        resolveRulesetManifest('sandbox', { stage: 'immersive_world' }),
        resolveRulesetManifest('single_character', { gravity: 'deep_immersive', crystallization: { policy: 'off' } }),
        resolveRulesetManifest('episode_mode', { micro_checkpoint_trigger: { mode: 'off' } }),
        resolveRulesetManifest(
          { stage: 'sandbox', gravity: 'balanced' },
          { gravity: 'freefall', boundary_analysis: { secret_room_audit: false } },
        ),
      ];
      for (const c of cases) {
        assert.equal(validateRulesetManifest(c).ok, true, 'resolved manifest must re-validate');
      }
    });

    it('overrides.style_module as a non-plain array throws instead of leaking stale options', () => {
      assert.throws(
        () => resolveRulesetManifest('sandbox', { style_module: ['not', 'an', 'object'] as any }),
        ZyloRulesetManifestValidationError,
      );
    });

    it('first_reached with turn_interval set but energy_threshold null fails cross-field invariant', () => {
      const res = validateRulesetManifest({
        ...RULESET_PRESETS.sandbox,
        micro_checkpoint_trigger: { mode: 'first_reached', turn_interval: 10, energy_threshold: null },
      });
      assert.equal(res.ok, false);
      assert.ok(res.issues.some((i) => i.code === 'CROSS_FIELD_INVARIANT' && i.path === 'micro_checkpoint_trigger.energy_threshold'));
    });

    it('non-stage string preset throws INVALID_ENUM', () => {
      assert.throws(
        () => resolveRulesetManifest('not_a_stage' as any),
        (err) => err instanceof ZyloRulesetManifestValidationError && err.issues.some((i) => i.code === 'INVALID_ENUM'),
      );
    });

    it('partial object with an invalid gravity string throws INVALID_ENUM at gravity', () => {
      assert.throws(
        () => resolveRulesetManifest({ stage: 'sandbox', gravity: 'nope' as any }),
        (err) => err instanceof ZyloRulesetManifestValidationError && err.issues.some((i) => i.path === 'gravity' && i.code === 'INVALID_ENUM'),
      );
    });
  });
});
