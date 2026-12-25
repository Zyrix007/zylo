import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  type BaseMap,
  type CurrentReport,
  type EpisodeBlueprint,
  type KernelLiveCounters,
  type WorldClockState,
  type ZyloRulesetManifest,
  type ZyloGravity,
  type ZyloWorldClockMode,
  type KernelSignalEvent,
  createBaseMap,
  createCurrentReport,
  createKernelLiveCounters,
  createWorldClockState,
  resolveEpisodeSource,
  validateEpisodeBlueprint,
  validateEpisodeSourceCandidate,
  evaluateWorldClockKnock,
  recordKernelSignal,
  evaluateMicroCheckpoint,
  emitMicroCheckpoint,
  validateKernelLiveCounters,
  evaluateSalienceTiering,
  filterHotCurrentReport,
  buildEpisodeClosePacket,
  buildEpisodeOpenBriefing,
  verifyEpisodeClosePacket,
  verifyEpisodeOpenBriefing,
  canonicalPacketHash,
  promoteToBaseMap,
  forkWhatIfTimeline,
  appendOverlayEntry,
  validateEvent,
  WorldValidationError,
} from '../src/index.js';

const ZYLO_DIR = path.dirname(path.dirname(path.dirname(fileURLToPath(import.meta.url))));

const PROJECT_ID = 'proj_a1da0261-612d-44ec-b7b0-540895d6b7a3';
const EPISODE_ID = 'ep_adversarial_1';
const SCENE_ID = 'scene_opening';
const NOW = '2026-12-25T12:00:00.000Z';

function makeManifest(overrides: Record<string, unknown> = {}): ZyloRulesetManifest {
  const base: ZyloRulesetManifest = {
    schema_version: '1.0.0',
    id: 'ac4-adversarial',
    stage: 'episode_mode',
    gravity: 'balanced',
    source_and_depth: { origin: 'lorebook', adherence: 'balanced_canon' },
    crystallization: { policy: 'strict', use_user_energy_signal: true, require_relevance_filter: true },
    micro_checkpoint_trigger: { mode: 'turns', turn_interval: 5, energy_threshold: null },
    handoff_note_ttl_turns: 10,
    world_clock_mode: 'hybrid_auto',
    narration_guardrails: { pov: 'third_limited', forbid_god_modding: true, max_active_npcs_per_turn: 3 },
    boundary_analysis: {
      user_energy_map: true,
      character_drift: true,
      divergence_ripple: true,
      working_note_triage: true,
      hanging_threads: true,
      secret_room_audit: true,
      undo_friction_signal: true,
    },
  };
  return { ...base, ...overrides } as ZyloRulesetManifest;
}

function allOffManifest(): ZyloRulesetManifest {
  return makeManifest({
    micro_checkpoint_trigger: { mode: 'off', turn_interval: null, energy_threshold: null },
    world_clock_mode: 'off',
    boundary_analysis: {
      user_energy_map: false,
      character_drift: false,
      divergence_ripple: false,
      working_note_triage: false,
      hanging_threads: false,
      secret_room_audit: false,
      undo_friction_signal: false,
    },
  } as Record<string, unknown>);
}

function makeBaseMap(): BaseMap {
  return createBaseMap({
    schema_version: '1.0.0',
    base_map_id: 'bmap_adv_v1',
    project_id: PROJECT_ID,
    version: 1,
    title: 'Adversarial Harbor v1',
    created_at: NOW,
    nodes: {
      node_anya: {
        node_id: 'node_anya',
        kind: 'character',
        target_path: 'characters.anya',
        title: 'Anya',
        structural: true,
        data: { mood: 'calm', trust: 50 },
      },
      node_declan: {
        node_id: 'node_declan',
        kind: 'character',
        target_path: 'characters.declan',
        title: 'Declan',
        structural: true,
        data: { mood: 'guarded' },
      },
      node_dinner: {
        node_id: 'node_dinner',
        kind: 'event',
        target_path: 'events.anniversary_dinner',
        title: 'Anniversary Dinner',
        structural: true,
        data: { venue: 'harbor_bistro', status: 'scheduled' },
      },
    },
  });
}

function makeCandidate(
  tier: 'user' | 'lorebook' | 'ai_draft',
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    blueprint_id: `bp_${tier}_1`,
    episode_id: `ep_${tier}_1`,
    title: `${tier} Episode`,
    source_tier: tier,
    summary: `Summary from ${tier}`,
    soft_beats: ['Opening tension', 'Optional twist'],
    hook_facts: ['Dinner reservation exists'],
    target_scene_ids: ['scene_opening'],
    linked_base_map_node_ids: ['node_anya', 'node_dinner'],
    estimated_turns: 10,
    world_time_hint: null,
    ...overrides,
  };
}

function makeReport(baseMap: BaseMap, entries: Record<string, unknown>[]): CurrentReport {
  let report = createCurrentReport(baseMap);
  for (let i = 0; i < entries.length; i++) {
    report = appendOverlayEntry(report, baseMap, entries[i] as never);
  }
  return report;
}

function overrideEntry(
  entryId: string,
  targetPath: string,
  newValue: unknown,
  overrides: Record<string, unknown> = {},
  nodeId = 'node_anya',
): Record<string, unknown> {
  return {
    entry_id: entryId,
    canonical_key: targetPath,
    entry_kind: 'override',
    category: 'personal',
    link: { kind: 'base_map_node', node_id: nodeId },
    target_path: targetPath,
    operation: 'set',
    previous_value: null,
    new_value: newValue,
    canon_basis: 'player_divergence',
    epistemic_status: 'confirmed_fact',
    relevance_reason: 'adversarial test',
    episode_id: EPISODE_ID,
    turn: 1,
    timestamp: NOW,
    ...overrides,
  };
}

function crystallizationEntry(
  entryId: string,
  gapPath: string,
  value: unknown,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    entry_id: entryId,
    canonical_key: gapPath,
    entry_kind: 'crystallization',
    category: 'flavor',
    link: { kind: 'world_gap', gap_key: gapPath },
    target_path: gapPath,
    operation: 'set',
    previous_value: null,
    new_value: value,
    canon_basis: 'gap_crystallized',
    epistemic_status: 'confirmed_fact',
    relevance_reason: 'adversarial test',
    episode_id: EPISODE_ID,
    turn: 1,
    timestamp: NOW,
    ...overrides,
  };
}

function makeClock(overrides: Record<string, unknown> = {}): WorldClockState {
  return createWorldClockState({
    tick: 10,
    scene_stretch_turns: 12,
    elapsed_world_minutes: 100,
    world_time: '2026-12-25T12:00:00.000Z',
    knock_cooldown_turns: 0,
    external_events_queued: [
      {
        event_id: 'ext_medium',
        base_map_node_id: 'node_dinner',
        title: 'Dinner knock',
        summary: 'medium priority',
        min_stretch_turns: 4,
        min_world_minutes: 30,
        priority: 'medium',
      },
      {
        event_id: 'ext_high',
        base_map_node_id: 'node_anya',
        title: 'Urgent knock',
        summary: 'high priority',
        min_stretch_turns: 50,
        min_world_minutes: 5,
        priority: 'high',
      },
      {
        event_id: 'ext_low',
        base_map_node_id: 'node_declan',
        title: 'Low knock',
        summary: 'low priority',
        min_stretch_turns: 2,
        min_world_minutes: 1,
        priority: 'low',
      },
    ],
    ...overrides,
  } as Partial<WorldClockState>);
}

function makeCounters(
  signals: KernelSignalEvent[] = [],
  turnStart = 1,
  episodeId = EPISODE_ID,
): KernelLiveCounters {
  let c = createKernelLiveCounters({
    episode_id: episodeId,
    active_scene_id: SCENE_ID,
    turn_start: turnStart,
  });
  for (const signal of signals) c = recordKernelSignal(c, signal);
  return c;
}

function assertDeepFrozen(value: unknown): void {
  if (value === null || typeof value !== 'object') return;
  assert.ok(
    Object.isFrozen(value),
    `expected deeply frozen: ${JSON.stringify(value).slice(0, 80)}`,
  );
  if (Array.isArray(value)) {
    for (const item of value) assertDeepFrozen(item);
  } else {
    for (const key of Object.keys(value as Record<string, unknown>)) {
      assertDeepFrozen((value as Record<string, unknown>)[key]);
    }
  }
}

function snapshot(value: unknown): string {
  return JSON.stringify(value, Object.keys(value as Record<string, unknown>).sort());
}

describe('ac_4 (a) 3-tier episode sourcing priority & draft lock', () => {
  it('user tier beats lorebook and ai_draft; correct rejection count', () => {
    const res = resolveEpisodeSource({
      episode_number: 3,
      user_candidates: [makeCandidate('user', { title: 'User Chosen' })],
      lorebook_candidates: [makeCandidate('lorebook', { title: 'Lorebook' })],
      ai_draft_candidates: [makeCandidate('ai_draft', { title: 'Draft' })],
      lorebook_entry_count: 4,
      placed_character_count: 2,
    } as never);
    assert.strictEqual(res.tier_used, 'user');
    assert.strictEqual(res.blueprint.title, 'User Chosen');
    assert.strictEqual(res.blueprint.status, 'ready');
    assert.strictEqual(res.blueprint.source_tier, 'user');
    assert.strictEqual(res.rejected_lower_tier_count, 2);
    assert.strictEqual(res.blueprint.facts_not_orders, true);
    assert.deepStrictEqual(res.blueprint.linked_base_map_node_ids, ['node_anya', 'node_dinner']);
    assertDeepFrozen(res);
    assertDeepFrozen(res.blueprint);
  });

  it('lorebook beats ai_draft when no user candidate', () => {
    const res = resolveEpisodeSource({
      episode_number: 1,
      lorebook_candidates: [makeCandidate('lorebook')],
      ai_draft_candidates: [makeCandidate('ai_draft'), makeCandidate('ai_draft')],
    } as never);
    assert.strictEqual(res.tier_used, 'lorebook');
    assert.strictEqual(res.blueprint.status, 'ready');
    assert.strictEqual(res.rejected_lower_tier_count, 2);
  });

  it('ai_draft is always locked to draft status with zero rejections', () => {
    const res = resolveEpisodeSource({
      episode_number: 9,
      ai_draft_candidates: [makeCandidate('ai_draft', { title: 'AI Draft' })],
    } as never);
    assert.strictEqual(res.tier_used, 'ai_draft');
    assert.strictEqual(res.blueprint.status, 'draft');
    assert.strictEqual(res.rejected_lower_tier_count, 0);
    assert.strictEqual(res.blueprint.facts_not_orders, true);
  });

  it('no candidates throws', () => {
    assert.throws(() => resolveEpisodeSource({ episode_number: 1 } as never), WorldValidationError);
  });

  it('unknown candidate key is rejected end-to-end', () => {
    const bad = makeCandidate('user', { not_a_real_field: 'nope' });
    assert.throws(
      () => resolveEpisodeSource({ episode_number: 1, user_candidates: [bad] } as never),
      WorldValidationError,
    );
  });

  it('tier/bucket mismatch is a cross-field invariant failure', () => {
    const mis = makeCandidate('user');
    mis['source_tier'] = 'lorebook';
    const res = validateEpisodeSourceCandidate(mis, 'params.user_candidates[0]', 'user');
    assert.ok(!res.ok);
    assert.ok(res.issues.some((i) => i.code === 'CROSS_FIELD_INVARIANT'));
  });

  it('empty target_scene_ids is rejected', () => {
    const bad = makeCandidate('user', { target_scene_ids: [] });
    assert.throws(
      () => resolveEpisodeSource({ episode_number: 1, user_candidates: [bad] } as never),
      WorldValidationError,
    );
  });

  it('missing required candidate fields are rejected', () => {
    const incomplete = { ...makeCandidate('user') };
    delete (incomplete as Record<string, unknown>)['summary'];
    assert.throws(
      () => resolveEpisodeSource({ episode_number: 1, user_candidates: [incomplete] } as never),
      WorldValidationError,
    );
  });

  it('blueprint locks: schema_version, facts_not_orders, world_time_hint, ai_draft draft rule', () => {
    const res = resolveEpisodeSource({
      episode_number: 2,
      ai_draft_candidates: [makeCandidate('ai_draft')],
    } as never);
    assert.strictEqual(res.blueprint.schema_version, '1.0.0');
    assert.strictEqual(res.blueprint.world_time_hint, null);

    // missing facts_not_orders is the actual error:
    const bpWithoutFno = { ...res.blueprint };
    delete (bpWithoutFno as Record<string, unknown>).facts_not_orders;
    const brMissing = validateEpisodeBlueprint(bpWithoutFno);
    assert.ok(!brMissing.ok);
    assert.ok(brMissing.issues.some((i) => i.code === 'MISSING_FIELD'));

    const br2 = validateEpisodeBlueprint({
      ...makeCandidate('ai_draft'),
      status: 'ready',
      estimated_turns: 5,
      target_scene_ids: ['s'],
      linked_base_map_node_ids: [],
      schema_version: '1.0.0',
      source_tier: 'ai_draft',
      blueprint_id: 'bp',
      episode_id: 'ep',
      episode_number: 1,
      title: 't',
      summary: 's',
      soft_beats: ['b'],
      hook_facts: ['f'],
      world_time_hint: null,
      facts_not_orders: true,
    } as never);
    assert.ok(!br2.ok);
  });

  it('density sizing: formula, clamps, and explicit turn override', () => {
    const res = resolveEpisodeSource({
      episode_number: 1,
      user_candidates: [makeCandidate('user', { estimated_turns: 25 })],
      lorebook_entry_count: 10,
      placed_character_count: 3,
    } as never);
    assert.strictEqual(res.sizing.estimated_turns, 25);
    assert.strictEqual(res.sizing.lorebook_entry_count, 10);
    assert.strictEqual(res.sizing.placed_character_count, 3);
    assert.strictEqual(res.sizing.lorebook_density_score, 0.6667);
    assert.match(res.sizing.rationale, /Explicit candidate estimated_turns=25/);

    const autoCandidate = { ...makeCandidate('user') };
    delete (autoCandidate as Record<string, unknown>)['estimated_turns'];
    const auto = resolveEpisodeSource({
      episode_number: 1,
      user_candidates: [autoCandidate],
      lorebook_entry_count: 0,
      placed_character_count: 0,
    } as never);
    assert.strictEqual(auto.sizing.estimated_turns, 8);
    assert.strictEqual(auto.sizing.lorebook_density_score, 0);

    const autoCandidate2 = { ...makeCandidate('user') };
    delete (autoCandidate2 as Record<string, unknown>)['estimated_turns'];
    const huge = resolveEpisodeSource({
      episode_number: 1,
      user_candidates: [autoCandidate2],
      lorebook_entry_count: 1000,
      placed_character_count: 1000,
    } as never);
    assert.strictEqual(huge.sizing.estimated_turns, 40);
    assert.strictEqual(huge.sizing.lorebook_density_score, 1);
  });
});

describe('ac_4 (b) World Clock / Scene Stretch pacing & force_scene_cut:false', () => {
  const MODES: ZyloWorldClockMode[] = ['off', 'manual', 'hybrid_auto'];
  const GRAVITIES: ZyloGravity[] = ['freefall', 'balanced', 'deep_immersive'];

  it('force_scene_cut is false in every mode/gravity/advance combination', () => {
    for (const mode of MODES) {
      for (const gravity of GRAVITIES) {
        const manifest = makeManifest({ world_clock_mode: mode, gravity } as Record<string, unknown>);
        const clock = makeClock();
        const r = evaluateWorldClockKnock({ clock, manifest });
        assert.strictEqual(r.force_scene_cut, false, `${mode}/${gravity}`);
        assert.strictEqual(r.clock_mode, mode);
        assert.strictEqual(r.gravity, gravity);
        assert.strictEqual(typeof r.rationale, 'string');
        assertDeepFrozen(r.next_clock_state);
      }
    }
  });

  it('mode off: clock paused, all events held back', () => {
    const manifest = makeManifest({ world_clock_mode: 'off' } as Record<string, unknown>);
    const clock = makeClock();
    const r = evaluateWorldClockKnock({ clock, manifest });
    assert.strictEqual(r.world_clock_advanced, false);
    assert.deepStrictEqual(r.ready_events, []);
    assert.deepStrictEqual(r.waiting_events, clock.external_events_queued);
    assert.deepStrictEqual(r.next_clock_state, clock);
  });

  it('manual without manual_advance: nothing advances', () => {
    const manifest = makeManifest({ world_clock_mode: 'manual' } as Record<string, unknown>);
    const clock = makeClock();
    const r = evaluateWorldClockKnock({ clock, manifest });
    assert.strictEqual(r.world_clock_advanced, false);
    assert.deepStrictEqual(r.ready_events, []);
    assert.strictEqual(r.waiting_events.length, 3);
    assert.deepStrictEqual(r.next_clock_state, clock);
  });

  it('manual with manual_advance: evaluates knocks, advances tick by 1', () => {
    const manifest = makeManifest({ world_clock_mode: 'manual' } as Record<string, unknown>);
    const clock = makeClock();
    const r = evaluateWorldClockKnock({ clock, manifest, manual_advance: true });
    assert.strictEqual(r.world_clock_advanced, true);
    assert.strictEqual(r.next_clock_state.tick, 11);
    assert.deepStrictEqual(r.ready_events.map((e) => e.event_id), ['ext_medium', 'ext_low']);
    assert.deepStrictEqual(r.waiting_events.map((e) => e.event_id), ['ext_high']);
    assert.strictEqual(r.next_clock_state.scene_stretch_turns, 12);
  });

  it('hybrid_auto with no deltas holds; with deltas advances', () => {
    const manifest = makeManifest({ world_clock_mode: 'hybrid_auto' } as Record<string, unknown>);
    const clock = makeClock();
    const held = evaluateWorldClockKnock({ clock, manifest });
    assert.strictEqual(held.world_clock_advanced, false);
    assert.strictEqual(held.next_clock_state.tick, 10);

    const advanced = evaluateWorldClockKnock({ clock, manifest, turns_delta: 5, world_minutes_delta: 0 });
    assert.strictEqual(advanced.world_clock_advanced, true);
    assert.strictEqual(advanced.next_clock_state.tick, 11);
    assert.strictEqual(advanced.next_clock_state.scene_stretch_turns, 17);
    assert.deepStrictEqual(advanced.ready_events.map((e) => e.event_id), ['ext_medium', 'ext_low']);
    assert.deepStrictEqual(advanced.waiting_events.map((e) => e.event_id), ['ext_high']);
  });

  it('gravity multipliers stretch requirements (freefall slower, deep_immersive faster)', () => {
    const clock = makeClock();
    const freefall = evaluateWorldClockKnock({
      clock,
      manifest: makeManifest({ gravity: 'freefall', world_clock_mode: 'hybrid_auto' } as Record<string, unknown>),
      turns_delta: 5,
    });
    assert.deepStrictEqual(freefall.ready_events.map((e) => e.event_id), ['ext_medium', 'ext_low']);
    assert.deepStrictEqual(freefall.waiting_events.map((e) => e.event_id), ['ext_high']);

    const immersive = evaluateWorldClockKnock({
      clock,
      manifest: makeManifest({ gravity: 'deep_immersive', world_clock_mode: 'hybrid_auto' } as Record<string, unknown>),
      turns_delta: 5,
    });
    assert.deepStrictEqual(immersive.ready_events.map((e) => e.event_id), ['ext_medium', 'ext_low']);
    assert.deepStrictEqual(immersive.waiting_events.map((e) => e.event_id), ['ext_high']);
  });

  it('knock cooldown holds non-high events; high bypasses; cooldown counts down by td', () => {
    const clock = createWorldClockState({
      ...makeClock(),
      knock_cooldown_turns: 10,
    } as Record<string, unknown>);
    const manifest = makeManifest({ world_clock_mode: 'hybrid_auto' } as Record<string, unknown>);
    const r = evaluateWorldClockKnock({ clock, manifest, turns_delta: 3 });
    assert.strictEqual(r.next_clock_state.knock_cooldown_turns, 7);
    assert.deepStrictEqual(r.ready_events.map((e) => e.event_id), []);
    assert.deepStrictEqual(
      r.waiting_events.map((e) => e.event_id).sort(),
      ['ext_high', 'ext_low', 'ext_medium'],
    );

    const clock2 = createWorldClockState({
      ...makeClock(),
      knock_cooldown_turns: 10,
      external_events_queued: [
        {
          event_id: 'ext_high2',
          base_map_node_id: 'node_anya',
          title: 'Urgent',
          summary: 's',
          min_stretch_turns: 1,
          min_world_minutes: 1,
          priority: 'high',
        },
      ],
    } as Record<string, unknown>);
    const r2 = evaluateWorldClockKnock({ clock: clock2, manifest, turns_delta: 3 });
    assert.strictEqual(r2.next_clock_state.knock_cooldown_turns, 7);
    assert.deepStrictEqual(r2.ready_events.map((e) => e.event_id), ['ext_high2']);
    assert.deepStrictEqual(r2.waiting_events, []);
  });

  it('rejects unknown params, invalid manifest, and invalid clock', () => {
    assert.throws(
      () =>
        evaluateWorldClockKnock({ clock: makeClock(), manifest: makeManifest(), bogus: 1 } as never),
      WorldValidationError,
    );
    assert.throws(
      () =>
        evaluateWorldClockKnock({ clock: makeClock(), manifest: { schema_version: 'nope' } as never }),
      Error,
    );
    assert.throws(
      () =>
        evaluateWorldClockKnock({
          clock: { ...makeClock(), external_events_queued: 'nope' } as never,
          manifest: makeManifest(),
        }),
      WorldValidationError,
    );
  });
});

describe('ac_4 (c) Speed-1 kernel counters & micro-checkpoint triggers (ac_1 validateEvent compliance)', () => {
  it('turn_completed advances counters monotonically; explicit forward jump', () => {
    let c = makeCounters([{ kind: 'turn_completed' }, { kind: 'turn_completed' }], 1);
    assert.strictEqual(c.current_turn, 3);
    assert.strictEqual(c.turns_elapsed, 2);
    assert.strictEqual(c.turns_since_checkpoint, 2);
    assertDeepFrozen(c);

    c = recordKernelSignal(c, { kind: 'turn_completed', turn: 10 });
    assert.strictEqual(c.current_turn, 10);
    assert.strictEqual(c.turns_elapsed, 9);
    assert.strictEqual(c.turns_since_checkpoint, 9);
  });

  it('entity_mention accumulates mentions + energy; defaults and custom deltas', () => {
    let c = makeCounters([], 1);
    c = recordKernelSignal(c, { kind: 'entity_mention', entity_id: 'anya' });
    assert.strictEqual(c.mentions_by_entity['anya'], 1);
    assert.strictEqual(c.energy_by_entity['anya'], 1);
    assert.strictEqual(c.user_energy_budget, 1);

    c = recordKernelSignal(c, { kind: 'entity_mention', entity_id: 'anya', energy_delta: 2.5, count: 3 });
    assert.strictEqual(c.mentions_by_entity['anya'], 4);
    assert.strictEqual(c.energy_by_entity['anya'], 3.5);
    assert.strictEqual(c.user_energy_budget, 3.5);
  });

  it('emotion_shift adds 0.5 energy by default; per-entity and budget-only variants', () => {
    let c = makeCounters([], 1);
    c = recordKernelSignal(c, { kind: 'emotion_shift' });
    assert.strictEqual(c.emotion_shift_count, 1);
    assert.strictEqual(c.user_energy_budget, 0);
    assert.deepStrictEqual(c.energy_by_entity, {});

    c = recordKernelSignal(c, { kind: 'emotion_shift', entity_id: 'anya', energy_delta: 1.25 });
    assert.strictEqual(c.user_energy_budget, 1.25);
    assert.strictEqual(c.energy_by_entity['anya'], 1.25);
  });

  it('scene_change, rollback_undo, model_switch, quick_polish counters', () => {
    const c = makeCounters([
      { kind: 'scene_change', to_scene_id: 'scene_b' },
      { kind: 'scene_change', to_scene_id: 'scene_c' },
      { kind: 'rollback_undo', count: 2 },
      { kind: 'model_switch' },
      { kind: 'quick_polish', count: 4 },
    ]);
    assert.strictEqual(c.scene_change_count, 2);
    assert.strictEqual(c.active_scene_id, 'scene_c');
    assert.strictEqual(c.rollback_count, 2);
    assert.strictEqual(c.model_switch_count, 1);
    assert.strictEqual(c.quick_polish_count, 4);
  });

  it('crystallized_fact and working_note_ref are deduplicated', () => {
    const c = makeCounters([
      { kind: 'crystallized_fact', fact_ref: 'fact_a' },
      { kind: 'crystallized_fact', fact_ref: 'fact_a' },
      { kind: 'crystallized_fact', fact_ref: 'fact_b' },
      { kind: 'working_note_ref', note_ref: 'wn_1' },
      { kind: 'working_note_ref', note_ref: 'wn_1' },
    ]);
    assert.deepStrictEqual(c.crystallized_fact_refs, ['fact_a', 'fact_b']);
    assert.deepStrictEqual(c.pending_working_note_refs, ['wn_1']);
  });

  it('rejects unknown signal kind, forbidden entity keys, negative energy, unknown signal fields', () => {
    const base = makeCounters([], 1);
    assert.throws(() => recordKernelSignal(base, { kind: 'not_a_kind' } as never), WorldValidationError);
    assert.throws(
      () => recordKernelSignal(base, { kind: 'entity_mention', entity_id: '__proto__' }),
      WorldValidationError,
    );
    assert.throws(
      () => recordKernelSignal(base, { kind: 'entity_mention', entity_id: 'anya', energy_delta: -1 }),
      WorldValidationError,
    );
    assert.throws(
      () => recordKernelSignal(base, { kind: 'turn_completed', bogus_field: 1 } as never),
      WorldValidationError,
    );
    assert.throws(
      () => recordKernelSignal(base, { kind: 'energy_shift' as never, entity_id: 'anya' }),
      WorldValidationError,
    );
  });

  it('evaluateMicroCheckpoint: turns / energy / first_reached / off modes', () => {
    const c = makeCounters([{ kind: 'turn_completed', turn: 6 }], 1); // turns_since_checkpoint = 5

    const turnsMode = makeManifest({
      micro_checkpoint_trigger: { mode: 'turns', turn_interval: 5, energy_threshold: null },
    } as Record<string, unknown>);
    const d = evaluateMicroCheckpoint(c, turnsMode);
    assert.strictEqual(d.should_checkpoint, true);
    assert.strictEqual(d.trigger_mode, 'turns');
    assert.deepStrictEqual(d.triggers_fired, ['turns']);
    assert.strictEqual(d.reason, 'turn_interval');
    assert.strictEqual(d.turn_interval, 5);
    assert.strictEqual(d.energy_threshold, null);

    const below = evaluateMicroCheckpoint(makeCounters([{ kind: 'turn_completed', turn: 3 }], 1), turnsMode);
    assert.strictEqual(below.should_checkpoint, false);
    assert.strictEqual(below.reason, null);
    assert.deepStrictEqual(below.triggers_fired, []);

    const energyMode = makeManifest({
      micro_checkpoint_trigger: { mode: 'energy', turn_interval: null, energy_threshold: 10 },
    } as Record<string, unknown>);
    const eCtr = makeCounters([{ kind: 'entity_mention', entity_id: 'a', energy_delta: 10 }], 1);
    const de = evaluateMicroCheckpoint(eCtr, energyMode);
    assert.strictEqual(de.should_checkpoint, true);
    assert.strictEqual(de.reason, 'phase_shift');
    assert.deepStrictEqual(de.triggers_fired, ['energy']);

    const justBelow = evaluateMicroCheckpoint(
      makeCounters([{ kind: 'entity_mention', entity_id: 'a', energy_delta: 9.999999 }], 1),
      energyMode,
    );
    assert.strictEqual(justBelow.should_checkpoint, false);

    const firstMode = makeManifest({
      micro_checkpoint_trigger: { mode: 'first_reached', turn_interval: 5, energy_threshold: 10 },
    } as Record<string, unknown>);
    const both = evaluateMicroCheckpoint(
      makeCounters(
        [
          { kind: 'turn_completed', turn: 6 },
          { kind: 'entity_mention', entity_id: 'a', energy_delta: 10 },
        ],
        1,
      ),
      firstMode,
    );
    assert.strictEqual(both.should_checkpoint, true);
    assert.deepStrictEqual([...both.triggers_fired].sort(), ['energy', 'turns']);
    assert.strictEqual(both.reason, 'turn_interval');

    const offMode = makeManifest({
      micro_checkpoint_trigger: { mode: 'off', turn_interval: null, energy_threshold: null },
    } as Record<string, unknown>);
    const off = evaluateMicroCheckpoint(c, offMode);
    assert.strictEqual(off.should_checkpoint, false);
    assert.strictEqual(off.trigger_mode, 'off');
    assert.strictEqual(off.reason, null);
  });

  it('emitMicroCheckpoint emits an ac_1-validated micro_checkpoint event and resets counters', () => {
    const manifest = makeManifest({
      micro_checkpoint_trigger: { mode: 'turns', turn_interval: 3, energy_threshold: null },
    } as Record<string, unknown>);
    const counters = makeCounters([
      { kind: 'turn_completed', turn: 4 },
      { kind: 'entity_mention', entity_id: 'anya', energy_delta: 2 },
      { kind: 'crystallized_fact', fact_ref: 'fact_1' },
    ], 1);

    const result = emitMicroCheckpoint({
      counters,
      manifest,
      session_id: 'sess_adv_1',
      project_id: PROJECT_ID,
      event_id: 'evt_mc_1',
      checkpoint_id: 'ckpt_1',
      sequence: 1,
      timestamp: NOW,
      summary: 'mid-episode silent checkpoint',
      working_note_ref: 'wn_1',
      world_time: '2026-12-25T12:05:00.000Z',
    });

    const eventValidation = validateEvent(result.event);
    if (!eventValidation.ok) {
      throw new Error(`micro_checkpoint event must be ac_1 valid: ${JSON.stringify(eventValidation.issues)}`);
    }
    assert.ok(true);
    assert.strictEqual(result.event.type, 'micro_checkpoint');
    assert.strictEqual(result.event.source.layer, 'kernel');
    assert.strictEqual(result.event.payload.reason, 'turn_interval');
    assert.strictEqual(result.event.payload.silent, true);
    assert.strictEqual(result.event.payload.turn_start, 1);
    assert.strictEqual(result.event.payload.turn_end, 4);
    assert.strictEqual(result.event.payload.active_scene_id, SCENE_ID);
    assert.deepStrictEqual(result.event.payload.crystallized_fact_refs, ['fact_1']);
    assert.strictEqual(result.event.payload.working_note_ref, 'wn_1');
    assert.strictEqual(result.counters.last_checkpoint_turn, 4);
    assert.strictEqual(result.counters.turns_since_checkpoint, 0);
    assert.strictEqual(result.counters.user_energy_budget, 0);
    assert.strictEqual(result.counters.checkpoint_count, 1);
    assertDeepFrozen(result.counters);
    assertDeepFrozen(result.decision);
  });

  it('emitMicroCheckpoint with force_reason bypasses trigger; manual_save is audible', () => {
    const manifest = allOffManifest();
    const counters = makeCounters([], 1);
    const manual = emitMicroCheckpoint({
      counters,
      manifest,
      session_id: 's',
      project_id: PROJECT_ID,
      event_id: 'evt_2',
      checkpoint_id: 'ckpt_2',
      sequence: 2,
      timestamp: NOW,
      summary: 'manual save',
      force_reason: 'manual_save',
    });
    assert.strictEqual(manual.event.payload.reason, 'manual_save');
    assert.strictEqual(manual.event.payload.silent, false);
    assert.ok(validateEvent(manual.event).ok);

    const model = emitMicroCheckpoint({
      counters,
      manifest,
      session_id: 's',
      project_id: PROJECT_ID,
      event_id: 'evt_3',
      checkpoint_id: 'ckpt_3',
      sequence: 3,
      timestamp: NOW,
      summary: 'model switch checkpoint',
      force_reason: 'model_switch',
    });
    assert.strictEqual(model.event.payload.reason, 'model_switch');
    assert.strictEqual(model.event.payload.silent, true);
    assert.ok(validateEvent(model.event).ok);
  });

  it('emitMicroCheckpoint without a fired trigger and no force_reason throws', () => {
    const manifest = allOffManifest();
    const counters = makeCounters([], 1);
    assert.throws(
      () =>
        emitMicroCheckpoint({
          counters,
          manifest,
          session_id: 's',
          project_id: PROJECT_ID,
          event_id: 'evt_4',
          checkpoint_id: 'ckpt_4',
          sequence: 4,
          timestamp: NOW,
          summary: 'should not emit',
        }),
      WorldValidationError,
    );
  });

  it('emitMicroCheckpoint rejects unknown params and bad timestamps', () => {
    const manifest = allOffManifest();
    const counters = makeCounters([{ kind: 'turn_completed', turn: 2 }], 1);
    assert.throws(
      () =>
        emitMicroCheckpoint({
          counters,
          manifest,
          session_id: 's',
          project_id: PROJECT_ID,
          event_id: 'evt_5',
          checkpoint_id: 'ckpt_5',
          sequence: 5,
          timestamp: NOW,
          summary: 'x',
          extra_param: 1,
        } as never),
      WorldValidationError,
    );
    assert.throws(
      () =>
        emitMicroCheckpoint({
          counters,
          manifest,
          session_id: 's',
          project_id: PROJECT_ID,
          event_id: 'evt_6',
          checkpoint_id: 'ckpt_6',
          sequence: 6,
          timestamp: 'not-a-timestamp',
          summary: 'x',
          force_reason: 'manual_save',
        }),
      WorldValidationError,
    );
  });

  it('validateKernelLiveCounters enforces cross-field invariants and forbidden map keys', () => {
    const ok = validateKernelLiveCounters(makeCounters([], 1));
    assert.ok(ok.ok);

    const backwards = { ...makeCounters([], 5), current_turn: 1 };
    const br = validateKernelLiveCounters(backwards);
    assert.ok(!br.ok);
    assert.ok(br.issues.some((i) => i.code === 'CROSS_FIELD_INVARIANT'));

    const badMap = Object.create(null);
    badMap['__proto__'] = 'x';
    const badEnergy = { ...makeCounters([], 1), energy_by_entity: badMap };
    const be = validateKernelLiveCounters(badEnergy as never);
    assert.ok(!be.ok);
    assert.ok(be.issues.some((i) => i.code === 'FORBIDDEN_KEY'));
  });
});

describe('ac_4 (d) 7-key switchboard isolation, packet tamper verification, Smart Desk Packing', () => {
  const ANALYZER_KEYS = [
    'user_energy_map',
    'character_drift',
    'divergence_ripple',
    'working_note_triage',
    'hanging_threads',
    'secret_room_audit',
    'undo_friction_signal',
  ] as const;

  function closePacketManifest(switchboard: Record<string, boolean>): ZyloRulesetManifest {
    return makeManifest({ boundary_analysis: switchboard } as Record<string, unknown>);
  }

  function buildClosePacketFixture(
    switchboard: Record<string, boolean> = Object.fromEntries(ANALYZER_KEYS.map((k) => [k, true])) as Record<string, boolean>,
  ): ReturnType<typeof buildEpisodeClosePacket> {
    const baseMap = makeBaseMap();
    const blueprint = resolveEpisodeSource({
      episode_number: 1,
      user_candidates: [makeCandidate('user')],
    } as never).blueprint;
    const report = makeReport(baseMap, [
      overrideEntry('ov_anya', 'characters.anya.mood', 'sharp', { category: 'personal', energy_score: 0.9 }),
      overrideEntry('ov_dinner', 'events.anniversary_dinner.status', 'cancelled', {
        category: 'structural',
        entry_kind: 'ripple',
        link: { kind: 'base_map_node', node_id: 'node_dinner' },
      }),
    ]);
    const counters = makeCounters([
      { kind: 'turn_completed', turn: 7 },
      { kind: 'entity_mention', entity_id: 'characters.anya', energy_delta: 1 },
    ], 1, blueprint.episode_id);
    return buildEpisodeClosePacket({
      manifest: closePacketManifest(switchboard),
      baseMap,
      currentReport: report,
      counters,
      episode_blueprint: blueprint,
      session_id: 'sess_close_1',
      event_id: 'evt_close_1',
      sequence: 1,
      timestamp: NOW,
      summary: 'Episode 1 close',
      artifact_id: 'art_1',
      receipt_id: 'rcpt_1',
      character_sheets: [
        {
          character_id: 'anya',
          target_path: 'characters.anya',
          importance_weight: 1.2,
          baseline_traits: { mood: 'calm', trust: 50 },
        },
      ],
      upcoming_drafts: [blueprint],
      working_notes: [
        {
          note_id: 'wn_1',
          canonical_key: 'characters.anya.mood',
          target_path: 'characters.anya.mood',
          created_turn: 1,
          ttl_turns: 5,
          repeat_count: 3,
          category: 'personal',
          summary: 'repeat note',
        },
      ],
      hanging_threads: [
        { thread_id: 'th_1', summary: 'open thread', due_turn: 5, resolved: false },
      ],
      room_knowledge_claims: [
        {
          claim_id: 'ck_1',
          speaker_id: 'anya',
          secret_key: 'the_hidden_key',
          allowed_entity_ids: ['anya'],
          privacy_tag: 'secret',
          disclosed_in_scene_id: 'scene_opening',
        },
      ],
      salience_policy: { dormant_after_turns: 10, min_hot_energy: 0.7 },
    } as never);
  }

  it('all 7 analyzers enabled: all populated, packet verifies, hash binds content', () => {
    const packet = buildClosePacketFixture();
    for (const key of ANALYZER_KEYS) {
      assert.strictEqual(packet.switchboard[key], true);
      assert.ok(packet.analyzers[key] !== null, `${key} analyzer should be populated`);
    }
    assert.ok(verifyEpisodeClosePacket(packet), 'valid close packet must verify');
    const stripped = { ...packet };
    delete (stripped as Record<string, unknown>).integrity_hash;
    assert.strictEqual(
      canonicalPacketHash(stripped as unknown as Record<string, unknown>),
      packet.integrity_hash,
      'integrity_hash must be the canonical hash of the rest',
    );
    const eventValidation = validateEvent(packet.episode_closed_event);
    if (!eventValidation.ok) {
      throw new Error(`episode_closed event must be ac_1 valid: ${JSON.stringify(eventValidation.issues)}`);
    }
    assert.strictEqual(packet.episode_closed_event.payload.divergence_count, 2);
    assertDeepFrozen(packet);
  });

  it('switchboard isolation: each key off => only that analyzer null, others populated, verifies', () => {
    for (const key of ANALYZER_KEYS) {
      const switchboard = Object.fromEntries(
        ANALYZER_KEYS.map((k) => [k, k !== key]),
      ) as Record<string, boolean>;
      const packet = buildClosePacketFixture(switchboard);
      assert.strictEqual(packet.analyzers[key], null, `${key} must be null when disabled`);
      for (const other of ANALYZER_KEYS) {
        if (other === key) continue;
        assert.ok(packet.analyzers[other] !== null, `${other} must stay populated when ${key} is off`);
      }
      assert.ok(verifyEpisodeClosePacket(packet), `packet with ${key} disabled must verify`);
    }
  });

  it('all 7 disabled: all analyzers null, packet still verifies', () => {
    const switchboard = Object.fromEntries(ANALYZER_KEYS.map((k) => [k, false])) as Record<string, boolean>;
    const packet = buildClosePacketFixture(switchboard);
    for (const key of ANALYZER_KEYS) assert.strictEqual(packet.analyzers[key], null);
    assert.ok(verifyEpisodeClosePacket(packet));
  });

  it('tamper detection: field flip, extra key, missing hash, bad hash all fail', () => {
    const base = buildClosePacketFixture();

    const tamperedSummary = JSON.parse(JSON.stringify(base)) as unknown as Record<string, unknown>;
    tamperedSummary.analyzers = {
      ...((base as unknown as Record<string, unknown>).analyzers as Record<string, unknown>),
      user_energy_map: {
        ...(((base as unknown as Record<string, unknown>).analyzers as Record<string, unknown>).user_energy_map as Record<string, unknown>),
        total_energy: 999,
      },
    };
    assert.strictEqual(verifyEpisodeClosePacket(tamperedSummary), false, 'analyzer content tamper must fail');

    const extraKey = JSON.parse(JSON.stringify(base)) as unknown as Record<string, unknown>;
    extraKey.extra_field = 'injected';
    assert.strictEqual(verifyEpisodeClosePacket(extraKey), false, 'extra top-level key must fail');

    const missingHash = JSON.parse(JSON.stringify(base)) as unknown as Record<string, unknown>;
    delete missingHash.integrity_hash;
    assert.strictEqual(verifyEpisodeClosePacket(missingHash), false, 'missing integrity_hash must fail');

    const badHash = JSON.parse(JSON.stringify(base)) as unknown as Record<string, unknown>;
    badHash.integrity_hash = 'sha256:0000000000000000000000000000000000000000000000000000000000000000';
    assert.strictEqual(verifyEpisodeClosePacket(badHash), false, 'forged hash must fail');

    const resealed = JSON.parse(JSON.stringify(tamperedSummary));
    (resealed as unknown as Record<string, unknown>).integrity_hash = canonicalPacketHash(resealed as unknown as Record<string, unknown>);
    assert.strictEqual(verifyEpisodeClosePacket(resealed), true, 're-sealed packet must verify again');
  });

  it('switchboard/analyzer shape tamper: non-boolean switchboard, missing switchboard key, enabled-with-null analyzer', () => {
    const base = buildClosePacketFixture();

    const nonBoolean = JSON.parse(JSON.stringify(base)) as unknown as Record<string, unknown>;
    (nonBoolean.switchboard as Record<string, unknown>).user_energy_map = 'yes';
    assert.strictEqual(verifyEpisodeClosePacket(nonBoolean), false);

    const missingSwKey = JSON.parse(JSON.stringify(base)) as unknown as Record<string, unknown>;
    delete (missingSwKey.switchboard as Record<string, unknown>).hanging_threads;
    assert.strictEqual(verifyEpisodeClosePacket(missingSwKey), false);

    const missingAnKey = JSON.parse(JSON.stringify(base)) as unknown as Record<string, unknown>;
    delete (missingAnKey.analyzers as Record<string, unknown>).secret_room_audit;
    assert.strictEqual(verifyEpisodeClosePacket(missingAnKey), false);
  });

  it('episode_closed event tamper invalidates packet', () => {
    const base = buildClosePacketFixture();
    const tampered = JSON.parse(JSON.stringify(base)) as unknown as Record<string, unknown>;
    tampered.episode_closed_event = {
      ...(((base as unknown as Record<string, unknown>).episode_closed_event as Record<string, unknown>) as Record<string, unknown>),
      payload: {
        ...((((base as unknown as Record<string, unknown>).episode_closed_event as Record<string, unknown>) as Record<string, unknown>)
          .payload as Record<string, unknown>),
        divergence_count: 99,
      },
    };
    assert.strictEqual(verifyEpisodeClosePacket(tampered), false);
  });

  it('verifyEpisodeOpenBriefing: valid briefing verifies; tamper and invalid blueprint fail', () => {
    const baseMap = makeBaseMap();
    const report = makeReport(baseMap, [overrideEntry('ov_1', 'characters.anya.mood', 'sharp')]);
    const blueprint = resolveEpisodeSource({
      episode_number: 1,
      user_candidates: [makeCandidate('user')],
    } as never).blueprint;
    const clock = makeClock();
    const briefing = buildEpisodeOpenBriefing({
      manifest: makeManifest(),
      baseMap,
      currentReport: report,
      active_blueprint: blueprint,
      active_scene_id: SCENE_ID,
      active_npc_node_ids: ['node_anya'],
      current_turn: 7,
      clock,
      generated_at: NOW,
      npc_secrets: { anya: ['secret_1'] },
      entity_energy: { characters_anya: 0.8 },
      hanging_threads: [{ thread_id: 'th_1', summary: 's', due_turn: 7, resolved: false }],
      upcoming_drafts: [blueprint],
      salience_policy: { dormant_after_turns: 10 },
      world_clock_turns_delta: 3,
      manual_clock_advance: true,
    } as never);
    assert.ok(verifyEpisodeOpenBriefing(briefing), 'valid open briefing must verify');
    assert.strictEqual(briefing.knock_check.force_scene_cut, false);

    const tampered = JSON.parse(JSON.stringify(briefing)) as unknown as Record<string, unknown>;
    (tampered.smart_desk as Record<string, unknown>).cold_entry_count_excluded = -1;
    assert.strictEqual(verifyEpisodeOpenBriefing(tampered), false);

    const noHash = JSON.parse(JSON.stringify(briefing)) as unknown as Record<string, unknown>;
    delete noHash.integrity_hash;
    assert.strictEqual(verifyEpisodeOpenBriefing(noHash), false);

    const badBp = JSON.parse(JSON.stringify(briefing)) as unknown as Record<string, unknown>;
    badBp.active_blueprint = {
      ...blueprint,
      status: 'ready',
      source_tier: 'ai_draft',
    } as never;
    assert.strictEqual(verifyEpisodeOpenBriefing(badBp), false);
  });

  it('Smart Desk Packing: cold entries excluded, hot kept, NPC scoping, due threads, knock false', () => {
    const baseMap = makeBaseMap();
    const report = makeReport(baseMap, [
      overrideEntry('ov_hot_anya', 'characters.anya.mood', 'sharp', { category: 'personal', energy_score: 0.9, turn: 5 }),
      overrideEntry('ov_hot_dinner', 'events.anniversary_dinner.status', 'cancelled', {
        category: 'structural',
        entry_kind: 'ripple',
        link: { kind: 'base_map_node', node_id: 'node_dinner' },
        turn: 6,
      }),
      overrideEntry('ov_cold_declan', 'characters.declan.mood', 'cheerful', { category: 'flavor', energy_score: 0.1, turn: 1 }, 'node_declan'),
    ]);
    const current_turn = 12;
    const linkedDraft = { ...blueprintDraft(), episode_id: 'draft_linked', status: 'draft', linked_base_map_node_ids: ['node_dinner'] } as never;
    const orphanDraft = { ...blueprintDraft(), episode_id: 'draft_orphan', status: 'draft', linked_base_map_node_ids: ['node_ghost'] } as never;
    const briefing = buildEpisodeOpenBriefing({
      manifest: makeManifest(),
      baseMap,
      currentReport: report,
      active_blueprint: resolveEpisodeSource({
        episode_number: 1,
        user_candidates: [makeCandidate('user')],
      } as never).blueprint,
      active_scene_id: SCENE_ID,
      active_npc_node_ids: ['node_anya', 'node_missing', 'node_declan'],
      current_turn,
      clock: makeClock(),
      generated_at: NOW,
      entity_energy: { characters_anya: 0.8, characters_declan: 0.1 },
      hanging_threads: [
        { thread_id: 'due_1', summary: 'due', due_turn: 5, resolved: false },
        { thread_id: 'open_1', summary: 'open', due_turn: 99, resolved: false },
        { thread_id: 'done_1', summary: 'done', due_turn: 1, resolved: true },
      ],
      upcoming_drafts: [linkedDraft, orphanDraft],
    } as never);

    const desk = briefing.smart_desk;
    const hotPaths = [...desk.hot_entries.map((e) => e.target_path)].sort();
    assert.deepStrictEqual(hotPaths, ['characters.anya.mood', 'events.anniversary_dinner.status']);
    assert.strictEqual(desk.cold_entry_count_excluded, 1);
    assert.deepStrictEqual(desk.high_energy_entities, ['characters_anya']);
    assert.deepStrictEqual(desk.due_hanging_threads.map((t) => t.thread_id), ['due_1']);
    assert.strictEqual(desk.active_npcs.length, 2);
    assert.deepStrictEqual(desk.active_npcs.map((n) => n.character_id).sort(), ['node_anya', 'node_declan']);
    assert.ok(desk.active_npcs.every((n) => n.effective_data !== null));
    assert.strictEqual(briefing.knock_check.force_scene_cut, false);
    assert.strictEqual(briefing.refreshed_drafts.length, 2);
    assert.deepStrictEqual(briefing.refreshed_drafts.map((d) => d.episode_id).sort(), ['draft_linked', 'draft_orphan']);
    assert.ok(briefing.refreshed_drafts.every((d) => d.facts_not_orders === true));
    assert.deepStrictEqual(briefing.refreshed_drafts.find((d) => d.episode_id === 'draft_linked')!.affected_by_ripple_entry_ids, ['ov_hot_dinner']);
    assert.deepStrictEqual(briefing.refreshed_drafts.find((d) => d.episode_id === 'draft_orphan')!.affected_by_ripple_entry_ids, []);
  });

  function blueprintDraft(): EpisodeBlueprint {
    return resolveEpisodeSource({
      episode_number: 1,
      user_candidates: [makeCandidate('user')],
    } as never).blueprint;
  }
});

describe('ac_4 (e) Salience decay, cold archiving, superseding chains & What-If fork integrity', () => {
  it('hot/cold tiering: pinned, structural, energy, recency stay hot; dormant low-energy goes cold', () => {
    const baseMap = makeBaseMap();
    const report = makeReport(baseMap, [
      crystallizationEntry('e_pinned', 'items.locket', 'worn', { category: 'flavor', energy_score: 0, turn: 1 }),
      overrideEntry('e_struct', 'characters.anya.mood', 'sharp', { category: 'structural', energy_score: 0, turn: 1 }),
      overrideEntry('e_energy', 'characters.declan.mood', 'furious', { category: 'personal', energy_score: 0.95, turn: 1 }, 'node_declan'),
      overrideEntry('e_recent', 'events.anniversary_dinner.venue', 'dockside', { category: 'personal', energy_score: 0.1, turn: 12 }, 'node_dinner'),
      crystallizationEntry('e_cold', 'world.weather', 'rain', { category: 'flavor', energy_score: 0.1, turn: 1 }),
    ]);
    const partition = evaluateSalienceTiering({
      baseMap,
      currentReport: report,
      current_turn: 21,
      entity_energy: { items_locket: 0.9 },
      policy: { dormant_after_turns: 10, min_hot_energy: 0.7, pinned_entry_ids: ['e_pinned'] },
    } as never);

    assert.deepStrictEqual([...partition.hot_entry_ids].sort(), ['e_energy', 'e_pinned', 'e_recent', 'e_struct']);
    assert.deepStrictEqual(partition.cold_entry_ids, ['e_cold']);
    assert.strictEqual(partition.preserved_in_storage, true);
    assert.strictEqual(partition.current_report_mutated, false);

    const coldAssessment = partition.assessments.find((a) => a.entry_id === 'e_cold')!;
    assert.strictEqual(coldAssessment.tier, 'cold');
    assert.ok(coldAssessment.reasons.some((r) => r.startsWith('dormant_untouched')));

    assert.deepStrictEqual(report.entries.length, 5);
    assert.deepStrictEqual(
      report.entries.map((e) => ({ id: e.entry_id, path: e.target_path })).sort((a, b) => a.id.localeCompare(b.id)),
      [
        { id: 'e_cold', path: 'world.weather' },
        { id: 'e_energy', path: 'characters.declan.mood' },
        { id: 'e_pinned', path: 'items.locket' },
        { id: 'e_recent', path: 'events.anniversary_dinner.venue' },
        { id: 'e_struct', path: 'characters.anya.mood' },
      ],
    );
  });

  it('non-frozen Base Map is rejected by salience tiering', () => {
    const unfrozen = createCurrentReport(makeBaseMap());
    assert.throws(
      () =>
        evaluateSalienceTiering({
          baseMap: { ...makeBaseMap(), nodes: { ...makeBaseMap().nodes } } as never,
          currentReport: unfrozen,
          current_turn: 5,
        }),
      WorldValidationError,
    );
  });

  it('deep superseding chain preserved through cold archiving (filterHotCurrentReport)', () => {
    const baseMap = makeBaseMap();
    const report = makeReport(baseMap, [
      overrideEntry('chain_1', 'characters.anya.mood', 'calm', { turn: 1 }),
      overrideEntry('chain_2', 'characters.anya.mood', 'tense', { turn: 2, supersedes_entry_id: 'chain_1' }),
      overrideEntry('chain_3', 'characters.anya.mood', 'sharp', {
        category: 'personal',
        energy_score: 0.9,
        turn: 3,
        supersedes_entry_id: 'chain_2',
      }),
      crystallizationEntry('orphan', 'items.coin', 'missing', { category: 'flavor', energy_score: 0.05, turn: 1 }),
    ]);
    const partition = evaluateSalienceTiering({
      baseMap,
      currentReport: report,
      current_turn: 20,
    } as never);
    assert.ok(partition.hot_entry_ids.includes('chain_3'));
    assert.ok(partition.cold_entry_ids.includes('chain_2'));
    assert.ok(partition.cold_entry_ids.includes('chain_1'));
    assert.ok(partition.cold_entry_ids.includes('orphan'));

    const hotView = filterHotCurrentReport(baseMap, report, partition);
    const viewPaths = hotView.entries.map((e) => ({ id: e.entry_id, path: e.target_path })).sort();
    assert.deepStrictEqual(viewPaths, [
      { id: 'chain_1', path: 'characters.anya.mood' },
      { id: 'chain_2', path: 'characters.anya.mood' },
      { id: 'chain_3', path: 'characters.anya.mood' },
    ]);
    assert.strictEqual(hotView.entries.length, 3);
    assert.strictEqual(hotView.base_map_id, report.base_map_id);
    assert.strictEqual(hotView.base_map_version, report.base_map_version);
  });

  it('What-If fork leaves parent Base Map v1 and Current Report untouched', () => {
    const baseMap = makeBaseMap();
    const baseSnapshot = snapshot(baseMap);
    const report = makeReport(baseMap, [
      overrideEntry('ov_1', 'characters.anya.mood', 'sharp', { turn: 1 }),
      overrideEntry('ov_2', 'events.anniversary_dinner.status', 'cancelled', {
        entry_kind: 'ripple',
        link: { kind: 'base_map_node', node_id: 'node_dinner' },
        turn: 2,
      }),
      crystallizationEntry('crys_1', 'world.custom.ritual', { performed: true }, { turn: 3 }),
    ]);
    const reportSnapshot = snapshot(report);

    const fork = forkWhatIfTimeline({
      fork_id: 'fork_what_if_1',
      baseMap,
      currentReport: report,
      selector: { upToTurn: 2 },
      forked_at: NOW,
    } as never);

    assert.strictEqual(snapshot(baseMap), baseSnapshot, 'parent Base Map v1 must be unchanged');
    assert.strictEqual(snapshot(report), reportSnapshot, 'parent Current Report must be unchanged');
    assert.ok(Object.isFrozen(baseMap));
    assert.deepStrictEqual(fork.parent_base_map_id, 'bmap_adv_v1');
    assert.deepStrictEqual(fork.parent_base_map_version, 1);
    assert.deepStrictEqual(fork.fork_id, 'fork_what_if_1');
    assert.strictEqual(fork.report.entries.length, 2);
    assert.deepStrictEqual(fork.report.entries.map((e) => e.entry_id), ['ov_1', 'ov_2']);
    assert.ok(Object.isFrozen(fork.base_map));
    assert.ok(Object.isFrozen(fork.base_map.nodes.node_anya!));
    assert.ok(Object.isFrozen(fork.effective_state));
    assert.strictEqual(fork.effective_state.divergence_count, 2);

    const fork2 = forkWhatIfTimeline({
      fork_id: 'fork_what_if_2',
      baseMap: fork.base_map,
      currentReport: fork.report,
      selector: { upToIndex: 0 },
      forked_at: NOW,
    } as never);
    assert.strictEqual(fork2.report.entries.length, 1);
    assert.strictEqual(fork2.parent_base_map_id, 'bmap_adv_v1');
  });

  it('fork selectors: upToEntryId / upToIndex / upToTurn; invalid selectors throw', () => {
    const baseMap = makeBaseMap();
    const report = makeReport(baseMap, [
      overrideEntry('e_a', 'characters.anya.a.x', 1, { turn: 1 }),
      overrideEntry('e_b', 'characters.anya.b.y', 2, { turn: 2 }),
    ]);

    const byId = forkWhatIfTimeline({
      fork_id: 'f1', baseMap, currentReport: report, selector: { upToEntryId: 'e_b' }, forked_at: NOW,
    } as never);
    assert.strictEqual(byId.report.entries.length, 2);

    const byIndex = forkWhatIfTimeline({
      fork_id: 'f2', baseMap, currentReport: report, selector: { upToIndex: 0 }, forked_at: NOW,
    } as never);
    assert.strictEqual(byIndex.report.entries.length, 1);

    const empty = forkWhatIfTimeline({
      fork_id: 'f3', baseMap, currentReport: report, selector: { upToIndex: -1 }, forked_at: NOW,
    } as never);
    assert.strictEqual(empty.report.entries.length, 0);

    assert.throws(
      () =>
        forkWhatIfTimeline({
          fork_id: 'fx', baseMap, currentReport: report, selector: { upToEntryId: 'nonexistent' }, forked_at: NOW,
        } as never),
      WorldValidationError,
    );
    assert.throws(
      () =>
        forkWhatIfTimeline({
          fork_id: 'fy', baseMap, currentReport: report, selector: { upToIndex: 99 }, forked_at: NOW,
        } as never),
      WorldValidationError,
    );
    assert.throws(
      () =>
        forkWhatIfTimeline({
          fork_id: 'fz', baseMap, currentReport: report, selector: { upToEntryId: 'e_a', upToTurn: 1 }, forked_at: NOW,
        } as never),
      WorldValidationError,
    );
    assert.throws(
      () =>
        forkWhatIfTimeline({
          fork_id: 'fw', baseMap, currentReport: report, selector: { bogus: 1 }, forked_at: NOW,
        } as never),
      WorldValidationError,
    );
  });
});

describe('ac_4 (f) promoteToBaseMap: Base Map v1 immutability & multi-level gap folding', () => {
  function promotionFixture(): { baseMap: BaseMap; report: CurrentReport } {
    const baseMap = makeBaseMap();
    const report = makeReport(baseMap, [
      overrideEntry('ov_mood', 'characters.anya.mood', 'sharp', { category: 'personal', turn: 1 }),
      overrideEntry('ov_dinner', 'events.anniversary_dinner.status', 'cancelled', {
        category: 'structural',
        entry_kind: 'ripple',
        link: { kind: 'base_map_node', node_id: 'node_dinner' },
        turn: 2,
      }),
      crystallizationEntry('crys_weather', 'weather.current.temp', 42, { category: 'structural', turn: 3 }),
      crystallizationEntry('crys_ritual', 'world.custom.ritual', { performed: true }, { category: 'flavor', turn: 4 }),
      crystallizationEntry('crys_hair', 'npc.kael.hair', 'crimson', { turn: 5 }),
      crystallizationEntry('crys_deep', 'a.b.c.d', 'deep', { turn: 6 }),
      crystallizationEntry('crys_deep2', 'a.b.c.e', 'deeper', { turn: 7 }),
    ]);
    return { baseMap, report };
  }

  it('promotion bakes EffectiveWorldState into immutable Base Map v2, zeroes overlay, v1 untouched', () => {
    const { baseMap, report } = promotionFixture();
    const before = snapshot(baseMap);

    const result = promoteToBaseMap({
      baseMap,
      currentReport: report,
      promoted_at: NOW,
    } as never);

    assert.strictEqual(result.previous_base_map_id, 'bmap_adv_v1');
    assert.strictEqual(result.previous_base_map_version, 1);
    assert.strictEqual(result.promoted_base_map.version, 2);
    assert.match(result.promoted_base_map.base_map_id, /^bmap_adv_v1_v2$/);
    assert.strictEqual(result.promoted_base_map.project_id, PROJECT_ID);
    assert.strictEqual(result.promoted_from_entry_count, report.entries.length);

    assert.strictEqual(result.fresh_report.entries.length, 0);
    assert.strictEqual(result.fresh_report.base_map_id, result.promoted_base_map.base_map_id);
    assert.strictEqual(result.fresh_report.base_map_version, 2);

    const bakedAnya = result.promoted_base_map.nodes.node_anya!.data;
    assert.deepStrictEqual(bakedAnya, { mood: 'sharp', trust: 50 });
    const bakedDinner = result.promoted_base_map.nodes.node_dinner!.data;
    assert.deepStrictEqual(bakedDinner, { venue: 'harbor_bistro', status: 'cancelled' });

    assert.ok(Object.isFrozen(result.promoted_base_map));
    assert.ok(Object.isFrozen(result.fresh_report));
    assert.ok(Object.isFrozen(result.effective_state));
    assert.strictEqual(snapshot(baseMap), before, 'Base Map v1 must be byte-identical after promotion');
    assert.ok(Object.isFrozen(baseMap.nodes.node_anya!.data));
    assert.deepStrictEqual(baseMap.nodes.node_anya!.data, { mood: 'calm', trust: 50 });
    assert.deepStrictEqual(baseMap.nodes.node_dinner!.data, { venue: 'harbor_bistro', status: 'scheduled' });
  });

  it('crystallized world_gap gaps fold into gap_ nodes; multi-level and order-independent', () => {
    const baseMap = makeBaseMap();
    const reportA = makeReport(baseMap, [
      crystallizationEntry('g1', 'weather.current.temp', 42, { turn: 1 }),
      crystallizationEntry('g2', 'weather.current.humidity', 0.8, { turn: 2 }),
      crystallizationEntry('g3', 'world.custom.ritual', { performed: true }, { turn: 3 }),
      crystallizationEntry('g4', 'npc.kael.hair', 'crimson', { turn: 4 }),
      crystallizationEntry('g5', 'a.b.c.d', 'deep', { turn: 5 }),
      crystallizationEntry('g6', 'a.b.c.e', 'deeper', { turn: 6 }),
    ]);
    const reportB = makeReport(baseMap, [
      crystallizationEntry('g6', 'a.b.c.e', 'deeper', { turn: 6 }),
      crystallizationEntry('g5', 'a.b.c.d', 'deep', { turn: 5 }),
      crystallizationEntry('g4', 'npc.kael.hair', 'crimson', { turn: 4 }),
      crystallizationEntry('g3', 'world.custom.ritual', { performed: true }, { turn: 3 }),
      crystallizationEntry('g2', 'weather.current.humidity', 0.8, { turn: 2 }),
      crystallizationEntry('g1', 'weather.current.temp', 42, { turn: 1 }),
    ]);

    const promA = promoteToBaseMap({ baseMap, currentReport: reportA, promoted_at: NOW } as never);
    const promB = promoteToBaseMap({ baseMap, currentReport: reportB, promoted_at: NOW } as never);

    assert.deepStrictEqual(promA.promoted_base_map.nodes, promB.promoted_base_map.nodes);

    const nodes = promA.promoted_base_map.nodes;
    const abc = nodes['gap_a_b_c'];
    assert.ok(abc, 'expected folded gap node gap_a_b_c');
    assert.deepStrictEqual(abc.data, { d: 'deep', e: 'deeper' });
    assert.strictEqual(abc.target_path, 'a.b.c');
    assert.strictEqual(abc.kind, 'world_fact');

    const weather = nodes['gap_weather_current'];
    assert.ok(weather);
    assert.deepStrictEqual(weather.data, { temp: 42, humidity: 0.8 });
    assert.strictEqual(weather.target_path, 'weather.current');
    assert.strictEqual(weather.structural, false);

    const custom = nodes['gap_world_custom'];
    assert.ok(custom);
    assert.deepStrictEqual(custom.data, { ritual: { performed: true } });

    const kael = nodes['gap_npc_kael'];
    assert.ok(kael);
    assert.deepStrictEqual(kael.data, { hair: 'crimson' });

    assert.strictEqual(nodes.node_anya!.target_path, 'characters.anya');
    assert.strictEqual(promA.promoted_base_map.nodes.node_anya!.node_id, 'node_anya');
  });

  it('gap node id collision with existing base map node gets _x suffix', () => {
    const baseMap = createBaseMap({
      schema_version: '1.0.0',
      base_map_id: 'bmap_collide_v1',
      project_id: PROJECT_ID,
      version: 1,
      title: 'Collide v1',
      created_at: NOW,
      nodes: {
        gap_weather: {
          node_id: 'gap_weather',
          kind: 'world_fact',
          target_path: 'gap_weather',
          title: 'Existing gap node',
          structural: false,
          data: { kept: true },
        },
      },
    });
    const report = makeReport(baseMap, [crystallizationEntry('g1', 'weather.temp', 1, { turn: 1 })]);
    const result = promoteToBaseMap({ baseMap, currentReport: report, promoted_at: NOW } as never);
    const ids = Object.keys(result.promoted_base_map.nodes);
    assert.ok(ids.includes('gap_weather'));
    assert.ok(ids.some((id) => id.startsWith('gap_weather_x')), `expected collision suffixed id in ${ids.join(',')}`);
  });

  it('promotion rejects invalid inputs; double promotion keeps v1 and v2 intact', () => {
    const { baseMap, report } = promotionFixture();
    const beforeV1 = snapshot(baseMap);

    assert.throws(
      () =>
        promoteToBaseMap({
          baseMap: { ...baseMap } as never,
          currentReport: report,
          promoted_at: NOW,
        }),
      WorldValidationError,
    );
    assert.throws(
      () =>
        promoteToBaseMap({
          baseMap,
          currentReport: { ...report, entries: 'nope' } as never,
          promoted_at: NOW,
        }),
      WorldValidationError,
    );
    assert.throws(
      () =>
        promoteToBaseMap({ baseMap, currentReport: report, promoted_at: 'not-a-timestamp' } as never),
      WorldValidationError,
    );
    assert.throws(
      () =>
        promoteToBaseMap({
          baseMap,
          currentReport: report,
          promoted_at: NOW,
          unknown_param: 1,
        } as never),
      WorldValidationError,
    );

    const first = promoteToBaseMap({ baseMap, currentReport: report, promoted_at: NOW } as never);
    const beforeV2 = snapshot(first.promoted_base_map);
    const second = promoteToBaseMap({
      baseMap: first.promoted_base_map,
      currentReport: first.fresh_report,
      promoted_at: '2026-12-25T13:00:00.000Z',
      new_base_map_id: 'bmap_adv_v1_v3_custom',
    } as never);
    assert.strictEqual(second.promoted_base_map.version, 3);
    assert.strictEqual(second.previous_base_map_id, 'bmap_adv_v1_v2');
    assert.strictEqual(snapshot(baseMap), beforeV1, 'v1 still pristine after double promotion');
    assert.strictEqual(snapshot(first.promoted_base_map), beforeV2, 'v2 still pristine after being promoted from');
  });
});

describe('ac_4 (g) Scope hygiene: zero runtime deps, zero node: imports in zylo/src/, no root PCM src imports', () => {
  it('zylo/package.json has no runtime dependencies', () => {
    const pkgPath = path.join(ZYLO_DIR, 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    const deps = pkg.dependencies ?? {};
    assert.deepStrictEqual(Object.keys(deps), [], 'dependencies must be empty (zero runtime deps)');
    assert.ok(pkg.devDependencies.typescript);
    assert.ok(pkg.devDependencies['@types/node']);
  });

  it('zylo/src has zero node: imports and zero imports from root PCM src/', () => {
    const srcDir = path.join(ZYLO_DIR, 'src');
    const nodeImportRe = /from\s+['"]node:/;
    const pcmSrcRe = /from\s+['"](\.\.\/)+src\//;
    const absSrcRe = /from\s+['"]\/src\//;

    const files: string[] = [];
    function walk(dir: string): void {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith('.ts')) files.push(full);
      }
    }
    walk(srcDir);
    assert.ok(files.length > 0, 'zylo/src must contain TypeScript sources');

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      assert.ok(!nodeImportRe.test(content), `${path.relative(srcDir, file)} imports node: runtime`);
      assert.ok(!pcmSrcRe.test(content), `${path.relative(srcDir, file)} imports root PCM src/`);
      assert.ok(!absSrcRe.test(content), `${path.relative(srcDir, file)} imports absolute /src`);
    }
  });

  it('zylo/src/episodes imports only from zylo-internal layers (events/manifest/world/pcm)', () => {
    const epDir = path.join(ZYLO_DIR, 'src', 'episodes');
    for (const file of fs.readdirSync(epDir)) {
      if (!file.endsWith('.ts')) continue;
      const content = fs.readFileSync(path.join(epDir, file), 'utf8');
      const imports = content.match(/from\s+['"]([^'"]+)['"]/g) ?? [];
      for (const imp of imports) {
        const spec = imp.replace(/from\s+['"]([^'"]+)['"]/, '$1');
        assert.ok(
          spec.startsWith('../events') ||
            spec.startsWith('../manifest') ||
            spec.startsWith('../pcm') ||
            spec.startsWith('../world') ||
            spec.startsWith('./'),
          `${file} has unexpected import: ${spec}`,
        );
      }
    }
  });
});
