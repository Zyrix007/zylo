/**
 * Web-first hardware and runtime capability probe (SSR/Node-safe).
 * Zero `node:` imports.
 */

export interface EyeHardwareCapabilities {
  readonly webgl2: boolean;
  readonly canvas2d: boolean;
  readonly indexeddb: boolean;
  readonly opfs: boolean;
  readonly reduced_motion: boolean;
  readonly device_memory_gb: number | null;
  readonly hardware_concurrency: number | null;
  readonly viewport_width: number;
  readonly viewport_height: number;
  readonly visual_viewport_bottom_inset: number;
  readonly recommended_renderer: 'webgl2' | 'canvas2d' | 'plain_text';
}

interface ProbeGlobal {
  readonly navigator?: {
    readonly deviceMemory?: unknown;
    readonly hardwareConcurrency?: unknown;
    readonly storage?: { readonly getDirectory?: unknown };
  };
  readonly indexedDB?: unknown;
  readonly innerWidth?: number;
  readonly innerHeight?: number;
  readonly visualViewport?: {
    readonly height: number;
    readonly offsetTop: number;
    addEventListener?: (type: string, listener: () => void) => void;
    removeEventListener?: (type: string, listener: () => void) => void;
  };
  readonly matchMedia?: (query: string) => { readonly matches: boolean };
  readonly document?: {
    readonly createElement?: (tag: string) => {
      getContext?: (id: string, attrs?: Record<string, unknown>) => unknown;
    };
  };
}

export function probeEyeHardware(overrideGlobal?: ProbeGlobal): EyeHardwareCapabilities {
  const g = (overrideGlobal ?? globalThis) as ProbeGlobal;

  let webgl2 = false;
  let canvas2d = false;
  if (g.document && typeof g.document.createElement === 'function') {
    try {
      const c = g.document.createElement('canvas');
      if (typeof c.getContext === 'function') {
        webgl2 = Boolean(c.getContext('webgl2', { antialias: true, powerPreference: 'low-power' }));
        canvas2d = Boolean(c.getContext('2d'));
      }
    } catch {
      webgl2 = false;
      canvas2d = false;
    }
  }

  let reducedMotion = false;
  if (typeof g.matchMedia === 'function') {
    try {
      reducedMotion = Boolean(g.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch {
      reducedMotion = false;
    }
  }

  const deviceMemory =
    typeof g.navigator?.deviceMemory === 'number' && Number.isFinite(g.navigator.deviceMemory)
      ? g.navigator.deviceMemory
      : null;
  const hardwareConcurrency =
    typeof g.navigator?.hardwareConcurrency === 'number' && Number.isFinite(g.navigator.hardwareConcurrency)
      ? g.navigator.hardwareConcurrency
      : null;

  const viewportWidth = typeof g.innerWidth === 'number' && Number.isFinite(g.innerWidth) ? g.innerWidth : 0;
  const viewportHeight = typeof g.innerHeight === 'number' && Number.isFinite(g.innerHeight) ? g.innerHeight : 0;
  const vv = g.visualViewport;
  const vvBottomInset =
    vv && viewportHeight > 0
      ? Math.max(0, Math.round(viewportHeight - (vv.height + vv.offsetTop)))
      : 0;

  const indexeddb = Boolean(g.indexedDB && typeof (g.indexedDB as { open?: unknown }).open === 'function');
  const opfs = Boolean(g.navigator?.storage && typeof g.navigator.storage.getDirectory === 'function');

  // Conservative low-memory guard: prefer Canvas2D when deviceMemory <= 2 GB.
  const lowMemory = deviceMemory !== null && deviceMemory <= 2;
  const recommended: EyeHardwareCapabilities['recommended_renderer'] =
    webgl2 && !lowMemory ? 'webgl2' : canvas2d ? 'canvas2d' : 'plain_text';

  return {
    webgl2,
    canvas2d,
    indexeddb,
    opfs,
    reduced_motion: reducedMotion,
    device_memory_gb: deviceMemory,
    hardware_concurrency: hardwareConcurrency,
    viewport_width: viewportWidth,
    viewport_height: viewportHeight,
    visual_viewport_bottom_inset: vvBottomInset,
    recommended_renderer: recommended,
  };
}

/**
 * Keeps `--eye-vv-offset-bottom` synced with Android/iOS soft keyboards via visualViewport.
 */
export function attachVisualViewportInset(rootEl: HTMLElement): () => void {
  const vv = (globalThis as ProbeGlobal).visualViewport;
  if (!vv || typeof vv.addEventListener !== 'function') {
    return () => {};
  }
  const update = (): void => {
    const innerH = typeof globalThis.innerHeight === 'number' ? globalThis.innerHeight : vv.height;
    const inset = Math.max(0, Math.round(innerH - (vv.height + vv.offsetTop)));
    rootEl.style.setProperty('--eye-vv-offset-bottom', `${inset}px`);
  };
  update();
  vv.addEventListener('resize', update);
  vv.addEventListener('scroll', update);
  return () => {
    vv.removeEventListener?.('resize', update);
    vv.removeEventListener?.('scroll', update);
  };
}
