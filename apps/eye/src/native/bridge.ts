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
  readonly apiLevel?: number | null;
  readonly vulkanSupported?: boolean | null;
  readonly glesVersion?: string | null;
  readonly lowPower?: boolean | null;
}

export interface VaultStatusInfo {
  readonly scheme: string;
  readonly securityLevel: string;
  readonly strongBoxBacked: boolean;
  readonly available: boolean;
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

export interface PackInstallOptions {
  readonly sourceUrl?: string;
  readonly expectedSha256?: string;
}

export interface PackProgressEvent {
  readonly packId: string;
  readonly downloadedBytes: number;
  readonly totalBytes: number;
  readonly stage: 'downloading' | 'verifying' | 'ready' | 'error';
  readonly message?: string;
}

export interface EngineHookStatus {
  readonly hookId: string;
  readonly localInferenceBundled: boolean;
  readonly panvkBundled: boolean;
  readonly needleTelemetryEnv: readonly [string, string][];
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

export interface DeviceFlowPollOutcome {
  readonly status: 'authorized' | 'pending' | 'slow_down' | 'denied' | 'expired' | 'error';
  readonly intervalSec?: number | null;
  readonly message: string;
}

export interface RepoPushSummary {
  readonly repo: string;
  readonly committedFiles: number;
  readonly blockedSecrets: readonly string[];
}

export interface SafPickedFileEntry {
  readonly name: string;
  readonly relPath: string;
  readonly mimeType: string;
  readonly bytes: number;
  readonly writable: boolean;
}

export interface SafPickResult {
  readonly stagingId: string;
  readonly files: readonly SafPickedFileEntry[];
  readonly totalBytes: number;
  readonly truncated: boolean;
}

export interface SafStagedFilePayload {
  readonly relPath: string;
  readonly bytes: number;
  readonly encoding: 'utf8' | 'base64';
  readonly data: string;
}

export interface LanBroadcastStatus {
  readonly running: boolean;
  readonly bindAddr: string | null;
  readonly port: number | null;
  readonly authRequired: boolean;
  readonly readOnly: boolean;
  readonly emittedFrames: number;
  readonly activeSubscribers: number;
}

export interface LanPeerEvent {
  readonly name: string;
  readonly host?: string;
  readonly port?: number;
  readonly status: 'found' | 'resolved' | 'lost';
}

export interface WikiFetchResult {
  readonly title: string;
  readonly sourceUrl: string;
  readonly host: string;
  readonly priority: 'primary' | 'fallback';
  readonly extract: string;
  readonly truncated: boolean;
}

export interface WikiCadenceHint {
  readonly tier: string;
  readonly mode: 'manual' | 'arc_beats' | 'strict_verify';
  readonly minTurnsBetweenFetches: number;
  readonly priority: 'primary' | 'fallback';
}

export interface TtsChunkEvent {
  readonly speakerId: string;
  readonly sampleRate: number;
  readonly pcmBase64: string;
  readonly done: boolean;
}

export interface LiteRtStatus {
  readonly available: boolean;
  readonly runtime: string;
  readonly version: string;
  readonly loaded: boolean;
  readonly modelPath: string | null;
  readonly modelName: string | null;
  readonly backend: 'gpu' | 'cpu' | string;
  readonly busy: boolean;
  readonly modelsDir: string;
  readonly freeBytes: number;
  readonly loadMs?: number;
  readonly fallbackUsed?: boolean;
}

export interface LiteRtModelEntry {
  readonly fileName: string;
  readonly path: string;
  readonly sizeBytes: number;
  readonly active: boolean;
}

export interface LiteRtListResult {
  readonly models: readonly LiteRtModelEntry[];
  readonly freeBytes: number;
  readonly modelsDir: string;
}

export interface LiteRtProgressEvent {
  readonly fileName: string;
  readonly copiedBytes: number;
  readonly totalBytes: number;
  readonly stage: 'copying' | 'downloading' | 'verifying' | 'ready' | 'canceled' | 'error';
  readonly message?: string;
}

export interface LiteRtGenerateRequest {
  readonly systemPrompt?: string;
  readonly userPrompt: string;
  readonly temperature?: number;
  readonly topK?: number;
  readonly seed?: number;
  readonly maxOutputTokens?: number;
  readonly enableThinking?: boolean;
}

export interface LiteRtDownloadOptions {
  readonly sourceUrl: string;
  readonly fileName?: string;
  readonly expectedSha256?: string;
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
  {
    id: 'pack_stage3d_instrument',
    title: '3D Stage Packs (.glb)',
    kind: 'stage3d',
    version: '1.0.0',
    sizeBytes: 12 * 1024 * 1024,
    spdxLicense: 'Apache-2.0',
    description: 'Optional non-directive .glb scene geometry and textures for spatial views.',
    licenseFence: 'Pure data meshes only; zero executable code and optional for text play.',
    sha256Prefix: 'manifest-verified',
    installed: false,
    diskBytes: 0,
    capabilities: ['stage_3d'],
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
  recenterMotion(): Promise<boolean>;
  haptic(kind: HapticKind): void;
  postObserverNotification(title: string, text: string): Promise<boolean>;
  openExternalUrl(url: string): Promise<boolean>;
  vaultSet(key: string, secret: string): Promise<boolean>;
  vaultHas(key: string): Promise<boolean>;
  vaultDelete(key: string): Promise<void>;
  vaultStatus(): Promise<VaultStatusInfo>;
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
  packsInstall(packId: string, opts?: PackInstallOptions): Promise<{ ok: boolean; message: string }>;
  packsRemove(packId: string): Promise<{ ok: boolean; message: string }>;
  engineHookStatus(): Promise<EngineHookStatus>;
  onPackProgress(cb: (ev: PackProgressEvent) => void): () => void;
  ttsStreamScene(speakerId: string, voiceId: string, text: string): Promise<{ ok: boolean; message: string }>;
  ttsStop(): Promise<void>;
  onTtsPcm(cb: (ev: TtsChunkEvent) => void): () => void;
  syncStatus(): Promise<SyncStatusSnapshot>;
  syncGithubConfigure(clientId: string, repoName?: string): Promise<{ ok: boolean; message: string }>;
  syncGithubDeviceStart(clientId?: string): Promise<GithubDeviceChallenge>;
  syncGithubDevicePoll(): Promise<DeviceFlowPollOutcome>;
  syncGithubDisconnect(): Promise<void>;
  syncPushNow(repoName?: string): Promise<{ ok: boolean; message: string; summary?: RepoPushSummary }>;
  syncExportSkill(ledgerName?: string): Promise<string>;
  safPickDocuments(): Promise<SafPickResult | null>;
  safPickFolder(): Promise<SafPickResult | null>;
  safReadStaged(stagingId: string, relPath: string): Promise<SafStagedFilePayload | null>;
  safClearStaging(stagingId: string): Promise<void>;
  safExportText(fileName: string, mimeType: string, content: string): Promise<boolean>;
  lanBroadcastStart(opts?: {
    port?: number;
    serviceName?: string;
    vaultTokenRef?: string;
  }): Promise<LanBroadcastStatus>;
  lanBroadcastStop(): Promise<LanBroadcastStatus>;
  lanBroadcastStatus(): Promise<LanBroadcastStatus>;
  lanBroadcastEmitRaw(rawUtf8: string): Promise<number>;
  lanDiscoverStart(): Promise<boolean>;
  lanDiscoverStop(): Promise<void>;
  onLanPeer(cb: (peer: LanPeerEvent) => void): () => void;
  wikiFetchExtract(apiUrl: string, query: string): Promise<WikiFetchResult>;
  wikiCadenceHint(tier: string, host?: string): Promise<WikiCadenceHint>;
  litertStatus(): Promise<LiteRtStatus>;
  litertListModels(): Promise<LiteRtListResult>;
  litertPickModel(): Promise<LiteRtModelEntry | null>;
  litertCancelImport(): Promise<void>;
  litertLoadModel(modelPath: string, backend?: 'gpu' | 'cpu', maxNumTokens?: number): Promise<LiteRtStatus>;
  litertUnloadModel(): Promise<void>;
  litertDeleteModel(fileName: string): Promise<boolean>;
  litertGenerateStream(req: LiteRtGenerateRequest): Promise<string>;
  litertCancelStream(streamId: string): Promise<boolean>;
  litertDownloadModel(opts: LiteRtDownloadOptions): Promise<LiteRtModelEntry>;
  onLiteRtProgress(cb: (ev: LiteRtProgressEvent) => void): () => void;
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

function classifyWikiHostLocal(host?: string): 'primary' | 'fallback' {
  const lower = (host ?? '').trim().toLowerCase();
  if (lower === 'wikipedia.org' || lower.endsWith('.wikipedia.org')) {
    return 'fallback';
  }
  return 'primary';
}

function suggestWikiCadenceLocal(tier: string, host?: string): WikiCadenceHint {
  const upper = tier.trim().toUpperCase() || 'L3';
  const priority = classifyWikiHostLocal(host);
  if (upper === 'L1' || upper === 'L2') {
    return { tier: upper, mode: 'manual', minTurnsBetweenFetches: 12, priority };
  }
  if (upper === 'L4' || upper === 'L5') {
    return { tier: upper, mode: 'strict_verify', minTurnsBetweenFetches: 1, priority };
  }
  return { tier: upper, mode: 'arc_beats', minTurnsBetweenFetches: 4, priority };
}

function buildPortableSkillLocal(ledgerName: string): string {
  const title = ledgerName.trim() || 'Zylo Local Ledger';
  return [
    '---',
    'name: zylo-ledger-sync',
    'description: Read and commit portable Zylo local ledger files directly via git pull/push without a live MCP server.',
    '---',
    '',
    `# ${title} — Portable Ledger Skill`,
    '',
    '## Layout',
    '- `store/` — Atomic UTF-8 records written by the local app harness.',
    '- `checkpoints/` — Immutable FNV-64 checksummed snapshots.',
    '- `events/` — Append-only per-actor JSONL records.',
    '',
    '## Safety Rules',
    '1. Never commit API keys, OAuth tokens, `.env` files, or raw HTTP headers.',
    '2. Run `git pull --rebase` before appending records from another device.',
    '3. Verify checksums before restoring any checkpoint file.',
    '4. Keep files plain UTF-8 JSON/JSONL so the repository remains 100% portable across GitHub, Codeberg, GitLab, or self-hosted Git.',
    '',
  ].join('\n');
}

const INACTIVE_LAN: LanBroadcastStatus = Object.freeze({
  running: false,
  bindAddr: null,
  port: null,
  authRequired: false,
  readOnly: true,
  emittedFrames: 0,
  activeSubscribers: 0,
});

export function createNativeBridge(options: NativeBridgeOptions = {}): NativeBridge {
  const tauri = options.tauri === undefined ? getGlobalTauri() : options.tauri;
  const isNative = tauri !== null;

  // Web preview state — strictly holds presence flags, NEVER raw secret strings.
  const webVaultPresence = new Set<string>();
  const webKvStore = new Map<string, string>();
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

    async recenterMotion(): Promise<boolean> {
      if (!tauri) return false;
      try {
        return Boolean(await tauri.invoke<boolean>('recenter_motion'));
      } catch {
        return false;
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

    async postObserverNotification(title: string, text: string): Promise<boolean> {
      if (!tauri) return false;
      try {
        return Boolean(await tauri.invoke<boolean>('post_observer_notification', { title, text }));
      } catch {
        return false;
      }
    },

    async openExternalUrl(url: string): Promise<boolean> {
      const trimmed = url.trim();
      if (!trimmed.startsWith('https://')) return false;
      if (tauri) {
        try {
          return Boolean(await tauri.invoke<boolean>('open_external_url', { url: trimmed }));
        } catch {
          return false;
        }
      }
      if (typeof window !== 'undefined') {
        window.open(trimmed, '_blank', 'noopener,noreferrer');
        return true;
      }
      return false;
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

    async vaultStatus(): Promise<VaultStatusInfo> {
      if (tauri) {
        try {
          const st = await tauri.invoke<VaultStatusInfo>('vault_status');
          if (st && typeof st.scheme === 'string') return st;
        } catch {
          // Fall through.
        }
      }
      return {
        scheme: 'web_presence_only',
        securityLevel: 'memory',
        strongBoxBacked: false,
        available: true,
      };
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
      if (tauri) {
        try {
          const res = await tauri.invoke<string | null>('store_get', { key });
          return typeof res === 'string' ? res : null;
        } catch {
          return null;
        }
      }
      return webKvStore.get(key) ?? null;
    },

    async storePut(key: string, value: string): Promise<boolean> {
      if (tauri) {
        try {
          await tauri.invoke('store_put', { key, value });
          return true;
        } catch {
          return false;
        }
      }
      webKvStore.set(key, value);
      return true;
    },

    async storeList(): Promise<string[]> {
      if (tauri) {
        try {
          const res = await tauri.invoke<string[]>('store_list');
          return Array.isArray(res) ? res : [];
        } catch {
          return [];
        }
      }
      return [...webKvStore.keys()].sort();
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
            apiLevel: typeof hw.apiLevel === 'number' ? hw.apiLevel : null,
            vulkanSupported: typeof hw.vulkanSupported === 'boolean' ? hw.vulkanSupported : null,
            glesVersion: typeof hw.glesVersion === 'string' ? hw.glesVersion : null,
            lowPower: typeof hw.lowPower === 'boolean' ? hw.lowPower : null,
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

    async packsInstall(
      packId: string,
      opts?: PackInstallOptions,
    ): Promise<{ ok: boolean; message: string }> {
      if (!tauri) {
        return {
          ok: false,
          message: 'Pack installation requires the Tauri v2 Android shell. Zero weights downloaded in browser preview.',
        };
      }
      try {
        await tauri.invoke('packs_install', {
          packId,
          ...(opts?.sourceUrl ? { sourceUrl: opts.sourceUrl } : {}),
          ...(opts?.expectedSha256 ? { expectedSha256: opts.expectedSha256 } : {}),
        });
        const rows = await bridge.packsList();
        const found = rows.find((r) => r.id === packId && r.installed);
        return {
          ok: Boolean(found),
          message: found ? `Verified and installed ${found.title}.` : 'Install finished without verified pack entry.',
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

    async engineHookStatus(): Promise<EngineHookStatus> {
      if (tauri) {
        try {
          const st = await tauri.invoke<EngineHookStatus>('engine_hook_status');
          if (st && typeof st.hookId === 'string') return st;
        } catch {
          // Fall through.
        }
      }
      return {
        hookId: 'none',
        localInferenceBundled: false,
        panvkBundled: false,
        needleTelemetryEnv: [
          ['NEEDLE_TELEMETRY', '0'],
          ['CACTUS_TELEMETRY', '0'],
          ['DO_NOT_TRACK', '1'],
        ],
      };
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

    async syncGithubConfigure(clientId: string, repoName?: string): Promise<{ ok: boolean; message: string }> {
      if (!tauri) {
        return { ok: false, message: 'GitHub OAuth Device Flow requires the native Android shell.' };
      }
      try {
        await tauri.invoke('sync_github_configure', {
          clientId,
          ...(repoName ? { repoName } : {}),
        });
        return { ok: true, message: 'OAuth client configured.' };
      } catch (err) {
        return { ok: false, message: err instanceof Error ? err.message : String(err) };
      }
    },

    async syncGithubDeviceStart(clientId?: string): Promise<GithubDeviceChallenge> {
      if (tauri) {
        try {
          return await tauri.invoke<GithubDeviceChallenge>('sync_github_device_start', {
            ...(clientId ? { clientId } : {}),
          });
        } catch (err) {
          return {
            userCode: '',
            verificationUri: 'https://github.com/login/device',
            expiresInSec: 0,
            supported: false,
          };
        }
      }
      return {
        userCode: '',
        verificationUri: 'https://github.com/login/device',
        expiresInSec: 900,
        supported: false,
      };
    },

    async syncGithubDevicePoll(): Promise<DeviceFlowPollOutcome> {
      if (!tauri) {
        return { status: 'error', message: 'Device flow polling requires the native shell.' };
      }
      try {
        return await tauri.invoke<DeviceFlowPollOutcome>('sync_github_device_poll');
      } catch (err) {
        return { status: 'error', message: err instanceof Error ? err.message : String(err) };
      }
    },

    async syncGithubDisconnect(): Promise<void> {
      if (!tauri) return;
      try {
        await tauri.invoke('sync_github_disconnect');
      } catch {
        // Ignore.
      }
    },

    async syncPushNow(
      repoName?: string,
    ): Promise<{ ok: boolean; message: string; summary?: RepoPushSummary }> {
      if (!tauri) {
        return {
          ok: false,
          message: 'Local-only mode. Connect GitHub in the Android shell to push snapshots.',
        };
      }
      try {
        const summary = await tauri.invoke<RepoPushSummary>('sync_push_now', {
          ...(repoName ? { repoName } : {}),
        });
        return {
          ok: true,
          message: `Synced ${summary.committedFiles} file${summary.committedFiles === 1 ? '' : 's'} to ${summary.repo}.`,
          summary,
        };
      } catch (err) {
        return { ok: false, message: err instanceof Error ? err.message : String(err) };
      }
    },

    async syncExportSkill(ledgerName?: string): Promise<string> {
      if (tauri) {
        try {
          return await tauri.invoke<string>('sync_export_skill', {
            ...(ledgerName ? { ledgerName } : {}),
          });
        } catch {
          // Fall through.
        }
      }
      return buildPortableSkillLocal(ledgerName ?? 'Zylo Local Ledger');
    },

    async safPickDocuments(): Promise<SafPickResult | null> {
      if (!tauri) return null;
      try {
        return await tauri.invoke<SafPickResult>('saf_pick_documents');
      } catch {
        return null;
      }
    },

    async safPickFolder(): Promise<SafPickResult | null> {
      if (!tauri) return null;
      try {
        return await tauri.invoke<SafPickResult>('saf_pick_folder');
      } catch {
        return null;
      }
    },

    async safReadStaged(stagingId: string, relPath: string): Promise<SafStagedFilePayload | null> {
      if (!tauri) return null;
      try {
        return await tauri.invoke<SafStagedFilePayload>('saf_read_staged', { stagingId, relPath });
      } catch {
        return null;
      }
    },

    async safClearStaging(stagingId: string): Promise<void> {
      if (!tauri) return;
      try {
        await tauri.invoke('saf_clear_staging', { stagingId });
      } catch {
        // Ignore.
      }
    },

    async safExportText(fileName: string, mimeType: string, content: string): Promise<boolean> {
      if (!tauri) return false;
      try {
        return Boolean(await tauri.invoke<boolean>('saf_export_text', { fileName, mimeType, content }));
      } catch {
        return false;
      }
    },

    async lanBroadcastStart(opts): Promise<LanBroadcastStatus> {
      if (!tauri) return { ...INACTIVE_LAN };
      try {
        return await tauri.invoke<LanBroadcastStatus>('lan_broadcast_start', {
          ...(opts?.port !== undefined ? { port: opts.port } : {}),
          ...(opts?.serviceName ? { serviceName: opts.serviceName } : {}),
          ...(opts?.vaultTokenRef ? { vaultTokenRef: opts.vaultTokenRef } : {}),
        });
      } catch {
        return { ...INACTIVE_LAN };
      }
    },

    async lanBroadcastStop(): Promise<LanBroadcastStatus> {
      if (!tauri) return { ...INACTIVE_LAN };
      try {
        return await tauri.invoke<LanBroadcastStatus>('lan_broadcast_stop');
      } catch {
        return { ...INACTIVE_LAN };
      }
    },

    async lanBroadcastStatus(): Promise<LanBroadcastStatus> {
      if (!tauri) return { ...INACTIVE_LAN };
      try {
        return await tauri.invoke<LanBroadcastStatus>('lan_broadcast_status');
      } catch {
        return { ...INACTIVE_LAN };
      }
    },

    async lanBroadcastEmitRaw(rawUtf8: string): Promise<number> {
      if (!tauri) return 0;
      try {
        return await tauri.invoke<number>('lan_broadcast_emit_raw', { rawUtf8 });
      } catch {
        return 0;
      }
    },

    async lanDiscoverStart(): Promise<boolean> {
      if (!tauri) return false;
      try {
        return Boolean(await tauri.invoke<boolean>('lan_discover_start'));
      } catch {
        return false;
      }
    },

    async lanDiscoverStop(): Promise<void> {
      if (!tauri) return;
      try {
        await tauri.invoke('lan_discover_stop');
      } catch {
        // Ignore.
      }
    },

    onLanPeer(cb): () => void {
      return createSafeUnlisten(tauri, 'zylo://lan-peer', (payload) => {
        if (payload && typeof payload === 'object' && 'name' in payload && 'status' in payload) {
          const ev = payload as LanPeerEvent;
          if (ev.status === 'found' || ev.status === 'resolved' || ev.status === 'lost') {
            cb(ev);
          }
        }
      });
    },

    async wikiFetchExtract(apiUrl: string, query: string): Promise<WikiFetchResult> {
      if (!tauri) {
        throw new Error('Wiki fetch uses the native HTTPS caretaker client on Android.');
      }
      return tauri.invoke<WikiFetchResult>('wiki_fetch_extract', { apiUrl, query });
    },

    async wikiCadenceHint(tier: string, host?: string): Promise<WikiCadenceHint> {
      if (tauri) {
        try {
          return await tauri.invoke<WikiCadenceHint>('wiki_cadence_hint', {
            tier,
            ...(host ? { host } : {}),
          });
        } catch {
          // Fall through.
        }
      }
      return suggestWikiCadenceLocal(tier, host);
    },

    async litertStatus(): Promise<LiteRtStatus> {
      if (tauri) {
        try {
          const st = await tauri.invoke<LiteRtStatus>('litert_status');
          if (st && typeof st.available === 'boolean') return st;
        } catch {
          // Fall through.
        }
      }
      return {
        available: false,
        runtime: 'litertlm-android',
        version: '0.21.0',
        loaded: false,
        modelPath: null,
        modelName: null,
        backend: 'gpu',
        busy: false,
        modelsDir: '',
        freeBytes: 0,
      };
    },

    async litertListModels(): Promise<LiteRtListResult> {
      if (tauri) {
        try {
          const res = await tauri.invoke<LiteRtListResult>('litert_list_models');
          if (res && Array.isArray(res.models)) return res;
        } catch {
          // Fall through.
        }
      }
      return { models: [], freeBytes: 0, modelsDir: '' };
    },

    async litertPickModel(): Promise<LiteRtModelEntry | null> {
      if (!tauri) return null;
      return tauri.invoke<LiteRtModelEntry>('litert_pick_model');
    },

    async litertCancelImport(): Promise<void> {
      if (!tauri) return;
      try {
        await tauri.invoke('litert_cancel_import');
      } catch {
        // Ignore.
      }
    },

    async litertLoadModel(
      modelPath: string,
      backend: 'gpu' | 'cpu' = 'gpu',
      maxNumTokens = 4096,
    ): Promise<LiteRtStatus> {
      if (!tauri) {
        throw new Error('On-device LiteRT-LM requires the Android app.');
      }
      return tauri.invoke<LiteRtStatus>('litert_load_model', {
        modelPath,
        backend,
        maxNumTokens,
      });
    },

    async litertUnloadModel(): Promise<void> {
      if (!tauri) return;
      try {
        await tauri.invoke('litert_unload_model');
      } catch {
        // Ignore.
      }
    },

    async litertDeleteModel(fileName: string): Promise<boolean> {
      if (!tauri) return false;
      try {
        return Boolean(await tauri.invoke<boolean>('litert_delete_model', { fileName }));
      } catch {
        return false;
      }
    },

    async litertGenerateStream(req: LiteRtGenerateRequest): Promise<string> {
      if (!tauri) {
        throw new Error('On-device LiteRT-LM requires the Android app.');
      }
      return tauri.invoke<string>('litert_generate_stream', {
        systemPrompt: req.systemPrompt ?? '',
        userPrompt: req.userPrompt,
        temperature: req.temperature ?? 0.7,
        topK: req.topK ?? 40,
        seed: req.seed ?? 42,
        maxOutputTokens: req.maxOutputTokens ?? 1024,
        enableThinking: req.enableThinking ?? false,
      });
    },

    async litertCancelStream(streamId: string): Promise<boolean> {
      if (!tauri) return false;
      try {
        return Boolean(await tauri.invoke<boolean>('litert_cancel_stream', { streamId }));
      } catch {
        return false;
      }
    },

    async litertDownloadModel(opts: LiteRtDownloadOptions): Promise<LiteRtModelEntry> {
      if (!tauri) {
        throw new Error('Model downloads require the Android app.');
      }
      return tauri.invoke<LiteRtModelEntry>('litert_download_model', {
        sourceUrl: opts.sourceUrl,
        ...(opts.fileName ? { fileName: opts.fileName } : {}),
        ...(opts.expectedSha256 ? { expectedSha256: opts.expectedSha256 } : {}),
      });
    },

    onLiteRtProgress(cb): () => void {
      return createSafeUnlisten(tauri, 'zylo://litert-progress', (payload) => {
        if (payload && typeof payload === 'object' && 'stage' in payload) {
          cb(payload as LiteRtProgressEvent);
        }
      });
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
