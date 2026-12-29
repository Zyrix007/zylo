import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { FileSystemPcmStore, type FsAdapter, type PcmStore } from 'zylo-core';
import {
  DEFAULT_API_MAX_TOKENS,
  DEFAULT_API_TIMEOUT_MS,
  DEFAULT_LOCAL_TIMEOUT_MS,
  FORBIDDEN_LOCAL_THINKING_PARAMS,
  ReadTimePipelineScheduler,
  SingleLaneInferenceMutex,
  auditAsyncFsAdapter,
  auditAsyncPcmStore,
  buildDefaultHabit7Pacing,
  buildDefaultProfile,
  buildOfmSessionId,
  classifyInternRoute,
  composeTurnSystemContext,
  createAsyncIpcPcmStoreAdapter,
  createNodeFsAdapter,
  executeRoutedTurn,
  filterVectorHitsByProviderTier,
  importAutoJsonTextPure,
  importCardJsonTextPure,
  importLorebookJsonTextPure,
  importPerchanceTextPure,
  initWorld,
  isOfmGatewayUrl,
  openIndexedDbVectorStore,
  openLocalVectorStore,
  openMemoryVectorStore,
  openOpfsVectorStore,
  parseCharacterProfilesJson,
  parseSuggestionBoxJson,
  runBridgeTurn,
  runOnDeviceSoak,
  runPlayTurn,
  saveProfile,
  sha256HexPure,
  stripInlineThinking,
  stripThinkingControlParams,
  type IdbDatabaseLike,
  type IdbFactoryLike,
  type IdbObjectStoreLike,
  type IdbOpenRequestLike,
  type IdbRequestLike,
  type IdbTransactionLike,
  type OpfsDirectoryHandleLike,
} from '../dist/index.js';

const execFileAsync = promisify(execFile);
const REPO_ROOT = process.cwd();
const CLI_ENTRY = path.join(REPO_ROOT, 'zylo-dev', 'dist', 'cli.js');
const AUDIT_SCRIPT = path.join(REPO_ROOT, 'zylo-dev', 'scripts', 'audit-core-node-imports.mjs');

const PRAISE_WORDS = [
  'awesome',
  'congrats',
  'congratulations',
  'great job',
  'welcome back',
  'hooray',
  'bravo',
  'amazing',
  'well done',
  'nice job',
  'fantastic',
] as const;

function assertObserverTone(messages: readonly string[]): void {
  for (const text of messages) {
    assert.strictEqual(text.includes('!'), false, `Observer message must not contain "!": ${text}`);
    const lower = text.toLowerCase();
    for (const banned of PRAISE_WORDS) {
      assert.strictEqual(lower.includes(banned), false, `Observer message contains praise "${banned}": ${text}`);
    }
  }
}

function createInMemoryFsAdapter(initial: Record<string, string> = {}): FsAdapter {
  const files = new Map<string, string>(Object.entries(initial));
  const dirs = new Set<string>(['']);
  return {
    async readFileUtf8(relPath) {
      return files.get(relPath) ?? null;
    },
    async writeFileAtomicUtf8(relPath, content) {
      files.set(relPath, content);
    },
    async appendFileUtf8(relPath, content) {
      files.set(relPath, (files.get(relPath) ?? '') + content);
    },
    async createFileExclusiveUtf8(relPath, content) {
      if (files.has(relPath)) {
        const err = new Error('EEXIST') as Error & { code: string };
        err.code = 'EEXIST';
        throw err;
      }
      files.set(relPath, content);
    },
    async deleteFile(relPath) {
      return files.delete(relPath);
    },
    async listFiles(relDir) {
      const prefix = relDir ? `${relDir}/` : '';
      const out: string[] = [];
      for (const k of files.keys()) {
        if (k.startsWith(prefix)) {
          const rest = k.slice(prefix.length);
          if (!rest.includes('/')) out.push(rest);
        }
      }
      return out.sort();
    },
    async ensureDir(relDir) {
      dirs.add(relDir);
    },
  };
}

function createFakeOpfsDirectory(): OpfsDirectoryHandleLike {
  const files = new Map<string, string>();
  return {
    async getFileHandle(name) {
      if (!files.has(name)) files.set(name, '');
      return {
        async getFile() {
          return {
            async text() {
              return files.get(name) ?? '';
            },
          };
        },
        async createWritable() {
          let buf = '';
          return {
            async write(data) {
              buf += data;
            },
            async close() {
              files.set(name, buf);
            },
          };
        },
      };
    },
  };
}

function createFakeIndexedDbFactory(): IdbFactoryLike {
  const dbs = new Map<string, Map<string, Map<string, unknown>>>();
  return {
    open(name) {
      const req: IdbOpenRequestLike = {
        result: null as unknown as IdbDatabaseLike,
        error: null,
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null,
      };
      queueMicrotask(() => {
        let stores = dbs.get(name);
        const isNew = !stores;
        if (!stores) {
          stores = new Map();
          dbs.set(name, stores);
        }
        const db: IdbDatabaseLike = {
          objectStoreNames: {
            contains: (s) => stores!.has(s),
          },
          createObjectStore(s) {
            if (!stores!.has(s)) stores!.set(s, new Map());
            return makeStore(stores!.get(s)!);
          },
          transaction(storeName) {
            const nameStr = Array.isArray(storeName) ? storeName[0]! : storeName;
            const map = stores!.get(nameStr) ?? new Map();
            stores!.set(nameStr, map);
            const tx: IdbTransactionLike = {
              objectStore: () => makeStore(map, tx),
              oncomplete: null,
              onerror: null,
              onabort: null,
              error: null,
            };
            queueMicrotask(() => tx.oncomplete?.({}));
            return tx;
          },
          close() {
            // noop
          },
        };
        req.result = db;
        if (isNew) req.onupgradeneeded?.({});
        req.onsuccess?.({});
      });
      return req;
    },
  };

  function makeStore(map: Map<string, unknown>, _tx?: IdbTransactionLike): IdbObjectStoreLike {
    const makeReq = <T>(fn: () => T): IdbRequestLike<T> => {
      const r: IdbRequestLike<T> = {
        result: undefined as unknown as T,
        error: null,
        onsuccess: null,
        onerror: null,
      };
      queueMicrotask(() => {
        r.result = fn();
        r.onsuccess?.({});
      });
      return r;
    };
    return {
      put(value) {
        const rec = value as { id: string };
        return makeReq(() => {
          map.set(rec.id, structuredClone(rec));
          return rec.id;
        });
      },
      getAll() {
        return makeReq(() => [...map.values()].map((v) => structuredClone(v)));
      },
      count() {
        return makeReq(() => map.size);
      },
    };
  }
}

async function sha256File(filePath: string): Promise<string> {
  return createHash('sha256').update(await fs.readFile(filePath)).digest('hex');
}

describe('M0 ac_1: Local-First Routing, <think> Stripping, OFM, T6 Timeouts & HTTP 429', () => {
  it('routes L1/L2/L3(prose)/L4/L5 local-first and reserves API for >4k overflow, heavy reasoning, or local unavailable', () => {
    const prof = buildDefaultProfile('m0-local-first', {
      apiBaseUrl: 'http://127.0.0.1:18900/v1',
      apiModel: 'anthropic/claude-sonnet-4',
      apiKeyEnv: 'TEST_KEY',
    });
    assert.strictEqual(prof.local.timeout_ms, DEFAULT_LOCAL_TIMEOUT_MS);
    assert.ok(prof.local.timeout_ms >= 90_000);
    assert.strictEqual(prof.api.timeout_ms, DEFAULT_API_TIMEOUT_MS);
    assert.ok(prof.api.timeout_ms >= 120_000, 'T6: API timeout must exceed 60-70s silent thinking');
    assert.strictEqual(prof.api.max_tokens, DEFAULT_API_MAX_TOKENS);
    assert.ok((prof.api.max_tokens ?? 0) > 16_384, 'OFM must support >16K max_tokens');
    assert.strictEqual(isOfmGatewayUrl('http://127.0.0.1:18900/v1'), true);
    assert.strictEqual(isOfmGatewayUrl('http://127.0.0.1:18899/v1'), true);
    assert.strictEqual(isOfmGatewayUrl('https://api.openai.com/v1'), false);

    // L1, L2, L3, L4, L5, prose, canon_l4, canon_l5 all route local by default.
    for (const [task, ladder] of [
      ['formatting', 'L1'],
      ['drift_l2', 'L2'],
      ['story_turn', 'L3'],
      ['prose', 'L3'],
      ['canon_l4', 'L4'],
      ['canon_l5', 'L5'],
    ] as const) {
      const r = classifyInternRoute(prof, { task, ladder, apiKeyPresent: true });
      assert.strictEqual(r.target, 'local', `Expected ${task}/${ladder} -> local, got ${r.target}`);
      assert.strictEqual(r.provider_tier, 'permissive');
    }

    // >4k context overflow escalates to API/combo.
    const overflow = classifyInternRoute(prof, {
      task: 'story_turn',
      ladder: 'L3',
      contextTokens: 4500,
      apiKeyPresent: true,
    });
    assert.strictEqual(overflow.primary, 'api');
    assert.strictEqual(overflow.escalated_reason, 'context_overflow');

    // Explicit heavyReasoning escalates.
    const heavy = classifyInternRoute(prof, {
      task: 'story_turn',
      ladder: 'L5',
      heavyReasoning: true,
      apiKeyPresent: true,
    });
    assert.strictEqual(heavy.primary, 'api');
    assert.strictEqual(heavy.escalated_reason, 'heavy_reasoning');

    // Local unavailable escalates to API.
    const noLocal = classifyInternRoute(prof, {
      task: 'story_turn',
      ladder: 'L4',
      localAvailable: false,
      apiKeyPresent: true,
    });
    assert.strictEqual(noLocal.target, 'api');
    assert.strictEqual(noLocal.escalated_reason, 'local_unavailable');

    // Air-gap blocks API even on overflow + heavy reasoning.
    const airGapped = classifyInternRoute(prof, {
      task: 'deep_reasoning',
      ladder: 'L5',
      contextTokens: 12000,
      heavyReasoning: true,
      forceAirGap: true,
      apiKeyPresent: true,
    });
    assert.strictEqual(airGapped.target, 'local');
    assert.strictEqual(airGapped.air_gap_active, true);
  });

  it('strips inline <think> blocks adversarially before canon validation and never sends thinking toggle params to OlliteRT', async () => {
    const nested = stripInlineThinking(
      'Before <think>outer <THINK>inner laser gun</think> still hidden</think> After <thinker>kept</thinker>.',
    );
    assert.strictEqual(nested.text, 'Before After <thinker>kept</thinker>.');
    assert.strictEqual(nested.strippedCount, 1);
    assert.strictEqual(nested.unclosedStripped, false);

    const unclosed = stripInlineThinking('Visible prose.<think>cut off mid-thought laser gun');
    assert.strictEqual(unclosed.text, 'Visible prose.');
    assert.strictEqual(unclosed.unclosedStripped, true);

    const orphan = stripInlineThinking('Line one </think> line two');
    assert.strictEqual(orphan.text, 'Line one line two');
    assert.strictEqual(orphan.strippedCount, 1);

    // Strip all forbidden thinking toggle params.
    const polluted: Record<string, unknown> = { model: 'gemma-4-e4b-it', messages: [] };
    for (const k of FORBIDDEN_LOCAL_THINKING_PARAMS) polluted[k] = true;
    const sanitized = stripThinkingControlParams(polluted);
    for (const k of FORBIDDEN_LOCAL_THINKING_PARAMS) {
      assert.strictEqual(k in sanitized, false, `Forbidden param "${k}" leaked`);
    }

    // End-to-end canon check: laser gun inside <think> MUST NOT trigger violation,
    // laser gun outside <think> MUST still trigger violation, and outbound OlliteRT
    // body MUST contain zero thinking params.
    const world = await fs.mkdtemp(path.join(os.tmpdir(), 'zylo-m0-think-'));
    const profDir = await fs.mkdtemp(path.join(os.tmpdir(), 'zylo-m0-think-p-'));
    try {
      await initWorld({ dir: world, preset: 'immersive_world', gravity: 'deep_immersive', title: 'London 1897' });
      const prof = buildDefaultProfile('ollitert', { localBaseUrl: 'http://127.0.0.1:8000/v1', model: 'gemma-4-e4b-it' });
      await saveProfile({ ...prof, api: { ...prof.api, enabled: false } }, { profilesDir: profDir, worldDir: world });

      const seenBodies: Record<string, unknown>[] = [];
      const res = await runPlayTurn({
        dir: world,
        profileName: 'ollitert',
        profilesDir: profDir,
        ladder: 'L5',
        prompt: 'Enter the fog.',
        fetchFn: async (_url, init) => {
          seenBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
          return new Response(
            JSON.stringify({
              choices: [{
                message: {
                  content: '<think>Do not write laser gun here.</think>The gas lamp flickers along the damp brick wall.',
                },
              }],
              usage: { total_tokens: 18 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        },
      });
      assert.strictEqual(res.ok, true);
      assert.strictEqual(res.canon_violations_rejected, 0);
      assert.strictEqual(res.intern.thinking_blocks_stripped, 1);
      assert.strictEqual(res.intern.text.includes('<think>'), false);
      assert.ok(res.intern.text.includes('gas lamp flickers'));
      assertObserverTone(res.system.messages);
      for (const k of FORBIDDEN_LOCAL_THINKING_PARAMS) {
        assert.strictEqual(k in seenBodies[0]!, false);
      }

      // Violation outside <think> is still caught and rejected on L5.
      const rejected = await runPlayTurn({
        dir: world,
        profileName: 'ollitert',
        profilesDir: profDir,
        ladder: 'L5',
        maxCanonAttempts: 1,
        prompt: 'Draw a weapon.',
        fetchFn: async () =>
          new Response(
            JSON.stringify({
              choices: [{
                message: { content: '<think>Safe thought.</think>You draw a laser gun.' },
              }],
              usage: { total_tokens: 12 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
      });
      assert.strictEqual(rejected.canon_violations_rejected, 1);
      assert.strictEqual(rejected.action_reverted, true);
      assert.strictEqual(rejected.intern.text, '');
      assertObserverTone(rejected.system.messages);
    } finally {
      await fs.rm(world, { recursive: true, force: true });
      await fs.rm(profDir, { recursive: true, force: true });
    }
  });

  it('preserves OFM gateway headers, combo:<name> models, >16K max_tokens, and HTTP 429 Observer backoff without retry storms', async () => {
    const prof = buildDefaultProfile('ofm-test', {
      apiBaseUrl: 'http://127.0.0.1:18900/v1',
      apiModel: 'combo:writer-plus-reasoner',
      apiKeyEnv: null,
      apiMaxTokens: 24_576,
    });
    const route = classifyInternRoute(
      { ...prof, api: { ...prof.api, enabled: true, ofm_gateway: true, max_rate_limit_retries: 1 } },
      { task: 'deep_reasoning', ladder: 'L5', apiKeyPresent: false },
    );
    assert.strictEqual(route.primary, 'api');

    let calls = 0;
    const seenHeaders: Array<Record<string, string>> = [];
    const seenPayloads: Array<Record<string, unknown>> = [];
    const sleepLog: number[] = [];

    const out = await executeRoutedTurn({
      profile: {
        ...prof,
        routing: { ...prof.routing, mode: 'api_only', degrade_to_local: false },
        api: { ...prof.api, enabled: true, ofm_gateway: true, max_rate_limit_retries: 1 },
      },
      route: { ...route, target: 'api', secondary: 'none' },
      systemContext: 'Observe.',
      userPrompt: 'Continue.',
      vectorHits: [],
      worldId: 'bmap_dracula_v1',
      maxBackoffMs: 50,
      sleepFn: async (ms) => {
        sleepLog.push(ms);
      },
      fetchFn: async (_url, init) => {
        calls += 1;
        seenHeaders.push((init?.headers ?? {}) as Record<string, string>);
        seenPayloads.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        if (calls === 1) {
          return new Response(JSON.stringify({ error: 'rate limit' }), {
            status: 429,
            headers: { 'Retry-After': '0.02' },
          });
        }
        return new Response(
          JSON.stringify({ choices: [{ message: { content: 'OFM recovered.' } }], usage: { total_tokens: 10 } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });

    assert.strictEqual(calls, 2, 'Expected 1 initial + 1 bounded retry (no retry storm)');
    assert.strictEqual(sleepLog.length, 1);
    assert.strictEqual(out.intern.ok, true);
    assert.strictEqual(out.intern.rate_limit_429_count, 1);
    assert.strictEqual(out.intern.ofm_session_id, buildOfmSessionId('bmap_dracula_v1'));
    assert.strictEqual(seenHeaders[0]!['X-Session-Id'], buildOfmSessionId('bmap_dracula_v1'));
    assert.strictEqual(seenPayloads[0]!['model'], 'combo:writer-plus-reasoner');
    assert.strictEqual(seenPayloads[0]!['max_tokens'], 24_576);
    assertObserverTone(out.system.messages);

    // Exhausted 429 stops after max_rate_limit_retries and degrades to local cleanly.
    let stormCalls = 0;
    const degraded = await executeRoutedTurn({
      profile: {
        ...prof,
        routing: { ...prof.routing, mode: 'combo', degrade_to_local: true },
        api: { ...prof.api, enabled: true, ofm_gateway: true, max_rate_limit_retries: 1 },
      },
      route: { ...route, target: 'api', secondary: 'none' },
      systemContext: 'Observe.',
      userPrompt: 'Continue.',
      vectorHits: [],
      worldId: 'bmap_dracula_v1',
      maxBackoffMs: 20,
      sleepFn: async () => undefined,
      fetchFn: async (url) => {
        if (String(url).includes('18900')) {
          stormCalls += 1;
          return new Response('Too Many Requests', { status: 429 });
        }
        return new Response(
          JSON.stringify({ choices: [{ message: { content: 'Local fallback response.' } }], usage: { total_tokens: 7 } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });
    assert.strictEqual(stormCalls, 2);
    assert.strictEqual(degraded.intern.ok, true);
    assert.strictEqual(degraded.intern.role, 'local');
    assert.strictEqual(degraded.intern.degraded_to_local, true);
    assert.ok(degraded.system.messages.some((m) => m.includes('HTTP 429')));
    assertObserverTone(degraded.system.messages);
  });

  it('enforces mem_7a07ef93 Dual-Projection filtering by provider_tier', () => {
    const hits = [
      {
        id: 'm_dual',
        text: 'Raw explicit physical scene detail',
        score: 0.91,
        created_at: '2026-12-29T00:00:00Z',
        metadata: {
          mature: true,
          full_detail: 'Full explicit intimacy continuity details.',
          clinical_summary: 'Relationship trust deepened; shared promise established.',
        },
      },
      {
        id: 'm_perm_only',
        text: 'Unabstracted explicit log entry',
        score: 0.85,
        created_at: '2026-12-29T00:00:00Z',
        metadata: {
          mature: true,
          projection_tier: 'permissive_only',
        },
      },
      {
        id: 'm_plain',
        text: 'The archive key hangs by the hearth.',
        score: 0.72,
        created_at: '2026-12-29T00:00:00Z',
        metadata: { source: 'base_map' },
      },
    ];

    const perm = filterVectorHitsByProviderTier(hits, 'permissive');
    assert.strictEqual(perm.hits.length, 3);
    assert.strictEqual(perm.hits[0]!.text, 'Full explicit intimacy continuity details.');
    assert.strictEqual(perm.withheldHitIds.length, 0);

    for (const tier of ['standard', 'strict'] as const) {
      const strict = filterVectorHitsByProviderTier(hits, tier);
      assert.strictEqual(strict.hits.length, 2);
      assert.deepStrictEqual(strict.withheldHitIds, ['m_perm_only']);
      assert.deepStrictEqual(strict.clinicalProjectedIds, ['m_dual']);
      assert.strictEqual(strict.hits[0]!.text, 'Relationship trust deepened; shared promise established.');
      assert.strictEqual('full_detail' in strict.hits[0]!.metadata, false);
    }
  });
});

describe('M0 ac_2: CI node: Audit, Crypto Shim, Async PcmStore, Pure-TS VectorStore Parity & Clean-Room Bridge', () => {
  it('passes CI node: bundle-graph audit across zylo-core and shared Bridge, and catches synthetic violations', async () => {
    const res = await execFileAsync(process.execPath, [AUDIT_SCRIPT, '--json'], { cwd: REPO_ROOT });
    const parsed = JSON.parse(res.stdout) as { ok: boolean; total_violations: number; graphs: Array<{ graph: string; files_audited: number; violations: unknown[] }> };
    assert.strictEqual(parsed.ok, true);
    assert.strictEqual(parsed.total_violations, 0);
    for (const g of parsed.graphs) {
      assert.ok(g.files_audited > 0, `Expected files audited for ${g.graph}`);
      assert.strictEqual(g.violations.length, 0);
    }

    // Negative test: synthetic node:crypto import MUST fail audit with exit code 1.
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'zylo-audit-neg-'));
    try {
      await fs.mkdir(path.join(tmp, 'src'), { recursive: true });
      await fs.writeFile(path.join(tmp, 'src', 'index.ts'), "import { createHash } from 'node:crypto';\nexport const h = createHash;\n", 'utf8');
      await assert.rejects(
        () => execFileAsync(process.execPath, [AUDIT_SCRIPT, '--root', tmp, '--json']),
        (err: unknown) => {
          const e = err as { code?: number; stdout?: string };
          assert.strictEqual(e.code, 1);
          const out = JSON.parse(e.stdout ?? '{}') as { ok: boolean; total_violations: number };
          assert.strictEqual(out.ok, false);
          assert.ok(out.total_violations >= 1);
          return true;
        },
      );
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  it('matches node:crypto SHA-256 vectors in pure-TS crypto-shim.ts', () => {
    const cases: Array<string | Uint8Array> = [
      '',
      'abc',
      'a'.repeat(55),
      'a'.repeat(56),
      'a'.repeat(64),
      'Dracula 1897 — 吸血鬼 — 🔒',
      randomBytes(100_000),
    ];
    for (const c of cases) {
      const expected = createHash('sha256').update(c).digest('hex');
      assert.strictEqual(sha256HexPure(c), expected);
    }
  });

  it('verifies full async PcmStore & FsAdapter compatibility for Tauri IPC (qwen_rev_1b)', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'zylo-m0-async-'));
    try {
      const adapter = createNodeFsAdapter(dir);
      const fsAudit = await auditAsyncFsAdapter(adapter);
      assert.strictEqual(fsAudit.ok, true);
      assert.deepStrictEqual(fsAudit.sync_violations, []);

      const store = new FileSystemPcmStore({ fs: adapter });
      await store.initLayout();
      const pcmAudit = await auditAsyncPcmStore(store);
      assert.strictEqual(pcmAudit.ok, true);
      assert.deepStrictEqual(pcmAudit.sync_violations, []);

      const ipcAdapter = createAsyncIpcPcmStoreAdapter(async <T>(cmd: string): Promise<T> => {
        if (cmd.includes('list') || cmd.includes('search')) return [] as unknown as T;
        return { entity: { id: 'm1', version: 1 }, receipt: {}, idempotent_replay: false } as unknown as T;
      });
      const ipcAudit = await auditAsyncPcmStore(ipcAdapter);
      assert.strictEqual(ipcAudit.ok, true);

      // Negative test: sync method caught.
      const brokenSync = {
        ...ipcAdapter,
        listDecisions: () => [] as never,
      } as unknown as PcmStore;
      const badAudit = await auditAsyncPcmStore(brokenSync);
      assert.strictEqual(badAudit.ok, false);
      assert.deepStrictEqual(badAudit.sync_violations, ['listDecisions']);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('maintains exact cosine ranking parity across sqlite, json, memory, OPFS, and IndexedDB VectorStores (qwen_rev_4)', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'zylo-m0-vecpar-'));
    const docs = [
      { id: 'doc_lantern', text: 'Blue brass lantern unlocked the subterranean archive vault' },
      { id: 'doc_dagger', text: 'Silver blade wrapped in crimson silk near the chapel altar' },
      { id: 'doc_harbor', text: 'Foggy salt warehouse pier four smuggler skiff docked at dusk' },
      { id: 'doc_tie_a', text: 'Identical echo stone marker' },
      { id: 'doc_tie_b', text: 'Identical echo stone marker' },
      { id: 'doc_diary', text: 'Leather travel journal dated May third inside Transylvania carriage' },
    ];
    try {
      const stores = [
        await openLocalVectorStore({ dbPath: path.join(dir, 'v.sqlite'), backend: 'sqlite', dim: 128 }),
        await openLocalVectorStore({ dbPath: path.join(dir, 'v.json'), backend: 'json', dim: 128 }),
        await openMemoryVectorStore({ dim: 128 }),
        await openOpfsVectorStore({ directory: createFakeOpfsDirectory(), dim: 128 }),
        await openIndexedDbVectorStore({ indexedDb: createFakeIndexedDbFactory(), dim: 128 }),
      ];
      try {
        for (const s of stores) {
          await s.upsertMany(docs);
          assert.strictEqual(await s.count(), docs.length);
        }
        for (const q of ['brass lantern archive vault', 'salt warehouse pier', 'identical echo stone']) {
          const baseline = await stores[0]!.query(q, { topK: 5 });
          const basePairs = baseline.map((h) => [h.id, h.score]);
          for (let i = 1; i < stores.length; i++) {
            const other = await stores[i]!.query(q, { topK: 5 });
            assert.deepStrictEqual(
              other.map((h) => [h.id, h.score]),
              basePairs,
              `Ranking mismatch on backend=${stores[i]!.backend} for query="${q}"`,
            );
          }
        }
      } finally {
        for (const s of stores) await s.close();
      }
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('executes clean-room importers and full runBridgeTurn in memory with zero node: imports', async () => {
    const card = importCardJsonTextPure(
      JSON.stringify({
        spec: 'chara_card_v2',
        spec_version: '2.0',
        data: { name: 'Eleanor Vance', description: 'Formal archivist.', first_mes: 'Good evening.' },
      }),
      'eleanor.json',
    );
    assert.ok(card.baseMap.base_map_id.includes('eleanor'));

    const lore = importLorebookJsonTextPure(
      JSON.stringify({ entries: [{ uid: 1, key: ['coin'], content: 'Roman gold coin from 1897.' }] }),
      'lore.json',
    );
    assert.ok(Object.keys(lore.baseMap.nodes).length >= 1);

    const perch = importPerchanceTextPure('Name: Mercer\nDescription: Lighthouse keeper.', 'mercer.txt');
    assert.ok(Object.keys(perch.baseMap.nodes).length >= 1);

    const auto = importAutoJsonTextPure(
      JSON.stringify({ entries: [{ uid: 2, key: ['gate'], content: 'Iron gate.' }] }),
      'auto.json',
    );
    assert.strictEqual(auto.provenance.source_format, 'lorebook');

    const memFs = createInMemoryFsAdapter({
      'manifest.json': JSON.stringify(card.manifest),
      'base_map.json': JSON.stringify(card.baseMap),
    });
    const memVec = await openMemoryVectorStore({ dim: 128 });
    const turn = await runBridgeTurn({
      fs: memFs,
      vectorStore: memVec,
      prompt: 'Greet Eleanor.',
      dryRun: true,
    });
    assert.strictEqual(turn.ok, true);
    assert.strictEqual(turn.route.target, 'local');
    assertObserverTone(turn.system.messages);
  });
});

describe('M0 ac_3: Prompt Orchestration (Habit #7, Suggestion Box, Active-in-Scene Character Profiles)', () => {
  it('injects Habit #7 soft pacing, filtered Suggestion Box rules, and active-in-scene characters while keeping Base Map authoritative', async () => {
    const sb = parseSuggestionBoxJson(JSON.stringify({
      schema_version: '1.0.0',
      rules: [
        { id: 'r_gothic', rule: 'Use crisp sensory nouns.', enabled: true, genres: ['gothic'], priority: 90 },
        { id: 'r_scifi', rule: 'Use orbital jargon.', enabled: true, genres: ['scifi'], priority: 90 },
        { id: 'r_disabled', rule: 'Never inject this.', enabled: false },
      ],
    }));
    const chars = parseCharacterProfilesJson(JSON.stringify({
      schema_version: '1.0.0',
      characters: [
        {
          character_id: 'char_eleanor',
          name: 'Eleanor',
          voice: 'Formal, archaic phrasing',
          knowledge_known: ['knows about the coin'],
          knowledge_unknown: ['does not know about the murder'],
          imperfection_rules: ['misremembers dates', 'may lie to protect others'],
        },
        {
          character_id: 'char_butler',
          name: 'Hector',
          voice: 'Curt, clipped',
          knowledge_known: ['cellar latch'],
          knowledge_unknown: ['letter contents'],
          imperfection_rules: ['withholds rumors'],
        },
      ],
    }));

    const composed = composeTurnSystemContext({
      baseMapId: 'bmap_manor',
      stage: 'immersive_world',
      gravity: 'deep_immersive',
      ladder: 'L4',
      taskClass: 'story_turn',
      pacing: buildDefaultHabit7Pacing({ genre: 'gothic' }),
      isEpisodeBoundary: true,
      suggestionBox: sb,
      genre: 'gothic',
      characterProfiles: chars,
      activeCharacterIds: ['char_eleanor'],
    });
    assert.deepStrictEqual(composed.injectedRuleIds, ['r_gothic']);
    assert.deepStrictEqual(composed.injectedCharacterIds, ['char_eleanor']);
    assert.ok(composed.systemContext.includes('~475 words'));
    assert.ok(composed.systemContext.includes('200-1500 words'));
    assert.ok(composed.systemContext.includes('Episode boundary refresh'));
    assert.ok(composed.systemContext.includes('Eleanor'));
    assert.strictEqual(composed.systemContext.includes('Hector'), false, 'Off-screen character must NOT be injected');
    assert.strictEqual(composed.systemContext.includes('orbital jargon'), false);
    assert.strictEqual(composed.systemContext.includes('Never inject this'), false);

    // Reject raw secrets and __proto__ in Suggestion Box / Character Profiles.
    assert.throws(
      () => parseSuggestionBoxJson('{"rules":[{"id":"bad","rule":"Use sk-1234567890abcdef1234"}]}'),
      /RAW_SECRET_FORBIDDEN/,
    );
    assert.throws(
      () => parseCharacterProfilesJson('{"__proto__":{"x":1},"characters":[]}'),
      /INVALID_JSON|Forbidden/i,
    );

    // Habit #7 is a soft target, NEVER an engine rejection cap (10 words and 1700 words both accepted).
    const world = await fs.mkdtemp(path.join(os.tmpdir(), 'zylo-m0-prompt-'));
    try {
      await initWorld({ dir: world, preset: 'immersive_world', gravity: 'deep_immersive', title: 'Manor 1897' });
      await fs.mkdir(path.join(world, 'bridge'), { recursive: true });
      await fs.writeFile(
        path.join(world, 'bridge', 'suggestion_box.json'),
        JSON.stringify(sb),
        'utf8',
      );
      await fs.writeFile(
        path.join(world, 'bridge', 'character_profiles.json'),
        JSON.stringify(chars),
        'utf8',
      );
      const baseHashBefore = await sha256File(path.join(world, 'base_map.json'));

      for (const prose of ['Quiet hall.', `${'Quiet shadowed stonework along the damp manor hallway. '.repeat(220)}`]) {
        const turn = await runPlayTurn({
          dir: world,
          ladder: 'L5',
          genre: 'gothic',
          activeCharacterIds: ['char_eleanor'],
          prompt: 'Speak with Eleanor.',
          fetchFn: async () =>
            new Response(
              JSON.stringify({ choices: [{ message: { content: prose } }], usage: { total_tokens: 40 } }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            ),
        });
        assert.strictEqual(turn.ok, true);
        assert.strictEqual(turn.canon_violations_rejected, 0);
        assert.deepStrictEqual(turn.injected_rule_ids, ['r_gothic']);
        assert.deepStrictEqual(turn.injected_character_ids, ['char_eleanor']);
      }
      assert.strictEqual(await sha256File(path.join(world, 'base_map.json')), baseHashBefore);
    } finally {
      await fs.rm(world, { recursive: true, force: true });
    }
  });
});

describe('M0 ac_4: Single-Lane Mutex & Opt-In Read-Time Background Pipelining', () => {
  it('enforces maxConcurrentLocal <= 1, preempts background jobs on live turn, and skips cloud helpers under air-gap', async () => {
    const mutex = new SingleLaneInferenceMutex();

    // Preemption test: background local job starts -> live turn preempts it.
    let bgStarted!: () => void;
    const bgStartedPromise = new Promise<void>((r) => {
      bgStarted = r;
    });
    const bgPromise = mutex.runBackground(
      (signal) =>
        new Promise<string>((resolve) => {
          bgStarted();
          signal.addEventListener('abort', () => resolve('aborted'), { once: true });
        }),
    );
    await bgStartedPromise;
    // Another background job while busy MUST skip immediately.
    const skipped = await mutex.runBackground(async () => 'never');
    assert.strictEqual(skipped.status, 'skipped_busy');

    const liveRes = await mutex.runLive(async () => 'live-won');
    assert.strictEqual(liveRes, 'live-won');
    const bgRes = await bgPromise;
    assert.strictEqual(bgRes.status, 'preempted');

    // Race stress: 10 mixed live/background local jobs -> maxConcurrentLocal MUST remain 1.
    const tasks: Promise<unknown>[] = [];
    for (let i = 0; i < 6; i++) {
      tasks.push(
        mutex.runLive(async () => {
          await new Promise((r) => setTimeout(r, 8));
          return i;
        }),
      );
      tasks.push(
        mutex.runBackground(async () => {
          await new Promise((r) => setTimeout(r, 8));
          return i;
        }),
      );
    }
    await Promise.all(tasks);
    assert.strictEqual(mutex.getStats().maxConcurrentLocal, 1);
    assert.ok(mutex.getStats().preemptionsIssued >= 1);

    // Scheduler opt-in disabled by default does nothing.
    const off = new ReadTimePipelineScheduler({
      enabled: false,
      jobs: [{ id: 'j1', kind: 'vector_prefetch', usesLocalInference: false, run: async () => { throw new Error('should not run'); } }],
    });
    const offSum = await off.scheduleAfterTurn({
      worldId: 'w1',
      promptText: 'p',
      lastResponseText: 'r',
      airGapActive: false,
    });
    assert.strictEqual(offSum.enabled, false);
    assert.strictEqual(offSum.receipts.length, 0);

    // Enabled scheduler runs off-screen update + vector prefetch + ripple check, skips cloud under air-gap.
    const ran: string[] = [];
    const on = new ReadTimePipelineScheduler({
      enabled: true,
      mutex: new SingleLaneInferenceMutex(),
      jobs: [
        { id: 'offscreen', kind: 'offscreen_character_update', usesLocalInference: false, run: async () => { ran.push('offscreen'); } },
        { id: 'prefetch', kind: 'vector_prefetch', usesLocalInference: false, run: async () => { ran.push('prefetch'); } },
        { id: 'ripple', kind: 'ripple_check', usesLocalInference: false, run: async () => { ran.push('ripple'); } },
        { id: 'cloud_helper', kind: 'cloud_micro_helper', usesLocalInference: false, requiresCloud: true, run: async () => { ran.push('cloud'); } },
      ],
    });
    const onSum = await on.scheduleAfterTurn({
      worldId: 'w1',
      promptText: 'p',
      lastResponseText: 'r',
      airGapActive: true,
    });
    assert.deepStrictEqual(ran, ['offscreen', 'prefetch', 'ripple']);
    assert.strictEqual(onSum.receipts.find((r) => r.id === 'cloud_helper')?.status, 'skipped_air_gap');
    assertObserverTone(onSum.observer_messages);
  });
});

describe('M0 ac_5: Soak Runner Prep (Linux Loopback Stub Only — Honesty Boundary)', () => {
  it('runs zylo-dev soak --stub cleanly, strips <think>, rejects world-dir --report, and leaves real Android OQs open', async () => {
    const cliRes = await execFileAsync(
      process.execPath,
      [CLI_ENTRY, 'soak', '--turns', '15', '--stub', '--json'],
      { cwd: REPO_ROOT, maxBuffer: 4 * 1024 * 1024 },
    );
    const report = JSON.parse(cliRes.stdout) as {
      status: string;
      honest_status: string;
      on_device_verified: boolean;
      mode: string;
      turns_completed: number;
      turns_failed: number;
      api_calls: number;
      base_map_immutable: boolean;
      observer_violations: number;
      thinking_blocks_observed: boolean;
      thinking_blocks_stripped: number;
      environment: { timeout_ms: number; thinking_params_sent: boolean };
      open_questions: string[];
    };
    assert.strictEqual(report.status, 'PASS');
    assert.strictEqual(report.honest_status, 'LINUX_LOOPBACK_STUB_ONLY');
    assert.strictEqual(report.on_device_verified, false);
    assert.strictEqual(report.mode, 'loopback_stub');
    assert.strictEqual(report.turns_completed, 15);
    assert.strictEqual(report.turns_failed, 0);
    assert.strictEqual(report.api_calls, 0);
    assert.strictEqual(report.base_map_immutable, true);
    assert.strictEqual(report.observer_violations, 0);
    assert.strictEqual(report.thinking_blocks_observed, true);
    assert.ok(report.thinking_blocks_stripped >= 2);
    assert.strictEqual(report.environment.timeout_ms, 240_000);
    assert.strictEqual(report.environment.thinking_params_sent, false);
    assert.ok(report.open_questions.includes('oq_ac4_termux_recheck'));
    assert.ok(report.open_questions.includes('oq_crucible_termux_soak'));

    // Reject non-loopback plain HTTP endpoint.
    await assert.rejects(
      () => runOnDeviceSoak({ turns: 1, baseUrl: 'http://example.com/v1', stub: false }),
      /INSECURE_ENDPOINT/,
    );

    // Reject --report targeting inside world directory.
    const tmpWorld = await fs.mkdtemp(path.join(os.tmpdir(), 'zylo-m0-soak-dir-'));
    try {
      await initWorld({ dir: tmpWorld, preset: 'sandbox', title: 'Soak Guard' });
      await assert.rejects(
        () => runOnDeviceSoak({ dir: tmpWorld, turns: 1, stub: true, reportPath: path.join(tmpWorld, 'rep.json') }),
        /IMMUTABLE_PATH/,
      );
      await assert.rejects(
        () => runOnDeviceSoak({ dir: tmpWorld, turns: 1, stub: true, checkpointDir: path.join(tmpWorld, 'cp') }),
        /IMMUTABLE_PATH/,
      );
    } finally {
      await fs.rm(tmpWorld, { recursive: true, force: true });
    }
  });

  it('writes per-turn checkpoint.jsonl, atomic state.json, and partial IN_PROGRESS report during run (default sibling .state dir)', async () => {
    const tmpBase = await fs.mkdtemp(path.join(os.tmpdir(), 'zylo-m0-soak-cp-'));
    const reportPath = path.join(tmpBase, 'soak-report.json');
    const defaultCpDir = `${reportPath}.state`;
    let midRunChecked = false;
    let reqCount = 0;

    const server = http.createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        reqCount += 1;
        if (reqCount === 3) {
          void (async () => {
            const state = JSON.parse(await fs.readFile(path.join(defaultCpDir, 'state.json'), 'utf8')) as {
              last_completed_turn: number;
            };
            const partial = JSON.parse(await fs.readFile(reportPath, 'utf8')) as {
              status: string;
              turns_completed: number;
              last_completed_turn: number;
            };
            const lines = (await fs.readFile(path.join(defaultCpDir, 'checkpoint.jsonl'), 'utf8'))
              .trim()
              .split('\n');
            assert.strictEqual(state.last_completed_turn, 2);
            assert.strictEqual(partial.status, 'IN_PROGRESS');
            assert.strictEqual(partial.turns_completed, 2);
            assert.strictEqual(partial.last_completed_turn, 2);
            assert.strictEqual(lines.length, 2);
            midRunChecked = true;
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ choices: [{ message: { content: 'Turn 3 ok.' } }], usage: { total_tokens: 10 } }));
          })().catch((err) => {
            res.statusCode = 500;
            res.end(String(err));
          });
          return;
        }
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json');
        res.end(
          JSON.stringify({
            choices: [{ message: { content: `Turn ${reqCount} ok.` } }],
            usage: { total_tokens: 10 },
          }),
        );
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const port = (server.address() as AddressInfo).port;
    try {
      const report = await runOnDeviceSoak({
        turns: 4,
        baseUrl: `http://127.0.0.1:${port}/v1`,
        model: 'gemma-4-e4b-it',
        reportPath,
        silent: true,
        installSignalHandlers: false,
      });
      assert.strictEqual(midRunChecked, true);
      assert.strictEqual(report.status, 'PASS');
      assert.strictEqual(report.turns_completed, 4);
      assert.strictEqual(report.last_completed_turn, 4);
      assert.strictEqual(report.resumed_from_turn, null);
      assert.strictEqual(report.resume_count, 0);
      assert.strictEqual(report.checkpoint_dir, defaultCpDir);

      const finalOnDisk = JSON.parse(await fs.readFile(reportPath, 'utf8')) as { status: string; turns_completed: number };
      assert.strictEqual(finalOnDisk.status, 'PASS');
      assert.strictEqual(finalOnDisk.turns_completed, 4);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
      await fs.rm(tmpBase, { recursive: true, force: true });
    }
  });

  it('flushes on SIGTERM at turn 5, recovers from truncated trailing JSONL, resumes cleanly to turn 10 with zero duplicates, and guards mismatches', async () => {
    const tmpBase = await fs.mkdtemp(path.join(os.tmpdir(), 'zylo-m0-soak-resume-'));
    const reportPath = path.join(tmpBase, 'soak.json');
    const checkpointDir = path.join(tmpBase, 'cp-dir');
    const completedPromptTurns: number[] = [];
    let holdTurn6: (() => void) | null = null;
    let firstRun = true;

    const server = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c: Buffer) => {
        raw += c.toString('utf8');
      });
      req.on('end', () => {
        const body = JSON.parse(raw || '{}') as { messages?: Array<{ content?: string }> };
        const usr = body.messages?.[1]?.content ?? '';
        const match = usr.match(/\[Turn (\d+)\]/);
        const turnNum = match ? Number(match[1]) : -1;

        if (firstRun && turnNum === 6) {
          // Hold turn 6 open briefly so SIGTERM arrives cleanly mid-turn after turn 5 flushed.
          holdTurn6 = () => {
            res.destroy();
          };
          return;
        }
        completedPromptTurns.push(turnNum);
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json');
        res.end(
          JSON.stringify({
            choices: [{ message: { content: `Observed turn ${turnNum}.` } }],
            usage: { total_tokens: 12 },
          }),
        );
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}/v1`;

    try {
      // Phase 1: run CLI child until turn 5 completes, then send real SIGTERM while turn 6 is in flight.
      const run1 = await new Promise<{ code: number | null; stderr: string }>((resolve) => {
        const child = spawn(
          process.execPath,
          [
            CLI_ENTRY,
            'soak',
            '--turns', '10',
            '--base-url', baseUrl,
            '--model', 'gemma-4-e4b-it',
            '--report', reportPath,
            '--checkpoint-dir', checkpointDir,
            '--json',
          ],
          { cwd: REPO_ROOT, stdio: ['ignore', 'pipe', 'pipe'] },
        );
        let stderr = '';
        let sentSigterm = false;
        child.stderr.on('data', (chunk: Buffer) => {
          stderr += chunk.toString('utf8');
          if (!sentSigterm && stderr.includes('[soak] turn 5/10 ok')) {
            sentSigterm = true;
            setTimeout(() => {
              child.kill('SIGTERM');
            }, 30);
          }
        });
        child.on('close', (code) => {
          if (holdTurn6) holdTurn6();
          resolve({ code, stderr });
        });
      });

      assert.strictEqual(run1.code, 143, `Expected SIGTERM exit 143, got ${run1.code}; stderr=${run1.stderr}`);
      assert.ok(run1.stderr.includes('interrupted by SIGTERM at turn 5/10'));
      assertObserverTone(run1.stderr.trim().split('\n'));

      const partial = JSON.parse(await fs.readFile(reportPath, 'utf8')) as {
        status: string;
        turns_completed: number;
        last_completed_turn: number;
      };
      assert.strictEqual(partial.status, 'IN_PROGRESS');
      assert.strictEqual(partial.turns_completed, 5);
      assert.strictEqual(partial.last_completed_turn, 5);

      // Simulate abrupt OS kill leaving a truncated trailing line in checkpoint.jsonl.
      await fs.appendFile(path.join(checkpointDir, 'checkpoint.jsonl'), '{"turn":6,"ok":tr', 'utf8');

      // Mismatch guard: wrong --model must fail loudly.
      await assert.rejects(
        () =>
          runOnDeviceSoak({
            turns: 10,
            baseUrl,
            model: 'other-model',
            reportPath,
            checkpointDir,
            resume: true,
            silent: true,
            installSignalHandlers: false,
          }),
        /CHECKPOINT_MISMATCH/,
      );

      // Mismatch guard: --resume without persistent dir/report/checkpoint-dir fails.
      await assert.rejects(
        () => runOnDeviceSoak({ turns: 10, stub: true, resume: true, installSignalHandlers: false }),
        /INVALID_ARGS/,
      );

      // Phase 2: resume cleanly to turn 10.
      firstRun = false;
      const resumed = await execFileAsync(
        process.execPath,
        [
          CLI_ENTRY,
          'soak',
          '--turns', '10',
          '--base-url', baseUrl,
          '--model', 'gemma-4-e4b-it',
          '--report', reportPath,
          '--checkpoint-dir', checkpointDir,
          '--resume',
          '--json',
        ],
        { cwd: REPO_ROOT, maxBuffer: 4 * 1024 * 1024 },
      );

      const finalReport = JSON.parse(resumed.stdout) as {
        status: string;
        turns_requested: number;
        turns_completed: number;
        last_completed_turn: number;
        resumed_from_turn: number | null;
        resume_count: number;
        base_map_immutable: boolean;
      };
      assert.strictEqual(finalReport.status, 'PASS');
      assert.strictEqual(finalReport.turns_requested, 10);
      assert.strictEqual(finalReport.turns_completed, 10);
      assert.strictEqual(finalReport.last_completed_turn, 10);
      assert.strictEqual(finalReport.resumed_from_turn, 5);
      assert.strictEqual(finalReport.resume_count, 1);
      assert.strictEqual(finalReport.base_map_immutable, true);

      // Verify zero duplicate execution of turns 1..10.
      assert.deepStrictEqual(completedPromptTurns, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
      const jsonlLines = (await fs.readFile(path.join(checkpointDir, 'checkpoint.jsonl'), 'utf8'))
        .trim()
        .split('\n')
        .map((l) => (JSON.parse(l) as { turn: number }).turn);
      assert.deepStrictEqual(jsonlLines, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);

      // Verify Observer persona on resumed stderr progress lines (turns 6..10 only).
      const resumedLines = resumed.stderr
        .split('\n')
        .filter((l) => l.startsWith('[soak] '));
      assert.strictEqual(resumedLines.length, 5);
      assertObserverTone(resumedLines);

      // Mutating base_map.json after checkpoint must trigger BASE_MAP_MUTATED on resume.
      const baseMapPath = path.join(checkpointDir, 'world', 'base_map.json');
      await fs.appendFile(baseMapPath, '\n', 'utf8');
      await assert.rejects(
        () =>
          runOnDeviceSoak({
            turns: 10,
            baseUrl,
            model: 'gemma-4-e4b-it',
            reportPath,
            checkpointDir,
            resume: true,
            silent: true,
            installSignalHandlers: false,
          }),
        /BASE_MAP_MUTATED/,
      );
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
      await fs.rm(tmpBase, { recursive: true, force: true });
    }
  });

  it('emits Observer-voice progress lines to stderr without polluting --json stdout, and suppresses them under --silent', async () => {
    const loud = await execFileAsync(
      process.execPath,
      [CLI_ENTRY, 'soak', '--turns', '5', '--stub', '--json'],
      { cwd: REPO_ROOT, maxBuffer: 4 * 1024 * 1024 },
    );
    const parsedLoud = JSON.parse(loud.stdout) as { status: string; turns_completed: number };
    assert.strictEqual(parsedLoud.status, 'PASS');
    assert.strictEqual(parsedLoud.turns_completed, 5);
    const progressLines = loud.stderr.split('\n').filter((l) => l.startsWith('[soak] '));
    assert.strictEqual(progressLines.length, 5);
    assert.ok(progressLines[0]!.startsWith('[soak] turn 1/5 ok latency_ms='));
    assert.ok(progressLines[4]!.startsWith('[soak] turn 5/5 ok latency_ms='));
    assertObserverTone(progressLines);

    const quiet = await execFileAsync(
      process.execPath,
      [CLI_ENTRY, 'soak', '--turns', '2', '--stub', '--json', '--silent'],
      { cwd: REPO_ROOT, maxBuffer: 4 * 1024 * 1024 },
    );
    assert.strictEqual(quiet.stdout.trim().includes('\n'), false);
    const parsedQuiet = JSON.parse(quiet.stdout) as { status: string; turns_completed: number };
    assert.strictEqual(parsedQuiet.status, 'PASS');
    assert.strictEqual(parsedQuiet.turns_completed, 2);
    assert.strictEqual(quiet.stderr.includes('[soak] '), false);
  });

  it('wires custom --timeout-ms into local request timeout, aborts slow turns when exceeded, reports thinking_blocks_observed accurately, and rejects out-of-range timeouts', async () => {
    const tmpBase = await fs.mkdtemp(path.join(os.tmpdir(), 'zylo-m0-soak-timeout-'));
    const cpDir = path.join(tmpBase, 'cp');
    let delayMs = 0;
    let includeThink = false;

    const server = http.createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        const respond = () => {
          if (res.writableEnded || res.destroyed) return;
          const content = includeThink
            ? '<think>Deliberating briefly.</think>Lantern steady.'
            : 'Lantern steady.';
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ choices: [{ message: { content } }], usage: { total_tokens: 10 } }));
        };
        if (delayMs > 0) {
          setTimeout(respond, delayMs);
        } else {
          respond();
        }
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}/v1`;

    try {
      // 1. Custom --timeout-ms 180000 wired to profile & report; zero <think> -> thinking_blocks_observed: false.
      const customRes = await execFileAsync(
        process.execPath,
        [CLI_ENTRY, 'soak', '--turns', '1', '--base-url', baseUrl, '--timeout-ms', '180000', '--checkpoint-dir', cpDir, '--json', '--silent'],
        { cwd: REPO_ROOT, maxBuffer: 4 * 1024 * 1024 },
      );
      const customReport = JSON.parse(customRes.stdout) as {
        status: string;
        thinking_blocks_observed: boolean;
        thinking_blocks_stripped: number;
        environment: { timeout_ms: number };
      };
      assert.strictEqual(customReport.status, 'PASS');
      assert.strictEqual(customReport.environment.timeout_ms, 180_000);
      assert.strictEqual(customReport.thinking_blocks_observed, false);
      assert.strictEqual(customReport.thinking_blocks_stripped, 0);

      const savedProf = JSON.parse(await fs.readFile(path.join(cpDir, 'profiles', 'soak-local.json'), 'utf8')) as {
        local: { timeout_ms: number };
      };
      assert.strictEqual(savedProf.local.timeout_ms, 180_000);

      // 2. Text mode prints timeout_ms and thinking_blocks_observed when <think> is present.
      includeThink = true;
      const textRes = await execFileAsync(
        process.execPath,
        [CLI_ENTRY, 'soak', '--turns', '1', '--base-url', baseUrl, '--timeout-ms', '200000'],
        { cwd: REPO_ROOT, maxBuffer: 4 * 1024 * 1024 },
      );
      assert.ok(textRes.stdout.includes('timeout_ms: 200000'));
      assert.ok(textRes.stdout.includes('thinking_blocks_observed: true (stripped: 1)'));

      // 3. Tight timeout actually aborts a slow local turn (proves end-to-end AbortController wiring).
      includeThink = false;
      delayMs = 400;
      const timedOutReport = await runOnDeviceSoak({
        turns: 1,
        baseUrl,
        timeoutMs: 120,
        silent: true,
        installSignalHandlers: false,
      });
      assert.strictEqual(timedOutReport.status, 'FAIL');
      assert.strictEqual(timedOutReport.turns_failed, 1);
      assert.strictEqual(timedOutReport.environment.timeout_ms, 120);
      assert.strictEqual(timedOutReport.thinking_blocks_observed, false);

      // 4. Reject out-of-range timeoutMs.
      await assert.rejects(
        () => runOnDeviceSoak({ turns: 1, stub: true, timeoutMs: 50, installSignalHandlers: false }),
        /INVALID_ARGS/,
      );
      await assert.rejects(
        () => runOnDeviceSoak({ turns: 1, stub: true, timeoutMs: 300_001, installSignalHandlers: false }),
        /INVALID_ARGS/,
      );
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
      await fs.rm(tmpBase, { recursive: true, force: true });
    }
  });
});

// Keep http import used check clean: quick verification of loopback server binding on OFM port shape.
describe('M0 OFM loopback compatibility smoke check', () => {
  it('handles real HTTP loopback chat completion on a random ephemeral port with X-Session-Id header', async () => {
    let gotSessionId = '';
    const server = http.createServer((req, res) => {
      gotSessionId = String(req.headers['x-session-id'] ?? '');
      req.resume();
      req.on('end', () => {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ choices: [{ message: { content: 'Loopback OK.' } }], usage: { total_tokens: 5 } }));
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const port = (server.address() as AddressInfo).port;
    try {
      const prof = buildDefaultProfile('loop-ofm', { apiBaseUrl: `http://127.0.0.1:${port}/v1`, apiModel: 'openai/gpt-4o-mini' });
      const apiProf = { ...prof, api: { ...prof.api, enabled: true, ofm_gateway: true } };
      const r = classifyInternRoute(apiProf, { task: 'deep_reasoning', heavyReasoning: true, apiKeyPresent: true });
      const out = await executeRoutedTurn({
        profile: apiProf,
        route: { ...r, target: 'api', secondary: 'none' },
        systemContext: 'Observe.',
        userPrompt: 'Ping.',
        vectorHits: [],
        worldId: 'bmap_smoke',
      });
      assert.strictEqual(out.intern.ok, true);
      assert.strictEqual(gotSessionId, 'zylo-bmap_smoke');
      assertObserverTone(out.system.messages);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});
