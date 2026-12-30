/**
 * Unified graphics fallback controller:
 * Auto chain: WebGL2 -> Canvas2D -> Plain Text (with low-memory guard and context-lost step-down).
 * Also supports one-tap manual override and explicit Pause/Play control (WCAG 2.2.2).
 */
import { probeEyeHardware } from '../adapters/hardware.js';
import { OBSERVER_CORE_LINES } from '../ui/observer-copy.js';
import { createCanvas2dRenderer } from './canvas2d-filaments.js';
import { createPlainTextRenderer } from './plain-text-view.js';
import {
  DEFAULT_EYE_TOPOLOGY,
  createZoomState,
  type EyeRenderState,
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

  private preference: EyeRendererPreference = 'auto';
  private activeMode: EyeRendererMode = 'plain_text';
  private instance: EyeRendererInstance | null = null;
  private rafId: number | null = null;
  private lastFrameTs = 0;

  private state: EyeRenderState = {
    activeNodeId: null,
    pulsePhase: 0,
    loading: false,
    thinking: false,
    errorMode: false,
    paused: false,
    statusLine: OBSERVER_CORE_LINES.status_watching,
    zoom: createZoomState(),
  };

  constructor(
    host: HTMLElement,
    options?: {
      readonly graph?: TopologyGraph;
      readonly preference?: EyeRendererPreference;
      readonly paused?: boolean;
      readonly factories?: FallbackBackendFactories;
      readonly onModeChange?: (mode: EyeRendererMode, pref: EyeRendererPreference) => void;
      readonly onNodeSelect?: (nodeId: string) => void;
    },
  ) {
    this.host = host;
    this.graph = options?.graph ?? DEFAULT_EYE_TOPOLOGY;
    this.factories = options?.factories ?? DEFAULT_FACTORIES;
    if (options?.onModeChange) this.onModeChange = options.onModeChange;
    if (options?.onNodeSelect) this.onNodeSelect = options.onNodeSelect;
    const hw = probeEyeHardware();
    this.preference = options?.preference ?? 'auto';
    this.state = {
      ...this.state,
      paused: options?.paused ?? hw.reduced_motion,
    };
    this.mountCurrent(hw.recommended_renderer);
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

  setPreference(pref: EyeRendererPreference): EyeRendererMode {
    this.preference = pref;
    const hw = probeEyeHardware();
    return this.mountCurrent(hw.recommended_renderer);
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
    } else {
      this.startLoop();
    }
  }

  setStreamState(patch: Partial<Pick<EyeRenderState, 'activeNodeId' | 'loading' | 'thinking' | 'errorMode' | 'statusLine'>>): void {
    this.state = { ...this.state, ...patch };
    this.renderNow();
  }

  renderNow(): void {
    this.instance?.render(this.state);
  }

  startLoop(): void {
    if (this.rafId !== null || this.state.paused) return;
    if (typeof globalThis.requestAnimationFrame !== 'function') return;
    this.lastFrameTs = 0;
    const tick = (ts: number): void => {
      if (this.state.paused) {
        this.rafId = null;
        return;
      }
      const dt = this.lastFrameTs > 0 ? Math.min(0.1, (ts - this.lastFrameTs) / 1000) : 0.016;
      this.lastFrameTs = ts;
      // Gentle calm cycle (~3.6s per traversal, well below WCAG 2.3.1 flash limit).
      const speed = this.state.loading ? 0.38 : this.state.thinking ? 0.14 : 0.22;
      this.state = {
        ...this.state,
        pulsePhase: (this.state.pulsePhase + dt * speed) % 1,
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
    this.stopLoop();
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
        onContextLost: () => {
          const stepDown: EyeRendererPreference = this.activeMode === 'webgl2' ? 'canvas2d' : 'plain_text';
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

    this.instance = result.instance;
    this.activeMode = result.mode;
    this.renderNow();
    this.onModeChange?.(this.activeMode, this.preference);
    if (!this.state.paused) {
      this.startLoop();
    }
    return this.activeMode;
  }
}
