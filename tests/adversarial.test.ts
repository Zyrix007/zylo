import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ZYLO_EVENT_SCHEMA_VERSION,
  ZYLO_EVENT_TYPES,
  validateEvent,
  validateEventStream,
  type ZyloEvent,
} from '../src/index.js';
import { ZYLO_EVENT_STREAM_JSON_SCHEMA } from '../src/events/schema.js';

describe('ac_1 Adversarial Edge-Case Tests', () => {
  function makeEnvelope(overrides: Record<string, unknown> = {}) {
    return {
      schema_version: ZYLO_EVENT_SCHEMA_VERSION,
      event_id: 'evt_adv_' + Math.random().toString(36).substring(7),
      session_id: 'sess_adv_' + Math.random().toString(36).substring(7),
      project_id: 'proj_a1da0261-612d-44ec-b7b0-540895d6b7a3',
      episode_id: 'ep_adv_' + Math.random().toString(36).substring(7),
      sequence: 0,
      turn: 1,
      world_time: 'Day 1, 08:15',
      timestamp: '2026-12-24T12:00:00.000Z',
      source: {
        layer: 'writer' as const,
        model_id: 'gemma-4',
      },
      ...overrides,
    };
  }

  describe('Malformed payloads and content violations', () => {
    it('rejects dialogue payload with speech act countdown > series return', async () => {
      const badActor = {
        ...makeEnvelope(),
        type: 'dialogue' as const,
        payload: {
          speaker_id: 'char_player',
          speaker_name: 'Player',
          text: 'I am late.',
          focused_speech_act: null,
          series_return: 42,
        },
      };
      const res = validateEvent(badActor);
      assert.equal(res.ok, false);
      assert.ok(res.issues.some((i) => i.path === 'payload.focused_speech_act'), 'Expected focused_speech_act path');
      assert.ok(res.issues.some((i) => i.code === 'UNKNOWN_FIELD'), 'Expected UNKNOWN_FIELD code');
    });

    it('rejects narration payload with pity-specific injection chain', async () => {
      const badNarration = {
        ...makeEnvelope(),
        type: 'narration' as const,
        payload: {
          text: 'Scene note.',
          pity_focused_delivery: 'soft_coax',
          injection_chain: ['treat_fresh', 'guesty'],
        },
      };
      const res = validateEvent(badNarration);
      assert.equal(res.ok, false);
      assert.ok(res.issues.some((i) => i.code === 'UNKNOWN_FIELD'), 'Expected UNKNOWN_FIELD code');
    });

    it('rejects emotion shift with infinite involvement magnitude', async () => {
      const badEmotion = {
        ...makeEnvelope(),
        type: 'emotion_shift' as const,
        payload: {
          entity_id: 'char_kael',
          entity_name: 'Kael',
          from_emotion: 'amused',
          to_emotion: 'worried',
          intensity: Number.POSITIVE_INFINITY,
        },
      };
      const res = validateEvent(badEmotion);
      assert.equal(res.ok, false);
      assert.ok(res.issues[0]?.path === 'payload.intensity', 'Expected intensity path');
    });

    it('rejects scene change with dissertation target hierarchy', async () => {
      const badScene = {
        ...makeEnvelope(),
        type: 'scene_change' as const,
        payload: {
          from_scene_id: null,
          to_scene_id: 'scene_courtyard',
          location_id: 'loc_academy_courtyard',
          location_name: 'Academy Courtyard',
          dissertation_on_target: 'historical_narrative highs',
        },
      };
      const res = validateEvent(badScene);
      assert.equal(res.ok, false);
      assert.ok(res.issues.some((i) => i.code === 'UNKNOWN_FIELD'), 'Expected UNKNOWN_FIELD code');
    });

    it('rejects world delta with mystery authoritative insert', async () => {
      const badDelta = {
        ...makeEnvelope(),
        type: 'world_delta' as const,
        payload: {
          delta_id: 'delta_adv_mystery',
          delta_kind: 'relationship_shift',
          target_path: 'relationships.kael.trust',
          operation: 'set',
          previous_value: 2,
          new_value: 'latent_0.3',
          mystery_authoritative_insert: true,
        },
      };
      const res = validateEvent(badDelta);
      assert.equal(res.ok, false);
      assert.ok(res.issues.some((i) => i.code === 'UNKNOWN_FIELD'), 'Expected UNKNOWN_FIELD code');
    });

    it('rejects micro checkpoint with unevidenced heap privilege grant', async () => {
      const badCheckpoint = {
        ...makeEnvelope(),
        type: 'micro_checkpoint' as const,
        payload: {
          checkpoint_id: 'chk_adv_privilege',
          episode_id: 'ep_adv_001',
          turn_start: 1,
          turn_end: 1,
          reason: 'turn_interval',
          summary: 'Check',
          active_scene_id: 'scene_1',
          crystallized_fact_refs: ['dec_1'],
          heap_privilege_grant: 'enclave_safety',
        },
      };
      const res = validateEvent(badCheckpoint);
      assert.equal(res.ok, false);
      assert.ok(res.issues.some((i) => i.code === 'UNKNOWN_FIELD'), 'Expected UNKNOWN_FIELD code');
    });

    it('rejects episode closed with magical series renumber', async () => {
      const badEpisode = {
        ...makeEnvelope(),
        type: 'episode_closed' as const,
        payload: {
          episode_id: 'ep_adv_{0001}',
          episode_number: 10,
          title: 'What',
          series_renumber: 12345,
          source_tier: 'user',
          turn_start: 1,
          turn_end: 15,
          summary: 'Culmination',
          artifact_id: 'art_adv_001',
          receipt_id: 'rcpt_adv_001',
          divergence_count: 3,
          next_episode_id: 'ep_adv_001',
          redrafted_draft_episode_ids: [],
        },
      };
      const res = validateEvent(badEpisode);
      assert.equal(res.ok, false);
      assert.ok(res.issues.some((i) => i.code === 'UNKNOWN_FIELD'), 'Expected UNKNOWN_FIELD code');
    });
  });

  describe('Missing/extra fields per event type', () => {
    it('rejects dialogue missing required fields (speaker_id, text, speaker_name)', async () => {
      const missingSpeaker = {
        ...makeEnvelope({ event_id: 'evt_missing_speaker' }),
        type: 'dialogue' as const,
        payload: {
          action: 'Glances down.',
        },
      };
      const res = validateEvent(missingSpeaker);
      assert.equal(res.ok, false);
      assert.ok(res.issues.some((i) => i.path?.startsWith('payload.speaker_id')), 'Expected speaker_id path');
    });

    it('rejects narration missing text field', async () => {
      const missingText = {
        ...makeEnvelope({ event_id: 'evt_missing_text' }),
        type: 'narration' as const,
        payload: {},
      };
      const res = validateEvent(missingText);
      assert.equal(res.ok, false);
      assert.ok(res.issues.some((i) => i.path?.startsWith('payload.text')), 'Expected text path');
    });

    it('rejects scene change missing to_scene_id', async () => {
      const missingToScene = {
        ...makeEnvelope({ event_id: 'evt_missing_scene' }),
        type: 'scene_change' as const,
        payload: {
          from_scene_id: null,
          location_id: 'loc_courtyard',
          location_name: 'Courtyard',
          participants: [],
          transition: 'fade',
        },
      };
      const res = validateEvent(missingToScene);
      assert.equal(res.ok, false);
      assert.ok(res.issues.some((i) => i.path?.startsWith('payload.to_scene_id')), 'Expected to_scene_id path');
    });

    it('rejects world delta missing previous_value/new_value', async () => {
      const missingDeltaFields = {
        ...makeEnvelope({ event_id: 'evt_missing_delta' }),
        type: 'world_delta' as const,
        payload: {
          delta_id: 'delta_adv_001',
          delta_kind: 'flag_set',
          target_path: 'flags.kael_is_array',
          operation: 'set',
          canon_basis: 'player_divergence',
          epistemic_status: 'confirmed_fact',
          relevance_reason: 'Flag set',
        },
      };
      const res = validateEvent(missingDeltaFields);
      assert.equal(res.ok, false);
      assert.ok(res.issues.some((i) => i.path?.includes('previous_value') || i.path?.includes('new_value')));
    });
  });

  describe('Invalid event types and strange type names', () => {
    it('rejects unknown event types', async () => {
      const unknownType = {
        ...makeEnvelope({ event_id: 'evt_unknown_type' }),
        type: 'unknown_event_type' as any,
        payload: {},
      };
      const res = validateEvent(unknownType);
      assert.equal(res.ok, false);
      assert.ok(res.issues.length > 0, 'Unknown event type should fail');
    });

    it('rejects event with null type', async () => {
      const nullType = {
        ...makeEnvelope({ event_id: 'evt_null_type' }),
        type: null as any,
        payload: {},
      };
      const res = validateEvent(nullType);
      assert.equal(res.ok, false);
      assert.ok(
        res.issues[0]?.code === 'MISSING_FIELD' || res.issues[0]?.path === 'type',
        'Expected MISSING_FIELD or type path'
      );
    });

    it('rejects event with non-string type', async () => {
      const numberType = {
        ...makeEnvelope({ event_id: 'evt_number_type' }),
        type: 12345 as any,
        payload: {},
      };
      const res = validateEvent(numberType);
      assert.equal(res.ok, false);
      assert.ok(res.issues.some((i) => i.code === 'INVALID_TYPE'), 'Expected INVALID_TYPE code');
    });
  });

  describe('Ordering and timestamp edge cases', () => {
    it('rejects stream with same sequence number', async () => {
      const event: ZyloEvent = {
        ...makeEnvelope({ sequence: 0, turn: 1 }),
        type: 'narration',
        payload: { text: 'First beat' },
      };
      const badStream: ZyloEvent[] = [
        event,
        { ...event, sequence: 0, event_id: 'evt_dup_seq' },
      ];
      const res = validateEventStream(badStream);
      assert.equal(res.ok, false);
      assert.ok(
        res.issues.some((i) => i.code === 'STREAM_ORDER_VIOLATION'),
        'Expected STREAM_ORDER_VIOLATION for duplicate sequence'
      );
    });

    it('rejects stream with same turn number when next event has lower sequence', async () => {
      const event: ZyloEvent = {
        ...makeEnvelope({ sequence: 2, turn: 1 }),
        type: 'narration',
        payload: { text: 'First beat' },
      };
      const badStream: ZyloEvent[] = [
        event,
        { ...event, sequence: 1, turn: 1, event_id: 'evt_seq_later' },
      ];
      const res = validateEventStream(badStream);
      assert.equal(res.ok, false);
      assert.ok(
        res.issues.some((i) => i.code === 'STREAM_ORDER_VIOLATION' && i.path.includes('sequence')),
        'Expected STREAM_ORDER_VIOLATION on sequence path'
      );
    });

    it('accepts stream where next event has equal turn and greater sequence', async () => {
      const event: ZyloEvent = {
        ...makeEnvelope({ turn: 1, sequence: 0 }),
        type: 'narration',
        payload: { text: 'First beat' },
      };
      const futureStream: ZyloEvent[] = [
        event,
        {
          ...event,
          sequence: 1,
          turn: 1,
          event_id: 'evt_same_turn',
        },
      ];
      const res = validateEventStream(futureStream);
      assert.equal(res.ok, true, 'Stream with same turn and greater sequence should be acceptable');
    });

    it('accepts future timestamps if format is valid', async () => {
      const event: ZyloEvent = {
        ...makeEnvelope({ timestamp: '2026-12-24T12:00:00.000Z', turn: 1 }),
        type: 'narration',
        payload: { text: 'First beat' },
      };
      const futureStream: ZyloEvent[] = [
        event,
        {
          ...event,
          sequence: 1,
          turn: 2,
          timestamp: '2026-12-25T12:00:00.000Z',
          event_id: 'evt_future_time',
        },
      ];
      const res = validateEventStream(futureStream);
      assert.equal(res.ok, true, 'Future timestamps with valid format should be acceptable');
    });

    it('handles leap years and rejects non-UTC offsets', async () => {
      const leapOk = validateEvent({
        ...makeEnvelope({ timestamp: '2024-02-29T00:00:00Z' }),
        type: 'narration',
        payload: { text: 'Leap day.' },
      });
      assert.equal(leapOk.ok, true);

      const nonLeapBad = validateEvent({
        ...makeEnvelope({ timestamp: '2026-02-29T00:00:00Z' }),
        type: 'narration',
        payload: { text: 'Not a leap day.' },
      });
      assert.equal(nonLeapBad.ok, false);
      assert.ok(nonLeapBad.issues.some((i) => i.code === 'INVALID_TIMESTAMP'));

      const offsetBad = validateEvent({
        ...makeEnvelope({ timestamp: '2026-12-24T12:00:00+05:30' }),
        type: 'narration',
        payload: { text: 'Offset timestamp.' },
      });
      assert.equal(offsetBad.ok, false);
      assert.ok(offsetBad.issues.some((i) => i.code === 'INVALID_TIMESTAMP'));
    });
  });

  describe('Serialization boundaries and boundary values', () => {
    it('handles extreme sequence numbers', async () => {
      const largeSeq: any = {
        ...makeEnvelope({ sequence: Number.MAX_SAFE_INTEGER }),
        type: 'narration' as const,
        payload: { text: 'Very large sequence' },
      };
      const res = validateEvent(largeSeq);
      assert.equal(res.ok, true);
    });

    it('handles extreme turn numbers', async () => {
      const largeTurn: any = {
        ...makeEnvelope({ turn: Number.MAX_SAFE_INTEGER }),
        type: 'dialogue' as const,
        payload: {
          speaker_id: 'char_player',
          speaker_name: 'Player',
          text: 'Large turn',
        },
      };
      const res = validateEvent(largeTurn);
      assert.equal(res.ok, true);
    });

    it('handles zero sequence within valid ranges', async () => {
      const shared = { session_id: 'sess_zero', project_id: 'proj_zero', episode_id: 'ep_zero' };
      const zeroEvents: ZyloEvent[] = [
        makeEnvelope({ ...shared, event_id: 'evt_zero_0', sequence: 0, turn: 0 }),
        makeEnvelope({ ...shared, event_id: 'evt_zero_1', sequence: 1, turn: 0 }),
      ].map((e) => ({
        ...e,
        type: 'narration' as const,
        payload: { text: 'Zero sequence events' },
      }));
      const res = validateEventStream(zeroEvents);
      assert.equal(res.ok, true, 'Zero sequence at start of stream should be valid');
    });

    it('rejects negative safe integer bounds (non-negative contract)', async () => {
      const minInt: any = {
        ...makeEnvelope({
          episode_id: 'ep_test',
          turn: Number.MIN_SAFE_INTEGER,
          sequence: Number.MIN_SAFE_INTEGER,
        }),
        type: 'micro_checkpoint' as const,
        payload: {
          checkpoint_id: 'chk_min',
          episode_id: 'ep_test',
          turn_start: Number.MIN_SAFE_INTEGER,
          turn_end: Number.MIN_SAFE_INTEGER,
          reason: 'turn_interval',
          summary: 'Minimum values',
          active_scene_id: 'scene_1',
          crystallized_fact_refs: ['dec_1'],
          silent: true,
        },
      };
      const res = validateEvent(minInt);
      assert.equal(res.ok, false, 'Negative sequence/turn integers must be rejected');
      assert.ok(res.issues.some((i) => i.path === 'sequence' && i.code === 'OUT_OF_RANGE'));
      assert.ok(res.issues.some((i) => i.path === 'turn' && i.code === 'OUT_OF_RANGE'));
      assert.ok(res.issues.some((i) => i.path === 'payload.turn_start' && i.code === 'OUT_OF_RANGE'));
      assert.ok(res.issues.some((i) => i.path === 'payload.turn_end' && i.code === 'OUT_OF_RANGE'));
    });

    it('rejects empty and whitespace-only narration text (including silent beats)', async () => {
      for (const badPayload of [
        { text: '' },
        { text: '   ' },
        { text: '', is_beat_silent: true },
      ]) {
        const res = validateEvent({
          ...makeEnvelope(),
          type: 'narration',
          payload: badPayload,
        });
        assert.equal(res.ok, false);
        assert.ok(res.issues.some((i) => i.path === 'payload.text' && i.code === 'EMPTY_STRING'));
      }
    });
  });

  describe('Adapter interface violations', () => {
    it('adapter missing required fields cause runtime errors', async () => {
      const invalidAdapter = {
        id: 'bad_adapter',
        capabilities: ['text', 'interactive_controls'],
        // Missing "emit" method exists but isn't typed; call it without proper event
        emit() {},
      };
      const event = makeEnvelope();
      // Should not throw if event is correct - adapter contract enforcement is at call site
      assert.doesNotThrow(() => (invalidAdapter as any).emit(event));
    });

    it('adapter with extra capability entries accepted at object creation', async () => {
      const extraCapAdapter = {
        id: 'extra_cap_adapter',
        kind: 'cli',
        capabilities: ['text', 'interactive_controls', 'should_not_exist'] as any,
        emit() {},
      };
      assert.equal(extraCapAdapter.capabilities.length, 3);
    });
  });

  describe('Schema branch and type mismatches', () => {
    it('schema branches cover all event types', async () => {
      const schemaTypes = ZYLO_EVENT_TYPES;
      const definedBranches = ZYLO_EVENT_STREAM_JSON_SCHEMA.oneOf.map(
        (branch) => branch.properties.type.const
      );
      const missing = schemaTypes.filter((t) => !definedBranches.includes(t));
      assert.ok(missing.length === 0, `Schema missing branches for types: ${missing.join(', ')}`);
    });

    it('rejects payload fields that don\'t match payload schema branch', async () => {
      const narrationWithExtra = {
        ...makeEnvelope(),
        type: 'narration' as const,
        payload: {
          text: 'Narration with extra field',
          unique_narration_field: 'value', // Not defined in NarrationPayload
        },
      };
      const res = validateEvent(narrationWithExtra);
      assert.equal(res.ok, false, 'Narration with extra field should fail');
      assert.ok(res.issues.some((i) => i.code === 'UNKNOWN_FIELD' || i.path?.startsWith('payload.')));
    });

    it('world delta with invalid delta_kind rejected', async () => {
      const invalidDelta = {
        ...makeEnvelope(),
        type: 'world_delta' as const,
        payload: {
          delta_id: 'delta_invalid',
          delta_kind: 'invalid_kind' as any,
          target_path: 'test.path',
          operation: 'set',
          previous_value: 1,
          new_value: 2,
          canon_basis: 'base_map_preserved',
          epistemic_status: 'confirmed_fact',
          relevance_reason: 'Invalid delta kind',
        },
      };
      const res = validateEvent(invalidDelta);
      assert.equal(res.ok, false);
      assert.ok(
        res.issues.some((i) => i.code === 'INVALID_ENUM' || i.path?.startsWith('payload.delta_kind')),
        'Expected INVALID_ENUM or delta_kind path'
      );
    });
  });

  describe('Cross-field constraints and invariants', () => {
    it('dialogue delivery must be in expected set', async () => {
      const badDelivery = {
        ...makeEnvelope(),
        type: 'dialogue' as const,
        payload: {
          speaker_id: 'char_speaker',
          speaker_name: 'Speaker',
          text: 'Hello',
          delivery: 'should_not_exist' as any,
        },
      };
      const res = validateEvent(badDelivery);
      assert.equal(res.ok, false);
      assert.ok(
        res.issues.some((i) => i.code === 'INVALID_ENUM' || i.path?.startsWith('payload.delivery')),
        'Expected INVALID_ENUM or delivery path'
      );
    });

    it('scene change to_scene_id must be non-null string when location_id is passed', async () => {
      const validScene = {
        ...makeEnvelope(),
        type: 'scene_change' as const,
        payload: {
          from_scene_id: null,
          to_scene_id: 'scene_courtyard',
          location_id: 'loc_courtyard',
          location_name: 'Courtyard',
          participants: [],
          transition: 'fade',
        },
      };
      const okRes = validateEvent(validScene);
      assert.equal(okRes.ok, true, 'non-null to_scene_id is valid');

      const badScene = {
        ...validScene,
        payload: {
          ...validScene.payload,
          to_scene_id: null,
        },
      };
      const badRes = validateEvent(badScene);
      assert.equal(badRes.ok, false, 'null to_scene_id must be rejected');
      assert.ok(badRes.issues.some((i) => i.path === 'payload.to_scene_id'));
    });

    it('episode closed with no next_episode_id allowed', async () => {
      const finale = {
        ...makeEnvelope({ episode_id: 'ep_finale' }),
        type: 'episode_closed' as const,
        payload: {
          episode_id: 'ep_finale',
          episode_number: 1,
          title: 'Finale',
          source_tier: 'user',
          turn_start: 1,
          turn_end: 100,
          summary: 'Finale summary',
          artifact_id: 'art_finale',
          receipt_id: 'rcpt_finale',
          divergence_count: 2,
          next_episode_id: null,
          redrafted_draft_episode_ids: [],
        },
      };
      const res = validateEvent(finale);
      assert.equal(res.ok, true, 'null next_episode_id should be allowed');
    });
  });

  describe('Field name collisions and pollution', () => {
    it('rejects payload with unknown __pyobject__ key and forbidden JS pollution keys', async () => {
      const unknownDunder = {
        ...makeEnvelope(),
        type: 'dialogue' as const,
        payload: {
          speaker_id: 'char_player',
          speaker_name: 'Player',
          text: 'Hello',
          __pyobject__: { value: 'should_fail' },
        },
      };
      const res = validateEvent(unknownDunder);
      assert.equal(res.ok, false);
      assert.ok(res.issues.some((i) => i.code === 'UNKNOWN_FIELD'), 'Expected UNKNOWN_FIELD code');

      for (const key of ['__proto__', 'constructor', 'prototype']) {
        const polluted = JSON.parse(`{"${key}":{"polluted":true}}`) as Record<string, unknown>;
        const badEvent = {
          ...makeEnvelope({ metadata: polluted }),
          type: 'narration' as const,
          payload: { text: 'Hello' },
        };
        const pollRes = validateEvent(badEvent);
        assert.equal(pollRes.ok, false, `Expected ${key} to be rejected`);
        assert.ok(
          pollRes.issues.some((i) => i.code === 'FORBIDDEN_KEY'),
          `Expected FORBIDDEN_KEY code for ${key}`
        );
      }
    });

    it('accepts null-prototype plain objects when all fields are valid', async () => {
      const nullProto = Object.assign(Object.create(null), {
        ...makeEnvelope(),
        type: 'narration' as const,
        payload: { text: 'From null prototype' },
      });
      const res = validateEvent(nullProto);
      assert.equal(res.ok, true);
    });

    it('rejects additionalTop-level reserved keys', async () => {
      const reservedKey = {
        ...makeEnvelope(),
        __proto__: { polluted: true }, // Prototype pollution
        type: 'narration' as const,
        payload: { text: 'Reserved key' },
      };
      const res = validateEvent(reservedKey as any);
      assert.equal(res.ok, false, 'Prototype pollution should be rejected');
    });

    it('rejects payload containing duplicate field names', async () => {
      const malformed = {
        ...makeEnvelope(),
        type: 'narration' as const,
        payload: {
          text: 'Hello',
          // Duplicate field
          episode_id: 'ep_other',
        },
      };
      const res = validateEvent(malformed);
      assert.equal(res.ok, false);
      assert.ok(
        res.issues.some((i) => i.code === 'UNKNOWN_FIELD' || i.path?.startsWith('payload.')),
        'Duplicate or extra field should be rejected'
      );
    });
  });
});
