import { createHash } from 'node:crypto';
import * as http from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import type { Readable, Writable } from 'node:stream';
import { validateEvent, type ZyloEvent } from 'zylo-core';
import { ZyloDevError } from './init.js';
import { RENDERER_ALLOWED_HOSTS, isPlainObject, type RendererAllowedHost } from './renderer.js';

export const IPC_DEFAULT_HEARTBEAT_MS = 1000;
export const IPC_MIN_HEARTBEAT_MS = 25;
export const IPC_MAX_HEARTBEAT_MS = 60_000;
export const IPC_DEFAULT_MAX_MISSED_HEARTBEATS = 3;
export const IPC_MAX_CLIENTS = 32;
export const IPC_MAX_WS_FRAME_BYTES = 1024 * 1024;
export const IPC_MAX_HTTP_BODY_BYTES = 4096;

const WS_GUID = '258EAFA5-E914-47DA-95C6-C5CAAB0B11AB';

export type IpcWireFrame =
  | { readonly kind: 'event'; readonly event: ZyloEvent }
  | { readonly kind: 'ping'; readonly seq: number; readonly ts: string }
  | { readonly kind: 'pong'; readonly seq: number; readonly ts: string; readonly status: 'alive' }
  | { readonly kind: 'status'; readonly status: 'ready' | 'stale' | 'closing'; readonly ts: string };

export interface BridgeHealthSnapshot {
  readonly ok: true;
  readonly status: 'alive' | 'degraded';
  readonly transport: 'ndjson_stdio' | 'http_sse' | 'websocket';
  readonly clients: number;
  readonly stale_clients: number;
  readonly pings_sent: number;
  readonly pongs_received: number;
  readonly events_emitted: number;
  readonly last_pong_at: string | null;
}

export interface LoopbackBindOptions {
  readonly host?: RendererAllowedHost;
  readonly port?: number;
  readonly heartbeatIntervalMs?: number;
  readonly maxMissedHeartbeats?: number;
  readonly now?: () => string;
}

export function deepFreezeClone<T>(value: T): T {
  const cloned = structuredClone(value);
  const freezeRec = (node: unknown): void => {
    if (node === null || typeof node !== 'object') return;
    if (Object.isFrozen(node)) return;
    Object.freeze(node);
    if (Array.isArray(node)) {
      for (const item of node) freezeRec(item);
      return;
    }
    for (const key of Object.keys(node as Record<string, unknown>)) {
      freezeRec((node as Record<string, unknown>)[key]);
    }
  };
  freezeRec(cloned);
  return cloned;
}

export function assertValidLoopbackHost(host: string | undefined): RendererAllowedHost {
  const resolved = host ?? '127.0.0.1';
  if (!RENDERER_ALLOWED_HOSTS.includes(resolved as RendererAllowedHost)) {
    throw new ZyloDevError(
      'LOOPBACK_ONLY',
      `Bridge host must be loopback only (${RENDERER_ALLOWED_HOSTS.join(', ')}), got "${resolved}"`,
    );
  }
  return resolved as RendererAllowedHost;
}

export function assertValidPort(port: number | undefined, allowEphemeral = true): number {
  const resolved = port ?? 0;
  const minPort = allowEphemeral ? 0 : 1024;
  if (!Number.isSafeInteger(resolved) || resolved < minPort || resolved > 65_535) {
    throw new ZyloDevError(
      'INVALID_PORT',
      `Port must be an integer between ${minPort} and 65535, got ${String(port)}`,
    );
  }
  return resolved;
}

function validateHeartbeatMs(ms: number | undefined): number {
  const resolved = ms ?? IPC_DEFAULT_HEARTBEAT_MS;
  if (!Number.isSafeInteger(resolved) || resolved < IPC_MIN_HEARTBEAT_MS || resolved > IPC_MAX_HEARTBEAT_MS) {
    throw new ZyloDevError(
      'INVALID_HEARTBEAT',
      `Heartbeat interval must be ${IPC_MIN_HEARTBEAT_MS}..${IPC_MAX_HEARTBEAT_MS} ms`,
    );
  }
  return resolved;
}

function validateMaxMissed(val: number | undefined): number {
  const resolved = val ?? IPC_DEFAULT_MAX_MISSED_HEARTBEATS;
  if (!Number.isSafeInteger(resolved) || resolved < 1 || resolved > 100) {
    throw new ZyloDevError('INVALID_HEARTBEAT', 'maxMissedHeartbeats must be an integer between 1 and 100');
  }
  return resolved;
}

/**
 * Validates and deeply freezes an ac_1 event before handing it to any read-only subscriber.
 * Prevents adapters from accidentally or maliciously mutating shared engine objects.
 */
export function prepareReadOnlyEvent(raw: unknown): ZyloEvent {
  const res = validateEvent(raw);
  if (!res.ok) {
    const first = res.issues[0];
    throw new ZyloDevError(
      'INVALID_EVENT',
      `Event failed ac_1 validation at "${first?.path ?? ''}": ${first?.message ?? 'invalid'}`,
    );
  }
  return deepFreezeClone(res.value);
}

export interface ReadOnlyEventBroadcaster {
  subscribe(listener: (event: ZyloEvent) => void): () => void;
  emit(event: unknown): number;
  subscriberCount(): number;
}

/**
 * In-process read-only fan-out broadcaster. Every listener receives an isolated
 * deeply frozen copy; a throwing or mutating listener never breaks other subscribers.
 */
export function createReadOnlyEventBroadcaster(): ReadOnlyEventBroadcaster {
  const listeners = new Set<(event: ZyloEvent) => void>();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    emit(rawEvent) {
      const frozen = prepareReadOnlyEvent(rawEvent);
      let delivered = 0;
      for (const listener of [...listeners]) {
        try {
          listener(deepFreezeClone(frozen));
          delivered += 1;
        } catch {
          // Subscriber failures must never affect core or sibling subscribers.
        }
      }
      return delivered;
    },
    subscriberCount() {
      return listeners.size;
    },
  };
}

export interface NdjsonPipeOptions {
  readonly output: Writable;
  readonly input?: Readable;
  readonly heartbeatIntervalMs?: number;
  readonly maxMissedHeartbeats?: number;
  readonly now?: () => string;
  readonly onStale?: () => void;
  readonly onEvent?: (event: ZyloEvent) => void;
}

export interface NdjsonPipeEmitter {
  emitEvent(event: unknown): ZyloEvent;
  sendPing(): number;
  health(): BridgeHealthSnapshot;
  close(): void;
}

/**
 * NDJSON stdin/stdout pipe emitter with mandatory bidirectional ping/pong heartbeat
 * for Tauri / Rust sidecar supervision.
 */
export function createNdjsonPipeEmitter(options: NdjsonPipeOptions): NdjsonPipeEmitter {
  const intervalMs = validateHeartbeatMs(options.heartbeatIntervalMs);
  const maxMissed = validateMaxMissed(options.maxMissedHeartbeats);
  const now = options.now ?? (() => new Date().toISOString());

  let closed = false;
  let pingSeq = 0;
  let pingsSent = 0;
  let pongsReceived = 0;
  let eventsEmitted = 0;
  let missedSincePong = 0;
  let lastPongAt: string | null = null;
  let stale = false;
  let inputBuffer = '';

  const writeFrame = (frame: IpcWireFrame): void => {
    if (closed || options.output.destroyed || !options.output.writable) return;
    try {
      options.output.write(`${JSON.stringify(frame)}\n`);
    } catch {
      // Ignore broken pipe writes to keep harness shutdown clean.
    }
  };

  const sendPing = (): number => {
    if (closed) return pingSeq;
    pingSeq += 1;
    pingsSent += 1;
    missedSincePong += 1;
    if (missedSincePong >= maxMissed && !stale) {
      stale = true;
      options.onStale?.();
    }
    writeFrame({ kind: 'ping', seq: pingSeq, ts: now() });
    return pingSeq;
  };

  const handleLine = (line: string): void => {
    const trimmed = line.trim();
    if (trimmed.length === 0) return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed) as unknown;
    } catch {
      return;
    }
    if (!isPlainObject(parsed)) return;
    const kind = parsed['kind'];
    if (kind === 'ping') {
      const seq = typeof parsed['seq'] === 'number' && Number.isSafeInteger(parsed['seq']) ? parsed['seq'] : 0;
      writeFrame({ kind: 'pong', seq, ts: now(), status: 'alive' });
      return;
    }
    if (kind === 'pong') {
      pongsReceived += 1;
      missedSincePong = 0;
      stale = false;
      lastPongAt = now();
      return;
    }
    if (kind === 'event' && 'event' in parsed && options.onEvent) {
      try {
        options.onEvent(prepareReadOnlyEvent(parsed['event']));
      } catch {
        // Ignore invalid inbound event frames on read-only pipe.
      }
    }
  };

  const onData = (chunk: Buffer | string): void => {
    inputBuffer += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    if (inputBuffer.length > IPC_MAX_WS_FRAME_BYTES) {
      inputBuffer = '';
      return;
    }
    let idx = inputBuffer.indexOf('\n');
    while (idx !== -1) {
      const line = inputBuffer.slice(0, idx);
      inputBuffer = inputBuffer.slice(idx + 1);
      handleLine(line);
      idx = inputBuffer.indexOf('\n');
    }
  };

  options.input?.on('data', onData);
  const timer = setInterval(sendPing, intervalMs);
  timer.unref();

  return {
    emitEvent(rawEvent) {
      const frozen = prepareReadOnlyEvent(rawEvent);
      eventsEmitted += 1;
      writeFrame({ kind: 'event', event: frozen });
      return frozen;
    },
    sendPing,
    health() {
      return {
        ok: true,
        status: stale ? 'degraded' : 'alive',
        transport: 'ndjson_stdio',
        clients: stale ? 0 : 1,
        stale_clients: stale ? 1 : 0,
        pings_sent: pingsSent,
        pongs_received: pongsReceived,
        events_emitted: eventsEmitted,
        last_pong_at: lastPongAt,
      };
    },
    close() {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      options.input?.off('data', onData);
    },
  };
}

export interface HttpSseBridge {
  readonly url: string;
  readonly healthUrl: string;
  readonly host: RendererAllowedHost;
  readonly port: number;
  emitEvent(event: unknown): ZyloEvent;
  sendPing(): number;
  health(): BridgeHealthSnapshot;
  close(): Promise<void>;
}

/**
 * Loopback-only HTTP SSE bridge (`/events`, `/health`, `/pong`) with heartbeat supervision.
 */
export async function startHttpSseBridge(options?: LoopbackBindOptions): Promise<HttpSseBridge> {
  const host = assertValidLoopbackHost(options?.host);
  const requestedPort = assertValidPort(options?.port, true);
  const intervalMs = validateHeartbeatMs(options?.heartbeatIntervalMs);
  const maxMissed = validateMaxMissed(options?.maxMissedHeartbeats);
  const now = options?.now ?? (() => new Date().toISOString());

  interface SseClient {
    readonly res: http.ServerResponse;
    missed: number;
    stale: boolean;
  }

  const clients = new Set<SseClient>();
  let pingSeq = 0;
  let pingsSent = 0;
  let pongsReceived = 0;
  let eventsEmitted = 0;
  let lastPongAt: string | null = null;

  const sendSse = (res: http.ServerResponse, eventName: string, data: unknown): boolean => {
    if (res.writableEnded || res.destroyed) return false;
    try {
      res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
      return true;
    } catch {
      return false;
    }
  };

  const server = http.createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    const reqUrl = new URL(req.url ?? '/', `http://${host}`);
    if (reqUrl.pathname === '/health' && req.method === 'GET') {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(`${JSON.stringify(health())}\n`);
      return;
    }

    if (reqUrl.pathname === '/pong' && req.method === 'POST') {
      let body = '';
      let aborted = false;
      req.on('data', (chunk: Buffer) => {
        body += chunk.toString('utf8');
        if (body.length > IPC_MAX_HTTP_BODY_BYTES) {
          aborted = true;
          res.statusCode = 413;
          res.setHeader('Content-Type', 'application/json');
          res.end(`${JSON.stringify({ ok: false, code: 'BODY_TOO_LARGE' })}\n`);
          req.destroy();
        }
      });
      req.on('end', () => {
        if (aborted) return;
        let seq = pingSeq;
        if (body.trim().length > 0) {
          try {
            const parsed = JSON.parse(body) as unknown;
            if (isPlainObject(parsed) && typeof parsed['seq'] === 'number' && Number.isSafeInteger(parsed['seq'])) {
              seq = parsed['seq'];
            }
          } catch {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json');
            res.end(`${JSON.stringify({ ok: false, code: 'INVALID_JSON' })}\n`);
            return;
          }
        }
        pongsReceived += 1;
        lastPongAt = now();
        for (const c of clients) {
          c.missed = 0;
          c.stale = false;
        }
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json');
        res.end(`${JSON.stringify({ ok: true, kind: 'pong', seq, status: 'alive', ts: lastPongAt })}\n`);
      });
      return;
    }

    if (reqUrl.pathname === '/events') {
      if (req.method !== 'GET') {
        res.statusCode = 405;
        res.setHeader('Content-Type', 'application/json');
        res.end(`${JSON.stringify({ ok: false, code: 'METHOD_NOT_ALLOWED' })}\n`);
        return;
      }
      if (clients.size >= IPC_MAX_CLIENTS) {
        res.statusCode = 503;
        res.setHeader('Content-Type', 'application/json');
        res.end(`${JSON.stringify({ ok: false, code: 'MAX_CLIENTS_REACHED' })}\n`);
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        Connection: 'keep-alive',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      const client: SseClient = { res, missed: 0, stale: false };
      clients.add(client);
      sendSse(res, 'status', { kind: 'status', status: 'ready', ts: now() });
      const cleanup = (): void => {
        clients.delete(client);
      };
      req.on('close', cleanup);
      res.on('close', cleanup);
      res.on('error', cleanup);
      return;
    }

    res.statusCode = 404;
    res.setHeader('Content-Type', 'application/json');
    res.end(`${JSON.stringify({ ok: false, code: 'NOT_FOUND' })}\n`);
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(requestedPort, host, () => {
      server.off('error', reject);
      resolve();
    });
  });

  const boundPort = (server.address() as AddressInfo).port;

  const sendPing = (): number => {
    pingSeq += 1;
    pingsSent += 1;
    const frame: IpcWireFrame = { kind: 'ping', seq: pingSeq, ts: now() };
    for (const c of [...clients]) {
      c.missed += 1;
      if (c.missed >= maxMissed) c.stale = true;
      if (!sendSse(c.res, 'ping', frame)) {
        clients.delete(c);
      }
    }
    return pingSeq;
  };

  const health = (): BridgeHealthSnapshot => {
    let staleCount = 0;
    for (const c of clients) {
      if (c.stale) staleCount += 1;
    }
    return {
      ok: true,
      status: staleCount > 0 ? 'degraded' : 'alive',
      transport: 'http_sse',
      clients: clients.size,
      stale_clients: staleCount,
      pings_sent: pingsSent,
      pongs_received: pongsReceived,
      events_emitted: eventsEmitted,
      last_pong_at: lastPongAt,
    };
  };

  const timer = setInterval(sendPing, intervalMs);
  timer.unref();

  return {
    url: `http://${host}:${boundPort}/events`,
    healthUrl: `http://${host}:${boundPort}/health`,
    host,
    port: boundPort,
    emitEvent(rawEvent) {
      const frozen = prepareReadOnlyEvent(rawEvent);
      eventsEmitted += 1;
      const frame: IpcWireFrame = { kind: 'event', event: frozen };
      for (const c of [...clients]) {
        if (!sendSse(c.res, 'zylo', frame)) {
          clients.delete(c);
        }
      }
      return frozen;
    },
    sendPing,
    health,
    async close() {
      clearInterval(timer);
      for (const c of [...clients]) {
        try {
          c.res.end();
        } catch {
          // Ignore close errors on dead sockets.
        }
        clients.delete(c);
      }
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    },
  };
}

// --- Clean-room RFC 6455 WebSocket helpers (Apache-2.0, zero dependencies) ---

function encodeWsFrame(opcode: number, payload: Buffer): Buffer {
  const len = payload.length;
  let header: Buffer;
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len < 65_536) {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function encodeWsText(text: string): Buffer {
  return encodeWsFrame(0x1, Buffer.from(text, 'utf8'));
}

interface ParsedWsFrame {
  readonly fin: boolean;
  readonly opcode: number;
  readonly payload: Buffer;
  readonly bytesConsumed: number;
}

function tryDecodeWsFrame(
  buf: Buffer,
  requireMasked: boolean,
): { readonly frame: ParsedWsFrame } | { readonly incomplete: true } | { readonly error: string } {
  if (buf.length < 2) return { incomplete: true };
  const b0 = buf[0]!;
  const b1 = buf[1]!;
  const fin = (b0 & 0x80) !== 0;
  const opcode = b0 & 0x0f;
  const masked = (b1 & 0x80) !== 0;
  if (requireMasked && !masked) {
    return { error: 'Client frames must be masked per RFC 6455' };
  }
  let payloadLen = b1 & 0x7f;
  let offset = 2;
  if (payloadLen === 126) {
    if (buf.length < 4) return { incomplete: true };
    payloadLen = buf.readUInt16BE(2);
    offset = 4;
  } else if (payloadLen === 127) {
    if (buf.length < 10) return { incomplete: true };
    const bigLen = buf.readBigUInt64BE(2);
    if (bigLen > BigInt(IPC_MAX_WS_FRAME_BYTES)) {
      return { error: `WebSocket frame exceeds ${IPC_MAX_WS_FRAME_BYTES} bytes` };
    }
    payloadLen = Number(bigLen);
    offset = 10;
  }
  if (payloadLen > IPC_MAX_WS_FRAME_BYTES) {
    return { error: `WebSocket frame exceeds ${IPC_MAX_WS_FRAME_BYTES} bytes` };
  }
  const maskLen = masked ? 4 : 0;
  const totalLen = offset + maskLen + payloadLen;
  if (buf.length < totalLen) return { incomplete: true };

  let payload = Buffer.from(buf.subarray(offset + maskLen, totalLen));
  if (masked) {
    const mask = buf.subarray(offset, offset + 4);
    for (let i = 0; i < payload.length; i++) {
      payload[i] = payload[i]! ^ mask[i % 4]!;
    }
  }
  return { frame: { fin, opcode, payload, bytesConsumed: totalLen } };
}

export interface WebSocketBridge {
  readonly url: string;
  readonly healthUrl: string;
  readonly host: RendererAllowedHost;
  readonly port: number;
  emitEvent(event: unknown): ZyloEvent;
  sendPing(): number;
  health(): BridgeHealthSnapshot;
  close(): Promise<void>;
}

/**
 * Clean-room loopback RFC 6455 WebSocket bridge with dual-layer heartbeat
 * (both control ping/pong 0x9/0xA and JSON {"kind":"ping"|"pong"}) plus /health.
 * Inbound validated event frames from loopback replay clients are fanned out read-only.
 */
export async function startWebSocketBridge(options?: LoopbackBindOptions & {
  readonly onEvent?: (event: ZyloEvent) => void;
}): Promise<WebSocketBridge> {
  const host = assertValidLoopbackHost(options?.host);
  const requestedPort = assertValidPort(options?.port, true);
  const intervalMs = validateHeartbeatMs(options?.heartbeatIntervalMs);
  const maxMissed = validateMaxMissed(options?.maxMissedHeartbeats);
  const now = options?.now ?? (() => new Date().toISOString());

  interface WsClient {
    readonly socket: Socket;
    buffer: Buffer;
    missed: number;
    stale: boolean;
  }

  const clients = new Set<WsClient>();
  let pingSeq = 0;
  let pingsSent = 0;
  let pongsReceived = 0;
  let eventsEmitted = 0;
  let lastPongAt: string | null = null;

  const safeWrite = (client: WsClient, frame: Buffer): boolean => {
    if (client.socket.destroyed || !client.socket.writable) return false;
    try {
      client.socket.write(frame);
      return true;
    } catch {
      return false;
    }
  };

  const removeClient = (client: WsClient): void => {
    clients.delete(client);
    if (!client.socket.destroyed) {
      client.socket.destroy();
    }
  };

  const health = (): BridgeHealthSnapshot => {
    let staleCount = 0;
    for (const c of clients) {
      if (c.stale) staleCount += 1;
    }
    return {
      ok: true,
      status: staleCount > 0 ? 'degraded' : 'alive',
      transport: 'websocket',
      clients: clients.size,
      stale_clients: staleCount,
      pings_sent: pingsSent,
      pongs_received: pongsReceived,
      events_emitted: eventsEmitted,
      last_pong_at: lastPongAt,
    };
  };

  const emitEvent = (rawEvent: unknown): ZyloEvent => {
    const frozen = prepareReadOnlyEvent(rawEvent);
    eventsEmitted += 1;
    const encoded = encodeWsText(JSON.stringify({ kind: 'event', event: frozen } satisfies IpcWireFrame));
    for (const c of [...clients]) {
      if (!safeWrite(c, encoded)) {
        removeClient(c);
      }
    }
    return frozen;
  };

  const sendPing = (): number => {
    pingSeq += 1;
    pingsSent += 1;
    const jsonPing = encodeWsText(JSON.stringify({ kind: 'ping', seq: pingSeq, ts: now() } satisfies IpcWireFrame));
    const ctrlPing = encodeWsFrame(0x9, Buffer.from(String(pingSeq), 'utf8'));
    for (const c of [...clients]) {
      c.missed += 1;
      if (c.missed >= maxMissed) c.stale = true;
      if (!safeWrite(c, jsonPing) || !safeWrite(c, ctrlPing)) {
        removeClient(c);
      }
    }
    return pingSeq;
  };

  const server = http.createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const reqUrl = new URL(req.url ?? '/', `http://${host}`);
    if (reqUrl.pathname === '/health' && req.method === 'GET') {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(`${JSON.stringify(health())}\n`);
      return;
    }
    res.statusCode = 426;
    res.setHeader('Content-Type', 'application/json');
    res.end(`${JSON.stringify({ ok: false, code: 'UPGRADE_REQUIRED', message: 'Use WebSocket upgrade' })}\n`);
  });

  server.on('upgrade', (req, socket: Socket) => {
    const upgradeHeader = req.headers['upgrade'];
    const wsKey = req.headers['sec-websocket-key'];
    const wsVersion = req.headers['sec-websocket-version'];
    if (
      typeof upgradeHeader !== 'string' ||
      upgradeHeader.toLowerCase() !== 'websocket' ||
      typeof wsKey !== 'string' ||
      wsKey.trim().length === 0 ||
      wsVersion !== '13'
    ) {
      socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    if (clients.size >= IPC_MAX_CLIENTS) {
      socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const accept = createHash('sha1').update(`${wsKey.trim()}${WS_GUID}`).digest('base64');
    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        '\r\n',
      ].join('\r\n'),
    );

    const client: WsClient = { socket, buffer: Buffer.alloc(0), missed: 0, stale: false };
    clients.add(client);

    safeWrite(client, encodeWsText(JSON.stringify({ kind: 'status', status: 'ready', ts: now() } satisfies IpcWireFrame)));

    socket.on('data', (chunk: Buffer) => {
      if (client.buffer.length + chunk.length > IPC_MAX_WS_FRAME_BYTES * 2) {
        safeWrite(client, encodeWsFrame(0x8, Buffer.alloc(0)));
        removeClient(client);
        return;
      }
      client.buffer = Buffer.concat([client.buffer, chunk]);
      while (client.buffer.length > 0) {
        const decoded = tryDecodeWsFrame(client.buffer, true);
        if ('incomplete' in decoded) break;
        if ('error' in decoded) {
          safeWrite(client, encodeWsFrame(0x8, Buffer.alloc(0)));
          removeClient(client);
          return;
        }
        const { frame } = decoded;
        client.buffer = client.buffer.subarray(frame.bytesConsumed);

        if (!frame.fin || frame.opcode === 0x0) {
          safeWrite(client, encodeWsFrame(0x8, Buffer.alloc(0)));
          removeClient(client);
          return;
        }
        if (frame.opcode === 0x8) {
          // Close frame
          safeWrite(client, encodeWsFrame(0x8, Buffer.alloc(0)));
          removeClient(client);
          return;
        }
        if (frame.opcode === 0x9) {
          // Control Ping -> Control Pong
          safeWrite(client, encodeWsFrame(0xa, frame.payload));
          continue;
        }
        if (frame.opcode === 0xa) {
          // Control Pong
          pongsReceived += 1;
          client.missed = 0;
          client.stale = false;
          lastPongAt = now();
          continue;
        }
        if (frame.opcode === 0x1) {
          const text = frame.payload.toString('utf8');
          let parsed: unknown;
          try {
            parsed = JSON.parse(text) as unknown;
          } catch {
            continue;
          }
          if (!isPlainObject(parsed)) continue;
          const kind = parsed['kind'];
          if (kind === 'ping') {
            const seq =
              typeof parsed['seq'] === 'number' && Number.isSafeInteger(parsed['seq'])
                ? parsed['seq']
                : 0;
            safeWrite(
              client,
              encodeWsText(
                JSON.stringify({ kind: 'pong', seq, ts: now(), status: 'alive' } satisfies IpcWireFrame),
              ),
            );
          } else if (kind === 'pong') {
            pongsReceived += 1;
            client.missed = 0;
            client.stale = false;
            lastPongAt = now();
          } else if (kind === 'event' && 'event' in parsed) {
            try {
              const valid = emitEvent(parsed['event']);
              options?.onEvent?.(valid);
            } catch {
              // Invalid event frames are dropped silently without disturbing subscribers.
            }
          }
        }
      }
    });

    socket.on('error', () => removeClient(client));
    socket.on('close', () => clients.delete(client));
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(requestedPort, host, () => {
      server.off('error', reject);
      resolve();
    });
  });

  const boundPort = (server.address() as AddressInfo).port;
  const timer = setInterval(sendPing, intervalMs);
  timer.unref();

  return {
    url: `ws://${host}:${boundPort}`,
    healthUrl: `http://${host}:${boundPort}/health`,
    host,
    port: boundPort,
    emitEvent,
    sendPing,
    health,
    async close() {
      clearInterval(timer);
      for (const c of [...clients]) {
        safeWrite(c, encodeWsFrame(0x8, Buffer.alloc(0)));
        removeClient(c);
      }
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    },
  };
}

/**
 * Validates that a WebSocket replay target URL strictly points to loopback (`127.0.0.1` or `localhost`).
 */
export function parseLoopbackWsUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new ZyloDevError('INVALID_TARGET', `Invalid target URL "${rawUrl}"`);
  }
  if (parsed.protocol !== 'ws:') {
    throw new ZyloDevError('INVALID_TARGET', `Target URL must use ws:// loopback scheme, got "${parsed.protocol}"`);
  }
  const hostname = parsed.hostname;
  if (hostname !== '127.0.0.1' && hostname !== 'localhost') {
    throw new ZyloDevError(
      'LOOPBACK_ONLY',
      `Target host must be loopback only (127.0.0.1, localhost), got "${hostname}"`,
    );
  }
  return parsed;
}
