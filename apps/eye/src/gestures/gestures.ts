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
