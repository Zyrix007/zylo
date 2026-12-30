/**
 * Optional read-only loopback-only WebSocket/IPC emitter for external renderers (`renderer.json`).
 *
 * Guarantees:
 * - Validates `renderer.json` via `zylo-bridge`'s `validateRendererConfig` (zero fork).
 * - Validates every outbound event via `zylo-core`'s `validateEvent`.
 * - Rejects non-loopback hosts strictly (127.0.0.1, localhost, [::1] only).
 * - Tracks `ping`/`pong` heartbeat status.
 * - Read-only subscriber: never mutates Base Map or Current Report.
 */
import { validateEvent, type ZyloEvent } from 'zylo-core';
import { validateRendererConfig, type RendererConfig } from 'zylo-bridge';

const ALLOWED_LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export interface WebSocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: 'open' | 'message' | 'close' | 'error', listener: (ev: { readonly data?: unknown }) => void): void;
  removeEventListener?(type: 'open' | 'message' | 'close' | 'error', listener: (ev: { readonly data?: unknown }) => void): void;
}

export type WebSocketFactory = (url: string) => WebSocketLike;

export interface RendererEmitterSnapshot {
  readonly connected: boolean;
  readonly url: string | null;
  readonly read_only: true;
  readonly events_emitted: number;
  readonly events_rejected: number;
  readonly pings_sent: number;
  readonly pongs_received: number;
  readonly last_pong_at: number | null;
}

export function isLoopbackHost(host: string): boolean {
  const normalized = host.trim().toLowerCase();
  return ALLOWED_LOOPBACK_HOSTS.has(normalized);
}

export function buildLoopbackRendererUrl(config: RendererConfig): string {
  const host: string = config.transport?.host ?? '127.0.0.1';
  if (!isLoopbackHost(host)) {
    throw new Error(`NON_LOOPBACK_DENIED: host "${host}" is not a loopback address.`);
  }
  const port = config.transport?.port ?? 8787;
  if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
    throw new Error(`INVALID_PORT: port must be an integer between 1 and 65535.`);
  }
  const formattedHost = host === '::1' ? '[::1]' : host;
  return `ws://${formattedHost}:${port}/events`;
}

export class LoopbackRendererEmitter {
  private readonly config: RendererConfig;
  private readonly url: string;
  private readonly eventFilter: ReadonlySet<string> | null;
  private socket: WebSocketLike | null = null;
  private connected = false;
  private eventsEmitted = 0;
  private eventsRejected = 0;
  private pingsSent = 0;
  private pongsReceived = 0;
  private lastPongAt: number | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private readonly onMessage = (ev: { readonly data?: unknown }): void => {
    if (typeof ev.data !== 'string') return;
    try {
      const msg = JSON.parse(ev.data) as { readonly type?: unknown };
      if (msg.type === 'pong') {
        this.pongsReceived += 1;
        this.lastPongAt = Date.now();
      }
    } catch {
      // Ignore malformed external frames; emitter is read-only.
    }
  };
  private readonly onOpen = (): void => {
    this.connected = true;
  };
  private readonly onClose = (): void => {
    this.connected = false;
    this.stopHeartbeat();
  };
  private readonly onError = (): void => {
    this.connected = false;
  };

  constructor(rawConfig: unknown) {
    const validated = validateRendererConfig(rawConfig);
    if (!validated.ok) {
      const first = validated.issues[0];
      throw new Error(`INVALID_RENDERER_CONFIG: ${first ? `${first.code}: ${first.message}` : 'invalid'}`);
    }
    this.config = validated.value;
    this.url = buildLoopbackRendererUrl(this.config);
    this.eventFilter = this.config.events ? new Set(this.config.events) : null;
  }

  connect(factory?: WebSocketFactory, heartbeatIntervalMs = 15_000): void {
    this.disconnect();
    const createWs: WebSocketFactory =
      factory ??
      ((url: string) => {
        const WsCtor = (globalThis as { WebSocket?: new (u: string) => WebSocketLike }).WebSocket;
        if (!WsCtor) {
          throw new Error('WEBSOCKET_UNAVAILABLE: WebSocket constructor is unavailable.');
        }
        return new WsCtor(url);
      });

    const parsed = new URL(this.url);
    if (!isLoopbackHost(parsed.hostname)) {
      throw new Error(`NON_LOOPBACK_DENIED: refusing connection to "${parsed.hostname}".`);
    }

    const ws = createWs(this.url);
    this.socket = ws;
    ws.addEventListener('open', this.onOpen);
    ws.addEventListener('message', this.onMessage);
    ws.addEventListener('close', this.onClose);
    ws.addEventListener('error', this.onError);

    if (heartbeatIntervalMs > 0) {
      this.heartbeatTimer = setInterval(() => {
        this.sendPing();
      }, heartbeatIntervalMs);
    }
  }

  sendPing(): boolean {
    if (!this.socket || this.socket.readyState !== 1) return false;
    try {
      this.socket.send(JSON.stringify({ type: 'ping', ts: Date.now() }));
      this.pingsSent += 1;
      return true;
    } catch {
      return false;
    }
  }

  emitEvent(rawEvent: unknown): { readonly emitted: boolean; readonly event: ZyloEvent | null; readonly reason: string | null } {
    const validated = validateEvent(rawEvent);
    if (!validated.ok) {
      this.eventsRejected += 1;
      return {
        emitted: false,
        event: null,
        reason: 'INVALID_EVENT',
      };
    }
    const ev = validated.value;
    if (this.eventFilter && !this.eventFilter.has(ev.type)) {
      return {
        emitted: false,
        event: ev,
        reason: 'FILTERED',
      };
    }
    if (!this.socket || this.socket.readyState !== 1) {
      return {
        emitted: false,
        event: ev,
        reason: 'DISCONNECTED',
      };
    }
    try {
      this.socket.send(JSON.stringify({ type: 'zylo_event', read_only: true, event: ev }));
      this.eventsEmitted += 1;
      return { emitted: true, event: ev, reason: null };
    } catch {
      return { emitted: false, event: ev, reason: 'SEND_FAILED' };
    }
  }

  disconnect(): void {
    this.stopHeartbeat();
    if (this.socket) {
      const ws = this.socket;
      this.socket = null;
      this.connected = false;
      ws.removeEventListener?.('open', this.onOpen);
      ws.removeEventListener?.('message', this.onMessage);
      ws.removeEventListener?.('close', this.onClose);
      ws.removeEventListener?.('error', this.onError);
      try {
        ws.close(1000, 'eye_disconnect');
      } catch {
        // Ignore close errors.
      }
    }
  }

  snapshot(): RendererEmitterSnapshot {
    return {
      connected: this.connected,
      url: this.url,
      read_only: true,
      events_emitted: this.eventsEmitted,
      events_rejected: this.eventsRejected,
      pings_sent: this.pingsSent,
      pongs_received: this.pongsReceived,
      last_pong_at: this.lastPongAt,
    };
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer !== null) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }
}
