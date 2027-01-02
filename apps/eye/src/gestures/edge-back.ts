/**
 * Left-Edge Swipe-Back Gesture (`apps/eye/src/gestures/edge-back.ts`)
 *
 * Implements gesture-drag physics per `.agents/skills/ui-animation/references/gesture-drag.md`:
 * - Only captures pointers starting within the left 28px edge zone (avoids scroll conflict).
 * - Multi-touch protection (ignores extra fingers after capture).
 * - 10px axis commitment (holds horizontal vs vertical until pointerup).
 * - Apple rubber-band boundary damping when dragging backwards past 0.
 * - Velocity-aware momentum dismissal (0.11 px/ms threshold + 20px min distance).
 * - Zero easing during drag; smooth spring release on cancel/commit.
 */

export interface EdgeBackOptions {
  readonly canPop: () => boolean;
  readonly isReducedMotion: () => boolean;
  readonly onProgress?: (ratio: number, dx: number) => void;
  readonly onCommit: (velocityPxPerMs: number) => void;
  readonly onCancel?: () => void;
  readonly edgeWidthPx?: number;
}

export function rubberband(overshoot: number, dimension: number, constant = 0.55): number {
  return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot));
}

export function shouldDismissSwipe(dx: number, velocityPxPerMs: number, width: number): boolean {
  if (dx < 20) return false;
  if (velocityPxPerMs >= 0.11 && dx >= 48) return true;
  return dx >= Math.max(96, width * 0.34);
}

export function attachEdgeSwipeBack(host: HTMLElement, options: EdgeBackOptions): () => void {
  const edgeWidth = options.edgeWidthPx ?? 28;
  let activePointerId: number | null = null;
  let startX = 0;
  let startY = 0;
  let axis: 'x' | 'y' | null = null;
  const samples: Array<{ x: number; t: number }> = [];

  const reset = (): void => {
    activePointerId = null;
    axis = null;
    samples.length = 0;
  };

  const computeVelocity = (): number => {
    if (samples.length < 2) return 0;
    const last = samples[samples.length - 1]!;
    const first = samples[0]!;
    const dt = Math.max(1, last.t - first.t);
    return (last.x - first.x) / dt;
  };

  const onPointerDown = (ev: PointerEvent): void => {
    if (activePointerId !== null) return;
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    if (!options.canPop()) return;
    if (ev.clientX > edgeWidth) return;

    activePointerId = ev.pointerId;
    startX = ev.clientX;
    startY = ev.clientY;
    axis = null;
    samples.length = 0;
    samples.push({ x: ev.clientX, t: performance.now() });
  };

  const onPointerMove = (ev: PointerEvent): void => {
    if (ev.pointerId !== activePointerId) return;
    const rawDx = ev.clientX - startX;
    const rawDy = ev.clientY - startY;

    if (!axis) {
      if (Math.hypot(rawDx, rawDy) < 10) return;
      axis = Math.abs(rawDx) > Math.abs(rawDy) && rawDx > 0 ? 'x' : 'y';
      if (axis === 'x') {
        try {
          host.setPointerCapture(ev.pointerId);
        } catch {
          // Ignore synthetic pointers without capture support.
        }
      } else {
        reset();
        return;
      }
    }

    const now = performance.now();
    samples.push({ x: ev.clientX, t: now });
    while (samples.length > 5) samples.shift();

    const w = Math.max(240, host.clientWidth || 390);
    const dx = rawDx >= 0 ? rawDx : -rubberband(-rawDx, w, 0.45);
    const ratio = Math.max(0, Math.min(1, dx / w));
    if (!options.isReducedMotion()) {
      options.onProgress?.(ratio, dx);
    }
  };

  const onPointerEnd = (ev: PointerEvent): void => {
    if (ev.pointerId !== activePointerId) return;
    const wasHorizontal = axis === 'x';
    const rawDx = ev.clientX - startX;
    const vel = computeVelocity();
    const w = Math.max(240, host.clientWidth || 390);
    try {
      if (host.hasPointerCapture(ev.pointerId)) {
        host.releasePointerCapture(ev.pointerId);
      }
    } catch {
      // Ignore.
    }
    reset();
    if (!wasHorizontal) return;
    if (shouldDismissSwipe(rawDx, vel, w)) {
      options.onCommit(vel);
    } else {
      options.onCancel?.();
    }
  };

  host.addEventListener('pointerdown', onPointerDown, { passive: true });
  host.addEventListener('pointermove', onPointerMove, { passive: true });
  host.addEventListener('pointerup', onPointerEnd, { passive: true });
  host.addEventListener('pointercancel', onPointerEnd, { passive: true });

  return () => {
    host.removeEventListener('pointerdown', onPointerDown);
    host.removeEventListener('pointermove', onPointerMove);
    host.removeEventListener('pointerup', onPointerEnd);
    host.removeEventListener('pointercancel', onPointerEnd);
    reset();
  };
}
