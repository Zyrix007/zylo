/**
 * Hand-drawn Zylo organic filament icon set (clean-room inline SVG, zero library code).
 * - Unified 24x24 viewBox, 1.5px stroke, round caps/joins, monochrome at rest.
 * - `#00E5FF` cyan appears ONLY on `.zylo-pin` when active or during a triggered verb pulse.
 * - Each icon plays a distinct WAAPI/spring micro-animation (`<= 240ms`, stroke-dashoffset trace)
 *   tied to the existing wire-signal pulse; idle icons remain strictly static.
 * - All motion is gated by `prefers-reduced-motion` and `[data-reduced-motion="true"]`.
 */
import {
  EYE_SPRINGS,
  prefersReducedMotion,
  sampleSpringProgress,
  type SpringAnimationHandle,
} from '../gestures/springs.js';

export type ZyloIconName =
  | 'save'
  | 'rollback'
  | 'model'
  | 'close'
  | 'harness'
  | 'send'
  | 'menu'
  | 'settings'
  | 'worlds'
  | 'characters'
  | 'memory'
  | 'play'
  | 'back'
  | 'search';

export interface ZyloIconSpec {
  readonly name: ZyloIconName;
  readonly verb: string;
  readonly durationMs: number;
  readonly body: string;
}

export const ZYLO_ICON_NAMES: readonly ZyloIconName[] = Object.freeze([
  'save',
  'rollback',
  'model',
  'close',
  'harness',
  'send',
  'menu',
  'settings',
  'worlds',
  'characters',
  'memory',
  'play',
  'back',
  'search',
]);

export const ZYLO_ICON_SPECS: Readonly<Record<ZyloIconName, ZyloIconSpec>> = Object.freeze({
  // Knot cinch: two vertical filaments pulled tight through a horizontal waist collar.
  save: Object.freeze({
    name: 'save',
    verb: 'knot-cinch',
    durationMs: 210,
    body: [
      '<path class="zylo-stroke" d="M8.4 3.6C8.4 7.4 9.9 9.7 12 11.6C14.1 13.5 15.6 16.4 15.6 20.4"/>',
      '<path class="zylo-stroke" d="M15.6 3.6C15.6 7.4 14.1 9.7 12 11.6C9.9 13.5 8.4 16.4 8.4 20.4"/>',
      '<path class="zylo-stroke zylo-cinch" d="M5.4 12C8.1 9.5 15.9 9.5 18.6 12C15.9 14.5 8.1 14.5 5.4 12Z"/>',
      '<circle class="zylo-pin" cx="12" cy="12" r="1.4"/>',
    ].join(''),
  }),
  // Strand rewind: spiraling coil unwinding counter-clockwise to a soft curved return tip.
  rollback: Object.freeze({
    name: 'rollback',
    verb: 'strand-rewind',
    durationMs: 220,
    body: [
      '<path class="zylo-stroke" d="M12 12C12.7 10.3 14.9 10.6 15.2 12.5C15.6 15.2 12.6 17.5 9.7 16.8C6.1 15.9 4.5 11.7 6.1 8.2C7.8 4.6 12.8 3.6 16.7 5.6"/>',
      '<path class="zylo-stroke" d="M5.2 12.6C5.6 10.8 5.8 9.4 6.1 8.1C7.3 8.4 8.7 8.8 10.2 9.5"/>',
      '<circle class="zylo-pin" cx="12" cy="12" r="1.4"/>',
    ].join(''),
  }),
  // Socket ring: hollow neural receptacle ring pierced by three radial filament leads.
  model: Object.freeze({
    name: 'model',
    verb: 'socket-ring',
    durationMs: 200,
    body: [
      '<path class="zylo-stroke" d="M12 4.6C16.1 4.6 19.4 7.9 19.4 12C19.4 16.1 16.1 19.4 12 19.4C7.9 19.4 4.6 16.1 4.6 12C4.6 7.9 7.9 4.6 12 4.6Z"/>',
      '<path class="zylo-stroke zylo-core" d="M12 8.7C13.8 8.7 15.3 10.2 15.3 12C15.3 13.8 13.8 15.3 12 15.3C10.2 15.3 8.7 13.8 8.7 12C8.7 10.2 10.2 8.7 12 8.7Z"/>',
      '<path class="zylo-stroke" d="M12 2.2C12 3.1 12 3.8 12 4.6"/>',
      '<path class="zylo-stroke" d="M3.8 17.4C4.8 16.8 5.6 16.3 6.5 15.7"/>',
      '<path class="zylo-stroke" d="M20.2 17.4C19.2 16.8 18.4 16.3 17.5 15.7"/>',
      '<circle class="zylo-pin" cx="12" cy="12" r="1.35"/>',
    ].join(''),
  }),
  // Eye blink: resting closed almond eyelid curve with fine lash filaments and seam pinpoint.
  close: Object.freeze({
    name: 'close',
    verb: 'eye-blink',
    durationMs: 220,
    body: [
      '<path class="zylo-stroke zylo-lid" d="M3.2 10.6C7.6 16.4 16.4 16.4 20.8 10.6"/>',
      '<path class="zylo-stroke zylo-lid" d="M6.4 12.1C9.8 14.2 14.2 14.2 17.6 12.1"/>',
      '<path class="zylo-stroke" d="M7.6 14.4C7.2 15.5 6.8 16.4 6.4 17.2"/>',
      '<path class="zylo-stroke" d="M12 15.2C12 16.3 12 17.3 12 18.1"/>',
      '<path class="zylo-stroke" d="M16.4 14.4C16.8 15.5 17.2 16.4 17.6 17.2"/>',
      '<circle class="zylo-pin" cx="12" cy="14.9" r="1.2"/>',
    ].join(''),
  }),
  // 3-strand braid: interwoven vertical filament trio.
  harness: Object.freeze({
    name: 'harness',
    verb: 'strand-braid',
    durationMs: 220,
    body: [
      '<path class="zylo-stroke zylo-braid-1" d="M7.2 3.2C7.2 7.2 16.8 7.6 16.8 12C16.8 16.4 7.2 16.8 7.2 20.8"/>',
      '<path class="zylo-stroke zylo-braid-2" d="M16.8 3.2C16.8 7.2 7.2 7.6 7.2 12C7.2 16.4 16.8 16.8 16.8 20.8"/>',
      '<path class="zylo-stroke zylo-braid-3" d="M12 3C9.6 6.2 14.4 9.2 12 12C9.6 14.8 14.4 17.8 12 21"/>',
      '<circle class="zylo-pin" cx="12" cy="12" r="1.3"/>',
    ].join(''),
  }),
  // Traveling pulse dot: organic wave rail leading into an open forward cradle.
  send: Object.freeze({
    name: 'send',
    verb: 'traveling-pulse',
    durationMs: 200,
    body: [
      '<path class="zylo-stroke" d="M3.2 12C7.4 8.8 12.2 15.2 16.8 12"/>',
      '<path class="zylo-stroke" d="M15.4 7.6C17.5 8.9 19.1 10.4 20.4 12C19.1 13.6 17.5 15.1 15.4 16.4"/>',
      '<circle class="zylo-pin zylo-pulse-bead" cx="10.4" cy="11.7" r="1.7"/>',
    ].join(''),
  }),
  // 3 pinpoints: three hollow nodes threaded by a silk wave filament.
  menu: Object.freeze({
    name: 'menu',
    verb: 'three-pinpoints',
    durationMs: 190,
    body: [
      '<path class="zylo-stroke" d="M3.8 12.1C7.1 10.5 9.8 13.5 12 12C14.2 10.5 16.9 13.5 20.2 11.9"/>',
      '<circle class="zylo-stroke zylo-dot-1" cx="5.4" cy="12" r="1.6"/>',
      '<circle class="zylo-pin zylo-dot-2" cx="12" cy="12" r="1.6"/>',
      '<circle class="zylo-stroke zylo-dot-3" cx="18.6" cy="12" r="1.6"/>',
    ].join(''),
  }),
  // Aperture iris: four curving filament blades swirling around a hollow pupil ring.
  settings: Object.freeze({
    name: 'settings',
    verb: 'aperture-iris',
    durationMs: 230,
    body: [
      '<path class="zylo-stroke" d="M12 3.8C16.5 3.8 20.2 7.5 20.2 12C20.2 16.5 16.5 20.2 12 20.2C7.5 20.2 3.8 16.5 3.8 12C3.8 7.5 7.5 3.8 12 3.8Z"/>',
      '<path class="zylo-stroke zylo-blade" d="M12 4C12.2 6.9 14.1 8.8 16.6 9.8"/>',
      '<path class="zylo-stroke zylo-blade" d="M20 12C17.1 12.2 15.2 14.1 14.2 16.6"/>',
      '<path class="zylo-stroke zylo-blade" d="M12 20C11.8 17.1 9.9 15.2 7.4 14.2"/>',
      '<path class="zylo-stroke zylo-blade" d="M4 12C6.9 11.8 8.8 9.9 9.8 7.4"/>',
      '<circle class="zylo-pin" cx="12" cy="12" r="1.35"/>',
    ].join(''),
  }),
  // Orbit-knot: two crossed tilted organic loops with an orbital node pinpoint.
  worlds: Object.freeze({
    name: 'worlds',
    verb: 'orbit-knot',
    durationMs: 230,
    body: [
      '<path class="zylo-stroke zylo-orbit" d="M4.6 15.8C3.2 13.1 5.8 8.4 10.6 6C15.4 3.6 19.6 4.4 20.4 7.2C21.2 10 17.8 14.2 13.2 16.6C8.6 19 6 18.4 4.6 15.8Z"/>',
      '<path class="zylo-stroke zylo-orbit" d="M4.6 8.2C6 5.6 9.2 5.8 13.6 8.2C18 10.6 20.6 14.4 19.2 17C17.8 19.6 13.4 19.2 9 16.6C4.6 14 3.2 10.8 4.6 8.2Z"/>',
      '<circle class="zylo-pin" cx="17.2" cy="7.5" r="1.3"/>',
    ].join(''),
  }),
  // Twin nodes: two hollow rings tethered by an intertwined double filament bridge.
  characters: Object.freeze({
    name: 'characters',
    verb: 'twin-nodes',
    durationMs: 220,
    body: [
      '<circle class="zylo-stroke" cx="7.4" cy="12" r="3.4"/>',
      '<circle class="zylo-stroke" cx="16.6" cy="12" r="3.4"/>',
      '<path class="zylo-stroke" d="M10.4 10.2C11.4 8.2 12.6 8.2 13.6 10.2"/>',
      '<path class="zylo-stroke" d="M10.4 13.8C11.4 15.8 12.6 15.8 13.6 13.8"/>',
      '<path class="zylo-stroke" d="M2.4 12C3.1 12 3.5 12 4 12"/>',
      '<path class="zylo-stroke" d="M20 12C20.5 12 20.9 12 21.6 12"/>',
      '<circle class="zylo-pin" cx="16.6" cy="12" r="1.25"/>',
    ].join(''),
  }),
  // Tied ledger: vertical binding spine lacing three notched canon lines with a central knot.
  memory: Object.freeze({
    name: 'memory',
    verb: 'tied-ledger',
    durationMs: 210,
    body: [
      '<path class="zylo-stroke zylo-spine" d="M8.2 3.2C7.2 8.4 9.2 15.6 8.2 20.8"/>',
      '<path class="zylo-stroke" d="M5.4 7.4C9.5 6.8 13.6 6.8 18.8 7.4"/>',
      '<path class="zylo-stroke" d="M5.4 12C9.5 11.4 13.6 11.4 18.8 12"/>',
      '<path class="zylo-stroke" d="M5.4 16.6C9.5 16 13.6 16 18.8 16.6"/>',
      '<circle class="zylo-pin" cx="8.2" cy="12" r="1.45"/>',
    ].join(''),
  }),
  // Eye open: almond lid curves framing an iris ring and active pupil pinpoint.
  play: Object.freeze({
    name: 'play',
    verb: 'eye-open',
    durationMs: 220,
    body: [
      '<path class="zylo-stroke zylo-lid" d="M2.8 12C6.5 6.2 17.5 6.2 21.2 12"/>',
      '<path class="zylo-stroke zylo-lid" d="M2.8 12C6.5 17.8 17.5 17.8 21.2 12"/>',
      '<circle class="zylo-stroke" cx="12" cy="12" r="3.4"/>',
      '<circle class="zylo-pin" cx="12" cy="12" r="1.35"/>',
    ].join(''),
  }),
  // Return filament: flowing strand looping back left to an anchor pinpoint (replaces stock chevron).
  back: Object.freeze({
    name: 'back',
    verb: 'strand-return',
    durationMs: 185,
    body: [
      '<path class="zylo-stroke" d="M19.2 12.1C15 11.4 11.2 12.6 7.4 12"/>',
      '<path class="zylo-stroke" d="M11.6 7.2C9.6 9.4 7.8 10.9 5.4 12C7.8 13.1 9.6 14.6 11.6 16.8"/>',
      '<circle class="zylo-pin" cx="5.6" cy="12" r="1.15"/>',
    ].join(''),
  }),
  // Neural lens: soft organic ring loop with curving filament tail (replaces stock magnifier).
  search: Object.freeze({
    name: 'search',
    verb: 'lens-trace',
    durationMs: 195,
    body: [
      '<path class="zylo-stroke" d="M10.9 4.5C14.7 4.5 17.4 7.2 17.2 10.9C17 14.5 14.3 17.2 10.7 17.2C7.1 17.2 4.5 14.4 4.7 10.8C4.9 7.2 7.4 4.5 10.9 4.5Z"/>',
      '<path class="zylo-stroke" d="M15.6 15.6C17.1 17.1 18.6 18 20.2 19.6"/>',
      '<circle class="zylo-pin" cx="10.9" cy="10.9" r="1.2"/>',
    ].join(''),
  }),
});

export interface ZyloIconOptions {
  readonly size?: number;
  readonly active?: boolean;
  readonly className?: string;
}

export function nodeIdToZyloIcon(nodeId: string): ZyloIconName {
  if (nodeId === 'hub' || nodeId === 'play') return 'play';
  if (nodeId === 'worlds') return 'worlds';
  if (nodeId === 'characters') return 'characters';
  if (nodeId === 'bridge' || nodeId === 'models') return 'model';
  if (nodeId === 'replay' || nodeId === 'memory') return 'memory';
  return 'settings';
}

export function buildZyloIconSvg(name: ZyloIconName, opts?: ZyloIconOptions): string {
  const spec = ZYLO_ICON_SPECS[name];
  const size = opts?.size ?? 16;
  const cls = opts?.className ? `zylo-icon zylo-icon-${name} ${opts.className}` : `zylo-icon zylo-icon-${name}`;
  const activeAttr = opts?.active ? ' data-active="true"' : '';
  return `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" data-zylo-icon="${name}"${activeAttr} aria-hidden="true" focusable="false">${spec.body}</svg>`;
}

export function createZyloIcon(name: ZyloIconName, opts?: ZyloIconOptions): SVGSVGElement {
  const tpl = document.createElement('template');
  tpl.innerHTML = buildZyloIconSvg(name, opts);
  const svg = tpl.content.firstElementChild as SVGSVGElement;
  return svg;
}

export interface ZyloVerbOptions {
  readonly reducedMotion?: boolean | undefined;
  readonly onWireBurst?: ((originId?: string) => void) | undefined;
  readonly originId?: string | undefined;
}

function measureStrokeLen(shape: SVGGeometryElement): number {
  try {
    if (typeof shape.getTotalLength === 'function') {
      const len = shape.getTotalLength();
      if (Number.isFinite(len) && len > 0) return len;
    }
  } catch {
    // Fallback for detached/synthetic geometry nodes.
  }
  return 36;
}

function isMotionReduced(target: Element | null, explicit?: boolean): boolean {
  if (explicit === true) return true;
  if (explicit === false) {
    return prefersReducedMotion() || Boolean(target?.closest?.('[data-reduced-motion="true"]'));
  }
  return prefersReducedMotion() || Boolean(target?.closest?.('[data-reduced-motion="true"]'));
}

/**
 * Plays an icon's signature micro-animation (`<= 240ms`, WAAPI + stroke-dashoffset draw/trace)
 * and fires the unified wire-signal pulse callback when provided. Idle icons stay static.
 */
export function animateZyloIconVerb(
  iconOrHost: Element | null,
  name: ZyloIconName,
  opts?: ZyloVerbOptions,
): SpringAnimationHandle {
  const svg =
    iconOrHost?.tagName.toLowerCase() === 'svg'
      ? (iconOrHost as SVGSVGElement)
      : (iconOrHost?.querySelector?.<SVGSVGElement>('[data-zylo-icon]') ?? null);
  const reduced = isMotionReduced(svg ?? iconOrHost, opts?.reducedMotion);

  if (opts?.onWireBurst) {
    opts.onWireBurst(opts.originId ?? name);
  }

  if (!svg || reduced || typeof svg.animate !== 'function') {
    return { cancel: () => {}, finished: Promise.resolve() };
  }

  const spec = ZYLO_ICON_SPECS[name];
  const durationMs = Math.min(240, spec.durationMs);
  const anims: Animation[] = [];
  const cleanupStyles: Array<() => void> = [];

  svg.dataset['verbActive'] = 'true';

  // Stroke-dashoffset draw/trace pass across filament paths.
  const strokes = Array.from(svg.querySelectorAll<SVGGeometryElement>('.zylo-stroke'));
  strokes.forEach((shape, idx) => {
    if (typeof shape.animate !== 'function') return;
    const len = measureStrokeLen(shape);
    const delay =
      name === 'harness' ? Math.min(50, idx * 24) : name === 'menu' ? Math.min(48, idx * 20) : 0;
    const segDur = Math.max(110, durationMs - delay);
    const startOffset = name === 'rollback' ? -len : len;
    const origDash = shape.style.strokeDasharray;
    const origOff = shape.style.strokeDashoffset;
    shape.style.strokeDasharray = `${len.toFixed(1)}`;
    cleanupStyles.push(() => {
      shape.style.strokeDasharray = origDash;
      shape.style.strokeDashoffset = origOff;
    });
    anims.push(
      shape.animate(
        [{ strokeDashoffset: startOffset }, { strokeDashoffset: 0 }],
        {
          duration: segDur,
          delay,
          easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
          fill: 'none',
        },
      ),
    );
  });

  // Signature transform verb sampled from existing spring physics.
  const stops = sampleSpringProgress(EYE_SPRINGS.reticle, 8);
  let kf: Keyframe[] | null = null;
  if (name === 'save') {
    kf = [
      { offset: 0, transform: 'scale(1)' },
      { offset: 0.42, transform: 'scale(0.86)' },
      { offset: 1, transform: 'scale(1)' },
    ];
  } else if (name === 'rollback') {
    kf = stops.map((p, i) => ({
      offset: i / (stops.length - 1),
      transform: `rotate(${(-28 * (1 - p)).toFixed(2)}deg)`,
    }));
  } else if (name === 'model') {
    kf = [
      { offset: 0, transform: 'scale(1)' },
      { offset: 0.45, transform: 'scale(1.12)' },
      { offset: 1, transform: 'scale(1)' },
    ];
  } else if (name === 'close') {
    kf = [
      { offset: 0, transform: 'scaleY(1)' },
      { offset: 0.42, transform: 'scaleY(0.18)' },
      { offset: 1, transform: 'scaleY(1)' },
    ];
  } else if (name === 'play') {
    kf = [
      { offset: 0, transform: 'scaleY(0.28)' },
      { offset: 0.65, transform: 'scaleY(1.06)' },
      { offset: 1, transform: 'scaleY(1)' },
    ];
  } else if (name === 'settings') {
    kf = stops.map((p, i) => ({
      offset: i / (stops.length - 1),
      transform: `rotate(${(32 * (1 - p)).toFixed(2)}deg)`,
    }));
  } else if (name === 'worlds') {
    kf = [
      { offset: 0, transform: 'rotate(0deg)' },
      { offset: 0.45, transform: 'rotate(-14deg) scale(1.05)' },
      { offset: 1, transform: 'rotate(0deg)' },
    ];
  } else if (name === 'characters') {
    kf = [
      { offset: 0, transform: 'scaleX(1)' },
      { offset: 0.42, transform: 'scaleX(0.9)' },
      { offset: 1, transform: 'scaleX(1)' },
    ];
  } else if (name === 'memory') {
    kf = [
      { offset: 0, transform: 'translateY(0)' },
      { offset: 0.38, transform: 'translateY(-1.5px)' },
      { offset: 1, transform: 'translateY(0)' },
    ];
  } else if (name === 'back') {
    kf = stops.map((p, i) => ({
      offset: i / (stops.length - 1),
      transform: `translateX(${(-3.2 * (1 - p)).toFixed(2)}px)`,
    }));
  } else if (name === 'search') {
    kf = [
      { offset: 0, transform: 'scale(1)' },
      { offset: 0.45, transform: 'scale(1.09)' },
      { offset: 1, transform: 'scale(1)' },
    ];
  }
  if (kf) {
    anims.push(svg.animate(kf, { duration: durationMs, easing: 'linear', fill: 'none' }));
  }

  // Pulse bead motion for `send` and `menu`.
  if (name === 'send') {
    const bead = svg.querySelector<SVGElement>('.zylo-pulse-bead');
    if (bead && typeof bead.animate === 'function') {
      anims.push(
        bead.animate(
          [
            { transform: 'translateX(-6px) scale(0.85)', opacity: 0.7 },
            { transform: 'translateX(6.5px) scale(1.12)', opacity: 1 },
            { transform: 'translateX(0px) scale(1)', opacity: 1 },
          ],
          { duration: durationMs, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'none' },
        ),
      );
    }
  } else if (name === 'menu') {
    const dots = Array.from(svg.querySelectorAll<SVGElement>('.zylo-dot-1, .zylo-dot-2, .zylo-dot-3'));
    dots.forEach((dot, idx) => {
      if (typeof dot.animate !== 'function') return;
      anims.push(
        dot.animate(
          [
            { transform: 'translateY(0)' },
            { transform: 'translateY(-1.8px)' },
            { transform: 'translateY(0)' },
          ],
          {
            duration: 140,
            delay: Math.min(48, idx * 24),
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
            fill: 'none',
          },
        ),
      );
    });
  }

  let done = false;
  let safetyTimer: number | null = null;
  const finish = (): void => {
    if (done) return;
    done = true;
    if (safetyTimer !== null) {
      globalThis.clearTimeout(safetyTimer);
      safetyTimer = null;
    }
    delete svg.dataset['verbActive'];
    for (const fn of cleanupStyles) fn();
  };

  safetyTimer = globalThis.setTimeout(finish, durationMs + 50);

  const finished = Promise.all(
    anims.map((a) => a.finished.then(() => undefined).catch(() => undefined)),
  ).then(() => {
    finish();
  });

  return {
    cancel: () => {
      for (const a of anims) {
        try {
          a.cancel();
        } catch {
          // Ignore already cancelled animations.
        }
      }
      finish();
    },
    finished,
  };
}
