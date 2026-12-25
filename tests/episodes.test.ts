import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  RULESET_PRESETS,
  WorldValidationError,
  appendOverlayEntry,
  buildEpisodeClosePacket,
  buildEpisodeOpenBriefing,
  canonicalPacketHash,
  createBaseMap,
  createCurrentReport,
  createKernelLiveCounters,
  createWorldClockState,
  emitMicroCheckpoint,
  evaluateMicroCheckpoint,
  evaluateSalienceTiering,
  evaluateWorldClockKnock,
  filterHotCurrentReport,
  forkWhatIfTimeline,
  mergeEffectiveWorldState,
  promoteToBaseMap,
  recordKernelSignal,
  resolveEpisodeSource,
  resolveRulesetManifest,
  validateEpisodeBlueprint,
  validateEvent,
  verifyEpisodeClosePacket,
  verifyEpisodeOpenBriefing,
  type BaseMap,
  type CurrentReport,
  type EpisodeBlueprint,
  type EpisodeSourceCandidate,
} from '../src/index.js';

const PROJECT_ID = 'proj_a1da0261-612d-44ec-b7b0-540895d6b7a3';
const SESSION_ID = 'sess_ac4_001';

function makeBaseMap(): BaseMap {
  return createBaseMap({
    schema_version: '1.0.0',
    base_map_id: 'bmap_ac4_v1',
    project_id: PROJECT_ID,
    version: 1,
    title: 'Harbor City v1',
    created_at: '2026-12-25T10:00:00.000Z',
    nodes: {
      node_anya: {
        node_id: 'node_anya',
        kind: 'character',
        target_path: 'characters.anya',
        title: 'Anya',
        structural: true,
        data: { mood: 'calm', location: 'apartment', trust: 50 },
      },
      node_declan: {
        node_id: 'node_declan',
        kind: 'character',
        target_path: 'characters.declan',
        title: 'Declan',
        structural: true,
        data: { mood: 'guarded', location: 'apartment' },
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
  overrides: Partial<EpisodeSourceCandidate> = {},
): EpisodeSourceCandidate {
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
    ...overrides,
  };
}

function seedRichReport(baseMap: BaseMap): CurrentReport {
  let report = createCurrentReport(baseMap);
  report = appendOverlayEntry(report, baseMap, {
    entry_id: 'ov_anya_mood_1',
    canonical_key: 'characters.anya.mood',
    entry_kind: 'override',
    category: 'personal',
    link: { kind: 'base_map_node', node_id: 'node_anya' },
    target_path: 'characters.anya.mood',
    operation: 'set',
    previous_value: 'calm',
    new_value: 'sharp',
    canon_basis: 'player_divergence',
    epistemic_status: 'confirmed_fact',
    relevance_reason: 'User shifted Anya demeanor',
    episode_id: 'ep_user_1',
    turn: 1,
    timestamp: '2026-12-25T10:01:00.000Z',
    energy_score: 0.2,
  });
  report = appendOverlayEntry(report, baseMap, {
    entry_id: 'ov_dinner_status',
    canonical_key: 'events.anniversary_dinner.status',
    entry_kind: 'override',
    category: 'structural',
    link: { kind: 'base_map_node', node_id: 'node_dinner' },
    target_path: 'events.anniversary_dinner.status',
    operation: 'set',
    previous_value: 'scheduled',
    new_value: 'reassigned_to_reva',
    canon_basis: 'player_divergence',
    epistemic_status: 'confirmed_fact',
    relevance_reason: 'Player invited Reva instead of Declan',
    episode_id: 'ep_user_1',
    turn: 2,
    timestamp: '2026-12-25T10:02:00.000Z',
    energy_score: 0.9,
  });
  report = appendOverlayEntry(report, baseMap, {
    entry_id: 'cr_cold_prop',
    canonical_key: 'world_props.hallway_bulb',
    entry_kind: 'crystallization',
    category: 'flavor',
    link: { kind: 'world_gap', gap_key: 'gap_hallway_bulb' },
    target_path: 'world_props.hallway_bulb',
    operation: 'set',
    previous_value: null,
    new_value: 'buzzing_fluorescent',
    canon_basis: 'gap_crystallized',
    epistemic_status: 'model_claim',
    relevance_reason: 'Minor ambiance note from turn 1',
    episode_id: 'ep_user_1',
    turn: 1,
    timestamp: '2026-12-25T10:01:30.000Z',
    energy_score: 0.15,
  });
  report = appendOverlayEntry(report, baseMap, {
    entry_id: 'cr_booking_v1',
    canonical_key: 'world_facts.booking',
    entry_kind: 'crystallization',
    category: 'prop',
    link: { kind: 'world_gap', gap_key: 'gap_booking' },
    target_path: 'world_facts.booking',
    operation: 'set',
    previous_value: null,
    new_value: { booked_ago: '3 weeks', prepaid: false },
    canon_basis: 'gap_crystallized',
    epistemic_status: 'model_claim',
    relevance_reason: 'Initial bot booking claim',
    episode_id: 'ep_user_1',
    turn: 2,
    timestamp: '2026-12-25T10:02:30.000Z',
    energy_score: 0.4,
  });
  report = appendOverlayEntry(report, baseMap, {
    entry_id: 'cr_booking_v2',
    canonical_key: 'world_facts.booking',
    entry_kind: 'crystallization',
    category: 'prop',
    link: { kind: 'world_gap', gap_key: 'gap_booking' },
    target_path: 'world_facts.booking',
    operation: 'set',
    previous_value: { booked_ago: '3 weeks', prepaid: false },
    new_value: { booked_ago: '3 months', prepaid: true },
    canon_basis: 'gap_crystallized',
    epistemic_status: 'confirmed_fact',
    relevance_reason: 'User corrected booking lead time and prepayment',
    episode_id: 'ep_user_1',
    turn: 14,
    timestamp: '2026-12-25T10:14:00.000Z',
    energy_score: 0.95,
    supersedes_entry_id: 'cr_booking_v1',
  });
  return report;
}

describe('ac_4 Adaptive Episode System, Checkpoints, Salience & Two-Speed Boundary Analysis', () => {
  describe('3-tier adaptive episode sourcing', () => {
    it('enforces user -> lorebook -> ai_draft priority, keeps ai_draft in draft status, and sizes from density', () => {
      const userRes = resolveEpisodeSource({
        episode_number: 1,
        user_candidates: [makeCandidate('user')],
        lorebook_candidates: [makeCandidate('lorebook')],
        ai_draft_candidates: [makeCandidate('ai_draft')],
        lorebook_entry_count: 10,
        placed_character_count: 3,
      });
      assert.equal(userRes.tier_used, 'user');
      assert.equal(userRes.blueprint.status, 'ready');
      assert.equal(userRes.blueprint.facts_not_orders, true);
      assert.equal(userRes.rejected_lower_tier_count, 2);
      assert.equal(Object.isFrozen(userRes.blueprint), true);

      const loreRes = resolveEpisodeSource({
        episode_number: 2,
        lorebook_candidates: [makeCandidate('lorebook')],
        ai_draft_candidates: [makeCandidate('ai_draft')],
        lorebook_entry_count: 5,
        placed_character_count: 2,
      });
      assert.equal(loreRes.tier_used, 'lorebook');
      assert.equal(loreRes.blueprint.status, 'ready');
      assert.equal(loreRes.rejected_lower_tier_count, 1);

      const draftRes = resolveEpisodeSource({
        episode_number: 3,
        ai_draft_candidates: [makeCandidate('ai_draft')],
        lorebook_entry_count: 15,
        placed_character_count: 4,
      });
      assert.equal(draftRes.tier_used, 'ai_draft');
      assert.equal(draftRes.blueprint.status, 'draft');
      assert.equal(draftRes.sizing.estimated_turns, 25);
      assert.equal(draftRes.sizing.lorebook_density_score, Number(((15 + 8) / 24).toFixed(4)));
    });

    it('rejects bucket mismatches, empty candidates, ready ai_drafts, and facts_not_orders=false', () => {
      assert.throws(
        () =>
          resolveEpisodeSource({
            episode_number: 1,
            ai_draft_candidates: [makeCandidate('user')],
          }),
        WorldValidationError,
      );
      assert.throws(() => resolveEpisodeSource({ episode_number: 1 }), WorldValidationError);

      const forgedReadyDraft = {
        ...resolveEpisodeSource({
          episode_number: 1,
          ai_draft_candidates: [makeCandidate('ai_draft')],
        }).blueprint,
        status: 'ready',
      };
      assert.equal(validateEpisodeBlueprint(forgedReadyDraft).ok, false);
      assert.equal(
        validateEpisodeBlueprint({ ...forgedReadyDraft, status: 'draft', facts_not_orders: false }).ok,
        false,
      );
    });
  });

  describe('hybrid pacing and World Clock knock evaluator', () => {
    const queued = [
      {
        event_id: 'ev_courier_low',
        base_map_node_id: 'node_dinner',
        title: 'Waiter check-in',
        summary: 'Soft knock about seating',
        min_stretch_turns: 4,
        min_world_minutes: 10,
        priority: 'low' as const,
      },
      {
        event_id: 'ev_declan_high',
        base_map_node_id: 'node_declan',
        title: 'Declan calls twice',
        summary: 'Urgent high-priority knock',
        min_stretch_turns: 3,
        min_world_minutes: 5,
        priority: 'high' as const,
      },
    ];

    it('honors off, manual, and hybrid_auto modes + gravity multipliers without forcing scene cuts', () => {
      const clock = createWorldClockState({
        world_time: '18:45',
        knock_cooldown_turns: 2,
        external_events_queued: queued,
      });

      const offManifest = resolveRulesetManifest(RULESET_PRESETS.immersive_world, {
        world_clock_mode: 'off',
      });
      const offRes = evaluateWorldClockKnock({
        clock,
        manifest: offManifest,
        turns_delta: 20,
        world_minutes_delta: 60,
      });
      assert.equal(offRes.force_scene_cut, false);
      assert.equal(offRes.world_clock_advanced, false);
      assert.equal(offRes.ready_events.length, 0);

      const manualManifest = resolveRulesetManifest(RULESET_PRESETS.immersive_world, {
        world_clock_mode: 'manual',
      });
      const manualWait = evaluateWorldClockKnock({
        clock,
        manifest: manualManifest,
        turns_delta: 10,
        world_minutes_delta: 30,
      });
      assert.equal(manualWait.world_clock_advanced, false);
      assert.equal(manualWait.ready_events.length, 0);

      const manualGo = evaluateWorldClockKnock({
        clock,
        manifest: manualManifest,
        turns_delta: 10,
        world_minutes_delta: 30,
        manual_advance: true,
        new_world_time: '19:15',
      });
      assert.equal(manualGo.world_clock_advanced, true);
      assert.equal(manualGo.ready_events.length, 2);
      assert.equal(manualGo.ready_events[0]?.event_id, 'ev_declan_high');
      assert.equal(manualGo.next_clock_state.world_time, '19:15');

      // Freefall (2x multiplier) delays knocks that already fire under deep_immersive (0.75x).
      const freefall = resolveRulesetManifest(RULESET_PRESETS.immersive_world, {
        gravity: 'freefall',
        world_clock_mode: 'hybrid_auto',
      });
      const deep = resolveRulesetManifest(RULESET_PRESETS.immersive_world, {
        gravity: 'deep_immersive',
        world_clock_mode: 'hybrid_auto',
      });
      const baseNoCooldown = createWorldClockState({ external_events_queued: queued });
      const ffRes = evaluateWorldClockKnock({
        clock: baseNoCooldown,
        manifest: freefall,
        turns_delta: 4,
        world_minutes_delta: 10,
      });
      const deepRes = evaluateWorldClockKnock({
        clock: baseNoCooldown,
        manifest: deep,
        turns_delta: 4,
        world_minutes_delta: 10,
      });
      assert.equal(ffRes.ready_events.length, 0);
      assert.equal(deepRes.ready_events.length, 2);
      assert.equal(ffRes.force_scene_cut, false);
      assert.equal(deepRes.force_scene_cut, false);

      // Cooldown still blocks low priority even if stretch/time crossed, while high priority bypasses cooldown.
      const cooling = evaluateWorldClockKnock({
        clock: createWorldClockState({ knock_cooldown_turns: 5, external_events_queued: queued }),
        manifest: deep,
        turns_delta: 4,
        world_minutes_delta: 15,
      });
      assert.deepEqual(
        cooling.ready_events.map((e) => e.event_id),
        ['ev_declan_high'],
      );
      assert.deepEqual(
        cooling.waiting_events.map((e) => e.event_id),
        ['ev_courier_low'],
      );
    });
  });

  describe('Speed-1 live counters and micro-checkpoint trigger modes', () => {
    it('tracks live counters and emits ac_1-valid micro_checkpoint events across turns, energy, first_reached, and off', () => {
      let c = createKernelLiveCounters({
        episode_id: 'ep_user_1',
        active_scene_id: 'scene_apt',
        turn_start: 1,
      });
      c = recordKernelSignal(c, { kind: 'turn_completed' });
      c = recordKernelSignal(c, { kind: 'entity_mention', entity_id: 'marens_boutique', energy_delta: 2.5 });
      c = recordKernelSignal(c, { kind: 'emotion_shift', entity_id: 'reva', energy_delta: 1.5 });
      c = recordKernelSignal(c, { kind: 'scene_change', to_scene_id: 'scene_marens' });
      c = recordKernelSignal(c, { kind: 'rollback_undo', count: 2 });
      c = recordKernelSignal(c, { kind: 'model_switch', count: 1 });
      c = recordKernelSignal(c, { kind: 'quick_polish', count: 3 });
      c = recordKernelSignal(c, { kind: 'crystallized_fact', fact_ref: 'cr_booking_v2' });
      c = recordKernelSignal(c, { kind: 'working_note_ref', note_ref: 'wn_jacket' });

      const offManifest = resolveRulesetManifest(RULESET_PRESETS.immersive_world, {
        micro_checkpoint_trigger: { mode: 'off', turn_interval: null, energy_threshold: null },
      });
      assert.equal(evaluateMicroCheckpoint(c, offManifest).should_checkpoint, false);
      assert.throws(
        () =>
          emitMicroCheckpoint({
            counters: c,
            manifest: offManifest,
            session_id: SESSION_ID,
            project_id: PROJECT_ID,
            event_id: 'evt_should_fail',
            checkpoint_id: 'ckpt_fail',
            sequence: 1,
            timestamp: '2026-12-25T10:05:00.000Z',
            summary: 'Should not fire',
          }),
        WorldValidationError,
      );

      // Force manual_save succeeds even when trigger mode is off and sets silent=false.
      const manual = emitMicroCheckpoint({
        counters: c,
        manifest: offManifest,
        session_id: SESSION_ID,
        project_id: PROJECT_ID,
        event_id: 'evt_manual_1',
        checkpoint_id: 'ckpt_manual_1',
        sequence: 1,
        timestamp: '2026-12-25T10:05:00.000Z',
        summary: 'User clicked Save',
        force_reason: 'manual_save',
      });
      assert.equal(validateEvent(manual.event).ok, true);
      assert.equal(manual.event.payload.silent, false);
      assert.equal(manual.counters.turns_since_checkpoint, 0);
      assert.equal(manual.counters.user_energy_budget, 0);

      // Energy mode fires when energy_threshold hit even if turn_interval not met.
      const energyManifest = resolveRulesetManifest(RULESET_PRESETS.immersive_world, {
        micro_checkpoint_trigger: { mode: 'energy', turn_interval: null, energy_threshold: 4 },
      });
      const energyDec = evaluateMicroCheckpoint(c, energyManifest);
      assert.equal(energyDec.should_checkpoint, true);
      assert.equal(energyDec.reason, 'phase_shift');

      const emittedEnergy = emitMicroCheckpoint({
        counters: c,
        manifest: energyManifest,
        session_id: SESSION_ID,
        project_id: PROJECT_ID,
        event_id: 'evt_ckpt_energy',
        checkpoint_id: 'ckpt_energy_1',
        sequence: 2,
        timestamp: '2026-12-25T10:06:00.000Z',
        summary: 'Energy threshold micro-checkpoint',
        pcm_receipt_id: 'rcpt_ckpt_1',
      });
      assert.equal(validateEvent(emittedEnergy.event).ok, true);
      assert.equal(emittedEnergy.event.payload.silent, true);
      assert.equal(emittedEnergy.event.payload.reason, 'phase_shift');

      // Turns mode exact boundary check.
      const turnsManifest = resolveRulesetManifest(RULESET_PRESETS.immersive_world, {
        micro_checkpoint_trigger: { mode: 'turns', turn_interval: 3, energy_threshold: null },
      });
      let ct = createKernelLiveCounters({ episode_id: 'ep_t', active_scene_id: 's1' });
      ct = recordKernelSignal(ct, { kind: 'turn_completed' });
      ct = recordKernelSignal(ct, { kind: 'turn_completed' });
      assert.equal(evaluateMicroCheckpoint(ct, turnsManifest).should_checkpoint, false);
      ct = recordKernelSignal(ct, { kind: 'turn_completed' });
      const turnsDec = evaluateMicroCheckpoint(ct, turnsManifest);
      assert.equal(turnsDec.should_checkpoint, true);
      assert.equal(turnsDec.reason, 'turn_interval');

      // first_reached fires on energy first when turns lag behind.
      const firstManifest = resolveRulesetManifest(RULESET_PRESETS.immersive_world, {
        micro_checkpoint_trigger: { mode: 'first_reached', turn_interval: 15, energy_threshold: 3 },
      });
      const firstDec = evaluateMicroCheckpoint(c, firstManifest);
      assert.equal(firstDec.should_checkpoint, true);
      assert.deepEqual(firstDec.triggers_fired, ['energy']);
      assert.equal(firstDec.reason, 'phase_shift');
    });
  });

  describe('Two-Speed Boundary Analysis, Salience Tiering, Base Map Promotion & What-If Forks', () => {
    it('builds switchboard-gated Episode Close & Open packets, tiers hot/cold non-destructively, promotes v2, and forks What-If', () => {
      const baseMap = makeBaseMap();
      const baseSnapshot = JSON.stringify(baseMap);
      const report = seedRichReport(baseMap);
      const reportSnapshot = JSON.stringify(report);

      const bp = resolveEpisodeSource({
        episode_number: 1,
        user_candidates: [makeCandidate('user')],
      }).blueprint;
      const draftNext: EpisodeBlueprint = resolveEpisodeSource({
        episode_number: 2,
        ai_draft_candidates: [
          makeCandidate('ai_draft', {
            blueprint_id: 'bp_draft_2',
            episode_id: 'ep_draft_2',
            title: 'Aftermath Dinner',
            linked_base_map_node_ids: ['node_dinner'],
          }),
        ],
      }).blueprint;

      let counters = createKernelLiveCounters({
        episode_id: bp.episode_id,
        active_scene_id: 'scene_opening',
        turn_start: 1,
      });
      counters = recordKernelSignal(counters, { kind: 'turn_completed', turn: 15 });
      counters = recordKernelSignal(counters, {
        kind: 'entity_mention',
        entity_id: 'node_dinner',
        energy_delta: 4,
        count: 3,
      });
      counters = recordKernelSignal(counters, { kind: 'rollback_undo', count: 2 });
      counters = recordKernelSignal(counters, { kind: 'model_switch', count: 2 });
      counters = recordKernelSignal(counters, { kind: 'quick_polish', count: 3 });

      // Full switchboard ON (deep_immersive).
      const fullManifest = resolveRulesetManifest(RULESET_PRESETS.immersive_world, {
        gravity: 'deep_immersive',
      });
      const closeFull = buildEpisodeClosePacket({
        manifest: fullManifest,
        baseMap,
        currentReport: report,
        counters,
        episode_blueprint: bp,
        session_id: SESSION_ID,
        event_id: 'evt_ep_close_1',
        sequence: 50,
        timestamp: '2026-12-25T10:30:00.000Z',
        summary: 'Episode 1 closed at Maren boutique.',
        artifact_id: 'art_ep_1',
        receipt_id: 'rcpt_ep_1',
        next_episode_id: 'ep_draft_2',
        character_sheets: [
          {
            character_id: 'node_anya',
            target_path: 'characters.anya',
            importance_weight: 2,
            baseline_traits: { mood: 'calm', trust: 50 },
          },
        ],
        upcoming_drafts: [draftNext],
        working_notes: [
          {
            note_id: 'wn_expire',
            canonical_key: 'mood.fleeting',
            target_path: 'mood.fleeting',
            created_turn: 1,
            ttl_turns: 4,
            repeat_count: 1,
            category: 'flavor',
            summary: 'Fleeting glance',
          },
          {
            note_id: 'wn_promote',
            canonical_key: 'traits.fast_driving',
            target_path: 'traits.fast_driving',
            created_turn: 10,
            ttl_turns: 8,
            repeat_count: 3,
            category: 'personal',
            summary: 'Repeated fast driving',
          },
        ],
        hanging_threads: [
          { thread_id: 'th_declan', summary: 'Declan talk later', due_turn: 12, resolved: false },
          { thread_id: 'th_done', summary: 'Left apartment', due_turn: 2, resolved: true },
        ],
        room_knowledge_claims: [
          {
            claim_id: 'cl_leak',
            speaker_id: 'reva',
            secret_key: 'anya_income',
            allowed_entity_ids: ['anya'],
            privacy_tag: 'secret',
            disclosed_in_scene_id: 'scene_opening',
          },
          {
            claim_id: 'cl_ok',
            speaker_id: 'anya',
            secret_key: 'public_venue',
            allowed_entity_ids: ['anya', 'reva'],
            privacy_tag: 'public',
            disclosed_in_scene_id: 'scene_opening',
          },
        ],
      });

      assert.equal(validateEvent(closeFull.episode_closed_event).ok, true);
      assert.equal(verifyEpisodeClosePacket(closeFull), true);
      assert.equal(closeFull.analyzers.user_energy_map?.ranked_entities[0]?.entity_id, 'node_dinner');
      assert.equal(closeFull.analyzers.character_drift?.drifted_characters[0]?.field, 'mood');
      assert.deepEqual(closeFull.redrafted_draft_episode_ids, ['ep_draft_2']);
      assert.deepEqual(closeFull.analyzers.working_note_triage?.expired_ids, ['wn_expire']);
      assert.deepEqual(closeFull.analyzers.working_note_triage?.promotion_candidate_ids, ['wn_promote']);
      assert.deepEqual(
        closeFull.analyzers.hanging_threads?.due_threads.map((t) => t.thread_id),
        ['th_declan'],
      );
      assert.equal(closeFull.analyzers.secret_room_audit?.clean, false);
      assert.equal(closeFull.analyzers.secret_room_audit?.violations.length, 1);
      assert.deepEqual(closeFull.analyzers.undo_friction_signal?.signals, [
        'high_rollback_friction',
        'frequent_model_switching',
        'heavy_quick_polish_reliance',
      ]);

      // Salience tiering: cold entries preserved intact in report, excluded from hot view.
      assert.equal(closeFull.salience.preserved_in_storage, true);
      assert.equal(closeFull.salience.current_report_mutated, false);
      assert.ok(closeFull.salience.cold_entry_ids.includes('cr_cold_prop'));
      assert.ok(closeFull.salience.cold_entry_ids.includes('ov_anya_mood_1'));
      assert.ok(closeFull.salience.hot_entry_ids.includes('ov_dinner_status'));
      assert.ok(closeFull.salience.hot_entry_ids.includes('cr_booking_v2'));
      // Hot view preserves ancestor cr_booking_v1 so superseding chain stays valid!
      const hotReport = filterHotCurrentReport(baseMap, report, closeFull.salience);
      assert.equal(hotReport.entries.some((e) => e.entry_id === 'cr_cold_prop'), false);
      assert.equal(hotReport.entries.some((e) => e.entry_id === 'cr_booking_v1'), true);
      assert.equal(hotReport.entries.some((e) => e.entry_id === 'cr_booking_v2'), true);

      // Episode Open Smart Desk Writer Briefing excludes cold entries and refreshes next drafts.
      const openBriefing = buildEpisodeOpenBriefing({
        manifest: fullManifest,
        baseMap,
        currentReport: report,
        active_blueprint: bp,
        active_scene_id: 'scene_marens',
        active_npc_node_ids: ['node_anya', 'node_declan'],
        current_turn: 15,
        clock: createWorldClockState({ world_time: '19:00' }),
        generated_at: '2026-12-25T10:31:00.000Z',
        entity_energy: { node_dinner: 0.9 },
        npc_secrets: { node_anya: ['prepaid_receipt'] },
        hanging_threads: [{ thread_id: 'th_declan', summary: 'Talk later', due_turn: 12, resolved: false }],
        upcoming_drafts: [draftNext],
      });
      assert.equal(verifyEpisodeOpenBriefing(openBriefing), true);
      assert.ok(openBriefing.smart_desk.cold_entry_count_excluded >= 2);
      assert.deepEqual(openBriefing.refreshed_drafts[0]?.affected_by_ripple_entry_ids, ['ov_dinner_status']);
      assert.equal(openBriefing.knock_check.force_scene_cut, false);

      // Switchboard OFF returns strictly null for disabled analyzers.
      const allOffManifest = resolveRulesetManifest(RULESET_PRESETS.sandbox, {
        boundary_analysis: {
          user_energy_map: false,
          character_drift: false,
          divergence_ripple: false,
          working_note_triage: false,
          hanging_threads: false,
          secret_room_audit: false,
          undo_friction_signal: false,
        },
      });
      const closeOff = buildEpisodeClosePacket({
        manifest: allOffManifest,
        baseMap,
        currentReport: report,
        counters,
        episode_blueprint: bp,
        session_id: SESSION_ID,
        event_id: 'evt_ep_close_off',
        sequence: 51,
        timestamp: '2026-12-25T10:32:00.000Z',
        summary: 'All analyzers disabled.',
        artifact_id: 'art_off',
        receipt_id: 'rcpt_off',
      });
      assert.equal(verifyEpisodeClosePacket(closeOff), true);
      for (const value of Object.values(closeOff.analyzers)) {
        assert.equal(value, null);
      }
      assert.equal(validateEvent(closeOff.episode_closed_event).ok, true);

      // Base Map Promotion v1 -> v2 (zeroed overlay, v1 untouched).
      const promoted = promoteToBaseMap({
        baseMap,
        currentReport: report,
        promoted_at: '2026-12-25T11:00:00.000Z',
      });
      assert.equal(promoted.promoted_base_map.version, 2);
      assert.equal(promoted.fresh_report.entries.length, 0);
      assert.equal(promoted.effective_state.overlay_entry_count, 0);
      assert.equal(
        promoted.promoted_base_map.nodes['node_dinner']?.data['status'],
        'reassigned_to_reva',
      );
      assert.equal(promoted.effective_state.entries['world_facts.booking'] !== undefined, true);
      assert.equal(JSON.stringify(baseMap), baseSnapshot);
      assert.equal(JSON.stringify(report), reportSnapshot);

      // What-If Fork from earlier index recovers cold-archived entry intact without mutating v1.
      const fork = forkWhatIfTimeline({
        fork_id: 'fork_alt_turn_1',
        baseMap,
        currentReport: report,
        selector: { upToIndex: 2 },
        forked_at: '2026-12-25T11:05:00.000Z',
      });
      assert.equal(fork.report.entries.length, 3);
      assert.equal(fork.effective_state.entries['world_props.hallway_bulb']?.value, 'buzzing_fluorescent');
      assert.equal(fork.effective_state.entries['world_facts.booking'], undefined);
      assert.equal(JSON.stringify(baseMap), baseSnapshot);
      assert.equal(JSON.stringify(report), reportSnapshot);
    });
  });

  describe('Self-Red-Team / Prove-Your-Mistake Adversarial Suite', () => {
    it('blocks prototype pollution, unknown keys, negative deltas, and backward turns', () => {
      const baseMap = makeBaseMap();
      const manifest = resolveRulesetManifest(RULESET_PRESETS.immersive_world);

      // Prototype pollution in resolveEpisodeSource.
      const protoParams = JSON.parse('{"episode_number":1,"__proto__":{"polluted":true}}') as never;
      assert.throws(() => resolveEpisodeSource(protoParams), WorldValidationError);

      // Unknown / forbidden key in createWorldClockState.
      assert.throws(
        () => createWorldClockState({ evil_key: 1 } as never),
        WorldValidationError,
      );
      const protoClock = JSON.parse('{"__proto__":{"x":1}}') as never;
      assert.throws(() => createWorldClockState(protoClock), WorldValidationError);

      // Prototype pollution + negative energy + backward turn in recordKernelSignal.
      const c = createKernelLiveCounters({ episode_id: 'ep_1', active_scene_id: 's1', turn_start: 5 });
      assert.throws(
        () => recordKernelSignal(c, { kind: 'entity_mention', entity_id: '__proto__', energy_delta: 1 }),
        WorldValidationError,
      );
      assert.throws(
        () => recordKernelSignal(c, { kind: 'entity_mention', entity_id: 'ok', energy_delta: -0.5 }),
        WorldValidationError,
      );
      assert.throws(
        () => recordKernelSignal(c, { kind: 'entity_mention', entity_id: 'ok', energy_delta: Number.NaN }),
        WorldValidationError,
      );
      assert.throws(
        () => recordKernelSignal(c, { kind: 'turn_completed', turn: 3 }),
        WorldValidationError,
      );
      assert.throws(
        () => recordKernelSignal(c, { kind: 'turn_completed', extra: true } as never),
        WorldValidationError,
      );

      // Unfrozen forged BaseMap rejected everywhere.
      const unfrozen = JSON.parse(JSON.stringify(baseMap)) as BaseMap;
      const report = createCurrentReport(baseMap);
      assert.throws(
        () => evaluateSalienceTiering({ baseMap: unfrozen, currentReport: report, current_turn: 10 }),
        (err: unknown) =>
          err instanceof WorldValidationError && err.issues.some((i) => i.code === 'BASE_MAP_IMMUTABLE'),
      );
      assert.throws(
        () => promoteToBaseMap({ baseMap: unfrozen, currentReport: report, promoted_at: '2026-12-25T10:00:00.000Z' }),
        WorldValidationError,
      );
      assert.throws(
        () => evaluateWorldClockKnock({ clock: createWorldClockState(), manifest, turns_delta: -1 }),
        WorldValidationError,
      );
    });

    it('detects spoofed/tampered Episode Close & Open boundary packets and switchboard bypass attempts', () => {
      const baseMap = makeBaseMap();
      const report = seedRichReport(baseMap);
      const bp = resolveEpisodeSource({
        episode_number: 1,
        user_candidates: [makeCandidate('user')],
      }).blueprint;
      const counters = createKernelLiveCounters({
        episode_id: bp.episode_id,
        active_scene_id: 'scene_opening',
        turn_start: 1,
      });
      const offManifest = resolveRulesetManifest(RULESET_PRESETS.sandbox, {
        boundary_analysis: { secret_room_audit: false },
      });
      const packet = buildEpisodeClosePacket({
        manifest: offManifest,
        baseMap,
        currentReport: report,
        counters,
        episode_blueprint: bp,
        session_id: SESSION_ID,
        event_id: 'evt_spoof_1',
        sequence: 1,
        timestamp: '2026-12-25T10:30:00.000Z',
        summary: 'Integrity test',
        artifact_id: 'art_1',
        receipt_id: 'rcpt_1',
      });
      assert.equal(verifyEpisodeClosePacket(packet), true);

      // Tamper summary in episode_closed_event without updating hash.
      const tampered = structuredClone(packet) as unknown as Record<string, unknown>;
      ((tampered['episode_closed_event'] as Record<string, unknown>)['payload'] as Record<string, unknown>)['summary'] =
        'FORGED SUMMARY';
      assert.equal(verifyEpisodeClosePacket(tampered), false);

      // Recompute hash with spoofed non-null disabled analyzer -> STILL rejected by switchboard invariant!
      const spoofedSw = structuredClone(packet) as unknown as Record<string, unknown>;
      (spoofedSw['analyzers'] as Record<string, unknown>)['secret_room_audit'] = {
        checked_claims: 0,
        violations: [],
        clean: true,
      };
      spoofedSw['integrity_hash'] = canonicalPacketHash(spoofedSw);
      assert.equal(verifyEpisodeClosePacket(spoofedSw), false);

      // Verify Episode Open briefing tamper detection.
      const briefing = buildEpisodeOpenBriefing({
        manifest: offManifest,
        baseMap,
        currentReport: report,
        active_blueprint: bp,
        active_scene_id: 'scene_opening',
        active_npc_node_ids: ['node_anya'],
        current_turn: 2,
        clock: createWorldClockState(),
        generated_at: '2026-12-25T10:31:00.000Z',
      });
      assert.equal(verifyEpisodeOpenBriefing(briefing), true);
      const forgedBriefing = structuredClone(briefing) as unknown as Record<string, unknown>;
      (forgedBriefing['smart_desk'] as Record<string, unknown>)['cold_entry_count_excluded'] = 999;
      assert.equal(verifyEpisodeOpenBriefing(forgedBriefing), false);
    });

    it('preserves multi-level nested crystallized gap subtrees during Base Map Promotion (deep-folding bug probe)', () => {
      const baseMap = makeBaseMap();
      let report = createCurrentReport(baseMap);
      // 3-level nested crystallized paths: root primitive sibling, mid object, and deep object.
      report = appendOverlayEntry(report, baseMap, {
        entry_id: 'g_top_prim',
        canonical_key: 'world_x.flag',
        entry_kind: 'crystallization',
        category: 'structural',
        link: { kind: 'world_gap', gap_key: 'g_1' },
        target_path: 'world_x.flag',
        operation: 'set',
        previous_value: null,
        new_value: true,
        canon_basis: 'gap_crystallized',
        epistemic_status: 'confirmed_fact',
        relevance_reason: 'Top-level sibling forcing group prefix world_x',
        episode_id: 'ep_1',
        turn: 1,
        timestamp: '2026-12-25T10:01:00.000Z',
      });
      report = appendOverlayEntry(report, baseMap, {
        entry_id: 'g_mid_obj',
        canonical_key: 'world_x.sub',
        entry_kind: 'crystallization',
        category: 'prop',
        link: { kind: 'world_gap', gap_key: 'g_2' },
        target_path: 'world_x.sub',
        operation: 'set',
        previous_value: null,
        new_value: { alpha: 1 },
        canon_basis: 'gap_crystallized',
        epistemic_status: 'confirmed_fact',
        relevance_reason: 'Mid-level object under world_x.sub',
        episode_id: 'ep_1',
        turn: 2,
        timestamp: '2026-12-25T10:02:00.000Z',
      });
      report = appendOverlayEntry(report, baseMap, {
        entry_id: 'g_deep_obj',
        canonical_key: 'world_x.sub.deep',
        entry_kind: 'crystallization',
        category: 'prop',
        link: { kind: 'world_gap', gap_key: 'g_3' },
        target_path: 'world_x.sub.deep',
        operation: 'set',
        previous_value: null,
        new_value: { beta: 2 },
        canon_basis: 'gap_crystallized',
        epistemic_status: 'confirmed_fact',
        relevance_reason: 'Deep object under world_x.sub.deep',
        episode_id: 'ep_1',
        turn: 3,
        timestamp: '2026-12-25T10:03:00.000Z',
      });

      const promoted = promoteToBaseMap({
        baseMap,
        currentReport: report,
        promoted_at: '2026-12-25T11:00:00.000Z',
      });
      const promotedTree = promoted.effective_state.resolved_tree as Record<string, unknown>;
      assert.deepEqual(promotedTree['world_x'], {
        flag: true,
        sub: { alpha: 1, deep: { beta: 2 } },
      });
    });

    it('rejects unknown/forbidden keys inside boundary analyzer inputs and enforces Base Map immutability', () => {
      const baseMap = makeBaseMap();
      const report = seedRichReport(baseMap);
      const bp = resolveEpisodeSource({
        episode_number: 1,
        user_candidates: [makeCandidate('user')],
      }).blueprint;
      const counters = createKernelLiveCounters({
        episode_id: bp.episode_id,
        active_scene_id: 'scene_opening',
        turn_start: 1,
      });
      const manifest = resolveRulesetManifest(RULESET_PRESETS.immersive_world);

      const protoSheet = JSON.parse(
        '{"character_id":"node_anya","target_path":"characters.anya","importance_weight":1,"baseline_traits":{"__proto__":"evil"}}',
      );
      assert.throws(
        () =>
          buildEpisodeClosePacket({
            manifest,
            baseMap,
            currentReport: report,
            counters,
            episode_blueprint: bp,
            session_id: SESSION_ID,
            event_id: 'evt_bad_sheet',
            sequence: 1,
            timestamp: '2026-12-25T10:30:00.000Z',
            summary: 'Bad sheet',
            artifact_id: 'a1',
            receipt_id: 'r1',
            character_sheets: [protoSheet],
          }),
        WorldValidationError,
      );

      // Unknown field on salience policy rejected.
      assert.throws(
        () =>
          evaluateSalienceTiering({
            baseMap,
            currentReport: report,
            current_turn: 5,
            policy: { bogus: 1 } as never,
          }),
        WorldValidationError,
      );

      // Confirm Base Map v1 stays untouched after merge and salience calls.
      const eff = mergeEffectiveWorldState(baseMap, report);
      assert.equal(eff.project_id, PROJECT_ID);
      assert.equal(baseMap.nodes['node_anya']?.data['mood'], 'calm');

      // Pure-JS SHA-256 matches Node crypto SHA-256 exactly.
      const sample = { b: 2, a: 'hello-zylo-π', nested: { z: true, y: null } };
      const expectedDigest = `sha256:${createHash('sha256').update('{"a":"hello-zylo-π","b":2,"nested":{"y":null,"z":true}}').digest('hex')}`;
      assert.equal(canonicalPacketHash(sample), expectedDigest);

      // Invalid privacy_tag and unknown keys rejected across remaining entrypoints.
      assert.throws(
        () =>
          buildEpisodeClosePacket({
            manifest,
            baseMap,
            currentReport: report,
            counters,
            episode_blueprint: bp,
            session_id: SESSION_ID,
            event_id: 'evt_bad_priv',
            sequence: 1,
            timestamp: '2026-12-25T10:30:00.000Z',
            summary: 'Bad privacy',
            artifact_id: 'a1',
            receipt_id: 'r1',
            room_knowledge_claims: [
              {
                claim_id: 'c1',
                speaker_id: 'anya',
                secret_key: 'k',
                allowed_entity_ids: ['anya'],
                privacy_tag: 'classified' as never,
                disclosed_in_scene_id: 's1',
              },
            ],
          }),
        WorldValidationError,
      );
      assert.throws(
        () =>
          evaluateWorldClockKnock({
            clock: createWorldClockState(),
            manifest,
            force_scene_cut: true,
          } as never),
        WorldValidationError,
      );
      assert.throws(
        () =>
          emitMicroCheckpoint({
            counters,
            manifest,
            session_id: SESSION_ID,
            project_id: PROJECT_ID,
            event_id: 'e1',
            checkpoint_id: 'c1',
            sequence: 1,
            timestamp: '2026-12-25T10:30:00.000Z',
            summary: 'x',
            force_reason: 'manual_save',
            spoofed: true,
          } as never),
        WorldValidationError,
      );
      assert.throws(
        () =>
          forkWhatIfTimeline({
            fork_id: 'f1',
            baseMap,
            currentReport: report,
            selector: { upToIndex: 0 },
            forked_at: '2026-12-25T10:30:00.000Z',
            extra: 1,
          } as never),
        WorldValidationError,
      );
      assert.throws(
        () =>
          buildEpisodeOpenBriefing({
            manifest,
            baseMap,
            currentReport: report,
            active_blueprint: bp,
            active_scene_id: 'scene_opening',
            active_npc_node_ids: ['__proto__'],
            current_turn: 2,
            clock: createWorldClockState(),
            generated_at: '2026-12-25T10:31:00.000Z',
          }),
        WorldValidationError,
      );

      // Hash-recomputed extra injected field on close packet MUST be rejected.
      const packetOk = buildEpisodeClosePacket({
        manifest,
        baseMap,
        currentReport: report,
        counters,
        episode_blueprint: bp,
        session_id: SESSION_ID,
        event_id: 'evt_ok_inj',
        sequence: 1,
        timestamp: '2026-12-25T10:30:00.000Z',
        summary: 'ok',
        artifact_id: 'a2',
        receipt_id: 'r2',
      });
      const injected = structuredClone(packetOk) as unknown as Record<string, unknown>;
      injected['extra_field'] = 'spoof';
      injected['integrity_hash'] = canonicalPacketHash(injected);
      assert.equal(verifyEpisodeClosePacket(injected), false);
    });
  });
});
