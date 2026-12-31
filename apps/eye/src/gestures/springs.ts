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
 * Semi-implicit Euler spring step clamped for frame stability (`dt <= 0.05s`)
 * with internal `<= 8ms` sub-stepping so stiff springs stay unconditionally stable
 * even during frame drops or software rendering.
 */
export function stepSpring(
  state: SpringState,
  target: number,
  config: SpringConfig,
  dtSec: number,
): SpringState {
  const clampedDt = Math.max(0.001, Math.min(0.05, dtSec));
  const subSteps = Math.max(1, Math.ceil(clampedDt / 0.008));
  const h = clampedDt / subSteps;
  const mass = config.mass ?? 1;
  let value = state.value;
  let velocity = state.velocity;
  for (let i = 0; i < subSteps; i++) {
    const force = -config.stiffness * (value - target) - config.damping * velocity;
    const accel = force / mass;
    velocity += accel * h;
    value += velocity * h;
  }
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

interface ActiveRetarget {
  readonly y: RetargetableSpring;
  readonly scale: RetargetableSpring;
  readonly opacity: RetargetableSpring;
  rafId: number | null;
  onDone: Array<() => void>;
}

const activeEntrances = new WeakMap<HTMLElement, ActiveRetarget>();

/**
 * Interruptible, velocity-preserving spring entrance/retarget (B1).
 * Calling mid-flight updates spring targets while retaining current velocity
 * so repeated interrupts never snap or restart.
 */
export function animateSpringRetarget(
  el: HTMLElement,
  opts?: {
    readonly fromY?: number;
    readonly fromScale?: number;
    readonly fromOpacity?: number;
    readonly toY?: number;
    readonly toScale?: number;
    readonly toOpacity?: number;
    readonly durationMs?: number;
    readonly reducedMotion?: boolean;
    readonly config?: SpringConfig;
  },
): SpringAnimationHandle {
  const reduced = opts?.reducedMotion ?? prefersReducedMotion();
  const toY = opts?.toY ?? 0;
  const toScale = opts?.toScale ?? 1;
  const toOpacity = opts?.toOpacity ?? 1;
  const cfg = opts?.config ?? EYE_SPRINGS.sheet;

  if (reduced || typeof globalThis.requestAnimationFrame !== 'function') {
    const existing = activeEntrances.get(el);
    if (existing) {
      if (existing.rafId !== null && typeof globalThis.cancelAnimationFrame === 'function') {
        globalThis.cancelAnimationFrame(existing.rafId);
      }
      activeEntrances.delete(el);
      existing.onDone.forEach((fn) => fn());
    }
    if (toOpacity === 1) el.style.removeProperty('opacity');
    else el.style.opacity = String(toOpacity);
    if (toY === 0) el.style.removeProperty('translate');
    else el.style.translate = `0 ${toY.toFixed(2)}px`;
    if (toScale === 1) el.style.removeProperty('scale');
    else el.style.scale = toScale.toFixed(4);
    return { cancel: () => {}, finished: Promise.resolve() };
  }

  let ctrl = activeEntrances.get(el);
  const finished = new Promise<void>((resolve) => {
    if (ctrl) {
      ctrl.y.setTarget(toY);
      ctrl.scale.setTarget(toScale);
      ctrl.opacity.setTarget(toOpacity);
      ctrl.onDone.push(resolve);
      return;
    }

    const fromY = opts?.fromY ?? 18;
    const fromScale = opts?.fromScale ?? 0.975;
    const fromOpacity = opts?.fromOpacity ?? 0.25;
    const y = createRetargetableSpring(cfg, fromY);
    const scale = createRetargetableSpring(cfg, fromScale);
    const opacity = createRetargetableSpring({ stiffness: 520, damping: 42, mass: 1 }, fromOpacity);
    y.setTarget(toY);
    scale.setTarget(toScale);
    opacity.setTarget(toOpacity);

    ctrl = { y, scale, opacity, rafId: null, onDone: [resolve] };
    activeEntrances.set(el, ctrl);
    if (fromOpacity !== 1 || toOpacity !== 1) {
      el.style.opacity = String(fromOpacity);
    } else {
      el.style.removeProperty('opacity');
    }
    el.style.translate = `0 ${fromY.toFixed(2)}px`;
    el.style.scale = fromScale.toFixed(4);

    let lastTs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const tick = (now: number): void => {
      const current = activeEntrances.get(el);
      if (!current) return;
      const dt = Math.max(0.004, Math.min(0.04, (now - lastTs) / 1000));
      lastTs = now;
      const sy = current.y.step(dt);
      const ss = current.scale.step(dt);
      const so = current.opacity.step(dt);
      const clampedOp = Math.max(0, Math.min(1, so.value));
      if (clampedOp < 0.999 || current.opacity.target !== 1) {
        el.style.opacity = clampedOp.toFixed(3);
      } else {
        el.style.removeProperty('opacity');
      }
      el.style.translate = `0 ${sy.value.toFixed(2)}px`;
      el.style.scale = Math.max(0.8, Math.min(1.12, ss.value)).toFixed(4);

      if (current.y.isSettled(0.08) && current.scale.isSettled(0.001) && current.opacity.isSettled(0.004)) {
        if (current.y.target === 0) el.style.removeProperty('translate');
        else el.style.translate = `0 ${current.y.target.toFixed(2)}px`;
        if (current.scale.target === 1) el.style.removeProperty('scale');
        else el.style.scale = current.scale.target.toFixed(4);
        if (current.opacity.target === 1) el.style.removeProperty('opacity');
        else el.style.opacity = String(current.opacity.target);
        current.rafId = null;
        activeEntrances.delete(el);
        const listeners = current.onDone.splice(0, current.onDone.length);
        listeners.forEach((fn) => fn());
        return;
      }
      current.rafId = globalThis.requestAnimationFrame(tick);
    };
    ctrl.rafId = globalThis.requestAnimationFrame(tick);
  });

  return {
    cancel: () => {
      const current = activeEntrances.get(el);
      if (!current) return;
      if (current.rafId !== null && typeof globalThis.cancelAnimationFrame === 'function') {
        globalThis.cancelAnimationFrame(current.rafId);
      }
      activeEntrances.delete(el);
      el.style.removeProperty('translate');
      el.style.removeProperty('scale');
      el.style.removeProperty('opacity');
      const listeners = current.onDone.splice(0, current.onDone.length);
      listeners.forEach((fn) => fn());
    },
    finished,
  };
}

/**
 * Animates a DOM element entrance using velocity-preserving spring physics.
 * Under reduced motion, snaps cleanly to its final resting state.
 */
export function animateSpringEntrance(
  el: HTMLElement,
  opts?: {
    readonly fromY?: number;
    readonly fromScale?: number;
    readonly fromOpacity?: number;
    readonly durationMs?: number;
    readonly reducedMotion?: boolean;
    readonly config?: SpringConfig;
  },
): SpringAnimationHandle {
  return animateSpringRetarget(el, opts);
}

/**
 * Progressive-enhancement View Transitions API wrapper honoring reduced motion.
 */
export function runViewTransition(update: () => void, reducedMotion?: boolean): Promise<void> {
  const reduced = reducedMotion ?? prefersReducedMotion();
  const doc = globalThis.document as
    | (Document & {
        startViewTransition?: (cb: () => void) => {
          finished: Promise<void>;
          ready?: Promise<void>;
          updateCallbackDone?: Promise<void>;
        };
      })
    | undefined;
  if (reduced || !doc || typeof doc.startViewTransition !== 'function') {
    update();
    return Promise.resolve();
  }
  try {
    const tx = doc.startViewTransition(update);
    tx.ready?.catch(() => undefined);
    tx.updateCallbackDone?.catch(() => undefined);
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

export interface RetargetableSpring {
  readonly state: SpringState;
  readonly target: number;
  setTarget(nextTarget: number): void;
  step(dtSec: number): SpringState;
  isSettled(epsilon?: number): boolean;
  snap(value: number): void;
}

/**
 * Velocity-preserving spring controller: calling `setTarget()` mid-flight retains current
 * velocity so interactive retargeting stays continuous (clean-room Euler math).
 */
export function createRetargetableSpring(
  config: SpringConfig = EYE_SPRINGS.reticle,
  initialValue = 0,
): RetargetableSpring {
  let state: SpringState = { value: initialValue, velocity: 0 };
  let target = initialValue;
  return {
    get state(): SpringState {
      return state;
    },
    get target(): number {
      return target;
    },
    setTarget(nextTarget: number): void {
      target = nextTarget;
    },
    step(dtSec: number): SpringState {
      state = stepSpring(state, target, config, dtSec);
      return state;
    },
    isSettled(epsilon = 0.0015): boolean {
      return isSpringSettled(state, target, epsilon);
    },
    snap(value: number): void {
      target = value;
      state = { value, velocity: 0 };
    },
  };
}

/**
 * Euclidean distance-based spatial stagger delay (`0..maxMs`, capped at 140ms).
 */
export function computeSpatialStaggerMs(
  origin: { readonly x: number; readonly y: number },
  point: { readonly x: number; readonly y: number },
  maxMs = 140,
  maxDistPx = 560,
): number {
  const dist = Math.hypot(point.x - origin.x, point.y - origin.y);
  const ratio = Math.max(0, Math.min(1, dist / Math.max(1, maxDistPx)));
  return Math.round(ratio * maxMs);
}

/**
 * Hand-written FLIP (First, Last, Invert, Play) transition for pill/card/tab reflow (`ac_10`).
 * Uses WAAPI compositor transforms only; no-ops cleanly under reduced motion.
 */
export function animateFlip(
  getElements: () => ReadonlyArray<HTMLElement>,
  mutate: () => void,
  opts?: { readonly durationMs?: number; readonly reducedMotion?: boolean },
): void {
  const reduced = opts?.reducedMotion ?? prefersReducedMotion();
  if (reduced) {
    mutate();
    return;
  }
  const firstRects = new Map<string, DOMRect>();
  for (const el of getElements()) {
    const key = el.dataset['flipKey'] ?? el.dataset['worldId'] ?? el.id;
    if (key && typeof el.getBoundingClientRect === 'function') {
      firstRects.set(key, el.getBoundingClientRect());
    }
  }
  mutate();
  const durationMs = opts?.durationMs ?? 240;
  for (const el of getElements()) {
    if (typeof el.animate !== 'function') continue;
    const key = el.dataset['flipKey'] ?? el.dataset['worldId'] ?? el.id;
    const first = key ? firstRects.get(key) : undefined;
    if (!first) {
      el.animate([{ opacity: 0.35 }, { opacity: 1 }], {
        duration: Math.round(durationMs * 0.65),
        easing: 'ease-out',
      });
      continue;
    }
    const last = el.getBoundingClientRect();
    const dx = first.left - last.left;
    const dy = first.top - last.top;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
    el.animate(
      [
        { transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)` },
        { transform: 'translate3d(0, 0, 0)' },
      ],
      {
        duration: durationMs,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
      },
    );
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

/**
 * Checks whether the current input device is a fine pointer (mouse/trackpad).
 */
export function isFinePointer(): boolean {
  if (typeof globalThis.matchMedia !== 'function') return false;
  try {
    return Boolean(globalThis.matchMedia('(pointer: fine)').matches);
  } catch {
    return false;
  }
}

/**
 * Magnetic hover lean (`<= 10px`) + local Fresnel spotlight (`--mx`/`--my`) for `(pointer: fine)` ONLY (B3).
 * Touch devices keep press physics only. Driven by dual velocity-preserving springs via CSS `translate`.
 */
export function attachMagneticHover(
  el: HTMLElement,
  opts?: {
    readonly maxOffsetPx?: number;
    readonly isReducedMotion?: () => boolean;
    readonly config?: SpringConfig;
  },
): () => void {
  const maxPx = Math.max(0, Math.min(10, opts?.maxOffsetPx ?? 8));
  const cfg = opts?.config ?? EYE_SPRINGS.reticle;
  const sx = createRetargetableSpring(cfg, 0);
  const sy = createRetargetableSpring(cfg, 0);
  let rafId: number | null = null;
  let disposed = false;

  const isReduced = (): boolean => (opts?.isReducedMotion ? opts.isReducedMotion() : prefersReducedMotion());

  const tick = (lastTs: number): void => {
    rafId = null;
    if (disposed) return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const dt = Math.max(0.004, Math.min(0.04, (now - lastTs) / 1000));
    const px = sx.step(dt);
    const py = sy.step(dt);
    if (sx.isSettled(0.06) && sy.isSettled(0.06)) {
      if (sx.target === 0 && sy.target === 0) el.style.removeProperty('translate');
      else el.style.translate = `${sx.target.toFixed(2)}px ${sy.target.toFixed(2)}px`;
      return;
    }
    el.style.translate = `${px.value.toFixed(2)}px ${py.value.toFixed(2)}px`;
    if (typeof globalThis.requestAnimationFrame === 'function') {
      rafId = globalThis.requestAnimationFrame(() => tick(now));
    }
  };

  const kick = (): void => {
    if (rafId !== null || typeof globalThis.requestAnimationFrame !== 'function') return;
    const startTs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    rafId = globalThis.requestAnimationFrame(() => tick(startTs));
  };

  const onMove = (ev: PointerEvent): void => {
    if (ev.pointerType === 'touch' || !isFinePointer()) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const rx = Math.max(-1, Math.min(1, ((ev.clientX - rect.left) / rect.width) * 2 - 1));
    const ry = Math.max(-1, Math.min(1, ((ev.clientY - rect.top) / rect.height) * 2 - 1));
    el.style.setProperty('--mx', `${Math.max(0, Math.min(100, (rx + 1) * 50)).toFixed(1)}%`);
    el.style.setProperty('--my', `${Math.max(0, Math.min(100, (ry + 1) * 50)).toFixed(1)}%`);
    if (isReduced()) {
      el.style.removeProperty('translate');
      return;
    }
    sx.setTarget(rx * maxPx);
    sy.setTarget(ry * maxPx);
    kick();
  };

  const onLeave = (): void => {
    if (isReduced()) {
      sx.snap(0);
      sy.snap(0);
      el.style.removeProperty('translate');
      return;
    }
    sx.setTarget(0);
    sy.setTarget(0);
    kick();
  };

  el.addEventListener('pointermove', onMove, { passive: true });
  el.addEventListener('pointerleave', onLeave, { passive: true });

  return () => {
    disposed = true;
    el.removeEventListener('pointermove', onMove);
    el.removeEventListener('pointerleave', onLeave);
    if (rafId !== null && typeof globalThis.cancelAnimationFrame === 'function') {
      globalThis.cancelAnimationFrame(rafId);
    }
    el.style.removeProperty('translate');
  };
}

/**
 * Attaches magnetic hover + spotlight to matching interactive lens controls inside a container.
 */
export function attachMagneticHoverGroup(
  root: HTMLElement,
  selector: string,
  opts?: { readonly maxOffsetPx?: number; readonly isReducedMotion?: () => boolean },
): () => void {
  const cleanups: Array<() => void> = [];
  root.querySelectorAll<HTMLElement>(selector).forEach((el) => {
    cleanups.push(attachMagneticHover(el, opts));
  });
  return () => {
    for (const fn of cleanups) fn();
    cleanups.length = 0;
  };
}

const switchStateMap = new Map<string, SpringState>();

/**
 * Velocity-preserving switch thumb spring persisting momentum across sheet re-renders (B1).
 */
export function animateSwitchThumb(
  thumbEl: HTMLElement,
  switchKey: string,
  checked: boolean,
  reducedMotion?: boolean,
): () => void {
  const targetX = checked ? 10 : -10;
  const reduced = reducedMotion ?? prefersReducedMotion();
  const prev = switchStateMap.get(switchKey);
  if (reduced || !prev || prev.value === targetX || typeof globalThis.requestAnimationFrame !== 'function') {
    switchStateMap.set(switchKey, { value: targetX, velocity: 0 });
    thumbEl.style.transform = `translateX(${targetX}px)`;
    return () => {};
  }

  let st: SpringState = { value: prev.value, velocity: prev.velocity };
  let rafId: number | null = null;
  let cancelled = false;
  let lastTs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  thumbEl.style.transform = `translateX(${st.value.toFixed(2)}px)`;

  const tick = (now: number): void => {
    if (cancelled) return;
    const dt = Math.max(0.004, Math.min(0.04, (now - lastTs) / 1000));
    lastTs = now;
    st = stepSpring(st, targetX, EYE_SPRINGS.reticle, dt);
    switchStateMap.set(switchKey, st);
    if (isSpringSettled(st, targetX, 0.08)) {
      switchStateMap.set(switchKey, { value: targetX, velocity: 0 });
      thumbEl.style.transform = `translateX(${targetX}px)`;
      rafId = null;
      return;
    }
    thumbEl.style.transform = `translateX(${st.value.toFixed(2)}px)`;
    rafId = globalThis.requestAnimationFrame(tick);
  };
  rafId = globalThis.requestAnimationFrame(tick);

  return () => {
    cancelled = true;
    if (rafId !== null && typeof globalThis.cancelAnimationFrame === 'function') {
      globalThis.cancelAnimationFrame(rafId);
    }
  };
}

interface CardCantCtrl {
  readonly ry: RetargetableSpring;
  readonly rx: RetargetableSpring;
  readonly sc: RetargetableSpring;
  rafId: number | null;
}
const cardCantMap = new WeakMap<HTMLElement, CardCantCtrl>();

/**
 * Retargetable 2.5D cant spring for Worlds discovery cards so scroll/focus/hover never snap (B1).
 */
export function setWorldCardCantTarget(
  el: HTMLElement,
  targetRyDeg: number,
  targetRxDeg: number,
  targetScale: number,
  reducedMotion?: boolean,
): void {
  const reduced = reducedMotion ?? prefersReducedMotion();
  if (reduced || typeof globalThis.requestAnimationFrame !== 'function') {
    const existing = cardCantMap.get(el);
    if (existing?.rafId !== null && existing?.rafId !== undefined) {
      globalThis.cancelAnimationFrame?.(existing.rafId);
    }
    cardCantMap.delete(el);
    el.style.removeProperty('transform');
    return;
  }

  let ctrl = cardCantMap.get(el);
  if (!ctrl) {
    ctrl = {
      ry: createRetargetableSpring(EYE_SPRINGS.sheet, targetRyDeg),
      rx: createRetargetableSpring(EYE_SPRINGS.sheet, targetRxDeg),
      sc: createRetargetableSpring(EYE_SPRINGS.sheet, targetScale),
      rafId: null,
    };
    cardCantMap.set(el, ctrl);
    el.style.transform = `perspective(900px) rotateY(${targetRyDeg.toFixed(2)}deg) rotateX(${targetRxDeg.toFixed(2)}deg) scale(${targetScale.toFixed(4)})`;
    return;
  }

  ctrl.ry.setTarget(targetRyDeg);
  ctrl.rx.setTarget(targetRxDeg);
  ctrl.sc.setTarget(targetScale);
  if (ctrl.rafId !== null) return;

  let lastTs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const tick = (now: number): void => {
    const cur = cardCantMap.get(el);
    if (!cur) return;
    const dt = Math.max(0.004, Math.min(0.04, (now - lastTs) / 1000));
    lastTs = now;
    const ry = cur.ry.step(dt);
    const rx = cur.rx.step(dt);
    const sc = cur.sc.step(dt);
    if (cur.ry.isSettled(0.05) && cur.rx.isSettled(0.05) && cur.sc.isSettled(0.001)) {
      el.style.transform = `perspective(900px) rotateY(${cur.ry.target.toFixed(2)}deg) rotateX(${cur.rx.target.toFixed(2)}deg) scale(${cur.sc.target.toFixed(4)})`;
      cur.rafId = null;
      return;
    }
    el.style.transform = `perspective(900px) rotateY(${ry.value.toFixed(2)}deg) rotateX(${rx.value.toFixed(2)}deg) scale(${sc.value.toFixed(4)})`;
    cur.rafId = globalThis.requestAnimationFrame(tick);
  };
  ctrl.rafId = globalThis.requestAnimationFrame(tick);
}

/**
 * Spring-driven numeric count-up ticker using `Intl.NumberFormat` (B7).
 * Snaps immediately under reduced motion.
 */
export function animateCountUp(
  el: HTMLElement,
  toValue: number,
  opts?: {
    readonly fromValue?: number;
    readonly reducedMotion?: boolean;
    readonly format?: (val: number) => string;
  },
): () => void {
  const fmt = opts?.format ?? ((v: number) => new Intl.NumberFormat('en').format(Math.round(v)));
  const target = Number.isFinite(toValue) ? toValue : 0;
  const reduced = opts?.reducedMotion ?? prefersReducedMotion();
  if (reduced || target === 0 || typeof globalThis.requestAnimationFrame !== 'function') {
    el.textContent = fmt(target);
    return () => {};
  }
  const fromVal = opts?.fromValue ?? 0;
  const sp = createRetargetableSpring({ stiffness: 220, damping: 28, mass: 1 }, fromVal);
  sp.setTarget(target);
  el.textContent = fmt(fromVal);
  let rafId: number | null = null;
  let cancelled = false;
  let lastTs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const tick = (now: number): void => {
    if (cancelled) return;
    const dt = Math.max(0.004, Math.min(0.04, (now - lastTs) / 1000));
    lastTs = now;
    const st = sp.step(dt);
    if (sp.isSettled(0.35)) {
      el.textContent = fmt(target);
      rafId = null;
      return;
    }
    el.textContent = fmt(Math.max(0, st.value));
    rafId = globalThis.requestAnimationFrame(tick);
  };
  rafId = globalThis.requestAnimationFrame(tick);
  return () => {
    cancelled = true;
    if (rafId !== null && typeof globalThis.cancelAnimationFrame === 'function') {
      globalThis.cancelAnimationFrame(rafId);
    }
  };
}
