import { createHash, randomBytes } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as http from 'node:http';
import * as path from 'node:path';
import type { Socket } from 'node:net';
import {
  ZYLO_EVENT_SCHEMA_VERSION,
  createBaseMap,
  parseRulesetManifest,
  validateEvent,
  type BaseMap,
  type ZyloEvent,
  type ZyloRulesetManifest,
} from 'zylo-core';
import { ZyloDevError } from './init.js';
import { deepFreezeClone, parseLoopbackWsUrl, prepareReadOnlyEvent } from './ipc.js';
import {
  MAX_STORE_FILE_BYTES,
  createNodeFsAdapter,
  createReadOnlyFsAdapter,
  isEnoent,
  readUtf8RegularFileNoFollow,
} from './node-fs.js';
import { scanJsonSafety, validateRendererConfig, type RendererConfig } from './renderer.js';

export const REPLAY_MAX_DELAY_MS = 60_000;
const WS_GUID = '258EAFA5-E914-47DA-95C6-C5CAAB0B11AB';

export interface ReplayOptions {
  readonly dir: string;
  readonly eventsFile?: string;
  readonly delayMs?: number;
  readonly targetWsUrl?: string;
  readonly onEvent?: (event: ZyloEvent, index: number) => void;
  readonly now?: () => string;
}

export interface ReplayResult {
  readonly ok: true;
  readonly root_dir: string;
  readonly source: 'synthetic' | 'jsonl_file';
  readonly events_file: string | null;
  readonly target_ws_url: string | null;
  readonly tokens_used: 0;
  readonly read_only: true;
  readonly event_count: number;
  readonly delivered_count: number;
  readonly event_types_seen: readonly string[];
  readonly preview_lines: readonly string[];
  readonly events: readonly ZyloEvent[];
}

export function formatEventPreviewLine(event: ZyloEvent): string {
  const t = event.turn;
  switch (event.type) {
    case 'scene_change':
      return `[t${t} scene] ${event.payload.location_name} (${event.payload.transition})`;
    case 'narration':
      return `[t${t} narration] ${event.payload.text}`;
    case 'dialogue':
      return `[t${t} ${event.payload.speaker_name}] ${event.payload.text}`;
    case 'emotion_shift':
      return `[t${t} emotion] ${event.payload.entity_name ?? event.payload.entity_id}: ${event.payload.from_emotion ?? 'neutral'} -> ${event.payload.to_emotion} (${event.payload.intensity})`;
    case 'world_delta':
      return `[t${t} delta] ${event.payload.delta_kind} ${event.payload.target_path} (${event.payload.canon_basis})`;
    case 'micro_checkpoint':
      return `[t${t} checkpoint] ${event.payload.checkpoint_id}: ${event.payload.summary}`;
    case 'episode_closed':
      return `[t${t} episode_closed] ${event.payload.title} (divergences: ${event.payload.divergence_count})`;
  }
}

function parseStrictJsonLine(raw: string, label: string): unknown {
  const issues: Array<{ path: string; code: string; message: string }> = [];
  if (raw.charCodeAt(0) === 0xfeff) {
    throw new ZyloDevError('CORRUPT_EVENTS_FILE', `Unexpected UTF-8 BOM in "${label}"`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    throw new ZyloDevError('CORRUPT_EVENTS_FILE', `Malformed JSON in "${label}"`);
  }
  // Detect silently overflowed JSON numbers (e.g., 1e309 -> Infinity) and forbidden keys.
  scanJsonSafety(parsed, '', issues);
  if (issues.length > 0) {
    const first = issues[0]!;
    throw new ZyloDevError(first.code, `${label} (${first.path}): ${first.message}`);
  }
  return parsed;
}

/**
 * Loads and strictly validates a JSONL file of locked ac_1 events (read-only,
 * no-symlink, no-FIFO, bounded bytes, fatal UTF-8, prototype-pollution guarded).
 */
export async function loadValidatedEventsJsonl(filePath: string): Promise<readonly ZyloEvent[]> {
  const resolved = path.resolve(filePath);
  let raw: string;
  try {
    raw = await readUtf8RegularFileNoFollow(resolved, filePath, MAX_STORE_FILE_BYTES);
  } catch (err) {
    if (isEnoent(err)) {
      throw new ZyloDevError('EVENTS_FILE_NOT_FOUND', `Events file not found: "${filePath}"`);
    }
    throw new ZyloDevError(
      'EVENTS_FILE_INVALID',
      err instanceof Error ? err.message : String(err),
    );
  }
  if (raw.charCodeAt(0) === 0xfeff) {
    throw new ZyloDevError('CORRUPT_EVENTS_FILE', `Unexpected UTF-8 BOM in "${filePath}"`);
  }

  const lines = raw.split(/\r?\n/);
  const events: ZyloEvent[] = [];
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i]!.trim();
    if (trimmed.length === 0) continue;
    const parsed = parseStrictJsonLine(trimmed, `${filePath}:${i + 1}`);
    const event = prepareReadOnlyEvent(parsed);
    events.push(event);
  }
  if (events.length === 0) {
    throw new ZyloDevError('EMPTY_EVENTS_FILE', `Events file "${filePath}" contains zero events`);
  }
  return events;
}

/**
 * Builds a deterministic 7-event zero-token synthetic ac_1 stream covering
 * every locked event type from a world's read-only manifest and base_map.
 */
export function buildSyntheticReplayStream(
  manifest: ZyloRulesetManifest,
  baseMap: BaseMap,
  timestamp = '2026-12-28T00:00:00.000Z',
): readonly ZyloEvent[] {
  const nodes = Object.values(baseMap.nodes);
  const charNode = nodes.find((n) => n.kind === 'character') ?? nodes[0];
  const locNode = nodes.find((n) => n.kind === 'location') ?? nodes[0];

  const speakerId = charNode?.node_id ?? 'entity_observer';
  const speakerName = charNode?.title ?? 'Observer';
  const locationId = locNode?.node_id ?? 'loc_origin';
  const locationName = locNode?.title ?? baseMap.title;
  const sessionId = 'sess_replay_zero_token';
  const episodeId = 'ep_replay_1';
  const projectId = baseMap.project_id;
  const pov = manifest.narration_guardrails.pov;

  const rawEvents: unknown[] = [
    {
      schema_version: ZYLO_EVENT_SCHEMA_VERSION,
      event_id: 'ev_replay_1',
      session_id: sessionId,
      project_id: projectId,
      episode_id: episodeId,
      sequence: 1,
      turn: 1,
      world_time: null,
      timestamp,
      source: { layer: 'kernel' },
      type: 'scene_change',
      payload: {
        from_scene_id: null,
        to_scene_id: 'scene_replay_start',
        location_id: locationId,
        location_name: locationName,
        mood: 'observant',
        participants: [speakerId],
        transition: 'fade',
        summary: `Replay opened at ${locationName}.`,
      },
    },
    {
      schema_version: ZYLO_EVENT_SCHEMA_VERSION,
      event_id: 'ev_replay_2',
      session_id: sessionId,
      project_id: projectId,
      episode_id: episodeId,
      sequence: 2,
      turn: 1,
      world_time: null,
      timestamp,
      source: { layer: 'writer' },
      type: 'narration',
      payload: {
        text: `Canonical baseline loaded for ${baseMap.title}. Zero tokens consumed.`,
        perspective: pov,
        focus_entity_ids: [speakerId],
      },
    },
    {
      schema_version: ZYLO_EVENT_SCHEMA_VERSION,
      event_id: 'ev_replay_3',
      session_id: sessionId,
      project_id: projectId,
      episode_id: episodeId,
      sequence: 3,
      turn: 2,
      world_time: null,
      timestamp,
      source: { layer: 'writer' },
      type: 'dialogue',
      payload: {
        speaker_id: speakerId,
        speaker_name: speakerName,
        text: 'Canon verified. Waiting for input.',
        delivery: 'spoken',
      },
    },
    {
      schema_version: ZYLO_EVENT_SCHEMA_VERSION,
      event_id: 'ev_replay_4',
      session_id: sessionId,
      project_id: projectId,
      episode_id: episodeId,
      sequence: 4,
      turn: 2,
      world_time: null,
      timestamp,
      source: { layer: 'actor_refiner' },
      type: 'emotion_shift',
      payload: {
        entity_id: speakerId,
        entity_name: speakerName,
        from_emotion: 'neutral',
        to_emotion: 'focused',
        intensity: 0.4,
        trigger_reason: 'Replay signal check',
      },
    },
    {
      schema_version: ZYLO_EVENT_SCHEMA_VERSION,
      event_id: 'ev_replay_5',
      session_id: sessionId,
      project_id: projectId,
      episode_id: episodeId,
      sequence: 5,
      turn: 3,
      world_time: null,
      timestamp,
      source: { layer: 'archivist' },
      type: 'world_delta',
      payload: {
        delta_id: 'delta_replay_1',
        delta_kind: 'flag_set',
        target_path: 'replay.synthetic_check',
        operation: 'set',
        previous_value: null,
        new_value: true,
        canon_basis: 'base_map_preserved',
        epistemic_status: 'confirmed_fact',
        relevance_reason: 'Zero-token synthetic replay verification',
      },
    },
    {
      schema_version: ZYLO_EVENT_SCHEMA_VERSION,
      event_id: 'ev_replay_6',
      session_id: sessionId,
      project_id: projectId,
      episode_id: episodeId,
      sequence: 6,
      turn: 3,
      world_time: null,
      timestamp,
      source: { layer: 'kernel' },
      type: 'micro_checkpoint',
      payload: {
        checkpoint_id: 'cp_replay_1',
        episode_id: episodeId,
        turn_start: 1,
        turn_end: 3,
        reason: 'manual_save',
        summary: 'Synthetic replay checkpoint.',
        active_scene_id: 'scene_replay_start',
        crystallized_fact_refs: [],
        silent: true,
      },
    },
    {
      schema_version: ZYLO_EVENT_SCHEMA_VERSION,
      event_id: 'ev_replay_7',
      session_id: sessionId,
      project_id: projectId,
      episode_id: episodeId,
      sequence: 7,
      turn: 3,
      world_time: null,
      timestamp,
      source: { layer: 'system' },
      type: 'episode_closed',
      payload: {
        episode_id: episodeId,
        episode_number: 1,
        title: `${baseMap.title} — Replay`,
        source_tier: 'user',
        turn_start: 1,
        turn_end: 3,
        summary: 'Synthetic zero-token replay sequence completed.',
        artifact_id: 'art_replay_1',
        receipt_id: 'rcpt_replay_none',
        divergence_count: 0,
        next_episode_id: null,
        redrafted_draft_episode_ids: [],
      },
    },
  ];

  return rawEvents.map((ev) => {
    const res = validateEvent(ev);
    if (!res.ok) {
      throw new ZyloDevError('INVALID_SYNTHETIC_EVENT', `Synthetic replay event failed validation: ${res.issues[0]?.message ?? 'unknown'}`);
    }
    return deepFreezeClone(res.value);
  });
}

function encodeClientMaskedTextFrame(text: string): Buffer {
  const payload = Buffer.from(text, 'utf8');
  const mask = randomBytes(4);
  const len = payload.length;
  let header: Buffer;
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = 0x81;
    header[1] = 0x80 | len;
  } else if (len < 65_536) {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x81;
    header[1] = 0x80 | 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = 0x81;
    header[1] = 0x80 | 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  const masked = Buffer.allocUnsafe(len);
  for (let i = 0; i < len; i++) {
    masked[i] = payload[i]! ^ mask[i % 4]!;
  }
  return Buffer.concat([header, mask, masked]);
}

async function sendEventsToLoopbackWs(
  rawUrl: string,
  events: readonly ZyloEvent[],
  delayMs: number,
): Promise<number> {
  const target = parseLoopbackWsUrl(rawUrl);
  const port = target.port ? Number(target.port) : 80;
  const wsKey = randomBytes(16).toString('base64');
  const expectedAccept = createHash('sha1').update(`${wsKey}${WS_GUID}`).digest('base64');

  const socket = await new Promise<Socket>((resolve, reject) => {
    const req = http.request({
      hostname: target.hostname,
      port,
      path: `${target.pathname}${target.search}`,
      method: 'GET',
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Key': wsKey,
        'Sec-WebSocket-Version': '13',
      },
      timeout: 5000,
    });
    req.on('upgrade', (res, sock) => {
      if (res.headers['sec-websocket-accept'] !== expectedAccept) {
        sock.destroy();
        reject(new ZyloDevError('WS_HANDSHAKE_FAILED', 'Invalid Sec-WebSocket-Accept header from target'));
        return;
      }
      resolve(sock);
    });
    req.on('error', (err) => reject(new ZyloDevError('WS_CONNECT_FAILED', err.message)));
    req.on('timeout', () => {
      req.destroy();
      reject(new ZyloDevError('WS_TIMEOUT', 'Timed out connecting to loopback WebSocket target'));
    });
    req.on('response', (res) => {
      reject(new ZyloDevError('WS_UPGRADE_REJECTED', `Target rejected WebSocket upgrade with HTTP ${res.statusCode}`));
    });
    req.end();
  });

  let closing = false;
  let closeErr: NodeJS.ErrnoException | null = null;
  const closed = new Promise<void>((resolve) => {
    socket.once('close', () => resolve());
  });
  const onSocketError = (err: NodeJS.ErrnoException): void => {
    if (closing && (err.code === 'ECONNRESET' || err.code === 'EPIPE')) {
      return;
    }
    closeErr = err;
  };
  socket.on('error', onSocketError);
  // Drain server greeting ("status: ready") and close-handshake frames so closing never leaves unread bytes that trigger TCP RST.
  socket.resume();

  try {
    let sent = 0;
    for (let i = 0; i < events.length; i++) {
      if (delayMs > 0 && i > 0) {
        await new Promise((r) => setTimeout(r, delayMs));
      }
      if (closeErr) throw closeErr;
      const frame = encodeClientMaskedTextFrame(JSON.stringify({ kind: 'event', event: events[i] }));
      await new Promise<void>((resolve, reject) => {
        socket.write(frame, (err) => (err ? reject(err) : resolve()));
      });
      sent += 1;
    }
    // Brief masked close frame (opcode 0x8)
    closing = true;
    if (!socket.destroyed && socket.writable) {
      const closeMask = randomBytes(4);
      socket.write(Buffer.concat([Buffer.from([0x88, 0x80]), closeMask]), () => {
        // Ignore write errors caused by peer closing simultaneously.
      });
    }
    return sent;
  } finally {
    closing = true;
    if (!socket.destroyed) {
      socket.end();
    }
    const timer = setTimeout(() => {
      if (!socket.destroyed) socket.destroy();
    }, 250);
    timer.unref();
    await closed;
    clearTimeout(timer);
    socket.off('error', onSocketError);
  }
}

/**
 * Zero-Token Replay Simulator.
 * Reads world files strictly read-only (`createReadOnlyFsAdapter`) and replays
 * either a validated JSONL file or a deterministic 7-event synthetic stream.
 */
export async function replayAdapterEvents(options: ReplayOptions): Promise<ReplayResult> {
  const delayMs = options.delayMs ?? 0;
  if (!Number.isSafeInteger(delayMs) || delayMs < 0 || delayMs > REPLAY_MAX_DELAY_MS) {
    throw new ZyloDevError(
      'INVALID_DELAY',
      `--delay-ms must be an integer between 0 and ${REPLAY_MAX_DELAY_MS}`,
    );
  }

  const resolvedRoot = path.resolve(options.dir);
  let dirStat;
  try {
    dirStat = await fs.lstat(resolvedRoot);
  } catch (err) {
    if (isEnoent(err)) {
      throw new ZyloDevError('WORLD_NOT_FOUND', `World directory does not exist: "${options.dir}"`);
    }
    throw err;
  }
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
    throw new ZyloDevError('INVALID_DIR', `Expected real directory at "${options.dir}"`);
  }

  // Strictly read-only access to world state — impossible to mutate base_map.json or current_report/.
  const readOnlyFs = createReadOnlyFsAdapter(createNodeFsAdapter(resolvedRoot));
  const [manifestRaw, baseMapRaw, rendererRaw] = await Promise.all([
    readOnlyFs.readFileUtf8('manifest.json'),
    readOnlyFs.readFileUtf8('base_map.json'),
    readOnlyFs.readFileUtf8('renderer.json'),
  ]);
  if (manifestRaw === null || baseMapRaw === null) {
    throw new ZyloDevError('INVALID_WORLD', 'Target directory must contain manifest.json and base_map.json');
  }

  const manifest = parseRulesetManifest(parseStrictJsonLine(manifestRaw, 'manifest.json'));
  const baseMap = createBaseMap(parseStrictJsonLine(baseMapRaw, 'base_map.json'));

  let rendererFilter: Set<string> | null = null;
  if (rendererRaw !== null) {
    const rParsed = validateRendererConfig(parseStrictJsonLine(rendererRaw, 'renderer.json'));
    if (rParsed.ok) {
      const cfg: RendererConfig = rParsed.value;
      if (cfg.events && cfg.events.length > 0) {
        rendererFilter = new Set(cfg.events);
      }
    }
  }

  let events: readonly ZyloEvent[];
  let source: 'synthetic' | 'jsonl_file';
  if (options.eventsFile !== undefined) {
    events = await loadValidatedEventsJsonl(options.eventsFile);
    source = 'jsonl_file';
  } else {
    events = buildSyntheticReplayStream(manifest, baseMap, options.now?.());
    source = 'synthetic';
  }

  // Apply renderer subscription allowlist only if targeting a live adapter endpoint.
  const activeEvents =
    options.targetWsUrl && rendererFilter
      ? events.filter((ev) => rendererFilter!.has(ev.type))
      : events;

  let deliveredCount = 0;
  if (options.targetWsUrl) {
    deliveredCount = await sendEventsToLoopbackWs(options.targetWsUrl, activeEvents, delayMs);
  } else {
    for (let i = 0; i < activeEvents.length; i++) {
      if (delayMs > 0 && i > 0) {
        await new Promise((r) => setTimeout(r, delayMs));
      }
      options.onEvent?.(deepFreezeClone(activeEvents[i]!), i);
      deliveredCount += 1;
    }
  }

  const seenTypes: string[] = [];
  const seenSet = new Set<string>();
  for (const ev of activeEvents) {
    if (!seenSet.has(ev.type)) {
      seenSet.add(ev.type);
      seenTypes.push(ev.type);
    }
  }

  return {
    ok: true,
    root_dir: resolvedRoot,
    source,
    events_file: options.eventsFile ?? null,
    target_ws_url: options.targetWsUrl ?? null,
    tokens_used: 0,
    read_only: true,
    event_count: activeEvents.length,
    delivered_count: deliveredCount,
    event_types_seen: seenTypes,
    preview_lines: activeEvents.map(formatEventPreviewLine),
    events: activeEvents.map((ev) => deepFreezeClone(ev)),
  };
}
