/**
 * Minimalist animatable SVG Eye reticle + full-screen closed-to-open almond aperture mask.
 * Strict palette: pure #000000 void, #E5E7EB structure, #00E5FF active cyan seam/iris ONLY.
 */
import { EYE_PALETTE } from './topology.js';

export type EyeEmblemState = 'idle' | 'tracking' | 'blink' | 'error' | 'paused';

export interface EyeEmblemOptions {
  readonly state?: EyeEmblemState;
  readonly gazeX?: number;
  readonly gazeY?: number;
  readonly reducedMotion?: boolean;
  readonly decorative?: boolean;
}

/**
 * M1-compatible compact dual-eye SVG emblem (kept for existing tests & status lockup).
 */
export function buildEyeSvgMarkup(options?: EyeEmblemOptions): string {
  const state = options?.state ?? 'idle';
  const reduced = options?.reducedMotion ?? false;
  const decorative = options?.decorative ?? true;
  const gx = Math.max(-3, Math.min(3, options?.gazeX ?? 0));
  const gy = Math.max(-1.8, Math.min(1.8, options?.gazeY ?? 0));
  const isActive = state === 'tracking' || state === 'idle';
  const irisColor = state === 'error' ? EYE_PALETTE.wireDim : EYE_PALETTE.cyanActive;
  const lidColor = state === 'error' ? EYE_PALETTE.wireDim : EYE_PALETTE.wireBright;
  const motionAttr = reduced || state === 'paused' || state === 'error' ? 'static' : 'active';
  const eyeScaleY = state === 'blink' ? '0.14' : '1';
  const ariaAttrs = decorative
    ? 'aria-hidden="true" focusable="false"'
    : `role="img" aria-label="Zylo eye status: ${state}"`;

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 44" width="96" height="44" data-eye-state="${state}" data-motion="${motionAttr}" ${ariaAttrs}>`,
    `<rect x="0" y="0" width="96" height="44" fill="${EYE_PALETTE.void}" />`,
    `<g class="eye-lid-anim" transform="translate(0, 0) scale(1, ${eyeScaleY})" transform-origin="48 22">`,
    `<path d="M8 22 Q24 8 40 22 Q24 36 8 22 Z" fill="${EYE_PALETTE.void}" stroke="${lidColor}" stroke-width="1.4" />`,
    `<path d="M56 22 Q72 8 88 22 Q72 36 56 22 Z" fill="${EYE_PALETTE.void}" stroke="${lidColor}" stroke-width="1.4" />`,
    `<path d="M40 22 L56 22" stroke="${EYE_PALETTE.wire}" stroke-width="1" stroke-dasharray="2 2" />`,
    `<circle cx="${24 + gx}" cy="${22 + gy}" r="4.6" fill="none" stroke="${irisColor}" stroke-width="${isActive ? '1.6' : '1.1'}" />`,
    `<circle cx="${24 + gx}" cy="${22 + gy}" r="1.8" fill="${EYE_PALETTE.void}" stroke="${EYE_PALETTE.wireBright}" stroke-width="0.9" />`,
    `<circle cx="${72 + gx}" cy="${22 + gy}" r="4.6" fill="none" stroke="${irisColor}" stroke-width="${isActive ? '1.6' : '1.1'}" />`,
    `<circle cx="${72 + gx}" cy="${22 + gy}" r="1.8" fill="${EYE_PALETTE.void}" stroke="${EYE_PALETTE.wireBright}" stroke-width="0.9" />`,
    `</g>`,
    `</svg>`,
  ].join('');
}

/**
 * Single crisp morphing almond Eye reticle used in the whisper-quiet top-left HUD trigger.
 */
export function buildEyeReticleMarkup(options?: EyeEmblemOptions): string {
  const state = options?.state ?? 'idle';
  const reduced = options?.reducedMotion ?? false;
  const gx = Math.max(-4, Math.min(4, options?.gazeX ?? 0));
  const gy = Math.max(-2, Math.min(2, options?.gazeY ?? 0));
  const irisColor = state === 'error' ? EYE_PALETTE.wireDim : EYE_PALETTE.cyanActive;
  const lidColor = state === 'error' ? EYE_PALETTE.wireDim : EYE_PALETTE.wireBright;
  const motionAttr = reduced || state === 'paused' || state === 'error' ? 'static' : 'active';
  const openH = state === 'blink' ? 1.6 : 10.5;
  const topY = 18 - openH;
  const botY = 18 + openH;

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 36" width="38" height="28" data-eye-state="${state}" data-motion="${motionAttr}" aria-hidden="true" focusable="false">`,
    `<g class="eye-lid-anim">`,
    `<path d="M3 18 Q24 ${topY.toFixed(1)} 45 18 Q24 ${botY.toFixed(1)} 3 18 Z" fill="none" stroke="${lidColor}" stroke-width="1.35" />`,
    `<circle cx="${(24 + gx).toFixed(1)}" cy="${(18 + gy).toFixed(1)}" r="5.2" fill="none" stroke="${irisColor}" stroke-width="1.4" />`,
    `<circle cx="${(24 + gx).toFixed(1)}" cy="${(18 + gy).toFixed(1)}" r="1.9" fill="${state === 'error' ? EYE_PALETTE.wireDim : irisColor}" />`,
    `</g>`,
    `</svg>`,
  ].join('');
}

export class EyeSvgController {
  private readonly container: HTMLElement;
  private state: EyeEmblemState;
  private gazeX = 0;
  private gazeY = 0;
  private reducedMotion: boolean;
  private readonly compact: boolean;

  constructor(container: HTMLElement, options?: EyeEmblemOptions & { readonly compact?: boolean }) {
    this.container = container;
    this.state = options?.state ?? 'idle';
    this.reducedMotion = options?.reducedMotion ?? false;
    this.compact = Boolean(options?.compact);
    this.render();
  }

  update(next: Partial<EyeEmblemOptions>): void {
    if (next.state !== undefined) this.state = next.state;
    if (next.gazeX !== undefined) this.gazeX = next.gazeX;
    if (next.gazeY !== undefined) this.gazeY = next.gazeY;
    if (next.reducedMotion !== undefined) this.reducedMotion = next.reducedMotion;
    this.render();
  }

  render(): void {
    const opts = {
      state: this.state,
      gazeX: this.gazeX,
      gazeY: this.gazeY,
      reducedMotion: this.reducedMotion,
    };
    this.container.innerHTML = this.compact ? buildEyeReticleMarkup(opts) : buildEyeSvgMarkup(opts);
  }

  dispose(): void {
    this.container.innerHTML = '';
  }
}

/**
 * Full-screen SVG almond eyelid aperture mask (`0` = closed seam, `1` = open vignette).
 * Renders the boot-state pure #000000 closed eyelid + hairline #00E5FF cyan seam,
 * then parts smoothly via spring path-morph to reveal the 3D WebGL2 neural field while
 * leaving a subtle peripheral eye outline framing the viewport.
 */
export function buildApertureMaskPaths(openAmount: number): {
  readonly topY: number;
  readonly botY: number;
  readonly vignetteOpacity: number;
  readonly seamOpacity: number;
  readonly cutoutPath: string;
  readonly rimPath: string;
} {
  const o = Math.max(0, Math.min(1, openAmount));
  // Closed seam rests cleanly at y=500; open expands far past viewport corners with smooth almond curve.
  const openHalf = o * 1400;
  const topY = 500 - openHalf;
  const botY = 500 + openHalf;
  // Horizontal almond spanning viewBox [0..1000, 0..1000]
  const lx = -60;
  const rx = 1060;
  const cutoutPath = [
    `M-100 -100 H1100 V1100 H-100 Z`,
    `M${lx} 500 Q500 ${topY.toFixed(1)} ${rx} 500 Q500 ${botY.toFixed(1)} ${lx} 500 Z`,
  ].join(' ');
  const rimHalf = 22 + o * 410;
  const rimPath = `M-20 500 Q500 ${(500 - rimHalf).toFixed(1)} 1020 500 Q500 ${(500 + rimHalf).toFixed(1)} -20 500 Z`;
  const seamOpacity = Math.max(0, 1 - o * 2.4);
  const vignetteOpacity = 0.06 + o * 0.14;
  return { topY, botY, vignetteOpacity, seamOpacity, cutoutPath, rimPath };
}

export class EyeApertureController {
  private readonly svg: SVGSVGElement;
  private readonly maskPath: SVGPathElement;
  private readonly rimPath: SVGPathElement;
  private readonly seamLine: SVGLineElement;
  private readonly seamGlow: SVGLineElement;
  private openAmount = 0;

  constructor(host: HTMLElement, initialOpen = 0) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 1000 1000');
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('class', 'eye-aperture-svg');
    svg.setAttribute('aria-hidden', 'true');

    const maskPath = document.createElementNS(ns, 'path');
    maskPath.setAttribute('fill', EYE_PALETTE.void);
    maskPath.setAttribute('fill-rule', 'evenodd');

    const rimPath = document.createElementNS(ns, 'path');
    rimPath.setAttribute('fill', 'none');
    rimPath.setAttribute('stroke', 'rgba(229, 231, 235, 0.24)');
    rimPath.setAttribute('stroke-width', '1.4');
    rimPath.setAttribute('vector-effect', 'non-scaling-stroke');

    const seamGlow = document.createElementNS(ns, 'line');
    seamGlow.setAttribute('x1', '140');
    seamGlow.setAttribute('y1', '500');
    seamGlow.setAttribute('x2', '860');
    seamGlow.setAttribute('y2', '500');
    seamGlow.setAttribute('stroke', 'rgba(0, 229, 255, 0.28)');
    seamGlow.setAttribute('stroke-width', '5');
    seamGlow.setAttribute('stroke-linecap', 'round');
    seamGlow.setAttribute('vector-effect', 'non-scaling-stroke');

    const seamLine = document.createElementNS(ns, 'line');
    seamLine.setAttribute('x1', '90');
    seamLine.setAttribute('y1', '500');
    seamLine.setAttribute('x2', '910');
    seamLine.setAttribute('y2', '500');
    seamLine.setAttribute('stroke', EYE_PALETTE.cyanActive);
    seamLine.setAttribute('stroke-width', '1.35');
    seamLine.setAttribute('stroke-linecap', 'round');
    seamLine.setAttribute('vector-effect', 'non-scaling-stroke');

    svg.append(maskPath, rimPath, seamGlow, seamLine);
    host.appendChild(svg);

    this.svg = svg;
    this.maskPath = maskPath;
    this.rimPath = rimPath;
    this.seamLine = seamLine;
    this.seamGlow = seamGlow;
    this.setOpen(initialOpen);
  }

  get value(): number {
    return this.openAmount;
  }

  setOpen(openAmount: number): void {
    this.openAmount = Math.max(0, Math.min(1, openAmount));
    const p = buildApertureMaskPaths(this.openAmount);
    this.maskPath.setAttribute('d', p.cutoutPath);
    this.maskPath.setAttribute('opacity', String(Math.max(0, 1 - Math.max(0, this.openAmount - 0.35) * 1.9)));
    this.rimPath.setAttribute('d', p.rimPath);
    this.rimPath.setAttribute('opacity', String(p.vignetteOpacity));
    this.seamLine.setAttribute('opacity', String(p.seamOpacity));
    this.seamGlow.setAttribute('opacity', String(p.seamOpacity * 0.75));
    this.svg.dataset['open'] = this.openAmount >= 0.9 ? 'true' : 'false';
  }

  dispose(): void {
    this.svg.remove();
  }
}
