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
  ZYLO_OVERLAY_ENVELOPE_MARKER,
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
} from 'zylo-core';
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

  it('keeps zero runtime deps and consumes zylo-core strictly via public package export names (no dist/, src/, or cli/ imports)', async () => {
    const rootPkg = JSON.parse(await fs.readFile(path.join(REPO_ROOT, 'package.json'), 'utf8'));
    assert.deepStrictEqual(Object.keys(rootPkg.dependencies ?? {}), []);

    const srcDir = path.join(ZYLO_DEV_DIR, 'src');
    const files = (await fs.readdir(srcDir)).filter((f) => f.endsWith('.ts'));
    assert.ok(files.length > 0);
    for (const file of files) {
      const content = await fs.readFile(path.join(srcDir, file), 'utf8');
      const importRegex = /from\s+['"]([^'"]+)['"]/g;
      let match: RegExpExecArray | null;
      while ((match = importRegex.exec(content)) !== null) {
        const spec = match[1]!;
        const isAllowed =
          spec === 'zylo-core' ||
          spec.startsWith('zylo-core/') ||
          spec.startsWith('node:') ||
          spec.startsWith('./');
        assert.strictEqual(
          isAllowed,
          true,
          `${file} has disallowed import "${spec}"; expected zylo-core public export, node:*, or local ./*`,
        );
      }
    }
  });

  it('resolves zylo-core self-reference cleanly when CLI is invoked from a different cwd', async () => {
    await withTempDir(async (worldDir) => {
      const res = await execFileAsync(
        process.execPath,
        [ZYLO_DEV_CLI, 'init', '--dir', worldDir, '--preset', 'sandbox', '--title', 'External CWD'],
        { cwd: os.tmpdir() },
      );
      assert.strictEqual(JSON.parse(res.stdout).ok, true);
      const chk = await execFileAsync(
        process.execPath,
        [ZYLO_DEV_CLI, 'check', '--dir', worldDir, '--strict', '--json'],
        { cwd: os.tmpdir() },
      );
      assert.strictEqual(JSON.parse(chk.stdout).ok, true);
    });
  });

  it('hardening: rejects symlinked/dangling roots, symlinked subdirs, FIFOs, invalid UTF-8, BOM, 1e309 overflow, system dirs on --force, and broken overlay envelopes', async () => {
    await withTempDir(async (tmp) => {
      // 1. Symlinked world root rejected by checkWorld and createNodeFsAdapter.
      const realWorld = path.join(tmp, 'real-world');
      await initWorld({ dir: realWorld, preset: 'sandbox' });
      const rootLink = path.join(tmp, 'root-link');
      await fs.symlink(realWorld, rootLink);

      const chkRootLink = await checkWorld(rootLink);
      assert.strictEqual(chkRootLink.ok, false);
      assert.ok(chkRootLink.issues.some((i) => i.code === 'SYMLINK_REJECTED'));

      const linkAdapter = createNodeFsAdapter(rootLink);
      await assert.rejects(
        () => linkAdapter.readFileUtf8('manifest.json'),
        (err: unknown) => err instanceof PcmStoreError && err.code === 'INVALID_INPUT',
      );

      // 2. Dangling symlink world root rejected by initWorld and checkWorld.
      const danglingRoot = path.join(tmp, 'dangling-root');
      await fs.symlink(path.join(tmp, 'does-not-exist-target'), danglingRoot);
      await assert.rejects(
        () => initWorld({ dir: danglingRoot, preset: 'sandbox', force: true }),
        (err: unknown) => err instanceof ZyloDevError && err.code === 'SYMLINK_REJECTED',
      );
      const chkDangling = await checkWorld(danglingRoot);
      assert.strictEqual(chkDangling.ok, false);
      assert.ok(chkDangling.issues.some((i) => i.code === 'SYMLINK_REJECTED'));

      // 3. Symlinked subdirectory inside current_report/ rejected by checkWorld and initWorld --force.
      const subLinkWorld = path.join(tmp, 'sub-link-world');
      const outsideSub = path.join(tmp, 'outside-sub');
      await fs.mkdir(outsideSub);
      await initWorld({ dir: subLinkWorld, preset: 'sandbox' });
      await fs.symlink(outsideSub, path.join(subLinkWorld, 'current_report', 'linked_sub'));
      const chkSubLink = await checkWorld(subLinkWorld);
      assert.strictEqual(chkSubLink.ok, false);
      assert.ok(chkSubLink.issues.some((i) => i.code === 'SYMLINK_DETECTED' && i.path === 'current_report/linked_sub'));
      await assert.rejects(
        () => initWorld({ dir: subLinkWorld, preset: 'sandbox', force: true }),
        (err: unknown) => err instanceof ZyloDevError && err.code === 'SYMLINK_REJECTED',
      );

      // 4. FIFO named pipe rejected without hanging by both checkWorld and createNodeFsAdapter.
      const fifoWorld = path.join(tmp, 'fifo-world');
      await initWorld({ dir: fifoWorld, preset: 'sandbox' });
      await fs.unlink(path.join(fifoWorld, 'manifest.json'));
      let fifoCreated = false;
      try {
        await execFileAsync('mkfifo', [path.join(fifoWorld, 'manifest.json')]);
        fifoCreated = true;
      } catch {
        // Platform lacks mkfifo.
      }
      if (fifoCreated) {
        const chkFifo = await checkWorld(fifoWorld);
        assert.strictEqual(chkFifo.ok, false);
        assert.ok(chkFifo.issues.some((i) => i.code === 'INVALID_ENTRY_TYPE' && i.path === 'manifest.json'));
        const fifoAdapter = createNodeFsAdapter(fifoWorld);
        await assert.rejects(
          () => fifoAdapter.readFileUtf8('manifest.json'),
          (err: unknown) => err instanceof PcmStoreError && err.code === 'INVALID_INPUT',
        );
      }

      // 5. Invalid UTF-8 bytes & leading UTF-8 BOM rejected cleanly.
      const encodingWorld = path.join(tmp, 'encoding-world');
      await initWorld({ dir: encodingWorld, preset: 'sandbox' });
      await fs.writeFile(path.join(encodingWorld, 'manifest.json'), Buffer.from([0xff, 0xfe, 0x00]));
      const chkUtf8 = await checkWorld(encodingWorld);
      assert.strictEqual(chkUtf8.ok, false);
      assert.ok(chkUtf8.issues.some((i) => i.code === 'INVALID_UTF8' && i.path === 'manifest.json'));

      const validManifestRaw = JSON.stringify({
        schema_version: '1.0.0',
        stage: 'sandbox',
        gravity: 'freefall',
        source_and_depth: { origin: 'blank', adherence: 'loose_inspiration' },
        crystallization: { policy: 'personal_and_props', use_user_energy_signal: true, require_relevance_filter: true },
        micro_checkpoint_trigger: { mode: 'turns', turn_interval: 15, energy_threshold: null },
        handoff_note_ttl_turns: 4,
        world_clock_mode: 'off',
        narration_guardrails: { pov: 'second', forbid_god_modding: true, max_active_npcs_per_turn: 2 },
        style_module: null,
        boundary_analysis: {
          user_energy_map: false,
          character_drift: false,
          divergence_ripple: false,
          working_note_triage: true,
          hanging_threads: false,
          secret_room_audit: false,
          undo_friction_signal: false,
        },
      });
      await fs.writeFile(path.join(encodingWorld, 'manifest.json'), `\uFEFF${validManifestRaw}`, 'utf8');
      const chkBom = await checkWorld(encodingWorld);
      assert.strictEqual(chkBom.ok, false);
      assert.ok(chkBom.issues.some((i) => i.code === 'CORRUPT_MANIFEST' && i.message.includes('BOM')));

      // 6. 1e309 overflowing JSON numbers rejected across idempotency, manifest, and receipts.
      await fs.writeFile(path.join(encodingWorld, 'manifest.json'), validManifestRaw, 'utf8');
      await fs.writeFile(
        path.join(encodingWorld, '.zylo_idempotency.json'),
        '{"k":{"operation":"x","payloadHash":"h","entityId":"e","response":{"n":1e309}}}',
        'utf8',
      );
      await fs.writeFile(
        path.join(encodingWorld, 'receipts.jsonl'),
        '{"id":"r1","event_type":"x","operation":"x","timestamp":"2026-12-25T00:00:00.000Z","outcome":"success","summary":"s","state_versions":{},"extra":1e309}\n',
        'utf8',
      );
      const chkOverflow = await checkWorld(encodingWorld);
      assert.strictEqual(chkOverflow.ok, false);
      const overflowIssues = chkOverflow.issues.filter((i) => i.code === 'INVALID_NUMBER');
      assert.ok(overflowIssues.length >= 2, JSON.stringify(chkOverflow.issues));

      // 7. System dirs (os.homedir(), os.tmpdir()) refused on --force.
      for (const sysDir of [os.homedir(), os.tmpdir()]) {
        await assert.rejects(
          () => initWorld({ dir: sysDir, preset: 'sandbox', force: true }),
          (err: unknown) => err instanceof ZyloDevError && err.code === 'INVALID_DIR',
        );
      }

      // 8. --force preserves valid renderer.json and releases .zylo_lock cleanly.
      const reinitWorld = path.join(tmp, 'reinit-renderer');
      await initWorld({ dir: reinitWorld, preset: 'sandbox' });
      const rendererJson = JSON.stringify({ schema_version: '1.0.0', type: 'text', fallback_to_text: true });
      await fs.writeFile(path.join(reinitWorld, 'renderer.json'), rendererJson, 'utf8');
      const reinitRes = await initWorld({
        dir: reinitWorld,
        preset: 'episode_mode',
        gravity: 'deep_immersive',
        title: 'Reset Preserving Renderer',
        force: true,
      });
      assert.strictEqual(reinitRes.forced_reinit, true);
      assert.deepStrictEqual(reinitRes.preserved_entries, ['renderer.json']);
      assert.strictEqual(await fs.readFile(path.join(reinitWorld, 'renderer.json'), 'utf8'), rendererJson);
      const afterEntries = await fs.readdir(reinitWorld);
      assert.ok(!afterEntries.includes('.zylo_lock'), '.zylo_lock must be released after --force reset');

      // 9. Broken zylo_overlay_v1 envelope inside selection_basis triggers REHYDRATION_FAILED.
      const envWorld = path.join(tmp, 'broken-env-world');
      await initWorld({ dir: envWorld, preset: 'sandbox' });
      const store = new FileSystemPcmStore({ fs: createNodeFsAdapter(envWorld) });
      const base = (await store.readBaseMap())!;
      await store.appendDecision({
        id: 'dec_env_bad',
        task_id: 'task_env_bad',
        project_id: base.project_id,
        state_version_observed: 1,
        objective: 'broken overlay envelope',
        options: [{ option_id: 'a', description: 'A' }],
        chosen_option: 'a',
        selection_basis: JSON.stringify({
          format: ZYLO_OVERLAY_ENVELOPE_MARKER,
          project_id: base.project_id,
          base_map_id: base.base_map_id,
          base_map_version: base.version,
          entry: { entry_id: '' },
        }),
        evidence_refs: [],
      });
      const chkEnv = await checkWorld(envWorld);
      assert.strictEqual(chkEnv.ok, false);
      assert.strictEqual(chkEnv.store.rehydration_ok, false);
      assert.ok(chkEnv.issues.some((i) => i.code === 'REHYDRATION_FAILED'));
    });
  });

  describe('zylo-dev ac_1 adversarial: pagination, concurrency & edge cases', () => {
    it('handles >100 decisions in checkWorld pagination without crashing or losing rehydration', async () => {
      await withTempDir(async (dir) => {
        await initWorld({ dir, preset: 'episode_mode', title: 'Pagination World' });
        const store = new FileSystemPcmStore({ fs: createNodeFsAdapter(dir) });
        const baseMap = (await store.readBaseMap())!;
        const taskId = 'task_pagination';
        for (let i = 0; i < 150; i++) {
          await store.appendDecision({
            task_id: taskId,
            project_id: baseMap.project_id,
            state_version_observed: 1,
            objective: `objective ${i}`,
            options: [
              { option_id: 'a', description: 'A' },
              { option_id: 'b', description: 'B' },
            ],
            chosen_option: i % 2 === 0 ? 'a' : 'b',
            evidence_refs: [],
          });
        }
        const report = await checkWorld(dir, { strict: true });
        assert.strictEqual(report.ok, true, JSON.stringify(report.issues));
        assert.strictEqual(report.store.decisions_count, 150);
        assert.strictEqual(report.store.rehydration_ok, true);
        assert.strictEqual(report.store.merge_ok, true);
      });
    });

    it('handles >100 memories in checkWorld without crashing', async () => {
      await withTempDir(async (dir) => {
        await initWorld({ dir, preset: 'sandbox', title: 'Memory Pagination World' });
        const store = new FileSystemPcmStore({ fs: createNodeFsAdapter(dir) });
        const baseMap = (await store.readBaseMap())!;
        for (let i = 0; i < 150; i++) {
          await store.createMemory({
            content: `memory entry ${i}`,
            type: 'working_note',
            scope: 'task',
            project_id: baseMap.project_id,
            task_id: 'task_mem',
            tags: [],
          });
        }
        const report = await checkWorld(dir, { strict: true });
        assert.strictEqual(report.ok, true, JSON.stringify(report.issues));
        assert.strictEqual(report.store.memories_count, 150);
        assert.strictEqual(report.store.active_memories_count, 150);
        assert.strictEqual(report.store.rehydration_ok, true);
      });
    });

    it('serializes concurrent init --force via exclusive lock with no corruption', async () => {
      await withTempDir(async (dir) => {
        await initWorld({ dir, preset: 'sandbox', title: 'Race World' });
        const concurrency = 8;
        const outcomes = await Promise.all(
          Array.from({ length: concurrency }, async () => {
            try {
              const res = await initWorld({
                dir,
                preset: 'episode_mode',
                force: true,
              });
              return { kind: 'ok', forced: res.forced_reinit };
            } catch (err) {
              if (err instanceof ZyloDevError) return { kind: 'locked', code: err.code };
              throw err;
            }
          }),
        );
        const locked = outcomes.filter((o) => o.kind === 'locked').length;
        const ok = outcomes.filter((o) => o.kind === 'ok').length;
        assert.strictEqual(locked + ok, concurrency);
        assert.ok(ok >= 1, 'at least one concurrent init --force must win the lock');
        assert.ok(
          outcomes.every((o) => o.kind === 'ok' || o.code === 'STORE_LOCKED'),
          `unexpected outcome: ${JSON.stringify(outcomes)}`,
        );
        const report = await checkWorld(dir, { strict: true });
        assert.strictEqual(report.ok, true, JSON.stringify(report.issues));
        assert.ok(!report.lock.lock_present, '.zylo_lock must be released after concurrent resets');
      });
    });

    it('rejects a world directory whose current_report/ is itself a symlink', async () => {
      await withTempDir(async (dir) => {
        await withTempDir(async (outside) => {
          await initWorld({ dir, preset: 'sandbox' });
          await fs.rmdir(path.join(dir, 'current_report'));
          await fs.symlink(outside, path.join(dir, 'current_report'));
          const report = await checkWorld(dir, { strict: true });
          assert.strictEqual(report.ok, false);
          assert.ok(
            report.issues.some((i) => i.code === 'SYMLINK_DETECTED' && i.path === 'current_report'),
            `expected SYMLINK_DETECTED at current_report, got: ${JSON.stringify(report.issues)}`,
          );
        });
      });
    });
  });
});
