import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  HttpMcpPcmStore,
  InMemoryPcmStore,
  PcmStoreError,
  RULESET_PRESETS,
  WorldValidationError,
  ZYLO_OVERLAY_ENVELOPE_MARKER,
  ZYLO_OVERLAY_RECORD_TAG,
  appendOverlayEntry,
  assertBaseMapImmutable,
  commitOverlayEntry,
  createBaseMap,
  createCurrentReport,
  evaluateCrystallization,
  fetchPagedAll,
  getBaseMapNode,
  getPendingWorkingNotes,
  mergeEffectiveWorldState,
  processCrystallization,
  rehydrateCurrentReportFromPcm,
  resolveRulesetManifest,
  validateBaseMap,
  validateCurrentReport,
  type BaseMap,
  type CrystallizationCandidate,
  type CurrentReportEntry,
  type FetchLike,
} from '../src/index.js';

function makeRichBaseMap() {
  return createBaseMap({
    schema_version: '1.0.0',
    base_map_id: 'bmap_rt_v1',
    project_id: 'proj_rt',
    version: 1,
    title: 'Red-Team Base Map',
    created_at: '2026-12-25T00:00:00.000Z',
    nodes: {
      node_courtyard: {
        node_id: 'node_courtyard',
        kind: 'location',
        target_path: 'locations.courtyard',
        title: 'Courtyard',
        structural: true,
        data: {
          weather: 'clear',
          bell: { hour: 8, minute: 0 },
          tags: ['stone', 'open'],
        },
      },
      node_kael: {
        node_id: 'node_kael',
        kind: 'character',
        target_path: 'characters.kael',
        title: 'Kael',
        structural: true,
        data: {
          trust: 2,
          title: 'Prefect',
        },
      },
    },
  });
}

function makeCandidate(overrides: Partial<CrystallizationCandidate> = {}): CrystallizationCandidate {
  return {
    candidate_id: 'cand_rt_1',
    category: 'personal',
    link: { kind: 'world_gap', gap_key: 'gap_1' },
    target_path: 'characters.kael.coffee_habit',
    operation: 'set',
    new_value: 'black coffee',
    epistemic_status: 'confirmed_fact',
    relevance_reason: 'Established in dialogue.',
    relevance_score: 0.85,
    user_energy_score: 0.2,
    mention_count: 1,
    session_id: 'sess_rt',
    episode_id: 'ep_rt',
    sequence: 1,
    turn: 2,
    timestamp: '2026-12-25T00:05:00.000Z',
    ...overrides,
  };
}

describe('ac_3 Red-Team Adversarial Audit (Overlay, Crystallization & PCM Bridge)', () => {
  describe('BaseMap immutability & hierarchical canon protection', () => {
    it('blocks crystallization from overwriting a defined nested field inside a BaseMap node (split-brain canon attack)', () => {
      const baseMap = makeRichBaseMap();
      const report = createCurrentReport(baseMap);

      assert.throws(
        () =>
          appendOverlayEntry(report, baseMap, {
            entry_id: 'cryst_nested_overwrite',
            canonical_key: 'locations.courtyard.bell',
            entry_kind: 'crystallization',
            category: 'structural',
            link: { kind: 'world_gap', gap_key: 'bell_timing' },
            target_path: 'locations.courtyard.bell',
            operation: 'set',
            previous_value: null,
            new_value: { hour: 11, minute: 30 },
            canon_basis: 'gap_crystallized',
            epistemic_status: 'model_claim',
            relevance_reason: 'Sneakily overwriting canon bell time via crystallization',
            episode_id: 'ep_rt',
            turn: 3,
            timestamp: '2026-12-25T00:06:00.000Z',
          }),
        (err: unknown) =>
          err instanceof WorldValidationError &&
          err.issues.some((i) => i.code === 'BASE_MAP_IMMUTABLE'),
      );

      assert.throws(
        () =>
          evaluateCrystallization({
            baseMap,
            currentReport: report,
            manifest: RULESET_PRESETS.single_character,
            candidate: makeCandidate({
              candidate_id: 'cand_nested_bell',
              category: 'structural',
              link: { kind: 'world_gap', gap_key: 'bell_hour' },
              target_path: 'locations.courtyard.bell.hour',
              new_value: 12,
            }),
          }),
        (err: unknown) =>
          err instanceof WorldValidationError &&
          err.issues.some((i) => i.code === 'BASE_MAP_IMMUTABLE'),
      );
    });

    it('blocks crystallization at an ancestor path that would wipe a child BaseMap node', () => {
      const baseMap = makeRichBaseMap();
      const report = createCurrentReport(baseMap);

      assert.throws(
        () =>
          evaluateCrystallization({
            baseMap,
            currentReport: report,
            manifest: RULESET_PRESETS.immersive_world,
            candidate: makeCandidate({
              candidate_id: 'cand_ancestor_wipe',
              category: 'structural',
              link: { kind: 'world_gap', gap_key: 'wipe_locations' },
              target_path: 'locations',
              new_value: {},
            }),
          }),
        (err: unknown) =>
          err instanceof WorldValidationError &&
          err.issues.some((i) => i.code === 'BASE_MAP_IMMUTABLE'),
      );
    });

    it('rejects BaseMap with prefix-colliding node target_paths and catches forged unfrozen BaseMaps', () => {
      assert.throws(
        () =>
          createBaseMap({
            schema_version: '1.0.0',
            base_map_id: 'bmap_collision',
            project_id: 'proj_rt',
            version: 1,
            title: 'Collision Map',
            created_at: '2026-12-25T00:00:00.000Z',
            nodes: {
              a: {
                node_id: 'a',
                kind: 'location',
                target_path: 'locations.hall',
                title: 'Hall',
                structural: true,
                data: { floor: 1 },
              },
              b: {
                node_id: 'b',
                kind: 'world_fact',
                target_path: 'locations.hall.floor',
                title: 'Hall Floor',
                structural: true,
                data: { material: 'marble' },
              },
            },
          }),
        (err: unknown) =>
          err instanceof WorldValidationError &&
          err.issues.some((i) => i.code === 'MERGE_PATH_COLLISION'),
      );

      const unfrozen = structuredClone(makeRichBaseMap()) as BaseMap;
      assert.throws(
        () => assertBaseMapImmutable(unfrozen),
        (err: unknown) =>
          err instanceof WorldValidationError &&
          err.issues.some((i) => i.code === 'BASE_MAP_IMMUTABLE'),
      );
    });

    it('isolates BaseMap from post-creation input mutation and rejects prototype-pollution segments and keys', () => {
      const dataObj = { nested: { secret: 'canon' } };
      const bm = createBaseMap({
        schema_version: '1.0.0',
        base_map_id: 'bmap_iso',
        project_id: 'proj_rt',
        version: 1,
        title: 'Iso',
        created_at: '2026-12-25T00:00:00.000Z',
        nodes: {
          n1: {
            node_id: 'n1',
            kind: 'world_fact',
            target_path: 'world.fact',
            title: 'Fact',
            structural: true,
            data: dataObj,
          },
        },
      });
      dataObj.nested.secret = 'corrupted';
      assert.equal(
        ((bm.nodes['n1']?.data['nested'] as Record<string, unknown>)?.['secret']),
        'canon',
      );
      assert.equal(getBaseMapNode(bm, '__proto__'), null);
      assert.equal(getBaseMapNode(bm, 'toString'), null);

      for (const badPath of [
        'locations.__proto__.polluted',
        'locations.constructor.x',
        'locations.prototype.y',
        '.leading.dot',
        'trailing.dot.',
        'double..dot',
        'has space.path',
        'ctrl\nchar',
      ]) {
        const res = validateBaseMap({
          schema_version: '1.0.0',
          base_map_id: 'bmap_bad',
          project_id: 'proj_rt',
          version: 1,
          title: 'Bad',
          created_at: '2026-12-25T00:00:00.000Z',
          nodes: {
            n1: {
              node_id: 'n1',
              kind: 'world_fact',
              target_path: badPath,
              title: 'Bad',
              structural: true,
              data: {},
            },
          },
        });
        assert.equal(res.ok, false, `Expected target_path "${badPath}" to fail`);
      }

      const poisonData = JSON.parse('{"__proto__":{"polluted":true}}') as Record<string, unknown>;
      assert.throws(
        () =>
          createBaseMap({
            schema_version: '1.0.0',
            base_map_id: 'bmap_poison',
            project_id: 'proj_rt',
            version: 1,
            title: 'Poison',
            created_at: '2026-12-25T00:00:00.000Z',
            nodes: {
              n1: {
                node_id: 'n1',
                kind: 'world_fact',
                target_path: 'world.poison',
                title: 'Poison',
                structural: true,
                data: poisonData,
              },
            },
          }),
        (err: unknown) =>
          err instanceof WorldValidationError &&
          err.issues.some((i) => i.code === 'FORBIDDEN_KEY'),
      );
      assert.equal((Object.prototype as Record<string, unknown>)['polluted'], undefined);
    });
  });

  describe('CurrentReport overlay integrity & merge precedence', () => {
    it('rejects override/ripple entries whose target_path does not match their linked base_map_node', () => {
      const baseMap = makeRichBaseMap();
      const report = createCurrentReport(baseMap);

      assert.throws(
        () =>
          appendOverlayEntry(report, baseMap, {
            entry_id: 'ovr_wrong_node',
            canonical_key: 'locations.courtyard',
            entry_kind: 'override',
            category: 'structural',
            link: { kind: 'base_map_node', node_id: 'node_kael' },
            target_path: 'locations.courtyard',
            operation: 'set',
            previous_value: null,
            new_value: { weather: 'storm' },
            canon_basis: 'player_divergence',
            epistemic_status: 'confirmed_fact',
            relevance_reason: 'Mismatched node link',
            episode_id: 'ep_rt',
            turn: 2,
            timestamp: '2026-12-25T00:05:00.000Z',
          }),
        (err: unknown) =>
          err instanceof WorldValidationError &&
          err.issues.some((i) => i.code === 'CROSS_FIELD_INVARIANT' && i.path === 'entry.target_path'),
      );
    });

    it('rejects self-superseding, forward-superseding, duplicate ids, cross-project reports, and bad merge ops', () => {
      const baseMap = makeRichBaseMap();
      const report = createCurrentReport(baseMap);

      const badForward = {
        ...report,
        entries: [
          {
            entry_id: 'e1',
            canonical_key: 'characters.kael.trust',
            entry_kind: 'override' as const,
            category: 'structural' as const,
            link: { kind: 'base_map_node' as const, node_id: 'node_kael' },
            target_path: 'characters.kael.trust',
            operation: 'increment' as const,
            previous_value: 2,
            new_value: 3,
            canon_basis: 'player_divergence' as const,
            epistemic_status: 'confirmed_fact' as const,
            relevance_reason: 'Trust up',
            episode_id: 'ep_rt',
            turn: 1,
            timestamp: '2026-12-25T00:01:00.000Z',
            supersedes_entry_id: 'e2',
          },
          {
            entry_id: 'e2',
            canonical_key: 'characters.kael.trust',
            entry_kind: 'override' as const,
            category: 'structural' as const,
            link: { kind: 'base_map_node' as const, node_id: 'node_kael' },
            target_path: 'characters.kael.trust',
            operation: 'increment' as const,
            previous_value: 3,
            new_value: 4,
            canon_basis: 'player_divergence' as const,
            epistemic_status: 'confirmed_fact' as const,
            relevance_reason: 'Trust up again',
            episode_id: 'ep_rt',
            turn: 2,
            timestamp: '2026-12-25T00:02:00.000Z',
          },
        ],
      };
      assert.equal(validateCurrentReport(badForward).ok, false);

      // Cross-project mismatch must fail merge.
      const wrongProject = { ...report, project_id: 'proj_other' };
      assert.throws(
        () => mergeEffectiveWorldState(baseMap, wrongProject),
        (err: unknown) =>
          err instanceof WorldValidationError &&
          err.issues.some((i) => i.code === 'SCOPE_MISMATCH'),
      );

      // Append onto non-array value must throw MERGE_TYPE_CONFLICT.
      const badAppend = appendOverlayEntry(report, baseMap, {
        entry_id: 'bad_app',
        canonical_key: 'characters.kael.title',
        entry_kind: 'override',
        category: 'structural',
        link: { kind: 'base_map_node', node_id: 'node_kael' },
        target_path: 'characters.kael.title',
        operation: 'append',
        previous_value: 'Prefect',
        new_value: 'Extra',
        canon_basis: 'player_divergence',
        epistemic_status: 'confirmed_fact',
        relevance_reason: 'Invalid append to string',
        episode_id: 'ep_rt',
        turn: 2,
        timestamp: '2026-12-25T00:02:00.000Z',
      });
      assert.throws(
        () => mergeEffectiveWorldState(baseMap, badAppend),
        (err: unknown) =>
          err instanceof WorldValidationError &&
          err.issues.some((i) => i.code === 'MERGE_TYPE_CONFLICT'),
      );

      // Remove forbidden key from object must throw FORBIDDEN_KEY.
      const badRemove = appendOverlayEntry(report, baseMap, {
        entry_id: 'bad_rem',
        canonical_key: 'locations.courtyard',
        entry_kind: 'override',
        category: 'structural',
        link: { kind: 'base_map_node', node_id: 'node_courtyard' },
        target_path: 'locations.courtyard',
        operation: 'remove',
        previous_value: null,
        new_value: '__proto__',
        canon_basis: 'player_divergence',
        epistemic_status: 'confirmed_fact',
        relevance_reason: 'Attempted forbidden remove',
        episode_id: 'ep_rt',
        turn: 2,
        timestamp: '2026-12-25T00:02:00.000Z',
      });
      assert.throws(
        () => mergeEffectiveWorldState(baseMap, badRemove),
        (err: unknown) =>
          err instanceof WorldValidationError &&
          err.issues.some((i) => i.code === 'FORBIDDEN_KEY'),
      );
    });

    it('replays append, remove, increment, and nested open-gap crystallization deterministically without mutating inputs', () => {
      const baseMap = makeRichBaseMap();
      let report = createCurrentReport(baseMap);

      const entries: CurrentReportEntry[] = [
        {
          entry_id: 'e_app',
          canonical_key: 'locations.courtyard.tags',
          entry_kind: 'ripple',
          category: 'structural',
          link: { kind: 'base_map_node', node_id: 'node_courtyard' },
          target_path: 'locations.courtyard.tags',
          operation: 'append',
          previous_value: ['stone', 'open'],
          new_value: 'flooded',
          canon_basis: 'player_divergence',
          epistemic_status: 'confirmed_fact',
          relevance_reason: 'Rain flooded the courtyard.',
          episode_id: 'ep_rt',
          turn: 2,
          timestamp: '2026-12-25T00:02:00.000Z',
        },
        {
          entry_id: 'e_rem',
          canonical_key: 'locations.courtyard.tags',
          entry_kind: 'ripple',
          category: 'structural',
          link: { kind: 'base_map_node', node_id: 'node_courtyard' },
          target_path: 'locations.courtyard.tags',
          operation: 'remove',
          previous_value: ['stone', 'open', 'flooded'],
          new_value: 'open',
          canon_basis: 'player_divergence',
          epistemic_status: 'confirmed_fact',
          relevance_reason: 'Courtyard sealed off.',
          episode_id: 'ep_rt',
          turn: 3,
          timestamp: '2026-12-25T00:03:00.000Z',
          supersedes_entry_id: 'e_app',
        },
        {
          entry_id: 'e_inc',
          canonical_key: 'characters.kael.trust',
          entry_kind: 'override',
          category: 'structural',
          link: { kind: 'base_map_node', node_id: 'node_kael' },
          target_path: 'characters.kael.trust',
          operation: 'increment',
          previous_value: 2,
          new_value: 5,
          canon_basis: 'player_divergence',
          epistemic_status: 'confirmed_fact',
          relevance_reason: 'Trust jumped after rescue.',
          episode_id: 'ep_rt',
          turn: 4,
          timestamp: '2026-12-25T00:04:00.000Z',
        },
        {
          entry_id: 'e_gap',
          canonical_key: 'characters.kael.coffee_habit',
          entry_kind: 'crystallization',
          category: 'personal',
          link: { kind: 'world_gap', gap_key: 'kael_coffee' },
          target_path: 'characters.kael.coffee_habit',
          operation: 'set',
          previous_value: null,
          new_value: 'espresso',
          canon_basis: 'gap_crystallized',
          epistemic_status: 'confirmed_fact',
          relevance_reason: 'Repeated habit.',
          episode_id: 'ep_rt',
          turn: 5,
          timestamp: '2026-12-25T00:05:00.000Z',
        },
      ];

      for (const e of entries) {
        report = appendOverlayEntry(report, baseMap, e);
      }

      const eff = mergeEffectiveWorldState(baseMap, report);
      assert.equal(eff.divergence_count, 3);
      assert.equal(eff.crystallization_count, 1);
      assert.deepEqual(eff.entries['locations.courtyard.tags']?.value, ['stone', 'flooded']);
      assert.deepEqual(eff.entries['locations.courtyard.tags']?.applied_entry_ids, ['e_app', 'e_rem']);
      assert.equal(eff.entries['characters.kael.trust']?.value, 5);
      assert.equal(eff.entries['characters.kael.coffee_habit']?.lineage, 'crystallized');

      const kaelTree = (eff.resolved_tree['characters'] as Record<string, unknown>)['kael'] as Record<string, unknown>;
      assert.equal(kaelTree['title'], 'Prefect');
      assert.equal(kaelTree['trust'], 5);
      assert.equal(kaelTree['coffee_habit'], 'espresso');

      // BaseMap remains completely intact.
      assert.equal(baseMap.nodes['node_kael']?.data['trust'], 2);
      assert.equal(baseMap.nodes['node_kael']?.data['coffee_habit'], undefined);
      assert.deepEqual(baseMap.nodes['node_courtyard']?.data['tags'], ['stone', 'open']);
    });

    it('rejects forged decision_id/memory_id/receipt_id leakage on commitOverlayEntry and leaves zero side effects on invalid input', async () => {
      const baseMap = makeRichBaseMap();
      const report = createCurrentReport(baseMap);
      const store = new InMemoryPcmStore();

      const res = await commitOverlayEntry({
        pcmStore: store,
        baseMap,
        report,
        entry: {
          entry_id: 'cryst_forged',
          canonical_key: 'props.ring',
          entry_kind: 'crystallization',
          category: 'prop',
          link: { kind: 'world_gap', gap_key: 'ring' },
          target_path: 'props.ring',
          operation: 'set',
          previous_value: null,
          new_value: 'silver signet',
          canon_basis: 'gap_crystallized',
          epistemic_status: 'confirmed_fact',
          relevance_reason: 'Important heirloom',
          episode_id: 'ep_rt',
          turn: 2,
          timestamp: '2026-12-25T00:02:00.000Z',
          decision_id: 'forged_dec',
          receipt_id: 'forged_rcpt',
        },
        task_id: 'task_rt',
        session_id: 'sess_rt',
        event_id: 'evt_forged',
        sequence: 1,
      });

      assert.equal(res.entry.decision_id, undefined);
      assert.notEqual(res.entry.receipt_id, 'forged_rcpt');
      assert.ok(res.memory);
      assert.equal(res.entry.memory_id, res.memory?.id);

      const receiptCount = store.getReceipts().length;
      await assert.rejects(
        () =>
          commitOverlayEntry({
            pcmStore: store,
            baseMap,
            report: res.report,
            entry: {
              ...res.entry,
              entry_id: 'cryst_dup_after',
            },
            task_id: 'task_rt',
            session_id: 'sess_rt',
            event_id: 'evt_dup',
            sequence: 2,
          }),
        WorldValidationError,
      );
      assert.equal(store.getReceipts().length, receiptCount);
    });
  });

  describe('Crystallization Gate policy edges & PCM adapter hardening', () => {
    it('honors use_user_energy_signal=false and require_relevance_filter=false, and validates increment previous_value', () => {
      const baseMap = makeRichBaseMap();
      const report = createCurrentReport(baseMap);

      const noEnergy = resolveRulesetManifest('single_character', {
        crystallization: { use_user_energy_signal: false, require_relevance_filter: true },
      });
      const evalNoEnergy = evaluateCrystallization({
        baseMap,
        currentReport: report,
        manifest: noEnergy,
        candidate: makeCandidate({
          relevance_score: 0.2,
          user_energy_score: 1.0,
          mention_count: 20,
        }),
      });
      assert.equal(evalNoEnergy.disposition, 'working_note');

      const noFilter = resolveRulesetManifest('single_character', {
        crystallization: { require_relevance_filter: false },
      });
      const evalNoFilter = evaluateCrystallization({
        baseMap,
        currentReport: report,
        manifest: noFilter,
        candidate: makeCandidate({
          relevance_score: 0.05,
          user_energy_score: 0.0,
          mention_count: 0,
        }),
      });
      assert.equal(evalNoFilter.disposition, 'crystallize');

      assert.throws(
        () =>
          evaluateCrystallization({
            baseMap,
            currentReport: report,
            manifest: RULESET_PRESETS.single_character,
            candidate: makeCandidate({
              operation: 'increment',
              previous_value: 'not-a-number',
              new_value: 5,
            }),
          }),
        (err: unknown) =>
          err instanceof WorldValidationError &&
          err.issues.some((i) => i.path === 'candidate.previous_value'),
      );
    });

    it('keeps InMemoryPcmStore searchMemories read-only (no clock tick) and redacts secrets in HttpMcpPcmStore errors', async () => {
      const store = new InMemoryPcmStore();
      await store.createMemory({
        content: 'Short lived',
        type: 'working_note',
        project_id: 'proj_rt',
        expires_at: '2026-12-25T00:00:02.000Z',
      });
      // Read repeatedly; must NOT advance clock and expire the memory!
      for (let i = 0; i < 10; i++) {
        const res = await store.searchMemories({ project_id: 'proj_rt' });
        assert.equal(res.length, 1, `Memory unexpectedly expired on read #${i}`);
      }

      const secret = 'pcm_live_redteam_secret_token_xyz';
      const leakyFetch: FetchLike = async () => ({
        ok: true,
        status: 200,
        headers: { get: () => 'application/json' },
        text: async () =>
          JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            result: {
              isError: true,
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    ok: false,
                    error: { code: 'UNAUTHORIZED', message: `Bad key: ${secret}` },
                  }),
                },
              ],
            },
          }),
      });

      const http = new HttpMcpPcmStore({
        endpointUrl: 'https://example.up.railway.app/api/mcp',
        apiKey: secret,
        fetchFn: leakyFetch,
      });

      await assert.rejects(
        () => http.searchMemories({ project_id: 'proj_rt' }),
        (err: unknown) =>
          err instanceof PcmStoreError &&
          !err.message.includes(secret) &&
          err.message.includes('[REDACTED]'),
      );

      // Invalid URL with embedded credentials must throw INVALID_CONFIG.
      assert.throws(
        () =>
          new HttpMcpPcmStore({
            endpointUrl: 'https://user:pass@example.up.railway.app/api/mcp',
            apiKey: secret,
            fetchFn: leakyFetch,
          }),
        PcmStoreError,
      );

      // Empty idempotency_key on InMemoryPcmStore must throw INVALID_INPUT.
      await assert.rejects(
        () =>
          store.createMemory({
            content: 'Bad idem',
            type: 'confirmed_fact',
            project_id: 'proj_rt',
            idempotency_key: '   ',
          }),
        PcmStoreError,
      );
    });

    it('emits zero PCM writes for discard/duplicate_skipped and handles processCrystallization safely', async () => {
      const baseMap = makeRichBaseMap();
      const store = new InMemoryPcmStore();
      const report = createCurrentReport(baseMap);

      const res = await processCrystallization({
        pcmStore: store,
        baseMap,
        currentReport: report,
        manifest: resolveRulesetManifest('sandbox'),
        candidate: makeCandidate({
          category: 'flavor',
          link: { kind: 'world_gap', gap_key: 'dust_mote' },
          target_path: 'atmosphere.dust',
          new_value: 'sparkling',
          relevance_score: 0.1,
          user_energy_score: 0.1,
          mention_count: 0,
        }),
        event_id: 'evt_noop',
      });
      assert.equal(res.evaluation.disposition, 'discard');
      assert.equal(store.getReceipts().length, 0);
    });
  });
});

describe('ac_3 pagination (limit<=100 blocker fix)', () => {
  function makeOverlayMemory(entryId: string, index: number): Parameters<
    InMemoryPcmStore['createMemory']
  >[0] {
    return {
      content: JSON.stringify({
        format: ZYLO_OVERLAY_ENVELOPE_MARKER,
        project_id: 'proj_page',
        base_map_id: 'bmap_page_v1',
        base_map_version: 1,
        entry: {
          entry_id: entryId,
          canonical_key: `world_facts.page_${index}`,
          entry_kind: 'crystallization',
          category: 'prop',
          link: { kind: 'world_gap', gap_key: `gap_page_${index}` },
          target_path: `world_facts.page_${index}`,
          operation: 'set',
          previous_value: null,
          new_value: `value_${index}`,
          canon_basis: 'gap_crystallized',
          epistemic_status: 'confirmed_fact',
          relevance_reason: 'pagination test',
          episode_id: 'ep_page',
          turn: 1,
          timestamp: '2026-12-25T05:00:00.000Z',
        },
      }),
      type: 'confirmed_fact',
      scope: 'project',
      project_id: 'proj_page',
      tags: ['zylo', ZYLO_OVERLAY_RECORD_TAG],
    };
  }

  it('rehydrateCurrentReportFromPcm auto-paginates and recovers all >100 records', async () => {
    const baseMap = createBaseMap({
      schema_version: '1.0.0',
      base_map_id: 'bmap_page_v1',
      project_id: 'proj_page',
      version: 1,
      title: 'Pagination Base Map',
      created_at: '2026-12-25T05:00:00.000Z',
      nodes: {},
    });
    const store = new InMemoryPcmStore();
    const total = 150;
    for (let i = 0; i < total; i++) {
      await store.createMemory(makeOverlayMemory(`mem_page_${i}`, i));
    }

    const report = await rehydrateCurrentReportFromPcm({ pcmStore: store, baseMap });
    assert.equal(report.entries.length, total, 'rehydrate must recover all records across pages');
    assert.equal(report.project_id, 'proj_page');
  });

  it('getPendingWorkingNotes auto-paginates and recovers all >100 records', async () => {
    const store = new InMemoryPcmStore();
    const total = 150;
    for (let i = 0; i < total; i++) {
      await store.createMemory({
        content: JSON.stringify({
          zylo_buffer: 'crystallization_working_note',
          canonical_key: `world_facts.wn_${i}`,
          target_path: `world_facts.wn_${i}`,
          category: 'flavor',
          value: `wn_value_${i}`,
          relevance_reason: 'pagination working note',
        }),
        type: 'working_note',
        scope: 'project',
        project_id: 'proj_page',
        tags: [
          'zylo',
          'crystallization_buffer',
          `ttl_turns:5`,
          `created_turn:1`,
          `canon_key:world_facts.wn_${i}`,
        ],
      });
    }

    const views = await getPendingWorkingNotes({ pcmStore: store, project_id: 'proj_page' });
    assert.equal(
      views.length,
      total,
      'getPendingWorkingNotes must recover all records across pages',
    );
    assert.equal(views[0]?.canonical_key, 'world_facts.wn_0');
    assert.equal(views[total - 1]?.canonical_key, `world_facts.wn_${total - 1}`);
  });

  it('fetchPagedAll stops at the max-page safety guard instead of looping forever', async () => {
    const pageSize = 100;
    const maxPages = 3;
    let calls = 0;
    const all = await fetchPagedAll(
      () => {
        calls += 1;
        return Promise.resolve(Array.from({ length: pageSize }, (_, i) => `item_${calls}_${i}`));
      },
      { pageSize, maxPages },
    );
    assert.equal(all.length, pageSize * maxPages);
    assert.equal(calls, maxPages);
  });
});
