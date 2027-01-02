import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  EyeSession,
  OBSERVER_LEXICON_PAIRS,
  collectAllLaneBObserverStrings,
  createNativeBridge,
  formatVectorBackendLabel,
  inferRuntimeFromUrl,
  lexiconLabel,
  mapErrorForVoice,
  parseModelIds,
  sanitizeVisibleProse,
  type TauriInvokeLike,
} from '../dist/index.js';

describe('v1.0.0-rc.1 product polish — lexicon, NVIDIA NIM cloud API, RAM probe, LiteRT-LM bridge, and prompt guard', () => {
  it('maintains consistent Calm Observer Labels by default and clean Plain Everyday fallbacks with zero exclamation marks', () => {
    assert.equal(lexiconLabel('Play', true), 'Proceed');
    assert.equal(lexiconLabel('Play', false), 'Play');
    assert.equal(lexiconLabel('Stage', true), 'Chamber');
    assert.equal(lexiconLabel('Worlds', true), 'Indexes');
    assert.equal(lexiconLabel('Ledger', true), 'Chronicle');
    assert.equal(lexiconLabel('Terminal Mode', true), 'Pure Harness');
    assert.equal(lexiconLabel('Workshop Bridge', true), 'Folder Link');
    assert.equal(lexiconLabel('Save & Exit', true), 'Seal & Exit');
    assert.equal(lexiconLabel('Cloud API', true), 'Remote gateway');
    assert.equal(lexiconLabel('This Phone', true), 'This device');

    for (const [plain, observer] of OBSERVER_LEXICON_PAIRS) {
      assert.ok(!plain.includes('!'), `Plain label contains exclamation: ${plain}`);
      assert.ok(!observer.includes('!'), `Observer label contains exclamation: ${observer}`);
    }
    for (const line of collectAllLaneBObserverStrings()) {
      assert.ok(!line.includes('!'), `Observer copy contains exclamation: ${line}`);
    }
  });

  it('maps transport and HTTP error codes into calm human messages without leaking raw error enums as titles', () => {
    const conn = mapErrorForVoice('ECONNREFUSED', 'connect ECONNREFUSED 127.0.0.1:8000', true);
    assert.equal(conn.title, 'Endpoint unreachable');
    assert.ok(conn.technical.includes('ECONNREFUSED'));

    const cors = mapErrorForVoice('CORS_BLOCKED', 'blocked by CORS policy', false);
    assert.equal(cors.title, 'Blocked by browser policy');

    const rate = mapErrorForVoice('HTTP_429', '429 Too Many Requests', true);
    assert.equal(rate.title, 'Rate limit reached');

    const auth = mapErrorForVoice('HTTP_ERROR', 'HTTP 401 unauthorized', false);
    assert.equal(auth.title, 'API key rejected');

    const notFound = mapErrorForVoice('HTTP_ERROR', 'HTTP 404 model not found', true);
    assert.equal(notFound.title, 'Route or model absent');

    const timeout = mapErrorForVoice('TIMEOUT', 'timed out waiting', false);
    assert.equal(timeout.title, 'Request timed out');

    const aborted = mapErrorForVoice('ABORTED', 'aborted', true);
    assert.equal(aborted.title, 'Cycle halted');
  });

  it('formats vector store backend labels clearly and sanitizes leaked prompt tokens', () => {
    assert.equal(formatVectorBackendLabel('indexeddb'), 'IndexedDB (persistent)');
    assert.equal(formatVectorBackendLabel('opfs'), 'OPFS (persistent)');
    assert.equal(formatVectorBackendLabel('memory'), 'Memory (session only)');
    assert.equal(formatVectorBackendLabel(null), 'Memory (session only)');

    const raw =
      'Hello world\n[base_map_id: bmap_empty_harness]\n<think>internal reasoning</think>\nMode: deep_immersive\nFinal line.';
    const cleaned = sanitizeVisibleProse(raw);
    assert.ok(!cleaned.includes('bmap_empty_harness'));
    assert.ok(!cleaned.includes('deep_immersive'));
    assert.ok(!cleaned.includes('internal reasoning'));
    assert.ok(cleaned.includes('Hello world'));
    assert.ok(cleaned.includes('Final line.'));
  });

  it('auto-selects OpenAI / OFM for https:// cloud URLs and parses large OpenAI/NVIDIA NIM /models payloads', () => {
    assert.equal(inferRuntimeFromUrl('https://integrate.api.nvidia.com/v1'), 'openai_ofm');
    assert.equal(inferRuntimeFromUrl('https://api.openai.com/v1'), 'openai_ofm');
    assert.equal(inferRuntimeFromUrl('http://127.0.0.1:11434'), 'ollama');
    assert.equal(inferRuntimeFromUrl('http://127.0.0.1:8000/v1'), 'litert_lm');
    assert.equal(inferRuntimeFromUrl('http://192.168.1.24:1234/v1'), 'openai_ofm');

    const nimPayload = JSON.stringify({
      object: 'list',
      data: [
        { id: 'meta/llama-3.1-70b-instruct', object: 'model' },
        { id: 'nvidia/nemotron-mini-4b-instruct', object: 'model' },
        { id: 'meta/llama-3.1-70b-instruct', object: 'model' },
      ],
    });
    assert.deepEqual(parseModelIds(nimPayload), [
      'meta/llama-3.1-70b-instruct',
      'nvidia/nemotron-mini-4b-instruct',
    ]);

    const ollamaPayload = JSON.stringify({
      models: [{ name: 'gemma4:e2b' }, { model: 'qwen2.5:3b' }],
    });
    assert.deepEqual(parseModelIds(ollamaPayload), ['gemma4:e2b', 'qwen2.5:3b']);
    assert.deepEqual(parseModelIds('not-json'), []);
  });

  it('feeds native measured RAM (11.1 GB) into hardware recommender without the 8 GB browser cap', async () => {
    const session = await EyeSession.create({ projectId: 'proj_test_ram' });
    const panel = session.getHardwarePanelData(
      {
        webgl2: true,
        canvas2d: true,
        indexeddb: true,
        opfs: false,
        reduced_motion: false,
        device_memory_gb: 11.1,
        hardware_concurrency: 8,
        viewport_width: 390,
        viewport_height: 844,
        visual_viewport_bottom_inset: 0,
        recommended_renderer: 'webgl2',
      },
      true,
    );
    assert.equal(panel.estimate_only, false);
    assert.equal(panel.capabilities.device_memory_gb, 11.1);
    const flagship = panel.recommendations.find((r) => r.min_memory_gb >= 10);
    assert.ok(flagship && flagship.compatible, 'Expected >=10 GB tier to be marked compatible for 11.1 GB RAM');
  });

  it('guards live stream turns against injecting empty harness / deep_immersive story context', async () => {
    const capturedBodies: string[] = [];
    const mockFetch = async (_url: string | URL | Request, init?: RequestInit): Promise<Response> => {
      capturedBodies.push(String(init?.body ?? ''));
      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(
            encoder.encode('data: {"choices":[{"delta":{"content":"Ok."}}]}\n\ndata: [DONE]\n\n'),
          );
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      });
    };
    const session = await EyeSession.create({ projectId: 'proj_test_guard' });
    session.pureHarness = true;

    const res = await session.runLiveStreamTurn({
      url: 'https://integrate.api.nvidia.com/v1/chat/completions',
      runtime: 'openai_ofm',
      model: 'meta/llama-3.1-8b-instruct',
      promptText: 'Say ok.',
      fetchFn: mockFetch as never,
    });
    assert.equal(res.ok, true);
    assert.equal(res.text.trim(), 'Ok.');
    assert.equal(capturedBodies.length, 1);
    assert.ok(!capturedBodies[0]!.includes('bmap_empty_harness'), 'Must not leak bmap_empty_harness');
    assert.ok(!capturedBodies[0]!.includes('deep_immersive'), 'Must not leak deep_immersive');

    const overrideRes = await session.runLiveStreamTurn({
      url: 'https://integrate.api.nvidia.com/v1/chat/completions',
      runtime: 'openai_ofm',
      model: 'meta/llama-3.1-8b-instruct',
      promptText: 'Say ok.',
      systemPromptOverride: 'Be concise.',
      fetchFn: mockFetch as never,
    });
    assert.equal(overrideRes.ok, true);
    assert.ok(capturedBodies[1]!.includes('Be concise.'));
  });

  it('routes built-in LiteRT-LM native bridge calls cleanly and degrades honestly on web', async () => {
    const webBridge = createNativeBridge({ tauri: null });
    const webStatus = await webBridge.litertStatus();
    assert.equal(webStatus.available, false);
    assert.equal(webStatus.loaded, false);
    assert.equal((await webBridge.litertListModels()).models.length, 0);
    await assert.rejects(
      () => webBridge.litertLoadModel('/nope.litertlm', 'gpu'),
      /Android/,
    );

    const calls: string[] = [];
    const handlers = new Map<string, (ev: { payload: unknown }) => void>();
    const mockTauri: TauriInvokeLike = {
      async invoke<T>(cmd: string): Promise<T> {
        calls.push(cmd);
        if (cmd === 'litert_status') {
          return {
            available: true,
            runtime: 'litertlm-android',
            version: '0.21.0',
            loaded: true,
            modelPath: '/data/models/gemma-4-e2b.litertlm',
            modelName: 'gemma-4-e2b.litertlm',
            backend: 'gpu',
            busy: false,
            modelsDir: '/data/models',
            freeBytes: 1024 * 1024 * 1024,
          } as T;
        }
        if (cmd === 'litert_list_models') {
          return {
            models: [{ fileName: 'gemma-4-e2b.litertlm', path: '/data/models/gemma-4-e2b.litertlm', sizeBytes: 1234, active: true }],
            modelsDir: '/data/models',
            freeBytes: 1024 * 1024 * 1024,
          } as T;
        }
        if (cmd === 'litert_load_model') {
          return {
            available: true,
            runtime: 'litertlm-android',
            version: '0.21.0',
            loaded: true,
            backend: 'gpu',
            busy: false,
            modelsDir: '/data/models',
            freeBytes: 1024 * 1024 * 1024,
            modelName: 'gemma-4-e2b.litertlm',
            modelPath: '/data/models/gemma-4-e2b.litertlm',
          } as T;
        }
        if (cmd === 'litert_generate_stream') {
          setTimeout(() => {
            handlers.get('zylo://sse-chunk')?.({
              payload: { streamId: 'litert_1', seq: 1, kind: 'data', data: JSON.stringify({ text: 'Hello' }) },
            });
            handlers.get('zylo://sse-chunk')?.({
              payload: { streamId: 'litert_1', seq: 2, kind: 'done', data: '' },
            });
          }, 5);
          return 'litert_1' as T;
        }
        if (cmd === 'litert_unload_model') return undefined as T;
        if (cmd === 'litert_delete_model') return true as T;
        return undefined as T;
      },
      async listen(event, handler) {
        handlers.set(event, handler);
        return () => { handlers.delete(event); };
      },
    };

    const nativeBridge = createNativeBridge({ tauri: mockTauri });
    assert.equal((await nativeBridge.litertStatus()).modelName, 'gemma-4-e2b.litertlm');
    assert.equal((await nativeBridge.litertListModels()).models.length, 1);
    assert.equal((await nativeBridge.litertLoadModel('/data/models/gemma-4-e2b.litertlm', 'gpu')).loaded, true);
    const sid = await nativeBridge.litertGenerateStream({ userPrompt: 'Hi', enableThinking: false });
    assert.equal(sid, 'litert_1');
    await nativeBridge.litertUnloadModel();
    assert.equal(await nativeBridge.litertDeleteModel('gemma-4-e2b.litertlm'), true);
    assert.ok(calls.includes('litert_load_model') && calls.includes('litert_unload_model') && calls.includes('litert_generate_stream'));
  });
});
