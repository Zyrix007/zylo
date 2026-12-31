/**
 * Hand-written gesture primitives for The Eye (zero runtime deps):
 * - 3D drag / pointer / optional gyro parallax feeding the 4x4 perspective camera
 * - Swipe gesture (down/right flick for Blink exit/refresh)
 * - Two-finger pinch (pinch-in = Blink exit/refresh; pinch-out = Zoom-Through)
 * - Keyboard shortcuts (Esc, Ctrl/Cmd+K, /, 1-6 direct node jumps, Space pause/play)
 */

export interface GestureCallbacks {
  readonly onParallax?: (nx: number, ny: number) => void;
  readonly onSwipe?: (dir: 'left' | 'right' | 'up' | 'down') => void;
  readonly onPinch?: (kind: 'in' | 'out', scale: number) => void;
  readonly onBlink?: () => void;
  readonly onCommandPalette?: () => void;
  readonly onNodeShortcut?: (indexZeroBased: number) => void;
  readonly onToggleMotion?: () => void;
}

export interface PinchClassification {
  readonly kind: 'in' | 'out' | 'none';
  readonly ratio: number;
}

export function classifyPinch(startDist: number, endDist: number): PinchClassification {
  if (!Number.isFinite(startDist) || startDist <= 10 || !Number.isFinite(endDist)) {
    return { kind: 'none', ratio: 1 };
  }
  const ratio = endDist / startDist;
  if (ratio <= 0.78) return { kind: 'in', ratio };
  if (ratio >= 1.28) return { kind: 'out', ratio };
  return { kind: 'none', ratio };
}

export function classifySwipe(
  dx: number,
  dy: number,
  durationMs: number,
): 'left' | 'right' | 'up' | 'down' | null {
  if (durationMs > 520) return null;
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (Math.max(ax, ay) < 68) return null;
  if (ax > ay * 1.35) return dx > 0 ? 'right' : 'left';
  if (ay > ax * 1.35) return dy > 0 ? 'down' : 'up';
  return null;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as { tagName?: string; isContentEditable?: boolean };
  const tag = (el.tagName ?? '').toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(el.isContentEditable);
}

export function attachEyeGestures(
  stageEl: HTMLElement,
  callbacks: GestureCallbacks,
): () => void {
  const pointers = new Map<number, { x: number; y: number }>();
  let dragOrigin: { x: number; y: number; ts: number } | null = null;
  let initialPinchDist = 0;
  let pinchFired = false;

  const getTwoPointerDist = (): number => {
    const vals = [...pointers.values()];
    if (vals.length < 2) return 0;
    const a = vals[0]!;
    const b = vals[1]!;
    return Math.hypot(b.x - a.x, b.y - a.y);
  };

  const onPointerMove = (ev: PointerEvent): void => {
    if (pointers.has(ev.pointerId)) {
      pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    }

    if (pointers.size >= 2 && initialPinchDist > 10 && !pinchFired) {
      const result = classifyPinch(initialPinchDist, getTwoPointerDist());
      if (result.kind !== 'none') {
        pinchFired = true;
        callbacks.onPinch?.(result.kind, result.ratio);
        if (result.kind === 'in') callbacks.onBlink?.();
      }
      return;
    }

    const rect = stageEl.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      const px = Math.max(0, Math.min(100, ((ev.clientX - rect.left) / rect.width) * 100));
      const py = Math.max(0, Math.min(100, ((ev.clientY - rect.top) / rect.height) * 100));
      stageEl.style.setProperty('--mx', `${px.toFixed(1)}%`);
      stageEl.style.setProperty('--my', `${py.toFixed(1)}%`);
      const nx = Math.max(-1, Math.min(1, ((ev.clientX - rect.left) / rect.width) * 2 - 1));
      const ny = Math.max(-1, Math.min(1, ((ev.clientY - rect.top) / rect.height) * 2 - 1));
      callbacks.onParallax?.(nx, ny);
    }

    // Phase 1.7 B3: per-lens Fresnel glint for fine pointers only (touch uses press physics only).
    const finePointer =
      ev.pointerType === 'mouse' ||
      (typeof globalThis.matchMedia === 'function' && globalThis.matchMedia('(pointer: fine)').matches);
    if (finePointer && ev.target && typeof (ev.target as Element).closest === 'function') {
      const lens = (ev.target as Element).closest<HTMLElement>('.liquid-glass');
      if (lens) {
        const lr = lens.getBoundingClientRect();
        if (lr.width > 0 && lr.height > 0) {
          const lx = Math.max(0, Math.min(100, ((ev.clientX - lr.left) / lr.width) * 100));
          const ly = Math.max(0, Math.min(100, ((ev.clientY - lr.top) / lr.height) * 100));
          lens.style.setProperty('--mx', `${lx.toFixed(1)}%`);
          lens.style.setProperty('--my', `${ly.toFixed(1)}%`);
        }
      }
    }
  };

  const onPointerDown = (ev: PointerEvent): void => {
    if (ev.button !== 0 && ev.pointerType === 'mouse') return;
    pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (pointers.size === 1) {
      dragOrigin = { x: ev.clientX, y: ev.clientY, ts: Date.now() };
      pinchFired = false;
    } else if (pointers.size === 2) {
      initialPinchDist = getTwoPointerDist();
      dragOrigin = null;
    }
  };

  const onPointerUpOrCancel = (ev: PointerEvent): void => {
    const start = dragOrigin;
    pointers.delete(ev.pointerId);
    if (pointers.size < 2) {
      initialPinchDist = 0;
      pinchFired = false;
    }
    if (start && pointers.size === 0 && !isEditableTarget(ev.target)) {
      const dir = classifySwipe(ev.clientX - start.x, ev.clientY - start.y, Date.now() - start.ts);
      if (dir) callbacks.onSwipe?.(dir);
    }
    if (pointers.size === 0) dragOrigin = null;
  };

  const onPointerLeave = (): void => {
    callbacks.onParallax?.(0, 0);
  };

  // Optional passive gyro parallax when browser exposes DeviceOrientation without forcing prompts.
  const onDeviceOrientation = (ev: DeviceOrientationEvent): void => {
    if (ev.gamma === null || ev.beta === null) return;
    const gx = Math.max(-1, Math.min(1, ev.gamma / 28));
    const gy = Math.max(-1, Math.min(1, (ev.beta - 42) / 28));
    callbacks.onParallax?.(gx, gy);
  };

  const onKeyDown = (ev: KeyboardEvent): void => {
    const editable = isEditableTarget(ev.target);
    if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'k') {
      ev.preventDefault();
      callbacks.onCommandPalette?.();
      return;
    }
    if (ev.key === 'Escape') {
      const openPop =
        typeof document !== 'undefined' ? document.querySelector('[popover="auto"]:popover-open') : null;
      if (openPop) return;
      callbacks.onBlink?.();
      return;
    }
    if (editable) return;
    if (ev.key === '/') {
      ev.preventDefault();
      callbacks.onCommandPalette?.();
      return;
    }
    if (ev.key === ' ') {
      ev.preventDefault();
      callbacks.onToggleMotion?.();
      return;
    }
    if (ev.key >= '1' && ev.key <= '6') {
      callbacks.onNodeShortcut?.(Number(ev.key) - 1);
    }
  };

  stageEl.addEventListener('pointerdown', onPointerDown);
  stageEl.addEventListener('pointermove', onPointerMove);
  stageEl.addEventListener('pointerup', onPointerUpOrCancel);
  stageEl.addEventListener('pointercancel', onPointerUpOrCancel);
  stageEl.addEventListener('pointerleave', onPointerLeave);
  globalThis.addEventListener?.('keydown', onKeyDown);

  const canGyro =
    typeof globalThis.DeviceOrientationEvent !== 'undefined' &&
    typeof (globalThis.DeviceOrientationEvent as unknown as { requestPermission?: unknown }).requestPermission !== 'function';
  if (canGyro) {
    globalThis.addEventListener?.('deviceorientation', onDeviceOrientation, { passive: true });
  }

  return () => {
    stageEl.removeEventListener('pointerdown', onPointerDown);
    stageEl.removeEventListener('pointermove', onPointerMove);
    stageEl.removeEventListener('pointerup', onPointerUpOrCancel);
    stageEl.removeEventListener('pointercancel', onPointerUpOrCancel);
    stageEl.removeEventListener('pointerleave', onPointerLeave);
    globalThis.removeEventListener?.('keydown', onKeyDown);
    if (canGyro) {
      globalThis.removeEventListener?.('deviceorientation', onDeviceOrientation);
    }
  };
}

/**
 * Long-press gesture (`500ms` default, cancelled on `>10px` movement / scroll / cancel)
 * paired with desktop `contextmenu` hook (`ac_9`).
 */
export function attachLongPress(
  el: HTMLElement,
  onTrigger: (x: number, y: number) => void,
  opts?: { readonly delayMs?: number; readonly onHaptic?: () => void },
): () => void {
  const delayMs = opts?.delayMs ?? 500;
  let timer: number | null = null;
  let startX = 0;
  let startY = 0;
  let fired = false;

  const clear = (): void => {
    if (timer !== null) {
      globalThis.clearTimeout(timer);
      timer = null;
    }
  };

  const onDown = (ev: PointerEvent): void => {
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    startX = ev.clientX;
    startY = ev.clientY;
    fired = false;
    clear();
    timer = globalThis.setTimeout(() => {
      timer = null;
      fired = true;
      opts?.onHaptic?.();
      onTrigger(startX, startY);
    }, delayMs);
  };

  const onMove = (ev: PointerEvent): void => {
    if (timer !== null && Math.hypot(ev.clientX - startX, ev.clientY - startY) > 10) {
      clear();
    }
  };

  const onContextMenu = (ev: MouseEvent): void => {
    ev.preventDefault();
    clear();
    onTrigger(Number.isFinite(ev.clientX) ? ev.clientX : 0, Number.isFinite(ev.clientY) ? ev.clientY : 0);
  };

  const onClickCapture = (ev: MouseEvent): void => {
    if (fired) {
      fired = false;
      ev.preventDefault();
      ev.stopPropagation();
    }
  };

  el.addEventListener('pointerdown', onDown);
  el.addEventListener('pointermove', onMove);
  el.addEventListener('pointerup', clear);
  el.addEventListener('pointercancel', clear);
  el.addEventListener('contextmenu', onContextMenu);
  el.addEventListener('click', onClickCapture, true);

  return () => {
    clear();
    el.removeEventListener('pointerdown', onDown);
    el.removeEventListener('pointermove', onMove);
    el.removeEventListener('pointerup', clear);
    el.removeEventListener('pointercancel', clear);
    el.removeEventListener('contextmenu', onContextMenu);
    el.removeEventListener('click', onClickCapture, true);
  };
}

/**
 * Push a history entry representing an open sub-surface so Android back returns to hub.
 */
export function pushSurfaceState(surface: string): void {
  const hist = globalThis.history;
  if (!hist || typeof hist.pushState !== 'function') return;
  try {
    const cur = hist.state as { zyloSurface?: string } | null;
    if (cur?.zyloSurface === surface) return;
    hist.pushState({ zyloSurface: surface }, '', globalThis.location?.href ?? '');
  } catch {
    // Ignore history restrictions in sandboxed frames.
  }
}

/**
 * Baseline 2026 Navigation API intercept mapping Android back `traverse` events
 * to Blink-to-hub, with `popstate` fallback (`ac_9`).
 */
export function attachNavigationBack(onBack: () => boolean): () => void {
  type NavEvent = Event & {
    navigationType?: string;
    canIntercept?: boolean;
    intercept?: (opts: { handler: () => Promise<void> }) => void;
  };
  const navApi = (globalThis as { navigation?: EventTarget }).navigation;

  if (navApi && typeof navApi.addEventListener === 'function') {
    const onNavigate = (ev: Event): void => {
      const nev = ev as NavEvent;
      if (nev.navigationType === 'traverse' && nev.canIntercept && typeof nev.intercept === 'function') {
        const handled = onBack();
        if (handled) {
          nev.intercept({ handler: async () => undefined });
        }
      }
    };
    navApi.addEventListener('navigate', onNavigate);
    return () => navApi.removeEventListener('navigate', onNavigate);
  }

  const onPopState = (): void => {
    onBack();
  };
  globalThis.addEventListener?.('popstate', onPopState);
  return () => globalThis.removeEventListener?.('popstate', onPopState);
}

/**
 * Horizontal swipe with velocity detection + `scrollend` settle hook (120ms scroll fallback).
 */
export function attachTabSwipe(
  el: HTMLElement,
  callbacks: {
    readonly onSwipeDir: (dir: 'prev' | 'next') => void;
    readonly onScrollEnd?: () => void;
  },
): () => void {
  let startX = 0;
  let startY = 0;
  let startTs = 0;
  let fallbackTimer: number | null = null;

  const onDown = (ev: PointerEvent): void => {
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    if (isEditableTarget(ev.target)) return;
    startX = ev.clientX;
    startY = ev.clientY;
    startTs = Date.now();
  };

  const onUp = (ev: PointerEvent): void => {
    if (startTs === 0) return;
    const dx = ev.clientX - startX;
    const dy = ev.clientY - startY;
    const dt = Math.max(1, Date.now() - startTs);
    startTs = 0;
    const vel = Math.abs(dx) / dt;
    if (Math.abs(dx) > 58 && Math.abs(dx) > Math.abs(dy) * 1.6 && vel > 0.25) {
      callbacks.onSwipeDir(dx < 0 ? 'next' : 'prev');
    }
  };

  const fireScrollEnd = (): void => callbacks.onScrollEnd?.();
  const hasScrollEnd = 'onscrollend' in el;
  const onScroll = (): void => {
    if (fallbackTimer !== null) globalThis.clearTimeout(fallbackTimer);
    fallbackTimer = globalThis.setTimeout(fireScrollEnd, 120);
  };

  el.addEventListener('pointerdown', onDown, { passive: true });
  el.addEventListener('pointerup', onUp, { passive: true });
  if (hasScrollEnd && callbacks.onScrollEnd) {
    el.addEventListener('scrollend', fireScrollEnd, { passive: true });
  } else if (callbacks.onScrollEnd) {
    el.addEventListener('scroll', onScroll, { passive: true });
  }

  return () => {
    if (fallbackTimer !== null) globalThis.clearTimeout(fallbackTimer);
    el.removeEventListener('pointerdown', onDown);
    el.removeEventListener('pointerup', onUp);
    if (hasScrollEnd && callbacks.onScrollEnd) {
      el.removeEventListener('scrollend', fireScrollEnd);
    } else if (callbacks.onScrollEnd) {
      el.removeEventListener('scroll', onScroll);
    }
  };
}

/**
 * Arrow-key navigation across Hub void node buttons (`ac_12`).
 */
export function attachHubArrowNav(host: HTMLElement): () => void {
  const onKeyDown = (ev: KeyboardEvent): void => {
    const keys = ['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'];
    if (!keys.includes(ev.key)) return;
    const items = [...host.querySelectorAll<HTMLButtonElement>('button[data-node-id]')].filter(
      (b) => b.style.pointerEvents !== 'none',
    );
    if (items.length === 0) return;
    const activeEl = document.activeElement as HTMLButtonElement | null;
    const idx = activeEl ? items.indexOf(activeEl) : -1;
    if (idx === -1 && host.parentElement?.dataset['surface'] !== 'hub') return;
    ev.preventDefault();
    const delta = ev.key === 'ArrowRight' || ev.key === 'ArrowDown' ? 1 : -1;
    const nextIdx = idx === -1 ? 0 : (idx + delta + items.length) % items.length;
    items[nextIdx]?.focus();
  };
  host.addEventListener('keydown', onKeyDown);
  return () => host.removeEventListener('keydown', onKeyDown);
}
