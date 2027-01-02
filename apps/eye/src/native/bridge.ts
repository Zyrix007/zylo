/**
 * Tauri v2 OS-Native Bridge (`apps/eye/src/native/bridge.ts`)
 *
 * Strictly zero runtime npm dependencies. Detects `window.__TAURI_INTERNALS__`
 * at runtime and degrades honestly to browser/in-memory implementations when
 * served in Chrome/desktop preview. Rust moves bytes, holds OS handles, senses
 * hardware, and guards secrets — never parses story semantics or touches frozen core.
 */

export type HapticKind =
  | 'selection'
  | 'light'
  | 'medium'
  | 'heavy'
  | 'success'
  | 'warning';

export interface SystemInsets {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
  readonly imeBottom: number;
  readonly navMode: 'gesture' | 'buttons' | 'unknown';
}

export type AppLifecyclePhase = 'foreground' | 'paused' | 'stopped';
export type ThermalLevel = 'nominal' | 'fair' | 'serious' | 'critical' | 'unknown';

export interface MotionTiltPayload {
  readonly gx: number;
  readonly gy: number;
  readonly sensor: 'game_rotation_vector' | 'accelerometer' | 'none';
  readonly timestampMs: number;
}

export interface SseOpenRequest {
  readonly url: string;
  readonly method?: 'GET' | 'POST';
  readonly body?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly vaultKeyRef?: string;
  readonly runtime?: string;
  readonly timeoutMs?: number;
}

export interface SseChunkEvent {
  readonly streamId: string;
  readonly seq: number;
  readonly kind: 'data' | 'done' | 'error' | 'aborted' | 'rate_limited';
  readonly data: string;
  readonly retryAfterMs?: number;
}

export interface HttpProbeRequest {
  readonly url: string;
  readonly vaultKeyRef?: string;
  readonly timeoutMs?: number;
  readonly headers?: Readonly<Record<string, string>>;
}

export interface HttpProbeResponse {
  readonly url: string;
  readonly status: number;
  readonly ok: boolean;
  readonly isLoopback: boolean;
  readonly rateLimited: boolean;
  readonly retryAfterMs?: number;
  readonly bodyPreview: string;
  readonly elapsedMs: number;
}

export interface LifecyclePayload {
  readonly state: AppLifecyclePhase;
  readonly thermal?: ThermalLevel;
  readonly lowPower?: boolean;
}

export interface NativeHardwareInfo {
  readonly source: 'tauri' | 'web';
  readonly soc: string;
  readonly ramBytes: number | null;
  readonly availStorageBytes: number | null;
  readonly batteryPct: number | null;
  readonly charging: boolean | null;
  readonly thermal: ThermalLevel;
  readonly graphicsBackend: string;
}

export type PackKind = 'archivist' | 'tts' | 'stage3d';

export interface PackCatalogEntry {
  readonly id: string;
  readonly title: string;
  readonly kind: PackKind;
  readonly version: string;
  readonly sizeBytes: number;
  readonly spdxLicense: string;
  readonly description: string;
  readonly licenseFence: string;
  readonly sha256Prefix: string;
  readonly installed: boolean;
  readonly diskBytes: number;
  readonly capabilities: readonly string[];
}

export interface PackProgressEvent {
  readonly packId: string;
  readonly downloadedBytes: number;
  readonly totalBytes: number;
  readonly stage: 'downloading' | 'verifying' | 'ready' | 'error';
  readonly message?: string;
}

export interface SyncStatusSnapshot {
  readonly enabled: boolean;
  readonly connected: boolean;
  readonly repo: string | null;
  readonly lastSyncedAt: string | null;
  readonly pendingCommits: number;
  readonly backend: 'local_only' | 'github_private';
}

export interface GithubDeviceChallenge {
  readonly userCode: string;
  readonly verificationUri: string;
  readonly expiresInSec: number;
  readonly supported: boolean;
}

export interface TtsChunkEvent {
  readonly speakerId: string;
  readonly sampleRate: number;
  readonly pcmBase64: string;
  readonly done: boolean;
}

export interface TauriInvokeLike {
  invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T>;
  listen?(event: string, handler: (event: { payload: unknown }) => void): Promise<() => void>;
}

/**
 * Curated pure-data DLC catalog metadata (ZERO weights bundled in the APK).
 * Matches `mem_deployment_recalibration_github_skill_sync` v8.
 */
export const DEFAULT_PACK_CATALOG: readonly PackCatalogEntry[] = Object.freeze([
  {
    id: 'pack_archivist_needle3',
    title: 'Local Archivist',
    kind: 'archivist',
    version: '1.0.0',
    sizeBytes: 44 * 1024 * 1024,
    spdxLicense: 'Apache-2.0',
    description: 'Grammar-constrained extraction, episode-close notes, and local embeddings via Needle 3.',
    licenseFence: 'Telemetry hard-disabled (NEEDLE_TELEMETRY=0, CACTUS_TELEMETRY=0, DO_NOT_TRACK=1).',
    sha256Prefix: 'manifest-verified',
    installed: false,
    diskBytes: 0,
    capabilities: ['extraction', 'embeddings'],
  },
  {
    id: 'pack_tts_phonon_en',
    title: 'Scene Voice · Phonon 31M',
    kind: 'tts',
    version: '1.0.0',
    sizeBytes: 64 * 1024 * 1024,
    spdxLicense: 'Apache-2.0',
    description: '165 built-in English voices with 80 ms frame streaming for speaker playback.',
    licenseFence: 'English 31M model only; multilingual/smaller CC BY-NC checkpoints excluded.',
    sha256Prefix: 'manifest-verified',
    installed: false,
    diskBytes: 0,
    capabilities: ['tts_scene', 'multi_speaker'],
  },
  {
    id: 'pack_tts_kitten_en',
    title: 'Scene Voice · KittenTTS Nano',
    kind: 'tts',
    version: '0.8.0',
    sizeBytes: 21 * 1024 * 1024,
    spdxLicense: 'Apache-2.0',
    description: 'Ultra-light int8 English ONNX fallback voice pack for modest CPUs.',
    licenseFence: 'English only; avoids GPL-3.0 phonemizer.',
    sha256Prefix: 'manifest-verified',
    installed: false,
    diskBytes: 0,
    capabilities: ['tts_scene'],
  },
]);

function getGlobalTauri(): TauriInvokeLike | null {
  const g = globalThis as {
    __TAURI_INTERNALS__?: {
      invoke?: TauriInvokeLike['invoke'];
    };
    __TAURI__?: {
      core?: { invoke?: TauriInvokeLike['invoke'] };
      event?: { listen?: TauriInvokeLike['listen'] };
    };
  };
  const invoke = g.__TAURI__?.core?.invoke ?? g.__TAURI_INTERNALS__?.invoke;
  if (typeof invoke !== 'function') return null;
  const listen = g.__TAURI__?.event?.listen;
  return {
    invoke: invoke.bind(g.__TAURI__?.core ?? g.__TAURI_INTERNALS__),
    ...(typeof listen === 'function' ? { listen: listen.bind(g.__TAURI__?.event) } : {}),
  };
}

export interface NativeBridgeOptions {
  readonly tauri?: TauriInvokeLike | null;
}

export interface NativeBridge {
  readonly isNative: boolean;
  getSystemInsets(): Promise<SystemInsets>;
  onSystemInsets(cb: (insets: SystemInsets) => void): () => void;
  onBackPressed(cb: () => boolean): () => void;
  signalExitAllowed(): Promise<void>;
  onLifecycle(cb: (payload: LifecyclePayload) => void): () => void;
  setKeepScreenOn(enabled: boolean): Promise<void>;
  onMotionTilt(cb: (payload: MotionTiltPayload) => void): () => void;
  setMotionTiltEnabled(enabled: boolean): Promise<void>;
  haptic(kind: HapticKind): void;
  vaultSet(key: string, secret: string): Promise<boolean>;
  vaultHas(key: string): Promise<boolean>;
  vaultDelete(key: string): Promise<void>;
  httpProbeEndpoint(req: HttpProbeRequest): Promise<HttpProbeResponse | null>;
  sseOpen(req: SseOpenRequest): Promise<string | null>;
  sseReplay(streamId: string, afterSeq: number): Promise<SseChunkEvent[]>;
  sseAbort(streamId: string): Promise<boolean>;
  onSseChunk(cb: (ev: SseChunkEvent) => void): () => void;
  storeGet(key: string): Promise<string | null>;
  storePut(key: string, value: string): Promise<boolean>;
  storeList(): Promise<string[]>;
  snapshotSave(name: string, data: string): Promise<boolean>;
  snapshotRestore(name: string): Promise<string | null>;
  probeHardware(): Promise<NativeHardwareInfo>;
  packsList(): Promise<PackCatalogEntry[]>;
  packsInstall(packId: string): Promise<{ ok: boolean; message: string }>;
  packsRemove(packId: string): Promise<{ ok: boolean; message: string }>;
  onPackProgress(cb: (ev: PackProgressEvent) => void): () => void;
  ttsStreamScene(speakerId: string, voiceId: string, text: string): Promise<{ ok: boolean; message: string }>;
  ttsStop(): Promise<void>;
  onTtsPcm(cb: (ev: TtsChunkEvent) => void): () => void;
  syncStatus(): Promise<SyncStatusSnapshot>;
  syncGithubDeviceStart(): Promise<GithubDeviceChallenge>;
  syncPushNow(): Promise<{ ok: boolean; message: string }>;
  /** Local preview helper to confirm capability-gated UI without native binary. */
  readonly hasInstalledTtsPack: () => boolean;
}

const HAPTIC_FALLBACK_MS: Readonly<Record<HapticKind, number | number[]>> = {
  selection: 6,
  light: 8,
  medium: 14,
  heavy: 22,
  success: [8, 40, 12],
  warning: [16, 48, 16],
};

function createSafeUnlisten(
  tauri: TauriInvokeLike | null,
  eventName: string,
  handler: (payload: unknown) => void,
): () => void {
  if (!tauri?.listen) return () => {};
  let disposed = false;
  let unlisten: (() => void) | null = null;
  void tauri.listen(eventName, (ev) => {
    if (!disposed) handler(ev?.payload);
  }).then((fn) => {
    if (disposed) {
      fn();
    } else {
      unlisten = fn;
    }
  }).catch(() => {
    // Event channel unavailable; silently degrade.
  });
  return () => {
    disposed = true;
    unlisten?.();
    unlisten = null;
  };
}

export function createNativeBridge(options: NativeBridgeOptions = {}): NativeBridge {
  const tauri = options.tauri === undefined ? getGlobalTauri() : options.tauri;
  const isNative = tauri !== null;

  // Web preview state — strictly holds presence flags, NEVER raw secret strings.
  const webVaultPresence = new Set<string>();
  let installedPacks = new Map<string, PackCatalogEntry>();
  let keepScreenOn = false;
  let wakeLock: { release?: () => Promise<void> } | null = null;

  const isValidInsets = (v: unknown): v is SystemInsets => {
    if (!v || typeof v !== 'object') return false;
    const o = v as Record<string, unknown>;
    return typeof o['top'] === 'number' && typeof o['bottom'] === 'number';
  };

  const bridge: NativeBridge = {
    isNative,

    async getSystemInsets(): Promise<SystemInsets> {
      if (tauri) {
        try {
          const res = await tauri.invoke<SystemInsets>('get_system_insets');
          if (isValidInsets(res)) return res;
        } catch {
          // Fall through to CSS env() baseline.
        }
      }
      return { top: 0, bottom: 0, left: 0, right: 0, imeBottom: 0, navMode: 'unknown' };
    },

    onSystemInsets(cb): () => void {
      if (tauri?.listen) {
        return createSafeUnlisten(tauri, 'zylo://insets', (payload) => {
          if (isValidInsets(payload)) cb(payload);
        });
      }
      if (typeof window === 'undefined' || !window.visualViewport) return () => {};
      const vv = window.visualViewport;
      const sync = (): void => {
        const raw = window.innerHeight - vv.height - vv.offsetTop;
        const imeBottom = Number.isFinite(raw) && raw > 72 ? Math.round(raw) : 0;
        cb({ top: 0, bottom: 0, left: 0, right: 0, imeBottom, navMode: 'unknown' });
      };
      vv.addEventListener('resize', sync);
      vv.addEventListener('scroll', sync);
      return () => {
        vv.removeEventListener('resize', sync);
        vv.removeEventListener('scroll', sync);
      };
    },

    onBackPressed(cb): () => void {
      if (tauri?.listen) {
        return createSafeUnlisten(tauri, 'zylo://back-pressed', () => {
          const consumed = cb();
          if (!consumed) {
            void bridge.signalExitAllowed();
          }
        });
      }
      return () => {};
    },

    async signalExitAllowed(): Promise<void> {
      if (!tauri) return;
      try {
        await tauri.invoke('app_exit_allowed');
      } catch {
        // Ignore in non-Android hosts.
      }
    },

    onLifecycle(cb): () => void {
      if (tauri?.listen) {
        return createSafeUnlisten(tauri, 'zylo://lifecycle', (payload) => {
          if (!payload || typeof payload !== 'object') return;
          const p = payload as Partial<LifecyclePayload>;
          if (p.state === 'foreground' || p.state === 'paused' || p.state === 'stopped') {
            cb({
              state: p.state,
              ...(p.thermal ? { thermal: p.thermal } : {}),
              ...(typeof p.lowPower === 'boolean' ? { lowPower: p.lowPower } : {}),
            });
          }
        });
      }
      if (typeof document === 'undefined') return () => {};
      const onVis = (): void => {
        cb({ state: document.hidden ? 'paused' : 'foreground' });
      };
      document.addEventListener('visibilitychange', onVis);
      return () => document.removeEventListener('visibilitychange', onVis);
    },

    async setKeepScreenOn(enabled: boolean): Promise<void> {
      keepScreenOn = enabled;
      if (tauri) {
        try {
          await tauri.invoke('set_keep_screen_on', { enabled });
        } catch {
          // Ignore unsupported host.
        }
        return;
      }
      const nav = globalThis.navigator as { wakeLock?: { request?: (t: string) => Promise<{ release?: () => Promise<void> }> } } | undefined;
      if (!nav?.wakeLock?.request) return;
      if (enabled && !wakeLock) {
        try {
          wakeLock = await nav.wakeLock.request('screen');
        } catch {
          wakeLock = null;
        }
      } else if (!enabled && wakeLock) {
        try {
          await wakeLock.release?.();
        } catch {
          // Ignore.
        }
        wakeLock = null;
      }
      void keepScreenOn;
    },

    onMotionTilt(cb): () => void {
      return createSafeUnlisten(tauri, 'zylo://motion-tilt', (payload) => {
        if (!payload || typeof payload !== 'object') return;
        const p = payload as Partial<MotionTiltPayload>;
        if (typeof p.gx === 'number' && typeof p.gy === 'number' && Number.isFinite(p.gx) && Number.isFinite(p.gy)) {
          cb({
            gx: Math.max(-1, Math.min(1, p.gx)),
            gy: Math.max(-1, Math.min(1, p.gy)),
            sensor: p.sensor === 'game_rotation_vector' || p.sensor === 'accelerometer' ? p.sensor : 'none',
            timestampMs: typeof p.timestampMs === 'number' ? p.timestampMs : Date.now(),
          });
        }
      });
    },

    async setMotionTiltEnabled(enabled: boolean): Promise<void> {
      if (!tauri) return;
      try {
        await tauri.invoke('set_motion_tilt_enabled', { enabled });
      } catch {
        // Ignore non-Android hosts.
      }
    },

    haptic(kind: HapticKind): void {
      if (tauri) {
        void tauri.invoke('haptic_impact', { kind }).catch(() => {
          // Ignore if device motor unavailable.
        });
        return;
      }
      const nav = globalThis.navigator as { vibrate?: (pattern: number | number[]) => boolean } | undefined;
      if (typeof nav?.vibrate === 'function') {
        try {
          nav.vibrate(HAPTIC_FALLBACK_MS[kind]);
        } catch {
          // Ignore blocked vibrate call.
        }
      }
    },

    async vaultSet(key: string, secret: string): Promise<boolean> {
      const cleanKey = key.trim();
      if (!cleanKey || !secret) return false;
      if (tauri) {
        try {
          await tauri.invoke('vault_set', { key: cleanKey, secret });
          return true;
        } catch {
          return false;
        }
      }
      // Browser fallback stores ONLY a presence marker; never persists secret to storage.
      webVaultPresence.add(cleanKey);
      return true;
    },

    async vaultHas(key: string): Promise<boolean> {
      const cleanKey = key.trim();
      if (!cleanKey) return false;
      if (tauri) {
        try {
          return Boolean(await tauri.invoke<boolean>('vault_has', { key: cleanKey }));
        } catch {
          return false;
        }
      }
      return webVaultPresence.has(cleanKey);
    },

    async vaultDelete(key: string): Promise<void> {
      const cleanKey = key.trim();
      if (!cleanKey) return;
      if (tauri) {
        try {
          await tauri.invoke('vault_delete', { key: cleanKey });
        } catch {
          // Ignore.
        }
        return;
      }
      webVaultPresence.delete(cleanKey);
    },

    async httpProbeEndpoint(req: HttpProbeRequest): Promise<HttpProbeResponse | null> {
      if (!tauri) return null;
      try {
        return await tauri.invoke<HttpProbeResponse>('http_probe_endpoint', { req });
      } catch {
        return null;
      }
    },

    async sseOpen(req: SseOpenRequest): Promise<string | null> {
      if (!tauri) return null;
      try {
        return await tauri.invoke<string>('sse_open', { req });
      } catch {
        return null;
      }
    },

    async sseReplay(streamId: string, afterSeq: number): Promise<SseChunkEvent[]> {
      if (!tauri) return [];
      try {
        const res = await tauri.invoke<SseChunkEvent[]>('sse_replay', { streamId, afterSeq });
        return Array.isArray(res) ? res : [];
      } catch {
        return [];
      }
    },

    async sseAbort(streamId: string): Promise<boolean> {
      if (!tauri) return false;
      try {
        return Boolean(await tauri.invoke<boolean>('sse_abort', { streamId }));
      } catch {
        return false;
      }
    },

    onSseChunk(cb): () => void {
      return createSafeUnlisten(tauri, 'zylo://sse-chunk', (payload) => {
        if (payload && typeof payload === 'object' && 'streamId' in payload && 'kind' in payload) {
          cb(payload as SseChunkEvent);
        }
      });
    },

    async storeGet(key: string): Promise<string | null> {
      if (!tauri) return null;
      try {
        const res = await tauri.invoke<string | null>('store_get', { key });
        return typeof res === 'string' ? res : null;
      } catch {
        return null;
      }
    },

    async storePut(key: string, value: string): Promise<boolean> {
      if (!tauri) return false;
      try {
        await tauri.invoke('store_put', { key, value });
        return true;
      } catch {
        return false;
      }
    },

    async storeList(): Promise<string[]> {
      if (!tauri) return [];
      try {
        const res = await tauri.invoke<string[]>('store_list');
        return Array.isArray(res) ? res : [];
      } catch {
        return [];
      }
    },

    async snapshotSave(name: string, data: string): Promise<boolean> {
      if (!tauri) return false;
      try {
        await tauri.invoke('snapshot_save', { name, data });
        return true;
      } catch {
        return false;
      }
    },

    async snapshotRestore(name: string): Promise<string | null> {
      if (!tauri) return null;
      try {
        const res = await tauri.invoke<string>('snapshot_restore', { name });
        return typeof res === 'string' ? res : null;
      } catch {
        return null;
      }
    },

    async probeHardware(): Promise<NativeHardwareInfo> {
      if (tauri) {
        try {
          const hw = await tauri.invoke<Partial<NativeHardwareInfo>>('probe_hardware');
          return {
            source: 'tauri',
            soc: hw.soc ?? 'Unknown SoC',
            ramBytes: typeof hw.ramBytes === 'number' ? hw.ramBytes : null,
            availStorageBytes: typeof hw.availStorageBytes === 'number' ? hw.availStorageBytes : null,
            batteryPct: typeof hw.batteryPct === 'number' ? hw.batteryPct : null,
            charging: typeof hw.charging === 'boolean' ? hw.charging : null,
            thermal: hw.thermal ?? 'nominal',
            graphicsBackend: hw.graphicsBackend ?? 'webgl2',
          };
        } catch {
          // Fall through to web probe.
        }
      }
      const nav = globalThis.navigator as { deviceMemory?: number } | undefined;
      const ramGb = typeof nav?.deviceMemory === 'number' ? nav.deviceMemory : null;
      return {
        source: 'web',
        soc: 'Browser WebView',
        ramBytes: ramGb !== null ? ramGb * 1024 * 1024 * 1024 : null,
        availStorageBytes: null,
        batteryPct: null,
        charging: null,
        thermal: 'nominal',
        graphicsBackend: 'webgl2',
      };
    },

    async packsList(): Promise<PackCatalogEntry[]> {
      if (tauri) {
        try {
          const rows = await tauri.invoke<PackCatalogEntry[]>('packs_list');
          if (Array.isArray(rows)) {
            installedPacks = new Map(rows.filter((r) => r.installed).map((r) => [r.id, r]));
            return rows;
          }
        } catch {
          // Fall back to empty-app catalog.
        }
      }
      return DEFAULT_PACK_CATALOG.map((entry) => ({
        ...entry,
        installed: installedPacks.has(entry.id),
        diskBytes: installedPacks.get(entry.id)?.diskBytes ?? 0,
      }));
    },

    async packsInstall(packId: string): Promise<{ ok: boolean; message: string }> {
      if (!tauri) {
        return {
          ok: false,
          message: 'Pack installation requires the Tauri v2 Android shell. Zero weights downloaded in browser preview.',
        };
      }
      try {
        await tauri.invoke('packs_install', { packId });
        const rows = await bridge.packsList();
        const found = rows.find((r) => r.id === packId && r.installed);
        return {
          ok: Boolean(found),
          message: found ? `Installed ${found.title}.` : 'Install finished without verified pack entry.',
        };
      } catch (err) {
        return { ok: false, message: err instanceof Error ? err.message : String(err) };
      }
    },

    async packsRemove(packId: string): Promise<{ ok: boolean; message: string }> {
      if (!tauri) {
        installedPacks.delete(packId);
        return { ok: true, message: 'No local pack stored on this host.' };
      }
      try {
        await tauri.invoke('packs_remove', { packId });
        installedPacks.delete(packId);
        return { ok: true, message: 'Pack removed and storage reclaimed.' };
      } catch (err) {
        return { ok: false, message: err instanceof Error ? err.message : String(err) };
      }
    },

    onPackProgress(cb): () => void {
      return createSafeUnlisten(tauri, 'zylo://pack-progress', (payload) => {
        if (payload && typeof payload === 'object' && 'packId' in payload) {
          cb(payload as PackProgressEvent);
        }
      });
    },

    async ttsStreamScene(
      speakerId: string,
      voiceId: string,
      text: string,
    ): Promise<{ ok: boolean; message: string }> {
      if (!tauri) {
        return { ok: false, message: 'No local voice pack installed.' };
      }
      try {
        await tauri.invoke('tts_stream_scene', { speakerId, voiceId, text });
        return { ok: true, message: 'Streaming scene audio.' };
      } catch (err) {
        return { ok: false, message: err instanceof Error ? err.message : String(err) };
      }
    },

    async ttsStop(): Promise<void> {
      if (!tauri) return;
      try {
        await tauri.invoke('tts_stop');
      } catch {
        // Ignore.
      }
    },

    onTtsPcm(cb): () => void {
      return createSafeUnlisten(tauri, 'zylo://tts-pcm', (payload) => {
        if (payload && typeof payload === 'object' && 'pcmBase64' in payload) {
          cb(payload as TtsChunkEvent);
        }
      });
    },

    async syncStatus(): Promise<SyncStatusSnapshot> {
      if (tauri) {
        try {
          const st = await tauri.invoke<SyncStatusSnapshot>('sync_status');
          if (st && typeof st === 'object') return st;
        } catch {
          // Fall through.
        }
      }
      return {
        enabled: false,
        connected: false,
        repo: null,
        lastSyncedAt: null,
        pendingCommits: 0,
        backend: 'local_only',
      };
    },

    async syncGithubDeviceStart(): Promise<GithubDeviceChallenge> {
      if (tauri) {
        try {
          return await tauri.invoke<GithubDeviceChallenge>('sync_github_device_start');
        } catch {
          // Fall through.
        }
      }
      return {
        userCode: '',
        verificationUri: 'https://github.com/login/device',
        expiresInSec: 900,
        supported: false,
      };
    },

    async syncPushNow(): Promise<{ ok: boolean; message: string }> {
      if (!tauri) {
        return {
          ok: false,
          message: 'Local-only mode. Connect GitHub in the Android shell to push snapshots.',
        };
      }
      try {
        await tauri.invoke('sync_push_now');
        return { ok: true, message: 'Private ledger synced.' };
      } catch (err) {
        return { ok: false, message: err instanceof Error ? err.message : String(err) };
      }
    },

    hasInstalledTtsPack(): boolean {
      for (const p of installedPacks.values()) {
        if (p.kind === 'tts') return true;
      }
      return false;
    },
  };

  return bridge;
}
