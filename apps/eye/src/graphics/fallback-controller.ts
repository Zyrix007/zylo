/**
 * Unified 3D graphics fallback & choreography controller:
 * Auto chain: WebGL2 3D Fluid -> Canvas2D 3D Emissive -> Plain Text.
 * Manages:
 * - Critically damped spring aperture opening (`0` -> `1`)
 * - Damped pointer / drag / gyro 3D camera parallax
 * - 3D Bezier portal fly-through + staggered cyan synaptic wave pulse
 * - Mobile GPU coexistence guard (low-power ~12fps, 14% opacity, bloom off during Play / inference)
 * - Frame-time telemetry (`avgFrameMs`, `framesRendered`) for verification without fake metrics.
 */
import { probeEyeHardware } from '../adapters/hardware.js';
import { EYE_SPRINGS, isSpringSettled, stepSpring, type SpringState } from '../gestures/springs.js';
import { OBSERVER_CORE_LINES } from '../ui/observer-copy.js';
import { createCanvas2dRenderer } from './canvas2d-filaments.js';
import { createPlainTextRenderer } from './plain-text-view.js';
import {
  DEFAULT_EYE_TOPOLOGY,
  createZoomState,
  type EyeRenderState,
  type ProjectedNode,
  type TopologyGraph,
} from './topology.js';
import {
  createWebgl2Renderer,
  type EyeRendererInstance,
  type RendererCallbacks,
} from './webgl2-filaments.js';

export type EyeRendererMode = 'webgl2' | 'canvas2d' | 'plain_text';
export type EyeRendererPreference = 'auto' | EyeRendererMode;

export interface FallbackBackendFactories {
  readonly webgl2: (host: HTMLElement, graph: TopologyGraph, cb: RendererCallbacks) => EyeRendererInstance;
  readonly canvas2d: (host: HTMLElement, graph: TopologyGraph, cb: RendererCallbacks) => EyeRendererInstance;
  readonly plain_text: (host: HTMLElement, graph: TopologyGraph, cb: RendererCallbacks) => EyeRendererInstance;
}

export interface FallbackSelectionResult {
  readonly instance: EyeRendererInstance;
  readonly mode: EyeRendererMode;
  readonly attempted: readonly EyeRendererMode[];
  readonly errors: readonly string[];
}

const DEFAULT_FACTORIES: FallbackBackendFactories = {
  webgl2: createWebgl2Renderer,
  canvas2d: createCanvas2dRenderer,
  plain_text: createPlainTextRenderer,
};

const ORDER_BY_PREFERENCE: Readonly<Record<EyeRendererPreference, readonly EyeRendererMode[]>> = {
  auto: ['webgl2', 'canvas2d', 'plain_text'],
  webgl2: ['webgl2', 'canvas2d', 'plain_text'],
  canvas2d: ['canvas2d', 'plain_text'],
  plain_text: ['plain_text'],
};

export function selectFallbackRenderer(
  host: HTMLElement,
  graph: TopologyGraph,
  callbacks: RendererCallbacks,
  options?: {
    readonly preference?: EyeRendererPreference;
    readonly recommended?: EyeRendererMode;
    readonly factories?: FallbackBackendFactories;
  },
): FallbackSelectionResult {
  const pref = options?.preference ?? 'auto';
  const factories = options?.factories ?? DEFAULT_FACTORIES;
  const baseOrder = ORDER_BY_PREFERENCE[pref];
  const order: EyeRendererMode[] =
    pref === 'auto' && options?.recommended
      ? [
          options.recommended,
          ...baseOrder.filter((m) => m !== options.recommended),
        ]
      : [...baseOrder];

  const attempted: EyeRendererMode[] = [];
  const errors: string[] = [];

  for (const mode of order) {
    attempted.push(mode);
    try {
      const instance = factories[mode](host, graph, callbacks);
      return { instance, mode, attempted, errors };
    } catch (err) {
      errors.push(`${mode}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  throw new Error(`All renderer tiers failed: ${errors.join('; ')}`);
}

const CYCLE_ORDER: readonly EyeRendererPreference[] = ['auto', 'webgl2', 'canvas2d', 'plain_text'];

export class EyeFallbackController {
  private readonly host: HTMLElement;
  private readonly graph: TopologyGraph;
  private readonly factories: FallbackBackendFactories;
  private readonly onModeChange?: (mode: EyeRendererMode, pref: EyeRendererPreference) => void;
  private readonly onNodeSelect?: (nodeId: string) => void;
  private readonly onProjectedNodes?: (nodes: readonly ProjectedNode[], width: number, height: number) => void;
  private readonly onApertureUpdate?: (openAmount: number) => void;
  private readonly onParallaxUpdate?: (px: number, py: number) => void;

  private preference: EyeRendererPreference = 'auto';
  private activeMode: EyeRendererMode = 'plain_text';
  private instance: EyeRendererInstance | null = null;
  private rafId: number | null = null;
  private lastFrameTs = 0;
  private lastRenderTs = 0;
  private timeSec = 0;
  private framesRendered = 0;
  private avgFrameMs = 0;
  private avgRafMs = 0;
  private dprScale = 1.0;
  private batterySave = false;
  private batteryObj: (EventTarget & { charging?: boolean; level?: number }) | null = null;
  private docHidden = false;
  private signalBurst = 0;
  private lastErrors: readonly string[] = [];
  private contextLostReason: string | null = null;
  private cachedRecommended: EyeRendererMode = 'webgl2';

  private parallaxTargetX = 0;
  private parallaxTargetY = 0;
  private parallaxXSpring: SpringState = { value: 0, velocity: 0 };
  private parallaxYSpring: SpringState = { value: 0, velocity: 0 };
  private apertureTarget = 1;
  private apertureSpring: SpringState = { value: 1, velocity: 0 };
  private portalTarget = 0;
  private portalDoneCb: (() => void) | null = null;
  private waveActive = false;
  private disposed = false;

  private readonly onVisibilityChange = (): void => {
    const hidden = typeof document !== 'undefined' ? Boolean(document.hidden) : false;
    this.docHidden = hidden;
    if (hidden) {
      this.stopLoop();
    } else if (!this.state.paused && !this.disposed) {
      this.startLoop();
    }
  };

  private readonly onBatteryChange = (): void => {
    const b = this.batteryObj;
    if (!b) return;
    const low = !b.charging && typeof b.level === 'number' && b.level < 0.25;
    if (this.batterySave !== low) {
      this.batterySave = low;
      this.state = { ...this.state, batterySave: low };
      this.renderNow();
    }
  };

  private state: EyeRenderState = {
    activeNodeId: null,
    hoveredNodeId: null,
    pulsePhase: 0,
    timeSec: 0,
    loading: false,
    thinking: false,
    errorMode: false,
    paused: false,
    lowPower: false,
    presenceOpacity: 0.9,
    apertureOpen: 1,
    parallaxX: 0,
    parallaxY: 0,
    portalProgress: 0,
    portalNodeId: null,
    waveProgress: -1,
    waveOriginId: null,
    dprScale: 1.0,
    batterySave: false,
    signalBurst: 0,
    statusLine: OBSERVER_CORE_LINES.status_watching,
    zoom: createZoomState(),
  };

  constructor(
    host: HTMLElement,
    options?: {
      readonly graph?: TopologyGraph;
      readonly preference?: EyeRendererPreference;
      readonly paused?: boolean;
      readonly initialAperture?: number;
      readonly factories?: FallbackBackendFactories;
      readonly onModeChange?: (mode: EyeRendererMode, pref: EyeRendererPreference) => void;
      readonly onNodeSelect?: (nodeId: string) => void;
      readonly onProjectedNodes?: (nodes: readonly ProjectedNode[], width: number, height: number) => void;
      readonly onApertureUpdate?: (openAmount: number) => void;
      readonly onParallaxUpdate?: (px: number, py: number) => void;
    },
  ) {
    this.host = host;
    this.graph = options?.graph ?? DEFAULT_EYE_TOPOLOGY;
    this.factories = options?.factories ?? DEFAULT_FACTORIES;
    if (options?.onModeChange) this.onModeChange = options.onModeChange;
    if (options?.onNodeSelect) this.onNodeSelect = options.onNodeSelect;
    if (options?.onProjectedNodes) this.onProjectedNodes = options.onProjectedNodes;
    if (options?.onApertureUpdate) this.onApertureUpdate = options.onApertureUpdate;
    if (options?.onParallaxUpdate) this.onParallaxUpdate = options.onParallaxUpdate;
    const hw = probeEyeHardware();
    this.cachedRecommended = hw.recommended_renderer;
    this.preference = options?.preference ?? 'auto';
    const initAp = options?.initialAperture ?? 1;
    this.apertureTarget = initAp;
    this.apertureSpring = { value: initAp, velocity: 0 };
    this.state = {
      ...this.state,
      apertureOpen: initAp,
      paused: options?.paused ?? hw.reduced_motion,
    };

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      this.docHidden = Boolean(document.hidden);
      document.addEventListener('visibilitychange', this.onVisibilityChange);
    }
    const nav = globalThis.navigator as
      | (Navigator & {
          getBattery?: () => Promise<EventTarget & { charging?: boolean; level?: number }>;
        })
      | undefined;
    if (nav && typeof nav.getBattery === 'function') {
      void nav
        .getBattery()
        .then((bat) => {
          if (this.disposed) return;
          this.batteryObj = bat;
          bat.addEventListener('chargingchange', this.onBatteryChange);
          bat.addEventListener('levelchange', this.onBatteryChange);
          this.onBatteryChange();
        })
        .catch(() => undefined);
    }

    this.mountCurrent(this.cachedRecommended);
  }

  get mode(): EyeRendererMode {
    return this.activeMode;
  }

  get currentPreference(): EyeRendererPreference {
    return this.preference;
  }

  get currentState(): EyeRenderState {
    return this.state;
  }

  get fallbackDiagnostics(): {
    readonly preference: EyeRendererPreference;
    readonly activeMode: EyeRendererMode;
    readonly errors: readonly string[];
    readonly contextLostReason: string | null;
  } {
    return {
      preference: this.preference,
      activeMode: this.activeMode,
      errors: this.lastErrors,
      contextLostReason: this.contextLostReason,
    };
  }

  get frameStats(): {
    readonly frames: number;
    readonly avgFrameMs: number;
    readonly avgRafMs: number;
    readonly dprScale: number;
    readonly batterySave: boolean;
  } {
    return {
      frames: this.framesRendered,
      avgFrameMs: Number(this.avgFrameMs.toFixed(2)),
      avgRafMs: Number(this.avgRafMs.toFixed(2)),
      dprScale: Number(this.dprScale.toFixed(2)),
      batterySave: this.batterySave,
    };
  }

  setPreference(pref: EyeRendererPreference): EyeRendererMode {
    this.preference = pref;
    return this.mountCurrent(this.cachedRecommended);
  }

  cyclePreference(): EyeRendererMode {
    const idx = CYCLE_ORDER.indexOf(this.preference);
    const next = CYCLE_ORDER[(idx + 1) % CYCLE_ORDER.length] ?? 'auto';
    return this.setPreference(next);
  }

  setPaused(paused: boolean): void {
    this.state = { ...this.state, paused };
    this.renderNow();
    if (paused) {
      this.stopLoop();
    } else if (!this.docHidden) {
      this.startLoop();
    }
  }

  setLowPower(lowPower: boolean): void {
    if (this.state.lowPower === lowPower) return;
    this.state = { ...this.state, lowPower };
    this.renderNow();
  }

  setPresenceOpacity(presenceOpacity: number): void {
    const clamped = Math.max(0.06, Math.min(1, presenceOpacity));
    if (this.state.presenceOpacity === clamped) return;
    this.state = { ...this.state, presenceOpacity: clamped };
    this.renderNow();
  }

  setApertureTarget(target: number): void {
    this.apertureTarget = Math.max(0, Math.min(1, target));
    if (this.state.paused) {
      this.apertureSpring = { value: this.apertureTarget, velocity: 0 };
      this.state = { ...this.state, apertureOpen: this.apertureTarget };
      this.onApertureUpdate?.(this.apertureTarget);
      this.renderNow();
      return;
    }
    this.startLoop();
  }

  setParallaxTarget(nx: number, ny: number): void {
    this.parallaxTargetX = Math.max(-1, Math.min(1, nx));
    this.parallaxTargetY = Math.max(-1, Math.min(1, ny));
  }

  setHoveredNode(nodeId: string | null): void {
    if (this.state.hoveredNodeId === nodeId) return;
    this.state = { ...this.state, hoveredNodeId: nodeId };
    this.renderNow();
  }

  fireSynapticWave(originId: string | null): void {
    if (this.state.paused) return;
    this.waveActive = true;
    this.state = { ...this.state, waveProgress: 0, waveOriginId: originId };
    this.startLoop();
  }

  /**
   * Action -> wire signal burst triggered on Save / Fork / Seal operations (`ac_10`).
   */
  fireSignalBurst(originId: string | null = 'hub'): void {
    if (this.state.paused) return;
    this.signalBurst = 1.0;
    this.waveActive = true;
    this.state = { ...this.state, signalBurst: 1.0, waveProgress: 0, waveOriginId: originId };
    this.startLoop();
  }

  /**
   * Triggers a 3D cubic Bezier portal fly-through into `nodeId` while firing staggered cyan waves.
   * Under reduced-motion / paused mode, invokes `onComplete` immediately without motion.
   */
  flyThroughToNode(nodeId: string, onComplete?: () => void): void {
    this.state = { ...this.state, activeNodeId: nodeId, portalNodeId: nodeId };
    if (this.state.paused) {
      this.portalTarget = 0;
      this.state = { ...this.state, portalProgress: 0, waveProgress: -1 };
      this.renderNow();
      onComplete?.();
      return;
    }
    this.portalTarget = 1;
    this.waveActive = true;
    this.portalDoneCb = onComplete ?? null;
    this.state = { ...this.state, portalProgress: 0.01, waveProgress: 0, waveOriginId: nodeId };
    this.startLoop();
  }

  resetPortalCamera(): void {
    this.portalTarget = 0;
    this.portalDoneCb = null;
    if (this.state.paused) {
      this.state = { ...this.state, portalProgress: 0, portalNodeId: null, waveProgress: -1 };
      this.renderNow();
      return;
    }
    this.startLoop();
  }

  setStreamState(
    patch: Partial<
      Pick<EyeRenderState, 'activeNodeId' | 'loading' | 'thinking' | 'errorMode' | 'statusLine' | 'lowPower'>
    >,
  ): void {
    this.state = { ...this.state, ...patch };
    this.renderNow();
  }

  renderNow(): void {
    if (!this.instance) return;
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    this.instance.render(this.state);
    if (typeof performance !== 'undefined') {
      const elapsed = performance.now() - t0;
      this.framesRendered += 1;
      this.avgFrameMs =
        this.framesRendered === 1 ? elapsed : this.avgFrameMs * 0.9 + elapsed * 0.1;

      // Adaptive resolution EMA hysteresis (total effective DPR clamped inside renderer to 0.75..2.0).
      if (!this.state.lowPower && this.framesRendered > 24 && this.framesRendered % 20 === 0) {
        const nextScale =
          this.avgFrameMs > 20
            ? Math.max(0.75, this.dprScale - 0.12)
            : this.avgFrameMs < 12
              ? Math.min(1.25, this.dprScale + 0.08)
              : this.dprScale;
        if (Math.abs(nextScale - this.dprScale) > 0.01) {
          this.dprScale = Number(nextScale.toFixed(2));
          this.state = { ...this.state, dprScale: this.dprScale };
        }
      }
    }
  }

  startLoop(): void {
    if (this.rafId !== null || this.state.paused || this.docHidden || this.disposed) return;
    if (typeof globalThis.requestAnimationFrame !== 'function') return;
    this.lastFrameTs = 0;
    this.lastRenderTs = 0;
    const tick = (ts: number): void => {
      if (this.state.paused || this.docHidden || this.disposed) {
        this.rafId = null;
        return;
      }
      // Mobile GPU & battery coexistence guard.
      const minGapMs = this.state.lowPower ? 82 : this.batterySave ? 50 : 0;
      if (minGapMs > 0 && this.lastRenderTs > 0 && ts - this.lastRenderTs < minGapMs) {
        this.rafId = globalThis.requestAnimationFrame(tick);
        return;
      }
      const rawDtMs = this.lastFrameTs > 0 ? ts - this.lastFrameTs : 0;
      const dt = this.lastFrameTs > 0 ? Math.min(0.06, rawDtMs / 1000) : 0.016;
      if (rawDtMs > 0 && rawDtMs < 250) {
        this.avgRafMs = this.avgRafMs === 0 ? rawDtMs : this.avgRafMs * 0.9 + rawDtMs * 0.1;
      }
      this.lastFrameTs = ts;
      this.lastRenderTs = ts;
      this.timeSec += dt;

      // Damped spring parallax.
      this.parallaxXSpring = stepSpring(this.parallaxXSpring, this.parallaxTargetX, EYE_SPRINGS.parallax, dt);
      this.parallaxYSpring = stepSpring(this.parallaxYSpring, this.parallaxTargetY, EYE_SPRINGS.parallax, dt);
      this.onParallaxUpdate?.(this.parallaxXSpring.value, this.parallaxYSpring.value);

      // Eyelid aperture spring.
      let apertureOpen = this.state.apertureOpen ?? 1;
      if (!isSpringSettled(this.apertureSpring, this.apertureTarget, 0.002)) {
        this.apertureSpring = stepSpring(this.apertureSpring, this.apertureTarget, EYE_SPRINGS.aperture, dt);
        apertureOpen = Math.max(0, Math.min(1, this.apertureSpring.value));
        this.onApertureUpdate?.(apertureOpen);
      } else if (apertureOpen !== this.apertureTarget) {
        apertureOpen = this.apertureTarget;
        this.apertureSpring = { value: apertureOpen, velocity: 0 };
        this.onApertureUpdate?.(apertureOpen);
      }

      // 3D Bezier wire-driven portal fly-through (~310ms, within 280-340ms spec).
      let portalProgress = this.state.portalProgress ?? 0;
      let portalNodeId = this.state.portalNodeId ?? null;
      if (this.portalTarget > 0.5 && portalProgress < 1) {
        portalProgress = Math.min(1, portalProgress + dt * 3.25);
        if (portalProgress >= 1 && this.portalDoneCb) {
          const cb = this.portalDoneCb;
          this.portalDoneCb = null;
          cb();
        }
      } else if (this.portalTarget < 0.5 && portalProgress > 0) {
        portalProgress = Math.max(0, portalProgress - dt * 3.5);
        if (portalProgress <= 0.001) {
          portalProgress = 0;
          portalNodeId = null;
        }
      }

      // Staggered cyan synaptic wave.
      let waveProgress = this.state.waveProgress ?? -1;
      if (this.waveActive) {
        waveProgress = (waveProgress < 0 ? 0 : waveProgress) + dt * 1.95;
        if (waveProgress > 2.25) {
          this.waveActive = false;
          waveProgress = -1;
        }
      }

      if (this.signalBurst > 0.001) {
        this.signalBurst = Math.max(0, this.signalBurst - dt * 1.85);
      } else {
        this.signalBurst = 0;
      }

      const speed = this.state.loading ? 0.36 : this.state.thinking ? 0.14 : this.state.lowPower ? 0.08 : 0.18;
      this.state = {
        ...this.state,
        pulsePhase: (this.state.pulsePhase + dt * speed) % 1,
        timeSec: this.timeSec,
        apertureOpen,
        parallaxX: this.parallaxXSpring.value,
        parallaxY: this.parallaxYSpring.value,
        portalProgress,
        portalNodeId,
        waveProgress,
        dprScale: this.dprScale,
        batterySave: this.batterySave,
        signalBurst: this.signalBurst,
      };
      this.renderNow();
      this.rafId = globalThis.requestAnimationFrame(tick);
    };
    this.rafId = globalThis.requestAnimationFrame(tick);
  }

  stopLoop(): void {
    if (this.rafId !== null && typeof globalThis.cancelAnimationFrame === 'function') {
      globalThis.cancelAnimationFrame(this.rafId);
    }
    this.rafId = null;
  }

  dispose(): void {
    this.disposed = true;
    this.stopLoop();
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
    }
    if (this.batteryObj) {
      this.batteryObj.removeEventListener('chargingchange', this.onBatteryChange);
      this.batteryObj.removeEventListener('levelchange', this.onBatteryChange);
      this.batteryObj = null;
    }
    this.instance?.dispose();
    this.instance = null;
  }

  private mountCurrent(recommended: EyeRendererMode): EyeRendererMode {
    this.instance?.dispose();
    this.instance = null;

    const result = selectFallbackRenderer(
      this.host,
      this.graph,
      {
        onNodeSelect: (nodeId: string) => {
          this.state = {
            ...this.state,
            activeNodeId: this.state.activeNodeId === nodeId ? null : nodeId,
          };
          this.renderNow();
          this.onNodeSelect?.(nodeId);
        },
        onProjectedNodes: (nodes, w, h) => {
          this.onProjectedNodes?.(nodes, w, h);
        },
        onContextLost: () => {
          const stepDown: EyeRendererPreference = this.activeMode === 'webgl2' ? 'canvas2d' : 'plain_text';
          this.contextLostReason = `${this.activeMode}->${stepDown}`;
          this.preference = stepDown;
          this.state = {
            ...this.state,
            statusLine: 'Graphics context unavailable. Fallback active.',
          };
          this.mountCurrent(stepDown);
        },
      },
      {
        preference: this.preference,
        recommended,
        factories: this.factories,
      },
    );

    this.lastErrors = result.errors;
    this.instance = result.instance;
    this.activeMode = result.mode;
    this.renderNow();
    this.onModeChange?.(this.activeMode, this.preference);
    if (!this.state.paused && !this.docHidden) {
      this.startLoop();
    }
    return this.activeMode;
  }
}
