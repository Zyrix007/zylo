import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  HttpMcpPcmStore,
  InMemoryPcmStore,
  PcmStoreError,
  RULESET_PRESETS,
  WorldValidationError,
  ZYLO_OVERLAY_RECORD_TAG,
  appendOverlayEntry,
  commitOverlayEntry,
  createBaseMap,
  createCurrentReport,
  evaluateCrystallization,
  getActiveCrystallizations,
  getActiveDivergences,
  getLineageDiffs,
  getPendingWorkingNotes,
  mergeEffectiveWorldState,
  processCrystallization,
  rehydrateCurrentReportFromPcm,
  replayEffectiveWorldStateAt,
  resolveRulesetManifest,
  sliceCurrentReport,
  validateEvent,
  type BaseMap,
  type CrystallizationCandidate,
  type CurrentReportEntry,
  type FetchLike,
  type PcmMemoryRecord,
  type WorldDeltaEvent,
} from '../src/index.js';

const TESTBED_PROJECT_ID = 'proj_da262fbb-a16b-4207-85b7-df83f98f72b9';
const TESTBED_TASK_ID = 'task_keys_still_in_hand';
const TESTBED_SESSION_ID = 'sess_keys_001';
const TESTBED_EPISODE_ID = 'ep_anniversary_001';

/**
 * Real-story Base Map derived strictly from read-only fixture
 * proj_da262fbb-a16b-4207-85b7-df83f98f72b9 (`Keys Still in Hand` — mem_6eaac858).
 */
function makeKeysStillInHandBaseMap(): BaseMap {
  return createBaseMap({
    schema_version: '1.0.0',
    base_map_id: 'bmap_keys_still_in_hand_v1',
    project_id: TESTBED_PROJECT_ID,
    version: 1,
    title: 'Keys Still in Hand',
    created_at: '2026-12-25T05:00:00.000Z',
    nodes: {
      node_apartment: {
        node_id: 'node_apartment',
        kind: 'location',
        target_path: 'locations.apartment',
        title: "Anya & Declan's Apartment",
        structural: true,
        tags: ['keys_still_in_hand', 'starting_room'],
        data: {
          door_state: 'wide_open',
          setting: 'late_afternoon_anniversary',
          scene_beat: 'declan_and_reva_on_couch',
        },
      },
      node_anya: {
        node_id: 'node_anya',
        kind: 'character',
        target_path: 'characters.anya',
        title: 'Anya Voss',
        structural: true,
        tags: ['protagonist', 'keys_still_in_hand'],
        data: {
          age: 26,
          height_cm: 171,
          weight_kg: 63,
          role: 'remote_financial_analyst',
          monthly_income_usd: 30000,
          bust: 'E-cup',
          hair: 'dark crimson-red layered',
          current_location: 'apartment_doorway',
          disposition: 'calm_easygoing',
        },
      },
      node_declan: {
        node_id: 'node_declan',
        kind: 'character',
        target_path: 'characters.declan',
        title: 'Declan',
        structural: true,
        tags: ['keys_still_in_hand'],
        data: {
          role: 'boyfriend',
          location: 'apartment_couch',
          state: 'hand_raised_making_excuses',
        },
      },
      node_reva: {
        node_id: 'node_reva',
        kind: 'character',
        target_path: 'characters.reva',
        title: 'Reva',
        structural: true,
        tags: ['keys_still_in_hand'],
        data: {
          role: 'past_entanglement',
          location: 'apartment_couch_far_end',
          phone_state: 'on',
          posture: 'composed_still',
        },
      },
      node_opening_scene: {
        node_id: 'node_opening_scene',
        kind: 'event',
        target_path: 'events.anniversary_opening',
        title: 'Anniversary Confrontation',
        structural: true,
        tags: ['keys_still_in_hand'],
        data: {
          outcome: 'unresolved_confrontation',
          framing: 'anniversary_evening',
          keys_in_hand: true,
        },
      },
    },
  });
}

function makeCandidate(overrides: Partial<CrystallizationCandidate>): CrystallizationCandidate {
  return {
    candidate_id: 'cand_default',
    category: 'prop',
    link: { kind: 'world_gap', gap_key: 'gap_default' },
    target_path: 'world_facts.default_fact',
    operation: 'set',
    new_value: 'value',
    epistemic_status: 'confirmed_fact',
    relevance_reason: 'User emphasized detail',
    relevance_score: 0.8,
    user_energy_score: 0.85,
    mention_count: 2,
    session_id: TESTBED_SESSION_ID,
    episode_id: TESTBED_EPISODE_ID,
    sequence: 10,
    turn: 5,
    timestamp: '2026-12-25T05:10:00.000Z',
    ...overrides,
  };
}

async function runKeysStillInHandScenario() {
  const baseMap = makeKeysStillInHandBaseMap();
  const baseSnapshot = JSON.stringify(baseMap);
  const manifest = resolveRulesetManifest(RULESET_PRESETS.immersive_world);
  const pcmStore = new InMemoryPcmStore({ now: () => '2026-12-25T05:05:00.000Z' });
  let report = createCurrentReport(baseMap);
  const emittedEvents: WorldDeltaEvent[] = [];

  // Seed unrelated plain-text fixture memory and non-buffer working_note to verify filters.
  await pcmStore.createMemory({
    content: 'Scenario: Keys Still in Hand (plain-text Base Map reference note).',
    type: 'confirmed_fact',
    scope: 'project',
    project_id: TESTBED_PROJECT_ID,
    tags: ['base_map', 'character_sheet', 'keys_still_in_hand'],
  });
  await pcmStore.createMemory({
    content: 'Unstructured emotional subtext note outside Maren boutique.',
    type: 'working_note',
    scope: 'project',
    project_id: TESTBED_PROJECT_ID,
    tags: ['working_note', 'subtext', 'keys_still_in_hand'],
  });

  // Turn 1-3: Apartment -> Hallway -> Parking Lot -> Maren's Boutique divergences.
  const divergences: Array<{
    entry: CurrentReportEntry;
    event_id: string;
    sequence: number;
  }> = [
    {
      event_id: 'evt_wd_01',
      sequence: 1,
      entry: {
        entry_id: 'ov_opening_outcome',
        canonical_key: 'events.anniversary_opening.outcome',
        entry_kind: 'override',
        category: 'structural',
        link: { kind: 'base_map_node', node_id: 'node_opening_scene' },
        target_path: 'events.anniversary_opening.outcome',
        operation: 'set',
        previous_value: 'unresolved_confrontation',
        new_value: 'anya_stays_calm_invites_reva',
        canon_basis: 'player_divergence',
        epistemic_status: 'confirmed_fact',
        relevance_reason: 'Anya stayed calm and invited Reva to take Declan spot at dinner',
        episode_id: TESTBED_EPISODE_ID,
        turn: 1,
        timestamp: '2026-12-25T05:05:10.000Z',
      },
    },
    {
      event_id: 'evt_wd_02',
      sequence: 2,
      entry: {
        entry_id: 'rp_declan_hallway',
        canonical_key: 'characters.declan.location',
        entry_kind: 'ripple',
        category: 'structural',
        link: { kind: 'base_map_node', node_id: 'node_declan' },
        target_path: 'characters.declan.location',
        operation: 'set',
        previous_value: 'apartment_couch',
        new_value: '4th_floor_hallway_hovering_over_phone',
        canon_basis: 'player_divergence',
        epistemic_status: 'confirmed_fact',
        relevance_reason: 'Left behind after hallway deflection and blocking attempt',
        episode_id: TESTBED_EPISODE_ID,
        turn: 2,
        timestamp: '2026-12-25T05:05:20.000Z',
      },
    },
    {
      event_id: 'evt_wd_03',
      sequence: 3,
      entry: {
        entry_id: 'rp_reva_phone',
        canonical_key: 'characters.reva.phone_state',
        entry_kind: 'ripple',
        category: 'personal',
        link: { kind: 'base_map_node', node_id: 'node_reva' },
        target_path: 'characters.reva.phone_state',
        operation: 'set',
        previous_value: 'on',
        new_value: 'powered_off_in_cupholder',
        canon_basis: 'player_divergence',
        epistemic_status: 'confirmed_fact',
        relevance_reason: 'Reva silenced Declan calls in the parking lot',
        episode_id: TESTBED_EPISODE_ID,
        turn: 3,
        timestamp: '2026-12-25T05:05:30.000Z',
      },
    },
    {
      event_id: 'evt_wd_04',
      sequence: 4,
      entry: {
        entry_id: 'ov_opening_framing',
        canonical_key: 'events.anniversary_opening.framing',
        entry_kind: 'override',
        category: 'personal',
        link: { kind: 'base_map_node', node_id: 'node_opening_scene' },
        target_path: 'events.anniversary_opening.framing',
        operation: 'set',
        previous_value: 'anniversary_evening',
        new_value: 'first_date_with_reva',
        canon_basis: 'player_divergence',
        epistemic_status: 'confirmed_fact',
        relevance_reason: 'Anya reframed dinner as a first date in the car',
        episode_id: TESTBED_EPISODE_ID,
        turn: 3,
        timestamp: '2026-12-25T05:05:35.000Z',
      },
    },
    {
      event_id: 'evt_wd_05',
      sequence: 5,
      entry: {
        entry_id: 'ov_anya_marens',
        canonical_key: 'characters.anya.current_location',
        entry_kind: 'override',
        category: 'structural',
        link: { kind: 'base_map_node', node_id: 'node_anya' },
        target_path: 'characters.anya.current_location',
        operation: 'set',
        previous_value: 'apartment_doorway',
        new_value: 'outside_marens_boutique_ninth',
        canon_basis: 'player_divergence',
        epistemic_status: 'confirmed_fact',
        relevance_reason: 'Drove fast to Ninth for an outfit before 7:30 PM dinner',
        episode_id: TESTBED_EPISODE_ID,
        turn: 4,
        timestamp: '2026-12-25T05:05:40.000Z',
      },
    },
  ];

  for (const step of divergences) {
    const res = await commitOverlayEntry({
      pcmStore,
      baseMap,
      report,
      entry: step.entry,
      task_id: TESTBED_TASK_ID,
      session_id: TESTBED_SESSION_ID,
      event_id: step.event_id,
      sequence: step.sequence,
    });
    report = res.report;
    emittedEvents.push(res.world_delta_event);
  }

  // Turn 4: High-energy crystallizations (Maren's Boutique, fast driving, initial bot claim on reservation).
  const marensRes = await processCrystallization({
    pcmStore,
    baseMap,
    currentReport: report,
    manifest,
    task_id: TESTBED_TASK_ID,
    event_id: 'evt_wd_06',
    candidate: makeCandidate({
      candidate_id: 'cr_marens_boutique',
      canonical_key: 'locations.marens_boutique',
      category: 'structural',
      link: { kind: 'world_gap', gap_key: 'gap_marens_boutique' },
      target_path: 'world_locations.marens_boutique',
      new_value: { street: 'Ninth', aesthetic: 'black_and_gold', price_tags: false },
      relevance_reason: 'User pivoted to urgent luxury outfit run for dinner dress code',
      relevance_score: 0.9,
      user_energy_score: 0.92,
      mention_count: 2,
      sequence: 6,
      turn: 4,
      timestamp: '2026-12-25T05:05:45.000Z',
    }),
  });
  report = marensRes.report;
  assert.equal(marensRes.evaluation.disposition, 'crystallize');
  emittedEvents.push(marensRes.world_delta_event!);

  const drivingRes = await processCrystallization({
    pcmStore,
    baseMap,
    currentReport: report,
    manifest,
    task_id: TESTBED_TASK_ID,
    event_id: 'evt_wd_07',
    candidate: makeCandidate({
      candidate_id: 'cr_anya_driving',
      canonical_key: 'traits.anya_fast_driving',
      category: 'personal',
      link: { kind: 'world_gap', gap_key: 'gap_anya_driving' },
      target_path: 'world_traits.anya_driving_style',
      new_value: 'fast_aggressive_chirping_tires',
      relevance_reason: 'User leaned into wild driving onto Ninth',
      relevance_score: 0.78,
      user_energy_score: 0.88,
      mention_count: 2,
      sequence: 7,
      turn: 4,
      timestamp: '2026-12-25T05:05:50.000Z',
    }),
  });
  report = drivingRes.report;
  assert.equal(drivingRes.evaluation.disposition, 'crystallize');
  emittedEvents.push(drivingRes.world_delta_event!);

  const bookingClaimRes = await processCrystallization({
    pcmStore,
    baseMap,
    currentReport: report,
    manifest,
    task_id: TESTBED_TASK_ID,
    event_id: 'evt_wd_08',
    candidate: makeCandidate({
      candidate_id: 'cr_booking_v1_bot',
      canonical_key: 'world_facts.dinner_reservation',
      category: 'prop',
      link: { kind: 'world_gap', gap_key: 'gap_dinner_reservation' },
      target_path: 'world_facts.dinner_reservation',
      epistemic_status: 'model_claim',
      new_value: {
        time: '19:30',
        venue: 'upscale_candlelit_italian_ninth',
        booking_lead_time: '3 weeks ago',
        prepaid: false,
      },
      relevance_reason: '7:30 PM Italian reservation anchor with initial bot claim',
      relevance_score: 0.85,
      user_energy_score: 0.8,
      mention_count: 2,
      sequence: 8,
      turn: 4,
      timestamp: '2026-12-25T05:05:55.000Z',
    }),
  });
  report = bookingClaimRes.report;
  assert.equal(bookingClaimRes.evaluation.disposition, 'crystallize');
  emittedEvents.push(bookingClaimRes.world_delta_event!);

  // One-off bot fluff: vanilla air freshener -> discarded (zero writes).
  const airFreshenerRes = await processCrystallization({
    pcmStore,
    baseMap,
    currentReport: report,
    manifest,
    task_id: TESTBED_TASK_ID,
    event_id: 'evt_wd_discard',
    candidate: makeCandidate({
      candidate_id: 'cr_vanilla_air_freshener',
      category: 'flavor',
      link: { kind: 'world_gap', gap_key: 'gap_air_freshener' },
      target_path: 'world_props.car_air_freshener',
      epistemic_status: 'model_claim',
      new_value: 'vanilla',
      relevance_reason: 'One-off sensory detail added by bot',
      relevance_score: 0.2,
      user_energy_score: 0.1,
      mention_count: 0,
      sequence: 9,
      turn: 4,
      timestamp: '2026-12-25T05:06:00.000Z',
    }),
  });
  assert.equal(airFreshenerRes.evaluation.disposition, 'discard');
  assert.equal(airFreshenerRes.memory, undefined);
  assert.equal(airFreshenerRes.working_note_memory, undefined);

  // Borderline bot fluff: buzzing fluorescent hallway lights -> buffered as working_note first.
  const hallwayLightsBuf = await processCrystallization({
    pcmStore,
    baseMap,
    currentReport: report,
    manifest,
    task_id: TESTBED_TASK_ID,
    event_id: 'evt_wd_buf_lights',
    candidate: makeCandidate({
      candidate_id: 'cr_hallway_lights_buf',
      canonical_key: 'world_props.hallway_lights',
      category: 'flavor',
      link: { kind: 'world_gap', gap_key: 'gap_hallway_lights' },
      target_path: 'world_props.hallway_lights',
      epistemic_status: 'model_claim',
      new_value: 'buzzing_fluorescent_4th_floor',
      relevance_reason: 'Hallway atmosphere mentioned once',
      relevance_score: 0.3,
      user_energy_score: 0.25,
      mention_count: 1,
      sequence: 10,
      turn: 4,
      timestamp: '2026-12-25T05:06:05.000Z',
    }),
  });
  assert.equal(hallwayLightsBuf.evaluation.disposition, 'working_note');
  assert.ok(hallwayLightsBuf.working_note_memory);

  // Another borderline detail that stays pending: Reva's black leather jacket.
  const jacketBuf = await processCrystallization({
    pcmStore,
    baseMap,
    currentReport: report,
    manifest,
    task_id: TESTBED_TASK_ID,
    event_id: 'evt_wd_buf_jacket',
    candidate: makeCandidate({
      candidate_id: 'cr_reva_jacket_buf',
      canonical_key: 'world_props.reva_leather_jacket',
      category: 'prop',
      link: { kind: 'world_gap', gap_key: 'gap_reva_jacket' },
      target_path: 'world_props.reva_leather_jacket',
      epistemic_status: 'model_claim',
      new_value: 'black_leather_worn_elbows',
      relevance_reason: 'Grabbed from couch arm once',
      relevance_score: 0.35,
      user_energy_score: 0.2,
      mention_count: 1,
      sequence: 11,
      turn: 4,
      timestamp: '2026-12-25T05:06:10.000Z',
    }),
  });
  assert.equal(jacketBuf.evaluation.disposition, 'working_note');

  // Turn 5: User energy rises on hallway lights -> promoted from working_note to Current Report!
  const hallwayLightsPromoted = await processCrystallization({
    pcmStore,
    baseMap,
    currentReport: report,
    manifest,
    task_id: TESTBED_TASK_ID,
    event_id: 'evt_wd_09',
    candidate: makeCandidate({
      candidate_id: 'cr_hallway_lights_promoted',
      canonical_key: 'world_props.hallway_lights',
      category: 'flavor',
      link: { kind: 'world_gap', gap_key: 'gap_hallway_lights' },
      target_path: 'world_props.hallway_lights',
      epistemic_status: 'confirmed_fact',
      new_value: 'buzzing_fluorescent_4th_floor',
      relevance_reason: 'Revisited when user returned to hallway tension',
      relevance_score: 0.45,
      user_energy_score: 0.85,
      mention_count: 2,
      sequence: 12,
      turn: 5,
      timestamp: '2026-12-25T05:06:20.000Z',
    }),
  });
  report = hallwayLightsPromoted.report;
  assert.equal(hallwayLightsPromoted.evaluation.disposition, 'crystallize');
  emittedEvents.push(hallwayLightsPromoted.world_delta_event!);

  // Duplicate attempt for Maren's Boutique without supersedes_entry_id -> duplicate_skipped.
  const dupMarens = await processCrystallization({
    pcmStore,
    baseMap,
    currentReport: report,
    manifest,
    task_id: TESTBED_TASK_ID,
    event_id: 'evt_wd_dup',
    candidate: makeCandidate({
      candidate_id: 'cr_marens_dup',
      canonical_key: 'locations.marens_boutique',
      category: 'structural',
      link: { kind: 'world_gap', gap_key: 'gap_marens_boutique' },
      target_path: 'world_locations.marens_boutique',
      new_value: { street: 'Ninth' },
      sequence: 13,
      turn: 5,
      timestamp: '2026-12-25T05:06:25.000Z',
    }),
  });
  assert.equal(dupMarens.evaluation.disposition, 'duplicate_skipped');
  assert.equal(dupMarens.evaluation.existing_entry_id, 'cr_marens_boutique');

  // Turn 6: Supersede bot model_claim ("3 weeks ago") with user confirmed_fact ("3 months in advance, pre-paid").
  const bookingConfirmedRes = await processCrystallization({
    pcmStore,
    baseMap,
    currentReport: report,
    manifest,
    task_id: TESTBED_TASK_ID,
    event_id: 'evt_wd_10',
    candidate: makeCandidate({
      candidate_id: 'cr_booking_v2_user',
      canonical_key: 'world_facts.dinner_reservation',
      category: 'prop',
      link: { kind: 'world_gap', gap_key: 'gap_dinner_reservation' },
      target_path: 'world_facts.dinner_reservation',
      epistemic_status: 'confirmed_fact',
      supersedes_entry_id: 'cr_booking_v1_bot',
      new_value: {
        time: '19:30',
        venue: 'upscale_candlelit_italian_ninth',
        booking_lead_time: '3 months in advance',
        prepaid: true,
      },
      relevance_reason: 'User clarified reservation was booked 3 months in advance and fully pre-paid',
      relevance_score: 0.95,
      user_energy_score: 0.95,
      mention_count: 3,
      sequence: 14,
      turn: 6,
      timestamp: '2026-12-25T05:06:30.000Z',
    }),
  });
  report = bookingConfirmedRes.report;
  assert.equal(bookingConfirmedRes.evaluation.disposition, 'crystallize');
  assert.equal(bookingConfirmedRes.evaluation.supersedes_entry_id, 'cr_booking_v1_bot');
  emittedEvents.push(bookingConfirmedRes.world_delta_event!);

  return { baseMap, baseSnapshot, pcmStore, report, emittedEvents, manifest };
}

describe('ac_3 Production-Grade Gauntlet', () => {
  describe('Gate 1: Real-Story Lifecycle (Keys Still in Hand)', () => {
    it('tracks divergences, promotes working notes on energy rise, supersedes world_gap claims, and keeps Base Map immutable', async () => {
      const { baseMap, baseSnapshot, pcmStore, report, emittedEvents } =
        await runKeysStillInHandScenario();

      // Base Map is strictly untouched.
      assert.equal(JSON.stringify(baseMap), baseSnapshot);
      assert.equal(Object.isFrozen(baseMap), true);
      assert.equal(baseMap.nodes['node_anya']?.data['current_location'], 'apartment_doorway');

      const effective = mergeEffectiveWorldState(baseMap, report);
      assert.equal(effective.divergence_count, 5);
      assert.equal(effective.crystallization_count, 5);
      assert.equal(
        effective.entries['characters.anya.current_location']?.value,
        'outside_marens_boutique_ninth',
      );
      assert.equal(
        effective.entries['characters.declan.location']?.value,
        '4th_floor_hallway_hovering_over_phone',
      );
      assert.equal(
        effective.entries['characters.reva.phone_state']?.value,
        'powered_off_in_cupholder',
      );
      assert.equal(effective.entries['world_props.car_air_freshener'], undefined);
      assert.equal(
        effective.entries['world_props.hallway_lights']?.value,
        'buzzing_fluorescent_4th_floor',
      );

      // Superseded world_gap fact reflects user confirmed_fact with full lineage.
      const resEntry = effective.entries['world_facts.dinner_reservation'];
      assert.ok(resEntry);
      assert.equal(resEntry.epistemic_status, 'confirmed_fact');
      assert.equal(resEntry.active_entry_id, 'cr_booking_v2_user');
      assert.deepEqual(resEntry.value, {
        time: '19:30',
        venue: 'upscale_candlelit_italian_ninth',
        booking_lead_time: '3 months in advance',
        prepaid: true,
      });
      assert.deepEqual(resEntry.applied_entry_ids, ['cr_booking_v1_bot', 'cr_booking_v2_user']);

      // Forking an already-superseded entry or mismatched target_path is rejected.
      assert.throws(
        () =>
          appendOverlayEntry(report, baseMap, {
            entry_id: 'cr_booking_fork',
            canonical_key: 'world_facts.dinner_reservation',
            entry_kind: 'crystallization',
            category: 'prop',
            link: { kind: 'world_gap', gap_key: 'gap_dinner_reservation' },
            target_path: 'world_facts.dinner_reservation',
            operation: 'set',
            previous_value: null,
            new_value: { booking_lead_time: 'forked' },
            canon_basis: 'gap_crystallized',
            epistemic_status: 'model_claim',
            relevance_reason: 'Attempted fork',
            episode_id: TESTBED_EPISODE_ID,
            turn: 7,
            timestamp: '2026-12-25T05:07:00.000Z',
            supersedes_entry_id: 'cr_booking_v1_bot',
          }),
        (err: unknown) =>
          err instanceof WorldValidationError &&
          err.issues.some((i) => i.code === 'CROSS_FIELD_INVARIANT'),
      );

      assert.throws(
        () =>
          evaluateCrystallization({
            baseMap,
            currentReport: report,
            manifest: resolveRulesetManifest(RULESET_PRESETS.immersive_world),
            candidate: makeCandidate({
              candidate_id: 'cr_booking_bad_path',
              canonical_key: 'world_facts.dinner_reservation',
              target_path: 'world_facts.different_path',
              supersedes_entry_id: 'cr_booking_v2_user',
              turn: 7,
            }),
          }),
        (err: unknown) =>
          err instanceof WorldValidationError &&
          err.issues.some((i) => i.code === 'CROSS_FIELD_INVARIANT'),
      );

      assert.throws(
        () =>
          evaluateCrystallization({
            baseMap,
            currentReport: report,
            manifest: resolveRulesetManifest(RULESET_PRESETS.immersive_world),
            candidate: makeCandidate({
              candidate_id: 'cr_orphan_supersede',
              canonical_key: 'world_facts.nonexistent',
              target_path: 'world_facts.nonexistent',
              supersedes_entry_id: 'missing_id',
              turn: 7,
            }),
          }),
        (err: unknown) =>
          err instanceof WorldValidationError &&
          err.issues.some((i) => i.code === 'CROSS_FIELD_INVARIANT'),
      );

      // Promoted hallway lights no longer appear in pending working notes; leather jacket remains pending.
      const pending = await getPendingWorkingNotes({
        pcmStore,
        project_id: TESTBED_PROJECT_ID,
        task_id: TESTBED_TASK_ID,
        currentReport: report,
      });
      assert.equal(pending.length, 1);
      assert.equal(pending[0]?.canonical_key, 'world_props.reva_leather_jacket');
      assert.equal(pending[0]?.created_turn, 4);
      assert.ok(pending[0]?.ttl_turns !== null && pending[0].ttl_turns > 0);
      assert.equal(Object.isFrozen(pending), true);
      assert.equal(emittedEvents.length, 10);
    });
  });

  describe('Gate 2: Cold-Restart & Rollback Readiness (ac_6)', () => {
    it('rehydrates identical EffectiveWorldState from PCM after RAM wipe and supports point-in-time replay', async () => {
      const { baseMap, pcmStore, report } = await runKeysStillInHandScenario();
      const expectedLiveState = mergeEffectiveWorldState(baseMap, report);

      // Simulate cold restart: discard in-memory report and rebuild solely from PcmStore.
      const rehydrated = await rehydrateCurrentReportFromPcm({
        pcmStore,
        baseMap,
        task_id: TESTBED_TASK_ID,
      });
      const rehydratedState = mergeEffectiveWorldState(baseMap, rehydrated);
      assert.deepEqual(rehydratedState, expectedLiveState);

      // Verify rollback to pure Base Map (upToIndex: -1).
      const atStart = replayEffectiveWorldStateAt(baseMap, rehydrated, { upToIndex: -1 });
      assert.equal(atStart.overlay_entry_count, 0);
      assert.equal(atStart.divergence_count, 0);
      assert.equal(atStart.crystallization_count, 0);
      assert.equal(atStart.entries['characters.anya']?.lineage, 'base_map');

      // Rollback right after initial bot model_claim on reservation (before Turn 6 user correction).
      const atBotClaim = replayEffectiveWorldStateAt(baseMap, rehydrated, {
        upToEntryId: 'cr_booking_v1_bot',
      });
      assert.equal(
        atBotClaim.entries['world_facts.dinner_reservation']?.epistemic_status,
        'model_claim',
      );
      assert.deepEqual(atBotClaim.entries['world_facts.dinner_reservation']?.value, {
        time: '19:30',
        venue: 'upscale_candlelit_italian_ninth',
        booking_lead_time: '3 weeks ago',
        prepaid: false,
      });

      // Turn-based slice excludes Turn 5-6 entries.
      const atTurn4 = sliceCurrentReport(rehydrated, baseMap, { upToTurn: 4 });
      assert.equal(atTurn4.entries.every((e) => e.turn <= 4), true);
      assert.equal(
        atTurn4.entries.some((e) => e.entry_id === 'cr_hallway_lights_promoted'),
        false,
      );
      assert.equal(
        atTurn4.entries.some((e) => e.entry_id === 'cr_booking_v2_user'),
        false,
      );

      // Invalid slice selectors fail loudly.
      assert.throws(
        () => sliceCurrentReport(rehydrated, baseMap, {} as never),
        WorldValidationError,
      );
      assert.throws(
        () =>
          sliceCurrentReport(rehydrated, baseMap, {
            upToIndex: 0,
            upToTurn: 1,
          } as never),
        WorldValidationError,
      );
      assert.throws(
        () => sliceCurrentReport(rehydrated, baseMap, { upToIndex: 999 }),
        WorldValidationError,
      );
      assert.throws(
        () => sliceCurrentReport(rehydrated, baseMap, { upToEntryId: 'does_not_exist' }),
        WorldValidationError,
      );
      assert.throws(
        () => sliceCurrentReport(rehydrated, baseMap, { upToTurn: -1 }),
        WorldValidationError,
      );
      const protoSelector = JSON.parse('{"__proto__":{}}') as never;
      assert.throws(() => sliceCurrentReport(rehydrated, baseMap, protoSelector), WorldValidationError);
    });

    it('rejects corrupt envelopes, mismatched record kinds, and cycles during rehydration', async () => {
      const baseMap = makeKeysStillInHandBaseMap();

      // Corrupt zylo_overlay_v1 memory envelope.
      const corruptStore = new InMemoryPcmStore();
      await corruptStore.createMemory({
        content: JSON.stringify({
          format: 'zylo_overlay_v1',
          project_id: TESTBED_PROJECT_ID,
          base_map_id: baseMap.base_map_id,
          base_map_version: baseMap.version,
          entry: { entry_id: 'broken' },
        }),
        type: 'confirmed_fact',
        scope: 'project',
        project_id: TESTBED_PROJECT_ID,
        tags: ['zylo', ZYLO_OVERLAY_RECORD_TAG],
      });
      await assert.rejects(
        () => rehydrateCurrentReportFromPcm({ pcmStore: corruptStore, baseMap }),
        WorldValidationError,
      );

      // Memory record smuggling an override entry is rejected.
      const wrongKindStore = new InMemoryPcmStore();
      await wrongKindStore.createMemory({
        content: JSON.stringify({
          format: 'zylo_overlay_v1',
          project_id: TESTBED_PROJECT_ID,
          base_map_id: baseMap.base_map_id,
          base_map_version: baseMap.version,
          entry: {
            entry_id: 'bad_ov_in_mem',
            canonical_key: 'characters.anya.location',
            entry_kind: 'override',
            category: 'structural',
            link: { kind: 'base_map_node', node_id: 'node_anya' },
            target_path: 'characters.anya.current_location',
            operation: 'set',
            previous_value: 'a',
            new_value: 'b',
            canon_basis: 'player_divergence',
            epistemic_status: 'confirmed_fact',
            relevance_reason: 'smuggled',
            episode_id: TESTBED_EPISODE_ID,
            turn: 1,
            timestamp: '2026-12-25T05:00:00.000Z',
          },
        }),
        type: 'confirmed_fact',
        scope: 'project',
        project_id: TESTBED_PROJECT_ID,
        tags: ['zylo', ZYLO_OVERLAY_RECORD_TAG],
      });
      await assert.rejects(
        () => rehydrateCurrentReportFromPcm({ pcmStore: wrongKindStore, baseMap }),
        WorldValidationError,
      );

      // Cyclic supersedes_entry_id chain in persisted memories is rejected.
      const cycleStore = new InMemoryPcmStore();
      for (const [id, sup] of [
        ['cyc_a', 'cyc_b'],
        ['cyc_b', 'cyc_a'],
      ] as const) {
        await cycleStore.createMemory({
          content: JSON.stringify({
            format: 'zylo_overlay_v1',
            project_id: TESTBED_PROJECT_ID,
            base_map_id: baseMap.base_map_id,
            base_map_version: baseMap.version,
            entry: {
              entry_id: id,
              canonical_key: 'world_facts.cycle',
              entry_kind: 'crystallization',
              category: 'prop',
              link: { kind: 'world_gap', gap_key: 'gap_cycle' },
              target_path: 'world_facts.cycle',
              operation: 'set',
              previous_value: null,
              new_value: id,
              canon_basis: 'gap_crystallized',
              epistemic_status: 'model_claim',
              relevance_reason: 'cycle test',
              episode_id: TESTBED_EPISODE_ID,
              turn: 1,
              timestamp: '2026-12-25T05:00:00.000Z',
              supersedes_entry_id: sup,
            },
          }),
          type: 'model_claim',
          scope: 'project',
          project_id: TESTBED_PROJECT_ID,
          tags: ['zylo', ZYLO_OVERLAY_RECORD_TAG],
        });
      }
      await assert.rejects(
        () => rehydrateCurrentReportFromPcm({ pcmStore: cycleStore, baseMap }),
        WorldValidationError,
      );
    });
  });

  describe('Gate 3: Past & Future Contract Alignment', () => {
    it('validates every emitted world_delta via ac_1, verifies all 4 ac_2 policies + single_character, and exposes frozen read views', async () => {
      const { baseMap, report, emittedEvents } = await runKeysStillInHandScenario();

      // ac_1 contract validation on every emitted world_delta event.
      for (const event of emittedEvents) {
        const res = validateEvent(event);
        assert.equal(res.ok, true, `Event ${event.event_id} failed ac_1 validateEvent`);
      }

      // All 4 ac_2 crystallization policies + single_character default check.
      const base = RULESET_PRESETS.single_character;
      assert.equal(base.crystallization.policy, 'personal_and_props');

      const offManifest = resolveRulesetManifest(base, {
        crystallization: { policy: 'off' },
      });
      const structuralManifest = resolveRulesetManifest(base, {
        crystallization: { policy: 'structural_only' },
      });
      const personalManifest = resolveRulesetManifest(base, {
        crystallization: { policy: 'personal_and_props' },
      });
      const strictManifest = resolveRulesetManifest(base, {
        crystallization: { policy: 'strict' },
      });

      const emptyReport = createCurrentReport(baseMap);
      const flavorCand = makeCandidate({
        candidate_id: 'cand_pol_flavor',
        category: 'flavor',
        target_path: 'world_props.flavor_note',
        relevance_score: 0.75,
        user_energy_score: 0.1,
        mention_count: 1,
      });
      const personalCand = makeCandidate({
        candidate_id: 'cand_pol_personal',
        category: 'personal',
        target_path: 'world_props.personal_note',
        relevance_score: 0.75,
        user_energy_score: 0.1,
        mention_count: 1,
      });

      assert.equal(
        evaluateCrystallization({ baseMap, currentReport: emptyReport, manifest: offManifest, candidate: personalCand }).disposition,
        'discard',
      );
      assert.equal(
        evaluateCrystallization({ baseMap, currentReport: emptyReport, manifest: structuralManifest, candidate: personalCand }).disposition,
        'working_note',
      );
      assert.equal(
        evaluateCrystallization({ baseMap, currentReport: emptyReport, manifest: personalManifest, candidate: personalCand }).disposition,
        'crystallize',
      );
      assert.equal(
        evaluateCrystallization({ baseMap, currentReport: emptyReport, manifest: personalManifest, candidate: flavorCand }).disposition,
        'working_note',
      );
      assert.equal(
        evaluateCrystallization({ baseMap, currentReport: emptyReport, manifest: strictManifest, candidate: flavorCand }).disposition,
        'crystallize',
      );

      // Clean read views for ac_4 / ac_5 consumers.
      const effective = mergeEffectiveWorldState(baseMap, report);
      const divs = getActiveDivergences(effective);
      const crys = getActiveCrystallizations(effective);
      const diffs = getLineageDiffs(baseMap, report);

      assert.equal(divs.length, 5);
      assert.equal(crys.length, 4); // 4 distinct active world_gap paths (reservation was superseded in place)
      assert.equal(Object.isFrozen(divs), true);
      assert.equal(Object.isFrozen(crys), true);
      assert.equal(Object.isFrozen(diffs), true);

      const bookingDiff = diffs.find((d) => d.target_path === 'world_facts.dinner_reservation');
      assert.ok(bookingDiff);
      assert.equal(bookingDiff.base_value, null);
      assert.deepEqual(bookingDiff.superseded_entry_ids, ['cr_booking_v1_bot']);
      assert.equal(bookingDiff.chain.length, 2);

      const anyaLocDiff = diffs.find((d) => d.target_path === 'characters.anya.current_location');
      assert.ok(anyaLocDiff);
      assert.equal(anyaLocDiff.base_value, 'apartment_doorway');
      assert.equal(anyaLocDiff.current_value, 'outside_marens_boutique_ninth');
      assert.deepEqual(anyaLocDiff.superseded_entry_ids, []);
    });
  });

  describe('Gate 4: Hostile Bridge & Mock Parity', () => {
    const SECRET = 'sk_test_super_secret_token_987654';

    function makeResponse(
      body: string,
      status = 200,
      contentType = 'application/json',
    ) {
      return {
        ok: status >= 200 && status < 300,
        status,
        headers: { get: (name: string) => (name.toLowerCase() === 'content-type' ? contentType : null) },
        text: async () => body,
      };
    }

    it('handles multi-frame SSE, profile URL hygiene, paginated envelopes, timeouts, HTTP errors, and secret redaction', async () => {
      const seenUrls: string[] = [];
      let callCount = 0;

      const sseFetch: FetchLike = async (url, init) => {
        seenUrls.push(url);
        callCount += 1;
        const parsedBody = JSON.parse(init?.body ?? '{}') as { id: number };
        if (callCount === 1) {
          // Multi-frame SSE with keepalive comment, unrelated id, [DONE], and matching id.
          const sse = [
            ': keepalive ping',
            '',
            'event: message',
            'data: {"jsonrpc":"2.0","id":999,"result":{"content":[{"type":"text","text":"{}"}]}}',
            '',
            'event: message',
            'data: {"jsonrpc":"2.0","id":' + parsedBody.id + ',',
            'data: "result":{"content":[{"type":"text","text":"{\\"ok\\":true,\\"data\\":{\\"items\\":[],\\"total_count\\":0,\\"limit\\":20,\\"offset\\":0,\\"has_more\\":false}}"}]}}',
            '',
            'data: [DONE]',
          ].join('\n');
          return makeResponse(sse, 200, 'text/event-stream');
        }
        return makeResponse(
          JSON.stringify({
            jsonrpc: '2.0',
            id: parsedBody.id,
            result: {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    ok: true,
                    data: { items: [], total_count: 0, limit: 20, offset: 0, has_more: false },
                  }),
                },
              ],
            },
          }),
        );
      };

      const store = new HttpMcpPcmStore({
        endpointUrl: 'https://pcm.example.test/api/mcp?profile=full',
        apiKey: SECRET,
        fetchFn: sseFetch,
      });

      // Core tool strips ?profile=full; full tool keeps ?profile=full; standard tool sets ?profile=standard.
      const mems = await store.searchMemories({ project_id: TESTBED_PROJECT_ID });
      assert.deepEqual(mems, []);
      assert.equal(seenUrls[0], 'https://pcm.example.test/api/mcp');

      const decs = await store.listDecisions({ task_id: TESTBED_TASK_ID });
      assert.deepEqual(decs, []);
      assert.equal(seenUrls[1], 'https://pcm.example.test/api/mcp?profile=full');

      // Serialized store never leaks apiKey.
      assert.equal(JSON.stringify(store).includes(SECRET), false);

      // Update/forget route to ?profile=standard.
      const profileUrls: string[] = [];
      const stdStore = new HttpMcpPcmStore({
        endpointUrl: 'https://pcm.example.test/api/mcp',
        apiKey: SECRET,
        fetchFn: async (url, init) => {
          profileUrls.push(url);
          const id = (JSON.parse(init?.body ?? '{}') as { id: number }).id;
          return makeResponse(
            JSON.stringify({
              jsonrpc: '2.0',
              id,
              result: {
                content: [
                  {
                    type: 'text',
                    text: JSON.stringify({
                      ok: true,
                      data: { entity: { id: 'mem_1' }, receipt: { id: 'rcpt_1' }, idempotent_replay: false },
                    }),
                  },
                ],
              },
            }),
          );
        },
      });
      await stdStore.updateMemory({ id: 'mem_1', expected_version: 1, content: 'x' });
      await stdStore.forgetMemory({
        id: 'mem_1',
        confirm_permanent_delete: true,
        confirmation_phrase: 'PERMANENTLY_FORGET',
      });
      assert.deepEqual(profileUrls, [
        'https://pcm.example.test/api/mcp?profile=standard',
        'https://pcm.example.test/api/mcp?profile=standard',
      ]);

      // Malformed SSE frame, empty SSE, malformed JSON.
      const badSseStore = new HttpMcpPcmStore({
        endpointUrl: 'https://pcm.example.test/api/mcp',
        apiKey: SECRET,
        fetchFn: async () => makeResponse('data: {not-json}\n\n', 200, 'text/event-stream'),
      });
      await assert.rejects(
        () => badSseStore.searchMemories({}),
        (err: unknown) => err instanceof PcmStoreError && err.code === 'INVALID_RESPONSE',
      );

      const emptySseStore = new HttpMcpPcmStore({
        endpointUrl: 'https://pcm.example.test/api/mcp',
        apiKey: SECRET,
        fetchFn: async () => makeResponse(': ping\n\ndata: [DONE]\n\n', 200, 'text/event-stream'),
      });
      await assert.rejects(
        () => emptySseStore.searchMemories({}),
        (err: unknown) => err instanceof PcmStoreError && err.code === 'INVALID_RESPONSE',
      );

      // HTTP 429 / 500 / 401 never leak secret body.
      for (const status of [401, 429, 500]) {
        const errStore = new HttpMcpPcmStore({
          endpointUrl: 'https://pcm.example.test/api/mcp',
          apiKey: SECRET,
          fetchFn: async () => makeResponse(`Bearer ${SECRET} denied`, status),
        });
        await assert.rejects(
          () => errStore.searchMemories({}),
          (err: unknown) =>
            err instanceof PcmStoreError &&
            err.code === 'HTTP_ERROR' &&
            err.status === status &&
            !err.message.includes(SECRET),
        );
      }

      // Timeout aborts stalled fetch cleanly.
      const timeoutStore = new HttpMcpPcmStore({
        endpointUrl: 'https://pcm.example.test/api/mcp',
        apiKey: SECRET,
        timeoutMs: 25,
        fetchFn: (_url, init) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              const abortErr = new Error('aborted');
              abortErr.name = 'AbortError';
              reject(abortErr);
            });
          }),
      });
      await assert.rejects(
        () => timeoutStore.searchMemories({}),
        (err: unknown) => err instanceof PcmStoreError && err.code === 'TIMEOUT',
      );

      // Secret redaction on network throw, JSON-RPC error, non-JSON isError, and PCM ok:false.
      const netErrStore = new HttpMcpPcmStore({
        endpointUrl: 'https://pcm.example.test/api/mcp',
        apiKey: SECRET,
        fetchFn: async () => {
          throw new Error(`socket failed auth=${SECRET}`);
        },
      });
      await assert.rejects(
        () => netErrStore.searchMemories({}),
        (err: unknown) =>
          err instanceof PcmStoreError &&
          err.code === 'NETWORK_ERROR' &&
          !err.message.includes(SECRET) &&
          err.message.includes('[REDACTED]'),
      );

      const rpcErrStore = new HttpMcpPcmStore({
        endpointUrl: 'https://pcm.example.test/api/mcp',
        apiKey: SECRET,
        fetchFn: async () =>
          makeResponse(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { message: `bad key ${SECRET}` } })),
      });
      await assert.rejects(
        () => rpcErrStore.searchMemories({}),
        (err: unknown) =>
          err instanceof PcmStoreError &&
          err.code === 'JSON_RPC_ERROR' &&
          !err.message.includes(SECRET) &&
          err.message.includes('[REDACTED]'),
      );

      const mcpErrStore = new HttpMcpPcmStore({
        endpointUrl: 'https://pcm.example.test/api/mcp',
        apiKey: SECRET,
        fetchFn: async () =>
          makeResponse(
            JSON.stringify({
              jsonrpc: '2.0',
              id: 1,
              result: { isError: true, content: [{ type: 'text', text: `failed with ${SECRET}` }] },
            }),
          ),
      });
      await assert.rejects(
        () => mcpErrStore.searchMemories({}),
        (err: unknown) =>
          err instanceof PcmStoreError &&
          err.code === 'MCP_TOOL_ERROR' &&
          !err.message.includes(SECRET) &&
          err.message.includes('[REDACTED]'),
      );

      const toolErrStore = new HttpMcpPcmStore({
        endpointUrl: 'https://pcm.example.test/api/mcp',
        apiKey: SECRET,
        fetchFn: async () =>
          makeResponse(
            JSON.stringify({
              jsonrpc: '2.0',
              id: 1,
              result: {
                isError: false,
                content: [
                  {
                    type: 'text',
                    text: JSON.stringify({
                      ok: false,
                      error: { code: 'VERSION_CONFLICT', message: `conflict token=${SECRET}` },
                    }),
                  },
                ],
              },
            }),
          ),
      });
      await assert.rejects(
        () => toolErrStore.searchMemories({}),
        (err: unknown) =>
          err instanceof PcmStoreError &&
          err.code === 'VERSION_CONFLICT' &&
          !err.message.includes(SECRET) &&
          err.message.includes('[REDACTED]'),
      );

      // Caller-supplied namespace rejected.
      await assert.rejects(
        () => store.searchMemories({ namespace: 'evil' } as never),
        (err: unknown) => err instanceof PcmStoreError && err.code === 'NAMESPACE_MISMATCH',
      );
    });

    it('enforces InMemoryPcmStore parity for canonical idempotency, VERSION_CONFLICT, and forgetMemory purge', async () => {
      const mock = new InMemoryPcmStore({ now: () => '2026-12-25T05:00:00.000Z' });

      const first = await mock.createMemory({
        content: 'parity check',
        type: 'confirmed_fact',
        scope: 'user',
        tags: ['gauntlet'],
        idempotency_key: 'idem_parity_1',
      });
      assert.equal(first.idempotent_replay, false);
      assert.equal(first.entity.version, 1);

      // Identical payload with reordered keys replays idempotently.
      const replay = await mock.createMemory({
        idempotency_key: 'idem_parity_1',
        tags: ['gauntlet'],
        scope: 'user',
        type: 'confirmed_fact',
        content: 'parity check',
      });
      assert.equal(replay.idempotent_replay, true);
      assert.equal(replay.entity.id, first.entity.id);

      // Same idempotency_key with different content throws DUPLICATE_IDEMPOTENCY_KEY.
      await assert.rejects(
        () =>
          mock.createMemory({
            content: 'mutated payload',
            type: 'confirmed_fact',
            scope: 'user',
            tags: ['gauntlet'],
            idempotency_key: 'idem_parity_1',
          }),
        (err: unknown) => err instanceof PcmStoreError && err.code === 'DUPLICATE_IDEMPOTENCY_KEY',
      );

      // Same idempotency_key across a different operation throws DUPLICATE_IDEMPOTENCY_KEY.
      await assert.rejects(
        () =>
          mock.updateMemory({
            id: first.entity.id,
            expected_version: 1,
            content: 'parity check',
            idempotency_key: 'idem_parity_1',
          }),
        (err: unknown) => err instanceof PcmStoreError && err.code === 'DUPLICATE_IDEMPOTENCY_KEY',
      );

      // Stale expected_version throws VERSION_CONFLICT.
      await assert.rejects(
        () =>
          mock.updateMemory({
            id: first.entity.id,
            expected_version: 99,
            content: 'stale update',
          }),
        (err: unknown) => err instanceof PcmStoreError && err.code === 'VERSION_CONFLICT',
      );

      // Valid update bumps version 1 -> 2.
      const updated = await mock.updateMemory({
        id: first.entity.id,
        expected_version: 1,
        content: 'parity check v2',
      });
      assert.equal(updated.entity.version, 2);
      assert.equal(updated.entity.content, 'parity check v2');

      // forgetMemory enforces wrong expected_version before purging.
      await assert.rejects(
        () =>
          mock.forgetMemory({
            id: first.entity.id,
            expected_version: 1,
            confirm_permanent_delete: true,
            confirmation_phrase: 'PERMANENTLY_FORGET',
          }),
        (err: unknown) => err instanceof PcmStoreError && err.code === 'VERSION_CONFLICT',
      );

      const purged = await mock.forgetMemory({
        id: first.entity.id,
        expected_version: 2,
        confirm_permanent_delete: true,
        confirmation_phrase: 'PERMANENTLY_FORGET',
      });
      assert.equal(purged.entity.forgotten_id, first.entity.id);
      assert.equal(purged.entity.purged, true);

      // Post-purge search returns empty and further updates return NOT_FOUND.
      const afterPurge = await mock.searchMemories({ tag: 'gauntlet' });
      assert.equal(afterPurge.length, 0);
      await assert.rejects(
        () =>
          mock.updateMemory({
            id: first.entity.id,
            expected_version: 2,
            content: 'ghost',
          }),
        (err: unknown) => err instanceof PcmStoreError && err.code === 'NOT_FOUND',
      );
      const memRecord: PcmMemoryRecord | undefined = afterPurge[0];
      assert.equal(memRecord, undefined);
    });
  });
});
