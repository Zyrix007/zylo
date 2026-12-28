import { createHash, timingSafeEqual } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as http from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import * as path from 'node:path';
import { createBaseMap, parseRulesetManifest } from 'zylo-core';
import { ZyloDevError } from './init.js';
import {
  IPC_DEFAULT_HEARTBEAT_MS,
  IPC_MAX_CLIENTS,
  IPC_MAX_HEARTBEAT_MS,
  IPC_MAX_WS_FRAME_BYTES,
  IPC_MIN_HEARTBEAT_MS,
  assertValidPort,
  prepareReadOnlyEvent,
} from './ipc.js';
import { createNodeFsAdapter, createReadOnlyFsAdapter } from './node-fs.js';
import { parseSafeJsonText } from './profiles.js';

const WS_GUID = '258EAFA5-E914-47DA-95C6-C5CAAB0B11AB';

export interface LanHostOptions {
  readonly dir: string;
  readonly host?: string;
  readonly port?: number;
  readonly heartbeatIntervalMs?: number;
  readonly authTokenEnv?: string | null;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

export interface LanHostHealth {
  readonly ok: true;
  readonly mode: 'lan_host';
  readonly world_id: string;
  readonly host: string;
  readonly port: number;
  readonly is_loopback: boolean;
  readonly auth_required: boolean;
  readonly read_only_canon: true;
  readonly ws_clients: number;
  readonly sse_clients: number;
  readonly dead_clients_pruned: number;
  readonly pings_sent: number;
  readonly pongs_received: number;
  readonly events_emitted: number;
  readonly uptime_ms: number;
}

export interface LanHostHandle {
  readonly url: string;
  readonly sseUrl: string;
  readonly healthUrl: string;
  readonly stateUrl: string;
  readonly host: string;
  readonly port: number;
  readonly isLoopback: boolean;
  readonly authRequired: boolean;
  readonly warnings: readonly string[];
  emitEvent(event: unknown): number;
  sendPing(): number;
  health(): LanHostHealth;
  close(): Promise<void>;
}

interface WsClient {
  socket: Socket;
  buffer: Buffer;
  dead: boolean;
}

function isLoopbackHost(host: string): boolean {
  return host === '127.0.0.1' || host === 'localhost' || host === '::1';
}

function encodeWsFrame(opcode: number, payload: Buffer): Buffer {
  const len = payload.length;
  let header: Buffer;
  const b0 = 0x80 | (opcode & 0x0f);
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = b0;
    header[1] = len;
  } else if (len < 65_536) {
    header = Buffer.allocUnsafe(4);
    header[0] = b0;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = b0;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function tryDecodeClientFrame(
  buf: Buffer,
): { incomplete: true } | { error: string } | { fin: boolean; opcode: number; payload: Buffer; consumed: number } {
  if (buf.length < 2) return { incomplete: true };
  const fin = (buf[0]! & 0x80) !== 0;
  const opcode = buf[0]! & 0x0f;
  const masked = (buf[1]! & 0x80) !== 0;
  if (!masked) return { error: 'UNMASKED_CLIENT_FRAME' };
  let len = buf[1]! & 0x7f;
  let offset = 2;
  if (len === 126) {
    if (buf.length < 4) return { incomplete: true };
    len = buf.readUInt16BE(2);
    offset = 4;
  } else if (len === 127) {
    if (buf.length < 10) return { incomplete: true };
    const big = buf.readBigUInt64BE(2);
    if (big > BigInt(IPC_MAX_WS_FRAME_BYTES)) return { error: 'FRAME_TOO_LARGE' };
    len = Number(big);
    offset = 10;
  }
  if (len > IPC_MAX_WS_FRAME_BYTES) return { error: 'FRAME_TOO_LARGE' };
  if (buf.length < offset + 4 + len) return { incomplete: true };
  const mask = buf.subarray(offset, offset + 4);
  const raw = buf.subarray(offset + 4, offset + 4 + len);
  const out = Buffer.allocUnsafe(len);
  for (let i = 0; i < len; i++) out[i] = raw[i]! ^ mask[i % 4]!;
  return { fin, opcode, payload: out, consumed: offset + 4 + len };
}

function verifyBearerToken(authHeader: string | undefined, expectedToken: string | null): boolean {
  if (!expectedToken) return true;
  if (!authHeader || !authHeader.startsWith('Bearer ')) return false;
  const supplied = authHeader.slice(7).trim();
  const a = Buffer.from(supplied, 'utf8');
  const b = Buffer.from(expectedToken, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * LAN / Headless Host Mode for multiplayer Tauri clients connecting to a Termux instance.
 * Strictly read-only over world canon; isolates dead/reset sockets without dropping peers.
 * Kept separate from AC3's ipc.ts so AC3 remains untouched.
 */
export async function startLanHost(options: LanHostOptions): Promise<LanHostHandle> {
  const host = (options.host ?? '0.0.0.0').trim();
  if (!host || /[\s/\\]/.test(host)) {
    throw new ZyloDevError('INVALID_HOST', `Invalid LAN host bind address "${host}"`);
  }
  const requestedPort = options.port ?? 0;
  assertValidPort(requestedPort);
  const intervalMs = options.heartbeatIntervalMs ?? IPC_DEFAULT_HEARTBEAT_MS;
  if (!Number.isSafeInteger(intervalMs) || intervalMs < IPC_MIN_HEARTBEAT_MS || intervalMs > IPC_MAX_HEARTBEAT_MS) {
    throw new ZyloDevError(
      'INVALID_HEARTBEAT',
      `--heartbeat-ms must be between ${IPC_MIN_HEARTBEAT_MS} and ${IPC_MAX_HEARTBEAT_MS}`,
    );
  }

  const resolvedDir = path.resolve(options.dir);
  const dirStat = await fs.lstat(resolvedDir);
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
    throw new ZyloDevError('INVALID_DIR', `Expected real directory at "${options.dir}"`);
  }
  const ro = createReadOnlyFsAdapter(createNodeFsAdapter(resolvedDir));
  const [manifestRaw, baseMapRaw] = await Promise.all([
    ro.readFileUtf8('manifest.json'),
    ro.readFileUtf8('base_map.json'),
  ]);
  if (manifestRaw === null || baseMapRaw === null) {
    throw new ZyloDevError('INVALID_WORLD', 'World directory must contain manifest.json and base_map.json');
  }
  const manifest = parseRulesetManifest(parseSafeJsonText(manifestRaw, 'manifest.json'));
  const baseMap = createBaseMap(parseSafeJsonText(baseMapRaw, 'base_map.json'));

  const env = options.env ?? process.env;
  const expectedToken = options.authTokenEnv ? env[options.authTokenEnv]?.trim() || null : null;
  if (options.authTokenEnv && !expectedToken) {
    throw new ZyloDevError(
      'MISSING_AUTH_TOKEN',
      `Environment variable "${options.authTokenEnv}" is unset or empty`,
    );
  }
  const loopback = isLoopbackHost(host);
  const warnings: string[] = [];
  if (!loopback && !expectedToken) {
    warnings.push('LAN host bound to non-loopback interface without bearer auth token.');
  }

  const wsClients = new Set<WsClient>();
  const sseClients = new Set<http.ServerResponse>();
  let deadPruned = 0;
  let pingsSent = 0;
  let pongsReceived = 0;
  let eventsEmitted = 0;
  let pingSeq = 0;
  const startedAt = Date.now();

  const pruneWsClient = (c: WsClient): void => {
    if (c.dead) return;
    c.dead = true;
    wsClients.delete(c);
    deadPruned += 1;
    if (!c.socket.destroyed) c.socket.destroy();
  };

  const pruneSseClient = (res: http.ServerResponse): void => {
    if (!sseClients.delete(res)) return;
    deadPruned += 1;
    if (!res.destroyed) res.destroy();
  };

  const safeWsWrite = (c: WsClient, frame: Buffer): boolean => {
    if (c.dead || c.socket.destroyed || !c.socket.writable) return false;
    try {
      c.socket.write(frame, (err) => {
        if (err) pruneWsClient(c);
      });
      return true;
    } catch {
      return false;
    }
  };

  const safeSseWrite = (res: http.ServerResponse, chunk: string): boolean => {
    if (res.destroyed || !res.writable) return false;
    try {
      res.write(chunk, (err) => {
        if (err) pruneSseClient(res);
      });
      return true;
    } catch {
      return false;
    }
  };

  let boundPort = requestedPort;
  const health = (): LanHostHealth => ({
    ok: true,
    mode: 'lan_host',
    world_id: baseMap.base_map_id,
    host,
    port: boundPort,
    is_loopback: loopback,
    auth_required: Boolean(expectedToken),
    read_only_canon: true,
    ws_clients: wsClients.size,
    sse_clients: sseClients.size,
    dead_clients_pruned: deadPruned,
    pings_sent: pingsSent,
    pongs_received: pongsReceived,
    events_emitted: eventsEmitted,
    uptime_ms: Date.now() - startedAt,
  });

  const emitEvent = (rawEvent: unknown): number => {
    const frozen = prepareReadOnlyEvent(rawEvent);
    eventsEmitted += 1;
    let delivered = 0;
    const wsFrame = encodeWsFrame(0x1, Buffer.from(JSON.stringify({ kind: 'event', event: frozen }), 'utf8'));
    for (const c of [...wsClients]) {
      if (safeWsWrite(c, wsFrame)) delivered += 1;
      else pruneWsClient(c);
    }
    const sseChunk = `event: zylo\ndata: ${JSON.stringify(frozen)}\n\n`;
    for (const res of [...sseClients]) {
      if (safeSseWrite(res, sseChunk)) delivered += 1;
      else pruneSseClient(res);
    }
    return delivered;
  };

  const sendPing = (): number => {
    pingSeq += 1;
    pingsSent += 1;
    const ts = new Date().toISOString();
    const wsJsonPing = encodeWsFrame(0x1, Buffer.from(JSON.stringify({ kind: 'ping', seq: pingSeq, ts }), 'utf8'));
    const wsCtrlPing = encodeWsFrame(0x9, Buffer.from(String(pingSeq), 'utf8'));
    for (const c of [...wsClients]) {
      if (!safeWsWrite(c, wsJsonPing) || !safeWsWrite(c, wsCtrlPing)) pruneWsClient(c);
    }
    const ssePing = `event: ping\ndata: ${JSON.stringify({ kind: 'ping', seq: pingSeq, ts })}\n\n`;
    for (const res of [...sseClients]) {
      if (!safeSseWrite(res, ssePing)) pruneSseClient(res);
    }
    return pingSeq;
  };

  const stateSnapshot = JSON.stringify({
    ok: true,
    read_only_canon: true,
    world_id: baseMap.base_map_id,
    stage: manifest.stage,
    gravity: manifest.gravity,
    base_map_version: baseMap.version,
  });

  const server = http.createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (reqUrl.pathname === '/health' && req.method === 'GET') {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(`${JSON.stringify(health())}\n`);
      return;
    }
    if (!verifyBearerToken(req.headers['authorization'], expectedToken)) {
      res.statusCode = 401;
      res.setHeader('Content-Type', 'application/json');
      res.end(`${JSON.stringify({ ok: false, code: 'UNAUTHORIZED', message: 'Valid bearer token required' })}\n`);
      return;
    }
    if (reqUrl.pathname === '/state' && req.method === 'GET') {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(`${stateSnapshot}\n`);
      return;
    }
    if (reqUrl.pathname === '/events' && req.method === 'GET') {
      if (sseClients.size >= IPC_MAX_CLIENTS) {
        res.statusCode = 503;
        res.end('Too many clients\n');
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        Connection: 'keep-alive',
      });
      sseClients.add(res);
      res.on('error', () => pruneSseClient(res));
      req.on('close', () => {
        pruneSseClient(res);
      });
      safeSseWrite(res, `event: status\ndata: ${JSON.stringify({ kind: 'status', status: 'ready', world_id: baseMap.base_map_id })}\n\n`);
      return;
    }
    if (reqUrl.pathname === '/pong' && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk: Buffer) => {
        body += chunk.toString('utf8');
        if (body.length > 1024) {
          res.statusCode = 413;
          res.end('{"ok":false,"code":"PAYLOAD_TOO_LARGE"}\n');
          req.destroy();
        }
      });
      req.on('end', () => {
        if (res.writableEnded) return;
        try {
          parseSafeJsonText(body, 'pong');
        } catch {
          res.statusCode = 400;
          res.end('{"ok":false,"code":"INVALID_JSON"}\n');
          return;
        }
        pongsReceived += 1;
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json');
        res.end('{"ok":true}\n');
      });
      return;
    }
    res.statusCode = 426;
    res.setHeader('Content-Type', 'application/json');
    res.end('{"ok":false,"code":"UPGRADE_REQUIRED"}\n');
  });

  server.on('upgrade', (req, socket: Socket) => {
    if (!verifyBearerToken(req.headers['authorization'], expectedToken)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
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
    if (wsClients.size >= IPC_MAX_CLIENTS) {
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

    const client: WsClient = { socket, buffer: Buffer.alloc(0), dead: false };
    wsClients.add(client);
    safeWsWrite(
      client,
      encodeWsFrame(0x1, Buffer.from(JSON.stringify({ kind: 'status', status: 'ready', world_id: baseMap.base_map_id }), 'utf8')),
    );

    socket.on('data', (chunk: Buffer) => {
      if (client.buffer.length + chunk.length > IPC_MAX_WS_FRAME_BYTES * 2) {
        safeWsWrite(client, encodeWsFrame(0x8, Buffer.alloc(0)));
        pruneWsClient(client);
        return;
      }
      client.buffer = Buffer.concat([client.buffer, chunk]);
      while (client.buffer.length > 0) {
        const decoded = tryDecodeClientFrame(client.buffer);
        if ('incomplete' in decoded) break;
        if ('error' in decoded) {
          safeWsWrite(client, encodeWsFrame(0x8, Buffer.alloc(0)));
          pruneWsClient(client);
          return;
        }
        client.buffer = client.buffer.subarray(decoded.consumed);
        if (!decoded.fin || decoded.opcode === 0x0 || decoded.opcode === 0x8) {
          safeWsWrite(client, encodeWsFrame(0x8, Buffer.alloc(0)));
          pruneWsClient(client);
          return;
        }
        if (decoded.opcode === 0x9) {
          safeWsWrite(client, encodeWsFrame(0xa, decoded.payload));
          continue;
        }
        if (decoded.opcode === 0xa) {
          pongsReceived += 1;
          continue;
        }
        if (decoded.opcode === 0x1) {
          const text = decoded.payload.toString('utf8');
          try {
            const msg = parseSafeJsonText(text, 'ws_frame') as Record<string, unknown>;
            if (msg['kind'] === 'ping') {
              const seq = typeof msg['seq'] === 'number' && Number.isSafeInteger(msg['seq']) ? msg['seq'] : 0;
              safeWsWrite(client, encodeWsFrame(0x1, Buffer.from(JSON.stringify({ kind: 'pong', seq, status: 'alive' }), 'utf8')));
            } else if (msg['kind'] === 'pong') {
              pongsReceived += 1;
            }
          } catch {
            // Ignore malformed client JSON without dropping peers.
          }
        }
      }
    });
    socket.on('error', () => pruneWsClient(client));
    socket.on('close', () => {
      if (!client.dead) {
        client.dead = true;
        wsClients.delete(client);
        deadPruned += 1;
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(requestedPort, host, () => {
      server.off('error', reject);
      resolve();
    });
  });

  boundPort = (server.address() as AddressInfo).port;
  const connectHost = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
  const timer = setInterval(sendPing, intervalMs);
  timer.unref();

  return {
    url: `ws://${connectHost}:${boundPort}`,
    sseUrl: `http://${connectHost}:${boundPort}/events`,
    healthUrl: `http://${connectHost}:${boundPort}/health`,
    stateUrl: `http://${connectHost}:${boundPort}/state`,
    host,
    port: boundPort,
    isLoopback: loopback,
    authRequired: Boolean(expectedToken),
    warnings,
    emitEvent,
    sendPing,
    health,
    async close() {
      clearInterval(timer);
      for (const c of [...wsClients]) {
        safeWsWrite(c, encodeWsFrame(0x8, Buffer.alloc(0)));
        wsClients.delete(c);
        c.dead = true;
        if (!c.socket.destroyed) c.socket.destroy();
      }
      for (const res of [...sseClients]) {
        sseClients.delete(res);
        if (!res.destroyed) res.destroy();
      }
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    },
  };
}
