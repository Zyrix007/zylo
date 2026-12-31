/**
 * Progressive Tier-2 SVG `<feDisplacementMap>` Liquid Glass refraction (`ac_2`).
 * - Base `.liquid-glass` ALWAYS keeps frosted `backdrop-filter: blur(...)` as baseline.
 * - Never gates via `CSS.supports()` (which falsely returns true in non-Chromium engines).
 * - Uses a pixel-read render probe + `ResizeObserver` sizing from `offsetWidth`/`offsetHeight`
 *   and `color-interpolation-filters="sRGB"`.
 * - Falls back honestly to `frosted_baseline` on WebKit, Firefox, software failures, or
 *   `prefers-reduced-transparency: reduce`.
 */

export type RefractionTier = 'tier2_displacement' | 'frosted_baseline';

export interface LiquidGlassHandle {
  readonly tier: RefractionTier;
  readonly reason: string;
  dispose(): void;
}

const FILTER_ID = 'eye-liquid-refract';
const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Generates a neutral RGB squircle edge displacement map (`128,128` = zero offset).
 * Clean-room superellipse normal math (`p = 4`).
 */
export function buildDisplacementCanvas(width: number, height: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const w = Math.max(32, Math.min(256, Math.round(width)));
  const h = Math.max(32, Math.min(256, Math.round(height)));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const img = ctx.createImageData(w, h);
  const d = img.data;
  for (let y = 0; y < h; y++) {
    const ny = (y / (h - 1)) * 2 - 1;
    for (let x = 0; x < w; x++) {
      const nx = (x / (w - 1)) * 2 - 1;
      const ax = Math.abs(nx);
      const ay = Math.abs(ny);
      const dist = Math.pow(Math.pow(ax, 4) + Math.pow(ay, 4), 0.25);
      // Only displace near the rounded squircle rim so interior typography stays crisp.
      const edge = Math.max(0, Math.min(1, (dist - 0.68) / 0.32));
      const strength = edge * edge * (1 - Math.max(0, (dist - 1.0) * 8));
      const len = Math.hypot(nx, ny) || 1;
      const dx = -(nx / len) * strength;
      const dy = -(ny / len) * strength;
      const idx = (y * w + x) * 4;
      d[idx] = Math.max(0, Math.min(255, Math.round(128 + dx * 110)));
      d[idx + 1] = Math.max(0, Math.min(255, Math.round(128 + dy * 110)));
      d[idx + 2] = 128;
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function prefersReducedTransparency(): boolean {
  if (typeof globalThis.matchMedia !== 'function') return false;
  try {
    return Boolean(globalThis.matchMedia('(prefers-reduced-transparency: reduce)').matches);
  } catch {
    return false;
  }
}

function isChromiumEngine(): boolean {
  const nav = globalThis.navigator as
    | (Navigator & { userAgentData?: { brands?: ReadonlyArray<{ brand: string }> } })
    | undefined;
  if (!nav) return false;
  const brands = nav.userAgentData?.brands;
  if (Array.isArray(brands) && brands.length > 0) {
    return brands.some((b) => /chromium|chrome|edge|opera|android webview/i.test(b.brand));
  }
  const ua = nav.userAgent ?? '';
  return /Chrome\/|CriOS\/|Edg\//i.test(ua) && !/Firefox\//i.test(ua);
}

/**
 * Pixel-read render probe verifying SVG `<feDisplacementMap>` actually shifts output pixels
 * without trusting `CSS.supports('backdrop-filter', 'url(#...)')`.
 */
async function runDisplacementRenderProbe(): Promise<boolean> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return false;
  try {
    const svgMarkup =
      `<svg xmlns="${SVG_NS}" width="32" height="32">` +
      `<defs><filter id="p" color-interpolation-filters="sRGB" x="0" y="0" width="100%" height="100%">` +
      `<feFlood flood-color="rgb(255,128,128)" result="disp"/>` +
      `<feDisplacementMap in="SourceGraphic" in2="disp" scale="20" xChannelSelector="R" yChannelSelector="G"/>` +
      `</filter></defs>` +
      `<rect x="0" y="0" width="32" height="32" fill="rgb(0,0,0)"/>` +
      `<g filter="url(#p)"><rect x="18" y="0" width="14" height="32" fill="rgb(255,255,255)"/></g>` +
      `</svg>`;
    const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMarkup)}`;
    const img = new Image();
    const loaded = await new Promise<boolean>((resolve) => {
      img.onload = () => resolve(true);
      img.onerror = () => resolve(false);
      img.src = url;
    });
    if (!loaded) return false;
    const c = document.createElement('canvas');
    c.width = 32;
    c.height = 32;
    const ctx = c.getContext('2d');
    if (!ctx) return false;
    ctx.drawImage(img, 0, 0);
    // Without displacement, pixel x=14 is black (rect starts at x=18).
    // With +127 red channel displacement at scale=20, x=14 should sample bright white.
    const px = ctx.getImageData(14, 16, 1, 1).data;
    return (px[0] ?? 0) > 160;
  } catch {
    return false;
  }
}

export function initLiquidGlassRefraction(
  rootEl: HTMLElement,
  opts?: { readonly onTierResolved?: (tier: RefractionTier, reason: string) => void },
): LiquidGlassHandle {
  let activeTier: RefractionTier = 'frosted_baseline';
  let activeReason = 'probing';
  let disposed = false;
  let svgEl: SVGSVGElement | null = null;
  let ro: ResizeObserver | null = null;
  let resizeTimer: number | null = null;

  const setTier = (tier: RefractionTier, reason: string): void => {
    activeTier = tier;
    activeReason = reason;
    rootEl.dataset['refractionTier'] = tier;
    rootEl.classList.toggle('has-refraction-tier2', tier === 'tier2_displacement');
    opts?.onTierResolved?.(tier, reason);
  };

  const ensureFilter = (w: number, h: number): void => {
    const mapCanvas = buildDisplacementCanvas(w * 0.25, h * 0.25);
    if (!mapCanvas) return;
    const dataUrl = mapCanvas.toDataURL('image/png');

    if (!svgEl) {
      svgEl = document.createElementNS(SVG_NS, 'svg');
      svgEl.setAttribute('id', 'eye-refraction-defs');
      svgEl.setAttribute('width', '0');
      svgEl.setAttribute('height', '0');
      svgEl.setAttribute('aria-hidden', 'true');
      svgEl.style.position = 'absolute';
      svgEl.style.pointerEvents = 'none';

      const defs = document.createElementNS(SVG_NS, 'defs');
      const filter = document.createElementNS(SVG_NS, 'filter');
      filter.setAttribute('id', FILTER_ID);
      filter.setAttribute('color-interpolation-filters', 'sRGB');
      filter.setAttribute('x', '0%');
      filter.setAttribute('y', '0%');
      filter.setAttribute('width', '100%');
      filter.setAttribute('height', '100%');

      const feImg = document.createElementNS(SVG_NS, 'feImage');
      feImg.setAttribute('id', `${FILTER_ID}-map`);
      feImg.setAttribute('preserveAspectRatio', 'none');
      feImg.setAttribute('result', 'dispMap');

      const feDisp = document.createElementNS(SVG_NS, 'feDisplacementMap');
      feDisp.setAttribute('in', 'SourceGraphic');
      feDisp.setAttribute('in2', 'dispMap');
      feDisp.setAttribute('scale', '10');
      feDisp.setAttribute('xChannelSelector', 'R');
      feDisp.setAttribute('yChannelSelector', 'G');

      filter.append(feImg, feDisp);
      defs.appendChild(filter);
      svgEl.appendChild(defs);
      rootEl.appendChild(svgEl);
    }

    const imgNode = svgEl.querySelector(`#${FILTER_ID}-map`);
    if (imgNode) {
      imgNode.setAttribute('href', dataUrl);
      imgNode.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', dataUrl);
    }
  };

  if (prefersReducedTransparency()) {
    setTier('frosted_baseline', 'reduced_transparency');
  } else if (!isChromiumEngine()) {
    setTier('frosted_baseline', 'non_chromium_backdrop_url_limit');
  } else {
    void runDisplacementRenderProbe().then((ok) => {
      if (disposed) return;
      if (!ok) {
        setTier('frosted_baseline', 'svg_displacement_probe_failed');
        return;
      }
      const w = rootEl.offsetWidth || 390;
      const h = rootEl.offsetHeight || 844;
      ensureFilter(w, h);
      setTier('tier2_displacement', 'render_probe_passed');

      if (typeof ResizeObserver === 'function') {
        ro = new ResizeObserver(() => {
          if (resizeTimer !== null) globalThis.clearTimeout(resizeTimer);
          resizeTimer = globalThis.setTimeout(() => {
            if (!disposed) ensureFilter(rootEl.offsetWidth || 390, rootEl.offsetHeight || 844);
          }, 160);
        });
        ro.observe(rootEl);
      }
    });
  }

  return {
    get tier(): RefractionTier {
      return activeTier;
    },
    get reason(): string {
      return activeReason;
    },
    dispose(): void {
      disposed = true;
      if (resizeTimer !== null) globalThis.clearTimeout(resizeTimer);
      ro?.disconnect();
      svgEl?.remove();
      svgEl = null;
      rootEl.classList.remove('has-refraction-tier2');
    },
  };
}
