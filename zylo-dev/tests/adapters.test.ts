import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as http from 'node:http';
import type { Socket } from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { PassThrough } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import {
  ZYLO_EVENT_TYPES,
  validateEvent,
  type ZyloEvent,
} from 'zylo-core';
import {
  RENDERER_TYPES,
  buildSyntheticReplayStream,
  checkWorld,
  createNdjsonPipeEmitter,
  createReadOnlyEventBroadcaster,
  initAdapter,
  initWorld,
  loadValidatedEventsJsonl,
  probeGraphicsCapabilities,
  replayAdapterEvents,
  startHttpSseBridge,
  startWebSocketBridge,
} from '../dist/index.js';

const execFileAsync = promisify(execFile);
const REPO_ROOT = process.cwd();
const CLI_ENTRY = path.join(REPO_ROOT, 'zylo-dev', 'dist', 'cli.js');
const WS_GUID = '258EAFA5-E914-47DA-95C6-C5CAAB0B11AB';

async function makeTempDir(prefix: string): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

async function runCli(args: string[], envOverrides?: Record<string, string | undefined>): Promise<{
  code: number;
  stdout: string;
  stderr: string;
}> {
  try {
    const res = await execFileAsync(process.execPath, [CLI_ENTRY, ...args], {
      cwd: REPO_ROOT,
      env: { ...process.env, ...(envOverrides ?? {}) },
      maxBuffer: 4 * 1024 * 1024,
    });
    return { code: 0, stdout: res.stdout, stderr: res.stderr };
  } catch (err: unknown) {
    const e = err as { code?: number; stdout?: string; stderr?: string };
    return {
      code: typeof e.code === 'number' ? e.code : 1,
      stdout: typeof e.stdout === 'string' ? e.stdout : '',
      stderr: typeof e.stderr === 'string' ? e.stderr : '',
    };
  }
}

async function hashWorldCoreFiles(worldDir: string): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  const walk = async (rel: string): Promise<void> => {
    const full = rel ? path.join(worldDir, rel) : worldDir;
    const entries = await fs.readdir(full, { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (childRel === 'adapters' || childRel === 'renderer.json') continue;
      if (entry.isDirectory()) {
        await walk(childRel);
      } else if (entry.isFile()) {
        const buf = await fs.readFile(path.join(worldDir, childRel));
        result[childRel] = createHash('sha256').update(buf).digest('hex');
      }
    }
  };
  await walk('');
  return result;
}

function assertObserverTone(text: string): void {
  assert.strictEqual(text.includes('!'), false, `Observer output must not contain "!": ${text}`);
  for (const banned of ['awesome', 'congrats', 'congratulations', 'great job', 'welcome back', 'hooray']) {
    assert.strictEqual(
      text.toLowerCase().includes(banned),
      false,
      `Observer output must not contain praise "${banned}": ${text}`,
    );
  }
}

// --- Clean-room RFC 6455 test client helper ---

function encodeClientFrame(opcode: number, payload: Buffer, opts?: { masked?: boolean; fin?: boolean }): Buffer {
  const masked = opts?.masked !== false;
  const fin = opts?.fin !== false;
  const len = payload.length;
  let header: Buffer;
  const b0 = (fin ? 0x80 : 0x00) | (opcode & 0x0f);
  const maskBit = masked ? 0x80 : 0x00;
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = b0;
    header[1] = maskBit | len;
  } else if (len < 65_536) {
    header = Buffer.allocUnsafe(4);
    header[0] = b0;
    header[1] = maskBit | 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = b0;
    header[1] = maskBit | 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  if (!masked) return Buffer.concat([header, payload]);
  const mask = randomBytes(4);
  const out = Buffer.allocUnsafe(len);
  for (let i = 0; i < len; i++) out[i] = payload[i]! ^ mask[i % 4]!;
  return Buffer.concat([header, mask, out]);
}

const EXPECTED_DROP_CODES = new Set(['ECONNRESET', 'EPIPE', 'ERR_STREAM_PREMATURE_CLOSE']);

interface TestWsClient {
  readonly socket: Socket;
  readonly jsonMessages: Array<Record<string, unknown>>;
  readonly ctrlPongs: string[];
  readonly errors: readonly NodeJS.ErrnoException[];
  readonly closed: Promise<void>;
  sendJson(obj: unknown): void;
  sendCtrlPing(payload: string): void;
  sendCtrlPong(payload: string): void;
  drop(): Promise<void>;
  close(): Promise<void>;
}

async function connectTestWsClient(wsUrl: string): Promise<TestWsClient> {
  const u = new URL(wsUrl);
  const key = randomBytes(16).toString('base64');
  const expected = createHash('sha1').update(`${key}${WS_GUID}`).digest('base64');
  const socketErrors: NodeJS.ErrnoException[] = [];

  const socket = await new Promise<Socket>((resolve, reject) => {
    const req = http.request({
      hostname: u.hostname,
      port: Number(u.port),
      path: u.pathname || '/',
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Key': key,
        'Sec-WebSocket-Version': '13',
      },
    });
    req.on('upgrade', (res, sock) => {
      sock.on('error', (err: NodeJS.ErrnoException) => {
        socketErrors.push(err);
      });
      assert.strictEqual(res.headers['sec-websocket-accept'], expected);
      resolve(sock);
    });
    req.on('error', reject);
    req.end();
  });

  const closed = socket.closed
    ? Promise.resolve()
    : new Promise<void>((resolve) => {
        socket.once('close', () => resolve());
      });

  const jsonMessages: Array<Record<string, unknown>> = [];
  const ctrlPongs: string[] = [];
  let buf: Buffer = Buffer.alloc(0);

  const safeWriteFrame = (frame: Buffer): void => {
    if (!socket.destroyed && socket.writable) {
      socket.write(frame, () => {
        // Peer resets are observed via socket 'error' listener.
      });
    }
  };

  const client: TestWsClient = {
    socket,
    jsonMessages,
    ctrlPongs,
    errors: socketErrors,
    closed,
    sendJson(obj) {
      safeWriteFrame(encodeClientFrame(0x1, Buffer.from(JSON.stringify(obj), 'utf8')));
    },
    sendCtrlPing(payload) {
      safeWriteFrame(encodeClientFrame(0x9, Buffer.from(payload, 'utf8')));
    },
    sendCtrlPong(payload) {
      safeWriteFrame(encodeClientFrame(0xa, Buffer.from(payload, 'utf8')));
    },
    async drop() {
      if (!socket.destroyed) {
        socket.destroy();
      }
      await closed;
    },
    async close() {
      if (!socket.destroyed && socket.writable) {
        safeWriteFrame(encodeClientFrame(0x8, Buffer.alloc(0)));
        socket.end();
      }
      const timer = setTimeout(() => {
        if (!socket.destroyed) socket.destroy();
      }, 250);
      timer.unref();
      await closed;
      clearTimeout(timer);
    },
  };

  socket.on('data', (chunk: Buffer) => {
    buf = Buffer.concat([buf, chunk]);
    while (buf.length >= 2) {
      const opcode = buf[0]! & 0x0f;
      let len = buf[1]! & 0x7f;
      let offset = 2;
      if (len === 126) {
        if (buf.length < 4) break;
        len = buf.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (buf.length < 10) break;
        len = Number(buf.readBigUInt64BE(2));
        offset = 10;
      }
      if (buf.length < offset + len) break;
      const payload = buf.subarray(offset, offset + len);
      buf = buf.subarray(offset + len);
      if (opcode === 0x1) {
        try {
          jsonMessages.push(JSON.parse(payload.toString('utf8')) as Record<string, unknown>);
        } catch {
          // ignore
        }
      } else if (opcode === 0xa) {
        ctrlPongs.push(payload.toString('utf8'));
      } else if (opcode === 0x9) {
        // Auto-reply control pong when server pings
        client.sendCtrlPong(payload.toString('utf8'));
      }
    }
  });

  return client;
}

describe('zylo-dev AC3: adapter init, graphics fallbacks & Observer CLI', () => {
  it('scaffolds all 4 renderer types passing strict check without mutating core files', async () => {
    const base = await makeTempDir('zylo-ac3-init-');
    try {
      for (const type of RENDERER_TYPES) {
        const dir = path.join(base, `w-${type}`);
        await initWorld({ dir, preset: 'immersive_world', gravity: 'balanced', title: `World ${type}` });
        const before = await hashWorldCoreFiles(dir);

        const transport = type === 'threejs' ? 'websocket' : type === 'vn' ? 'http_sse' : 'ndjson_stdio';
        const res = await initAdapter({
          dir,
          type,
          transport,
          graphicsProbe: { env: { ZYLO_GPU_MODE: 'software' }, platform: 'linux', renderNodesPresent: [] },
        });
        assert.strictEqual(res.ok, true);
        assert.strictEqual(res.read_only_subscriber, true);
        assert.strictEqual(res.heartbeat.required, true);
        assert.strictEqual(res.graphics.tier, 'software_gl');

        const after = await hashWorldCoreFiles(dir);
        assert.deepStrictEqual(after, before, `adapter init (${type}) must not touch core files`);

        const check = await checkWorld(dir, { strict: true });
        assert.strictEqual(check.ok, true, JSON.stringify(check.issues));
        assert.strictEqual(check.renderer.present, true);
        assert.strictEqual(check.renderer.valid, true);
        assert.strictEqual(check.renderer.type, type);

        // Execute generated listener template directly against all 7 events + ping frame.
        const listenerUrl = pathToFileURL(path.join(dir, 'adapters', 'listener.mjs')).href;
        const listener = (await import(listenerUrl)) as {
          handleFrame(frame: unknown): Record<string, unknown> | null;
          setTextFallback(enabled: boolean): void;
        };
        const pong = listener.handleFrame({ kind: 'ping', seq: 7 });
        assert.deepStrictEqual(
          { kind: pong?.['kind'], seq: pong?.['seq'], status: pong?.['status'] },
          { kind: 'pong', seq: 7, status: 'alive' },
        );

        const rawManifest = JSON.parse(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8'));
        const rawBaseMap = JSON.parse(await fs.readFile(path.join(dir, 'base_map.json'), 'utf8'));
        const synthetic = buildSyntheticReplayStream(rawManifest, rawBaseMap);
        for (const ev of synthetic) {
          const out = listener.handleFrame({ kind: 'event', event: ev });
          assert.ok(out !== null);
        }
        listener.setTextFallback(true);
        const fb = listener.handleFrame({ kind: 'event', event: synthetic[2] });
        assert.strictEqual(fb?.['mode'], 'text');
        assert.strictEqual(typeof fb?.['output'], 'string');
      }
    } finally {
      await fs.rm(base, { recursive: true, force: true });
    }
  });

  it('probes GPU capabilities accurately and runs bundled Canvas2D & text fallback translators', async () => {
    const native = await probeGraphicsCapabilities('threejs', {
      env: { DISPLAY: ':0' },
      platform: 'linux',
      renderNodesPresent: ['/dev/dri/renderD128'],
    });
    assert.strictEqual(native.tier, 'native_gpu');
    assert.strictEqual(native.supports_webgl2, true);
    assert.strictEqual(native.recommended_fallback, 'none');

    const software = await probeGraphicsCapabilities('threejs', {
      env: { LIBGL_ALWAYS_SOFTWARE: '1', DISPLAY: ':0' },
      platform: 'linux',
      renderNodesPresent: ['/dev/dri/renderD128'],
    });
    assert.strictEqual(software.tier, 'software_gl');
    assert.strictEqual(software.needs_fallback_bundle, true);
    assert.strictEqual(software.recommended_fallback, 'canvas2d_translator');

    const headless = await probeGraphicsCapabilities('godot', {
      env: {},
      platform: 'linux',
      renderNodesPresent: [],
    });
    assert.strictEqual(headless.tier, 'headless_text');
    assert.strictEqual(headless.recommended_fallback, 'text_translator');

    const termuxGpu = await probeGraphicsCapabilities('threejs', {
      env: { TERMUX_VERSION: '0.118.1' },
      platform: 'linux',
      renderNodesPresent: ['/dev/kgsl-3d0'],
    });
    assert.strictEqual(termuxGpu.tier, 'software_gl');
    assert.strictEqual(termuxGpu.is_termux_or_android, true);
    assert.strictEqual(termuxGpu.supports_webgpu, false);

    // Bundle both translators and execute them against all 7 locked event types.
    const dir = await makeTempDir('zylo-ac3-fb-');
    try {
      await initWorld({ dir, preset: 'sandbox', title: 'Fallback Lab' });
      const res = await initAdapter({
        dir,
        type: 'threejs',
        graphicsProbe: { env: {}, platform: 'linux', renderNodesPresent: [] },
      });
      assert.strictEqual(res.fallback_translators.includes('adapters/fallback-text.mjs'), true);
      assert.strictEqual(res.fallback_translators.includes('adapters/fallback-canvas2d.mjs'), true);

      const textMod = (await import(pathToFileURL(path.join(dir, 'adapters', 'fallback-text.mjs')).href)) as {
        translateEventToText(ev: ZyloEvent): string;
        renderBatchToText(evs: readonly ZyloEvent[]): string;
      };
      const c2dMod = (await import(pathToFileURL(path.join(dir, 'adapters', 'fallback-canvas2d.mjs')).href)) as {
        translateEventToCanvas2dCommands(ev: ZyloEvent): Array<{ op: string }>;
      };

      const rawManifest = JSON.parse(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8'));
      const rawBaseMap = JSON.parse(await fs.readFile(path.join(dir, 'base_map.json'), 'utf8'));
      const synthetic = buildSyntheticReplayStream(rawManifest, rawBaseMap);
      assert.strictEqual(synthetic.length, 7);

      const batch = textMod.renderBatchToText(synthetic);
      assert.strictEqual(batch.split('\n').length, 7);
      for (const ev of synthetic) {
        const line = textMod.translateEventToText(ev);
        assert.ok(line.length > 0);
        const cmds = c2dMod.translateEventToCanvas2dCommands(ev);
        assert.ok(cmds.length >= 3);
        assert.strictEqual(cmds[0]?.op, 'clear');
      }
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('enforces CLI --json, --silent, Observer persona, --force guard, and flag/path rejection', async () => {
    const base = await makeTempDir('zylo-ac3-cli-');
    try {
      const wDir = path.join(base, 'world');
      await initWorld({ dir: wDir, preset: 'episode_mode', title: 'Observer Test' });

      // Default human-readable text respects Observer persona (no !, no praise).
      const textRes = await runCli(
        ['adapter', 'init', '--type', 'text', '--dir', wDir],
        { ZYLO_GPU_MODE: 'headless' },
      );
      assert.strictEqual(textRes.code, 0, textRes.stderr);
      assertObserverTone(textRes.stdout);
      assert.ok(textRes.stdout.includes('Observing.'));

      // Overwrite without --force rejected.
      const dupRes = await runCli(['adapter', 'init', '--type', 'text', '--dir', wDir, '--json']);
      assert.strictEqual(dupRes.code, 1);
      const dupErr = JSON.parse(dupRes.stderr) as { ok: boolean; code: string };
      assert.strictEqual(dupErr.ok, false);
      assert.strictEqual(dupErr.code, 'ADAPTER_EXISTS');

      // --json outputs ONLY valid parseable JSON on stdout.
      const jsonRes = await runCli(
        ['adapter', 'init', '--type', 'threejs', '--dir', wDir, '--transport', 'websocket', '--force', '--json'],
        { ZYLO_GPU_MODE: 'software' },
      );
      assert.strictEqual(jsonRes.code, 0, jsonRes.stderr);
      const parsed = JSON.parse(jsonRes.stdout) as { ok: boolean; type: string; graphics: { tier: string } };
      assert.strictEqual(parsed.ok, true);
      assert.strictEqual(parsed.type, 'threejs');
      assert.strictEqual(parsed.graphics.tier, 'software_gl');

      // --silent outputs zero bytes on stdout (exit 0).
      const silentRes = await runCli(['adapter', 'init', '--type', 'vn', '--dir', wDir, '--force', '--silent']);
      assert.strictEqual(silentRes.code, 0, silentRes.stderr);
      assert.strictEqual(silentRes.stdout, '');

      // --json --silent outputs compact single-line valid JSON.
      const compactRes = await runCli(['adapter', 'init', '--type', 'godot', '--dir', wDir, '--force', '--json', '--silent']);
      assert.strictEqual(compactRes.code, 0, compactRes.stderr);
      assert.strictEqual(compactRes.stdout.trim().includes('\n'), false);
      assert.strictEqual((JSON.parse(compactRes.stdout) as { ok: boolean }).ok, true);

      // Adversarial rejections
      assert.strictEqual((await runCli(['adapter', 'init', '--type', 'roblox', '--dir', wDir, '--force'])).code, 1);
      assert.strictEqual((await runCli(['adapter', 'init', '--type', 'text', '--dir', wDir, '--host', '0.0.0.0', '--force'])).code, 1);
      assert.strictEqual((await runCli(['adapter', 'init', '--type', 'text', '--dir', wDir, '--transport', 'websocket', '--port', '80', '--force'])).code, 1);
      assert.strictEqual((await runCli(['adapter', 'init', '--type', 'text', '--dir', wDir, '--heartbeat-ms', '5', '--force'])).code, 1);
      assert.strictEqual((await runCli(['adapter', 'bogus', '--dir', wDir])).code, 1);
      assert.strictEqual((await runCli(['adapter', 'replay', '--dir', wDir, '--silent', '--preview-text'])).code, 1);

      // Symlinked world dir and symlinked adapters/ dir rejected.
      const linkWorld = path.join(base, 'link-world');
      await fs.symlink(wDir, linkWorld);
      assert.strictEqual((await runCli(['adapter', 'init', '--type', 'text', '--dir', linkWorld, '--force'])).code, 1);

      const symDir = path.join(base, 'sym-adapters-world');
      await initWorld({ dir: symDir, preset: 'sandbox', title: 'Symlink Trap' });
      const outside = path.join(base, 'outside');
      await fs.mkdir(outside);
      await fs.symlink(outside, path.join(symDir, 'adapters'));
      assert.strictEqual((await runCli(['adapter', 'init', '--type', 'text', '--dir', symDir, '--force'])).code, 1);
      assert.deepStrictEqual(await fs.readdir(outside), []);
    } finally {
      await fs.rm(base, { recursive: true, force: true });
    }
  });
});

describe('zylo-dev AC3: read-only subscribers, IPC & WebSocket heartbeat under load', () => {
  it('blocks mutating subscribers via deep-freeze isolation and keeps sibling subscribers intact', async () => {
    const dir = await makeTempDir('zylo-ac3-ro-');
    try {
      await initWorld({ dir, preset: 'single_character', title: 'Immutable Proof' });
      const before = await hashWorldCoreFiles(dir);

      const rawManifest = JSON.parse(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8'));
      const rawBaseMap = JSON.parse(await fs.readFile(path.join(dir, 'base_map.json'), 'utf8'));
      const [dialogue] = buildSyntheticReplayStream(rawManifest, rawBaseMap).filter((e) => e.type === 'dialogue');
      assert.ok(dialogue);

      const broadcaster = createReadOnlyEventBroadcaster();
      let mutationBlocked = false;
      let cleanObserved: string | null = null;

      broadcaster.subscribe((ev) => {
        try {
          (ev.payload as { text: string }).text = 'CORRUPTED';
        } catch (err) {
          if (err instanceof TypeError) mutationBlocked = true;
        }
        try {
          (ev.source as { layer: string }).layer = 'system';
        } catch {
          // expected
        }
        throw new Error('hostile subscriber exploded');
      });

      broadcaster.subscribe((ev) => {
        if (ev.type === 'dialogue') cleanObserved = ev.payload.text;
      });

      const delivered = broadcaster.emit(dialogue);
      assert.strictEqual(mutationBlocked, true);
      assert.strictEqual(delivered, 1);
      assert.strictEqual(cleanObserved, 'Canon verified. Waiting for input.');

      const after = await hashWorldCoreFiles(dir);
      assert.deepStrictEqual(after, before);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('supports NDJSON pipe bidirectional ping/pong heartbeat and stale detection', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const frames: Array<Record<string, unknown>> = [];
    output.setEncoding('utf8');
    output.on('data', (chunk: string) => {
      for (const line of chunk.split('\n')) {
        if (line.trim()) frames.push(JSON.parse(line) as Record<string, unknown>);
      }
    });

    let staleFired = false;
    const pipe = createNdjsonPipeEmitter({
      input,
      output,
      heartbeatIntervalMs: 5000,
      maxMissedHeartbeats: 2,
      onStale: () => {
        staleFired = true;
      },
    });
    try {
      // Inbound ping -> immediate pong
      input.write(`${JSON.stringify({ kind: 'ping', seq: 42 })}\n`);
      await new Promise((r) => setTimeout(r, 20));
      assert.ok(frames.some((f) => f['kind'] === 'pong' && f['seq'] === 42 && f['status'] === 'alive'));

      // Outbound pings without pong trigger stale/degraded state
      pipe.sendPing();
      assert.strictEqual(pipe.health().status, 'alive');
      pipe.sendPing();
      assert.strictEqual(staleFired, true);
      assert.strictEqual(pipe.health().status, 'degraded');

      // Pong recovers health to alive
      input.write(`${JSON.stringify({ kind: 'pong', seq: 2 })}\n`);
      await new Promise((r) => setTimeout(r, 20));
      assert.strictEqual(pipe.health().status, 'alive');
      assert.strictEqual(pipe.health().pongs_received, 1);
    } finally {
      pipe.close();
      input.end();
      output.end();
    }
  });

  it('runs loopback HTTP SSE bridge with /health, /pong, event streaming, and security rejections', async () => {
    await assert.rejects(
      () => startHttpSseBridge({ host: '0.0.0.0' as '127.0.0.1' }),
      /LOOPBACK_ONLY/,
    );
    const bridge = await startHttpSseBridge({ port: 0, heartbeatIntervalMs: 5000, maxMissedHeartbeats: 2 });
    try {
      const sseChunks: string[] = [];
      const sseErrors: NodeJS.ErrnoException[] = [];
      const req = http.get(bridge.url, (res) => {
        assert.strictEqual(res.statusCode, 200);
        res.setEncoding('utf8');
        res.on('data', (d: string) => sseChunks.push(d));
        res.on('error', (err: NodeJS.ErrnoException) => sseErrors.push(err));
      });
      req.on('error', (err: NodeJS.ErrnoException) => sseErrors.push(err));
      const reqClosed = new Promise<void>((resolve) => {
        req.once('close', () => resolve());
      });
      await new Promise((r) => setTimeout(r, 40));

      const dir = await makeTempDir('zylo-ac3-sse-');
      try {
        await initWorld({ dir, preset: 'sandbox', title: 'SSE World' });
        const evs = buildSyntheticReplayStream(
          JSON.parse(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8')),
          JSON.parse(await fs.readFile(path.join(dir, 'base_map.json'), 'utf8')),
        );
        bridge.emitEvent(evs[0]);
        const seq = bridge.sendPing();
        await new Promise((r) => setTimeout(r, 40));

        const joined = sseChunks.join('');
        assert.ok(joined.includes('event: zylo'));
        assert.ok(joined.includes('event: ping'));

        const pongRes = await fetch(`http://127.0.0.1:${bridge.port}/pong`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ seq }),
        });
        assert.strictEqual(pongRes.status, 200);

        const health = (await (await fetch(bridge.healthUrl)).json()) as {
          ok: boolean;
          status: string;
          pings_sent: number;
          pongs_received: number;
          events_emitted: number;
        };
        assert.strictEqual(health.ok, true);
        assert.strictEqual(health.status, 'alive');
        assert.strictEqual(health.pings_sent, 1);
        assert.strictEqual(health.pongs_received, 1);
        assert.strictEqual(health.events_emitted, 1);

        // Wrong HTTP method rejected (405)
        const methodRes = await fetch(bridge.url, { method: 'POST' });
        assert.strictEqual(methodRes.status, 405);

        // Oversized /pong body rejected (413)
        const bigRes = await fetch(`http://127.0.0.1:${bridge.port}/pong`, {
          method: 'POST',
          body: 'x'.repeat(5000),
        }).catch(() => null);
        assert.ok(bigRes === null || bigRes.status === 413);
        assert.strictEqual(sseErrors.length, 0, `Unexpected SSE error before teardown: ${sseErrors.map((e) => e.code).join(',')}`);
      } finally {
        req.destroy();
        await reqClosed;
        for (const err of sseErrors) {
          assert.ok(EXPECTED_DROP_CODES.has(err.code ?? ''), `Unexpected SSE teardown error: ${err.code}`);
        }
        await fs.rm(dir, { recursive: true, force: true });
      }
    } finally {
      await bridge.close();
    }
  });

  it('proves WebSocket bridge heartbeat and fan-out hold under load (10 clients × 200 events, 2 dropped mid-stream)', async () => {
    await assert.rejects(
      () => startWebSocketBridge({ host: '192.168.1.1' as '127.0.0.1' }),
      /LOOPBACK_ONLY/,
    );
    const bridge = await startWebSocketBridge({ port: 0, heartbeatIntervalMs: 80, maxMissedHeartbeats: 5 });
    const dir = await makeTempDir('zylo-ac3-ws-');
    const clients: TestWsClient[] = [];
    const rejectedClients: TestWsClient[] = [];
    const droppedPromises: Promise<void>[] = [];
    try {
      await initWorld({ dir, preset: 'immersive_world', title: 'Load World' });
      const baseEvents = buildSyntheticReplayStream(
        JSON.parse(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8')),
        JSON.parse(await fs.readFile(path.join(dir, 'base_map.json'), 'utf8')),
      );

      for (let i = 0; i < 10; i++) {
        clients.push(await connectTestWsClient(bridge.url));
      }

      // Send 200 rapid events while interleaved pings execute; intentionally drop 2 clients mid-stream.
      for (let i = 0; i < 200; i++) {
        if (i === 50) droppedPromises.push(clients[8]!.drop());
        if (i === 120) droppedPromises.push(clients[9]!.drop());
        if (i % 40 === 0) {
          clients[0]!.sendJson({ kind: 'ping', seq: i + 1 });
          clients[0]!.sendCtrlPing(`cp_${i}`);
          bridge.sendPing();
        }
        const template = baseEvents[i % baseEvents.length]!;
        bridge.emitEvent({ ...template, event_id: `ev_load_${i}`, sequence: i + 1 });
      }

      await Promise.all(droppedPromises);
      // Wait briefly for frames & heartbeats to flush across all 8 survivors.
      await new Promise((r) => setTimeout(r, 200));

      for (let c = 0; c < 8; c++) {
        const eventCount = clients[c]!.jsonMessages.filter((m) => m['kind'] === 'event').length;
        assert.strictEqual(eventCount, 200, `Healthy client ${c} missed events: got ${eventCount}`);
        assert.strictEqual(
          clients[c]!.errors.length,
          0,
          `Healthy client ${c} hit unexpected socket error: ${clients[c]!.errors.map((e) => e.code).join(',')}`,
        );
      }
      // Dropped clients must terminate gracefully (ECONNRESET/EPIPE allowed and captured, never unhandled).
      for (const idx of [8, 9]) {
        assert.strictEqual(clients[idx]!.socket.destroyed || clients[idx]!.socket.closed, true);
        for (const err of clients[idx]!.errors) {
          assert.ok(
            EXPECTED_DROP_CODES.has(err.code ?? ''),
            `Dropped client ${idx} hit unexpected error code: ${err.code}`,
          );
        }
      }
      assert.ok(clients[0]!.jsonMessages.some((m) => m['kind'] === 'pong' && m['seq'] === 1));
      assert.ok(clients[0]!.ctrlPongs.includes('cp_0'));

      const h = bridge.health();
      assert.strictEqual(h.events_emitted, 200);
      assert.ok(h.pings_sent >= 5);
      assert.ok(h.pongs_received >= 1);

      // Non-WS HTTP GET on upgrade endpoint returns 426
      const httpRes = await fetch(`http://127.0.0.1:${bridge.port}/`);
      assert.strictEqual(httpRes.status, 426);

      // Unmasked frame & fragmented frame are rejected cleanly by server (ECONNRESET on forced close is expected).
      const badClient = await connectTestWsClient(bridge.url);
      rejectedClients.push(badClient);
      badClient.socket.write(encodeClientFrame(0x1, Buffer.from('{}', 'utf8'), { masked: false }));
      await new Promise((r) => setTimeout(r, 40));
      await badClient.closed;
      assert.strictEqual(badClient.socket.destroyed || badClient.socket.closed, true);
      for (const err of badClient.errors) {
        assert.ok(EXPECTED_DROP_CODES.has(err.code ?? ''), `badClient unexpected error: ${err.code}`);
      }

      const fragClient = await connectTestWsClient(bridge.url);
      rejectedClients.push(fragClient);
      fragClient.socket.write(encodeClientFrame(0x1, Buffer.from('{"kind":', 'utf8'), { fin: false }));
      await new Promise((r) => setTimeout(r, 40));
      await fragClient.closed;
      assert.strictEqual(fragClient.socket.destroyed || fragClient.socket.closed, true);
      for (const err of fragClient.errors) {
        assert.ok(EXPECTED_DROP_CODES.has(err.code ?? ''), `fragClient unexpected error: ${err.code}`);
      }
    } finally {
      await Promise.all(droppedPromises);
      await Promise.all([...clients, ...rejectedClients].map((c) => c.close()));
      for (const c of [...clients, ...rejectedClients]) {
        for (const err of c.errors) {
          assert.ok(EXPECTED_DROP_CODES.has(err.code ?? ''), `Unexpected WS teardown error: ${err.code}`);
        }
      }
      await bridge.close();
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

describe('zylo-dev AC3: Zero-Token Replay Simulator & WS end-to-end delivery', () => {
  it('replays all 7 synthetic event types zero-token, strictly read-only, with Observer preview & pure JSON', async () => {
    const dir = await makeTempDir('zylo-ac3-replay-');
    try {
      await initWorld({ dir, preset: 'episode_mode', title: 'Replay Proof' });
      const before = await hashWorldCoreFiles(dir);

      const previewRes = await runCli(['adapter', 'replay', '--dir', dir, '--preview-text']);
      assert.strictEqual(previewRes.code, 0, previewRes.stderr);
      assertObserverTone(previewRes.stdout);
      assert.ok(previewRes.stdout.includes('Tokens used: 0.'));

      const jsonRes = await runCli(['adapter', 'replay', '--dir', dir, '--json']);
      assert.strictEqual(jsonRes.code, 0, jsonRes.stderr);
      const body = JSON.parse(jsonRes.stdout) as {
        ok: boolean;
        tokens_used: number;
        read_only: boolean;
        event_count: number;
        event_types_seen: string[];
        events: ZyloEvent[];
      };
      assert.strictEqual(body.ok, true);
      assert.strictEqual(body.tokens_used, 0);
      assert.strictEqual(body.read_only, true);
      assert.strictEqual(body.event_count, 7);
      assert.deepStrictEqual([...body.event_types_seen].sort(), [...ZYLO_EVENT_TYPES].sort());
      for (const ev of body.events) {
        assert.strictEqual(validateEvent(ev).ok, true);
      }

      const silentRes = await runCli(['adapter', 'replay', '--dir', dir, '--silent']);
      assert.strictEqual(silentRes.code, 0, silentRes.stderr);
      assert.strictEqual(silentRes.stdout, '');

      // Replays live over loopback ws:// into a real WebSocket subscriber.
      const bridge = await startWebSocketBridge({ port: 0, heartbeatIntervalMs: 500 });
      const subscriber = await connectTestWsClient(bridge.url);
      try {
        const wsRes = await replayAdapterEvents({ dir, targetWsUrl: bridge.url, delayMs: 2 });
        assert.strictEqual(wsRes.delivered_count, 7);
        await new Promise((r) => setTimeout(r, 60));
        const received = subscriber.jsonMessages.filter((m) => m['kind'] === 'event');
        assert.strictEqual(received.length, 7);
        assert.strictEqual(
          subscriber.errors.length,
          0,
          `Replay subscriber hit unexpected socket error: ${subscriber.errors.map((e) => e.code).join(',')}`,
        );
      } finally {
        await subscriber.close();
        for (const err of subscriber.errors) {
          assert.ok(EXPECTED_DROP_CODES.has(err.code ?? ''), `Replay subscriber teardown error: ${err.code}`);
        }
        await bridge.close();
      }

      const after = await hashWorldCoreFiles(dir);
      assert.deepStrictEqual(after, before, 'Replay must never mutate world state');
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('rejects non-loopback targets, BOM, __proto__, 1e309 overflow, invalid schema, and symlinked JSONL files', async () => {
    const dir = await makeTempDir('zylo-ac3-replay-bad-');
    try {
      await initWorld({ dir, preset: 'sandbox', title: 'Bad Input World' });

      await assert.rejects(
        () => replayAdapterEvents({ dir, targetWsUrl: 'ws://example.com:8080' }),
        /LOOPBACK_ONLY/,
      );
      await assert.rejects(
        () => replayAdapterEvents({ dir, targetWsUrl: 'https://127.0.0.1:8080' }),
        /INVALID_TARGET/,
      );

      const bomFile = path.join(dir, 'bom.jsonl');
      await fs.writeFile(bomFile, '\uFEFF{"type":"narration"}\n', 'utf8');
      await assert.rejects(() => loadValidatedEventsJsonl(bomFile), /BOM/);

      const overflowFile = path.join(dir, 'overflow.jsonl');
      await fs.writeFile(overflowFile, '{"x":1e309}\n', 'utf8');
      await assert.rejects(() => loadValidatedEventsJsonl(overflowFile), /finite/i);

      const protoFile = path.join(dir, 'proto.jsonl');
      await fs.writeFile(protoFile, '{"__proto__":{"polluted":true}}\n', 'utf8');
      await assert.rejects(() => loadValidatedEventsJsonl(protoFile), /Forbidden/i);
      assert.strictEqual(({} as Record<string, unknown>)['polluted'], undefined);

      const badSchemaFile = path.join(dir, 'bad.jsonl');
      await fs.writeFile(badSchemaFile, '{"type":"bogus"}\n', 'utf8');
      await assert.rejects(() => loadValidatedEventsJsonl(badSchemaFile), /INVALID_EVENT/);

      const emptyFile = path.join(dir, 'empty.jsonl');
      await fs.writeFile(emptyFile, '\n   \n', 'utf8');
      await assert.rejects(() => loadValidatedEventsJsonl(emptyFile), /zero events/);

      const realFile = path.join(dir, 'real.jsonl');
      await fs.writeFile(realFile, '{"type":"narration"}\n', 'utf8');
      const linkFile = path.join(dir, 'link.jsonl');
      await fs.symlink(realFile, linkFile);
      await assert.rejects(() => loadValidatedEventsJsonl(linkFile), /Symlink/);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
