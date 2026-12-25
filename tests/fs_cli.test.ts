import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { createNodeFsAdapter } from '../cli/node-fs.js';
import { HARNESS_TASK_ID, inspectWorldDir } from '../cli/harness.js';
import {
  FileSystemPcmStore,
  InMemoryPcmStore,
  PcmStoreError,
  RULESET_PRESETS,
  buildEpisodeClosePacket,
  createBaseMap,
  createCurrentReport,
  createKernelLiveCounters,
  resolveEpisodeSource,
  resolveRulesetManifest,
  type FsAdapter,
  type PcmDecisionInput,
  type PcmDecisionListParams,
  type PcmDecisionRecord,
  type PcmMemoryInput,
  type PcmMemoryRecord,
  type PcmMemorySearchParams,
} from '../src/index.js';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ZYLO_DIR = path.resolve(__dirname, '..', '..');
const CLI_ENTRY = path.join(ZYLO_DIR, 'dist-cli', 'cli', 'run.js');

async function withTempDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'zylo-ac6-'));
  try {
    await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

function makeDecisionInput(overrides: Partial<PcmDecisionInput> = {}): PcmDecisionInput {
  return {
    task_id: 'task_test',
    project_id: 'proj_test',
    state_version_observed: 1,
    objective: 'Pick scene transition',
    options: [
      { option_id: 'opt_a', description: 'Go to boutique' },
      { option_id: 'opt_b', description: 'Stay at apartment' },
    ],
    chosen_option: 'opt_a',
    evidence_refs: ['turn_1'],
    ...overrides,
  };
}

function makeMemoryInput(overrides: Partial<PcmMemoryInput> = {}): PcmMemoryInput {
  return {
    content: 'Reservation at Maren Bistro is pre-paid for 7:30 PM.',
    type: 'confirmed_fact',
    scope: 'project',
    project_id: 'proj_test',
    tags: ['reservation', 'canon'],
    confidence: 0.95,
    privacy_classification: 'internal',
    ...overrides,
  };
}

function makeBaseMap(version = 1, baseMapId = 'bmap_test') {
  return createBaseMap({
    schema_version: '1.0.0',
    base_map_id: baseMapId,
    project_id: 'proj_test',
    version,
    title: 'Test World',
    created_at: '2026-12-25T14:00:00.000Z',
    nodes: {
      node_a: {
        node_id: 'node_a',
        kind: 'location',
        target_path: 'locations.a',
        title: 'Apartment',
        structural: true,
        data: { lit: true },
      },
    },
  });
}

function makeManifest() {
  return resolveRulesetManifest(RULESET_PRESETS.immersive_world, {
    id: 'manifest_ac6_test',
    name: 'AC6 Test Manifest',
  });
}

function makeEpisodePacket(episodeId = 'ep_1', episodeNumber = 1) {
  const baseMap = makeBaseMap();
  const manifest = makeManifest();
  const report = createCurrentReport(baseMap);
  const counters = createKernelLiveCounters({
    episode_id: episodeId,
    active_scene_id: 'scene_1',
    turn_start: 1,
  });
  const ep = resolveEpisodeSource({
    episode_number: episodeNumber,
    user_candidates: [
      {
        blueprint_id: `bp_${episodeId}`,
        episode_id: episodeId,
        title: 'Episode Test',
        source_tier: 'user',
        summary: 'Summary',
        soft_beats: ['Beat 1'],
        hook_facts: ['Fact 1'],
        target_scene_ids: ['scene_1'],
        linked_base_map_node_ids: ['node_a'],
      },
    ],
  }).blueprint;
  return buildEpisodeClosePacket({
    manifest,
    baseMap,
    currentReport: report,
    counters,
    episode_blueprint: ep,
    session_id: 'sess_test',
    event_id: `evt_close_${episodeId}`,
    sequence: 1,
    timestamp: '2026-12-25T14:05:00.000Z',
    summary: 'Closed cleanly',
    artifact_id: `art_${episodeId}`,
    receipt_id: 'rcpt_test_1',
  });
}

function makeFaultyAdapter(inner: FsAdapter, failOn: { op: string; pathIncludes?: string; remaining: number }): FsAdapter {
  const maybeFail = (op: string, relPath: string) => {
    if (
      failOn.op === op &&
      failOn.remaining > 0 &&
      (!failOn.pathIncludes || relPath.includes(failOn.pathIncludes))
    ) {
      failOn.remaining -= 1;
      throw new Error(`INJECTED_FS_FAULT:${op}:${relPath}`);
    }
  };
  return {
    async readFileUtf8(relPath) {
      maybeFail('readFileUtf8', relPath);
      return inner.readFileUtf8(relPath);
    },
    async writeFileAtomicUtf8(relPath, content) {
      maybeFail('writeFileAtomicUtf8', relPath);
      return inner.writeFileAtomicUtf8(relPath, content);
    },
    async appendFileUtf8(relPath, content) {
      maybeFail('appendFileUtf8', relPath);
      return inner.appendFileUtf8(relPath, content);
    },
    async deleteFile(relPath) {
      maybeFail('deleteFile', relPath);
      return inner.deleteFile(relPath);
    },
    async createFileExclusiveUtf8(relPath, content) {
      maybeFail('createFileExclusiveUtf8', relPath);
      return inner.createFileExclusiveUtf8(relPath, content);
    },
    async listFiles(relDir) {
      maybeFail('listFiles', relDir);
      return inner.listFiles(relDir);
    },
    async ensureDir(relDir) {
      maybeFail('ensureDir', relDir);
      return inner.ensureDir(relDir);
    },
  };
}

async function runCli(args: string[]): Promise<{ stdout: string; stderr: string; code: number }> {
  try {
    const res = await execFileAsync(process.execPath, [CLI_ENTRY, ...args], { cwd: ZYLO_DIR });
    return { stdout: res.stdout, stderr: res.stderr, code: 0 };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; code?: number };
    return { stdout: e.stdout ?? '', stderr: e.stderr ?? '', code: e.code ?? 1 };
  }
}

describe('ac_6 FileSystemPcmStore parity & directory layout', () => {
  it('initializes portable directory layout and persists manifest/base_map/entities/receipts', async () => {
    await withTempDir(async (dir) => {
      const store = new FileSystemPcmStore({ fs: createNodeFsAdapter(dir) });
      await store.initLayout();
      await store.writeManifest(makeManifest());
      await store.writeBaseMap(makeBaseMap());
      await store.appendDecision(makeDecisionInput());
      await store.createMemory(makeMemoryInput());
      await store.writeEpisodePacket(makeEpisodePacket('ep_1', 1));

      const entries = (await fs.readdir(dir)).sort();
      assert.deepStrictEqual(entries, [
        '.zylo_idempotency.json',
        'base_map.json',
        'current_report',
        'episodes',
        'manifest.json',
        'memories',
        'receipts.jsonl',
      ]);

      assert.deepStrictEqual(await fs.readdir(path.join(dir, 'current_report')), ['dec_fs_1.json']);
      assert.deepStrictEqual(await fs.readdir(path.join(dir, 'memories')), ['mem_fs_1.json']);
      assert.deepStrictEqual(await fs.readdir(path.join(dir, 'episodes')), ['ep_1.json']);

      const receiptsRaw = await fs.readFile(path.join(dir, 'receipts.jsonl'), 'utf8');
      const lines = receiptsRaw.trim().split('\n');
      assert.strictEqual(lines.length, 2);
      assert.strictEqual(JSON.parse(lines[0]!).event_type, 'decision.appended');
      assert.strictEqual(JSON.parse(lines[1]!).event_type, 'memory.created');
    });
  });

  it('matches InMemoryPcmStore parity across CRUD, optimistic locking, search filters, and forgetMemory purge', async () => {
    await withTempDir(async (dir) => {
      const fsStore = new FileSystemPcmStore({ fs: createNodeFsAdapter(dir) });
      const memStore = new InMemoryPcmStore();

      const dInput = makeDecisionInput({ idempotency_key: 'idem-d-1' });
      const [dFs, dMem] = await Promise.all([
        fsStore.appendDecision(dInput),
        memStore.appendDecision(dInput),
      ]);
      assert.strictEqual(dFs.idempotent_replay, dMem.idempotent_replay);
      assert.strictEqual(dFs.entity.chosen_option, dMem.entity.chosen_option);

      // Idempotency replay with reordered object keys
      const dFsReplay = await fsStore.appendDecision({
        chosen_option: 'opt_a',
        options: [
          { description: 'Go to boutique', option_id: 'opt_a' },
          { description: 'Stay at apartment', option_id: 'opt_b' },
        ],
        objective: 'Pick scene transition',
        state_version_observed: 1,
        project_id: 'proj_test',
        task_id: 'task_test',
        evidence_refs: ['turn_1'],
        idempotency_key: 'idem-d-1',
      });
      assert.strictEqual(dFsReplay.idempotent_replay, true);
      assert.strictEqual(dFsReplay.entity.id, dFs.entity.id);

      // Mutated payload with same key -> DUPLICATE_IDEMPOTENCY_KEY
      await assert.rejects(
        () => fsStore.appendDecision(makeDecisionInput({ idempotency_key: 'idem-d-1', chosen_option: 'opt_b' })),
        (err: unknown) => err instanceof PcmStoreError && err.code === 'DUPLICATE_IDEMPOTENCY_KEY',
      );
      // Cross-op reuse -> DUPLICATE_IDEMPOTENCY_KEY
      await assert.rejects(
        () => fsStore.createMemory(makeMemoryInput({ idempotency_key: 'idem-d-1' })),
        (err: unknown) => err instanceof PcmStoreError && err.code === 'DUPLICATE_IDEMPOTENCY_KEY',
      );

      // Memory create -> update v1->v2 -> conflict -> search -> forget purge
      const m1 = await fsStore.createMemory(makeMemoryInput({ idempotency_key: 'idem-m-1' }));
      assert.strictEqual(m1.entity.version, 1);

      const m1v2 = await fsStore.updateMemory({
        id: m1.entity.id,
        expected_version: 1,
        content: 'Updated reservation note',
        tags: ['reservation', 'updated'],
        confidence: 0.99,
        idempotency_key: 'idem-m-upd',
      });
      assert.strictEqual(m1v2.entity.version, 2);

      // Stale version conflict
      await assert.rejects(
        () => fsStore.updateMemory({ id: m1.entity.id, expected_version: 1, content: 'stale' }),
        (err: unknown) => err instanceof PcmStoreError && err.code === 'VERSION_CONFLICT',
      );
      // Not found
      await assert.rejects(
        () => fsStore.updateMemory({ id: 'mem_missing', expected_version: 1, content: 'nope' }),
        (err: unknown) => err instanceof PcmStoreError && err.code === 'NOT_FOUND',
      );

      // Create second memory (expired + archived checks) and third global user memory
      const mExp = await fsStore.createMemory(
        makeMemoryInput({
          content: 'Expired fleeting clue',
          tags: ['temp'],
          expires_at: '2020-01-01T00:00:00.000Z',
        }),
      );
      const mArch = await fsStore.createMemory(
        makeMemoryInput({ content: 'Will archive', tags: ['arch'] }),
      );
      await fsStore.updateMemory({ id: mArch.entity.id, expected_version: 1, status: 'archived' });
      const mUser = await fsStore.createMemory({
        content: 'Global user writing tone preference',
        type: 'preference',
        scope: 'user',
        tags: ['tone'],
      });
      assert.strictEqual(mUser.entity.project_id, null);

      assert.strictEqual((await fsStore.searchMemories({ tag: 'updated' })).length, 1);
      assert.strictEqual((await fsStore.searchMemories({ query: 'FLEETING' })).length, 0);
      assert.strictEqual((await fsStore.searchMemories({ query: 'FLEETING', include_expired: true })).length, 1);
      assert.strictEqual((await fsStore.searchMemories({ tag: 'arch' })).length, 0);
      assert.strictEqual((await fsStore.searchMemories({ scope: 'user' })).length, 1);

      // Forget safety checks
      await assert.rejects(
        () =>
          fsStore.forgetMemory({
            id: m1.entity.id,
            confirm_permanent_delete: false as unknown as true,
            confirmation_phrase: 'PERMANENTLY_FORGET',
          }),
        (err: unknown) => err instanceof PcmStoreError && err.code === 'INVALID_INPUT',
      );
      await assert.rejects(
        () =>
          fsStore.forgetMemory({
            id: m1.entity.id,
            expected_version: 1,
            confirm_permanent_delete: true,
            confirmation_phrase: 'PERMANENTLY_FORGET',
          }),
        (err: unknown) => err instanceof PcmStoreError && err.code === 'VERSION_CONFLICT',
      );

      // Permanent forget purges file, idempotency entries, and prior memory:<id> receipts
      const forgetRes = await fsStore.forgetMemory({
        id: m1.entity.id,
        expected_version: 2,
        confirm_permanent_delete: true,
        confirmation_phrase: 'PERMANENTLY_FORGET',
        idempotency_key: 'idem-m-forget',
      });
      assert.strictEqual(forgetRes.entity.purged, true);
      assert.strictEqual((await fsStore.searchMemories({ tag: 'updated' })).length, 0);

      const receiptsAfter = await fsStore.getReceipts();
      assert.ok(
        receiptsAfter.every((r) => !Object.prototype.hasOwnProperty.call(r.state_versions, `memory:${m1.entity.id}`)),
        'prior receipts referencing forgotten memory must be purged',
      );
      assert.ok(receiptsAfter.some((r) => r.event_type === 'memory.forgotten'));

      const idemRaw = JSON.parse(await fs.readFile(path.join(dir, '.zylo_idempotency.json'), 'utf8')) as Record<
        string,
        unknown
      >;
      assert.strictEqual('idem-m-1' in idemRaw, false);
      assert.strictEqual('idem-m-upd' in idemRaw, false);
      assert.strictEqual('idem-m-forget' in idemRaw, true);

      // Idempotent replay of forgetMemory
      const forgetReplay = await fsStore.forgetMemory({
        id: m1.entity.id,
        expected_version: 2,
        confirm_permanent_delete: true,
        confirmation_phrase: 'PERMANENTLY_FORGET',
        idempotency_key: 'idem-m-forget',
      });
      assert.strictEqual(forgetReplay.idempotent_replay, true);

      // Monotonic high-water: forgetting the latest memory does not reuse its ID or receipt ID in same instance
      const mNewLatest = await fsStore.createMemory(makeMemoryInput({ content: 'Fresh latest' }));
      await fsStore.forgetMemory({
        id: mNewLatest.entity.id,
        confirm_permanent_delete: true,
        confirmation_phrase: 'PERMANENTLY_FORGET',
      });
      const mAfterForget = await fsStore.createMemory(makeMemoryInput({ content: 'After forget' }));
      assert.notStrictEqual(mAfterForget.entity.id, mNewLatest.entity.id);
      assert.notStrictEqual(mAfterForget.receipt.id, mNewLatest.receipt.id);

      // Still keep mExp untouched
      assert.strictEqual(
        (await fsStore.searchMemories({ include_expired: true })).some((m) => m.id === mExp.entity.id),
        true,
      );
    });
  });

  it('paginates >100 decisions and memories with natural numeric ordering even under constant timestamps', async () => {
    await withTempDir(async (dir) => {
      const store = new FileSystemPcmStore({
        fs: createNodeFsAdapter(dir),
        now: () => '2026-12-25T14:00:00.000Z',
      });

      for (let i = 1; i <= 125; i++) {
        await store.appendDecision(makeDecisionInput({ task_id: HARNESS_TASK_ID, objective: `obj_${i}` }));
        await store.createMemory(makeMemoryInput({ task_id: HARNESS_TASK_ID, content: `mem_${i}` }));
      }

      const dPage1 = await store.listDecisions({ task_id: HARNESS_TASK_ID, limit: 100, offset: 0 });
      const dPage2 = await store.listDecisions({ task_id: HARNESS_TASK_ID, limit: 100, offset: 100 });
      assert.strictEqual(dPage1.length, 100);
      assert.strictEqual(dPage2.length, 25);
      // Verify natural numeric ordering: dec_fs_2 precedes dec_fs_10!
      assert.strictEqual(dPage1[1]!.id, 'dec_fs_2');
      assert.strictEqual(dPage1[9]!.id, 'dec_fs_10');
      assert.strictEqual(dPage2[24]!.id, 'dec_fs_125');

      const inspected = await inspectWorldDir(dir);
      assert.strictEqual(inspected.decision_count, 125);
      assert.strictEqual(inspected.active_memory_count, 125);
    });
  });

  it('handles concurrent Promise.all writes without clobbering records, receipts, or idempotency keys', async () => {
    await withTempDir(async (dir) => {
      const store = new FileSystemPcmStore({ fs: createNodeFsAdapter(dir) });
      const ops: Promise<unknown>[] = [];
      for (let i = 0; i < 15; i++) {
        ops.push(
          store.appendDecision(makeDecisionInput({ objective: `concurrent_${i}`, idempotency_key: `cd_${i}` })),
        );
        ops.push(
          store.createMemory(makeMemoryInput({ content: `concurrent_mem_${i}`, idempotency_key: `cm_${i}` })),
        );
      }
      await Promise.all(ops);

      const decisions = await store.listDecisions({ task_id: 'task_test', limit: 100 });
      const memories = await store.searchMemories({ limit: 100 });
      const receipts = await store.getReceipts();
      assert.strictEqual(decisions.length, 15);
      assert.strictEqual(memories.length, 15);
      assert.strictEqual(receipts.length, 30);
    });
  });

  it('serializes concurrent writes across two store instances on the same rootDir without lost records or receipts', async () => {
    await withTempDir(async (dir) => {
      const storeA = new FileSystemPcmStore({ fs: createNodeFsAdapter(dir) });
      const storeB = new FileSystemPcmStore({ fs: createNodeFsAdapter(dir) });
      await Promise.all([storeA.initLayout(), storeB.initLayout()]);

      const ops: Promise<unknown>[] = [];
      for (let i = 0; i < 40; i++) {
        ops.push(
          storeA.appendDecision(
            makeDecisionInput({ task_id: 'task_concur', objective: `store_a_obj_${i}`, idempotency_key: `conc_dec_${i}` }),
          ),
        );
        ops.push(
          storeB.createMemory(
            makeMemoryInput({ task_id: 'task_concur', content: `store_b_mem_${i}`, idempotency_key: `conc_mem_${i}` }),
          ),
        );
      }
      await Promise.all(ops);

      const decisions = await storeA.listDecisions({ task_id: 'task_concur', limit: 1000 });
      const memories = await storeA.searchMemories({ task_id: 'task_concur', limit: 1000 });
      const receipts = await storeA.getReceipts();

      assert.strictEqual(decisions.length, 40, 'every concurrent decision must survive');
      assert.strictEqual(memories.length, 40, 'every concurrent memory must survive');
      assert.strictEqual(receipts.length, 80, 'one receipt per write, none lost');
      assert.strictEqual(new Set(decisions.map((d) => d.id)).size, 40, 'no duplicated decision ids');
      assert.strictEqual(new Set(memories.map((m) => m.id)).size, 40, 'no duplicated memory ids');
      assert.strictEqual(new Set(receipts.map((r) => r.id)).size, 80, 'no duplicated receipt ids');

      // A cold third instance over the same folder observes identical durable state.
      const storeC = new FileSystemPcmStore({ fs: createNodeFsAdapter(dir) });
      assert.strictEqual(
        (await storeC.listDecisions({ task_id: 'task_concur', limit: 1000 })).length,
        40,
      );
      assert.strictEqual(
        (await storeC.searchMemories({ task_id: 'task_concur', limit: 1000 })).length,
        40,
      );
      assert.strictEqual((await storeC.getReceipts()).length, 80);
    });
  });

  it('resolves a raced idempotency key across two instances to exactly one write and one replay', async () => {
    await withTempDir(async (dir) => {
      const storeA = new FileSystemPcmStore({ fs: createNodeFsAdapter(dir) });
      const storeB = new FileSystemPcmStore({ fs: createNodeFsAdapter(dir) });
      await Promise.all([storeA.initLayout(), storeB.initLayout()]);

      const sharedInput = makeDecisionInput({ task_id: 'task_idem', idempotency_key: 'idem-race-1' });
      const [resA, resB] = await Promise.all([
        storeA.appendDecision(sharedInput),
        storeB.appendDecision(sharedInput),
      ]);

      const replays = [resA.idempotent_replay, resB.idempotent_replay];
      assert.ok(replays.includes(true) && replays.includes(false), 'exactly one replay expected');
      assert.strictEqual(resA.entity.id, resB.entity.id);
      assert.strictEqual(resA.receipt.id, resB.receipt.id);
      const decisions = await storeA.listDecisions({ task_id: 'task_idem', limit: 10 });
      assert.strictEqual(decisions.length, 1, 'idempotency key must collapse to a single entity');
    });
  });

  it('reuses purged memory ids after a cold restart (documented tradeoff) while receipt ids stay monotonic', async () => {
    await withTempDir(async (dir) => {
      const store1 = new FileSystemPcmStore({ fs: createNodeFsAdapter(dir) });
      await store1.initLayout();
      const m1 = await store1.createMemory(makeMemoryInput({ content: 'to be purged' }));
      const receiptTail = (id: string) => Number(id.slice(id.lastIndexOf('_') + 1));
      const receiptBefore = receiptTail((await store1.getReceipts()).at(-1)!.id);

      await store1.forgetMemory({
        id: m1.entity.id,
        expected_version: 1,
        confirm_permanent_delete: true,
        confirmation_phrase: 'PERMANENTLY_FORGET',
      });

      // Brand-new instance over the same folder: in-memory high-water marks reset,
      // so id allocation is re-derived from on-disk files only.
      const store2 = new FileSystemPcmStore({ fs: createNodeFsAdapter(dir) });
      const m2 = await store2.createMemory(makeMemoryInput({ content: 'fresh after purge' }));

      // Documented cold-restart tradeoff: the purged id may be reused because the
      // forgotten file and idempotency entry are gone. Receipt ids, drawn from the
      // persistent receipts.jsonl, must never regress across restart.
      assert.strictEqual(m2.entity.id, m1.entity.id, 'purged id may be reused after cold restart');
      assert.ok(
        receiptTail((await store2.getReceipts()).at(-1)!.id) > receiptBefore,
        'receipt ids must stay monotonic across cold restart',
      );
    });
  });

  it('supports Base Map promotion v1->v2 while blocking same/lower versions and different base_map_id', async () => {
    await withTempDir(async (dir) => {
      const store = new FileSystemPcmStore({ fs: createNodeFsAdapter(dir) });
      await store.writeBaseMap(makeBaseMap(1, 'bmap_world'));

      await assert.rejects(
        () => store.writeBaseMap(makeBaseMap(1, 'bmap_world')),
        (err: unknown) => err instanceof PcmStoreError && err.code === 'BASE_MAP_IMMUTABLE',
      );
      await assert.rejects(
        () => store.writeBaseMap(makeBaseMap(1, 'bmap_other')),
        (err: unknown) => err instanceof PcmStoreError && err.code === 'BASE_MAP_IMMUTABLE',
      );

      // Promotion v1 -> v2 succeeds
      await store.writeBaseMap(makeBaseMap(2, 'bmap_world'));
      assert.strictEqual((await store.readBaseMap())?.version, 2);

      // Regression v2 -> v1 rejected
      await assert.rejects(
        () => store.writeBaseMap(makeBaseMap(1, 'bmap_world')),
        (err: unknown) => err instanceof PcmStoreError && err.code === 'BASE_MAP_IMMUTABLE',
      );
    });
  });

  it('supports bidirectional syncToStore and pullFromStore (including >100 records and conflict detection)', async () => {
    await withTempDir(async (dirA) => {
      await withTempDir(async (dirB) => {
        const localA = new FileSystemPcmStore({ fs: createNodeFsAdapter(dirA) });
        const cloud = new InMemoryPcmStore();
        const localB = new FileSystemPcmStore({ fs: createNodeFsAdapter(dirB) });

        for (let i = 1; i <= 105; i++) {
          await localA.appendDecision(makeDecisionInput({ task_id: 'task_sync', objective: `sync_d_${i}` }));
          await localA.createMemory(makeMemoryInput({ task_id: 'task_sync', content: `sync_m_${i}` }));
        }

        const push1 = await localA.syncToStore(cloud);
        assert.deepStrictEqual(push1, {
          decisions_synced: 105,
          decisions_replayed: 0,
          memories_synced: 105,
          memories_replayed: 0,
        });

        // Re-sync replays idempotently
        const push2 = await localA.syncToStore(cloud);
        assert.deepStrictEqual(push2, {
          decisions_synced: 0,
          decisions_replayed: 105,
          memories_synced: 0,
          memories_replayed: 105,
        });

        // Pull cloud -> localB (paginates >100)
        const pull1 = await localB.pullFromStore(cloud, { task_id: 'task_sync', project_id: 'proj_test' });
        assert.deepStrictEqual(pull1, {
          decisions_synced: 105,
          decisions_replayed: 0,
          memories_synced: 105,
          memories_replayed: 0,
        });

        // Round-trip pull back into localA recognizes existing identical entries as replayed
        const pullBack = await localA.pullFromStore(cloud, { task_id: 'task_sync', project_id: 'proj_test' });
        assert.deepStrictEqual(pullBack, {
          decisions_synced: 0,
          decisions_replayed: 105,
          memories_synced: 0,
          memories_replayed: 105,
        });

        // Divergent local memory triggers CONFLICT during pullFromStore
        const firstMem = (await localB.searchMemories({ task_id: 'task_sync', limit: 1 }))[0]!;
        await localB.updateMemory({ id: firstMem.id, expected_version: 1, content: 'diverged locally' });
        await assert.rejects(
          () => localB.pullFromStore(cloud, { task_id: 'task_sync', project_id: 'proj_test' }),
          (err: unknown) => err instanceof PcmStoreError && err.code === 'CONFLICT',
        );
      });
    });
  });
});

describe('ac_6 FileSystemPcmStore cross-store parity and sync edge cases', () => {
  function sharedTickNow() {
    let tick = 0;
    return () => new Date(Date.UTC(2026, 11, 25, 14, 0, 0) + tick * 1000).toISOString();
  }

  function stripMemoryId(m: PcmMemoryRecord) {
    const { id, ...rest } = m;
    return rest;
  }

  class FlakyPcmStore extends InMemoryPcmStore {
    private failed = false;
    override async listDecisions(params: PcmDecisionListParams): Promise<readonly PcmDecisionRecord[]> {
      if (!this.failed) {
        this.failed = true;
        throw new PcmStoreError('SOURCE_DOWN', 'remote unavailable mid-pull');
      }
      return super.listDecisions(params);
    }
  }

  it('matches InMemoryPcmStore parity on edge search filters (expired, archived, query, pagination)', async () => {
    await withTempDir(async (dir) => {
      const now = sharedTickNow();
      const fsStore = new FileSystemPcmStore({ fs: createNodeFsAdapter(dir), now });
      const memStore = new InMemoryPcmStore({ now });

      await fsStore.createMemory(makeMemoryInput({ content: 'active alpha', tags: ['alpha'] }));
      await memStore.createMemory(makeMemoryInput({ content: 'active alpha', tags: ['alpha'] }));
      await fsStore.createMemory(
        makeMemoryInput({ content: 'expired clue', tags: ['temp'], expires_at: '2020-01-01T00:00:00.000Z' }),
      );
      await memStore.createMemory(
        makeMemoryInput({ content: 'expired clue', tags: ['temp'], expires_at: '2020-01-01T00:00:00.000Z' }),
      );
      const m3fs = await fsStore.createMemory(makeMemoryInput({ content: 'to archive', tags: ['arch'] }));
      const m3mem = await memStore.createMemory(makeMemoryInput({ content: 'to archive', tags: ['arch'] }));
      await fsStore.updateMemory({ id: m3fs.entity.id, expected_version: 1, status: 'archived' });
      await memStore.updateMemory({ id: m3mem.entity.id, expected_version: 1, status: 'archived' });
      await fsStore.createMemory(makeMemoryInput({ task_id: 'task_parity', content: 'task filtered' }));
      await memStore.createMemory(makeMemoryInput({ task_id: 'task_parity', content: 'task filtered' }));

      const cases: PcmMemorySearchParams[] = [
        {},
        { include_expired: false },
        { include_expired: true },
        { tag: 'alpha' },
        { query: 'CLUE' },
        { query: 'CLUE', include_expired: true },
        { project_id: 'proj_test' },
        { task_id: 'task_parity' },
        { limit: 2, offset: 0 },
        { limit: 2, offset: 2 },
      ];
      for (const params of cases) {
        const fsRes = await fsStore.searchMemories(params);
        const memRes = await memStore.searchMemories(params);
        assert.deepStrictEqual(
          fsRes.map(stripMemoryId),
          memRes.map(stripMemoryId),
          `parity mismatch for search ${JSON.stringify(params)}`,
        );
      }
    });
  });

  it('syncToStore excludes archived memories and pullFromStore never resurrects them', async () => {
    await withTempDir(async (dirA) => {
      await withTempDir(async (dirB) => {
        const localA = new FileSystemPcmStore({ fs: createNodeFsAdapter(dirA) });
        const cloud = new InMemoryPcmStore();
        const localB = new FileSystemPcmStore({ fs: createNodeFsAdapter(dirB) });

        await localA.createMemory(makeMemoryInput({ task_id: 'task_test', content: 'kept active' }));
        const mArch = await localA.createMemory(makeMemoryInput({ task_id: 'task_test', content: 'to be archived' }));
        await localA.updateMemory({ id: mArch.entity.id, expected_version: 1, status: 'archived' });

        const push = await localA.syncToStore(cloud);
        assert.strictEqual(push.memories_synced, 1);
        assert.strictEqual((await cloud.searchMemories({})).length, 1);

        const pull = await localB.pullFromStore(cloud, { task_id: 'task_test' });
        assert.strictEqual(pull.memories_synced, 1);
        assert.strictEqual((await localB.searchMemories({ include_expired: true })).length, 1);
        assert.ok(
          !(await localB.searchMemories({ include_expired: true })).some((m) => m.id === mArch.entity.id),
          'archived memory must never be pulled',
        );
      });
    });
  });

  it('pullFromStore honors include_expired', async () => {
    await withTempDir(async (dirA) => {
      await withTempDir(async (dirB) => {
        const cloud = new FileSystemPcmStore({ fs: createNodeFsAdapter(dirA) });
        const localB = new FileSystemPcmStore({ fs: createNodeFsAdapter(dirB) });

        await cloud.createMemory(makeMemoryInput({ task_id: 'task_test', content: 'active remote' }));
        await cloud.createMemory(
          makeMemoryInput({ task_id: 'task_test', content: 'expired remote', expires_at: '2020-01-01T00:00:00.000Z' }),
        );

        const pullDefault = await localB.pullFromStore(cloud, { task_id: 'task_test' });
        assert.strictEqual(pullDefault.memories_synced, 1);
        assert.strictEqual((await localB.searchMemories({})).length, 1);

        const pullExpired = await localB.pullFromStore(cloud, { task_id: 'task_test', include_expired: true });
        assert.strictEqual(pullExpired.memories_synced, 1);
        assert.strictEqual((await localB.searchMemories({ include_expired: true })).length, 2);
      });
    });
  });

  it('pullFromStore propagates partial source failures after partial local sync', async () => {
    await withTempDir(async (_dirA) => {
      await withTempDir(async (dirB) => {
        const cloud = new FlakyPcmStore();
        for (let i = 1; i <= 150; i++) {
          await cloud.appendDecision(makeDecisionInput({ task_id: 'task_partial', objective: `partial_${i}` }));
        }
        const localB = new FileSystemPcmStore({ fs: createNodeFsAdapter(dirB) });

        await assert.rejects(
          () => localB.pullFromStore(cloud, { task_id: 'task_partial' }),
          (err: unknown) => err instanceof PcmStoreError && err.code === 'SOURCE_DOWN',
        );

        // pullFromStore collects all pages before applying anything, so a source
        // failure mid-collection leaves the local store completely untouched
        // (fail-fast; nothing to roll back). A later re-sync resumes cleanly.
        assert.strictEqual(
          (await localB.listDecisions({ task_id: 'task_partial', limit: 1000 })).length,
          0,
        );

        // Re-pull after source recovery: flaky store no longer throws, all pages succeed.
        const pullRecovered = await localB.pullFromStore(cloud, { task_id: 'task_partial' });
        assert.deepStrictEqual(pullRecovered, {
          decisions_synced: 150,
          decisions_replayed: 0,
          memories_synced: 0,
          memories_replayed: 0,
        });
        assert.strictEqual(
          (await localB.listDecisions({ task_id: 'task_partial', limit: 1000 })).length,
          150,
        );
      });
    });
  });

  it('round-trips more than 100 records between two FileSystemPcmStore instances', async () => {
    await withTempDir(async (dirA) => {
      await withTempDir(async (dirB) => {
        await withTempDir(async (dirC) => {
          const localA = new FileSystemPcmStore({ fs: createNodeFsAdapter(dirA) });
          const localB = new FileSystemPcmStore({ fs: createNodeFsAdapter(dirB) });
          const localC = new FileSystemPcmStore({ fs: createNodeFsAdapter(dirC) });

          for (let i = 1; i <= 120; i++) {
            await localA.appendDecision(makeDecisionInput({ task_id: 'task_roundtrip', objective: `rt_${i}` }));
            await localA.createMemory(makeMemoryInput({ task_id: 'task_roundtrip', content: `rt_${i}` }));
          }

          const push = await localA.syncToStore(localB);
          assert.deepStrictEqual(push, {
            decisions_synced: 120,
            decisions_replayed: 0,
            memories_synced: 120,
            memories_replayed: 0,
          });

          const pushAgain = await localA.syncToStore(localB);
          assert.deepStrictEqual(pushAgain, {
            decisions_synced: 0,
            decisions_replayed: 120,
            memories_synced: 0,
            memories_replayed: 120,
          });

          const pull = await localC.pullFromStore(localB, { task_id: 'task_roundtrip', project_id: 'proj_test' });
          assert.deepStrictEqual(pull, {
            decisions_synced: 120,
            decisions_replayed: 0,
            memories_synced: 120,
            memories_replayed: 0,
          });
          assert.strictEqual(
            (await localC.listDecisions({ task_id: 'task_roundtrip', limit: 1000 })).length,
            120,
          );
          assert.strictEqual(
            (await localC.searchMemories({ task_id: 'task_roundtrip', limit: 1000 })).length,
            120,
          );

          const pullBack = await localA.pullFromStore(localC, { task_id: 'task_roundtrip', project_id: 'proj_test' });
          assert.deepStrictEqual(pullBack, {
            decisions_synced: 0,
            decisions_replayed: 120,
            memories_synced: 0,
            memories_replayed: 120,
          });
        });
      });
    });
  });
});

describe('ac_6 Self-Red-Team: security, corruption, traversal, symlinks & fault rollback', () => {
  it('blocks prototype pollution, namespace smuggling, and invalid field types', async () => {
    await withTempDir(async (dir) => {
      const store = new FileSystemPcmStore({ fs: createNodeFsAdapter(dir) });

      for (const protoKey of ['__proto__', 'constructor', 'prototype']) {
        await assert.rejects(
          () => store.appendDecision(makeDecisionInput({ idempotency_key: protoKey })),
          (err: unknown) => err instanceof PcmStoreError && err.code === 'INVALID_INPUT',
        );
      }

      const smuggled = Object.assign(makeMemoryInput(), { namespace: 'evil' });
      await assert.rejects(
        () => store.createMemory(smuggled),
        (err: unknown) => err instanceof PcmStoreError && err.code === 'NAMESPACE_MISMATCH',
      );

      const polluted = JSON.parse('{"content":"x","type":"confirmed_fact","__proto__":{"polluted":true}}');
      await assert.rejects(() => store.createMemory(polluted));

      await assert.rejects(
        () => store.createMemory(makeMemoryInput({ tags: [123 as unknown as string] })),
        (err: unknown) => err instanceof PcmStoreError && err.code === 'INVALID_INPUT',
      );
      await assert.rejects(
        () => store.appendDecision(makeDecisionInput({ options: [{ option_id: '', description: 'x' }] })),
        (err: unknown) => err instanceof PcmStoreError && err.code === 'INVALID_INPUT',
      );
      const m = await store.createMemory(makeMemoryInput());
      await assert.rejects(
        () => store.updateMemory({ id: m.entity.id, expected_version: 1, confidence: 2.5 }),
        (err: unknown) => err instanceof PcmStoreError && err.code === 'INVALID_INPUT',
      );
      await assert.rejects(
        () => store.updateMemory({ id: m.entity.id, expected_version: 1, status: 'deleted' as 'archived' }),
        (err: unknown) => err instanceof PcmStoreError && err.code === 'INVALID_INPUT',
      );
      await assert.rejects(
        () => store.createMemory({ content: 'bad user scope', type: 'preference', scope: 'user', project_id: 'p1' }),
        (err: unknown) => err instanceof PcmStoreError && err.code === 'INVALID_INPUT',
      );
      await assert.rejects(
        () => store.listDecisions({ task_id: 't1', offset: -1 }),
        (err: unknown) => err instanceof PcmStoreError && err.code === 'INVALID_INPUT',
      );
    });
  });

  it('blocks path traversal IDs, Windows backslashes, absolute paths, and symlink escapes', async () => {
    await withTempDir(async (dir) => {
      await withTempDir(async (outside) => {
        const adapter = createNodeFsAdapter(dir);
        const store = new FileSystemPcmStore({ fs: adapter });
        await store.initLayout();

        const badIds = ['../evil', 'a/b', 'a\\b', '.hidden', 'foo..bar', 'null\0id', '__proto__', 'constructor'];
        for (const bad of badIds) {
          await assert.rejects(
            () => store.createMemory(makeMemoryInput({ id: bad })),
            (err: unknown) => err instanceof PcmStoreError && err.code === 'INVALID_INPUT',
            `Expected bad id "${bad}" to be rejected`,
          );
        }

        await assert.rejects(
          () => adapter.readFileUtf8('/etc/passwd'),
          (err: unknown) => err instanceof PcmStoreError && err.code === 'INVALID_INPUT',
        );
        await assert.rejects(
          () => adapter.readFileUtf8('..\\etc\\passwd'),
          (err: unknown) => err instanceof PcmStoreError && err.code === 'INVALID_INPUT',
        );

        // Symlink inside memories/ pointing to an external secret file
        const outsideSecret = path.join(outside, 'secret.json');
        await fs.writeFile(outsideSecret, JSON.stringify({ id: 'evil_link', content: 'secret' }), 'utf8');
        await fs.symlink(outsideSecret, path.join(dir, 'memories', 'evil_link.json'));
        await assert.rejects(
          () => adapter.readFileUtf8('memories/evil_link.json'),
          (err: unknown) => err instanceof PcmStoreError && err.code === 'INVALID_INPUT',
        );
        // Dangling symlink rejected too
        await fs.symlink(path.join(outside, 'nonexistent.json'), path.join(dir, 'memories', 'dangling.json'));
        await assert.rejects(
          () => adapter.writeFileAtomicUtf8('memories/dangling.json', '{}'),
          (err: unknown) => err instanceof PcmStoreError && err.code === 'INVALID_INPUT',
        );
        // Directory symlink escape rejected
        const linkDir = path.join(dir, 'episodes_link');
        await fs.symlink(outside, linkDir);
        await assert.rejects(
          () => adapter.readFileUtf8('episodes_link/secret.json'),
          (err: unknown) => err instanceof PcmStoreError && err.code === 'INVALID_INPUT',
        );

        // Symlinked rootDir itself should still work legitimately!
        const rootLink = path.join(outside, 'root_alias');
        await fs.symlink(dir, rootLink);
        const aliasedStore = new FileSystemPcmStore({ fs: createNodeFsAdapter(rootLink) });
        const created = await aliasedStore.createMemory(makeMemoryInput({ content: 'via aliased root' }));
        assert.strictEqual(created.entity.content, 'via aliased root');
      });
    });
  });

  it('rejects malformed JSON, mismatched IDs, renamed episode packets, and tampered packets with CORRUPT_STORE', async () => {
    await withTempDir(async (dir) => {
      const store = new FileSystemPcmStore({ fs: createNodeFsAdapter(dir) });
      await store.initLayout();

      // Corrupt manifest.json
      await fs.writeFile(path.join(dir, 'manifest.json'), '{"bad":true}', 'utf8');
      await assert.rejects(
        () => store.readManifest(),
        (err: unknown) => err instanceof PcmStoreError && err.code === 'CORRUPT_STORE',
      );

      // Corrupt base_map.json
      await fs.writeFile(path.join(dir, 'base_map.json'), '{not-json', 'utf8');
      await assert.rejects(
        () => store.readBaseMap(),
        (err: unknown) => err instanceof PcmStoreError && err.code === 'CORRUPT_STORE',
      );

      // Mismatched memory id vs filename
      await fs.writeFile(
        path.join(dir, 'memories', 'mem_a.json'),
        JSON.stringify({ id: 'mem_b', content: 'x', created_at: '2026-01-01', tags: [], status: 'active', version: 1 }),
        'utf8',
      );
      await assert.rejects(
        () => store.searchMemories({}),
        (err: unknown) => err instanceof PcmStoreError && err.code === 'CORRUPT_STORE',
      );
      await fs.unlink(path.join(dir, 'memories', 'mem_a.json'));

      // Corrupt receipts.jsonl
      await fs.writeFile(path.join(dir, 'receipts.jsonl'), '{"id":"ok"}\n{broken\n', 'utf8');
      await assert.rejects(
        () => store.getReceipts(),
        (err: unknown) => err instanceof PcmStoreError && err.code === 'CORRUPT_STORE',
      );
      await fs.writeFile(path.join(dir, 'receipts.jsonl'), '', 'utf8');

      // Corrupt .zylo_idempotency.json containing forbidden __proto__ key
      await fs.writeFile(path.join(dir, '.zylo_idempotency.json'), '{"__proto__":{}}', 'utf8');
      await assert.rejects(
        () => store.createMemory(makeMemoryInput()),
        (err: unknown) => err instanceof PcmStoreError && err.code === 'CORRUPT_STORE',
      );
      await fs.writeFile(path.join(dir, '.zylo_idempotency.json'), '{}\n', 'utf8');

      // Tampered episode packet
      const pkt = makeEpisodePacket('ep_1', 1);
      await store.writeEpisodePacket(pkt);
      const tampered = { ...pkt, summary: 'TAMPERED!' };
      await fs.writeFile(path.join(dir, 'episodes', 'ep_1.json'), JSON.stringify(tampered), 'utf8');
      await assert.rejects(
        () => store.readEpisodePacket('ep_1'),
        (err: unknown) => err instanceof PcmStoreError && err.code === 'CORRUPT_STORE',
      );

      // Valid packet renamed to wrong filename -> CORRUPT_STORE
      await fs.writeFile(path.join(dir, 'episodes', 'ep_renamed.json'), JSON.stringify(pkt), 'utf8');
      await assert.rejects(
        () => store.readEpisodePacket('ep_renamed'),
        (err: unknown) => err instanceof PcmStoreError && err.code === 'CORRUPT_STORE',
      );
    });
  });

  it('rolls back entity, receipts, and idempotency writes cleanly when FsAdapter fails mid-operation', async () => {
    await withTempDir(async (dir) => {
      const realFs = createNodeFsAdapter(dir);

      // 1. Fail receipt append on createMemory -> entity file deleted
      const store1 = new FileSystemPcmStore({
        fs: makeFaultyAdapter(realFs, { op: 'appendFileUtf8', pathIncludes: 'receipts.jsonl', remaining: 1 }),
      });
      await assert.rejects(
        () => store1.createMemory(makeMemoryInput({ idempotency_key: 'rb_1' })),
        /INJECTED_FS_FAULT/,
      );
      assert.deepStrictEqual(await fs.readdir(path.join(dir, 'memories')), []);

      // 2. Fail idempotency map write on appendDecision -> decision file & receipt rolled back
      const store2 = new FileSystemPcmStore({
        fs: makeFaultyAdapter(realFs, { op: 'writeFileAtomicUtf8', pathIncludes: '.zylo_idempotency.json', remaining: 1 }),
      });
      await assert.rejects(
        () => store2.appendDecision(makeDecisionInput({ idempotency_key: 'rb_dec_1' })),
        /INJECTED_FS_FAULT/,
      );
      assert.deepStrictEqual(await fs.readdir(path.join(dir, 'current_report')), []);
      assert.strictEqual((await store2.getReceipts()).length, 0);

      // 3. Succeed createMemory, then fail idempotency write on updateMemory -> restored to v1
      const okStore = new FileSystemPcmStore({ fs: realFs });
      const created = await okStore.createMemory(makeMemoryInput({ idempotency_key: 'ok_1' }));
      const faultUpdStore = new FileSystemPcmStore({
        fs: makeFaultyAdapter(realFs, { op: 'writeFileAtomicUtf8', pathIncludes: '.zylo_idempotency.json', remaining: 1 }),
      });
      await assert.rejects(
        () =>
          faultUpdStore.updateMemory({
            id: created.entity.id,
            expected_version: 1,
            content: 'should roll back',
            idempotency_key: 'rb_upd_1',
          }),
        /INJECTED_FS_FAULT/,
      );
      const afterUpdFail = (await okStore.searchMemories({}))[0]!;
      assert.strictEqual(afterUpdFail.version, 1);
      assert.strictEqual(afterUpdFail.content, created.entity.content);
      assert.strictEqual((await okStore.getReceipts()).length, 1);

      // 4. Fail receipt rewrite on forgetMemory -> memory file restored
      const faultForgetStore = new FileSystemPcmStore({
        fs: makeFaultyAdapter(realFs, { op: 'writeFileAtomicUtf8', pathIncludes: 'receipts.jsonl', remaining: 1 }),
      });
      await assert.rejects(
        () =>
          faultForgetStore.forgetMemory({
            id: created.entity.id,
            confirm_permanent_delete: true,
            confirmation_phrase: 'PERMANENTLY_FORGET',
          }),
        /INJECTED_FS_FAULT/,
      );
      assert.strictEqual((await okStore.searchMemories({})).length, 1);
      assert.strictEqual((await okStore.getReceipts()).length, 1);
    });
  });

  it('treats a corrupt single decision file as CORRUPT_STORE instead of silent data loss', async () => {
    await withTempDir(async (dir) => {
      const store = new FileSystemPcmStore({ fs: createNodeFsAdapter(dir) });
      await store.appendDecision(makeDecisionInput({ id: 'dec_corrupt_me' }));
      await fs.writeFile(
        path.join(dir, 'current_report', 'dec_corrupt_me.json'),
        '{not valid json',
        'utf8',
      );
      await assert.rejects(
        () => store.listDecisions({ task_id: 'task_test', limit: 10 }),
        (err: unknown) => err instanceof PcmStoreError && err.code === 'CORRUPT_STORE',
      );
    });
  });
});

describe('ac_6 CLI/JSON dry-run harness subprocess E2E & error handling', () => {
  it('runs full dry-run -> inspect -> rollback -> export lifecycle cleanly via CLI binary', async () => {
    await withTempDir(async (dir) => {
      const outExport = path.join(dir, '..', `export-${path.basename(dir)}.json`);
      try {
        const dryRes = await runCli(['--mode', 'dry-run', '--dir', dir]);
        assert.strictEqual(dryRes.code, 0, dryRes.stderr);
        const dry = JSON.parse(dryRes.stdout);
        assert.strictEqual(dry.ok, true);
        assert.strictEqual(dry.all_events_valid, true);
        assert.strictEqual(dry.strict_projection_leaked_raw, false);
        assert.strictEqual(dry.episode_close_verified, true);
        assert.strictEqual(dry.cold_restart_state_matches, true);
        assert.strictEqual(dry.rollback_divergence_count, 1);
        assert.strictEqual(dry.ttl_sweep_expired_count, 0);
        assert.strictEqual(dry.events_emitted, 7);
        assert.strictEqual(dry.receipts_count, 8);

        // inspect
        const inspectRes = await runCli(['--mode', 'inspect', '--dir', dir]);
        assert.strictEqual(inspectRes.code, 0, inspectRes.stderr);
        const inspected = JSON.parse(inspectRes.stdout);
        assert.strictEqual(inspected.manifest_stage, 'immersive_world');
        assert.strictEqual(inspected.base_map_id, 'bmap_cli_demo_v1');
        assert.strictEqual(inspected.episode_count, 1);
        assert.strictEqual(inspected.decision_count, 2);
        assert.strictEqual(inspected.active_memory_count, 2);
        assert.strictEqual(inspected.receipt_count, 8);
        assert.strictEqual(inspected.effective_state.divergence_count, 2);

        // rollback by receipt
        const rbRes = await runCli([
          '--mode',
          'rollback',
          '--dir',
          dir,
          '--receipt',
          dry.rollback_receipt_id,
        ]);
        assert.strictEqual(rbRes.code, 0, rbRes.stderr);
        const rb = JSON.parse(rbRes.stdout);
        assert.strictEqual(rb.effective_state.divergence_count, 1);

        // rollback by --up-to-index -1 (pure Base Map)
        const rbBaseRes = await runCli(['--mode', 'rollback', '--dir', dir, '--up-to-index', '-1']);
        assert.strictEqual(rbBaseRes.code, 0, rbBaseRes.stderr);
        const rbBase = JSON.parse(rbBaseRes.stdout);
        assert.strictEqual(rbBase.effective_state.divergence_count, 0);

        // export to file
        const expRes = await runCli(['--mode', 'export', '--dir', dir, '--out', outExport]);
        assert.strictEqual(expRes.code, 0, expRes.stderr);
        const expMeta = JSON.parse(expRes.stdout);
        assert.strictEqual(expMeta.ok, true);
        const snapshot = JSON.parse(await fs.readFile(outExport, 'utf8'));
        assert.strictEqual(snapshot.format, 'zylo_fs_snapshot_v1');
        assert.strictEqual(snapshot.episodes.length, 1);

        // Non-overlay receipt returns exit 1 cleanly
        const nonOvRes = await runCli([
          '--mode',
          'rollback',
          '--dir',
          dir,
          '--receipt',
          dry.save_checkpoint_receipt_id,
        ]);
        assert.strictEqual(nonOvRes.code, 1);
        assert.strictEqual(JSON.parse(nonOvRes.stderr).ok, false);
      } finally {
        await fs.rm(outExport, { force: true });
      }
    });
  });

  it('rejects malformed CLI flags, missing dirs, and invalid selectors with exit 1 JSON errors', async () => {
    await withTempDir(async (emptyDir) => {
      const cases = [
        [],
        ['--mode', 'dry-run'],
        ['--dir', '--mode', 'inspect'],
        ['--dir', emptyDir, '--unknown', 'x'],
        ['--dir', emptyDir, '--dir', emptyDir],
        ['--mode', 'bogus', '--dir', emptyDir],
        ['--mode', 'rollback', '--dir', emptyDir],
        ['--mode', 'rollback', '--dir', emptyDir, '--receipt', 'r1', '--up-to-index', '0'],
        ['--mode', 'rollback', '--dir', emptyDir, '--up-to-index', '-2'],
        ['--mode', 'rollback', '--dir', emptyDir, '--up-to-index', '1.5'],
        ['--mode', 'rollback', '--dir', emptyDir, '--up-to-index', 'abc'],
        ['--mode', 'rollback', '--dir', emptyDir, '--receipt', 'rcpt_missing'],
      ];

      for (const argv of cases) {
        const res = await runCli(argv);
        assert.strictEqual(res.code, 1, `Expected exit 1 for ${JSON.stringify(argv)}, got 0: ${res.stdout}`);
        const parsed = JSON.parse(res.stderr);
        assert.strictEqual(parsed.ok, false);
        assert.strictEqual(typeof parsed.error, 'string');
      }
    });
  });

  it('runs inspect against a symlinked --dir without escaping rootDir', async () => {
    await withTempDir(async (realDir) => {
      const dry = JSON.parse((await runCli(['--mode', 'dry-run', '--dir', realDir])).stdout);
      assert.strictEqual(dry.ok, true);

      const linkDir = path.join(os.tmpdir(), `zylo-ac6-link-${randomBytes(8).toString('hex')}`);
      await fs.symlink(realDir, linkDir);
      try {
        const res = await runCli(['--mode', 'inspect', '--dir', linkDir]);
        assert.strictEqual(res.code, 0, res.stderr);
        const inspected = JSON.parse(res.stdout);
        assert.strictEqual(inspected.episode_count, 1);
        assert.strictEqual(inspected.receipt_count, 8);
      } finally {
        await fs.rm(linkDir, { recursive: true, force: true });
      }
    });
  });

  it('inspect paginates worlds with more than 100 records via the CLI', async () => {
    await withTempDir(async (dir) => {
      const store = new FileSystemPcmStore({ fs: createNodeFsAdapter(dir) });
      for (let i = 1; i <= 150; i++) {
        await store.appendDecision(makeDecisionInput({ task_id: HARNESS_TASK_ID, objective: `inspect_${i}` }));
        await store.createMemory(makeMemoryInput({ task_id: HARNESS_TASK_ID, content: `inspect_mem_${i}` }));
      }
      const res = await runCli(['--mode', 'inspect', '--dir', dir]);
      assert.strictEqual(res.code, 0, res.stderr);
      const inspected = JSON.parse(res.stdout);
      assert.strictEqual(inspected.decision_count, 150);
      assert.strictEqual(inspected.active_memory_count, 150);
    });
  });

  it('fails with a JSON error instead of crashing when manifest.json on disk is corrupt', async () => {
    await withTempDir(async (dir) => {
      await runCli(['--mode', 'dry-run', '--dir', dir]);
      await fs.writeFile(path.join(dir, 'manifest.json'), '{not valid json', 'utf8');
      const res = await runCli(['--mode', 'inspect', '--dir', dir]);
      assert.strictEqual(res.code, 1, res.stdout);
      const parsed = JSON.parse(res.stderr);
      assert.strictEqual(parsed.ok, false);
      assert.strictEqual(typeof parsed.error, 'string');
    });
  });

  it('inspects a world written under a non-harness task_id without crashing', async () => {
    await withTempDir(async (dir) => {
      const store = new FileSystemPcmStore({ fs: createNodeFsAdapter(dir) });
      await store.initLayout();
      await store.writeManifest(makeManifest());
      await store.writeBaseMap(makeBaseMap());
      await store.appendDecision(makeDecisionInput({ task_id: 'task_foreign', id: 'dec_foreign' }));
      await store.createMemory(makeMemoryInput({ task_id: 'task_foreign', content: 'foreign memory' }));

      const res = await runCli(['--mode', 'inspect', '--dir', dir]);
      assert.strictEqual(res.code, 0, res.stderr);
      const inspected = JSON.parse(res.stdout);
      assert.strictEqual(inspected.decision_count, 0);
      assert.strictEqual(inspected.active_memory_count, 1);
    });
  });
});

describe('ac_6 core build hygiene', () => {
  it('compiled zylo/dist/ contains zero node: imports', async () => {
    const distDir = path.join(ZYLO_DIR, 'dist');
    const files: string[] = [];
    async function walk(d: string): Promise<void> {
      for (const entry of await fs.readdir(d, { withFileTypes: true })) {
        const full = path.join(d, entry.name);
        if (entry.isDirectory()) await walk(full);
        else if (entry.name.endsWith('.js')) files.push(full);
      }
    }
    await walk(distDir);
    assert.ok(files.length > 0);
    for (const file of files) {
      const content = await fs.readFile(file, 'utf8');
      assert.ok(!/from\s+['"]node:/.test(content), `${path.relative(distDir, file)} imports node:`);
    }
  });
});
