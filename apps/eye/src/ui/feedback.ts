/**
 * Observer feedback primitives (`ac_11`):
 * - Manual top-layer `popover="manual"` toast queue with explicit Close, optional 5s Undo,
 *   hover/focus pause, swipe-to-dismiss, and View Transitions reordering.
 * - `ariaNotify()` (Baseline Sept 2026) with polite `role="status"` fallback.
 * - Opt-in Web Audio API seal cue (default OFF — strict no-op when disabled).
 * - Zero-CLS skeleton shimmer placeholder.
 */
import { animateSpringEntrance, prefersReducedMotion, runViewTransition, triggerHaptic } from '../gestures/springs.js';

export interface UndoToastOptions {
  readonly durationMs?: number;
  readonly undoLabel?: string;
  readonly onUndo?: () => void;
  readonly liveFallbackEl?: HTMLElement | null;
  readonly reducedMotion?: boolean;
}

/**
 * Announces status text via `document.ariaNotify()` when available,
 * falling back cleanly to a hidden polite `role="status"` live region.
 */
export function announcePolite(message: string, fallbackEl?: HTMLElement | null): void {
  const doc = globalThis.document as
    | (Document & { ariaNotify?: (text: string, opts?: { priority?: 'normal' | 'high' }) => void })
    | undefined;
  if (doc && typeof doc.ariaNotify === 'function') {
    try {
      doc.ariaNotify(message, { priority: 'normal' });
      return;
    } catch {
      // Fall through to live region.
    }
  }
  const region =
    fallbackEl ??
    (typeof document !== 'undefined' ? document.getElementById('eye-live-fallback') : null);
  if (!region) return;
  region.textContent = '';
  globalThis.setTimeout(() => {
    region.textContent = message;
  }, 16);
}

const MAX_ACTIVE_TOASTS = 3;

export function showUndoToast(
  railEl: HTMLElement | null,
  message: string,
  opts?: UndoToastOptions,
): () => void {
  if (!railEl) return () => {};
  const hasUndo = typeof opts?.onUndo === 'function';
  const durationMs = opts?.durationMs ?? (hasUndo ? 5000 : 3400);
  const reduced = opts?.reducedMotion ?? prefersReducedMotion();

  const toast = document.createElement('div');
  toast.className = 'eye-toast eye-toast-pop liquid-glass';
  toast.setAttribute('popover', 'manual');
  toast.setAttribute('role', 'group');
  toast.setAttribute('aria-label', 'Notification');

  const text = document.createElement('span');
  text.className = 'eye-toast-text';
  text.textContent = message;
  toast.appendChild(text);

  let timer: number | null = null;
  let paused = false;
  let dismissed = false;
  let swipeStartX = 0;

  const dismiss = (): void => {
    if (dismissed) return;
    dismissed = true;
    if (timer !== null) {
      globalThis.clearTimeout(timer);
      timer = null;
    }
    const removeEl = (): void => {
      try {
        (toast as HTMLElement & { hidePopover?: () => void }).hidePopover?.();
      } catch {
        // Ignore if not shown in top layer.
      }
      toast.remove();
    };
    void runViewTransition(removeEl, reduced);
  };

  if (hasUndo) {
    const undoBtn = document.createElement('button');
    undoBtn.type = 'button';
    undoBtn.className = 'eye-toast-btn eye-toast-undo';
    undoBtn.textContent = opts.undoLabel ?? 'Undo';
    undoBtn.addEventListener('click', () => {
      triggerHaptic('tap');
      dismiss();
      opts.onUndo?.();
    });
    toast.appendChild(undoBtn);
  }

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'eye-toast-btn eye-toast-close';
  closeBtn.setAttribute('aria-label', 'Dismiss notification');
  closeBtn.textContent = 'Close';
  closeBtn.addEventListener('click', () => {
    triggerHaptic('tap');
    dismiss();
  });
  toast.appendChild(closeBtn);

  const schedule = (): void => {
    if (timer !== null) globalThis.clearTimeout(timer);
    if (paused || dismissed) return;
    timer = globalThis.setTimeout(() => dismiss(), durationMs);
  };

  toast.addEventListener('pointerenter', () => {
    paused = true;
    if (timer !== null) globalThis.clearTimeout(timer);
  });
  toast.addEventListener('pointerleave', () => {
    paused = false;
    schedule();
  });
  toast.addEventListener('focusin', () => {
    paused = true;
    if (timer !== null) globalThis.clearTimeout(timer);
  });
  toast.addEventListener('focusout', () => {
    paused = false;
    schedule();
  });

  // Swipe-to-dismiss horizontal gesture
  toast.addEventListener('pointerdown', (ev) => {
    swipeStartX = ev.clientX;
  });
  toast.addEventListener('pointerup', (ev) => {
    if (Math.abs(ev.clientX - swipeStartX) > 64) {
      dismiss();
    }
  });

  while (railEl.children.length >= MAX_ACTIVE_TOASTS) {
    const oldest = railEl.firstElementChild as HTMLElement | null;
    if (!oldest) break;
    try {
      (oldest as HTMLElement & { hidePopover?: () => void }).hidePopover?.();
    } catch {
      // Ignore.
    }
    oldest.remove();
  }
  railEl.appendChild(toast);
  try {
    (toast as HTMLElement & { showPopover?: () => void }).showPopover?.();
  } catch {
    // Fallback stays in normal flow inside #eye-toast-rail.
  }

  animateSpringEntrance(toast, {
    fromY: 10,
    fromScale: 0.96,
    fromOpacity: 1,
    durationMs: 200,
    reducedMotion: reduced,
  });
  schedule();
  announcePolite(hasUndo ? `${message} Actions available.` : message, opts?.liveFallbackEl);

  return dismiss;
}

let sharedAudioCtx: AudioContext | null = null;

/**
 * Subtle opt-in Web Audio seal confirmation cue.
 * Strict NO-OP unless `enabled === true` (default OFF in Settings).
 */
export function playSealTone(enabled: boolean): void {
  if (!enabled) return;
  const Ctor = (globalThis as { AudioContext?: typeof AudioContext }).AudioContext;
  if (typeof Ctor !== 'function') return;
  try {
    if (!sharedAudioCtx) sharedAudioCtx = new Ctor();
    const ctx = sharedAudioCtx;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(528, now);
    osc.frequency.exponentialRampToValueAtTime(660, now + 0.09);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.045, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.15);
  } catch {
    // Ignore autoplay/policy blocks silently.
  }
}

/**
 * Zero-CLS fixed-height skeleton shimmer placeholder (`aria-hidden="true"`).
 */
export function createSkeletonCard(kind: 'row' | 'card' = 'row'): HTMLElement {
  const el = document.createElement('div');
  el.className = kind === 'card' ? 'eye-skeleton eye-skeleton-card' : 'eye-skeleton eye-skeleton-row';
  el.setAttribute('aria-hidden', 'true');
  return el;
}
