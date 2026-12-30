/**
 * Hand-written critically damped spring physics, WAAPI animation wrappers,
 * View Transitions API helper, and Vibration API micro-haptics (zero runtime deps).
 */

export interface SpringConfig {
  readonly stiffness: number;
  readonly damping: number;
  readonly mass?: number;
}

export interface SpringState {
  readonly value: number;
  readonly velocity: number;
}

export const EYE_SPRINGS = Object.freeze({
  /** Eyelid aperture parting on boot -> open 3D hub. */
  aperture: Object.freeze({ stiffness: 120, damping: 22, mass: 1 } satisfies SpringConfig),
  /** Tactical Liquid Glass sheet settle. */
  sheet: Object.freeze({ stiffness: 280, damping: 32, mass: 1 } satisfies SpringConfig),
  /** Node hover / active reticle snap. */
  reticle: Object.freeze({ stiffness: 360, damping: 34, mass: 1 } satisfies SpringConfig),
  /** Camera pointer/gyro parallax follow. */
  parallax: Object.freeze({ stiffness: 92, damping: 18, mass: 1 } satisfies SpringConfig),
});

/**
 * Semi-implicit Euler spring step clamped for frame stability (`dt <= 0.05s`).
 */
export function stepSpring(
  state: SpringState,
  target: number,
  config: SpringConfig,
  dtSec: number,
): SpringState {
  const dt = Math.max(0.001, Math.min(0.05, dtSec));
  const mass = config.mass ?? 1;
  const force = -config.stiffness * (state.value - target) - config.damping * state.velocity;
  const accel = force / mass;
  const velocity = state.velocity + accel * dt;
  const value = state.value + velocity * dt;
  return { value, velocity };
}

export function isSpringSettled(
  state: SpringState,
  target: number,
  epsilon = 0.0015,
): boolean {
  return Math.abs(state.value - target) <= epsilon && Math.abs(state.velocity) <= epsilon;
}

/**
 * Samples a physical spring trajectory into normalized [0..1] progress stops
 * suitable for WAAPI keyframes without shipping GSAP or Motion One.
 */
export function sampleSpringProgress(
  config: SpringConfig = EYE_SPRINGS.sheet,
  samples = 18,
): number[] {
  const out: number[] = [];
  let st: SpringState = { value: 0, velocity: 0 };
  const totalSec = 0.55;
  const dt = totalSec / Math.max(4, samples - 1);
  for (let i = 0; i < samples; i++) {
    out.push(Number(Math.max(0, Math.min(1.06, st.value)).toFixed(4)));
    st = stepSpring(st, 1, config, dt);
  }
  out[0] = 0;
  out[out.length - 1] = 1;
  return out;
}

export function prefersReducedMotion(): boolean {
  if (typeof globalThis.matchMedia !== 'function') return false;
  try {
    return Boolean(globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches);
  } catch {
    return false;
  }
}

export interface SpringAnimationHandle {
  readonly cancel: () => void;
  readonly finished: Promise<void>;
}

/**
 * Animates a DOM element with WAAPI spring-sampled transforms/opacity.
 * Under reduced motion, snaps or performs a brief opacity cross-fade.
 */
export function animateSpringEntrance(
  el: HTMLElement,
  opts?: {
    readonly fromY?: number;
    readonly fromScale?: number;
    readonly durationMs?: number;
    readonly reducedMotion?: boolean;
    readonly config?: SpringConfig;
  },
): SpringAnimationHandle {
  const reduced = opts?.reducedMotion ?? prefersReducedMotion();
  if (typeof el.animate !== 'function') {
    return { cancel: () => {}, finished: Promise.resolve() };
  }

  if (reduced) {
    const anim = el.animate(
      [{ opacity: 0.01 }, { opacity: 1 }],
      { duration: 130, easing: 'ease-out', fill: 'none' },
    );
    return {
      cancel: () => anim.cancel(),
      finished: anim.finished.then(() => undefined).catch(() => undefined),
    };
  }

  const fromY = opts?.fromY ?? 18;
  const fromScale = opts?.fromScale ?? 0.975;
  const durationMs = opts?.durationMs ?? 320;
  const stops = sampleSpringProgress(opts?.config ?? EYE_SPRINGS.sheet, 16);
  const keyframes: Keyframe[] = stops.map((p, idx) => {
    const offset = idx / (stops.length - 1);
    const ty = fromY * (1 - p);
    const sc = fromScale + (1 - fromScale) * p;
    const op = Math.min(1, p * 1.45);
    return {
      offset,
      opacity: op,
      transform: `translate3d(0, ${ty.toFixed(2)}px, 0) scale(${sc.toFixed(4)})`,
    };
  });

  const anim = el.animate(keyframes, {
    duration: durationMs,
    easing: 'linear',
    fill: 'none',
  });
  return {
    cancel: () => anim.cancel(),
    finished: anim.finished.then(() => undefined).catch(() => undefined),
  };
}

/**
 * Progressive-enhancement View Transitions API wrapper honoring reduced motion.
 */
export function runViewTransition(update: () => void, reducedMotion?: boolean): Promise<void> {
  const reduced = reducedMotion ?? prefersReducedMotion();
  const doc = globalThis.document as
    | (Document & { startViewTransition?: (cb: () => void) => { finished: Promise<void> } })
    | undefined;
  if (reduced || !doc || typeof doc.startViewTransition !== 'function') {
    update();
    return Promise.resolve();
  }
  try {
    const tx = doc.startViewTransition(update);
    return tx.finished.catch(() => undefined);
  } catch {
    update();
    return Promise.resolve();
  }
}

/**
 * Subtle Vibration API micro-haptics (8ms tap standard per Phase 1.5 v5).
 */
export function triggerHaptic(kind: 'tap' | 'portal' | 'blink' | 'warn' = 'tap'): void {
  const nav = globalThis.navigator as { vibrate?: (pattern: number | number[]) => boolean } | undefined;
  if (!nav || typeof nav.vibrate !== 'function') return;
  try {
    if (kind === 'tap') nav.vibrate(8);
    else if (kind === 'portal') nav.vibrate([8, 20, 10]);
    else if (kind === 'blink') nav.vibrate(10);
    else nav.vibrate([14, 28, 14]);
  } catch {
    // Ignore permission or browser policy blocks silently.
  }
}

/**
 * Native smooth scroll honoring `prefers-reduced-motion`.
 */
export function smoothScrollTo(el: HTMLElement, top: number, reducedMotion?: boolean): void {
  const reduced = reducedMotion ?? prefersReducedMotion();
  if (typeof el.scrollTo === 'function') {
    el.scrollTo({ top, behavior: reduced ? 'auto' : 'smooth' });
  } else {
    el.scrollTop = top;
  }
}

/**
 * Attaches Zylo Eye-lens edge curvature roll-off (`perspective(900px) rotateX(+-6deg) scale(0.96)`)
 * and velocity-clamped optical scroll motion blur to any scrollable container.
 */
export function attachScrollCurvature(
  scroller: HTMLElement,
  opts?: {
    readonly itemSelector?: string;
    readonly isReducedMotion?: () => boolean;
    readonly maxDeg?: number;
    readonly maxBlurPx?: number;
  },
): () => void {
  const selector = opts?.itemSelector ?? '.eye-curve-item';
  const maxDeg = opts?.maxDeg ?? 6;
  const maxBlur = opts?.maxBlurPx ?? 2.0;

  let lastTop = scroller.scrollTop;
  let lastTs = typeof performance !== 'undefined' ? performance.now() : 0;
  let currentBlur = 0;
  let rafId: number | null = null;
  let decayRaf: number | null = null;
  let disposed = false;

  const isReduced = (): boolean => (opts?.isReducedMotion ? opts.isReducedMotion() : prefersReducedMotion());

  const applyCurve = (): void => {
    rafId = null;
    if (disposed) return;
    const reduced = isReduced();
    const items = scroller.querySelectorAll<HTMLElement>(selector);
    if (reduced) {
      scroller.style.setProperty('--eye-scroll-blur', '0px');
      items.forEach((item) => {
        item.style.removeProperty('transform');
        item.style.removeProperty('opacity');
      });
      return;
    }

    const rect = scroller.getBoundingClientRect();
    const vh = Math.max(1, rect.height);
    const center = rect.top + vh * 0.5;
    items.forEach((item) => {
      const ir = item.getBoundingClientRect();
      const ic = ir.top + ir.height * 0.5;
      const norm = Math.max(-1, Math.min(1, (ic - center) / (vh * 0.54)));
      const absN = Math.abs(norm);
      if (absN > 0.58) {
        const edge = (absN - 0.58) / 0.42;
        const deg = -norm * edge * maxDeg;
        const scale = 1 - edge * 0.04;
        const op = 1 - edge * 0.14;
        item.style.transform = `perspective(900px) rotateX(${deg.toFixed(2)}deg) scale(${scale.toFixed(4)})`;
        item.style.opacity = op.toFixed(3);
      } else {
        item.style.removeProperty('transform');
        item.style.removeProperty('opacity');
      }
    });
  };

  const decayBlur = (): void => {
    decayRaf = null;
    if (disposed) return;
    if (isReduced() || currentBlur < 0.06) {
      currentBlur = 0;
      scroller.style.setProperty('--eye-scroll-blur', '0px');
      return;
    }
    currentBlur *= 0.78;
    scroller.style.setProperty('--eye-scroll-blur', `${currentBlur.toFixed(2)}px`);
    if (typeof globalThis.requestAnimationFrame === 'function') {
      decayRaf = globalThis.requestAnimationFrame(decayBlur);
    }
  };

  const onScroll = (): void => {
    const now = typeof performance !== 'undefined' ? performance.now() : 0;
    const dt = Math.max(8, now - lastTs);
    const delta = Math.abs(scroller.scrollTop - lastTop);
    lastTop = scroller.scrollTop;
    lastTs = now;

    if (!isReduced()) {
      const vel = delta / dt;
      const targetBlur = Math.min(maxBlur, Math.max(0, (vel - 0.55) * 0.9));
      currentBlur = Math.max(currentBlur * 0.85, targetBlur);
      scroller.style.setProperty('--eye-scroll-blur', `${currentBlur.toFixed(2)}px`);
      if (decayRaf === null && currentBlur > 0.08 && typeof globalThis.requestAnimationFrame === 'function') {
        decayRaf = globalThis.requestAnimationFrame(decayBlur);
      }
    }

    if (rafId === null && typeof globalThis.requestAnimationFrame === 'function') {
      rafId = globalThis.requestAnimationFrame(applyCurve);
    }
  };

  scroller.addEventListener('scroll', onScroll, { passive: true });
  applyCurve();

  return () => {
    disposed = true;
    scroller.removeEventListener('scroll', onScroll);
    if (rafId !== null && typeof globalThis.cancelAnimationFrame === 'function') {
      globalThis.cancelAnimationFrame(rafId);
    }
    if (decayRaf !== null && typeof globalThis.cancelAnimationFrame === 'function') {
      globalThis.cancelAnimationFrame(decayRaf);
    }
    scroller.style.setProperty('--eye-scroll-blur', '0px');
  };
}
