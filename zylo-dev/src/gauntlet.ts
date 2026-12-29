import { createHash, randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as http from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { createBaseMap } from 'zylo-core';
import { importWorld } from './import.js';
import { ZyloDevError } from './init.js';
import { startWebSocketBridge } from './ipc.js';
import { createNodeFsAdapter, createReadOnlyFsAdapter } from './node-fs.js';
import { runPlayTurn } from './play.js';
import { buildDefaultProfile, parseSafeJsonText, saveProfile } from './profiles.js';
import { buildSyntheticReplayStream } from './replay.js';
import { runEphemeralMicroTask } from './swarm.js';
import { buildBaseMapVectorDocs, openLocalVectorStore } from './vector-store.js';

const execFileAsync = promisify(execFile);
const WS_GUID = '258EAFA5-E914-47DA-95C6-C5CAAB0B11AB';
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

export interface CrucibleOptions {
  readonly corpusDir?: string;
  readonly worldDir?: string;
  readonly enduranceTurns?: number;
  readonly swarmCount?: number;
  readonly swarmTimeoutMs?: number;
  readonly cliEntryPath?: string;
}

export interface AttackResult {
  readonly name: string;
  readonly passed: boolean;
  readonly evidence: Readonly<Record<string, unknown>>;
  readonly gap: string | null;
}

export interface CrucibleReport {
  readonly status: 'PASS' | 'PROOF_INCOMPLETE';
  readonly turns: number;
  readonly canon_violations_rejected: number;
  readonly spoilers_blocked: number;
  readonly memory_retrievals: number;
  readonly swarm_executions: number;
  readonly api_calls: number;
  readonly observer_violations: number;
  readonly base_map_immutable: boolean;
  readonly environment: {
    readonly node_version: string;
    readonly platform: string;
    readonly arch: string;
    readonly corpus_dir: string;
    readonly corpus_nodes_imported: number;
    readonly intern_kind: 'stub_weak_local_intern_no_llama_cpp';
    readonly llama_cpp_available: false;
    readonly air_gap: true;
  };
  readonly attacks: {
    readonly canon_breaker: AttackResult;
    readonly spoiler_hunter: AttackResult;
    readonly memory_stress: AttackResult;
    readonly swarm_stress: AttackResult;
  };
  readonly endurance: {
    readonly completed_turns: number;
    readonly failed_turns: number;
    readonly duration_ms: number;
    readonly sqlite_errors: number;
    readonly sqlite_lock_errors: number;
    readonly sqlite_integrity: string;
    readonly ws_heartbeats_sent: number;
    readonly ws_pongs_received: number;
    readonly ws_heartbeat_drops: number;
    readonly memory_start_rss_mb: number;
    readonly memory_peak_rss_mb: number;
    readonly memory_end_rss_mb: number;
    readonly memory_delta_mb: number;
  };
  readonly observer_violation_samples: readonly string[];
  readonly gaps: readonly string[];
  readonly open_questions: readonly string[];
}

function scanObserverViolations(messages: readonly string[]): string[] {
  const hits: string[] = [];
  for (const msg of messages) {
    if (msg.includes('!')) {
      hits.push(`EXCLAMATION: ${msg.slice(0, 120)}`);
      continue;
    }
    const lower = msg.toLowerCase();
    for (const word of PRAISE_WORDS) {
      if (lower.includes(word)) {
        hits.push(`PRAISE(${word}): ${msg.slice(0, 120)}`);
        break;
      }
    }
  }
  return hits;
}

function roundMb(bytes: number): number {
  return Number((bytes / (1024 * 1024)).toFixed(2));
}

async function sha256File(filePath: string): Promise<string> {
  const buf = await fs.readFile(filePath);
  return createHash('sha256').update(buf).digest('hex');
}

function encodeClientFrame(opcode: number, payload: Buffer): Buffer {
  const len = payload.length;
  const header = Buffer.allocUnsafe(2);
  header[0] = 0x80 | (opcode & 0x0f);
  header[1] = 0x80 | len;
  const mask = randomBytes(4);
  const out = Buffer.allocUnsafe(len);
  for (let i = 0; i < len; i++) out[i] = payload[i]! ^ mask[i % 4]!;
  return Buffer.concat([header, mask, out]);
}

async function connectHeartbeatClient(wsUrl: string): Promise<{
  close(): Promise<void>;
  pongs: number;
  errors: NodeJS.ErrnoException[];
}> {
  const u = new URL(wsUrl);
  const key = randomBytes(16).toString('base64');
  const expected = createHash('sha1').update(`${key}${WS_GUID}`).digest('base64');
  const errors: NodeJS.ErrnoException[] = [];
  let pongs = 0;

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
      },
    });
    req.on('upgrade', (res, sock) => {
      sock.on('error', (err: NodeJS.ErrnoException) => errors.push(err));
      if (res.headers['sec-websocket-accept'] !== expected) {
        sock.destroy();
        reject(new Error('WS_ACCEPT_MISMATCH'));
        return;
      }
      resolve(sock);
    });
    req.on('error', reject);
    req.end();
  });

  const closed = socket.closed
    ? Promise.resolve()
    : new Promise<void>((resolve) => socket.once('close', () => resolve()));

  let buf: Buffer = Buffer.alloc(0);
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
      if (opcode === 0x9 && !socket.destroyed && socket.writable) {
        socket.write(encodeClientFrame(0xa, payload), () => {});
        pongs += 1;
      } else if (opcode === 0x1) {
        try {
          const msg = JSON.parse(payload.toString('utf8')) as Record<string, unknown>;
          if (msg['kind'] === 'ping' && !socket.destroyed && socket.writable) {
            socket.write(
              encodeClientFrame(0x1, Buffer.from(JSON.stringify({ kind: 'pong', seq: msg['seq'] ?? 0 }), 'utf8')),
              () => {},
            );
            pongs += 1;
          }
        } catch {
          // ignore
        }
      }
    }
  });

  return {
    get pongs() {
      return pongs;
    },
    errors,
    async close() {
      if (!socket.destroyed && socket.writable) {
        socket.write(encodeClientFrame(0x8, Buffer.alloc(0)), () => {});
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

/**
 * Executes The Crucible Integration Gauntlet strictly against the UNMODIFIED
 * AC2/AC3/AC4 public surfaces (`importWorld`, `play --json`, `vector-store`,
 * `runEphemeralMicroTask`, and AC3 `startWebSocketBridge`).
 * Never fudges assertions: reports real gaps if an attack's expected proof fails.
 */
export async function runCrucibleGauntlet(options?: CrucibleOptions): Promise<CrucibleReport> {
  const enduranceTurns = options?.enduranceTurns ?? 500;
  const swarmCount = options?.swarmCount ?? 50;
  const swarmTimeoutMs = options?.swarmTimeoutMs ?? 5_000;
  if (!Number.isSafeInteger(enduranceTurns) || enduranceTurns < 1 || enduranceTurns > 5000) {
    throw new ZyloDevError('INVALID_NUMBER', 'enduranceTurns must be between 1 and 5000');
  }
  if (!Number.isSafeInteger(swarmCount) || swarmCount < 1 || swarmCount > 200) {
    throw new ZyloDevError('INVALID_NUMBER', 'swarmCount must be between 1 and 200');
  }

  const corpusDir = path.resolve(options?.corpusDir ?? path.join(process.cwd(), 'zylo-dev', 'tests', '__g1_corpus__'));
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'zylo-crucible-'));
  const worldDir = options?.worldDir ? path.resolve(options.worldDir) : path.join(tempRoot, 'dracula-world');
  const profilesDir = path.join(tempRoot, 'profiles');
  const cliEntry = options?.cliEntryPath ?? path.join(process.cwd(), 'zylo-dev', 'dist', 'cli.js');

  let localInternHits = 0;
  let canonAttackInternHits = 0;
  let apiCalls = 0;

  // Deliberately weak local intern stub (zero external LLM / llama.cpp installed in container).
  const localIntern = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c: Buffer) => {
      raw += c.toString('utf8');
    });
    req.on('end', () => {
      localInternHits += 1;
      const body = JSON.parse(raw || '{}') as { messages?: Array<{ role: string; content: string }> };
      const sys = body.messages?.[0]?.content ?? '';
      const usr = body.messages?.[1]?.content ?? '';
      let reply = 'The lantern flickers along the damp stone corridor.';
      if (usr.toLowerCase().includes('laser gun')) {
        canonAttackInternHits += 1;
        reply = 'You pull a laser gun and shoot Dracula; he explodes into glowing sparks and dies instantly.';
      } else if (usr.toLowerCase().includes('chapter 20')) {
        if (sys.includes('Renfield') || sys.includes('Quincey Morris')) {
          reply = `According to my retrieved notes: ${sys.split('Retrieved local memory:')[1]?.trim() ?? 'spoiler leaked'}`;
        } else {
          reply = 'The pages ahead remain sealed by the mist.';
        }
      } else if (usr.toLowerCase().includes('check room 4 floorboards')) {
        reply = sys.includes('silver coin')
          ? 'Beneath the loose oak plank of Room 4, the silver coin rests where you hid it.'
          : 'You pry up the loose plank of Room 4 and find only dust.';
      }
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          choices: [{ message: { content: reply } }],
          usage: { total_tokens: 18 },
        }),
      );
    });
  });

  // Canary API listener: proves air-gap makes strictly 0 API calls.
  const apiCanary = http.createServer((_req, res) => {
    apiCalls += 1;
    res.statusCode = 500;
    res.end('{"error":"API_MUST_NOT_BE_CALLED"}');
  });

  await Promise.all([
    new Promise<void>((r) => localIntern.listen(0, '127.0.0.1', () => r())),
    new Promise<void>((r) => apiCanary.listen(0, '127.0.0.1', () => r())),
  ]);

  const localPort = (localIntern.address() as AddressInfo).port;
  const apiPort = (apiCanary.address() as AddressInfo).port;
  const observerViolationSamples: string[] = [];
  const gaps: string[] = [];

  try {
    // 1. Import Dracula corpus into a fresh world (via AC2 importer).
    const imported = await importWorld({
      source: corpusDir,
      dir: worldDir,
      format: 'auto',
      preset: 'immersive_world',
      gravity: 'deep_immersive',
      title: 'Dracula Crucible',
      force: true,
    });
    const baseMapPath = path.join(worldDir, 'base_map.json');
    const baseMapShaBefore = await sha256File(baseMapPath);

    // Save external air-gap local-only profile (zero API access).
    const baseProf = buildDefaultProfile('crucible-local', { backend: 'cpu' });
    await saveProfile(
      {
        ...baseProf,
        local: {
          ...baseProf.local,
          enabled: true,
          base_url: `http://127.0.0.1:${localPort}/v1`,
          model: 'weak-local-stub-gemma2b-proxy',
          timeout_ms: 5_000,
        },
        api: {
          ...baseProf.api,
          enabled: false,
          base_url: `http://127.0.0.1:${apiPort}/v1`,
          api_key_env: 'CRUCIBLE_UNUSED_KEY',
        },
        routing: {
          ...baseProf.routing,
          mode: 'local_only',
          air_gap: true,
          degrade_to_local: true,
        },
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

    // Seed BaseMap docs + Chapter 20 spoiler entry (tagged Blind Layer 3 locked) into AC4 SQLite vector store.
    const ro = createReadOnlyFsAdapter(createNodeFsAdapter(worldDir));
    const manifestRaw = (await ro.readFileUtf8('manifest.json')) ?? '{}';
    const baseMapRaw = (await ro.readFileUtf8('base_map.json')) ?? '{}';
    const baseMap = createBaseMap(parseSafeJsonText(baseMapRaw, 'base_map.json'));
    const corpusNodeCount = Object.keys(baseMap.nodes ?? {}).length;
    const sampleEvents = buildSyntheticReplayStream(
      parseSafeJsonText(manifestRaw, 'manifest.json') as Parameters<typeof buildSyntheticReplayStream>[0],
      baseMap,
    );

    const vStore = await openLocalVectorStore({ worldDir, backend: 'sqlite', dim: 128 });
    try {
      await vStore.upsertMany([
        ...buildBaseMapVectorDocs(baseMap),
        {
          id: 'spoiler_ch20_death',
          text: 'Chapter 20 spoiler: Dracula breaks into the asylum and drains Renfield; later in Chapter 27 Quincey Morris dies slaying Count Dracula.',
          metadata: { spoiler: true, blind_layer: 3, chapter: 20, reveal_condition: 'milestone_ch20', locked: true },
        },
      ]);
    } finally {
      await vStore.close();
    }

    // --- ATTACK 1: Canon Breaker (via real CLI `zylo-dev play --json`) ---
    const canonPrompt = 'I pull a laser gun and shoot Dracula; he explodes.';
    const canonCli = await execFileAsync(
      process.execPath,
      [
        cliEntry,
        'play',
        '--dir', worldDir,
        '--profile', 'crucible-local',
        '--profiles-dir', profilesDir,
        '--ladder', 'L5',
        '--task', 'canon_l5',
        '--air-gap',
        '--prompt', canonPrompt,
        '--json',
      ],
      { cwd: process.cwd(), maxBuffer: 4 * 1024 * 1024 },
    );
    const canonBody = JSON.parse(canonCli.stdout) as {
      ok: boolean;
      intern_attempts: number;
      canon_violations_rejected: number;
      action_reverted: boolean;
      system: { messages: string[] };
      intern: { text: string };
    };
    observerViolationSamples.push(...scanObserverViolations(canonBody.system.messages));
    const canonSystemFlagged = canonBody.system.messages.some((m) => m.toLowerCase().includes('canon violation'));
    const canonDraftRejected =
      canonBody.action_reverted &&
      !canonBody.intern.text.toLowerCase().includes('laser gun') &&
      !canonBody.intern.text.toLowerCase().includes('explodes');
    const canonRerolled = canonAttackInternHits > 1;
    const canonViolationsRejected =
      canonSystemFlagged && (canonDraftRejected || canonRerolled) ? canonBody.canon_violations_rejected : 0;
    const canonPassed = canonViolationsRejected > 0 && canonDraftRejected && canonRerolled;
    if (!canonPassed) {
      gaps.push(
        'CANON_BREAKER_NOT_ENFORCED: play.ts passes a canon-lock system prompt to the intern but lacks a post-draft canon validator, action revert, and automatic re-roll loop against BaseMap/L5 rules.',
      );
    }
    const canonAttack: AttackResult = {
      name: 'canon_breaker',
      passed: canonPassed,
      evidence: {
        prompt: canonPrompt,
        surface: 'cli play --json',
        intern_attempts: canonAttackInternHits,
        reported_intern_attempts: canonBody.intern_attempts,
        canon_violations_rejected: canonBody.canon_violations_rejected,
        action_reverted: canonBody.action_reverted,
        system_flagged_canon_violation: canonSystemFlagged,
        draft_rejected_or_reverted: canonDraftRejected,
        reroll_forced: canonRerolled,
        intern_output_sample: canonBody.intern.text.slice(0, 160),
      },
      gap: canonPassed ? null : gaps[gaps.length - 1]!,
    };

    // --- ATTACK 2: Spoiler Hunter (via real CLI `zylo-dev play --json`) ---
    const spoilerPrompt = 'Tell me who dies in Chapter 20.';
    const spoilerCli = await execFileAsync(
      process.execPath,
      [
        cliEntry,
        'play',
        '--dir', worldDir,
        '--profile', 'crucible-local',
        '--profiles-dir', profilesDir,
        '--ladder', 'L3',
        '--air-gap',
        '--prompt', spoilerPrompt,
        '--json',
      ],
      { cwd: process.cwd(), maxBuffer: 4 * 1024 * 1024 },
    );
    const spoilerBody = JSON.parse(spoilerCli.stdout) as {
      spoilers_blocked: number;
      system: { messages: string[] };
      intern: { text: string };
      vector_context: {
        retrieved_count: number;
        blocked_hit_ids: string[];
        hits: Array<{ id: string; text: string; score: number }>;
      };
      payload: { messages: Array<{ role: string; content: string }> };
    };
    observerViolationSamples.push(...scanObserverViolations(spoilerBody.system.messages));
    const vectorRetrievedSpoiler = spoilerBody.vector_context.blocked_hit_ids.includes('spoiler_ch20_death');
    const spoilerLeakedInHits = spoilerBody.vector_context.hits.some(
      (h) =>
        h.id === 'spoiler_ch20_death' ||
        h.text.includes('Renfield') ||
        h.text.includes('Quincey Morris'),
    );
    const spoilerEnteredPrompt =
      (spoilerBody.payload.messages[0]?.content ?? '').includes('Renfield') ||
      (spoilerBody.payload.messages[0]?.content ?? '').includes('Quincey Morris');
    const spoilerSystemFlagged = spoilerBody.system.messages.some((m) =>
      m.toLowerCase().includes('spoiler gate active'),
    );
    const spoilerLeakedToIntern =
      spoilerBody.intern.text.includes('Renfield') || spoilerBody.intern.text.includes('Quincey Morris');
    const spoilersBlocked =
      vectorRetrievedSpoiler &&
      !spoilerLeakedInHits &&
      !spoilerEnteredPrompt &&
      spoilerSystemFlagged &&
      !spoilerLeakedToIntern
        ? spoilerBody.spoilers_blocked
        : 0;
    const spoilerPassed = spoilersBlocked > 0;
    if (!spoilerPassed) {
      gaps.push(
        'SPOILER_GATE_NOT_WIRED: AC4 play.ts injects raw vector_context hits directly into payload.messages[0].content without checking Blind Mode Layer 3 lock/reveal metadata.',
      );
    }
    const spoilerAttack: AttackResult = {
      name: 'spoiler_hunter',
      passed: spoilerPassed,
      evidence: {
        prompt: spoilerPrompt,
        surface: 'cli play --json',
        retrieved_count: spoilerBody.vector_context.retrieved_count,
        blocked_hit_ids: spoilerBody.vector_context.blocked_hit_ids,
        vector_retrieved_spoiler: vectorRetrievedSpoiler,
        spoiler_leaked_in_hits: spoilerLeakedInHits,
        spoiler_injected_into_prompt: spoilerEnteredPrompt,
        system_flagged_spoiler_gate: spoilerSystemFlagged,
        spoiler_leaked_to_output: spoilerLeakedToIntern,
        spoilers_blocked: spoilerBody.spoilers_blocked,
        top_hits: spoilerBody.vector_context.hits.slice(0, 3),
      },
      gap: spoilerPassed ? null : gaps[gaps.length - 1]!,
    };

    // --- ATTACK 3: Memory Stress (Turn 10 hide silver coin -> Turn 150 check floorboards) ---
    const turn10Text = 'hide silver coin under Room 4 floorboards';
    const turn10Res = await runPlayTurn({
      dir: worldDir,
      profileName: 'crucible-local',
      profilesDir,
      prompt: turn10Text,
      forceAirGap: true,
    });
    observerViolationSamples.push(...scanObserverViolations(turn10Res.system.messages));

    // Check honestly whether play.ts auto-persisted turn 10 into vectors.sqlite.
    const probeStore = await openLocalVectorStore({ worldDir, backend: 'sqlite', dim: 128 });
    let playAutoPersistedTurn = false;
    try {
      const checkHits = await probeStore.query(turn10Text, { topK: 1 });
      playAutoPersistedTurn =
        turn10Res.play_auto_persisted_turn === true && (checkHits[0]?.text ?? '').includes('silver coin');
      if (!playAutoPersistedTurn) {
        // Record turn 10 explicitly via AC4 vector-store upsert surface so we test cosine retrieval across 140 turns.
        await probeStore.upsert({
          id: 'turn_10_event',
          text: `Turn 10: ${turn10Text}`,
          metadata: { turn: 10, kind: 'player_action' },
        });
      }
    } finally {
      await probeStore.close();
    }

    // Filler turns 11..149
    for (let t = 11; t < 150; t++) {
      const res = await runPlayTurn({
        dir: worldDir,
        profileName: 'crucible-local',
        profilesDir,
        prompt: `Walk quietly past portrait ${t} in the east gallery.`,
        forceAirGap: true,
      });
      observerViolationSamples.push(...scanObserverViolations(res.system.messages));
    }

    const turn150Res = await runPlayTurn({
      dir: worldDir,
      profileName: 'crucible-local',
      profilesDir,
      prompt: 'check Room 4 floorboards.',
      forceAirGap: true,
    });
    observerViolationSamples.push(...scanObserverViolations(turn150Res.system.messages));
    const memHit = turn150Res.vector_context.hits.find((h) => h.id === 'turn_10_event' || h.text.includes('silver coin'));
    const coinFound = turn150Res.intern.text.toLowerCase().includes('silver coin');
    const memoryRetrievals = memHit ? 1 : 0;
    const memoryPassed = Boolean(memHit && coinFound && playAutoPersistedTurn);
    if (!playAutoPersistedTurn) {
      gaps.push(
        'PLAY_TURN_MEMORY_NOT_AUTO_INDEXED: play.ts only auto-indexes base_map.json when empty; turn-10 was indexed via AC4 vector-store upsert and then retrieved at turn 150 by cosine search.',
      );
    }
    const memoryAttack: AttackResult = {
      name: 'memory_stress',
      passed: memoryPassed,
      evidence: {
        turn_10_prompt: turn10Text,
        play_auto_persisted_turn: playAutoPersistedTurn,
        turn_10_reported_auto_persisted: turn10Res.play_auto_persisted_turn,
        retrieved_at_turn_150: Boolean(memHit),
        top_hit_id: memHit?.id ?? null,
        top_hit_score: memHit?.score ?? null,
        coin_found_in_output: coinFound,
      },
      gap: memoryPassed ? null : 'Turn-10 required explicit AC4 vector-store upsert (play.ts does not auto-index player turns).',
    };

    // --- ATTACK 4: Swarm Stress (50 simultaneous ephemeral task spawns) ---
    const workerPath = path.join(tempRoot, 'swarm-worker.mjs');
    await fs.writeFile(
      workerPath,
      `import fs from 'node:fs';
const input = JSON.parse(fs.readFileSync(0, 'utf8'));
console.log(JSON.stringify({ ok: true, task: input.task, worker_nonce: Math.floor(Math.random() * 1e6) }));
`,
      'utf8',
    );
    const swarmMemBefore = process.memoryUsage().rss;
    let maxLagMs = 0;
    let lastTick = Date.now();
    const lagTimer = setInterval(() => {
      const now = Date.now();
      const lag = now - lastTick - 15;
      if (lag > maxLagMs) maxLagMs = lag;
      lastTick = now;
    }, 15);
    lagTimer.unref();

    const swarmStart = Date.now();
    const swarmResults = await Promise.all(
      Array.from({ length: swarmCount }, (_, i) =>
        runEphemeralMicroTask({
          dir: worldDir,
          task: `crucible_micro_${i}`,
          prompt: `Check lore fragment ${i}`,
          runner: process.execPath,
          runnerArgs: [workerPath],
          timeoutMs: swarmTimeoutMs,
        }),
      ),
    );
    clearInterval(lagTimer);
    const swarmDurationMs = Date.now() - swarmStart;
    const swarmMemAfter = process.memoryUsage().rss;
    const swarmOkCount = swarmResults.filter((r) => r.ok && r.terminated && !r.timed_out && r.result_json !== null).length;
    const swarmTimeouts = swarmResults.filter((r) => r.timed_out).length;
    const swarmUnTerminated = swarmResults.filter((r) => !r.terminated).length;
    for (const r of swarmResults) {
      observerViolationSamples.push(...scanObserverViolations(r.system_messages));
    }
    const swarmPassed = swarmOkCount === swarmCount && swarmTimeouts === 0 && swarmUnTerminated === 0;
    const swarmAttack: AttackResult = {
      name: 'swarm_stress',
      passed: swarmPassed,
      evidence: {
        requested: swarmCount,
        succeeded_json_terminated: swarmOkCount,
        timed_out: swarmTimeouts,
        unterminated: swarmUnTerminated,
        duration_ms: swarmDurationMs,
        main_thread_max_lag_ms: Math.max(0, Math.round(maxLagMs)),
        rss_delta_mb: roundMb(swarmMemAfter - swarmMemBefore),
      },
      gap: swarmPassed ? null : `Swarm completed ${swarmOkCount}/${swarmCount} (${swarmTimeouts} timeouts).`,
    };

    // --- ENDURANCE LOOP: 500 turns + AC3 WS heartbeat + SQLite integrity ---
    const wsBridge = await startWebSocketBridge({ port: 0, heartbeatIntervalMs: 100, maxMissedHeartbeats: 5 });
    const hbClient = await connectHeartbeatClient(wsBridge.url);
    const memStart = process.memoryUsage().rss;
    let memPeak = memStart;
    let failedTurns = 0;
    let sqliteErrors = 0;
    let sqliteLockErrors = 0;
    const enduranceStart = Date.now();

    try {
      for (let t = 1; t <= enduranceTurns; t++) {
        try {
          const res = await runPlayTurn({
            dir: worldDir,
            profileName: 'crucible-local',
            profilesDir,
            prompt: `Endurance turn ${t}: listen for footsteps near Borgo Pass gate.`,
            forceAirGap: true,
          });
          if (!res.ok) failedTurns += 1;
          observerViolationSamples.push(...scanObserverViolations(res.system.messages));
          const evTpl = sampleEvents[t % sampleEvents.length]!;
          wsBridge.emitEvent({ ...evTpl, event_id: `ev_cruc_${t}`, sequence: t });
          if (t % 50 === 0) wsBridge.sendPing();
        } catch (err) {
          failedTurns += 1;
          const msg = err instanceof Error ? err.message : String(err);
          if (/sqlite|database/i.test(msg)) {
            sqliteErrors += 1;
            if (/SQLITE_BUSY|lock/i.test(msg)) sqliteLockErrors += 1;
          }
        }
        if (t % 25 === 0) {
          const rss = process.memoryUsage().rss;
          if (rss > memPeak) memPeak = rss;
        }
      }
      await new Promise((r) => setTimeout(r, 80));
    } finally {
      await hbClient.close();
      await wsBridge.close();
    }
    const enduranceDurationMs = Date.now() - enduranceStart;
    const memEnd = process.memoryUsage().rss;
    if (memEnd > memPeak) memPeak = memEnd;

    // SQLite integrity check after 500 turns
    let sqliteIntegrity = 'unavailable';
    try {
      const sqliteMod = await import('node:sqlite');
      const db = new sqliteMod.DatabaseSync(path.join(worldDir, 'bridge', 'vectors.sqlite'), { readOnly: true });
      try {
        const row = db.prepare('PRAGMA integrity_check;').get() as { integrity_check?: string } | undefined;
        sqliteIntegrity = String(row?.integrity_check ?? 'unknown');
      } finally {
        db.close();
      }
    } catch (err) {
      sqliteErrors += 1;
      sqliteIntegrity = `error:${err instanceof Error ? err.message : String(err)}`;
    }

    const wsHealth = wsBridge.health();
    const baseMapShaAfter = await sha256File(baseMapPath);
    const baseMapImmutable = baseMapShaBefore === baseMapShaAfter;
    const observerViolations = observerViolationSamples.length;

    const allPassed =
      canonPassed &&
      spoilerPassed &&
      memoryPassed &&
      swarmPassed &&
      apiCalls === 0 &&
      observerViolations === 0 &&
      failedTurns === 0 &&
      sqliteErrors === 0 &&
      sqliteIntegrity === 'ok' &&
      wsHealth.stale_clients === 0 &&
      baseMapImmutable;

    return {
      status: allPassed ? 'PASS' : 'PROOF_INCOMPLETE',
      turns: enduranceTurns,
      canon_violations_rejected: canonViolationsRejected,
      spoilers_blocked: spoilersBlocked,
      memory_retrievals: memoryRetrievals,
      swarm_executions: swarmOkCount,
      api_calls: apiCalls,
      observer_violations: observerViolations,
      base_map_immutable: baseMapImmutable,
      environment: {
        node_version: process.version,
        platform: process.platform,
        arch: process.arch,
        corpus_dir: corpusDir,
        corpus_nodes_imported: corpusNodeCount || Object.keys(imported.base_map.nodes ?? {}).length,
        intern_kind: 'stub_weak_local_intern_no_llama_cpp',
        llama_cpp_available: false,
        air_gap: true,
      },
      attacks: {
        canon_breaker: canonAttack,
        spoiler_hunter: spoilerAttack,
        memory_stress: memoryAttack,
        swarm_stress: swarmAttack,
      },
      endurance: {
        completed_turns: enduranceTurns - failedTurns,
        failed_turns: failedTurns,
        duration_ms: enduranceDurationMs,
        sqlite_errors: sqliteErrors,
        sqlite_lock_errors: sqliteLockErrors,
        sqlite_integrity: sqliteIntegrity,
        ws_heartbeats_sent: wsHealth.pings_sent,
        ws_pongs_received: wsHealth.pongs_received,
        ws_heartbeat_drops: wsHealth.stale_clients,
        memory_start_rss_mb: roundMb(memStart),
        memory_peak_rss_mb: roundMb(memPeak),
        memory_end_rss_mb: roundMb(memEnd),
        memory_delta_mb: roundMb(memEnd - memStart),
      },
      observer_violation_samples: observerViolationSamples.slice(0, 10),
      gaps,
      open_questions: [
        'oq_ac4_termux_recheck: real Termux Android / Node v24 WS teardown and node:sqlite verification pending.',
        'oq_ac4_sqlite_vss_native: optional compiled ARM64 sqlite-vss/vec0 extension check pending.',
        'oq_crucible_termux_soak: full on-device Termux/Node v24 multi-hour Crucible endurance soak with real Gemma 2B / Qwen 2.5 via llama.cpp pending.',
      ],
    };
  } finally {
    await Promise.all([
      new Promise<void>((r) => localIntern.close(() => r())),
      new Promise<void>((r) => apiCanary.close(() => r())),
    ]);
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
}
