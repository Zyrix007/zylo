/**
 * Phase 1.8 Darkroom Instrument optical calibration accents (replaces noisy white squiggle overlays).
 * - Preserves exported helper signatures and DOM classes for coverage & engine parity.
 * - Zero strokes cross headings, tabs, buttons, or prose.
 * - Warm tungsten (#E5A94C) rangefinder pinpoints only where signifying active orientation.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string>,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, v);
  }
  return el;
}

export function triggerVineTransmit(target: HTMLElement | null, durationMs = 420): void {
  if (!target) return;
  target.classList.add('is-transmitting');
  globalThis.setTimeout(() => {
    target.classList.remove('is-transmitting');
  }, durationMs);
}

/**
 * Quiet perimeter hairline datum beneath sheet contents (zero center-text clutter).
 */
export function buildVineUnderLayer(_uid: string): SVGSVGElement {
  const svg = svgEl('svg', {
    class: 'eye-vine-under vine-3d-under',
    viewBox: '0 0 390 844',
    fill: 'none',
    preserveAspectRatio: 'none',
    'aria-hidden': 'true',
  });
  svg.append(
    svgEl('line', { x1: '0', y1: '1', x2: '390', y2: '1', stroke: 'rgba(255,255,255,0.08)', 'stroke-width': '1' }),
    svgEl('line', { x1: '16', y1: '1', x2: '16', y2: '12', stroke: 'rgba(242,239,233,0.12)', 'stroke-width': '1' }),
    svgEl('line', { x1: '374', y1: '1', x2: '374', y2: '12', stroke: 'rgba(242,239,233,0.12)', 'stroke-width': '1' }),
  );
  return svg;
}

/**
 * Restrained top-bezel tungsten calibration tick on sheets (clears headers and [ K ]).
 */
export function buildVineOverLayer(_uid: string, overgrown = false): SVGSVGElement {
  const svg = svgEl('svg', {
    class: `eye-vine-over vine-3d-over${overgrown ? ' is-overgrown' : ''}`,
    viewBox: '0 0 390 16',
    fill: 'none',
    'aria-hidden': 'true',
  });
  svg.append(
    svgEl('line', {
      x1: '176',
      y1: '2',
      x2: '214',
      y2: '2',
      stroke: overgrown ? 'rgba(229,169,76,0.55)' : 'rgba(242,239,233,0.20)',
      'stroke-width': '1',
      'stroke-linecap': 'round',
    }),
  );
  if (overgrown) {
    svg.appendChild(
      svgEl('circle', { cx: '195', cy: '2', r: '1.6', fill: '#E5A94C' }),
    );
  }
  return svg;
}

/**
 * Minimal subtle right-edge register mark inside grouped cards.
 */
export function buildSectionGutterVines(_uid: string): SVGSVGElement {
  const svg = svgEl('svg', {
    class: 'eye-section-vines',
    viewBox: '0 0 342 120',
    fill: 'none',
    preserveAspectRatio: 'none',
    'aria-hidden': 'true',
  });
  svg.append(
    svgEl('line', { x1: '341', y1: '16', x2: '341', y2: '104', stroke: 'rgba(242,239,233,0.04)', 'stroke-width': '1' }),
  );
  return svg;
}

/**
 * Precision optical-rangefinder corner brackets framing the Hub viewport (zero overlapping [ K ] or plaques).
 */
export function buildHubCornerVines(_uid: string): SVGSVGElement {
  const svg = svgEl('svg', {
    class: 'eye-hub-vines vine-3d-over',
    viewBox: '0 0 390 844',
    fill: 'none',
    preserveAspectRatio: 'none',
    'aria-hidden': 'true',
  });
  const ticks: ReadonlyArray<Record<string, string>> = [
    { d: 'M 18 112 L 18 96 L 34 96', stroke: 'rgba(242,239,233,0.12)', 'stroke-width': '1', 'stroke-linecap': 'square' },
    { d: 'M 372 112 L 372 96 L 356 96', stroke: 'rgba(242,239,233,0.12)', 'stroke-width': '1', 'stroke-linecap': 'square' },
    { d: 'M 18 764 L 18 780 L 34 780', stroke: 'rgba(242,239,233,0.12)', 'stroke-width': '1', 'stroke-linecap': 'square' },
    { d: 'M 372 764 L 372 780 L 356 780', stroke: 'rgba(242,239,233,0.12)', 'stroke-width': '1', 'stroke-linecap': 'square' },
  ];
  for (const attrs of ticks) svg.appendChild(svgEl('path', attrs));
  return svg;
}

/**
 * Calm monochrome concentric aperture rings breathing softly around a warm tungsten pinpoint during loading.
 */
export function buildBlackoutKnotsMarkup(): string {
  const rings = [64, 118, 178, 248];
  const makeLayer = (cls: string, strokeW: number, opacity: number): string =>
    `<svg class="${cls}" viewBox="0 0 390 844" fill="none" preserveAspectRatio="xMidYMid slice" aria-hidden="true">` +
    rings
      .map(
        (r) =>
          `<circle cx="195" cy="422" r="${r}" stroke="rgba(242,239,233,${opacity})" stroke-width="${strokeW}" />`,
      )
      .join('') +
    `</svg>`;
  return `${makeLayer('eye-blackout-layer pulse-wide-bloom', 1.4, 0.14)}${makeLayer('eye-blackout-layer pulse-soft-wire', 0.9, 0.28)}`;
}

/**
 * Minimal architectural monochrome plates for Worlds Discovery cards (zero external URLs).
 */
export function buildProceduralWorldCover(seed: number, variant: 'orbital' | 'archive' | 'spire' | 'vault'): string {
  const s = Math.abs(seed);
  const shift = (s % 5) * 10 - 20;
  let art = '';
  if (variant === 'orbital') {
    art =
      `<circle cx="150" cy="148" r="74" fill="none" stroke="rgba(242,239,233,0.18)" stroke-width="1"/>` +
      `<ellipse cx="150" cy="152" rx="112" ry="30" transform="rotate(${-16 + (s % 8)} 150 152)" fill="none" stroke="rgba(242,239,233,0.34)" stroke-width="1.2"/>` +
      `<circle cx="${150 + shift}" cy="144" r="3" fill="#e5a94c"/>`;
  } else if (variant === 'archive') {
    art =
      `<path d="M58 380 L58 148 Q150 56 242 148 L242 380" fill="none" stroke="rgba(242,239,233,0.24)" stroke-width="1.2"/>` +
      `<path d="M90 380 L90 172 Q150 108 210 172 L210 380" fill="none" stroke="rgba(164,171,182,0.20)" stroke-width="1"/>` +
      `<line x1="150" y1="90" x2="150" y2="330" stroke="rgba(242,239,233,0.12)" stroke-width="1"/>`;
  } else if (variant === 'spire') {
    art =
      `<polygon points="150,48 176,386 124,386" fill="rgba(242,239,233,0.03)" stroke="rgba(242,239,233,0.28)" stroke-width="1.1"/>` +
      `<line x1="150" y1="28" x2="150" y2="386" stroke="rgba(242,239,233,0.18)" stroke-width="0.9"/>` +
      `<circle cx="150" cy="132" r="22" fill="none" stroke="rgba(164,171,182,0.24)" stroke-width="1"/>` +
      `<circle cx="150" cy="132" r="2.6" fill="#e5a94c"/>`;
  } else {
    art =
      `<rect x="68" y="102" width="164" height="216" rx="18" fill="none" stroke="rgba(242,239,233,0.20)" stroke-width="1.1"/>` +
      `<rect x="98" y="136" width="104" height="148" rx="12" fill="none" stroke="rgba(164,171,182,0.22)" stroke-width="1"/>` +
      `<circle cx="150" cy="210" r="40" fill="none" stroke="rgba(242,239,233,0.26)" stroke-width="1.1"/>`;
  }
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 400">` +
    `<defs><radialGradient id="g" cx="50%" cy="32%" r="76%"><stop offset="0%" stop-color="#1d222b"/><stop offset="60%" stop-color="#101318"/><stop offset="100%" stop-color="#07080b"/></radialGradient></defs>` +
    `<rect width="300" height="400" fill="url(#g)"/>${art}` +
    `</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
