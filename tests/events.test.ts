import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ZYLO_EVENT_SCHEMA_VERSION,
  ZYLO_EVENT_STREAM_JSON_SCHEMA,
  ZYLO_EVENT_TYPES,
  ZyloEventValidationError,
  isZyloEvent,
  parseEvent,
  validateEvent,
  validateEventStream,
  type ZyloEvent,
  type ZyloRendererAdapter,
} from '../src/index.js';

function makeEnvelope(overrides: Record<string, unknown> = {}) {
  return {
    schema_version: ZYLO_EVENT_SCHEMA_VERSION,
    event_id: 'evt_001',
    session_id: 'sess_001',
    project_id: 'proj_a1da0261-612d-44ec-b7b0-540895d6b7a3',
    episode_id: 'ep_001',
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

function makeAllValidEvents(): ZyloEvent[] {
  return [
    {
      ...makeEnvelope({ event_id: 'evt_001', sequence: 0, turn: 1 }),
      type: 'scene_change',
      payload: {
        from_scene_id: null,
        to_scene_id: 'scene_courtyard',
        location_id: 'loc_academy_courtyard',
        location_name: 'Academy Courtyard',
        time_phase: 'morning',
        mood: 'crisp',
        participants: ['char_player', 'char_kael'],
        transition: 'fade',
        summary: 'Morning rain clears as bells echo.',
        triggers_handoff: false,
      },
    },
    {
      ...makeEnvelope({ event_id: 'evt_002', sequence: 1, turn: 1 }),
      type: 'narration',
      payload: {
        text: 'Wet stone glistens beneath the archways as the first bell rings.',
        perspective: 'third_limited',
        focus_entity_ids: ['char_kael'],
        action: 'Kael pauses under the eaves.',
        is_beat_silent: false,
      },
    },
    {
      ...makeEnvelope({ event_id: 'evt_003', sequence: 2, turn: 1, source: { layer: 'actor_refiner', model_id: 'gemma-4' } }),
      type: 'dialogue',
      payload: {
        speaker_id: 'char_kael',
        speaker_name: 'Kael',
        text: 'You are late. Again.',
        action: 'Glances down at his pocket watch.',
        emotion: 'dry',
        addressee_ids: ['char_player'],
        delivery: 'spoken',
        cue_id: 'cue_kael_001',
      },
    },
    {
      ...makeEnvelope({ event_id: 'evt_004', sequence: 3, turn: 1 }),
      type: 'emotion_shift',
      payload: {
        entity_id: 'char_kael',
        entity_name: 'Kael',
        from_emotion: 'guarded',
        to_emotion: 'amused',
        intensity: 0.65,
        trigger_reason: 'Player blamed the courtyard bell.',
        expression_hint: 'slight_smirk',
      },
    },
    {
      ...makeEnvelope({
        event_id: 'evt_005',
        sequence: 4,
        turn: 2,
        source: { layer: 'archivist', model_id: 'gemini-2.5', receipt_id: 'rcpt_001' },
      }),
      type: 'world_delta',
      payload: {
        delta_id: 'delta_001',
        delta_kind: 'crystallized_detail',
        target_path: 'locations.academy_courtyard.bell_schedule',
        operation: 'set',
        previous_value: null,
        new_value: { first_bell: '08:15', second_bell: '08:30' },
        canon_basis: 'gap_crystallized',
        epistemic_status: 'confirmed_fact',
        decision_id: 'dec_001',
        memory_id: 'mem_001',
        receipt_id: 'rcpt_001',
        relevance_reason: 'Recurring schedule detail referenced across scenes.',
      },
    },
    {
      ...makeEnvelope({ event_id: 'evt_006', sequence: 5, turn: 12, source: { layer: 'kernel' } }),
      type: 'micro_checkpoint',
      payload: {
        checkpoint_id: 'chk_001',
        episode_id: 'ep_001',
        turn_start: 1,
        turn_end: 12,
        reason: 'turn_interval',
        summary: 'Opening exchange established rivalry and courtyard bell schedule.',
        active_scene_id: 'scene_courtyard',
        crystallized_fact_refs: ['dec_001'],
        working_note_ref: 'mem_handoff_001',
        pcm_receipt_id: 'rcpt_002',
        silent: true,
      },
    },
    {
      ...makeEnvelope({ event_id: 'evt_007', sequence: 6, turn: 15, source: { layer: 'archivist', receipt_id: 'rcpt_003' } }),
      type: 'episode_closed',
      payload: {
        episode_id: 'ep_001',
        episode_number: 1,
        title: 'First Bell',
        source_tier: 'lorebook',
        turn_start: 1,
        turn_end: 15,
        summary: 'Player arrives late, crystallizes the morning bell timing, and meets Kael.',
        artifact_id: 'art_ep_001',
        receipt_id: 'rcpt_003',
        divergence_count: 1,
        next_episode_id: 'ep_002',
        redrafted_draft_episode_ids: ['ep_003'],
      },
    },
  ];
}

describe('Zylo Event Stream Contract (ac_1)', () => {
  it('validates all 7 canonical event types and parses cleanly', () => {
    const events = makeAllValidEvents();
    const seenTypes = new Set<string>();

    for (const event of events) {
      seenTypes.add(event.type);
      const res = validateEvent(event);
      assert.equal(res.ok, true, `Expected ${event.type} to validate`);
      assert.equal(isZyloEvent(event), true);
      const parsed = parseEvent(event);
      assert.equal(parsed.event_id, event.event_id);
    }

    assert.deepEqual([...seenTypes].sort(), [...ZYLO_EVENT_TYPES].sort());
  });

  it('matches ZYLO_EVENT_STREAM_JSON_SCHEMA branches to ZYLO_EVENT_TYPES', () => {
    assert.equal(ZYLO_EVENT_STREAM_JSON_SCHEMA.version, ZYLO_EVENT_SCHEMA_VERSION);
    const schemaTypes = ZYLO_EVENT_STREAM_JSON_SCHEMA.oneOf
      .map((branch) => branch.properties.type.const)
      .sort();
    assert.deepEqual(schemaTypes, [...ZYLO_EVENT_TYPES].sort());
  });

  it('decouples emission through ZyloRendererAdapter', async () => {
    const received: string[] = [];
    const adapter: ZyloRendererAdapter = {
      id: 'cli-test',
      kind: 'cli',
      capabilities: ['text', 'interactive_controls'],
      emit(event) {
        if (event.type === 'dialogue') {
          received.push(`${event.payload.speaker_name}: ${event.payload.text}`);
        } else {
          received.push(`[${event.type}]`);
        }
      },
    };

    for (const event of makeAllValidEvents()) {
      await adapter.emit(event);
    }

    assert.equal(received.length, 7);
    assert.ok(received.includes('Kael: You are late. Again.'));
  });

  it('rejects invalid envelopes and timestamps', () => {
    const badVersion = { ...makeEnvelope({ schema_version: '2.0.0' }), type: 'narration', payload: { text: 'Hi' } };
    assert.equal(validateEvent(badVersion).ok, false);

    const unknownTop = { ...makeEnvelope({ extra_field: true }), type: 'narration', payload: { text: 'Hi' } };
    const unknownRes = validateEvent(unknownTop);
    assert.equal(unknownRes.ok, false);
    if (!unknownRes.ok) {
      assert.equal(unknownRes.issues[0]?.code, 'UNKNOWN_FIELD');
    }

    const badDate = { ...makeEnvelope({ timestamp: '2026-02-30T12:00:00Z' }), type: 'narration', payload: { text: 'Hi' } };
    const dateRes = validateEvent(badDate);
    assert.equal(dateRes.ok, false);
    if (!dateRes.ok) {
      assert.ok(dateRes.issues.some((i) => i.code === 'INVALID_TIMESTAMP'));
    }

    assert.throws(() => parseEvent(badVersion), ZyloEventValidationError);
  });

  it('enforces payload invariants and rejects cross-field mismatches', () => {
    const badIntensity = {
      ...makeEnvelope(),
      type: 'emotion_shift',
      payload: {
        entity_id: 'char_kael',
        from_emotion: null,
        to_emotion: 'angry',
        intensity: 1.5,
      },
    };
    assert.equal(validateEvent(badIntensity).ok, false);

    const badRange = {
      ...makeEnvelope({ episode_id: 'ep_001' }),
      type: 'micro_checkpoint',
      payload: {
        checkpoint_id: 'chk_bad',
        episode_id: 'ep_other',
        turn_start: 10,
        turn_end: 5,
        reason: 'turn_interval',
        summary: 'Invalid checkpoint',
        active_scene_id: 'scene_1',
        crystallized_fact_refs: ['dec_1', 'dec_1'],
        silent: true,
      },
    };
    const res = validateEvent(badRange);
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.ok(res.issues.some((i) => i.path === 'payload.episode_id'));
      assert.ok(res.issues.some((i) => i.path === 'payload.turn_end'));
      assert.ok(res.issues.some((i) => i.code === 'DUPLICATE_VALUE'));
    }

    const badIncrement = {
      ...makeEnvelope(),
      type: 'world_delta',
      payload: {
        delta_id: 'd_bad',
        delta_kind: 'relationship_shift',
        target_path: 'relationships.kael.trust',
        operation: 'increment',
        previous_value: 2,
        new_value: 'high',
        canon_basis: 'player_divergence',
        epistemic_status: 'model_claim',
        relevance_reason: 'Trust changed.',
      },
    };
    assert.equal(validateEvent(badIncrement).ok, false);
  });

  it('rejects non-JSON values and prototype-polluting keys', () => {
    const nanMeta = {
      ...makeEnvelope({ metadata: { weight: Number.NaN } }),
      type: 'narration',
      payload: { text: 'Beat' },
    };
    assert.equal(validateEvent(nanMeta).ok, false);

    const protoObj = JSON.parse('{"__proto__":{"polluted":true}}') as Record<string, unknown>;
    const protoEvent = {
      ...makeEnvelope({ metadata: protoObj }),
      type: 'narration',
      payload: { text: 'Beat' },
    };
    const res = validateEvent(protoEvent);
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.ok(res.issues.some((i) => i.code === 'FORBIDDEN_KEY'));
    }
  });

  it('validates ordered streams and catches scope/order/duplicate violations', () => {
    const events = makeAllValidEvents();
    const okRes = validateEventStream(events);
    assert.equal(okRes.ok, true);

    const dupId = [events[0], { ...events[1]!, event_id: events[0]!.event_id }];
    const dupRes = validateEventStream(dupId);
    assert.equal(dupRes.ok, false);
    if (!dupRes.ok) {
      assert.ok(dupRes.issues.some((i) => i.code === 'DUPLICATE_EVENT_ID'));
    }

    const badSeq = [events[1], { ...events[0]!, event_id: 'evt_999', sequence: 1 }];
    const seqRes = validateEventStream(badSeq);
    assert.equal(seqRes.ok, false);
    if (!seqRes.ok) {
      assert.ok(seqRes.issues.some((i) => i.code === 'STREAM_ORDER_VIOLATION'));
    }

    const badProject = [events[0], { ...events[1]!, project_id: 'proj_other' }];
    const projRes = validateEventStream(badProject);
    assert.equal(projRes.ok, false);
    if (!projRes.ok) {
      assert.ok(projRes.issues.some((i) => i.code === 'STREAM_SCOPE_MISMATCH'));
    }
  });
});
