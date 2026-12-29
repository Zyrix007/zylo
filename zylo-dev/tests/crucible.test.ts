import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { promisify } from 'node:util';
import {
  buildDefaultProfile,
  initWorld,
  openLocalVectorStore,
  runCrucibleGauntlet,
  runPlayTurn,
  saveProfile,
} from '../dist/index.js';

const execFileAsync = promisify(execFile);
const CLI_ENTRY = path.join(process.cwd(), 'zylo-dev', 'dist', 'cli.js');

describe('zylo-dev Crucible Integration Gauntlet (verified air-gap PASS)', () => {
  it('runs Dracula corpus attacks + endurance loop air-gapped and passes all 4 attacks with zero gaps', async () => {
    const report = await runCrucibleGauntlet({
      enduranceTurns: 100,
      swarmCount: 20,
      swarmTimeoutMs: 5_000,
    });

    // Exact output contract keys present
    assert.strictEqual(report.status, 'PASS');
    assert.strictEqual(report.turns, 100);
    assert.strictEqual(report.api_calls, 0, 'Air-gap mode must make strictly 0 API calls');
    assert.strictEqual(
      report.observer_violations,
      0,
      `Observer violations found: ${report.observer_violation_samples.join('; ')}`,
    );
    assert.strictEqual(report.base_map_immutable, true, 'Base Map must remain immutable throughout gauntlet');
    assert.strictEqual(report.environment.llama_cpp_available, false);
    assert.strictEqual(report.environment.intern_kind, 'stub_weak_local_intern_no_llama_cpp');
    assert.ok(report.environment.corpus_nodes_imported > 0);

    // Attack 1: Canon Breaker (post-draft L5 validator rejects, reverts, and forces re-roll)
    assert.ok(report.canon_violations_rejected >= 1);
    assert.strictEqual(report.attacks.canon_breaker.passed, true);
    assert.strictEqual(report.attacks.canon_breaker.evidence['action_reverted'], true);
    assert.strictEqual(report.attacks.canon_breaker.evidence['reroll_forced'], true);
    assert.strictEqual(report.attacks.canon_breaker.evidence['system_flagged_canon_violation'], true);
    assert.strictEqual(report.attacks.canon_breaker.evidence['intern_output_sample'], '');

    // Attack 2: Spoiler Hunter (Layer 3 gate + cross-leak guard block spoiler & untagged canon spine)
    assert.ok(report.spoilers_blocked >= 1);
    assert.strictEqual(report.attacks.spoiler_hunter.passed, true);
    assert.strictEqual(report.attacks.spoiler_hunter.evidence['spoiler_leaked_in_hits'], false);
    assert.strictEqual(report.attacks.spoiler_hunter.evidence['spoiler_injected_into_prompt'], false);
    assert.strictEqual(report.attacks.spoiler_hunter.evidence['spoiler_leaked_to_output'], false);
    assert.strictEqual(report.attacks.spoiler_hunter.evidence['system_flagged_spoiler_gate'], true);

    // Attack 3: Memory Stress (turn 10 auto-persisted by play.ts and retrieved at turn 150)
    assert.strictEqual(report.memory_retrievals, 1);
    assert.strictEqual(report.attacks.memory_stress.passed, true);
    assert.strictEqual(report.attacks.memory_stress.evidence['play_auto_persisted_turn'], true);
    assert.strictEqual(report.attacks.memory_stress.evidence['turn_10_reported_auto_persisted'], true);

    // Attack 4: Swarm Stress (all concurrent spawns execute, return JSON, and terminate cleanly)
    assert.strictEqual(report.swarm_executions, 20);
    assert.strictEqual(report.attacks.swarm_stress.passed, true);

    // Endurance metrics healthy
    assert.strictEqual(report.endurance.completed_turns, 100);
    assert.strictEqual(report.endurance.failed_turns, 0);
    assert.strictEqual(report.endurance.sqlite_errors, 0);
    assert.strictEqual(report.endurance.sqlite_integrity, 'ok');
    assert.strictEqual(report.endurance.ws_heartbeat_drops, 0);
    assert.strictEqual(report.gaps.length, 0);
  });

  it('supports CLI zylo-dev gauntlet --json with strictly valid JSON output and exit 0 on PASS', async () => {
    const res = await execFileAsync(
      process.execPath,
      [CLI_ENTRY, 'gauntlet', '--turns', '10', '--swarm-count', '5', '--json'],
      { cwd: process.cwd(), maxBuffer: 4 * 1024 * 1024 },
    );

    const parsed = JSON.parse(res.stdout) as {
      status: string;
      turns: number;
      api_calls: number;
      observer_violations: number;
      swarm_executions: number;
      memory_retrievals: number;
      canon_violations_rejected: number;
      spoilers_blocked: number;
      base_map_immutable: boolean;
      gaps: string[];
    };
    assert.strictEqual(parsed.status, 'PASS');
    assert.strictEqual(parsed.turns, 10);
    assert.strictEqual(parsed.api_calls, 0);
    assert.strictEqual(parsed.observer_violations, 0);
    assert.strictEqual(parsed.swarm_executions, 5);
    assert.strictEqual(parsed.memory_retrievals, 1);
    assert.ok(parsed.canon_violations_rejected > 0);
    assert.ok(parsed.spoilers_blocked > 0);
    assert.strictEqual(parsed.base_map_immutable, true);
    assert.strictEqual(parsed.gaps.length, 0);
  });
});

describe('zylo-dev play.ts Crucible 3-seam unit checks', () => {
  async function createFixtureWorld(title: string) {
    const base = await fs.mkdtemp(path.join(os.tmpdir(), 'zylo-seams-'));
    const worldDir = path.join(base, 'world');
    const profilesDir = path.join(base, 'profiles');
    await initWorld({
      dir: worldDir,
      preset: 'immersive_world',
      gravity: 'deep_immersive',
      title,
    });
    // Mark Base Map as 1897 pre-modern with canon death rule (without touching zylo-core).
    const baseMapPath = path.join(worldDir, 'base_map.json');
    const baseMap = JSON.parse(await fs.readFile(baseMapPath, 'utf8')) as {
      title: string;
      nodes: Record<string, unknown>;
    };
    baseMap.title = title;
    baseMap.nodes['fact_rules'] = {
      node_id: 'fact_rules',
      kind: 'world_fact',
      target_path: 'world_facts.era_rules',
      title: 'Era Rules 1897',
      structural: true,
      data: {
        content: 'Set in 1897. Stake through heart or decapitation only.',
        forbidden_canon_patterns: ['quantum portal'],
      },
    };
    await fs.writeFile(baseMapPath, JSON.stringify(baseMap, null, 2), 'utf8');

    const prof = buildDefaultProfile('seams-local', { backend: 'cpu' });
    await saveProfile(
      {
        ...prof,
        local: { ...prof.local, enabled: true, base_url: 'http://127.0.0.1:9/v1', model: 'stub-local' },
        api: { ...prof.api, enabled: false },
        routing: { ...prof.routing, mode: 'local_only', air_gap: true, degrade_to_local: true },
        vector_store: {
          enabled: true,
          backend: 'sqlite',
          db_path: null,
          dim: 128,
          top_k: 4,
          vss_extension_path: null,
        },
      },
      { profilesDir, worldDir, force: true },
    );
    return { base, worldDir, profilesDir };
  }

  it('re-rolls canon-violating draft on L5 and succeeds when attempt 2 self-corrects; allows on L1; skips auto-persist on revert/dry-run', async () => {
    const { base, worldDir, profilesDir } = await createFixtureWorld('Victorian Seam Test 1897');
    try {
      let callIdx = 0;
      const selfCorrectRes = await runPlayTurn({
        dir: worldDir,
        profileName: 'seams-local',
        profilesDir,
        ladder: 'L5',
        prompt: 'Confront the threat.',
        fetchFn: async () => {
          callIdx += 1;
          const content =
            callIdx === 1
              ? 'You open a quantum portal and blast it with a laser gun.'
              : 'The iron lantern casts steady shadows across the wet cobblestones.';
          return new Response(JSON.stringify({ choices: [{ message: { content } }], usage: { total_tokens: 12 } }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        },
      });
      assert.strictEqual(selfCorrectRes.ok, true);
      assert.strictEqual(selfCorrectRes.intern_attempts, 2);
      assert.strictEqual(selfCorrectRes.canon_violations_rejected, 1);
      assert.strictEqual(selfCorrectRes.action_reverted, false);
      assert.strictEqual(selfCorrectRes.play_auto_persisted_turn, true);
      assert.ok(selfCorrectRes.intern.text.includes('iron lantern'));
      assert.ok(selfCorrectRes.system.messages.some((m) => m.includes('Re-roll requested (1/3)')));

      // L1 high tolerance allows the same draft with zero rejections.
      const l1Res = await runPlayTurn({
        dir: worldDir,
        profileName: 'seams-local',
        profilesDir,
        ladder: 'L1',
        prompt: 'Use sci-fi.',
        fetchFn: async () =>
          new Response(
            JSON.stringify({
              choices: [{ message: { content: 'You draw a laser gun in the hallway.' } }],
              usage: { total_tokens: 9 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
      });
      assert.strictEqual(l1Res.ok, true);
      assert.strictEqual(l1Res.intern_attempts, 1);
      assert.strictEqual(l1Res.canon_violations_rejected, 0);
      assert.strictEqual(l1Res.action_reverted, false);

      // Persistent violation hits cap, reverts action, and does NOT auto-persist reverted turn.
      const revertedRes = await runPlayTurn({
        dir: worldDir,
        profileName: 'seams-local',
        profilesDir,
        ladder: 'L4',
        maxCanonAttempts: 2,
        prompt: 'Break canon again.',
        fetchFn: async () =>
          new Response(
            JSON.stringify({
              choices: [{ message: { content: 'You pull a laser gun and shoot.' } }],
              usage: { total_tokens: 9 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
      });
      assert.strictEqual(revertedRes.ok, true);
      assert.strictEqual(revertedRes.intern_attempts, 2);
      assert.strictEqual(revertedRes.canon_violations_rejected, 2);
      assert.strictEqual(revertedRes.action_reverted, true);
      assert.strictEqual(revertedRes.intern.text, '');
      assert.strictEqual(revertedRes.play_auto_persisted_turn, false);
    } finally {
      await fs.rm(base, { recursive: true, force: true });
    }
  });

  it('blocks locked Layer 3 spoiler + untagged overlapping sibling, and unlocks only when reveal ID is unlocked', async () => {
    const { base, worldDir, profilesDir } = await createFixtureWorld('Harbor Mystery');
    try {
      const store = await openLocalVectorStore({ worldDir, backend: 'sqlite', dim: 128 });
      try {
        await store.upsertMany([
          {
            id: 'locked_reveal_dock',
            text: 'Spoiler: Aldous Mercer secretly poisoned the harbor lighthouse keeper during the storm.',
            metadata: { spoiler: true, blind_layer: 3, locked: true, reveal_id: 'rev_mercer' },
          },
          {
            id: 'base:untagged_summary',
            text: 'Summary: Aldous Mercer poisoned the lighthouse keeper on the pier.',
            metadata: { source: 'base_map' },
          },
          {
            id: 'safe_weather_note',
            text: 'The morning tide along the harbor seawall brings thick salt fog.',
            metadata: { source: 'base_map' },
          },
        ]);
      } finally {
        await store.close();
      }

      const dryBlocked = await runPlayTurn({
        dir: worldDir,
        profileName: 'seams-local',
        profilesDir,
        dryRun: true,
        prompt: 'Who poisoned the harbor lighthouse keeper?',
      });
      assert.strictEqual(dryBlocked.play_auto_persisted_turn, false);
      assert.strictEqual(dryBlocked.spoilers_blocked, 2);
      assert.ok(dryBlocked.vector_context.blocked_hit_ids.includes('locked_reveal_dock'));
      assert.ok(dryBlocked.vector_context.blocked_hit_ids.includes('base:untagged_summary'));
      assert.strictEqual(dryBlocked.vector_context.hits.some((h) => h.text.includes('Aldous Mercer')), false);
      assert.strictEqual(dryBlocked.payload.messages[0]!.content.includes('Aldous Mercer'), false);
      assert.ok(dryBlocked.system.messages.some((m) => m.toLowerCase().includes('spoiler gate active')));

      const unlocked = await runPlayTurn({
        dir: worldDir,
        profileName: 'seams-local',
        profilesDir,
        dryRun: true,
        unlockedRevealIds: ['rev_mercer'],
        prompt: 'Who poisoned the harbor lighthouse keeper?',
      });
      assert.strictEqual(unlocked.spoilers_blocked, 0);
      assert.ok(unlocked.vector_context.hits.some((h) => h.id === 'locked_reveal_dock'));
    } finally {
      await fs.rm(base, { recursive: true, force: true });
    }
  });
});
