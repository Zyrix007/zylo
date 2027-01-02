import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  EyeSession,
  TauriPcmStore,
  createNativeBridge,
  extractPngCharacterCardJson,
  importCleanRoomPayload,
  importMarkdownToWorld,
  lexiconLabel,
  probeByomEndpoint,
  streamRuntimeTurn,
  type SseChunkEvent,
  type TauriInvokeLike,
} from '../dist/index.js';
import { PcmStoreError } from 'zylo-core';

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    c ^= bytes[i]!;
    for (let j = 0; j < 8; j += 1) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngWithTextChunk(keyword: string, textValue: string): Uint8Array {
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const enc = new TextEncoder();
  const typeBytes = enc.encode('tEXt');
  const dataBytes = enc.encode(`${keyword}\0${textValue}`);
  const len = dataBytes.length;
  const chunk = new Uint8Array(12 + len);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, len, false);
  chunk.set(typeBytes, 4);
  chunk.set(dataBytes, 8);
  const crcInput = new Uint8Array(4 + len);
  crcInput.set(typeBytes, 0);
  crcInput.set(dataBytes, 4);
  view.setUint32(8 + len, crc32(crcInput), false);

  const iend = new Uint8Array([0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130]);
  const out = new Uint8Array(sig.length + chunk.length + iend.length);
  out.set(sig, 0);
  out.set(chunk, sig.length);
  out.set(iend, sig.length + chunk.length);
  return out;
}

function makeFakeTauriStore(): { mock: TauriInvokeLike; kv: Map<string, string>; calls: Array<{ cmd: string; args?: Record<string, unknown> | undefined }> } {
  const kv = new Map<string, string>();
  const calls: Array<{ cmd: string; args?: Record<string, unknown> | undefined }> = [];
  const listeners = new Map<string, (ev: { payload: unknown }) => void>();
  const sseBuffer: SseChunkEvent[] = [];
  const mock: TauriInvokeLike = {
    async invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
      calls.push({ cmd, args });
      if (cmd === 'store_get') {
        const key = String(args?.['key'] ?? '');
        return (kv.get(key) ?? null) as T;
      }
      if (cmd === 'store_put') {
        kv.set(String(args?.['key'] ?? ''), String(args?.['value'] ?? ''));
        return true as T;
      }
      if (cmd === 'store_list') {
        return [...kv.keys()] as T;
      }
      if (cmd === 'http_probe_endpoint') {
        const reqObj = (args?.['req'] ?? {}) as Record<string, unknown>;
        const url = String(reqObj['url'] ?? '');
        if (url.includes('fail.local')) {
          return { ok: false, status: 503, bodyPreview: 'offline', isLoopback: true, rateLimited: false, elapsedMs: 12 } as T;
        }
        return {
          ok: true,
          status: 200,
          bodyPreview: JSON.stringify({ data: [{ id: 'gemma-3-4b' }] }),
          isLoopback: url.includes('127.0.0.1'),
          rateLimited: false,
          elapsedMs: 19,
        } as T;
      }
      if (cmd === 'sse_open') {
        const sid = 'stream_m3_1';
        sseBuffer.length = 0;
        const frames: SseChunkEvent[] = [
          {
            streamId: sid,
            seq: 1,
            kind: 'data',
            data: JSON.stringify({ choices: [{ delta: { content: 'Signal ' } }] }),
          },
          {
            streamId: sid,
            seq: 2,
            kind: 'data',
            data: JSON.stringify({ choices: [{ delta: { content: 'clear.' } }] }),
          },
          {
            streamId: sid,
            seq: 3,
            kind: 'done',
            data: '',
          },
        ];
        // Frame 1 emits immediately (before sseOpen's Promise settles) to test sseReplay recovery.
        sseBuffer.push(frames[0]!);
        listeners.get('zylo://sse-chunk')?.({ payload: frames[0]! });
        queueMicrotask(() => {
          const emit = listeners.get('zylo://sse-chunk');
          for (const frame of frames.slice(1)) {
            sseBuffer.push(frame);
            emit?.({ payload: frame });
          }
        });
        return sid as T;
      }
      if (cmd === 'sse_replay') {
        const sid = String(args?.['streamId'] ?? '');
        const afterSeq = Number(args?.['afterSeq'] ?? 0);
        return sseBuffer.filter((f) => f.streamId === sid && f.seq > afterSeq) as T;
      }
      if (cmd === 'sse_abort') {
        return true as T;
      }
      if (cmd === 'wiki_cadence_hint') {
        return { tier: 'L3', mode: 'arc_beats', minTurnsBetweenFetches: 4, priority: 'fallback' } as T;
      }
      return undefined as T;
    },
    async listen(event, handler) {
      listeners.set(event, handler);
      return () => { listeners.delete(event); };
    },
  };
  return { mock, kv, calls };
}

describe('M3 Product Surface — TauriPcmStore, SAF Importer, Observer Lexicon, Native Routing & Live Model Swap', () => {
  it('persists PCM records atomically with idempotency, conflict checks, forget, and leak guard', async () => {
    const { mock, kv } = makeFakeTauriStore();
    const bridge = createNativeBridge({ tauri: mock });
    const store = new TauriPcmStore(bridge, { storeKey: 'pcm_test_v1', now: () => '2027-01-02T12:00:00Z' });

    const created = await store.createMemory({
      content: 'Observed lantern lit at pier four.',
      type: 'confirmed_fact',
      project_id: 'proj_test',
      idempotency_key: 'idem_1',
    });
    assert.equal(created.idempotent_replay, false);
    assert.equal(created.entity.version, 1);

    const replay = await store.createMemory({
      content: 'Observed lantern lit at pier four.',
      type: 'confirmed_fact',
      project_id: 'proj_test',
      idempotency_key: 'idem_1',
    });
    assert.equal(replay.idempotent_replay, true);
    assert.equal(replay.entity.id, created.entity.id);

    await assert.rejects(
      () =>
        store.createMemory({
          content: 'Different payload with reused key.',
          type: 'confirmed_fact',
          project_id: 'proj_test',
          idempotency_key: 'idem_1',
        }),
      (err: unknown) => err instanceof PcmStoreError && err.code === 'DUPLICATE_IDEMPOTENCY_KEY',
    );

    await assert.rejects(
      () =>
        store.createMemory({
          content: 'Header dump "authorization": "Bearer sk-12345"',
          type: 'confirmed_fact',
        }),
      (err: unknown) => err instanceof PcmStoreError && err.code === 'LEAK_GUARD_REJECTED',
    );

    const reloaded = new TauriPcmStore(bridge, { storeKey: 'pcm_test_v1', now: () => '2027-01-02T12:01:00Z' });
    const found = await reloaded.searchMemories({ query: 'lantern' });
    assert.equal(found.length, 1);

    const updated = await reloaded.updateMemory({
      id: created.entity.id,
      expected_version: 1,
      content: 'Lantern extinguished at pier four.',
    });
    assert.equal(updated.entity.version, 2);

    await assert.rejects(
      () =>
        reloaded.updateMemory({
          id: created.entity.id,
          expected_version: 1,
          content: 'Stale write.',
        }),
      (err: unknown) => err instanceof PcmStoreError && err.code === 'VERSION_CONFLICT',
    );

    const forgotten = await reloaded.forgetMemory({
      id: created.entity.id,
      expected_version: 2,
      confirm_permanent_delete: true,
      confirmation_phrase: 'PERMANENTLY_FORGET',
    });
    assert.equal(forgotten.entity.purged, true);
    assert.equal((await reloaded.searchMemories({ query: 'lantern' })).length, 0);
    assert.ok(kv.has('pcm_test_v1'));
  });

  it('decodes SillyTavern V2/V3 PNG metadata chunks and imports Markdown notes into BaseMap', () => {
    const v2Card = {
      spec: 'chara_card_v2',
      spec_version: '2.0',
      data: {
        name: 'Harbor Keeper',
        description: 'Watches the outer sea wall.',
        first_mes: 'Fog is rising across the breakwater.',
      },
    };
    const v2B64 = Buffer.from(JSON.stringify(v2Card), 'utf8').toString('base64');
    const pngBytes = makePngWithTextChunk('chara', v2B64);
    const extracted = extractPngCharacterCardJson(pngBytes);
    assert.ok(extracted);
    assert.equal(JSON.parse(extracted).data.name, 'Harbor Keeper');

    const v3Card = {
      spec: 'chara_card_v3',
      spec_version: '3.0',
      data: {
        name: 'Outer Lighthouse',
        description: 'Built from basalt blocks.',
        first_mes: 'The lens turns slowly.',
      },
    };
    const v3B64 = Buffer.from(JSON.stringify(v3Card), 'utf8').toString('base64');
    const v3Png = makePngWithTextChunk('ccv3', v3B64);
    const importedPng = importCleanRoomPayload({
      fileName: 'lighthouse.png',
      encoding: 'base64',
      data: Buffer.from(v3Png).toString('base64'),
    });
    assert.ok(importedPng.format.endsWith('_png'));
    assert.ok(importedPng.nodeCount >= 1);

    const mdImported = importMarkdownToWorld('# North Pier\nCold timber.\n\n## Brass Bell\nRung at low tide.', 'harbor_notes.md');
    assert.equal(mdImported.format, 'markdown');
    assert.equal(mdImported.nodeCount, 2);
    assert.equal(mdImported.title, 'harbor notes');
  });

  it('swaps Observer Lexicon labels when enabled and keeps plain labels when disabled', () => {
    assert.equal(lexiconLabel('Play', true), 'Proceed');
    assert.equal(lexiconLabel('Play', false), 'Play');
    assert.equal(lexiconLabel('Pin to note', true), 'Pin to chronicle');
    assert.equal(lexiconLabel('Quote in reply', true), 'Cite in line');
    assert.equal(lexiconLabel('Branch from turn', true), 'Fork from turn');
    assert.equal(lexiconLabel('Unmapped Label', true), 'Unmapped Label');
  });

  it('routes native BYOM probes and SSE streams through vaultKeyRef without leaking Authorization headers', async () => {
    const { mock, calls } = makeFakeTauriStore();
    const bridge = createNativeBridge({ tauri: mock });

    const probe = await probeByomEndpoint({
      baseUrl: 'http://127.0.0.1:8000/v1',
      vaultKeyRef: 'byom_api_key',
      nativeBridge: bridge,
      runtimeHint: 'litert_lm',
    });
    assert.equal(probe.status, 'hired');
    assert.deepEqual(probe.models, ['gemma-3-4b']);
    const probeCall = calls.find((c) => c.cmd === 'http_probe_endpoint');
    assert.ok(probeCall);
    const probeReq = probeCall.args?.['req'] as Record<string, unknown> | undefined;
    const probeHeaders = (probeReq?.['headers'] ?? {}) as Record<string, string>;
    assert.equal(probeReq?.['vaultKeyRef'], 'byom_api_key');
    assert.equal(probeHeaders['Authorization'], undefined);

    const deltas: string[] = [];
    let seenSeq = 0;
    const stream = await streamRuntimeTurn({
      url: 'http://127.0.0.1:8000/v1/chat/completions',
      runtime: 'litert_lm',
      model: 'gemma-3-4b',
      systemContext: 'Observe.',
      userPrompt: 'Status?',
      vaultKeyRef: 'byom_api_key',
      nativeBridge: bridge,
      onNativeSeq: (seq) => { seenSeq = Math.max(seenSeq, seq); },
      onVisibleDelta: (d) => deltas.push(d),
    });
    assert.equal(stream.ok, true);
    assert.equal(stream.text, 'Signal clear.');
    assert.equal(seenSeq, 3);
    assert.deepEqual(deltas, ['Signal ', 'clear.']);

    const openCall = calls.find((c) => c.cmd === 'sse_open');
    const openReq = openCall?.args?.['req'] as Record<string, unknown> | undefined;
    const openHeaders = (openReq?.['headers'] ?? {}) as Record<string, string>;
    assert.equal(openReq?.['vaultKeyRef'], 'byom_api_key');
    assert.equal(openHeaders['Authorization'], undefined);
  });

  it('rolls back failed Live Model Swap, flags pre-0.20 LiteRT-LM, and ingests Wiki JIT extracts into BaseMap', async () => {
    const { mock } = makeFakeTauriStore();
    const bridge = createNativeBridge({ tauri: mock });
    const pcm = new TauriPcmStore(bridge, { storeKey: 'pcm_session_test' });
    const session = await EyeSession.create({ pcm, nativeBridge: bridge });

    const okSwap = await session.swapModelProfile({
      id: 'prof_litert_old',
      label: 'Local 4B',
      baseUrl: 'http://127.0.0.1:8000/v1',
      runtime: 'litert_lm',
      model: 'gemma-3-4b',
      providerTier: 'permissive',
      litertVersion: '0.18.2',
      thinkingEnabled: false,
    });
    assert.equal(okSwap.ok, true);
    assert.equal(okSwap.rolledBack, false);
    assert.equal(okSwap.requiresSessionRecreate, true);
    assert.equal(session.activeProfileId, 'prof_litert_old');

    const failedSwap = await session.swapModelProfile({
      id: 'prof_bad',
      label: 'Unreachable',
      baseUrl: 'http://fail.local/v1',
      runtime: 'openai_ofm',
      model: 'missing',
      providerTier: 'strict',
    });
    assert.equal(failedSwap.ok, false);
    assert.equal(failedSwap.rolledBack, true);
    assert.equal(session.activeProfileId, 'prof_litert_old');

    const binding = await session.bindWikiSource('https://en.wikipedia.org/w/api.php', 'Wikipedia');
    assert.equal(binding.priority, 'fallback');
    const countAfter = await session.ingestWikiExtract({
      title: 'Basalt',
      extract: 'A dark fine-grained volcanic rock.',
      sourceUrl: 'https://en.wikipedia.org/wiki/Basalt',
      host: 'en.wikipedia.org',
      priority: 'fallback',
      truncated: false,
    });
    assert.ok(countAfter >= 1);
    assert.ok(session.wikiBinding?.fetchedTitles.includes('Basalt'));
    await session.dispose();
  });
});
