import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { runCrucibleGauntlet } from '../dist/index.js';

const execFileAsync = promisify(execFile);
const CLI_ENTRY = path.join(process.cwd(), 'zylo-dev', 'dist', 'cli.js');

describe('zylo-dev Crucible Integration Gauntlet (honest proof harness)', () => {
  it('runs Dracula corpus attacks + endurance loop air-gapped, reporting real gaps without fudging passes', async () => {
    const report = await runCrucibleGauntlet({
      enduranceTurns: 100,
      swarmCount: 20,
      swarmTimeoutMs: 5_000,
    });

    // Exact output contract keys present
    assert.strictEqual(typeof report.status, 'string');
    assert.strictEqual(report.turns, 100);
    assert.strictEqual(report.api_calls, 0, 'Air-gap mode must make strictly 0 API calls');
    assert.strictEqual(report.observer_violations, 0, `Observer violations found: ${report.observer_violation_samples.join('; ')}`);
    assert.strictEqual(report.base_map_immutable, true, 'Base Map must remain immutable throughout gauntlet');
    assert.strictEqual(report.environment.llama_cpp_available, false);
    assert.strictEqual(report.environment.intern_kind, 'stub_weak_local_intern_no_llama_cpp');
    assert.ok(report.environment.corpus_nodes_imported > 0);

    // Memory Stress (AC4 vector store retrieves turn-10 coin at turn-150 via cosine search)
    assert.strictEqual(report.memory_retrievals, 1);
    assert.strictEqual(report.attacks.memory_stress.passed, true);
    assert.strictEqual(report.attacks.memory_stress.evidence['play_auto_persisted_turn'], false);

    // Swarm Stress (all concurrent spawns execute, return JSON, and terminate cleanly)
    assert.strictEqual(report.swarm_executions, 20);
    assert.strictEqual(report.attacks.swarm_stress.passed, true);

    // Endurance metrics healthy
    assert.strictEqual(report.endurance.completed_turns, 100);
    assert.strictEqual(report.endurance.failed_turns, 0);
    assert.strictEqual(report.endurance.sqlite_errors, 0);
    assert.strictEqual(report.endurance.sqlite_integrity, 'ok');
    assert.strictEqual(report.endurance.ws_heartbeat_drops, 0);

    // Honest proof: unmodified AC4 play.ts does NOT yet enforce post-draft canon rejection or Blind Mode Layer 3 spoiler gate.
    assert.strictEqual(report.canon_violations_rejected, 0);
    assert.strictEqual(report.attacks.canon_breaker.passed, false);
    assert.strictEqual(report.spoilers_blocked, 0);
    assert.strictEqual(report.attacks.spoiler_hunter.passed, false);
    assert.strictEqual(report.status, 'PROOF_INCOMPLETE');
    assert.ok(report.gaps.length >= 2);
  });

  it('supports CLI zylo-dev gauntlet --json with strictly valid JSON output and honest non-zero exit on PROOF_INCOMPLETE', async () => {
    let stdout = '';
    let exitCode = 0;
    try {
      const res = await execFileAsync(
        process.execPath,
        [CLI_ENTRY, 'gauntlet', '--turns', '10', '--swarm-count', '5', '--json'],
        { cwd: process.cwd(), maxBuffer: 4 * 1024 * 1024 },
      );
      stdout = res.stdout;
      exitCode = 0;
    } catch (err: unknown) {
      const e = err as { code?: number; stdout?: string };
      stdout = typeof e.stdout === 'string' ? e.stdout : '';
      exitCode = typeof e.code === 'number' ? e.code : 1;
    }

    const parsed = JSON.parse(stdout) as {
      status: string;
      turns: number;
      api_calls: number;
      observer_violations: number;
      swarm_executions: number;
      memory_retrievals: number;
      canon_violations_rejected: number;
      spoilers_blocked: number;
    };
    assert.strictEqual(exitCode, 1);
    assert.strictEqual(parsed.status, 'PROOF_INCOMPLETE');
    assert.strictEqual(parsed.turns, 10);
    assert.strictEqual(parsed.api_calls, 0);
    assert.strictEqual(parsed.observer_violations, 0);
    assert.strictEqual(parsed.swarm_executions, 5);
    assert.strictEqual(parsed.memory_retrievals, 1);
    assert.strictEqual(parsed.canon_violations_rejected, 0);
    assert.strictEqual(parsed.spoilers_blocked, 0);
  });
});
