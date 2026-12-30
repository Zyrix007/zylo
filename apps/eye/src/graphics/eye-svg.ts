/**
 * Minimalist animatable SVG neural-network eyes emblem.
 * Strict palette: void black, white/gray structure, cyan (#00E5FF) active iris accent only.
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

export class EyeSvgController {
  private readonly container: HTMLElement;
  private state: EyeEmblemState;
  private gazeX = 0;
  private gazeY = 0;
  private reducedMotion: boolean;

  constructor(container: HTMLElement, options?: EyeEmblemOptions) {
    this.container = container;
    this.state = options?.state ?? 'idle';
    this.reducedMotion = options?.reducedMotion ?? false;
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
    this.container.innerHTML = buildEyeSvgMarkup({
      state: this.state,
      gazeX: this.gazeX,
      gazeY: this.gazeY,
      reducedMotion: this.reducedMotion,
    });
  }

  dispose(): void {
    this.container.innerHTML = '';
  }
}
