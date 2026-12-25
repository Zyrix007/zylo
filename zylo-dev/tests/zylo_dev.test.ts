import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  ZYLO_EVENT_TYPES,
  FileSystemPcmStore,
  GRAVITY_DEFAULTS,
  PcmStoreError,
  ZYLO_GRAVITIES,
  ZYLO_STAGES,
  buildEpisodeClosePacket,
  commitOverlayEntry,
  createCurrentReport,
  createKernelLiveCounters,
  resolveEpisodeSource,
} from '../../dist/index.js';
import {
  ZyloDevError,
  checkWorld,
  createNodeFsAdapter,
  createReadOnlyFsAdapter,
  initWorld,
  validateRendererConfig,
} from '../dist/index.js';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ZYLO_DEV_DIR = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(ZYLO_DEV_DIR, '..');
const ZYLO_DEV_CLI = path.join(ZYLO_DEV_DIR, 'dist', 'cli.js');
const ZYLO_HARNESS_CLI = path.join(REPO_ROOT, 'dist-cli', 'cli', 'run.js');

async function withTempDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'zylo-dev-ac1-'));
  try {
    await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

async function runDevCli(args: string[]): Promise<{ stdout: string; stderr: string; code: number }> {
  try {
    const res = await execFileAsync(process.execPath, [ZYLO_DEV_CLI, ...args], { cwd: REPO_ROOT });
    return { stdout: res.stdout, stderr: res.stderr, code: 0 };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; code?: number };
    return { stdout: e.stdout ?? '', stderr: e.stderr ?? '', code: e.code ?? 1 };
  }
}

describe('zylo-dev ac_1: init presets & gravity matrix + core compatibility', () => {
  it('scaffolds all 4 Stage presets × 3 Gravity dials passing strict check', async () => {
    for (const preset of ZYLO_STAGES) {
      for (const gravity of ZYLO_GRAVITIES) {
        await withTempDir(async (dir) => {
          const res = await initWorld({
            dir,
            preset,
            gravity,
            title: `Test ${preset} ${gravity}`,
          });
          assert.strictEqual(res.ok, true);
          assert.strictEqual(res.preset, preset);
          assert.strictEqual(res.gravity, gravity);
          assert.strictEqual(res.forced_reinit, false);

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

          const manifest = JSON.parse(await fs.readFile(path.join(dir, 'manifest.json'), 'utf8'));
          assert.strictEqual(manifest.stage, preset);
          assert.strictEqual(manifest.gravity, gravity);
          assert.strictEqual(manifest.source_and_depth.adherence, GRAVITY_DEFAULTS[gravity].adherence);

          const report = await checkWorld(dir, { strict: true });
          assert.strictEqual(report.ok, true, JSON.stringify(report.issues));
          assert.strictEqual(report.summary.error_count, 0);
          assert.strictEqual(report.summary.warning_count, 0);
          assert.strictEqual(report.manifest.valid, true);
          assert.strictEqual(report.base_map.valid, true);
          assert.ok(report.base_map.node_count >= 1);
          assert.strictEqual(report.store.rehydration_ok, true);
          assert.strictEqual(report.store.merge_ok, true);
          assert.strictEqual(report.renderer.present, false);
        });
      }
    }
  });

  it('handles emoji/non-ASCII titles with safe ASCII IDs and rejects invalid titles', async () => {
    await withTempDir(async (dir) => {
      const res = await initWorld({ dir, preset: 'sandbox', title: '🚀 !!!' });
      assert.match(res.base_map_id, /^bmap_sandbox_v1$/);
      assert.match(res.project_id, /^proj_sandbox$/);
      const report = await checkWorld(dir, { strict: true });
      assert.strictEqual(report.ok, true);

      for (const badTitle of ['', '   ', 'Line\nBreak', 'Null\0Char', 'x'.repeat(201)]) {
        await assert.rejects(
          () => initWorld({ dir: path.join(dir, 'sub'), preset: 'sandbox', title: badTitle }),
          (err: unknown) => err instanceof ZyloDevError && err.code === 'INVALID_TITLE',
        );
      }
    });
  });

  it('interoperates cleanly with zylo-core FileSystemPcmStore overlays, episodes, and dry-run harness', async () => {
    await withTempDir(async (dir) => {
      await initWorld({ dir, preset: 'immersive_world', title: 'Integration World' });
      const store = new FileSystemPcmStore({ fs: createNodeFsAdapter(dir) });
      const manifest = (await store.readManifest())!;
      const baseMap = (await store.readBaseMap())!;
      const baseReport = createCurrentReport(baseMap);

      const committed = await commitOverlayEntry({
        pcmStore: store,
        baseMap,
        report: baseReport,
        task_id: 'task_int_1',
        session_id: 'sess_int_1',
        event_id: 'evt_int_1',
        sequence: 1,
        entry: {
          entry_id: 'ov_int_1',
          canonical_key: 'events.opening_hook.outcome',
          entry_kind: 'override',
          category: 'structural',
          link: { kind: 'base_map_node', node_id: 'node_opening_event' },
          target_path: 'events.opening_hook.outcome',
          operation: 'set',
          previous_value: 'unresolved',
          new_value: 'ally_revealed',
          canon_basis: 'player_divergence',
          epistemic_status: 'confirmed_fact',
          relevance_reason: 'Opening choice changed world state',
          episode_id: 'ep_int_1',
          turn: 1,
          timestamp: '2026-12-25T18:00:00.000Z',
        },
      });

      await store.createMemory({
        content: 'Saved working note for scene handoff',
        type: 'working_note',
        scope: 'task',
        project_id: baseMap.project_id,
        task_id: 'task_int_1',
        tags: ['handoff'],
      });

      const ep = resolveEpisodeSource({
        episode_number: 1,
        user_candidates: [
          {
            blueprint_id: 'bp_int_1',
            episode_id: 'ep_int_1',
            title: 'Opening Episode',
            source_tier: 'user',
            summary: 'Intro episode',
            soft_beats: ['Hook'],
            hook_facts: ['Fact'],
            target_scene_ids: ['scene_1'],
            linked_base_map_node_ids: ['node_origin'],
          },
        ],
      }).blueprint;

      const pkt = buildEpisodeClosePacket({
        manifest,
        baseMap,
        currentReport: committed.report,
        counters: createKernelLiveCounters({ episode_id: 'ep_int_1', active_scene_id: 'scene_1', turn_start: 1 }),
        episode_blueprint: ep,
        session_id: 'sess_int_1',
        event_id: 'evt_int_close',
        sequence: 2,
        timestamp: '2026-12-25T18:05:00.000Z',
        summary: 'Closed episode cleanly',
        artifact_id: 'art_int_1',
        receipt_id: committed.receipt.id,
      });
      await store.writeEpisodePacket(pkt);

      const checked = await checkWorld(dir, { strict: true });
      assert.strictEqual(checked.ok, true, JSON.stringify(checked.issues));
      assert.strictEqual(checked.store.decisions_count, 1);
      assert.strictEqual(checked.store.active_memories_count, 1);
      assert.strictEqual(checked.store.episodes_count, 1);
      assert.strictEqual(checked.store.receipts_count, 2);
      assert.strictEqual(checked.store.rehydration_ok, true);
      assert.strictEqual(checked.store.merge_ok, true);
      assert.strictEqual(checked.store.divergence_count, 1);
    });

    // Cross-check world produced by root zylo-harness dry-run CLI
    await withTempDir(async (dryDir) => {
      await execFileAsync(process.execPath, [ZYLO_HARNESS_CLI, '--mode', 'dry-run', '--dir', dryDir], {
        cwd: REPO_ROOT,
      });
      const checked = await checkWorld(dryDir, { strict: true });
      assert.strictEqual(checked.ok, true, JSON.stringify(checked.issues));
      assert.strictEqual(checked.store.decisions_count, 2);
      assert.strictEqual(checked.store.episodes_count, 1);
      assert.strictEqual(checked.store.receipts_count, 8);
    });
  });

  it('checkWorld is strictly read-only and never modifies a partial folder', async () => {
    await withTempDir(async (dir) => {
      await initWorld({ dir, preset: 'sandbox' });
      await fs.rm(path.join(dir, 'episodes'), { recursive: true });
      const before = (await fs.readdir(dir)).sort();
      const nonStrict = await checkWorld(dir, { strict: false });
      assert.strictEqual(nonStrict.ok, true);
      assert.strictEqual(nonStrict.summary.warning_count, 1);
      const strict = await checkWorld(dir, { strict: true });
      assert.strictEqual(strict.ok, false);
      assert.strictEqual(strict.summary.error_count, 1);
      const after = (await fs.readdir(dir)).sort();
      assert.deepStrictEqual(after, before);
    });
  });
});

describe('zylo-dev ac_1 Self-Red-Team: --force safety, symlinks, corruption, locks & renderer.json', () => {
  it('guards --force against non-empty dirs, root, files, symlink targets, locks, and preserves unrelated user files', async () => {
    await withTempDir(async (dir) => {
      await withTempDir(async (outside) => {
        // Refuse filesystem root
        await assert.rejects(
          () => initWorld({ dir: path.parse(dir).root, preset: 'sandbox', force: true }),
          (err: unknown) => err instanceof ZyloDevError && err.code === 'INVALID_DIR',
        );

        // Refuse regular file path
        const regularFile = path.join(dir, 'not_a_dir');
        await fs.writeFile(regularFile, 'hi', 'utf8');
        await assert.rejects(
          () => initWorld({ dir: regularFile, preset: 'sandbox', force: true }),
          (err: unknown) => err instanceof ZyloDevError && err.code === 'NOT_A_DIRECTORY',
        );

        // Refuse symlinked target root
        const targetLink = path.join(dir, 'linked_world');
        await fs.symlink(outside, targetLink);
        await assert.rejects(
          () => initWorld({ dir: targetLink, preset: 'sandbox', force: true }),
          (err: unknown) => err instanceof ZyloDevError && err.code === 'SYMLINK_REJECTED',
        );

        // Non-empty dir without --force rejected
        const worldDir = path.join(dir, 'world');
        await initWorld({ dir: worldDir, preset: 'sandbox', title: 'First' });
        await fs.writeFile(path.join(worldDir, 'notes.txt'), 'keep me', 'utf8');
        await assert.rejects(
          () => initWorld({ dir: worldDir, preset: 'episode_mode' }),
          (err: unknown) => err instanceof ZyloDevError && err.code === 'WORLD_DIR_NOT_EMPTY',
        );

        // Refuse --force while .zylo_lock exists
        await fs.writeFile(path.join(worldDir, '.zylo_lock'), 'pid=9999', 'utf8');
        await assert.rejects(
          () => initWorld({ dir: worldDir, preset: 'episode_mode', force: true }),
          (err: unknown) => err instanceof ZyloDevError && err.code === 'STORE_LOCKED',
        );
        await fs.unlink(path.join(worldDir, '.zylo_lock'));

        // Refuse --force when manifest.json is a symlink pointing outside; external file untouched
        const extFile = path.join(outside, 'external.json');
        await fs.writeFile(extFile, '{"keep":true}', 'utf8');
        await fs.unlink(path.join(worldDir, 'manifest.json'));
        await fs.symlink(extFile, path.join(worldDir, 'manifest.json'));
        await assert.rejects(
          () => initWorld({ dir: worldDir, preset: 'episode_mode', force: true }),
          (err: unknown) => err instanceof ZyloDevError && err.code === 'SYMLINK_REJECTED',
        );
        assert.strictEqual(await fs.readFile(extFile, 'utf8'), '{"keep":true}');
        await fs.unlink(path.join(worldDir, 'manifest.json'));

        // Refuse --force when memories is a symlink to outside dir
        await fs.rmdir(path.join(worldDir, 'memories'));
        await fs.symlink(outside, path.join(worldDir, 'memories'));
        await assert.rejects(
          () => initWorld({ dir: worldDir, preset: 'episode_mode', force: true }),
          (err: unknown) => err instanceof ZyloDevError && err.code === 'SYMLINK_REJECTED',
        );
        await fs.unlink(path.join(worldDir, 'memories'));
        await fs.mkdir(path.join(worldDir, 'memories'));

        // Refuse --force when manifest.json is a directory
        await fs.mkdir(path.join(worldDir, 'manifest.json'));
        await assert.rejects(
          () => initWorld({ dir: worldDir, preset: 'episode_mode', force: true }),
          (err: unknown) => err instanceof ZyloDevError && err.code === 'INVALID_DIRECTORY',
        );
        await fs.rmdir(path.join(worldDir, 'manifest.json'));

        // Valid --force re-init replaces Zylo files while preserving unrelated notes.txt
        await fs.writeFile(path.join(worldDir, 'base_map.json'), '{broken', 'utf8');
        const reinit = await initWorld({
          dir: worldDir,
          preset: 'episode_mode',
          gravity: 'deep_immersive',
          title: 'Rebuilt',
          force: true,
        });
        assert.strictEqual(reinit.forced_reinit, true);
        assert.deepStrictEqual(reinit.preserved_entries, ['notes.txt']);
        assert.strictEqual(await fs.readFile(path.join(worldDir, 'notes.txt'), 'utf8'), 'keep me');
        const checked = await checkWorld(worldDir, { strict: true });
        assert.strictEqual(checked.ok, true, JSON.stringify(checked.issues));
      });
    });
  });

  it('detects locks, leftover temp files, symlinks, stray entries, prototype pollution, corrupt JSON, and dangling receipts', async () => {
    await withTempDir(async (dir) => {
      await withTempDir(async (outside) => {
        await initWorld({ dir, preset: 'single_character' });

        // Inject lock, root temp file, symlinked temp file, bad memory, bad decision, dangling receipt, stray file
        await fs.writeFile(path.join(dir, '.zylo_lock'), 'holder=crashed', 'utf8');
        await fs.writeFile(path.join(dir, 'manifest.json.tmp.1234'), '{}', 'utf8');
        await fs.symlink(path.join(outside, 'ghost'), path.join(dir, 'ghost.tmp.5678'));
        await fs.writeFile(path.join(dir, 'memories', 'stray.txt'), 'oops', 'utf8');
        await fs.writeFile(path.join(dir, 'memories', 'foo..bar.json'), '{}', 'utf8');
        await fs.writeFile(
          path.join(dir, 'memories', 'bad_mem.json'),
          '{"id":"wrong","content":"","type":"bogus","scope":"user","project_id":"p1","task_id":null,"privacy_classification":"secret","confidence":2,"tags":[1],"version":0,"status":"gone","created_at":"","updated_at":"","__proto__":{"x":1}}',
          'utf8',
        );
        await fs.writeFile(
          path.join(dir, 'current_report', 'bad_dec.json'),
          '{"id":"bad_dec","task_id":"t1","state_version_observed":0,"objective":"","options":[],"chosen_option":"nope","evidence_refs":"bad","created_at":""}',
          'utf8',
        );
        await fs.writeFile(
          path.join(dir, 'receipts.jsonl'),
          `${JSON.stringify({
            id: 'rcpt_dup',
            event_type: 'decision.appended',
            operation: 'decision_append',
            timestamp: '2026-12-25T00:00:00.000Z',
            outcome: 'success',
            summary: 'x',
            project_id: null,
            task_id: 't1',
            idempotency_key: null,
            state_versions: { 'decision:dec_missing': 1, 'memory:mem_missing': 1 },
          })}\n${JSON.stringify({
            id: 'rcpt_dup',
            event_type: 'memory.created',
            operation: 'memory_create',
            timestamp: '2026-12-25T00:00:00.000Z',
            outcome: 'bad_outcome',
            summary: 'y',
            project_id: null,
            task_id: null,
            idempotency_key: null,
            state_versions: {},
          })}\n{broken\n`,
          'utf8',
        );
        await fs.writeFile(path.join(dir, '.zylo_idempotency.json'), '{"__proto__":{},"k":{"bad":1}}', 'utf8');
        await fs.symlink(path.join(outside, 'nonexistent'), path.join(dir, 'episodes', 'dangling.json'));

        const report = await checkWorld(dir, { strict: false });
        assert.strictEqual(report.ok, false);
        assert.strictEqual(report.lock.lock_present, true);
        assert.deepStrictEqual(report.lock.temp_files, ['manifest.json.tmp.1234']);

        const codes = new Set(report.issues.map((i) => i.code));
        for (const expected of [
          'STORE_LOCK_PRESENT',
          'TEMP_FILE_LEFTOVER',
          'SYMLINK_DETECTED',
          'UNEXPECTED_ENTRY',
          'UNSAFE_FILENAME',
          'FORBIDDEN_KEY',
          'DUPLICATE_RECEIPT_ID',
          'CORRUPT_RECEIPT',
          'DANGLING_RECEIPT_REF',
        ]) {
          assert.ok(codes.has(expected), `Expected issue code ${expected}, got: ${[...codes].join(', ')}`);
        }
      });
    });
  });

  it('catches invalid manifest, invalid base_map, tampered/renamed episode packets, and multi-task decisions', async () => {
    await withTempDir(async (dir) => {
      await initWorld({ dir, preset: 'episode_mode' });
      const store = new FileSystemPcmStore({ fs: createNodeFsAdapter(dir) });
      const manifest = (await store.readManifest())!;
      const baseMap = (await store.readBaseMap())!;

      // Tamper + rename episode packet
      const ep = resolveEpisodeSource({
        episode_number: 1,
        user_candidates: [
          {
            blueprint_id: 'bp_1',
            episode_id: 'ep_1',
            title: 'Ep 1',
            source_tier: 'user',
            summary: 'Sum',
            soft_beats: ['B'],
            hook_facts: ['F'],
            target_scene_ids: ['s1'],
            linked_base_map_node_ids: ['node_origin'],
          },
        ],
      }).blueprint;
      const pkt = buildEpisodeClosePacket({
        manifest,
        baseMap,
        currentReport: createCurrentReport(baseMap),
        counters: createKernelLiveCounters({ episode_id: 'ep_1', active_scene_id: 's1', turn_start: 1 }),
        episode_blueprint: ep,
        session_id: 's1',
        event_id: 'e1',
        sequence: 1,
        timestamp: '2026-12-25T18:00:00.000Z',
        summary: 'Clean',
        artifact_id: 'a1',
        receipt_id: 'r1',
      });
      await fs.writeFile(path.join(dir, 'episodes', 'ep_1.json'), JSON.stringify({ ...pkt, summary: 'tampered' }), 'utf8');
      await fs.writeFile(path.join(dir, 'episodes', 'ep_renamed.json'), JSON.stringify(pkt), 'utf8');

      // Mixed task_ids in current_report/ trigger MULTIPLE_TASK_IDS warning (error under --strict)
      await store.appendDecision({
        task_id: 'task_a',
        project_id: baseMap.project_id,
        state_version_observed: 1,
        objective: 'a',
        options: [{ option_id: 'o1', description: 'd1' }],
        chosen_option: 'o1',
      });
      await store.appendDecision({
        task_id: 'task_b',
        project_id: baseMap.project_id,
        state_version_observed: 1,
        objective: 'b',
        options: [{ option_id: 'o1', description: 'd1' }],
        chosen_option: 'o1',
      });

      const r1 = await checkWorld(dir, { strict: false });
      const c1 = new Set(r1.issues.map((i) => i.code));
      assert.ok(c1.has('INVALID_EPISODE'));
      assert.ok(c1.has('ID_MISMATCH'));
      assert.ok(c1.has('MULTIPLE_TASK_IDS'));
      assert.strictEqual(r1.store.rehydration_ok, true);

      // Corrupt manifest & base_map
      await fs.writeFile(path.join(dir, 'manifest.json'), JSON.stringify({ ...manifest, micro_checkpoint_trigger: { mode: 'turns', turn_interval: null, energy_threshold: null } }), 'utf8');
      await fs.writeFile(path.join(dir, 'base_map.json'), '[]', 'utf8');
      const r2 = await checkWorld(dir, { strict: true });
      const c2 = new Set(r2.issues.map((i) => i.code));
      assert.ok(c2.has('INVALID_MANIFEST'));
      assert.ok(c2.has('INVALID_BASE_MAP'));
    });
  });

  it('validates optional renderer.json strictly and rejects malformed/unsafe configs', async () => {
    const validCases = [
      { schema_version: '1.0.0', type: 'text' },
      { schema_version: '1.0.0', type: 'vn', name: 'VN Adapter', entry: 'vn/main.js', events: [...ZYLO_EVENT_TYPES], fallback_to_text: true },
      {
        schema_version: '1.0.0',
        type: 'threejs',
        entry: './scene/index.html',
        transport: { mode: 'websocket', host: '127.0.0.1', port: 4321 },
        options: { fog: true, exposure: 1.2 },
      },
      { schema_version: '1.0.0', type: 'godot', transport: { mode: 'ndjson_stdio' } },
    ];
    for (const cfg of validCases) {
      const res = validateRendererConfig(cfg);
      assert.strictEqual(res.ok, true, JSON.stringify(res));
    }

    const circular: Record<string, unknown> = { schema_version: '1.0.0', type: 'text' };
    circular['options'] = circular;

    let deep: Record<string, unknown> = { leaf: 1 };
    for (let i = 0; i < 40; i++) deep = { nested: deep };

    const invalidCases: unknown[] = [
      null,
      [],
      JSON.parse('{"schema_version":"1.0.0","type":"text","__proto__":{"evil":true}}'),
      { schema_version: '2.0.0', type: 'text' },
      { schema_version: '1.0.0', type: 'unity' },
      { schema_version: '1.0.0', type: 'text', unknown_key: true },
      { schema_version: '1.0.0', type: 'text', name: '   ' },
      { schema_version: '1.0.0', type: 'text', entry: '/etc/passwd' },
      { schema_version: '1.0.0', type: 'text', entry: '../escape.js' },
      { schema_version: '1.0.0', type: 'text', entry: 'a\\b.js' },
      { schema_version: '1.0.0', type: 'text', entry: 'C:/win.js' },
      { schema_version: '1.0.0', type: 'text', entry: '.' },
      { schema_version: '1.0.0', type: 'text', entry: 'a//b.js' },
      { schema_version: '1.0.0', type: 'text', events: [] },
      { schema_version: '1.0.0', type: 'text', events: ['dialogue', 'dialogue'] },
      { schema_version: '1.0.0', type: 'text', events: ['made_up'] },
      { schema_version: '1.0.0', type: 'text', fallback_to_text: 'yes' },
      { schema_version: '1.0.0', type: 'text', transport: { mode: 'http_sse', host: '0.0.0.0', port: 4000 } },
      { schema_version: '1.0.0', type: 'text', transport: { mode: 'websocket', port: 80 } },
      { schema_version: '1.0.0', type: 'text', transport: { mode: 'websocket', port: 70000 } },
      { schema_version: '1.0.0', type: 'text', transport: { mode: 'ndjson_stdio', port: 4000 } },
      { schema_version: '1.0.0', type: 'text', options: { bad: Number.NaN } },
      { schema_version: '1.0.0', type: 'text', options: deep },
      circular,
    ];
    for (const bad of invalidCases) {
      const res = validateRendererConfig(bad);
      assert.strictEqual(res.ok, false, `Expected invalid renderer config: ${String(bad)}`);
    }

    await withTempDir(async (dir) => {
      await initWorld({ dir, preset: 'sandbox' });
      await fs.writeFile(
        path.join(dir, 'renderer.json'),
        JSON.stringify({ schema_version: '1.0.0', type: 'threejs', transport: { mode: 'http_sse', host: 'localhost', port: 4444 } }),
        'utf8',
      );
      const okRep = await checkWorld(dir, { strict: true });
      assert.strictEqual(okRep.ok, true);
      assert.strictEqual(okRep.renderer.present, true);
      assert.strictEqual(okRep.renderer.valid, true);
      assert.strictEqual(okRep.renderer.type, 'threejs');

      await fs.writeFile(path.join(dir, 'renderer.json'), '{bad json', 'utf8');
      const badRep = await checkWorld(dir, { strict: false });
      assert.strictEqual(badRep.ok, false);
      assert.strictEqual(badRep.renderer.present, true);
      assert.strictEqual(badRep.renderer.valid, false);
    });
  });

  it('enforces node-fs path confinement and read-only check guardrails', async () => {
    await withTempDir(async (dir) => {
      const adapter = createNodeFsAdapter(dir);
      for (const bad of ['../escape', '/etc/passwd', 'a\\b', 'foo\0bar']) {
        await assert.rejects(
          () => adapter.readFileUtf8(bad),
          (err: unknown) => err instanceof PcmStoreError && err.code === 'INVALID_INPUT',
        );
      }
      await fs.mkdir(path.join(dir, 'as_dir'));
      await assert.rejects(
        () => adapter.readFileUtf8('as_dir'),
        (err: unknown) => err instanceof PcmStoreError && err.code === 'INVALID_INPUT',
      );

      const ro = createReadOnlyFsAdapter(adapter);
      await assert.rejects(() => ro.writeFileAtomicUtf8('a.json', '{}'), (err: unknown) => err instanceof PcmStoreError && err.code === 'READ_ONLY_STORE');
      await assert.rejects(() => ro.createFileExclusiveUtf8('a.json', '{}'), (err: unknown) => err instanceof PcmStoreError && err.code === 'READ_ONLY_STORE');
      await assert.rejects(() => ro.appendFileUtf8('a.json', '{}'), (err: unknown) => err instanceof PcmStoreError && err.code === 'READ_ONLY_STORE');
      await assert.rejects(() => ro.deleteFile('a.json'), (err: unknown) => err instanceof PcmStoreError && err.code === 'READ_ONLY_STORE');
      await assert.rejects(() => ro.ensureDir('sub'), (err: unknown) => err instanceof PcmStoreError && err.code === 'READ_ONLY_STORE');
    });
  });
});

describe('zylo-dev ac_1 CLI subprocess E2E & isolation hygiene', () => {
  it('supports --help, init, check (text & --json), and rejects all malformed invocations with exit 1 JSON errors', async () => {
    const helpRes = await runDevCli(['--help']);
    assert.strictEqual(helpRes.code, 0);
    assert.ok(helpRes.stdout.includes('zylo-dev init'));

    await withTempDir(async (dir) => {
      const initRes = await runDevCli([
        'init',
        '--dir',
        dir,
        '--preset',
        'immersive_world',
        '--gravity',
        'balanced',
        '--title',
        'CLI Test World',
      ]);
      assert.strictEqual(initRes.code, 0, initRes.stderr);
      const initJson = JSON.parse(initRes.stdout);
      assert.strictEqual(initJson.ok, true);
      assert.strictEqual(initJson.preset, 'immersive_world');
      assert.strictEqual(initJson.gravity, 'balanced');

      const checkText = await runDevCli(['check', '--dir', dir, '--strict']);
      assert.strictEqual(checkText.code, 0, checkText.stderr);
      assert.ok(checkText.stdout.startsWith('OK:'));

      const checkJson = await runDevCli(['check', '--dir', dir, '--strict', '--json']);
      assert.strictEqual(checkJson.code, 0, checkJson.stderr);
      const rep = JSON.parse(checkJson.stdout);
      assert.strictEqual(rep.ok, true);
      assert.strictEqual(rep.summary.error_count, 0);

      // Corrupt manifest -> check fails with exit 1 and structured JSON diagnostics
      await fs.writeFile(path.join(dir, 'manifest.json'), '{broken', 'utf8');
      const failPlain = await runDevCli(['check', '--dir', dir]);
      assert.strictEqual(failPlain.code, 1);
      assert.strictEqual(JSON.parse(failPlain.stderr).ok, false);

      const failJson = await runDevCli(['check', '--dir', dir, '--json']);
      assert.strictEqual(failJson.code, 1);
      assert.strictEqual(JSON.parse(failJson.stdout).ok, false);
    });

    const badArgvs = [
      [],
      ['bogus'],
      ['init'],
      ['init', '--dir', '/tmp/x'],
      ['init', '--dir', '--preset', 'sandbox'],
      ['init', '--dir', '/tmp/x', '--preset', 'invalid_stage'],
      ['init', '--dir', '/tmp/x', '--preset', 'sandbox', '--gravity', 'invalid_grav'],
      ['init', '--dir', '/tmp/x', '--preset', 'sandbox', '--strict'],
      ['init', '--dir', '/tmp/x', '--preset', 'sandbox', '--dir', '/tmp/y'],
      ['init', '--dir', '/tmp/x', '--preset', 'sandbox', '--force', '--force'],
      ['init', '--dir', '/tmp/x', '--preset', 'sandbox', 'extra'],
      ['init', '--dir', '/tmp/x', '--preset', 'sandbox', '--title', ''],
      ['init', '--dir', '/tmp/x', '--preset', 'sandbox', '--title', '--oops'],
      ['check'],
      ['check', '--dir', '/tmp/x', '--force'],
      ['check', '--dir', '/tmp/x', '--preset', 'sandbox'],
      ['check', '--dir', '/tmp/x', '--unknown', '1'],
    ];

    for (const argv of badArgvs) {
      const res = await runDevCli(argv);
      assert.strictEqual(res.code, 1, `Expected exit 1 for ${JSON.stringify(argv)}, got 0: ${res.stdout}`);
      const parsed = JSON.parse(res.stderr);
      assert.strictEqual(parsed.ok, false);
      assert.strictEqual(typeof parsed.code, 'string');
    }
  });

  it('keeps zero runtime deps and consumes zylo-core strictly via compiled public dist/ exports (no src/ or cli/ imports)', async () => {
    const devPkg = JSON.parse(await fs.readFile(path.join(ZYLO_DEV_DIR, 'package.json'), 'utf8'));
    assert.deepStrictEqual(Object.keys(devPkg.dependencies ?? {}), []);
    const rootPkg = JSON.parse(await fs.readFile(path.join(REPO_ROOT, 'package.json'), 'utf8'));
    assert.deepStrictEqual(Object.keys(rootPkg.dependencies ?? {}), []);

    const srcDir = path.join(ZYLO_DEV_DIR, 'src');
    const files = (await fs.readdir(srcDir)).filter((f) => f.endsWith('.ts'));
    assert.ok(files.length > 0);
    for (const file of files) {
      const content = await fs.readFile(path.join(srcDir, file), 'utf8');
      assert.ok(!/from\s+['"](\.\.\/)+src\//.test(content), `${file} must not import core src/`);
      assert.ok(!/from\s+['"](\.\.\/)+cli\//.test(content), `${file} must not import root cli/`);
    }
  });
});
