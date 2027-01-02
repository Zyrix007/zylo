/**
 * Unified Single Toast Queue (`apps/eye/src/ui/toast.ts`)
 *
 * Permanently replaces the competing inline + popover toast rails that caused
 * Phase 1.8's double-toast overlap (`oq_p18_qa (b)`). Strictly one toast visible
 * at a time, bottom-anchored clearing the bottom rail & IME inset, with optional
 * Undo action and swipe-down dismiss.
 */
import { announcePolite } from './feedback.js';

export interface ToastAction {
  readonly label: string;
  readonly onRun: () => void;
}

export interface ShowToastOptions {
  readonly action?: ToastAction;
  readonly durationMs?: number;
  readonly reducedMotion?: boolean;
  readonly liveFallbackEl?: HTMLElement | null;
}

export interface ToastController {
  show(message: string, opts?: ShowToastOptions): void;
  dismiss(): void;
  dispose(): void;
}

export function createToastController(hostEl: HTMLElement): ToastController {
  let activeEl: HTMLElement | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const clearTimer = (): void => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const dismiss = (): void => {
    clearTimer();
    const el = activeEl;
    activeEl = null;
    if (!el) return;
    if (typeof (el as HTMLElement & { hidePopover?: () => void }).hidePopover === 'function') {
      try {
        (el as HTMLElement & { hidePopover: () => void }).hidePopover();
      } catch {
        // Already closed.
      }
    }
    el.remove();
  };

  const show = (message: string, opts: ShowToastOptions = {}): void => {
    dismiss();
    const text = message.trim();
    if (!text) return;

    announcePolite(text, opts.liveFallbackEl ?? null);

    const el = document.createElement('div');
    el.className = 'm2-toast';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    el.setAttribute('popover', 'manual');

    const msg = document.createElement('span');
    msg.className = 'm2-toast-msg';
    msg.textContent = text;
    el.appendChild(msg);

    if (opts.action) {
      const actBtn = document.createElement('button');
      actBtn.type = 'button';
      actBtn.className = 'm2-toast-btn m2-toast-act';
      actBtn.textContent = opts.action.label;
      actBtn.addEventListener('click', () => {
        opts.action?.onRun();
        dismiss();
      });
      el.appendChild(actBtn);
    }

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'm2-toast-btn';
    closeBtn.setAttribute('aria-label', 'Dismiss notice');
    closeBtn.textContent = 'Close';
    closeBtn.addEventListener('click', dismiss);
    el.appendChild(closeBtn);

    // Swipe up to dismiss (top-anchored HUD toast clears composer, actions, and IME)
    let startY = 0;
    let dragging = false;
    let paused = false;
    const ms = opts.durationMs ?? (opts.action ? 5200 : 3200);
    const armTimer = (delay = ms): void => {
      clearTimer();
      if (!paused) timer = setTimeout(dismiss, delay);
    };
    const onPause = (): void => {
      paused = true;
      clearTimer();
    };
    const onResume = (): void => {
      paused = false;
      armTimer(2200);
    };
    el.addEventListener('pointerenter', onPause);
    el.addEventListener('pointerleave', onResume);
    el.addEventListener('focusin', onPause);
    el.addEventListener('focusout', onResume);
    el.addEventListener('pointerdown', (ev: PointerEvent) => {
      startY = ev.clientY;
      dragging = true;
      onPause();
    }, { passive: true });
    el.addEventListener('pointermove', (ev: PointerEvent) => {
      if (!dragging) return;
      const dy = Math.min(0, ev.clientY - startY);
      if (!opts.reducedMotion) {
        el.style.transform = `translate3d(-50%, ${dy}px, 0)`;
      }
    }, { passive: true });
    el.addEventListener('pointerup', (ev: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      const dy = ev.clientY - startY;
      if (dy < -32) {
        dismiss();
      } else {
        el.style.transform = '';
        onResume();
      }
    }, { passive: true });
    el.addEventListener('pointercancel', () => {
      dragging = false;
      el.style.transform = '';
      onResume();
    }, { passive: true });

    hostEl.appendChild(el);
    activeEl = el;
    if (typeof (el as HTMLElement & { showPopover?: () => void }).showPopover === 'function') {
      try {
        (el as HTMLElement & { showPopover: () => void }).showPopover();
      } catch {
        // Fallback: remains visible as fixed element inside hostEl.
      }
    }
    requestAnimationFrame(() => {
      if (activeEl === el) el.dataset['open'] = 'true';
    });

    armTimer(ms);
  };

  return {
    show,
    dismiss,
    dispose: dismiss,
  };
}
