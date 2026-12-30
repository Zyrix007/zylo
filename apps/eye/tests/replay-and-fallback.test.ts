import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createBaseMap, resolveRulesetManifest } from 'zylo-core';
import {
  BLIND_MODE_SPEC_REF,
  DEFAULT_EYE_TOPOLOGY,
  EYE_PALETTE,
  LoopbackRendererEmitter,
  MIN_TOUCH_TARGET_PX,
  ReplayStore,
  buildEyeSvgMarkup,
  createEyeStoreBundle,
  createZoomState,
  getEyeBlindStatus,
  hitTestNode,
  probeEyeHardware,
  projectFilaments,
  projectNodes,
  sampleImpulsePoint,
  sampleNodeMembraneRing,
  selectFallbackRenderer,
  type EyeRendererInstance,
  type RendererCallbacks,
  type WebSocketLike,
} from '../dist/index.js';

function makeValidNarrationEvent(seq: number, text: string) {
  return {
    schema_version: '1.0.0',
    event_id: `evt_replay_${seq}`,
    session_id: 'sess_lane_a',
    project_id: 'proj_zylo-phase2-eye',
    episode_id: 'ep_001',
    sequence: seq,
    turn: seq,
    timestamp: '2026-12-30T00:00:00.000Z',
    source: { layer: 'writer' },
    type: 'narration',
    payload: {
      text,
      perspective: 'second',
    },
  };
}

function makeFakeHost(): HTMLElement {
  return {} as HTMLElement;
}

function makeStubInstance(mode: 'webgl2' | 'canvas2d' | 'plain_text'): EyeRendererInstance {
  return {
    mode,
    render() {},
    dispose() {},
  };
}

describe('Zero-Token Replay, store adapters, A3 blind delegation, and graphics fallback chain', () => {
  it('ReplayStore validates events via core schema and replays at zero token cost', () => {
    const store = new ReplayStore();
    const res = store.load([
      makeValidNarrationEvent(1, 'Rain taps glass.'),
      { bad: true },
      makeValidNarrationEvent(2, 'Streetlamp flickers.'),
    ]);
    assert.equal(res.accepted, 2);
    assert.equal(res.rejected, 1);
    assert.equal(res.errors.length, 1);

    const first = store.next();
    assert.equal(first.tokens_used, 0);
    assert.equal(first.index, 0);
    assert.equal(first.total, 2);
    assert.equal(first.event?.type, 'narration');

    const second = store.next();
    assert.equal(second.tokens_used, 0);
    assert.equal(second.index, 1);

    const end = store.next();
    assert.equal(end.event, null);
    assert.equal(end.tokens_used, 0);

    store.reset();
    assert.equal(store.progress.cursor, 0);
    assert.equal(store.progress.tokens_used, 0);
  });

  it('createEyeStoreBundle wires InMemoryPcmStore and pure-TS VectorStore without Node APIs', async () => {
    const bundle = await createEyeStoreBundle({ preferredVectorBackend: 'memory' });
    assert.equal(bundle.vector_backend, 'memory');

    const baseMap = createBaseMap({
      schema_version: '1.0.0',
      base_map_id: 'bmap_lane_a_test',
      project_id: 'proj_zylo-phase2-eye',
      version: 1,
      title: 'Topology Fixture',
      created_at: '2026-12-30T00:00:00.000Z',
      nodes: {
        room_a: {
          node_id: 'room_a',
          kind: 'location',
          title: 'Archway',
          target_path: 'locations.archway',
          structural: false,
          data: { description: 'Soot-stained stone arch with brass lantern.' },
        },
        room_b: {
          node_id: 'room_b',
          kind: 'location',
          title: 'Courtyard',
          target_path: 'locations.courtyard',
          structural: false,
          data: { description: 'Open gravel yard under low mist.' },
        },
      },
    });
    const indexed = await bundle.indexBaseMap(baseMap);
    assert.equal(indexed, 2);

    const hits = await bundle.vector.query('brass lantern archway', { topK: 1 });
    assert.equal(hits.length, 1);
    assert.equal(hits[0]?.id, 'base:room_a');

    await bundle.close();
  });

  it('A3: getEyeBlindStatus delegates directly to engine blind-mode contract', () => {
    const manifest = resolveRulesetManifest('sandbox', {
      blind_mode: {
        enabled: true,
        title: 'Masked Ledger',
        blurb: 'Details remain sealed.',
        warning_gates: [
          {
            gate_id: 'gate_1',
            step_index: 1,
            title: 'Confirm Spoiler Lift',
            warning: 'Hidden entries will become visible.',
          },
        ],
        reveal_rules: [
          {
            reveal_id: 'rev_arch',
            trigger_kind: 'milestone',
            trigger_ref: 'found_lantern',
            label: 'Archway Record',
            summary: 'Lantern discovered.',
          },
        ],
      },
    });

    const locked = getEyeBlindStatus(manifest);
    assert.equal(locked.spec_ref, BLIND_MODE_SPEC_REF);
    assert.equal(locked.active, true);
    assert.equal(locked.reveals.locked_count, 1);
    assert.equal(locked.reveals.unlocked_entries.length, 0);

    const unlocked = getEyeBlindStatus(manifest, {
      revealInput: { milestones: ['found_lantern'], currentTurn: 3 },
    });
    assert.equal(unlocked.reveals.locked_count, 0);
    assert.equal(unlocked.reveals.unlocked_entries.length, 1);
    assert.equal(unlocked.reveals.unlocked_entries[0]?.label, 'Archway Record');
  });

  it('graphics fallback chain steps WebGL2 -> Canvas2D -> Plain Text cleanly', () => {
    const host = makeFakeHost();
    const cb: RendererCallbacks = { onNodeSelect: () => {} };

    const webglOk = selectFallbackRenderer(host, DEFAULT_EYE_TOPOLOGY, cb, {
      preference: 'auto',
      factories: {
        webgl2: () => makeStubInstance('webgl2'),
        canvas2d: () => makeStubInstance('canvas2d'),
        plain_text: () => makeStubInstance('plain_text'),
      },
    });
    assert.equal(webglOk.mode, 'webgl2');
    assert.deepEqual(webglOk.attempted, ['webgl2']);

    const toCanvas = selectFallbackRenderer(host, DEFAULT_EYE_TOPOLOGY, cb, {
      preference: 'auto',
      factories: {
        webgl2: () => {
          throw new Error('no webgl2');
        },
        canvas2d: () => makeStubInstance('canvas2d'),
        plain_text: () => makeStubInstance('plain_text'),
      },
    });
    assert.equal(toCanvas.mode, 'canvas2d');
    assert.deepEqual(toCanvas.attempted, ['webgl2', 'canvas2d']);

    const toPlain = selectFallbackRenderer(host, DEFAULT_EYE_TOPOLOGY, cb, {
      preference: 'auto',
      factories: {
        webgl2: () => {
          throw new Error('no webgl2');
        },
        canvas2d: () => {
          throw new Error('no canvas2d');
        },
        plain_text: () => makeStubInstance('plain_text'),
      },
    });
    assert.equal(toPlain.mode, 'plain_text');
    assert.deepEqual(toPlain.attempted, ['webgl2', 'canvas2d', 'plain_text']);

    // Manual override
    const manual = selectFallbackRenderer(host, DEFAULT_EYE_TOPOLOGY, cb, {
      preference: 'plain_text',
      factories: {
        webgl2: () => makeStubInstance('webgl2'),
        canvas2d: () => makeStubInstance('canvas2d'),
        plain_text: () => makeStubInstance('plain_text'),
      },
    });
    assert.equal(manual.mode, 'plain_text');
    assert.deepEqual(manual.attempted, ['plain_text']);
  });

  it('probeEyeHardware recommends Canvas2D on <=2GB memory and handles Node SSR safely', () => {
    const nodeHw = probeEyeHardware();
    assert.equal(nodeHw.recommended_renderer, 'plain_text');

    const lowMemHw = probeEyeHardware({
      navigator: { deviceMemory: 2, hardwareConcurrency: 4 },
      innerWidth: 360,
      innerHeight: 640,
      visualViewport: { height: 420, offsetTop: 0 },
      matchMedia: () => ({ matches: true }),
      document: {
        createElement: () => ({
          getContext: (id: string) => (id === 'webgl2' || id === '2d' ? {} : null),
        }),
      },
    });
    assert.equal(lowMemHw.webgl2, true);
    assert.equal(lowMemHw.reduced_motion, true);
    assert.equal(lowMemHw.visual_viewport_bottom_inset, 220);
    assert.equal(lowMemHw.recommended_renderer, 'canvas2d');
  });

  it('topology enforces >=56px touch hit-boxes and clean geometry math across viewports', () => {
    const zoom = createZoomState();
    for (const [w, h] of [
      [360, 640],
      [1440, 900],
    ] as const) {
      const nodes = projectNodes(DEFAULT_EYE_TOPOLOGY, w, h, 'hub', zoom);
      assert.equal(nodes.length, DEFAULT_EYE_TOPOLOGY.nodes.length);
      for (const pn of nodes) {
        assert.ok(pn.hitDiameterPx >= MIN_TOUCH_TARGET_PX, `Node ${pn.node.id} hit-box < 56px at ${w}x${h}`);
      }
      const hub = nodes.find((n) => n.node.id === 'hub')!;
      assert.equal(hitTestNode(nodes, hub.cx, hub.cy)?.node.id, 'hub');
      assert.equal(hitTestNode(nodes, -500, -500), null);

      const filaments = projectFilaments(DEFAULT_EYE_TOPOLOGY, nodes, 'hub');
      assert.ok(filaments.some((f) => f.active));
      const p = sampleImpulsePoint(filaments[0]!.points, 0.42);
      assert.ok(p && Number.isFinite(p.x) && Number.isFinite(p.y));

      const ring = sampleNodeMembraneRing(hub, 0, 32);
      assert.equal(ring.length, 33);
    }
  });

  it('eye-svg respects Taste Filter palette and reduced-motion static state', () => {
    const activeSvg = buildEyeSvgMarkup({ state: 'tracking', gazeX: 2, reducedMotion: false });
    assert.ok(activeSvg.includes(EYE_PALETTE.void));
    assert.ok(activeSvg.includes(EYE_PALETTE.cyanActive));
    assert.ok(activeSvg.includes('data-motion="active"'));

    const staticSvg = buildEyeSvgMarkup({ state: 'idle', reducedMotion: true });
    assert.ok(staticSvg.includes('data-motion="static"'));

    const errSvg = buildEyeSvgMarkup({ state: 'error', reducedMotion: false });
    assert.ok(errSvg.includes('data-motion="static"'));
    assert.equal(errSvg.includes(EYE_PALETTE.cyanActive), false);
  });

  it('LoopbackRendererEmitter rejects non-loopback hosts, invalid events, and tracks ping/pong', () => {
    assert.throws(
      () =>
        new LoopbackRendererEmitter({
          schema_version: '1.0.0',
          type: 'threejs',
          transport: { mode: 'websocket', host: '192.168.1.40', port: 8787 },
        }),
      /INVALID_RENDERER_CONFIG/,
    );

    const emitter = new LoopbackRendererEmitter({
      schema_version: '1.0.0',
      type: 'threejs',
      events: ['narration'],
      transport: { mode: 'websocket', host: '127.0.0.1', port: 8787 },
    });

    const sent: string[] = [];
    const listeners = new Map<string, Array<(ev: { readonly data?: unknown }) => void>>();
    const fakeWs: WebSocketLike = {
      readyState: 1,
      send(data: string) {
        sent.push(data);
      },
      close() {},
      addEventListener(type, fn) {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      },
      removeEventListener() {},
    };

    emitter.connect(() => fakeWs, 0);
    for (const fn of listeners.get('open') ?? []) fn({});
    assert.equal(emitter.sendPing(), true);
    for (const fn of listeners.get('message') ?? []) fn({ data: JSON.stringify({ type: 'pong' }) });

    const rejected = emitter.emitEvent({ bad: true });
    assert.equal(rejected.emitted, false);
    assert.equal(rejected.reason, 'INVALID_EVENT');

    const ok = emitter.emitEvent(makeValidNarrationEvent(1, 'Wire signal.'));
    assert.equal(ok.emitted, true);

    const snap = emitter.snapshot();
    assert.equal(snap.read_only, true);
    assert.equal(snap.connected, true);
    assert.equal(snap.events_emitted, 1);
    assert.equal(snap.events_rejected, 1);
    assert.equal(snap.pings_sent, 1);
    assert.equal(snap.pongs_received, 1);
    assert.ok(snap.last_pong_at !== null);
    assert.equal(sent.length, 2);
    assert.ok(sent[1]?.includes('"read_only":true'));

    emitter.disconnect();
  });
});
