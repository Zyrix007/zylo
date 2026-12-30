import assert from 'node:assert/strict';
import * as http from 'node:http';
import { describe, it } from 'node:test';
import * as bridge from 'zylo-bridge';
import {
  FORBIDDEN_LOCAL_THINKING_PARAMS,
  RUNTIME_PAYLOAD_PROFILES,
  SseLineParser,
  StreamingThinkStripper,
  buildOpenAiPayload,
  buildRuntimeSsePayload,
  redactSecrets,
  streamRuntimeTurn,
  stripInlineThinking,
  stripThinkingControlParams,
  type StreamStateEvent,
} from '../dist/index.js';

describe('A1/A2 SSE client payload profiles, helper reuse, and live loopback proof', () => {
  it('A2: reuses exact zylo-bridge helper references with zero forks', () => {
    assert.equal(FORBIDDEN_LOCAL_THINKING_PARAMS, bridge.FORBIDDEN_LOCAL_THINKING_PARAMS);
    assert.equal(buildOpenAiPayload, bridge.buildOpenAiPayload);
    assert.equal(redactSecrets, bridge.redactSecrets);
    assert.equal(stripInlineThinking, bridge.stripInlineThinking);
    assert.equal(stripThinkingControlParams, bridge.stripThinkingControlParams);
  });

  it('A1: parity fixture matches buildOpenAiPayload modulo stream/sampler/token-limit fields', () => {
    const vectorHits = [
      { id: 'mem_1', text: 'Lantern rests on plinth.', score: 0.912345, metadata: {}, created_at: '2026-12-30T00:00:00Z' },
    ];
    const baseLocal = bridge.buildOpenAiPayload('gemma-4-e4b-it', 'System base.', 'Inspect archway.', vectorHits, 0.55, {
      isLocal: true,
      maxTokens: 512,
    });

    // litert_lm
    const litert = buildRuntimeSsePayload({
      runtime: 'litert_lm',
      model: 'gemma-4-e4b-it',
      systemContext: 'System base.',
      userPrompt: 'Inspect archway.',
      vectorHits,
      temperature: 0.55,
      maxTokens: 512,
      topK: 32,
      seed: 99,
    });
    assert.equal(litert['model'], baseLocal.model);
    assert.deepEqual(litert['messages'], baseLocal.messages);
    assert.equal(litert['stream'], true);
    assert.equal(litert['temperature'], baseLocal.temperature);
    assert.equal(litert['top_k'], 32);
    assert.equal(litert['seed'], 99);
    assert.equal(litert['max_completion_tokens'], 512);
    assert.equal('max_tokens' in litert, false);
    for (const forbidden of FORBIDDEN_LOCAL_THINKING_PARAMS) {
      assert.equal(forbidden in litert, false);
    }
    assert.throws(
      () =>
        buildRuntimeSsePayload({
          runtime: 'litert_lm',
          model: 'gemma-4-e4b-it',
          systemContext: 'Sys',
          userPrompt: 'Hi',
          topK: 1,
        }),
      /INVALID_TOP_K/,
    );

    // openai_ofm (must NOT send top_k/seed by default)
    const openai = buildRuntimeSsePayload({
      runtime: 'openai_ofm',
      model: 'gpt-test',
      systemContext: 'System base.',
      userPrompt: 'Inspect archway.',
      vectorHits,
      temperature: 0.55,
      maxTokens: 512,
      topK: 32,
      seed: 99,
    });
    assert.equal(openai['model'], 'gpt-test');
    assert.deepEqual(openai['messages'], baseLocal.messages);
    assert.equal(openai['stream'], true);
    assert.equal(openai['max_tokens'], 512);
    assert.equal('top_k' in openai, false);
    assert.equal('seed' in openai, false);

    // openai_ofm explicit gateway opt-in
    const openaiOptIn = buildRuntimeSsePayload({
      runtime: 'openai_ofm',
      model: 'gpt-test',
      systemContext: 'System base.',
      userPrompt: 'Inspect archway.',
      vectorHits,
      temperature: 0.55,
      maxTokens: 512,
      topK: 32,
      seed: 99,
      allowGatewaySamplerFields: true,
    });
    assert.equal(openaiOptIn['top_k'], 32);
    assert.equal(openaiOptIn['seed'], 99);

    // ollama (nested options)
    const ollama = buildRuntimeSsePayload({
      runtime: 'ollama',
      model: 'gemma3:4b',
      systemContext: 'System base.',
      userPrompt: 'Inspect archway.',
      vectorHits,
      temperature: 0.55,
      maxTokens: 512,
      topK: 32,
      seed: 99,
    });
    assert.equal(ollama['model'], 'gemma3:4b');
    assert.deepEqual(ollama['messages'], baseLocal.messages);
    assert.equal(ollama['stream'], true);
    assert.equal('max_tokens' in ollama, false);
    assert.equal('temperature' in ollama, false);
    assert.equal('top_k' in ollama, false);
    assert.equal('seed' in ollama, false);
    assert.deepEqual(ollama['options'], { temperature: 0.55, top_k: 32, seed: 99, num_predict: 512 });

    // llama_cpp
    const llama = buildRuntimeSsePayload({
      runtime: 'llama_cpp',
      model: 'local.gguf',
      systemContext: 'System base.',
      userPrompt: 'Inspect archway.',
      vectorHits,
      temperature: 0.55,
      maxTokens: 512,
      topK: 32,
      seed: 99,
    });
    assert.equal(llama['model'], 'local.gguf');
    assert.deepEqual(llama['messages'], baseLocal.messages);
    assert.equal(llama['stream'], true);
    assert.equal(llama['n_predict'], 512);
    assert.equal(llama['top_k'], 32);
    assert.equal(llama['seed'], 99);
    assert.equal('max_tokens' in llama, false);

    assert.equal(Object.keys(RUNTIME_PAYLOAD_PROFILES).length, 4);
  });

  it('A2: StreamingThinkStripper matches stripInlineThinking identically across arbitrary chunk splits', () => {
    const samples = [
      'Plain visible line.',
      '<think>internal note</think>Visible answer.',
      'Before <think>secret\nmultiline</think> after.',
      'Case <THINK lang="en">hidden</THINK > kept.',
      'Nested <think>outer <think>inner</think> still outer</think> done.',
      'Orphan </think> kept.',
      'Trailing <think>never closed reasoning',
      'Orphan </think><think>hidden</think> final.',
      'Double space hello </think> world.',
      'False alarm <thinking>kept</thinking> and 3 < 5.',
      'Prefix <<think>hidden</think> ok.',
      'Split partial <th at end.',
      'Line one\n\n<think>drop</think>\n\n\nLine two.',
      '',
      '<b>bold</b> and <think>x</think> tail',
    ];
    const chunkSizes = [1, 2, 3, 5, 13, 1024];

    for (const sample of samples) {
      const ref = bridge.stripInlineThinking(sample);
      for (const size of chunkSizes) {
        const stripper = new StreamingThinkStripper();
        let liveOut = '';
        for (let i = 0; i < sample.length; i += size) {
          liveOut += stripper.push(sample.slice(i, i + size));
        }
        const got = stripper.finalize();
        assert.deepEqual(
          got,
          ref,
          `Parity mismatch on ${JSON.stringify(sample)} (chunk=${size}): got=${JSON.stringify(got)} ref=${JSON.stringify(ref)}`,
        );
        assert.equal(liveOut.includes('<think>'), false, `Live delta leaked <think> on ${JSON.stringify(sample)}`);
      }
    }
  });

  it('SseLineParser handles CRLF, comments, multi-line data, and split chunks', () => {
    const parser = new SseLineParser();
    const input = ': keepalive\r\nevent: msg\r\nid: 7\r\ndata: line1\r\ndata: line2\r\n\r\ndata: [DONE]\r\n\r\n';
    const frames = [];
    for (let i = 0; i < input.length; i += 4) {
      frames.push(...parser.push(input.slice(i, i + 4)));
    }
    frames.push(...parser.flush());
    assert.deepEqual(frames, [
      { event: 'msg', id: '7', data: 'line1\nline2' },
      { event: null, id: '7', data: '[DONE]' },
    ]);
  });

  it('live loopback HTTP SSE proof (stream:true, split think tags, silent pause, [DONE] on keep-alive)', async () => {
    let receivedBody: Record<string, unknown> | null = null;
    const server = http.createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      receivedBody = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;

      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      res.write(': comment heartbeat\r\n\r\n');
      const emit = (payload: unknown): void => {
        res.write(`data: ${JSON.stringify(payload)}\r\n\r\n`);
      };
      emit({ choices: [{ delta: { reasoning_content: 'silent phase' } }] });
      await new Promise((r) => setTimeout(r, 15));
      emit({ choices: [{ delta: { content: '<th' } }] });
      emit({ choices: [{ delta: { content: 'ink>hidden</thi' } }] });
      emit({ choices: [{ delta: { content: 'nk>Door ' } }] });
      emit({ choices: [{ delta: { content: 'opens.' }, finish_reason: 'stop' }] });
      res.write('data: [DONE]\r\n\r\n');
      // Intentionally leave socket open briefly to prove [DONE] exits cleanly without waiting on EOF.
      setTimeout(() => res.end(), 250);
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');

    const states: StreamStateEvent[] = [];
    let liveVisible = '';

    try {
      const started = Date.now();
      const result = await streamRuntimeTurn({
        url: `http://127.0.0.1:${addr.port}/v1/chat/completions`,
        runtime: 'litert_lm',
        model: 'gemma-4-e4b-it',
        systemContext: 'Ledger ready.',
        userPrompt: 'Open door.',
        topK: 40,
        seed: 7,
        maxTokens: 128,
        onState: (ev) => states.push(ev),
        onVisibleDelta: (d) => {
          liveVisible += d;
        },
      });
      const wallMs = Date.now() - started;

      assert.equal(result.ok, true);
      assert.equal(result.phase, 'complete');
      assert.equal(result.text, 'Door opens.');
      assert.equal(liveVisible.trim(), 'Door opens.');
      assert.equal(result.thinking.strippedCount, 1);
      assert.ok(result.ttfb_ms !== null && result.ttfb_ms >= 0);
      assert.ok(wallMs < 200, `Expected early [DONE] exit before 250ms socket close, took ${wallMs}ms`);

      assert.ok(receivedBody);
      assert.equal(receivedBody['stream'], true);
      assert.equal(receivedBody['top_k'], 40);
      assert.equal(receivedBody['seed'], 7);
      assert.equal(receivedBody['max_completion_tokens'], 128);
      assert.equal('max_tokens' in receivedBody, false);

      const phases = states.map((s) => s.phase);
      assert.equal(phases[0], 'connecting');
      assert.ok(phases.includes('prefill'));
      assert.ok(phases.includes('thinking'));
      assert.ok(phases.includes('streaming'));
      assert.equal(phases[phases.length - 1], 'complete');
    } finally {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('supports Ollama NDJSON streaming, AbortController cancel, 429 redaction, and ECONNREFUSED', async () => {
    const server = http.createServer((req, res) => {
      if (req.url === '/api/chat') {
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
        res.write(`${JSON.stringify({ message: { content: 'Pulse ' }, done: false })}\n`);
        res.write(`${JSON.stringify({ message: { content: 'received.' }, done: true })}\n`);
        res.end();
        return;
      }
      if (req.url === '/hang') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write(': silent thinking\n\n');
        return;
      }
      if (req.url === '/rate-limit') {
        res.writeHead(429, { 'Content-Type': 'text/plain' });
        res.end('limit hit for secret-token-value-1234');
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
      const ollamaRes = await streamRuntimeTurn({
        url: `${base}/api/chat`,
        runtime: 'ollama',
        model: 'gemma3:4b',
        systemContext: 'Sys',
        userPrompt: 'Ping',
        maxTokens: 64,
      });
      assert.equal(ollamaRes.ok, true);
      assert.equal(ollamaRes.text, 'Pulse received.');

      // Cancel silent thinking cleanly via AbortController.
      const ctrl = new AbortController();
      setTimeout(() => ctrl.abort(), 30);
      const abortRes = await streamRuntimeTurn({
        url: `${base}/hang`,
        runtime: 'openai_ofm',
        model: 'gpt-test',
        systemContext: 'Sys',
        userPrompt: 'Think long',
        signal: ctrl.signal,
      });
      assert.equal(abortRes.ok, false);
      assert.equal(abortRes.phase, 'aborted');
      assert.equal(abortRes.error_code, 'ABORTED');

      // HTTP 429 scrubs secrets.
      const rlRes = await streamRuntimeTurn({
        url: `${base}/rate-limit`,
        runtime: 'openai_ofm',
        model: 'gpt-test',
        systemContext: 'Sys',
        userPrompt: 'Hi',
        apiKey: 'secret-token-value-1234',
      });
      assert.equal(rlRes.ok, false);
      assert.equal(rlRes.error_code, 'RATE_LIMIT_429');
      assert.equal(rlRes.error_message?.includes('secret-token-value-1234'), false);
      assert.ok(rlRes.error_message?.includes('[REDACTED]'));
    } finally {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    // Now port is closed -> ECONNREFUSED.
    const refusedRes = await streamRuntimeTurn({
      url: `${base}/v1/chat/completions`,
      runtime: 'litert_lm',
      model: 'gemma-4-e4b-it',
      systemContext: 'Sys',
      userPrompt: 'Hi',
      timeoutMs: 2000,
    });
    assert.equal(refusedRes.ok, false);
    assert.equal(refusedRes.phase, 'error');
  });
});
