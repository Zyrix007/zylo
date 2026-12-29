import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as http from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { buildSyntheticReplayStream, initWorld } from '../dist/index.js';
import {
  buildBaseMapVectorDocs,
  buildDefaultProfile,
  classifyInternRoute,
  detectLocalComputeBackend,
  embedTextLocal,
  listProfiles,
  loadProfile,
  openLocalVectorStore,
  redactProfileForOutput,
  runEphemeralMicroTask,
  runPlayTurn,
  saveProfile,
  startLanHost,
} from '../dist/index.js';

const execFileAsync = promisify(execFile);
const REPO_ROOT = process.cwd();
const CLI_ENTRY = path.join(REPO_ROOT, 'zylo-dev', 'dist', 'cli.js');
const WS_GUID = '258EAFA5-E914-47DA-95C6-C5CAAB0B11AB';
const EXPECTED_DROP_CODES = new Set(['ECONNRESET', 'EPIPE', 'ERR_STREAM_PREMATURE_CLOSE']);

async function makeTempDir(prefix: string): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

async function hashCoreFiles(worldDir: string): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  const walk = async (rel: string): Promise<void> => {
    const full = rel ? path.join(worldDir, rel) : worldDir;
    const entries = await fs.readdir(full, { withFileTypes: true });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (childRel === 'bridge' || childRel === 'adapters' || childRel === 'renderer.json') continue;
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
    assert.strictEqual(text.toLowerCase().includes(banned), false, `Observer output contains praise "${banned}"`);
  }
}

async function runCli(
  args: string[],
  envOverrides?: Record<string, string | undefined>,
): Promise<{ code: number; stdout: string; stderr: string }> {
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

async function startStubChatServer(
  handler: (body: Record<string, unknown>, req: http.IncomingMessage) => { status?: number; json: unknown },
): Promise<{ url: string; hits: number; lastAuth: string | undefined; close(): Promise<void> }> {
  let hits = 0;
  let lastAuth: string | undefined;
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c: Buffer) => {
      raw += c.toString('utf8');
    });
    req.on('end', () => {
      hits += 1;
      lastAuth = req.headers['authorization'];
      const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      const reply = handler(parsed, req);
      res.statusCode = reply.status ?? 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(reply.json));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}/v1`,
    get hits() {
      return hits;
    },
    get lastAuth() {
      return lastAuth;
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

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

interface LanWsClient {
  socket: Socket;
  messages: Array<Record<string, unknown>>;
  ctrlPongs: string[];
  errors: NodeJS.ErrnoException[];
  closed: Promise<void>;
  sendJson(obj: unknown): void;
  sendCtrlPong(p: string): void;
  drop(): Promise<void>;
  close(): Promise<void>;
}

async function connectWs(url: string, bearerToken?: string): Promise<LanWsClient> {
  const u = new URL(url);
  const key = randomBytes(16).toString('base64');
  const expected = createHash('sha1').update(`${key}${WS_GUID}`).digest('base64');
  const errors: NodeJS.ErrnoException[] = [];

  const socket = await new Promise<Socket>((resolve, reject) => {
    const req = http.request({
      hostname: u.hostname,
      port: Number(u.port),
      path: '/',
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Key': key,
        'Sec-WebSocket-Version': '13',
        ...(bearerToken ? { Authorization: `Bearer ${bearerToken}` } : {}),
      },
    });
    req.on('upgrade', (res, sock) => {
      sock.on('error', (err: NodeJS.ErrnoException) => errors.push(err));
      assert.strictEqual(res.headers['sec-websocket-accept'], expected);
      resolve(sock);
    });
    req.on('response', (res) => {
      reject(new Error(`WS_UPGRADE_HTTP_${res.statusCode}`));
    });
    req.on('error', reject);
    req.end();
  });

  const closed = socket.closed
    ? Promise.resolve()
    : new Promise<void>((resolve) => socket.once('close', () => resolve()));
  const messages: Array<Record<string, unknown>> = [];
  const ctrlPongs: string[] = [];
  let buf: Buffer = Buffer.alloc(0);

  const safeWrite = (frame: Buffer): void => {
    if (!socket.destroyed && socket.writable) {
      socket.write(frame, () => {});
    }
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
          messages.push(JSON.parse(payload.toString('utf8')) as Record<string, unknown>);
        } catch {
          // ignore
        }
      } else if (opcode === 0xa) {
        ctrlPongs.push(payload.toString('utf8'));
      } else if (opcode === 0x9) {
        safeWrite(encodeClientFrame(0xa, payload));
      }
    }
  });

  return {
    socket,
    messages,
    ctrlPongs,
    errors,
    closed,
    sendJson: (obj) => safeWrite(encodeClientFrame(0x1, Buffer.from(JSON.stringify(obj), 'utf8'))),
    sendCtrlPong: (p) => safeWrite(encodeClientFrame(0xa, Buffer.from(p, 'utf8'))),
    async drop() {
      if (!socket.destroyed) socket.destroy();
      await closed;
    },
    async close() {
      if (!socket.destroyed && socket.writable) {
        safeWrite(encodeClientFrame(0x8, Buffer.alloc(0)));
        socket.end();
      }
      const t = setTimeout(() => {
        if (!socket.destroyed) socket.destroy();
      }, 250);
      t.unref();
      await closed;
      clearTimeout(t);
    },
  };
}

describe('zylo-dev AC4: Profiles, Secret Hygiene & Mobile Compute Optimization', () => {
  it('loads/lists profiles externally, enforces secret hygiene, rejects world-dir/symlink/traversal/raw-key traps, and detects Vulkan/OpenCL', async () => {
    const base = await makeTempDir('zylo-ac4-prof-');
    const worldDir = path.join(base, 'world');
    const profilesDir = path.join(base, 'profiles');
    try {
      await initWorld({ dir: worldDir, preset: 'immersive_world', title: 'Profile World' });
      const before = await hashCoreFiles(worldDir);

      // CLI profile init -> list -> show
      const initRes = await runCli([
        'profile', 'init',
        '--name', 'termux-main',
        '--profiles-dir', profilesDir,
        '--dir', worldDir,
        '--backend', 'vulkan',
        '--model', 'qwen-local-4b',
        '--api-model', 'frontier-x',
        '--api-key-env', 'TEST_ZYLO_KEY',
        '--json',
      ]);
      assert.strictEqual(initRes.code, 0, initRes.stderr);
      const initBody = JSON.parse(initRes.stdout) as { ok: boolean; profile: { name: string; local: { backend: string }; api: { api_key_configured: boolean } } };
      assert.strictEqual(initBody.ok, true);
      assert.strictEqual(initBody.profile.name, 'termux-main');
      assert.strictEqual(initBody.profile.local.backend, 'vulkan');
      assert.strictEqual(initBody.profile.api.api_key_configured, false);

      const listNames = await listProfiles({ profilesDir, worldDir });
      assert.deepStrictEqual(listNames, ['termux-main']);

      const loaded = await loadProfile('termux-main', { profilesDir, worldDir });
      const fakeSecret = 'sk-super-secret-value-99999';
      const redacted = redactProfileForOutput(loaded.profile, { TEST_ZYLO_KEY: fakeSecret });
      assert.strictEqual(redacted.api.api_key_configured, true);
      assert.strictEqual(JSON.stringify(redacted).includes(fakeSecret), false);

      // Reject raw secret key, path traversal, profile inside world dir, insecure remote HTTP, symlink, BOM, __proto__, 1e309
      await assert.rejects(() => saveProfile({ ...buildDefaultProfile('bad-secret'), api: { ...buildDefaultProfile('bad-secret').api, api_key: 'sk-nope' } } as never, { profilesDir }), /RAW_SECRET_FORBIDDEN/);
      await assert.rejects(() => loadProfile('../escape', { profilesDir }), /INVALID_PROFILE_NAME/);
      await assert.rejects(() => saveProfile(buildDefaultProfile('inside'), { profilesDir: path.join(worldDir, 'profiles'), worldDir }), /PROFILE_IN_WORLD_DIR/);
      await assert.rejects(() => saveProfile({ ...buildDefaultProfile('insecure-http'), api: { ...buildDefaultProfile('insecure-http').api, base_url: 'http://example.com/v1' } }, { profilesDir }), /INSECURE_ENDPOINT/);

      const targetJson = path.join(profilesDir, 'termux-main.json');
      const linkJson = path.join(profilesDir, 'linked.json');
      await fs.symlink(targetJson, linkJson);
      await assert.rejects(() => loadProfile('linked', { profilesDir }), /SYMLINK_DETECTED/);

      await fs.writeFile(path.join(profilesDir, 'bom.json'), '\uFEFF{}', 'utf8');
      await assert.rejects(() => loadProfile('bom', { profilesDir }), /BOM/);

      await fs.writeFile(path.join(profilesDir, 'proto.json'), '{"__proto__":{"polluted":true}}', 'utf8');
      await assert.rejects(() => loadProfile('proto', { profilesDir }), /Forbidden/i);
      assert.strictEqual(({} as Record<string, unknown>)['polluted'], undefined);

      await fs.writeFile(path.join(profilesDir, 'overflow.json'), '{"profile_version":"1.0.0","name":"overflow","local":{"timeout_ms":1e309}}', 'utf8');
      await assert.rejects(() => loadProfile('overflow', { profilesDir }), /finite/i);

      // Mobile NPU/GPU compute backend hints (Vulkan / OpenCL / CPU)
      const adreno = await detectLocalComputeBackend('auto', 6, -1, {
        platform: 'android',
        env: { ANDROID_ROOT: '/system', TERMUX_VERSION: '0.118' },
        renderNodesPresent: ['/dev/kgsl-3d0'],
      });
      assert.strictEqual(adreno.selected_backend, 'opencl');
      assert.strictEqual(adreno.is_termux_or_android, true);
      assert.ok(adreno.llama_cpp_args.includes('--no-mmap'));
      assert.strictEqual(adreno.env_hints['GGML_OPENCL_PLATFORM'], '0');

      const vulkan = await detectLocalComputeBackend('auto', 8, 32, {
        platform: 'linux',
        env: { VK_ICD_FILENAMES: '/etc/vulkan/icd.d/turnip.json' },
        renderNodesPresent: ['/dev/dri/renderD128'],
      });
      assert.strictEqual(vulkan.selected_backend, 'vulkan');
      assert.strictEqual(vulkan.recommended_gpu_layers, 32);
      assert.strictEqual(vulkan.env_hints['GGML_VK_VISIBLE_DEVICES'], '0');

      const cpu = await detectLocalComputeBackend('auto', 4, -1, {
        platform: 'linux',
        env: {},
        renderNodesPresent: [],
      });
      assert.strictEqual(cpu.selected_backend, 'cpu');
      assert.strictEqual(cpu.recommended_gpu_layers, 0);

      assert.deepStrictEqual(await hashCoreFiles(worldDir), before);
    } finally {
      await fs.rm(base, { recursive: true, force: true });
    }
  });
});

describe('zylo-dev AC4: Local Vector Store (SQLite + JSON fallback, read-only canon)', () => {
  it('indexes BaseMap read-only into node:sqlite, retrieves matching memories offline, supports JSON fallback, and guards bad inputs', async () => {
    const base = await makeTempDir('zylo-ac4-vec-');
    const worldDir = path.join(base, 'world');
    try {
      await initWorld({ dir: worldDir, preset: 'sandbox', title: 'Vector World' });
      const before = await hashCoreFiles(worldDir);

      // SQLite backend (auto)
      const store = await openLocalVectorStore({ worldDir, backend: 'auto', dim: 128 });
      try {
        assert.strictEqual(store.backend, 'sqlite');
        assert.ok(store.db_path.endsWith('.sqlite'));
        await store.upsertMany([
          { id: 'mem_clocktower', text: 'Bronze key hidden under the foggy cathedral clocktower bell', metadata: { kind: 'lore' } },
          { id: 'mem_harbor', text: 'Smuggler skiff docked near salt warehouse pier four', metadata: { kind: 'lore' } },
          { id: 'mem_tavern', text: 'Spiced cider and cracked oak tables at the lantern tavern', metadata: { kind: 'lore' } },
        ]);
        assert.strictEqual(await store.count(), 3);
        const hits = await store.query('cathedral clocktower bronze key', { topK: 2 });
        assert.strictEqual(hits[0]?.id, 'mem_clocktower');
        assert.ok((hits[0]?.score ?? 0) > (hits[1]?.score ?? 0));
      } finally {
        await store.close();
      }

      // Persistence after close + reopen
      const reopened = await openLocalVectorStore({ worldDir, backend: 'sqlite', dim: 128 });
      try {
        assert.strictEqual(await reopened.count(), 3);
        const hits = await reopened.query('smuggler salt warehouse pier', { topK: 1 });
        assert.strictEqual(hits[0]?.id, 'mem_harbor');
      } finally {
        await reopened.close();
      }

      // JSON portable fallback backend
      const jsonStore = await openLocalVectorStore({ worldDir, dbPath: path.join(base, 'fallback.json'), backend: 'json', dim: 64 });
      try {
        assert.strictEqual(jsonStore.backend, 'json');
        await jsonStore.upsert({ id: 'j1', text: 'Dracula castle courtyard gate iron lock' });
        const jHits = await jsonStore.query('castle iron lock', { topK: 1 });
        assert.strictEqual(jHits[0]?.id, 'j1');
      } finally {
        await jsonStore.close();
      }

      // Vector guards: NaN, dim mismatch, protected core paths, symlink
      const guardStore = await openLocalVectorStore({ worldDir, dbPath: path.join(base, 'guard.sqlite'), backend: 'sqlite', dim: 16 });
      try {
        await assert.rejects(() => guardStore.upsert({ id: 'bad1', text: 'x', vector: [Number.NaN, ...new Array(15).fill(0)] }), /finite/);
        await assert.rejects(() => guardStore.upsert({ id: 'bad2', text: 'x', vector: [1, 2, 3] }), /VECTOR_DIM_MISMATCH/);
      } finally {
        await guardStore.close();
      }
      await assert.rejects(() => openLocalVectorStore({ worldDir, dbPath: path.join(worldDir, 'base_map.json') }), /IMMUTABLE_PATH/);
      await assert.rejects(() => openLocalVectorStore({ worldDir, dbPath: path.join(worldDir, 'current_report', 'vec.sqlite') }), /IMMUTABLE_PATH/);
      const realDb = path.join(base, 'real.sqlite');
      await fs.writeFile(realDb, '', 'utf8');
      const linkDb = path.join(base, 'link.sqlite');
      await fs.symlink(realDb, linkDb);
      await assert.rejects(() => openLocalVectorStore({ worldDir, dbPath: linkDb }), /SYMLINK_DETECTED/);

      // CLI vector index & query + deterministic embedding sanity
      const cliIdx = await runCli(['vector', 'index', '--dir', worldDir, '--vector-db', path.join(base, 'cli.sqlite'), '--json']);
      assert.strictEqual(cliIdx.code, 0, cliIdx.stderr);
      assert.strictEqual(JSON.parse(cliIdx.stdout).ok, true);
      const vecA = embedTextLocal('iron gate key', 64);
      const vecB = embedTextLocal('iron gate key', 64);
      assert.deepStrictEqual(vecA, vecB);
      assert.strictEqual(typeof buildBaseMapVectorDocs, 'function');

      assert.deepStrictEqual(await hashCoreFiles(worldDir), before);
    } finally {
      await fs.rm(base, { recursive: true, force: true });
    }
  });
});

describe('zylo-dev AC4: Combo Routing, Dry-Run, Stream Separation & Air-Gap Degradation', () => {
  it('routes cheap tasks local, heavy tasks API/combo, degrades gracefully to local when API is unreachable, and enforces dry-run + stream separation', async () => {
    const base = await makeTempDir('zylo-ac4-play-');
    const worldDir = path.join(base, 'world');
    const profilesDir = path.join(base, 'profiles');
    const secret = 'sk-byom-never-leak-77777';

    const localStub = await startStubChatServer((body) => ({
      json: {
        choices: [{ message: { content: `Local draft for ${String((body['messages'] as Array<{ role: string; content: string }>)[1]?.content ?? '')}` } }],
        usage: { total_tokens: 12 },
      },
    }));
    const apiStub = await startStubChatServer(() => ({
      json: {
        choices: [{ message: { content: 'API deep canon continuation.' } }],
        usage: { total_tokens: 80 },
      },
    }));
    const failingApiStub = await startStubChatServer(() => ({
      status: 503,
      json: { error: `upstream down echo ${secret}` },
    }));

    try {
      await initWorld({ dir: worldDir, preset: 'episode_mode', title: 'Combo World' });
      const before = await hashCoreFiles(worldDir);

      // Seed local vector memory so play augments context offline.
      const vecPath = path.join(worldDir, 'bridge', 'vectors.sqlite');
      const vStore = await openLocalVectorStore({ worldDir, dbPath: vecPath, backend: 'sqlite', dim: 128 });
      try {
        await vStore.upsert({ id: 'mem_lantern', text: 'Blue brass lantern unlocked the subterranean archive door.' });
      } finally {
        await vStore.close();
      }

      const profile = buildDefaultProfile('combo-test', {
        backend: 'vulkan',
        apiBaseUrl: apiStub.url,
        apiModel: 'frontier-reasoner',
        apiKeyEnv: 'ZYLO_TEST_BYOM_KEY',
      });
      await saveProfile(
        {
          ...profile,
          local: { ...profile.local, base_url: localStub.url, model: 'llama-local' },
          api: { ...profile.api, enabled: true, base_url: apiStub.url, api_key_env: 'ZYLO_TEST_BYOM_KEY' },
          routing: { ...profile.routing, mode: 'combo', air_gap: false, degrade_to_local: true },
        },
        { profilesDir, worldDir },
      );

      // 1. Local-first routing per mem_intern_capability_profile: L1, L2, L4, L5, prose -> local by default
      const loadedCombo = (await loadProfile('combo-test', { profilesDir })).profile;
      const cheapRoute = classifyInternRoute(loadedCombo, {
        task: 'formatting',
        ladder: 'L1',
        apiKeyPresent: true,
      });
      assert.strictEqual(cheapRoute.target, 'local');
      const l4LocalRoute = classifyInternRoute(loadedCombo, {
        task: 'canon_l4',
        ladder: 'L4',
        apiKeyPresent: true,
      });
      assert.strictEqual(l4LocalRoute.target, 'local');
      const l5LocalRoute = classifyInternRoute(loadedCombo, {
        task: 'canon_l5',
        ladder: 'L5',
        apiKeyPresent: true,
      });
      assert.strictEqual(l5LocalRoute.target, 'local');

      // 2. Explicit heavy-reasoning task (deep_reasoning) with combo -> both local + API simultaneously
      const comboRes = await runPlayTurn({
        dir: worldDir,
        profileName: 'combo-test',
        profilesDir,
        task: 'deep_reasoning',
        ladder: 'L5',
        prompt: 'Inspect the blue brass lantern at the archive door.',
        env: { ZYLO_TEST_BYOM_KEY: secret },
      });
      assert.strictEqual(comboRes.ok, true);
      assert.strictEqual(comboRes.route.target, 'combo');
      assert.strictEqual(comboRes.intern.role, 'combo_merged');
      assert.strictEqual(comboRes.intern.tokens_used, 92);
      assert.ok(comboRes.intern.local_aux_text?.includes('Local draft'));
      assert.strictEqual(comboRes.vector_context.hits[0]?.id, 'mem_lantern');
      assert.ok(comboRes.payload.messages[0]!.content.includes('mem_lantern'));
      assert.strictEqual(comboRes.system.persona, 'observer');
      assertObserverTone(comboRes.system.messages.join('\n'));
      assert.strictEqual(JSON.stringify(comboRes).includes(secret), false);
      assert.strictEqual(apiStub.lastAuth, `Bearer ${secret}`);

      // 3. Dry-run CLI --json, --silent, --json --silent, and text stream separation
      const dryJson = await runCli(
        ['play', '--dir', worldDir, '--profile', 'combo-test', '--profiles-dir', profilesDir, '--ladder', 'L4', '--heavy-reasoning', '--prompt', 'Open archive.', '--dry-run', '--json'],
        { ZYLO_TEST_BYOM_KEY: secret },
      );
      assert.strictEqual(dryJson.code, 0, dryJson.stderr);
      const dryBody = JSON.parse(dryJson.stdout) as { ok: boolean; dry_run: boolean; intern: { tokens_used: number }; redacted_headers: Record<string, string>; system: { messages: string[] } };
      assert.strictEqual(dryBody.ok, true);
      assert.strictEqual(dryBody.dry_run, true);
      assert.strictEqual(dryBody.intern.tokens_used, 0);
      assert.strictEqual(dryBody.redacted_headers['Authorization'], 'Bearer [REDACTED]');
      assert.strictEqual(dryJson.stdout.includes(secret), false);
      assertObserverTone(dryBody.system.messages.join('\n'));
      assert.strictEqual(apiStub.hits, 1, 'Dry-run must not send network requests');

      const drySilent = await runCli(['play', '--dir', worldDir, '--profile', 'combo-test', '--profiles-dir', profilesDir, '--dry-run', '--silent']);
      assert.strictEqual(drySilent.code, 0, drySilent.stderr);
      assert.strictEqual(drySilent.stdout, '');

      const dryCompact = await runCli(['play', '--dir', worldDir, '--profile', 'combo-test', '--profiles-dir', profilesDir, '--dry-run', '--json', '--silent']);
      assert.strictEqual(dryCompact.code, 0, dryCompact.stderr);
      assert.strictEqual(dryCompact.stdout.trim().includes('\n'), false);
      assert.strictEqual(JSON.parse(dryCompact.stdout).dry_run, true);

      const textSep = await runCli(
        ['play', '--dir', worldDir, '--profile', 'combo-test', '--profiles-dir', profilesDir, '--task', 'drift_l1', '--prompt', 'Check drift.'],
        { ZYLO_TEST_BYOM_KEY: secret },
      );
      assert.strictEqual(textSep.code, 0, textSep.stderr);
      assert.ok(textSep.stderr.includes('[system] Observing.'));
      assertObserverTone(textSep.stderr);
      assert.ok(textSep.stdout.includes('Local draft for Check drift.'));
      assert.strictEqual(textSep.stdout.includes('[system]'), false);

      // 4. Air-Gap graceful degradation: API returns 503 (echoing secret!) -> degrades cleanly to local, secret scrubbed
      await saveProfile(
        {
          ...profile,
          local: { ...profile.local, base_url: localStub.url, model: 'llama-local' },
          api: { ...profile.api, enabled: true, base_url: failingApiStub.url, api_key_env: 'ZYLO_TEST_BYOM_KEY' },
          routing: { ...profile.routing, mode: 'combo', air_gap: false, degrade_to_local: true },
        },
        { profilesDir, worldDir, force: true },
      );
      const degraded = await runPlayTurn({
        dir: worldDir,
        profileName: 'combo-test',
        profilesDir,
        task: 'deep_reasoning',
        ladder: 'L5',
        prompt: 'Stay alive offline.',
        env: { ZYLO_TEST_BYOM_KEY: secret },
      });
      assert.strictEqual(degraded.ok, true);
      assert.strictEqual(degraded.intern.role, 'local');
      assert.strictEqual(degraded.intern.degraded_to_local, true);
      assert.strictEqual(degraded.intern.degraded_from, 'api');
      assert.ok(degraded.system.messages.some((m) => m.includes('degraded to local intern')));
      assert.strictEqual(JSON.stringify(degraded).includes(secret), false, 'Secret echoed by failing API must be scrubbed');

      // 5. Explicit --air-gap never touches API even when API is healthy
      const hitsBeforeAirGap = apiStub.hits;
      await saveProfile(
        {
          ...profile,
          local: { ...profile.local, base_url: localStub.url, model: 'llama-local' },
          api: { ...profile.api, enabled: true, base_url: apiStub.url, api_key_env: 'ZYLO_TEST_BYOM_KEY' },
        },
        { profilesDir, worldDir, force: true },
      );
      const airGapRes = await runPlayTurn({
        dir: worldDir,
        profileName: 'combo-test',
        profilesDir,
        task: 'deep_reasoning',
        ladder: 'L5',
        forceAirGap: true,
        prompt: 'Offline play.',
        env: { ZYLO_TEST_BYOM_KEY: secret },
      });
      assert.strictEqual(airGapRes.ok, true);
      assert.strictEqual(airGapRes.route.air_gap_active, true);
      assert.strictEqual(airGapRes.intern.role, 'local');
      assert.strictEqual(apiStub.hits, hitsBeforeAirGap, 'Air-gap mode must never contact API');

      // 6. Both API and local unreachable -> clean structured failure, zero crash
      const offlineBoth = await runPlayTurn({
        dir: worldDir,
        profileName: 'combo-test',
        profilesDir,
        task: 'deep_reasoning',
        prompt: 'Total blackout.',
        fetchFn: async () => {
          throw new Error('ENETUNREACH offline');
        },
        env: { ZYLO_TEST_BYOM_KEY: secret },
      });
      assert.strictEqual(offlineBoth.ok, false);
      assert.strictEqual(offlineBoth.intern.role, 'none');
      assert.strictEqual(offlineBoth.intern.degraded_to_local, true);
      assertObserverTone(offlineBoth.system.messages.join('\n'));

      assert.deepStrictEqual(await hashCoreFiles(worldDir), before);
    } finally {
      await Promise.all([localStub.close(), apiStub.close(), failingApiStub.close()]);
      await fs.rm(base, { recursive: true, force: true });
    }
  });
});

describe('zylo-dev AC4: Ephemeral Micro-Agent Spawner (task / spawn)', () => {
  it('spawns a disposable worker returning JSON, strips secrets, blocks shell injection, and kills hanging workers within timeout', async () => {
    const base = await makeTempDir('zylo-ac4-swarm-');
    const worldDir = path.join(base, 'world');
    try {
      await initWorld({ dir: worldDir, preset: 'single_character', title: 'Swarm World' });
      const before = await hashCoreFiles(worldDir);

      // Worker 1: echoes JSON, reports whether secret env vars leaked
      const okWorker = path.join(base, 'ok-worker.mjs');
      await fs.writeFile(
        okWorker,
        `import fs from 'node:fs';
const input = JSON.parse(fs.readFileSync(0, 'utf8'));
const leaked = Object.keys(process.env).filter((k) => /(API_KEY|SECRET|TOKEN|PASSWORD|CREDENTIAL|AUTH)/i.test(k));
console.log(JSON.stringify({ ok: true, task: input.task, prompt: input.prompt, leaked_env_keys: leaked, verdict: 'consistent' }));
`,
        'utf8',
      );

      // Worker 2: hangs intentionally
      const hangWorker = path.join(base, 'hang-worker.mjs');
      await fs.writeFile(hangWorker, `setInterval(() => {}, 1000);\n`, 'utf8');

      const marker = path.join(base, 'pwned');
      const res = await runEphemeralMicroTask({
        dir: worldDir,
        task: 'check_lore_consistency',
        prompt: `Check door $(touch ${marker})`,
        runner: process.execPath,
        runnerArgs: [okWorker],
        timeoutMs: 3000,
        env: {
          ...process.env,
          PCM_API_KEY: 'secret-pcm-123',
          ZYLO_BYOM_API_KEY: 'secret-byom-456',
          MY_SECRET_TOKEN: 'secret-tok-789',
        },
      });
      assert.strictEqual(res.ok, true, res.stderr_summary);
      assert.strictEqual(res.terminated, true);
      assert.strictEqual(res.timed_out, false);
      assert.strictEqual(res.tokens_used, 0);
      const parsed = res.result_json as { verdict: string; leaked_env_keys: string[]; prompt: string };
      assert.strictEqual(parsed.verdict, 'consistent');
      assert.deepStrictEqual(parsed.leaked_env_keys, []);
      assert.ok(parsed.prompt.includes('$(touch'));
      await assert.rejects(() => fs.stat(marker), /ENOENT/);

      // Timeout enforcement on hanging worker
      const start = Date.now();
      const timedOut = await runEphemeralMicroTask({
        dir: worldDir,
        task: 'hung_task',
        runner: process.execPath,
        runnerArgs: [hangWorker],
        timeoutMs: 250,
      });
      const elapsed = Date.now() - start;
      assert.strictEqual(timedOut.ok, false);
      assert.strictEqual(timedOut.timed_out, true);
      assert.strictEqual(timedOut.terminated, true);
      assert.ok(timedOut.kill_signal === 'SIGTERM' || timedOut.kill_signal === 'SIGKILL');
      assert.ok(elapsed < 2000, `Timeout termination took too long: ${elapsed}ms`);

      // CLI alias `spawn` & `task` --dry-run
      const cliDry = await runCli(['spawn', '--dir', worldDir, '--task', 'npc_internal_state', '--dry-run', '--json']);
      assert.strictEqual(cliDry.code, 0, cliDry.stderr);
      const cliBody = JSON.parse(cliDry.stdout) as { ok: boolean; dry_run: boolean; terminated: boolean };
      assert.strictEqual(cliBody.ok, true);
      assert.strictEqual(cliBody.dry_run, true);
      assert.strictEqual(cliBody.terminated, true);

      assert.deepStrictEqual(await hashCoreFiles(worldDir), before);
    } finally {
      await fs.rm(base, { recursive: true, force: true });
    }
  });
});

describe('zylo-dev AC4: LAN / Headless Host Mode & Dead Socket Isolation', () => {
  it('accepts a second client, enforces optional bearer auth, and isolates dead WS/SSE sockets without dropping peers', async () => {
    const dir = await makeTempDir('zylo-ac4-lan-');
    const token = 'lan-token-test-12345';
    try {
      await initWorld({ dir, preset: 'immersive_world', title: 'LAN World' });
      const before = await hashCoreFiles(dir);
      const sampleEvents = buildSyntheticReplayStream(
        JSON.parse(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8')),
        JSON.parse(await fs.readFile(path.join(dir, 'base_map.json'), 'utf8')),
      );

      // Non-loopback host without token emits Observer warning (does not crash)
      const openHost = await startLanHost({ dir, host: '0.0.0.0', port: 0, heartbeatIntervalMs: 500 });
      try {
        assert.strictEqual(openHost.isLoopback, false);
        assert.strictEqual(openHost.authRequired, false);
        assert.ok(openHost.warnings.length >= 1);
      } finally {
        await openHost.close();
      }

      // Auth-enabled LAN host
      const host = await startLanHost({
        dir,
        host: '0.0.0.0',
        port: 0,
        heartbeatIntervalMs: 200,
        authTokenEnv: 'ZYLO_LAN_TEST_TOKEN',
        env: { ZYLO_LAN_TEST_TOKEN: token },
      });

      const wsClients: LanWsClient[] = [];
      let sseAliveReq: http.ClientRequest | null = null;
      let sseDeadReq: http.ClientRequest | null = null;
      const sseErrors: NodeJS.ErrnoException[] = [];
      let sseAliveChunks = '';

      try {
        // Unauthorized requests rejected (401)
        const unauthState = await fetch(host.stateUrl);
        assert.strictEqual(unauthState.status, 401);
        await assert.rejects(() => connectWs(host.url, 'wrong-token'), /WS_UPGRADE_HTTP_401/);

        // Authorized second-client HTTP /state check
        const authState = await fetch(host.stateUrl, { headers: { Authorization: `Bearer ${token}` } });
        assert.strictEqual(authState.status, 200);
        const stateBody = (await authState.json()) as { read_only_canon: boolean; stage: string };
        assert.strictEqual(stateBody.read_only_canon, true);
        assert.strictEqual(stateBody.stage, 'immersive_world');

        // Connect 3 WS clients (client 2 will be killed mid-stream) + 2 SSE clients (sseDead will be killed mid-stream)
        for (let i = 0; i < 3; i++) wsClients.push(await connectWs(host.url, token));

        sseAliveReq = http.get(host.sseUrl, { headers: { Authorization: `Bearer ${token}` } }, (res) => {
          assert.strictEqual(res.statusCode, 200);
          res.setEncoding('utf8');
          res.on('data', (d: string) => {
            sseAliveChunks += d;
          });
          res.on('error', (err: NodeJS.ErrnoException) => sseErrors.push(err));
        });
        sseAliveReq.on('error', (err: NodeJS.ErrnoException) => sseErrors.push(err));

        sseDeadReq = http.get(host.sseUrl, { headers: { Authorization: `Bearer ${token}` } }, (res) => {
          res.resume();
          res.on('error', (err: NodeJS.ErrnoException) => sseErrors.push(err));
        });
        sseDeadReq.on('error', (err: NodeJS.ErrnoException) => sseErrors.push(err));
        const sseDeadClosed = new Promise<void>((r) => sseDeadReq!.once('close', () => r()));
        const sseAliveClosed = new Promise<void>((r) => sseAliveReq!.once('close', () => r()));

        await new Promise((r) => setTimeout(r, 60));

        // Broadcast 100 events while intentionally killing WS client #2 and SSE dead client mid-stream
        let dropPromise: Promise<void> | null = null;
        for (let i = 0; i < 100; i++) {
          if (i === 20) {
            dropPromise = wsClients[2]!.drop();
            sseDeadReq.destroy();
          }
          if (i === 50) host.sendPing();
          const tpl = sampleEvents[i % sampleEvents.length]!;
          host.emitEvent({ ...tpl, event_id: `ev_lan_${i}`, sequence: i + 1 });
        }
        if (dropPromise) await dropPromise;
        await sseDeadClosed;
        await new Promise((r) => setTimeout(r, 120));

        // Surviving WS clients 0 and 1 (proving second client works + dead socket isolation)
        for (const idx of [0, 1]) {
          const got = wsClients[idx]!.messages.filter((m) => m['kind'] === 'event').length;
          assert.strictEqual(got, 100, `Surviving WS client ${idx} missed events: got ${got}`);
          assert.strictEqual(wsClients[idx]!.errors.length, 0);
        }
        assert.ok(sseAliveChunks.includes('ev_lan_99'), 'Surviving SSE client must still receive final event');

        const h = host.health();
        assert.strictEqual(h.mode, 'lan_host');
        assert.strictEqual(h.read_only_canon, true);
        assert.strictEqual(h.events_emitted, 100);
        assert.ok(h.dead_clients_pruned >= 2, `Expected >=2 dead clients pruned, got ${h.dead_clients_pruned}`);

        // Clean teardown of surviving clients before closing host
        for (const c of wsClients) await c.close();
        sseAliveReq.destroy();
        await sseAliveClosed;

        for (const c of wsClients) {
          for (const err of c.errors) {
            assert.ok(EXPECTED_DROP_CODES.has(err.code ?? ''), `Unexpected WS error: ${err.code}`);
          }
        }
        for (const err of sseErrors) {
          assert.ok(EXPECTED_DROP_CODES.has(err.code ?? ''), `Unexpected SSE error: ${err.code}`);
        }
      } finally {
        for (const c of wsClients) await c.close();
        if (sseDeadReq && !sseDeadReq.destroyed) sseDeadReq.destroy();
        if (sseAliveReq && !sseAliveReq.destroyed) sseAliveReq.destroy();
        await host.close();
      }

      assert.deepStrictEqual(await hashCoreFiles(dir), before);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
