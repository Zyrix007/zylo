import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  InMemoryPcmStore,
  RULESET_PRESETS,
  WorldValidationError,
  ZYLO_HANDOFF_ENVELOPE_FORMAT,
  ZYLO_HANDOFF_RECORD_TAG,
  appendOverlayEntry,
  buildEpisodeClosePacket,
  createBaseMap,
  createCurrentReport,
  createDualProjection,
  createHandoffWorkingNote,
  createKernelLiveCounters,
  evaluateHandoffTrigger,
  executeHandoffTrigger,
  executeWorkingNoteTriage,
  isHandoffNoteExpired,
  loadActiveHandoffNotes,
  projectCurrentReportForProvider,
  projectDualValue,
  projectEffectiveWorldStateForProvider,
  projectHandoffNoteForProvider,
  recordKernelSignal,
  refreshHandoffWorkingNote,
  resolveEpisodeSource,
  resolveRulesetManifest,
  sweepExpiredHandoffNotes,
  validateDualProjectionPayload,
  validateEvent,
  validateHandoffWorkingNote,
  type BaseMap,
  type EmotionShiftEvent,
  type SceneChangeEvent,
  type StoredHandoffWorkingNote,
} from '../src/index.js';

const PROJECT_ID = 'proj_a1da0261-612d-44ec-b7b0-540895d6b7a3';
const TASK_ID = 'task_ac5_handoffs';
const SESSION_ID = 'sess_ac5_001';
const EPISODE_ID = 'ep_ac5_001';
const RAW_MATURE_MARKER = 'RAW_EXPLICIT_LOCAL_ONLY_TOKEN_987';

function makeBaseMap(): BaseMap {
  return createBaseMap({
    schema_version: '1.0.0',
    base_map_id: 'bmap_ac5_v1',
    project_id: PROJECT_ID,
    version: 1,
    title: 'Ac5 Test World',
    created_at: '2026-12-25T13:00:00.000Z',
    nodes: {
      node_anya: {
        node_id: 'node_anya',
        kind: 'character',
        target_path: 'characters.anya',
        title: 'Anya',
        structural: true,
        data: { mood: 'calm', location: 'apartment' },
      },
      node_reva: {
        node_id: 'node_reva',
        kind: 'character',
        target_path: 'characters.reva',
        title: 'Reva',
        structural: true,
        data: { mood: 'composed', location: 'boutique' },
      },
    },
  });
}

function makeSceneChange(
  overrides: Partial<SceneChangeEvent['payload']> = {},
): SceneChangeEvent {
  return {
    schema_version: '1.0.0',
    event_id: 'evt_sc_1',
    session_id: SESSION_ID,
    project_id: PROJECT_ID,
    episode_id: EPISODE_ID,
    sequence: 10,
    turn: 5,
    timestamp: '2026-12-25T13:05:00.000Z',
    source: { layer: 'kernel' },
    type: 'scene_change',
    payload: {
      from_scene_id: 'scene_apt',
      to_scene_id: 'scene_boutique',
      location_id: 'loc_marens',
      location_name: "Maren's Boutique",
      participants: ['node_anya', 'node_reva'],
      transition: 'location_move',
      ...overrides,
    },
  };
}

function makeEmotionShift(
  overrides: Partial<EmotionShiftEvent['payload']> = {},
): EmotionShiftEvent {
  return {
    schema_version: '1.0.0',
    event_id: 'evt_em_1',
    session_id: SESSION_ID,
    project_id: PROJECT_ID,
    episode_id: EPISODE_ID,
    sequence: 11,
    turn: 6,
    timestamp: '2026-12-25T13:06:00.000Z',
    source: { layer: 'kernel' },
    type: 'emotion_shift',
    payload: {
      entity_id: 'node_reva',
      from_emotion: 'guarded',
      to_emotion: 'vulnerable',
      intensity: 0.85,
      ...overrides,
    },
  };
}

describe('ac_5 Working Note TTL, Automatic Handoff Triggers, Triage Executor & Dual-Projection', () => {
  describe('Dual-Projection & Provider-Tier Filtering (mem_7a07ef93)', () => {
    it('routes full_detail to permissive, standard_summary/clinical to standard, and strictly clinical_summary to strict with zero leakage', () => {
      const dual = createDualProjection({
        full_detail: { prose: RAW_MATURE_MARKER, intimacy_level: 'explicit' },
        standard_summary: 'PG-13 summary: shared an intimate evening after honest conversation.',
        clinical_summary: 'Milestone: mutual trust increased; boundary agreement affirmed; aftermath calm.',
        sensitive: true,
        explicit_tokens_redacted: [RAW_MATURE_MARKER],
      });

      const perm = projectDualValue(dual, 'permissive');
      assert.equal(perm.projection_mode, 'full');
      assert.equal(perm.abstracted, false);
      assert.deepEqual(perm.value, { prose: RAW_MATURE_MARKER, intimacy_level: 'explicit' });

      const std = projectDualValue(dual, 'standard');
      assert.equal(std.projection_mode, 'standard');
      assert.equal(std.abstracted, true);
      assert.equal(JSON.stringify(std).includes(RAW_MATURE_MARKER), false);

      const strict = projectDualValue(dual, 'strict');
      assert.equal(strict.projection_mode, 'clinical');
      assert.equal(strict.abstracted, true);
      assert.equal(strict.value, 'Milestone: mutual trust increased; boundary agreement affirmed; aftermath calm.');
      assert.equal(JSON.stringify(strict).includes(RAW_MATURE_MARKER), false);
      assert.equal(JSON.stringify(strict).includes('full_detail'), false);
      assert.equal(JSON.stringify(strict).includes('explicit_tokens_redacted'), false);

      // Non-sensitive dual projection still gives clinical_summary to strict, full_detail to standard/permissive.
      const nonSens = createDualProjection({
        full_detail: 'Detailed dialogue beat over coffee',
        clinical_summary: 'Brief check-in occurred',
        sensitive: false,
      });
      assert.equal(projectDualValue(nonSens, 'standard').value, 'Detailed dialogue beat over coffee');
      assert.equal(projectDualValue(nonSens, 'strict').value, 'Brief check-in occurred');

      // CurrentReport + EffectiveWorldState provider projection leaves original report & BaseMap untouched.
      const baseMap = makeBaseMap();
      const baseSnap = JSON.stringify(baseMap);
      let report = createCurrentReport(baseMap);
      report = appendOverlayEntry(report, baseMap, {
        entry_id: 'cr_intimate_1',
        canonical_key: 'relationships.anya_reva_milestone',
        entry_kind: 'crystallization',
        category: 'personal',
        link: { kind: 'world_gap', gap_key: 'gap_milestone' },
        target_path: 'relationships.anya_reva_milestone',
        operation: 'set',
        previous_value: null,
        new_value: dual as unknown as import('../src/index.js').JsonValue,
        canon_basis: 'gap_crystallized',
        epistemic_status: 'confirmed_fact',
        relevance_reason: 'Relationship milestone',
        episode_id: EPISODE_ID,
        turn: 7,
        timestamp: '2026-12-25T13:07:00.000Z',
      });
      const reportSnap = JSON.stringify(report);

      const strictState = projectEffectiveWorldStateForProvider(baseMap, report, 'strict');
      assert.equal(
        strictState.entries['relationships.anya_reva_milestone']?.value,
        'Milestone: mutual trust increased; boundary agreement affirmed; aftermath calm.',
      );
      assert.equal(JSON.stringify(strictState).includes(RAW_MATURE_MARKER), false);
      assert.equal(JSON.stringify(baseMap), baseSnap);
      assert.equal(JSON.stringify(report), reportSnap);

      // Even non-wrapped nested full_detail / explicit_tokens_redacted keys are stripped in strict mode.
      const reportSneaky = appendOverlayEntry(createCurrentReport(baseMap), baseMap, {
        entry_id: 'cr_sneaky',
        canonical_key: 'world_notes.raw_leak',
        entry_kind: 'crystallization',
        category: 'flavor',
        link: { kind: 'world_gap', gap_key: 'gap_sneaky' },
        target_path: 'world_notes.raw_leak',
        operation: 'set',
        previous_value: null,
        new_value: { safe: 'kept', full_detail: RAW_MATURE_MARKER, explicit_tokens_redacted: ['x'] },
        canon_basis: 'gap_crystallized',
        epistemic_status: 'model_claim',
        relevance_reason: 'Sneaky nested key test',
        episode_id: EPISODE_ID,
        turn: 8,
        timestamp: '2026-12-25T13:08:00.000Z',
      });
      const sneakyStrict = projectCurrentReportForProvider(baseMap, reportSneaky, 'strict');
      assert.deepEqual(sneakyStrict.entries[0]?.new_value, { safe: 'kept' });
      assert.equal(JSON.stringify(sneakyStrict).includes(RAW_MATURE_MARKER), false);
    });
  });

  describe('Automatic Handoff Triggers (model_switch, scene_shift, vibe_shift, manual)', () => {
    it('evaluates triggers deterministically, emits ac_1-valid micro_checkpoints, and defaults projection to standard', async () => {
      const store = new InMemoryPcmStore({ now: () => '2026-12-25T13:10:00.000Z' });
      const manifest = resolveRulesetManifest(RULESET_PRESETS.immersive_world);

      // No-op triggers leave zero PCM writes.
      const noopRes = await executeHandoffTrigger({
        pcmStore: store,
        manifest,
        trigger: {
          model_switch: { from_model_id: 'local-llama', to_model_id: 'local-llama' },
          scene_change: makeSceneChange({
            from_scene_id: 'scene_apt',
            to_scene_id: 'scene_apt',
            transition: 'cut',
            triggers_handoff: false,
          }),
          emotion_shift: makeEmotionShift({ intensity: 0.3 }),
        },
        handoff_id: 'hf_noop',
        project_id: PROJECT_ID,
        task_id: TASK_ID,
        episode_id: EPISODE_ID,
        current_turn: 5,
        active_scene_id: 'scene_apt',
        active_mood: 'calm',
        subtext_summary: 'No-op',
        timestamp: '2026-12-25T13:10:00.000Z',
      });
      assert.equal(noopRes.decision.should_handoff, false);
      assert.equal(noopRes.stored, undefined);
      assert.equal((await store.searchMemories({ project_id: PROJECT_ID })).length, 0);

      // model_switch with sensitive dual projection (no target_provider_tier => defaults safely to 'standard').
      const dual = createDualProjection({
        full_detail: RAW_MATURE_MARKER,
        clinical_summary: 'Trust deepened after mature beat; switching to plot-focused model.',
        sensitive: true,
      });
      const msRes = await executeHandoffTrigger({
        pcmStore: store,
        manifest,
        trigger: { model_switch: { from_model_id: 'local-permissive', to_model_id: 'strict-frontier' } },
        handoff_id: 'hf_ms_1',
        project_id: PROJECT_ID,
        task_id: TASK_ID,
        episode_id: EPISODE_ID,
        current_turn: 6,
        active_scene_id: 'scene_boutique',
        active_mood: 'charged',
        subtext_summary: 'Safe handoff summary',
        dual_projection: dual,
        timestamp: '2026-12-25T13:10:00.000Z',
        checkpoint: {
          session_id: SESSION_ID,
          event_id: 'evt_ckpt_ms_1',
          checkpoint_id: 'ckpt_ms_1',
          sequence: 20,
          turn_start: 1,
          summary: 'Silent model-switch handoff checkpoint',
        },
      });
      assert.equal(msRes.decision.primary_reason, 'model_switch');
      assert.equal(msRes.projected_note?.provider_tier, 'standard');
      assert.equal(JSON.stringify(msRes.projected_note).includes(RAW_MATURE_MARKER), false);
      assert.equal(msRes.micro_checkpoint_event?.payload.reason, 'model_switch');
      assert.equal(msRes.micro_checkpoint_event?.payload.silent, true);
      assert.equal(validateEvent(msRes.micro_checkpoint_event).ok, true);
      assert.equal(msRes.micro_checkpoint_event?.payload.working_note_ref, msRes.stored?.memory_id);

      // scene_shift (location_move)
      const scRes = await executeHandoffTrigger({
        pcmStore: store,
        manifest,
        trigger: { scene_change: makeSceneChange() },
        handoff_id: 'hf_sc_1',
        project_id: PROJECT_ID,
        task_id: TASK_ID,
        episode_id: EPISODE_ID,
        current_turn: 7,
        active_scene_id: 'scene_boutique',
        active_mood: 'playful',
        subtext_summary: 'Arrived at boutique.',
        timestamp: '2026-12-25T13:11:00.000Z',
        checkpoint: {
          session_id: SESSION_ID,
          event_id: 'evt_ckpt_sc_1',
          checkpoint_id: 'ckpt_sc_1',
          sequence: 21,
          turn_start: 6,
          summary: 'Scene move checkpoint',
        },
      });
      assert.equal(scRes.decision.primary_reason, 'scene_shift');
      assert.equal(validateEvent(scRes.micro_checkpoint_event).ok, true);

      // vibe_shift (high intensity emotion_shift -> checkpoint reason 'phase_shift')
      const vsRes = await executeHandoffTrigger({
        pcmStore: store,
        manifest,
        trigger: { emotion_shift: makeEmotionShift({ intensity: 0.9 }) },
        handoff_id: 'hf_vs_1',
        project_id: PROJECT_ID,
        task_id: TASK_ID,
        episode_id: EPISODE_ID,
        current_turn: 8,
        active_scene_id: 'scene_boutique',
        active_mood: 'vulnerable',
        subtext_summary: 'Emotional shift.',
        timestamp: '2026-12-25T13:12:00.000Z',
        checkpoint: {
          session_id: SESSION_ID,
          event_id: 'evt_ckpt_vs_1',
          checkpoint_id: 'ckpt_vs_1',
          sequence: 22,
          turn_start: 7,
          summary: 'Vibe shift checkpoint',
        },
      });
      assert.equal(vsRes.decision.primary_reason, 'vibe_shift');
      assert.equal(vsRes.micro_checkpoint_event?.payload.reason, 'phase_shift');
      assert.equal(vsRes.micro_checkpoint_event?.payload.silent, true);
      assert.equal(validateEvent(vsRes.micro_checkpoint_event).ok, true);

      // manual trigger -> silent=false, reason='manual_save'
      const manRes = await executeHandoffTrigger({
        pcmStore: store,
        manifest,
        trigger: { manual: true },
        handoff_id: 'hf_man_1',
        project_id: PROJECT_ID,
        task_id: TASK_ID,
        episode_id: EPISODE_ID,
        current_turn: 9,
        active_scene_id: 'scene_boutique',
        active_mood: 'steady',
        subtext_summary: 'Manual save handoff.',
        timestamp: '2026-12-25T13:13:00.000Z',
        checkpoint: {
          session_id: SESSION_ID,
          event_id: 'evt_ckpt_man_1',
          checkpoint_id: 'ckpt_man_1',
          sequence: 23,
          turn_start: 8,
          summary: 'Manual handoff',
        },
      });
      assert.equal(manRes.decision.primary_reason, 'manual');
      assert.equal(manRes.micro_checkpoint_event?.payload.silent, false);
      assert.equal(manRes.micro_checkpoint_event?.payload.reason, 'manual_save');
      assert.equal(validateEvent(manRes.micro_checkpoint_event).ok, true);
    });
  });

  describe('Turn-Based TTL Budget Engine & >100-Note Auto-Pagination', () => {
    it('enforces exact expiration boundaries, refreshes TTL, sweeps idempotently, and paginates past 100 notes', async () => {
      const store = new InMemoryPcmStore({ now: () => '2026-12-25T13:20:00.000Z' });
      const manifest = resolveRulesetManifest(RULESET_PRESETS.immersive_world, {
        handoff_note_ttl_turns: 4,
      });

      const note = createHandoffWorkingNote(
        {
          handoff_id: 'hf_ttl_1',
          project_id: PROJECT_ID,
          task_id: TASK_ID,
          episode_id: EPISODE_ID,
          reason: 'manual',
          created_turn: 5,
          active_scene_id: 's1',
          active_mood: 'tense',
          subtext_summary: 'Temporary mood note',
          created_at: '2026-12-25T13:20:00.000Z',
        },
        manifest,
      );
      assert.equal(note.expires_at_turn, 9);
      assert.equal(isHandoffNoteExpired(note, 8), false);
      assert.equal(isHandoffNoteExpired(note, 9), true);

      const refreshed = refreshHandoffWorkingNote(note, 8, 5);
      assert.equal(refreshed.last_refreshed_turn, 8);
      assert.equal(refreshed.expires_at_turn, 13);
      assert.throws(() => refreshHandoffWorkingNote(refreshed, 7), WorldValidationError);

      // Seed 135 handoff notes (105 expiring at turn 10, 30 surviving until turn 20) + 1 non-handoff working_note.
      await store.createMemory({
        content: 'Plain unstructured working note.',
        type: 'working_note',
        scope: 'task',
        project_id: PROJECT_ID,
        task_id: TASK_ID,
        tags: ['zylo', ZYLO_HANDOFF_RECORD_TAG],
      });
      for (let i = 0; i < 135; i++) {
        const isExpiring = i < 105;
        await executeHandoffTrigger({
          pcmStore: store,
          manifest,
          trigger: { manual: true },
          handoff_id: `hf_bulk_${i}`,
          project_id: PROJECT_ID,
          task_id: TASK_ID,
          episode_id: EPISODE_ID,
          current_turn: isExpiring ? 5 : 16,
          ttl_turns_override: 4,
          active_scene_id: 's1',
          active_mood: 'calm',
          subtext_summary: `Bulk note ${i}`,
          timestamp: '2026-12-25T13:20:00.000Z',
        });
      }

      const sweep1 = await sweepExpiredHandoffNotes({
        pcmStore: store,
        project_id: PROJECT_ID,
        task_id: TASK_ID,
        current_turn: 10,
      });
      assert.equal(sweep1.scanned_count, 135);
      assert.equal(sweep1.expired_memory_ids.length, 105);
      assert.equal(sweep1.retained_memory_ids.length, 30);
      assert.equal(sweep1.skipped_non_handoff_count, 1);
      assert.equal(sweep1.idempotent_no_op, false);

      // Second sweep at same turn is strictly idempotent.
      const sweep2 = await sweepExpiredHandoffNotes({
        pcmStore: store,
        project_id: PROJECT_ID,
        task_id: TASK_ID,
        current_turn: 10,
      });
      assert.equal(sweep2.expired_memory_ids.length, 0);
      assert.equal(sweep2.retained_memory_ids.length, 30);
      assert.equal(sweep2.idempotent_no_op, true);
    });
  });

  describe('Episode Close Triage Executor (ac_4 -> ac_5 end-to-end)', () => {
    it('executes expire, promote_to_current_report (preserving provenance & dual_projection), and retain idempotently', async () => {
      const baseMap = makeBaseMap();
      const baseSnap = JSON.stringify(baseMap);
      const report = createCurrentReport(baseMap);
      const store = new InMemoryPcmStore({ now: () => '2026-12-25T13:30:00.000Z' });
      const manifest = resolveRulesetManifest(RULESET_PRESETS.immersive_world, {
        handoff_note_ttl_turns: 4,
      });

      const expRes = await executeHandoffTrigger({
        pcmStore: store,
        manifest,
        trigger: { manual: true },
        handoff_id: 'hf_triage_exp',
        project_id: PROJECT_ID,
        task_id: TASK_ID,
        episode_id: EPISODE_ID,
        current_turn: 1,
        active_scene_id: 's1',
        active_mood: 'fleeting',
        subtext_summary: 'Temporary sigh',
        canonical_key: 'mood.fleeting',
        target_path: 'world_moods.fleeting',
        category: 'flavor',
        timestamp: '2026-12-25T13:30:00.000Z',
      });

      const promoDual = createDualProjection({
        full_detail: RAW_MATURE_MARKER,
        clinical_summary: 'Recurring personal boundary reaffirmed across scenes.',
        sensitive: true,
      });
      const promoRes = await executeHandoffTrigger({
        pcmStore: store,
        manifest,
        trigger: { manual: true },
        handoff_id: 'hf_triage_promo',
        project_id: PROJECT_ID,
        task_id: TASK_ID,
        episode_id: EPISODE_ID,
        current_turn: 4,
        active_scene_id: 's2',
        active_mood: 'steady',
        subtext_summary: 'Recurring trust shift',
        dual_projection: promoDual,
        canonical_key: 'traits.anya_boundary',
        target_path: 'world_traits.anya_boundary',
        category: 'personal',
        epistemic_status: 'model_claim',
        repeat_count: 3,
        timestamp: '2026-12-25T13:31:00.000Z',
      });

      const retRes = await executeHandoffTrigger({
        pcmStore: store,
        manifest,
        trigger: { manual: true },
        handoff_id: 'hf_triage_ret',
        project_id: PROJECT_ID,
        task_id: TASK_ID,
        episode_id: EPISODE_ID,
        current_turn: 5,
        active_scene_id: 's2',
        active_mood: 'alert',
        subtext_summary: 'Pending promise',
        canonical_key: 'threads.talk_later',
        target_path: 'world_threads.talk_later',
        category: 'personal',
        timestamp: '2026-12-25T13:32:00.000Z',
      });

      const bp = resolveEpisodeSource({
        episode_number: 1,
        user_candidates: [
          {
            blueprint_id: 'bp_1',
            episode_id: EPISODE_ID,
            title: 'Ep 1',
            source_tier: 'user',
            summary: 'Test',
            soft_beats: ['b1'],
            hook_facts: ['f1'],
            target_scene_ids: ['s1'],
          },
        ],
      }).blueprint;

      let counters = createKernelLiveCounters({ episode_id: EPISODE_ID, active_scene_id: 's2', turn_start: 1 });
      counters = recordKernelSignal(counters, { kind: 'turn_completed', turn: 6 });

      const closePacket = buildEpisodeClosePacket({
        manifest,
        baseMap,
        currentReport: report,
        counters,
        episode_blueprint: bp,
        session_id: SESSION_ID,
        event_id: 'evt_ep_close_ac5',
        sequence: 30,
        timestamp: '2026-12-25T13:35:00.000Z',
        summary: 'Close for ac_5 triage',
        artifact_id: 'art_ac5_1',
        receipt_id: 'rcpt_ac5_1',
        working_notes: [
          {
            note_id: expRes.stored!.memory_id,
            canonical_key: 'mood.fleeting',
            target_path: 'world_moods.fleeting',
            created_turn: 1,
            ttl_turns: 4,
            repeat_count: 1,
            category: 'flavor',
            summary: 'Temporary sigh',
          },
          {
            note_id: promoRes.stored!.memory_id,
            canonical_key: 'traits.anya_boundary',
            target_path: 'world_traits.anya_boundary',
            created_turn: 4,
            ttl_turns: 4,
            repeat_count: 3,
            category: 'personal',
            summary: 'Recurring trust shift',
          },
          {
            note_id: retRes.stored!.memory_id,
            canonical_key: 'threads.talk_later',
            target_path: 'world_threads.talk_later',
            created_turn: 5,
            ttl_turns: 4,
            repeat_count: 1,
            category: 'personal',
            summary: 'Pending promise',
          },
        ],
      });

      const triage = closePacket.analyzers.working_note_triage!;
      const exec1 = await executeWorkingNoteTriage({
        triage,
        pcmStore: store,
        baseMap,
        currentReport: report,
        manifest,
        task_id: TASK_ID,
        session_id: SESSION_ID,
        episode_id: EPISODE_ID,
        current_turn: 6,
        timestamp: '2026-12-25T13:36:00.000Z',
        starting_sequence: 31,
        event_id_prefix: 'evt_triage_wd',
      });

      assert.equal(exec1.base_map_mutated, false);
      assert.equal(exec1.archived_memory_ids.length, 2);
      assert.deepEqual(exec1.promoted_entry_ids, ['cr_promo_hf_triage_promo']);
      assert.deepEqual(exec1.retained_memory_ids, [retRes.stored!.memory_id]);
      assert.equal(exec1.world_delta_events.length, 1);
      assert.equal(validateEvent(exec1.world_delta_events[0]).ok, true);

      // Promoted entry preserved epistemic_status ('model_claim') and dual_projection safety!
      const promoEntry = exec1.report.entries[0]!;
      assert.equal(promoEntry.epistemic_status, 'model_claim');
      assert.ok(promoEntry.relevance_reason.includes(promoRes.stored!.memory_id));
      const strictView = projectEffectiveWorldStateForProvider(baseMap, exec1.report, 'strict');
      assert.equal(
        strictView.entries['world_traits.anya_boundary']?.value,
        'Recurring personal boundary reaffirmed across scenes.',
      );
      assert.equal(JSON.stringify(strictView).includes(RAW_MATURE_MARKER), false);

      // Only the retained note stays active in PCM.
      const remaining = await loadActiveHandoffNotes({ pcmStore: store, project_id: PROJECT_ID, task_id: TASK_ID });
      assert.equal(remaining.length, 1);
      assert.equal(remaining[0]?.memory_id, retRes.stored!.memory_id);

      // Re-running triage is strictly idempotent (zero duplicate entries).
      const exec2 = await executeWorkingNoteTriage({
        triage,
        pcmStore: store,
        baseMap,
        currentReport: exec1.report,
        manifest,
        task_id: TASK_ID,
        session_id: SESSION_ID,
        episode_id: EPISODE_ID,
        current_turn: 6,
        timestamp: '2026-12-25T13:37:00.000Z',
        starting_sequence: 40,
        event_id_prefix: 'evt_triage_wd2',
      });
      assert.equal(exec2.promoted_entry_ids.length, 0);
      assert.equal(exec2.archived_memory_ids.length, 0);
      assert.equal(exec2.report.entries.length, 1);
      assert.equal(JSON.stringify(baseMap), baseSnap);

      // Retaining an expired note without refresh_retained=true throws!
      await assert.rejects(
        () =>
          executeWorkingNoteTriage({
            triage: {
              items: [
                {
                  note_id: retRes.stored!.memory_id,
                  canonical_key: 'threads.talk_later',
                  action: 'retain',
                  reason: 'expired retain probe',
                },
              ],
              expired_ids: [],
              promotion_candidate_ids: [],
              retained_ids: [retRes.stored!.memory_id],
            },
            pcmStore: store,
            baseMap,
            currentReport: exec1.report,
            manifest,
            task_id: TASK_ID,
            session_id: SESSION_ID,
            episode_id: EPISODE_ID,
            current_turn: 99,
            timestamp: '2026-12-25T13:40:00.000Z',
            starting_sequence: 50,
            event_id_prefix: 'evt_ret_fail',
          }),
        WorldValidationError,
      );

      // Retaining with refresh_retained=true refreshes TTL in PCM cleanly.
      const execRefresh = await executeWorkingNoteTriage({
        triage: {
          items: [
            {
              note_id: retRes.stored!.memory_id,
              canonical_key: 'threads.talk_later',
              action: 'retain',
              reason: 'refresh expired note',
            },
          ],
          expired_ids: [],
          promotion_candidate_ids: [],
          retained_ids: [retRes.stored!.memory_id],
        },
        pcmStore: store,
        baseMap,
        currentReport: exec1.report,
        manifest,
        task_id: TASK_ID,
        session_id: SESSION_ID,
        episode_id: EPISODE_ID,
        current_turn: 12,
        refresh_retained: true,
        timestamp: '2026-12-25T13:41:00.000Z',
        starting_sequence: 51,
        event_id_prefix: 'evt_ret_ok',
      });
      assert.deepEqual(execRefresh.retained_memory_ids, [retRes.stored!.memory_id]);
      const reloaded = await loadActiveHandoffNotes({ pcmStore: store, project_id: PROJECT_ID, task_id: TASK_ID });
      assert.equal(reloaded[0]?.note.last_refreshed_turn, 12);
      assert.equal(reloaded[0]?.note.expires_at_turn, 16);
    });
  });

  describe('Self-Red-Team Adversarial Suite (ac_5)', () => {
    it('rejects prototype pollution, unknown keys, verbatim sensitive leaks, invalid TTL math, and BaseMap promotion overwrite', async () => {
      const baseMap = makeBaseMap();
      const manifest = resolveRulesetManifest(RULESET_PRESETS.immersive_world);
      const store = new InMemoryPcmStore();

      // Sensitive verbatim copy-paste into clinical_summary or standard_summary rejected.
      assert.equal(
        validateDualProjectionPayload({
          projection_kind: 'zylo_dual_v1',
          full_detail: RAW_MATURE_MARKER,
          clinical_summary: RAW_MATURE_MARKER,
          sensitive: true,
        }).ok,
        false,
      );
      assert.equal(
        validateDualProjectionPayload({
          projection_kind: 'zylo_dual_v1',
          full_detail: RAW_MATURE_MARKER,
          clinical_summary: 'safe abstract',
          standard_summary: RAW_MATURE_MARKER,
          sensitive: true,
        }).ok,
        false,
      );

      // Corrupt zylo_dual_v1 inside CurrentReport fails closed rather than leaking full_detail.
      const corruptReport = appendOverlayEntry(createCurrentReport(baseMap), baseMap, {
        entry_id: 'cr_corrupt_dual',
        canonical_key: 'world_notes.corrupt',
        entry_kind: 'crystallization',
        category: 'flavor',
        link: { kind: 'world_gap', gap_key: 'gap_corrupt' },
        target_path: 'world_notes.corrupt',
        operation: 'set',
        previous_value: null,
        new_value: { projection_kind: 'zylo_dual_v1', full_detail: RAW_MATURE_MARKER, sensitive: true },
        canon_basis: 'gap_crystallized',
        epistemic_status: 'model_claim',
        relevance_reason: 'Corrupt dual test',
        episode_id: EPISODE_ID,
        turn: 1,
        timestamp: '2026-12-25T13:00:00.000Z',
      });
      assert.throws(
        () => projectCurrentReportForProvider(baseMap, corruptReport, 'strict'),
        WorldValidationError,
      );

      // Tampered expires_at_turn and last_refreshed_turn < created_turn rejected.
      const validNote = createHandoffWorkingNote(
        {
          handoff_id: 'hf_valid',
          project_id: PROJECT_ID,
          episode_id: EPISODE_ID,
          reason: 'manual',
          created_turn: 5,
          active_scene_id: 's1',
          active_mood: 'calm',
          subtext_summary: 'ok',
          created_at: '2026-12-25T13:00:00.000Z',
        },
        manifest,
      );
      assert.equal(validateHandoffWorkingNote({ ...validNote, expires_at_turn: 999 }).ok, false);
      assert.equal(validateHandoffWorkingNote({ ...validNote, last_refreshed_turn: 2 }).ok, false);

      // Prototype pollution and unknown keys rejected.
      const protoTrigger = JSON.parse('{"manual":true,"__proto__":{"polluted":true}}') as never;
      assert.throws(() => evaluateHandoffTrigger(protoTrigger), WorldValidationError);
      assert.throws(
        () => evaluateHandoffTrigger({ vibe_intensity_threshold: 1.5 }),
        WorldValidationError,
      );
      assert.throws(
        () => evaluateHandoffTrigger({ scene_change: { type: 'scene_change' } as never }),
        WorldValidationError,
      );
      const protoDual = JSON.parse(
        '{"full_detail":"x","clinical_summary":"y","sensitive":false,"__proto__":{"bad":1}}',
      ) as never;
      assert.throws(() => createDualProjection(protoDual), WorldValidationError);

      // Promoting a note targeting immutable BaseMap canon is rejected.
      const baseAttack = await executeHandoffTrigger({
        pcmStore: store,
        manifest,
        trigger: { manual: true },
        handoff_id: 'hf_base_attack',
        project_id: PROJECT_ID,
        task_id: TASK_ID,
        episode_id: EPISODE_ID,
        current_turn: 1,
        active_scene_id: 's1',
        active_mood: 'calm',
        subtext_summary: 'Attack BaseMap',
        canonical_key: 'characters.anya',
        target_path: 'characters.anya.mood',
        category: 'structural',
        timestamp: '2026-12-25T13:00:00.000Z',
      });
      await assert.rejects(
        () =>
          executeWorkingNoteTriage({
            triage: {
              items: [
                {
                  note_id: baseAttack.stored!.memory_id,
                  canonical_key: 'characters.anya',
                  action: 'promote_to_current_report',
                  reason: 'overwrite base map attempt',
                },
              ],
              expired_ids: [],
              promotion_candidate_ids: [baseAttack.stored!.memory_id],
              retained_ids: [],
            },
            pcmStore: store,
            baseMap,
            currentReport: createCurrentReport(baseMap),
            manifest,
            task_id: TASK_ID,
            session_id: SESSION_ID,
            episode_id: EPISODE_ID,
            current_turn: 2,
            timestamp: '2026-12-25T13:01:00.000Z',
            starting_sequence: 1,
            event_id_prefix: 'evt_bad_base',
          }),
        (err: unknown) =>
          err instanceof WorldValidationError &&
          err.issues.some((i) => i.code === 'BASE_MAP_IMMUTABLE'),
      );

      // Bug probe A: invalid checkpoint (turn_start > current_turn) MUST leave zero PCM writes!
      const orphanStore = new InMemoryPcmStore();
      await assert.rejects(
        () =>
          executeHandoffTrigger({
            pcmStore: orphanStore,
            manifest,
            trigger: { manual: true },
            handoff_id: 'hf_orphan_ckpt',
            project_id: PROJECT_ID,
            task_id: TASK_ID,
            episode_id: EPISODE_ID,
            current_turn: 2,
            active_scene_id: 's1',
            active_mood: 'calm',
            subtext_summary: 'Should not persist if checkpoint is invalid',
            timestamp: '2026-12-25T13:01:00.000Z',
            checkpoint: {
              session_id: SESSION_ID,
              event_id: 'evt_bad_ck',
              checkpoint_id: 'ckpt_bad',
              sequence: 1,
              turn_start: 10,
              summary: 'Invalid turn_start > current_turn',
            },
          }),
        Error,
      );
      assert.equal(
        (await orphanStore.searchMemories({ project_id: PROJECT_ID })).length,
        0,
        'Invalid checkpoint must NOT leave an orphan working_note in PCM',
      );

      // Bug probe B: forged caller-supplied note_records with tampered expires_at_turn must be rejected!
      const forgedRec: StoredHandoffWorkingNote = {
        memory_id: 'mem_forged',
        version: 1,
        status: 'active',
        note: { ...validNote, expires_at_turn: 9999 },
      };
      await assert.rejects(
        () =>
          executeWorkingNoteTriage({
            triage: {
              items: [
                {
                  note_id: 'mem_forged',
                  canonical_key: 'mood.x',
                  action: 'retain',
                  reason: 'forged note record probe',
                },
              ],
              expired_ids: [],
              promotion_candidate_ids: [],
              retained_ids: ['mem_forged'],
            },
            pcmStore: store,
            baseMap,
            currentReport: createCurrentReport(baseMap),
            manifest,
            task_id: TASK_ID,
            session_id: SESSION_ID,
            episode_id: EPISODE_ID,
            current_turn: 5,
            timestamp: '2026-12-25T13:01:00.000Z',
            starting_sequence: 1,
            event_id_prefix: 'evt_forged_rec',
            note_records: [forgedRec],
          }),
        WorldValidationError,
      );

      // Bug probe C: corrupt zylo_handoff_v1 envelope in PCM must fail loudly on load/sweep.
      const corruptStore = new InMemoryPcmStore();
      await corruptStore.createMemory({
        content: JSON.stringify({ format: ZYLO_HANDOFF_ENVELOPE_FORMAT, project_id: PROJECT_ID, handoff_id: 'bad' }),
        type: 'working_note',
        scope: 'project',
        project_id: PROJECT_ID,
        tags: ['zylo', ZYLO_HANDOFF_RECORD_TAG],
      });
      await assert.rejects(
        () => sweepExpiredHandoffNotes({ pcmStore: corruptStore, project_id: PROJECT_ID, current_turn: 10 }),
        WorldValidationError,
      );

      // Bug probe D: invalid projectHandoffNoteForProvider input rejected.
      assert.throws(
        () => projectHandoffNoteForProvider({ ...validNote, expires_at_turn: 999 } as never, 'strict'),
        WorldValidationError,
      );

      // Cross-project note_records smuggling rejected before PCM writes.
      const crossProjRec: StoredHandoffWorkingNote = {
        memory_id: 'mem_other_proj',
        version: 1,
        status: 'active',
        note: { ...validNote, project_id: 'proj_evil_other' },
      };
      await assert.rejects(
        () =>
          executeWorkingNoteTriage({
            triage: {
              items: [{ note_id: 'mem_other_proj', canonical_key: 'mood.x', action: 'expire', reason: 'cross' }],
              expired_ids: ['mem_other_proj'],
              promotion_candidate_ids: [],
              retained_ids: [],
            },
            pcmStore: store,
            baseMap,
            currentReport: createCurrentReport(baseMap),
            manifest,
            task_id: TASK_ID,
            session_id: SESSION_ID,
            episode_id: EPISODE_ID,
            current_turn: 5,
            timestamp: '2026-12-25T13:01:00.000Z',
            starting_sequence: 1,
            event_id_prefix: 'evt_cross_proj',
            note_records: [crossProjRec],
          }),
        (err: unknown) =>
          err instanceof WorldValidationError &&
          err.issues.some((i) => i.code === 'SCOPE_MISMATCH'),
      );

      // model_switch + manual: true sets silent=false on micro_checkpoint.
      const comboRes = await executeHandoffTrigger({
        pcmStore: orphanStore,
        manifest,
        trigger: {
          model_switch: { from_model_id: 'm1', to_model_id: 'm2' },
          manual: true,
        },
        handoff_id: 'hf_combo',
        project_id: PROJECT_ID,
        task_id: TASK_ID,
        episode_id: EPISODE_ID,
        current_turn: 5,
        active_scene_id: 's1',
        active_mood: 'focused',
        subtext_summary: 'User-triggered switch',
        timestamp: '2026-12-25T13:02:00.000Z',
        checkpoint: {
          session_id: SESSION_ID,
          event_id: 'evt_combo',
          checkpoint_id: 'ckpt_combo',
          sequence: 2,
          turn_start: 1,
          summary: 'Manual switch checkpoint',
        },
      });
      assert.equal(comboRes.decision.primary_reason, 'model_switch');
      assert.equal(comboRes.micro_checkpoint_event?.payload.silent, false);
      assert.equal(validateEvent(comboRes.micro_checkpoint_event).ok, true);

      // Array-nested dual_projection is sanitized cleanly in strict mode.
      const arrDual = createDualProjection({
        full_detail: RAW_MATURE_MARKER,
        clinical_summary: 'Array item abstracted safely.',
        sensitive: true,
      });
      const arrReport = appendOverlayEntry(createCurrentReport(baseMap), baseMap, {
        entry_id: 'cr_arr_dual',
        canonical_key: 'world_log.items',
        entry_kind: 'crystallization',
        category: 'personal',
        link: { kind: 'world_gap', gap_key: 'gap_arr_dual' },
        target_path: 'world_log.items',
        operation: 'set',
        previous_value: null,
        new_value: [arrDual as unknown as import('../src/index.js').JsonValue],
        canon_basis: 'gap_crystallized',
        epistemic_status: 'confirmed_fact',
        relevance_reason: 'Array nested dual check',
        episode_id: EPISODE_ID,
        turn: 5,
        timestamp: '2026-12-25T13:03:00.000Z',
      });
      const arrStrict = projectCurrentReportForProvider(baseMap, arrReport, 'strict');
      assert.deepEqual(arrStrict.entries[0]?.new_value, ['Array item abstracted safely.']);
      assert.equal(JSON.stringify(arrStrict).includes(RAW_MATURE_MARKER), false);

      // Mismatched CurrentReport scope rejected by executeWorkingNoteTriage.
      const otherBase = createBaseMap({
        schema_version: '1.0.0',
        base_map_id: 'bmap_other',
        project_id: 'proj_other',
        version: 1,
        title: 'Other',
        created_at: '2026-12-25T13:00:00.000Z',
        nodes: {},
      });
      await assert.rejects(
        () =>
          executeWorkingNoteTriage({
            triage: { items: [], expired_ids: [], promotion_candidate_ids: [], retained_ids: [] },
            pcmStore: store,
            baseMap,
            currentReport: createCurrentReport(otherBase),
            manifest,
            task_id: TASK_ID,
            session_id: SESSION_ID,
            episode_id: EPISODE_ID,
            current_turn: 5,
            timestamp: '2026-12-25T13:04:00.000Z',
            starting_sequence: 1,
            event_id_prefix: 'evt_bad_scope',
          }),
        (err: unknown) =>
          err instanceof WorldValidationError &&
          err.issues.some((i) => i.code === 'SCOPE_MISMATCH'),
      );

      // ProjectedHandoffWorkingNote permissive tier returns exact full_detail (no abstraction).
      const projPerm = projectHandoffNoteForProvider(validNote, 'permissive');
      assert.equal(projPerm.projection_mode, 'full');
      assert.equal(projPerm.abstracted, false);
      assert.equal(JSON.stringify(projPerm).includes(RAW_MATURE_MARKER), false);
      // validNote has no dual_projection, so detail_value is undefined.
      assert.equal(projPerm.detail_value, undefined);

      // executeHandoffTrigger with target_provider_tier: 'permissive' projects full_detail through.
      const dualPerm = createDualProjection({
        full_detail: RAW_MATURE_MARKER,
        clinical_summary: 'Abstracted for permissive too?',
        sensitive: true,
      });
      const permTriggerRes = await executeHandoffTrigger({
        pcmStore: orphanStore,
        manifest,
        trigger: { manual: true },
        handoff_id: 'hf_perm_proj',
        project_id: PROJECT_ID,
        task_id: TASK_ID,
        episode_id: EPISODE_ID,
        current_turn: 6,
        active_scene_id: 's1',
        active_mood: 'calm',
        subtext_summary: 'Permissive projection probe',
        dual_projection: dualPerm,
        target_provider_tier: 'permissive',
        timestamp: '2026-12-25T13:05:00.000Z',
      });
      assert.equal(permTriggerRes.projected_note?.provider_tier, 'permissive');
      assert.equal(permTriggerRes.projected_note?.projection_mode, 'full');
      assert.equal(JSON.stringify(permTriggerRes.projected_note).includes(RAW_MATURE_MARKER), true);

      // loadActiveHandoffNotes with include_expired:true returns archived+expired notes.
      await store.createMemory({
        content: JSON.stringify(createHandoffWorkingNote({
          handoff_id: 'hf_exp_load',
          project_id: PROJECT_ID,
          task_id: TASK_ID,
          episode_id: EPISODE_ID,
          reason: 'manual',
          created_turn: 1,
          active_scene_id: 's1',
          active_mood: 'calm',
          subtext_summary: 'Expired for load test',
          created_at: '2026-12-25T13:06:00.000Z',
        }, manifest)),
        type: 'working_note',
        scope: 'task',
        project_id: PROJECT_ID,
        task_id: TASK_ID,
        tags: ['zylo', ZYLO_HANDOFF_RECORD_TAG, 'reason:manual'],
      });
      const loadedExpired = await loadActiveHandoffNotes({
        pcmStore: store,
        project_id: PROJECT_ID,
        task_id: TASK_ID,
        include_expired: true,
      });
      assert.ok(loadedExpired.some((n) => n.note.handoff_id === 'hf_exp_load'));

      // refreshHandoffWorkingNote same-turn boundary (current_turn === last_refreshed_turn) succeeds.
      const sameTurnRefreshed = refreshHandoffWorkingNote(validNote, validNote.created_turn, 3);
      assert.equal(sameTurnRefreshed.last_refreshed_turn, validNote.created_turn);
      assert.equal(sameTurnRefreshed.expires_at_turn, validNote.created_turn + 3);

      // vibe_shift intensity exactly at threshold (0.75 default) fires.
      const boundaryVs = await executeHandoffTrigger({
        pcmStore: orphanStore,
        manifest,
        trigger: { emotion_shift: makeEmotionShift({ intensity: 0.75 }) },
        handoff_id: 'hf_vs_boundary',
        project_id: PROJECT_ID,
        task_id: TASK_ID,
        episode_id: EPISODE_ID,
        current_turn: 7,
        active_scene_id: 's1',
        active_mood: 'calm',
        subtext_summary: 'Boundary intensity',
        timestamp: '2026-12-25T13:07:00.000Z',
      });
      assert.equal(boundaryVs.decision.primary_reason, 'vibe_shift');

      // vibe_shift intensity just below threshold (0.749) does NOT fire.
      const belowVs = await executeHandoffTrigger({
        pcmStore: orphanStore,
        manifest,
        trigger: { emotion_shift: makeEmotionShift({ intensity: 0.749 }) },
        handoff_id: 'hf_vs_below',
        project_id: PROJECT_ID,
        task_id: TASK_ID,
        episode_id: EPISODE_ID,
        current_turn: 8,
        active_scene_id: 's1',
        active_mood: 'calm',
        subtext_summary: 'Below threshold',
        timestamp: '2026-12-25T13:08:00.000Z',
      });
      assert.equal(belowVs.decision.should_handoff, false);

      // Sweep at exactly current_turn === expires_at_turn expires the note.
      const boundaryStore = new InMemoryPcmStore({ now: () => '2026-12-25T13:09:00.000Z' });
      const boundaryManifest = resolveRulesetManifest(RULESET_PRESETS.immersive_world, {
        handoff_note_ttl_turns: 3,
      });
      const boundaryNote = await executeHandoffTrigger({
        pcmStore: boundaryStore,
        manifest: boundaryManifest,
        trigger: { manual: true },
        handoff_id: 'hf_boundary_sweep',
        project_id: PROJECT_ID,
        task_id: TASK_ID,
        episode_id: EPISODE_ID,
        current_turn: 1,
        active_scene_id: 's1',
        active_mood: 'calm',
        subtext_summary: 'Boundary sweep',
        ttl_turns_override: 3,
        timestamp: '2026-12-25T13:09:00.000Z',
      });
      // expires_at_turn = 1 + 3 = 4. Sweep at turn 4 should expire.
      const boundarySweep = await sweepExpiredHandoffNotes({
        pcmStore: boundaryStore,
        project_id: PROJECT_ID,
        task_id: TASK_ID,
        current_turn: 4,
      });
      assert.deepEqual(boundarySweep.expired_memory_ids, [boundaryNote.stored!.memory_id]);
      assert.equal(boundarySweep.retained_memory_ids.length, 0);

      // Strict tier projection: dual_projection with sensitive=false still returns clinical_summary to strict.
      const nonSensStrict = projectDualValue(
        createDualProjection({
          full_detail: 'Deep detailed dialogue beat.',
          clinical_summary: 'Brief exchange occurred.',
          sensitive: false,
        }),
        'strict',
      );
      assert.equal(nonSensStrict.projection_mode, 'clinical');
      assert.equal(nonSensStrict.value, 'Brief exchange occurred.');
    });
  });
});
