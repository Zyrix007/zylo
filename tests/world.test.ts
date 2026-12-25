import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  HttpMcpPcmStore,
  InMemoryPcmStore,
  PcmStoreError,
  RULESET_PRESETS,
  WorldValidationError,
  appendOverlayEntry,
  commitOverlayEntry,
  createBaseMap,
  createCurrentReport,
  evaluateCrystallization,
  isZyloEvent,
  mergeEffectiveWorldState,
  processCrystallization,
  resolveRulesetManifest,
  type CrystallizationCandidate,
  type CurrentReportEntry,
  type FetchLike,
} from '../src/index.js';

function makeBaseMap() {
  return createBaseMap({
    schema_version: '1.0.0',
    base_map_id: 'bmap_academy_v1',
    project_id: 'proj_a1da0261-612d-44ec-b7b0-540895d6b7a3',
    version: 1,
    title: 'Academy Base Map',
    created_at: '2026-12-25T00:00:00.000Z',
    nodes: {
      node_courtyard: {
        node_id: 'node_courtyard',
        kind: 'location',
        target_path: 'locations.courtyard',
        title: 'Main Courtyard',
        structural: true,
        data: { weather: 'overcast', gates_open: true, bells: ['08:00'] },
        tags: ['academy'],
      },
      node_kael: {
        node_id: 'node_kael',
        kind: 'character',
        target_path: 'characters.kael',
        title: 'Kael',
        structural: true,
        data: { trust: 2, mood: 'guarded' },
      },
      node_opening_bell: {
        node_id: 'node_opening_bell',
        kind: 'event',
        target_path: 'events.opening_bell',
        title: 'Morning Bell',
        structural: true,
        data: { hour: 8, minute: 0 },
      },
    },
  });
}

function makeCandidate(overrides: Partial<CrystallizationCandidate> = {}): CrystallizationCandidate {
  return {
    candidate_id: 'cand_001',
    category: 'personal',
    link: { kind: 'world_gap', gap_key: 'kael_coffee_habit' },
    target_path: 'characters.kael.coffee_habit',
    operation: 'set',
    new_value: 'black cardamom coffee before sunrise',
    epistemic_status: 'confirmed_fact',
    relevance_reason: 'Recurring character habit established in opening scene.',
    relevance_score: 0.8,
    user_energy_score: 0.3,
    mention_count: 1,
    session_id: 'sess_001',
    episode_id: 'ep_001',
    sequence: 1,
    turn: 3,
    timestamp: '2026-12-25T00:05:00.000Z',
    model_id: 'gemma-4',
    ...overrides,
  };
}

describe('Zylo Base Map + Current Report Overlay & PCM Bridge (ac_3)', () => {
  it('supports deterministic InMemoryPcmStore with idempotency, isolation, and namespace guards', async () => {
    const store = new InMemoryPcmStore();

    const d1 = await store.appendDecision({
      task_id: 'task_1',
      project_id: 'proj_1',
      state_version_observed: 1,
      objective: 'Test divergence',
      options: [
        { option_id: 'preserve', description: 'Keep base' },
        { option_id: 'override', description: 'Diverge' },
      ],
      chosen_option: 'override',
      idempotency_key: 'idem_dec_1',
    });
    assert.equal(d1.idempotent_replay, false);

    const d1Replay = await store.appendDecision({
      task_id: 'task_1',
      project_id: 'proj_1',
      state_version_observed: 1,
      objective: 'Test divergence',
      options: [
        { option_id: 'preserve', description: 'Keep base' },
        { option_id: 'override', description: 'Diverge' },
      ],
      chosen_option: 'override',
      idempotency_key: 'idem_dec_1',
    });
    assert.equal(d1Replay.idempotent_replay, true);
    assert.equal(d1Replay.entity.id, d1.entity.id);

    await assert.rejects(
      () =>
        store.appendDecision({
          task_id: 'task_1',
          project_id: 'proj_1',
          state_version_observed: 1,
          objective: 'Test divergence',
          options: [{ option_id: 'override', description: 'Diverge' }],
          chosen_option: 'override',
          idempotency_key: 'idem_dec_1',
        }),
      (err: unknown) => err instanceof PcmStoreError && err.code === 'DUPLICATE_IDEMPOTENCY_KEY',
    );

    const list = await store.listDecisions({ task_id: 'task_1' });
    assert.equal(list.length, 1);

    const m1 = await store.createMemory({
      content: 'Crystallized fact',
      type: 'confirmed_fact',
      project_id: 'proj_1',
      tags: ['zylo'],
    });
    assert.equal(m1.entity.scope, 'project');

    const hits = await store.searchMemories({ project_id: 'proj_1', tag: 'zylo', query: 'crystal' });
    assert.equal(hits.length, 1);

    await assert.rejects(
      () =>
        store.createMemory({
          content: 'Bad global',
          type: 'confirmed_fact',
          scope: 'user',
          project_id: 'proj_1',
        }),
      PcmStoreError,
    );

    await assert.rejects(
      () =>
        store.searchMemories({
          ...({ namespace: 'evil' } as unknown as Record<string, never>),
        }),
      PcmStoreError,
    );
  });

  it('routes HttpMcpPcmStore calls cleanly over JSON/SSE with ?profile=full only on decisions and no secret leaks', async () => {
    const calls: Array<{ url: string; auth: string | undefined; body: Record<string, unknown> }> = [];
    const secret = 'pcm_live_super_secret_do_not_leak';

    const mockFetch: FetchLike = async (url, init) => {
      const body = JSON.parse(init?.body ?? '{}') as Record<string, unknown>;
      calls.push({ url, auth: init?.headers?.['Authorization'], body });
      const params = body['params'] as { name: string };

      if (params.name === 'pcm_decision_append') {
        const rpc = {
          jsonrpc: '2.0',
          id: body['id'],
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  ok: true,
                  data: {
                    entity: {
                      id: 'dec_live_1',
                      task_id: 'task_1',
                      project_id: 'proj_1',
                      state_version_observed: 1,
                      objective: 'obj',
                      options: [],
                      chosen_option: 'apply_overlay',
                      selection_basis: null,
                      assessment_confidence: null,
                      evidence_refs: [],
                      created_at: '2026-12-25T00:00:00.000Z',
                    },
                    receipt: {
                      id: 'rcpt_live_1',
                      event_type: 'decision.appended',
                      operation: 'decision_append',
                      timestamp: '2026-12-25T00:00:00.000Z',
                      outcome: 'success',
                      summary: 'ok',
                      project_id: 'proj_1',
                      task_id: 'task_1',
                      idempotency_key: null,
                      state_versions: {},
                    },
                    idempotent_replay: false,
                  },
                }),
              },
            ],
          },
        };
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'text/event-stream' },
          text: async () => `event: message\ndata: ${JSON.stringify(rpc)}\n\n`,
        };
      }

      if (params.name === 'pcm_memory_search') {
        return {
          ok: false,
          status: 401,
          headers: { get: () => 'application/json' },
          text: async () => `Unauthorized ${secret}`,
        };
      }

      return {
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        text: async () =>
          JSON.stringify({
            jsonrpc: '2.0',
            id: body['id'],
            result: {
              content: [{ type: 'text', text: JSON.stringify({ ok: true, data: { items: [] } }) }],
            },
          }),
      };
    };

    const client = new HttpMcpPcmStore({
      endpointUrl: 'https://example.up.railway.app/api/mcp',
      apiKey: secret,
      fetchFn: mockFetch,
    });

    assert.equal(JSON.stringify(client).includes(secret), false);

    const dec = await client.appendDecision({
      task_id: 'task_1',
      state_version_observed: 1,
      objective: 'obj',
      options: [{ option_id: 'apply_overlay', description: 'Apply' }],
      chosen_option: 'apply_overlay',
    });
    assert.equal(dec.entity.id, 'dec_live_1');
    assert.equal(calls[0]?.url, 'https://example.up.railway.app/api/mcp?profile=full');

    await client.listDecisions({ task_id: 'task_1' });
    assert.equal(calls[1]?.url, 'https://example.up.railway.app/api/mcp?profile=full');

    await assert.rejects(
      () => client.searchMemories({ project_id: 'proj_1' }),
      (err: unknown) =>
        err instanceof PcmStoreError &&
        err.status === 401 &&
        !err.message.includes(secret),
    );
    assert.equal(calls[2]?.url, 'https://example.up.railway.app/api/mcp');
  });

  it('keeps BaseMap deeply frozen and merges append-only Current Report overrides with full lineage', async () => {
    const baseMap = makeBaseMap();
    assert.equal(Object.isFrozen(baseMap), true);
    assert.equal(Object.isFrozen(baseMap.nodes['node_courtyard']?.data), true);

    const store = new InMemoryPcmStore();
    const report0 = createCurrentReport(baseMap);

    const overrideEntry: CurrentReportEntry = {
      entry_id: 'ovr_001',
      canonical_key: 'locations.courtyard',
      entry_kind: 'override',
      category: 'structural',
      link: { kind: 'base_map_node', node_id: 'node_courtyard' },
      target_path: 'locations.courtyard',
      operation: 'set',
      previous_value: { weather: 'overcast', gates_open: true, bells: ['08:00'] },
      new_value: { weather: 'heavy rain', gates_open: false, bells: ['08:00'] },
      canon_basis: 'player_divergence',
      epistemic_status: 'confirmed_fact',
      relevance_reason: 'Player locked the courtyard gates during the storm.',
      episode_id: 'ep_001',
      turn: 4,
      timestamp: '2026-12-25T00:06:00.000Z',
    };

    const committed = await commitOverlayEntry({
      pcmStore: store,
      baseMap,
      report: report0,
      entry: overrideEntry,
      task_id: 'task_e3ccf0fc-1997-4f58-a70d-28c205afe07b',
      session_id: 'sess_001',
      event_id: 'evt_wd_001',
      sequence: 1,
    });

    assert.equal(report0.entries.length, 0);
    assert.equal(committed.report.entries.length, 1);
    assert.ok(committed.decision);
    assert.equal(isZyloEvent(committed.world_delta_event), true);
    assert.equal(committed.world_delta_event.payload.delta_kind, 'canon_divergence');
    assert.equal(committed.world_delta_event.payload.decision_id, committed.decision?.id);

    const effective = mergeEffectiveWorldState(baseMap, committed.report);
    assert.equal(effective.divergence_count, 1);
    assert.equal(effective.crystallization_count, 0);
    assert.equal(effective.entries['locations.courtyard']?.lineage, 'override');
    assert.deepEqual(effective.entries['locations.courtyard']?.base_value, {
      weather: 'overcast',
      gates_open: true,
      bells: ['08:00'],
    });
    assert.deepEqual(effective.entries['locations.courtyard']?.value, {
      weather: 'heavy rain',
      gates_open: false,
      bells: ['08:00'],
    });
    assert.equal(Object.isFrozen(effective.resolved_tree), true);

    // Base Map itself remains unchanged.
    assert.equal(baseMap.nodes['node_courtyard']?.data['gates_open'], true);
  });

  it('drives Crystallization Gate from ac_2 manifest policies including Single-Character personal/props ON', async () => {
    const baseMap = makeBaseMap();
    const store = new InMemoryPcmStore();
    let report = createCurrentReport(baseMap);

    // Single-Character defaults crystallization ON as personal_and_props.
    const singleChar = RULESET_PRESETS.single_character;
    const personalRes = await processCrystallization({
      pcmStore: store,
      baseMap,
      currentReport: report,
      manifest: singleChar,
      candidate: makeCandidate(),
      task_id: 'task_e3ccf0fc',
      event_id: 'evt_cryst_1',
    });
    assert.equal(personalRes.evaluation.disposition, 'crystallize');
    assert.ok(personalRes.world_delta_event);
    assert.equal(isZyloEvent(personalRes.world_delta_event), true);
    assert.equal(personalRes.world_delta_event.payload.delta_kind, 'crystallized_detail');
    assert.equal(personalRes.memory?.type, 'confirmed_fact');
    report = personalRes.report;

    // Duplicate key (different case/whitespace) must skip without writing to PCM.
    const receiptsBefore = store.getReceipts().length;
    const dupRes = await processCrystallization({
      pcmStore: store,
      baseMap,
      currentReport: report,
      manifest: singleChar,
      candidate: makeCandidate({
        candidate_id: 'cand_dup',
        canonical_key: '  CHARACTERS . Kael . Coffee_Habit  ',
      }),
      event_id: 'evt_cryst_dup',
    });
    assert.equal(dupRes.evaluation.disposition, 'duplicate_skipped');
    assert.equal(dupRes.evaluation.existing_entry_id, 'cand_001');
    assert.equal(store.getReceipts().length, receiptsBefore);

    // Low-relevance throwaway flavor discards cleanly.
    const discardRes = await processCrystallization({
      pcmStore: store,
      baseMap,
      currentReport: report,
      manifest: singleChar,
      candidate: makeCandidate({
        candidate_id: 'cand_flavor',
        category: 'flavor',
        link: { kind: 'world_gap', gap_key: 'distant_cloud' },
        target_path: 'atmosphere.cloud_shape',
        new_value: 'looks like a teapot',
        relevance_score: 0.15,
        user_energy_score: 0.1,
        mention_count: 0,
      }),
      event_id: 'evt_cryst_discard',
    });
    assert.equal(discardRes.evaluation.disposition, 'discard');
    assert.equal(store.getReceipts().length, receiptsBefore);

    // Low-relevance prop promoted by high User Energy signal.
    const energyRes = await processCrystallization({
      pcmStore: store,
      baseMap,
      currentReport: report,
      manifest: singleChar,
      candidate: makeCandidate({
        candidate_id: 'cand_energy_prop',
        category: 'prop',
        link: { kind: 'world_gap', gap_key: 'chipped_mug' },
        target_path: 'props.chipped_mug',
        new_value: 'blue ceramic mug with hairline crack',
        relevance_score: 0.25,
        user_energy_score: 0.85,
        mention_count: 3,
      }),
      event_id: 'evt_cryst_energy',
    });
    assert.equal(energyRes.evaluation.disposition, 'crystallize');
    report = energyRes.report;

    // Borderline detail buffered to short-lived working_note without polluting Current Report.
    const wnRes = await processCrystallization({
      pcmStore: store,
      baseMap,
      currentReport: report,
      manifest: singleChar,
      candidate: makeCandidate({
        candidate_id: 'cand_borderline',
        category: 'personal',
        link: { kind: 'world_gap', gap_key: 'favorite_song' },
        target_path: 'characters.kael.favorite_song',
        new_value: 'rainy piano nocturne',
        relevance_score: 0.35,
        user_energy_score: 0.4,
        mention_count: 1,
      }),
      task_id: 'task_e3ccf0fc',
      event_id: 'evt_cryst_wn',
    });
    assert.equal(wnRes.evaluation.disposition, 'working_note');
    assert.equal(wnRes.working_note_memory?.type, 'working_note');
    assert.equal(wnRes.report.entries.length, report.entries.length);

    // Policy "off" discards even high-energy structural details.
    const offManifest = resolveRulesetManifest('single_character', {
      crystallization: { policy: 'off' },
    });
    const offEval = evaluateCrystallization({
      manifest: offManifest,
      baseMap,
      currentReport: report,
      candidate: makeCandidate({
        candidate_id: 'cand_off',
        category: 'structural',
        link: { kind: 'world_gap', gap_key: 'secret_stairwell' },
        target_path: 'locations.courtyard.stairwell',
        user_energy_score: 1,
        mention_count: 10,
      }),
    });
    assert.equal(offEval.disposition, 'discard');

    // Direct crystallization over an immutable Base Map path must throw BASE_MAP_IMMUTABLE.
    assert.throws(
      () =>
        appendOverlayEntry(report, baseMap, {
          entry_id: 'bad_cryst',
          canonical_key: 'locations.courtyard',
          entry_kind: 'crystallization',
          category: 'structural',
          link: { kind: 'world_gap', gap_key: 'courtyard' },
          target_path: 'locations.courtyard',
          operation: 'set',
          previous_value: null,
          new_value: { hacked: true },
          canon_basis: 'gap_crystallized',
          epistemic_status: 'model_claim',
          relevance_reason: 'Attempted canon overwrite',
          episode_id: 'ep_001',
          turn: 5,
          timestamp: '2026-12-25T00:10:00.000Z',
        }),
      (err: unknown) =>
        err instanceof WorldValidationError &&
        err.issues.some((i) => i.code === 'BASE_MAP_IMMUTABLE'),
    );
  });
});
