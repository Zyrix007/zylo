import assert from 'node:assert/strict';
import * as http from 'node:http';
import { describe, it } from 'node:test';
import {
  appendOverlayEntry,
  createBaseMap,
  createCurrentReport,
  resolveRulesetManifest,
} from 'zylo-core';
import {
  BLIND_MODE_SPEC_REF,
  EyeSession,
  ONBOARDING_COPY,
  advanceOnboardingState,
  createInitialOnboardingState,
  formatDualProjectionBadge,
  formatHonestStreamStatus,
  getGuidedStepDescriptor,
  getMobileActionBarDescriptors,
  nextFontScale,
  probeByomEndpoint,
} from '../dist/index.js';

function makeFixtureBaseMap() {
  return createBaseMap({
    schema_version: '1.0.0',
    base_map_id: 'bmap_lane_b_test',
    project_id: 'proj_zylo-phase2-eye',
    version: 1,
    title: 'Lane B Fixture',
    created_at: '2026-12-30T00:00:00.000Z',
    nodes: {
      hub_room: {
        node_id: 'hub_room',
        kind: 'location',
        title: 'Central Node',
        target_path: 'locations.central_node',
        structural: false,
        data: { status: 'baseline', atmosphere: 'quiet' },
      },
      side_room: {
        node_id: 'side_room',
        kind: 'location',
        title: 'Side Node',
        target_path: 'locations.side_node',
        structural: false,
        data: { status: 'idle' },
      },
    },
  });
}

describe('Lane B (Linux x64 / Node v22 stubbed-DOM proofs, B1-B6)', () => {
  it('B1 oq_ui_1: Clinical is 1-screen, Guided Watcher is 3-step diegetic intro with exact privacy line', () => {
    assert.equal(ONBOARDING_COPY.privacy_loyalty, 'Nobody else sees these worlds. Only you, and the ledger.');
    assert.equal(ONBOARDING_COPY.guided_steps.length, 3);

    const clinical = advanceOnboardingState({ ...createInitialOnboardingState(true), track: 'clinical' });
    assert.equal(clinical.completed, true);

    let guided = { ...createInitialOnboardingState(true), track: 'guided' as const };
    assert.equal(getGuidedStepDescriptor(guided.guidedStep).node_id, 'hub');
    const step2 = advanceOnboardingState(guided);
    assert.equal(step2.completed, false);
    assert.equal(step2.next.guidedStep, 2);
    const step3 = advanceOnboardingState(step2.next);
    assert.equal(step3.completed, false);
    assert.equal(step3.next.guidedStep, 3);
    const done = advanceOnboardingState(step3.next);
    assert.equal(done.completed, true);
  });

  it('B1 oq_ui_2: BYOM probe verifies /models before claim, flags LiteRT-LM sampler divergence, scrubs secrets, handles ECONNREFUSED', async () => {
    const server = http.createServer((req, res) => {
      if (req.url === '/v1/models') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'gemma-4-e4b-it' }] }));
        return;
      }
      if (req.url === '/fail/models') {
        res.writeHead(401, { 'Content-Type': 'text/plain' });
        res.end('denied for key-super-secret-9999');
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const base = `http://127.0.0.1:${addr.port}`;

    try {
      const hired = await probeByomEndpoint({
        baseUrl: `${base}/v1`,
        runtimeHint: 'litert_lm',
      });
      assert.equal(hired.status, 'hired');
      assert.deepEqual(hired.models, ['gemma-4-e4b-it']);
      assert.equal(hired.sampler_divergence_required, true);
      assert.ok(hired.sampler_policy_note?.includes('top_k > 1'));

      const denied = await probeByomEndpoint({
        baseUrl: `${base}/fail`,
        apiKey: 'key-super-secret-9999',
      });
      assert.equal(denied.status, 'rejected');
      assert.equal(denied.message.includes('key-super-secret-9999'), false);
      assert.ok(denied.message.includes('[REDACTED]'));
    } finally {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    const refused = await probeByomEndpoint({
      baseUrl: `${base}/v1`,
      timeoutMs: 2000,
    });
    assert.equal(refused.status, 'rejected');
    assert.equal(refused.error_code, 'ECONNREFUSED');
    assert.ok(refused.guidance?.includes('OlliteRT'));
  });

  it('B2 oq_ui_3: 5-Level Ladder + 3-Layer Blind Mode sequential 1..N seals and reveals are engine-driven', async () => {
    const baseMap = makeFixtureBaseMap();
    const manifest = resolveRulesetManifest('sandbox', {
      blind_mode: {
        enabled: true,
        title: 'Sealed Ledger',
        blurb: 'Discovery through play.',
        warning_gates: [
          { gate_id: 'g1', step_index: 1, title: 'Seal One', warning: 'First acknowledgment.' },
          { gate_id: 'g2', step_index: 2, title: 'Seal Two', warning: 'Second acknowledgment.' },
        ],
        reveal_rules: [
          {
            reveal_id: 'rev_1',
            trigger_kind: 'milestone',
            trigger_ref: 'node_opened',
            label: 'Opened Node',
            summary: 'Baseline record visible.',
          },
        ],
      },
    });
    const session = await EyeSession.create({ baseMap, manifest });
    try {
      assert.equal(session.getBlindSpecRef(), BLIND_MODE_SPEC_REF);
      assert.equal(session.listLadderTiers().length, 5);
      const specL4 = session.setDifficultyTier('L4');
      assert.equal(specL4.tier, 'L4');
      assert.equal(session.getActiveTier(), 'L4');
      assert.equal(session.isBlindActive(), true);

      // Before seals acknowledged: gate verification fails, reveal locked.
      const beforeVerify = await session.verifyBlindGates();
      assert.equal(beforeVerify.ok, false);
      assert.equal(session.evaluateCurrentReveals().locked_count, 1);

      const ack1 = await session.acknowledgeNextBlindGate();
      assert.equal(ack1.unlocked, false);
      assert.equal(ack1.remaining, 1);
      assert.ok(ack1.receiptId.startsWith('rcpt_'));

      const ack2 = await session.acknowledgeNextBlindGate();
      assert.equal(ack2.unlocked, true);
      assert.equal(ack2.remaining, 0);
      assert.equal((await session.verifyBlindGates()).ok, true);

      // Trigger milestone -> reveal unlocks strictly via engine.
      session.milestones.push('node_opened');
      const reveals = session.evaluateCurrentReveals();
      assert.equal(reveals.locked_count, 0);
      assert.equal(reveals.unlocked_entries[0]?.label, 'Opened Node');

      const playerView = session.getBlindPlayerView();
      assert.equal(playerView.receipts_visible, false);
      assert.equal(playerView.lock_visible, false);
    } finally {
      await session.dispose();
    }
  });

  it('B2/B3/B6: editors, Dual-Projection counts, Zero-Token dry-run, Replay, World State, Cold Storage, Aftermath v2, What-If Fork, Save/Rollback', async () => {
    const baseMap = makeFixtureBaseMap();
    let report = createCurrentReport(baseMap);
    report = appendOverlayEntry(report, baseMap, {
      entry_id: 'ov_1',
      entry_kind: 'override',
      category: 'personal',
      link: { kind: 'base_map_node', node_id: 'hub_room' },
      episode_id: 'ep_001',
      target_path: 'locations.central_node.atmosphere',
      canonical_key: 'locations.central_node.atmosphere',
      operation: 'set',
      previous_value: 'quiet',
      new_value: 'charged',
      canon_basis: 'player_divergence',
      epistemic_status: 'confirmed_fact',
      turn: 1,
      timestamp: '2026-12-30T00:01:00.000Z',
      relevance_reason: 'player action',
    });
    report = appendOverlayEntry(report, baseMap, {
      entry_id: 'ov_2',
      entry_kind: 'override',
      category: 'flavor',
      link: { kind: 'base_map_node', node_id: 'side_room' },
      episode_id: 'ep_001',
      target_path: 'locations.side_node.status',
      canonical_key: 'locations.side_node.status',
      operation: 'set',
      previous_value: 'idle',
      new_value: 'dormant',
      canon_basis: 'player_divergence',
      epistemic_status: 'confirmed_fact',
      turn: 2,
      timestamp: '2026-12-30T00:02:00.000Z',
      relevance_reason: 'background shift',
    });

    const session = await EyeSession.create({ baseMap, currentReport: report, providerTier: 'strict' });
    session.currentTurn = 20;

    // Seed permissive-only vector entry so Dual-Projection counts are real engine outputs.
    await session.storeBundle.vector.upsert({
      id: 'vec_restricted',
      text: 'Central node high-intensity detail.',
      metadata: { content_tier: 'permissive', sensitivity: 'explicit' },
    });

    const originalFetch = globalThis.fetch;
    // B6 proof: forbid ALL network requests during Dry-Run and Replay!
    globalThis.fetch = async () => {
      throw new Error('NETWORK_FORBIDDEN_IN_ZERO_TOKEN_PATH');
    };

    try {
      // Character Editor + secret rejection
      session.upsertCharacter({
        character_id: 'char_01',
        name: 'Observer Unit',
        voice: 'Clinical, terse.',
        knowledge_known: ['ledger'],
        knowledge_unknown: [],
        imperfection_rules: [],
      });
      session.setActiveCharacters(['char_01']);
      assert.throws(
        () =>
          session.upsertCharacter({
            character_id: 'char_bad',
            name: 'Bad',
            voice: 'sk-1234567890abcdef1234567890',
            knowledge_known: [],
            knowledge_unknown: [],
            imperfection_rules: [],
          }),
        /RAW_SECRET_FORBIDDEN/,
      );

      // Suggestion Box + Habit #7 pacing
      session.upsertSuggestionRule({ id: 'rule_terse', rule: 'Keep sentences clipped.', enabled: true });
      session.setHabit7Pacing({ enabled: true, min_soft_words: 200, target_words: 450, max_soft_words: 1200 });

      // Dry-run executes ZERO network calls and returns exact engine Dual-Projection counts.
      const dryStrict = await session.runDryRunTurn('Central node status.');
      assert.equal(dryStrict.dry_run, true);
      assert.equal(dryStrict.intern.tokens_used, 0);
      assert.ok(dryStrict.injected_character_ids.includes('char_01'));
      assert.ok(dryStrict.injected_rule_ids.includes('rule_terse'));
      const strictBadge = formatDualProjectionBadge(await session.getDualProjectionSummary('Central node'));
      assert.ok(strictBadge.includes('strict'));

      session.setProviderTier('permissive');
      const permBadge = formatDualProjectionBadge(await session.getDualProjectionSummary('Central node'));
      assert.ok(permBadge.includes('permissive'));

      // Replay spends zero tokens and zero network.
      session.storeBundle.replay.load([
        {
          schema_version: '1.0.0',
          event_id: 'evt_r1',
          session_id: 'sess_r',
          project_id: 'proj_zylo-phase2-eye',
          episode_id: 'ep_001',
          sequence: 1,
          turn: 1,
          timestamp: '2026-12-30T00:00:00.000Z',
          source: { layer: 'writer' },
          type: 'narration',
          payload: { text: 'Replay line.', perspective: 'second' },
        },
      ]);
      const step = session.stepReplay();
      assert.equal(step.tokens_used, 0);
      assert.equal(step.event?.type, 'narration');

      // Off-screen World State & Cold Storage recall (non-destructive pin).
      const wsBefore = session.getWorldStateView(5);
      assert.equal(wsBefore.total_entries, 2);
      assert.ok(wsBefore.cold_entries >= 1);
      const coldId = wsBefore.cold_ids[0]!;
      session.pinColdEntry(coldId);
      const wsAfter = session.getWorldStateView(5);
      assert.ok(wsAfter.pinned_entry_ids.includes(coldId));
      assert.equal(wsAfter.cold_entries, wsBefore.cold_entries - 1);

      // Save / Rollback
      const snap = session.saveSnapshot();
      session.currentTurn = 99;
      session.rollbackToSnapshot(snap.snapshot_id);
      assert.equal(session.currentTurn, 20);
      assert.equal(session.rollbackCount, 1);

      // Aftermath v2 Promotion (leaves v1 untouched)
      const promo = session.promoteAftermathV2('Lane B Fixture v2');
      assert.equal(promo.previous_base_map_version, 1);
      assert.equal(promo.promoted_base_map.version, 2);
      assert.equal(session.baseMap.version, 1);

      // What-If Fork (leaves parent untouched)
      const fork = session.createWhatIfFork('fork_alt', 1);
      assert.equal(fork.fork_id, 'fork_alt');
      assert.equal(fork.report.entries.length, 1);
      assert.equal(session.currentReport.entries.length, 2);

      // Episode close packet verified
      const closed = session.closeEpisode('End of fixture.');
      assert.equal(closed.verified, true);
    } finally {
      globalThis.fetch = originalFetch;
      await session.dispose();
    }
  });

  it('B3/B4 oq_ui_4: honest white-impulse status (no %), action bar descriptors, font scale, hardware honesty', async () => {
    const prefill = formatHonestStreamStatus({
      phase: 'prefill',
      elapsed_ms: 14_200,
      ttfb_ms: null,
      chunks_received: 0,
      thinking_active: false,
    });
    assert.equal(prefill.includes('%'), false);
    assert.ok(prefill.includes('11-18s'));

    const thinking = formatHonestStreamStatus({
      phase: 'thinking',
      elapsed_ms: 68_500,
      ttfb_ms: 12_100,
      chunks_received: 4,
      thinking_active: true,
    });
    assert.equal(thinking.includes('%'), false);
    assert.ok(thinking.includes('thinking_silent'));

    const bar = getMobileActionBarDescriptors({
      pureHarness: true,
      activeSurface: 'hub',
      hasSnapshots: false,
    });
    assert.equal(bar.length, 5);
    assert.deepEqual(
      bar.map((x) => x.id),
      ['save', 'rollback', 'model', 'close_episode', 'pure_harness'],
    );
    assert.equal(nextFontScale(1), 1.15);
    assert.equal(nextFontScale(1.15), 1.3);
    assert.equal(nextFontScale(1.3), 1);

    const session = await EyeSession.create();
    try {
      const hw = session.getHardwarePanelData({
        webgl2: false,
        canvas2d: true,
        indexeddb: true,
        opfs: false,
        reduced_motion: true,
        device_memory_gb: 6,
        hardware_concurrency: 8,
        viewport_width: 360,
        viewport_height: 640,
        visual_viewport_bottom_inset: 0,
        recommended_renderer: 'canvas2d',
      });
      assert.equal(hw.estimate_only, true);
      assert.ok(hw.recommendations.some((r) => r.lane === 'permissive' && r.compatible));
      assert.ok(hw.recommendations.some((r) => r.lane === 'standard' && r.compatible));
    } finally {
      await session.dispose();
    }
  });
});
