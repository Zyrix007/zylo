/**
 * Reusable 3D braided neural tendril overlays (`vine-3d-under` / `vine-3d-over`),
 * `.is-transmitting` pulse boost, dual-layer Blackout Loading Pulse SVG knots,
 * and lightweight procedural monochrome cover art for Worlds cards (zero external URLs).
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

/**
 * Triggers the `.is-transmitting` glow boost on a sheet or root container.
 */
export function triggerVineTransmit(target: HTMLElement | null, durationMs = 420): void {
  if (!target) return;
  target.classList.add('is-transmitting');
  globalThis.setTimeout(() => {
    target.classList.remove('is-transmitting');
  }, durationMs);
}

/**
 * Builds under-layer blurry out-of-focus white neural bundles running beneath Liquid Glass rows.
 */
export function buildVineUnderLayer(uid: string): SVGSVGElement {
  const svg = svgEl('svg', {
    class: 'eye-vine-under vine-3d-under',
    viewBox: '0 0 390 844',
    fill: 'none',
    preserveAspectRatio: 'none',
    'aria-hidden': 'true',
  });
  const defs = svgEl('defs', {});
  const filter = svgEl('filter', {
    id: `vu-${uid}`,
    filterUnits: 'userSpaceOnUse',
    x: '-60',
    y: '-60',
    width: '510',
    height: '964',
  });
  filter.append(svgEl('feGaussianBlur', { stdDeviation: '5', result: 'blur' }));
  const merge = svgEl('feMerge', {});
  merge.append(svgEl('feMergeNode', { in: 'blur' }), svgEl('feMergeNode', { in: 'SourceGraphic' }));
  filter.appendChild(merge);
  defs.appendChild(filter);
  svg.appendChild(defs);

  const paths: ReadonlyArray<Record<string, string>> = [
    { d: 'M -8 104 C 86 154, 188 86, 286 132 C 334 154, 368 122, 400 106', stroke: 'rgba(255,255,255,0.20)', 'stroke-width': '2.4', filter: `url(#vu-${uid})` },
    { d: 'M -4 134 C 92 98, 176 156, 278 114 C 328 94, 364 134, 396 144', stroke: 'rgba(255,255,255,0.14)', 'stroke-width': '1.6' },
    { d: 'M -10 218 C 94 268, 224 282, 238 378 C 250 462, 114 516, 172 624 C 216 706, 336 742, 402 812', stroke: 'rgba(255,255,255,0.18)', 'stroke-width': '2.4', filter: `url(#vu-${uid})` },
    { d: 'M 402 186 C 304 236, 198 298, 162 396 C 128 488, 258 544, 178 656 C 118 740, 42 784, -14 836', stroke: 'rgba(255,255,255,0.14)', 'stroke-width': '1.6' },
  ];
  for (const attrs of paths) svg.appendChild(svgEl('path', attrs));
  return svg;
}

/**
 * Builds over-layer braided 3D white neural tendrils gripping top rim & outer sheet corners.
 * `overgrown = true` adds thicker multi-strand corner wrapping for SETTINGS.
 */
export function buildVineOverLayer(uid: string, overgrown = false): SVGSVGElement {
  const svg = svgEl('svg', {
    class: `eye-vine-over vine-3d-over${overgrown ? ' is-overgrown' : ''}`,
    viewBox: '0 0 390 156',
    fill: 'none',
    'aria-hidden': 'true',
  });
  const defs = svgEl('defs', {});
  const glow = svgEl('filter', {
    id: `vo-${uid}`,
    filterUnits: 'userSpaceOnUse',
    x: '-40',
    y: '-40',
    width: '470',
    height: '236',
  });
  glow.append(
    svgEl('feGaussianBlur', { stdDeviation: '4.4', result: 'wideBlur' }),
    svgEl('feGaussianBlur', { stdDeviation: '1.4', result: 'softCore' }),
  );
  const merge = svgEl('feMerge', {});
  merge.append(
    svgEl('feMergeNode', { in: 'wideBlur' }),
    svgEl('feMergeNode', { in: 'softCore' }),
    svgEl('feMergeNode', { in: 'SourceGraphic' }),
  );
  glow.appendChild(merge);

  const soft = svgEl('filter', {
    id: `vs-${uid}`,
    filterUnits: 'userSpaceOnUse',
    x: '-40',
    y: '-40',
    width: '470',
    height: '236',
  });
  soft.appendChild(svgEl('feGaussianBlur', { stdDeviation: '2.8' }));
  defs.append(glow, soft);
  svg.appendChild(defs);

  const wScale = overgrown ? 1.45 : 1.0;
  const basePaths: ReadonlyArray<Record<string, string>> = [
    { d: 'M 32 0 C 48 28, 138 32, 234 24 C 298 18, 348 12, 382 52', stroke: 'rgba(255,255,255,0.22)', 'stroke-width': (5.2 * wScale).toFixed(1), 'stroke-linecap': 'round', filter: `url(#vs-${uid})` },
    { d: 'M 348 0 C 322 24, 272 30, 234 24 C 186 18, 96 14, 8 60', stroke: 'rgba(255,255,255,0.16)', 'stroke-width': (4.4 * wScale).toFixed(1), 'stroke-linecap': 'round', filter: `url(#vs-${uid})` },
    { d: 'M 32 0 C 48 28, 138 32, 234 24 C 298 18, 348 12, 382 52', stroke: 'rgba(255,255,255,0.78)', 'stroke-width': (1.45 * wScale).toFixed(2), filter: `url(#vo-${uid})` },
    { d: 'M 140 0 C 170 22, 210 26, 248 16 C 276 9, 294 4, 314 0', stroke: 'rgba(255,255,255,0.62)', 'stroke-width': (1.2 * wScale).toFixed(2), filter: `url(#vo-${uid})` },
    { d: 'M 12 72 C 4 46, 16 20, 48 12', stroke: 'rgba(255,255,255,0.54)', 'stroke-width': (1.2 * wScale).toFixed(2), filter: `url(#vs-${uid})` },
    // Pinpoint whisper cyan transmission segment
    { d: 'M 212 25 C 236 23, 260 18, 282 14', stroke: 'rgba(0,229,255,0.62)', 'stroke-width': '1.35', filter: `url(#vo-${uid})` },
    // Animated traveling white pulse packet
    { d: 'M 32 0 C 48 28, 138 32, 234 24 C 298 18, 348 12, 382 52', stroke: 'rgba(255,255,255,0.92)', 'stroke-width': '2.0', 'stroke-linecap': 'round', class: 'vine-pulse', filter: `url(#vo-${uid})` },
  ];
  for (const attrs of basePaths) svg.appendChild(svgEl('path', attrs));

  if (overgrown) {
    // Extra thick braided outer corner tendrils framing SETTINGS without covering center text
    const extra: ReadonlyArray<Record<string, string>> = [
      { d: 'M -6 112 C 18 76, 10 38, 66 10 C 92 -2, 118 2, 138 14', stroke: 'rgba(255,255,255,0.58)', 'stroke-width': '2.2', 'stroke-linecap': 'round', filter: `url(#vo-${uid})` },
      { d: 'M 396 122 C 370 84, 378 46, 326 16 C 304 4, 280 6, 260 18', stroke: 'rgba(255,255,255,0.54)', 'stroke-width': '2.1', 'stroke-linecap': 'round', filter: `url(#vo-${uid})` },
      { d: 'M -4 92 C 26 68, 22 44, 58 24', stroke: 'rgba(156,163,175,0.52)', 'stroke-width': '2.8', 'stroke-linecap': 'round', filter: `url(#vs-${uid})` },
      { d: 'M 394 98 C 366 72, 372 48, 336 28', stroke: 'rgba(156,163,175,0.5)', 'stroke-width': '2.6', 'stroke-linecap': 'round', filter: `url(#vs-${uid})` },
      { d: 'M 396 122 C 370 84, 378 46, 326 16', stroke: 'rgba(0,229,255,0.55)', 'stroke-width': '1.6', 'stroke-linecap': 'round', class: 'vine-pulse-slow', filter: `url(#vo-${uid})` },
    ];
    for (const attrs of extra) svg.appendChild(svgEl('path', attrs));
  }

  // Synaptic junction rings
  svg.append(
    svgEl('circle', { cx: '234', cy: '24', r: '3.2', fill: '#000000', stroke: 'rgba(0,229,255,0.82)', 'stroke-width': '1.2' }),
    svgEl('circle', { cx: '234', cy: '24', r: '1.3', fill: '#00E5FF' }),
    svgEl('circle', { cx: '380', cy: '50', r: '2.6', fill: '#000000', stroke: 'rgba(255,255,255,0.82)', 'stroke-width': '1.05' }),
  );
  return svg;
}

/**
 * Builds subtle intra-section right-gutter neural connectors for grouped Apple Liquid Glass rows.
 * Curves sweep cleanly off the top/bottom borders so ends never terminate mid-text.
 */
export function buildSectionGutterVines(uid: string): SVGSVGElement {
  const svg = svgEl('svg', {
    class: 'eye-section-vines',
    viewBox: '0 0 342 120',
    fill: 'none',
    preserveAspectRatio: 'none',
    'aria-hidden': 'true',
  });
  const paths: ReadonlyArray<Record<string, string>> = [
    { d: 'M 304 -6 C 324 28, 336 62, 316 126', stroke: 'rgba(255,255,255,0.20)', 'stroke-width': '1.4', 'stroke-linecap': 'round' },
    { d: 'M 332 -6 C 306 34, 298 76, 338 126', stroke: 'rgba(156,163,175,0.16)', 'stroke-width': '1.1', 'stroke-linecap': 'round' },
    { d: 'M 304 -6 C 324 28, 336 62, 316 126', stroke: 'rgba(255,255,255,0.56)', 'stroke-width': '1.4', 'stroke-linecap': 'round', class: 'vine-pulse', id: `sg-${uid}` },
  ];
  for (const attrs of paths) svg.appendChild(svgEl('path', attrs));
  return svg;
}

/**
 * Builds GPU-independent full-bleed braided corner tendrils for the Hub Front Menu.
 * Uses userSpaceOnUse filter bounds so Android Chrome never clips vertical/horizontal glowing strokes.
 */
export function buildHubCornerVines(uid: string): SVGSVGElement {
  const svg = svgEl('svg', {
    class: 'eye-hub-vines vine-3d-over',
    viewBox: '0 0 390 844',
    fill: 'none',
    preserveAspectRatio: 'none',
    'aria-hidden': 'true',
  });
  const defs = svgEl('defs', {});
  const glow = svgEl('filter', {
    id: `hv-${uid}`,
    filterUnits: 'userSpaceOnUse',
    x: '-80',
    y: '-80',
    width: '550',
    height: '1004',
  });
  glow.append(
    svgEl('feGaussianBlur', { stdDeviation: '4.6', result: 'w' }),
    svgEl('feGaussianBlur', { stdDeviation: '1.5', result: 'c' }),
  );
  const merge = svgEl('feMerge', {});
  merge.append(
    svgEl('feMergeNode', { in: 'w' }),
    svgEl('feMergeNode', { in: 'c' }),
    svgEl('feMergeNode', { in: 'SourceGraphic' }),
  );
  glow.appendChild(merge);
  const soft = svgEl('filter', {
    id: `hs-${uid}`,
    filterUnits: 'userSpaceOnUse',
    x: '-80',
    y: '-80',
    width: '550',
    height: '1004',
  });
  soft.appendChild(svgEl('feGaussianBlur', { stdDeviation: '3.2' }));
  defs.append(glow, soft);
  svg.appendChild(defs);

  const strands: ReadonlyArray<Record<string, string>> = [
    // Far sweeping shadow braids overflowing all 4 viewport edges
    { d: 'M -40 120 C 74 166, 118 42, 240 88 C 322 118, 366 64, 430 112', stroke: 'rgba(156,163,175,0.22)', 'stroke-width': '5.8', 'stroke-linecap': 'round', filter: `url(#hs-${uid})` },
    { d: 'M -36 420 C 32 340, 12 216, 108 164 C 194 118, 286 242, 434 224', stroke: 'rgba(156,163,175,0.18)', 'stroke-width': '5.0', 'stroke-linecap': 'round', filter: `url(#hs-${uid})` },
    { d: 'M -44 690 C 64 602, 112 728, 224 676 C 314 634, 344 510, 436 538', stroke: 'rgba(156,163,175,0.20)', 'stroke-width': '5.4', 'stroke-linecap': 'round', filter: `url(#hs-${uid})` },
    // Top-left & top-right organic braided corner cables
    { d: 'M -24 196 C 28 154, 46 82, 134 52 C 188 34, 212 -10, 232 -32', stroke: 'rgba(255,255,255,0.52)', 'stroke-width': '1.6', 'stroke-linecap': 'round', filter: `url(#hv-${uid})` },
    { d: 'M -18 172 C 42 132, 62 102, 118 76 C 174 50, 236 62, 278 -28', stroke: 'rgba(255,255,255,0.28)', 'stroke-width': '2.8', 'stroke-linecap': 'round', filter: `url(#hs-${uid})` },
    { d: 'M 418 168 C 356 144, 326 96, 298 34 C 282 -2, 296 -20, 314 -36', stroke: 'rgba(255,255,255,0.48)', 'stroke-width': '1.5', 'stroke-linecap': 'round', filter: `url(#hv-${uid})` },
    { d: 'M 422 256 C 362 288, 356 368, 424 446', stroke: 'rgba(255,255,255,0.42)', 'stroke-width': '1.4', 'stroke-linecap': 'round', filter: `url(#hv-${uid})` },
    // Lower-left & lower-right asymmetric coiled tendrils framing MEMORY / MODELS / SETTINGS
    { d: 'M -28 564 C 24 536, 48 456, -12 372', stroke: 'rgba(255,255,255,0.42)', 'stroke-width': '1.35', 'stroke-linecap': 'round', filter: `url(#hv-${uid})` },
    { d: 'M -24 662 C 38 696, 86 734, 140 818 C 154 840, 152 862, 148 880', stroke: 'rgba(255,255,255,0.50)', 'stroke-width': '1.6', 'stroke-linecap': 'round', filter: `url(#hv-${uid})` },
    { d: 'M 416 616 C 368 656, 350 718, 286 776 C 248 810, 240 842, 244 878', stroke: 'rgba(255,255,255,0.46)', 'stroke-width': '1.5', 'stroke-linecap': 'round', filter: `url(#hv-${uid})` },
    { d: 'M 418 708 C 344 740, 314 786, 266 868', stroke: 'rgba(156,163,175,0.28)', 'stroke-width': '2.6', 'stroke-linecap': 'round', filter: `url(#hs-${uid})` },
    // Animated traveling white pulse packets + whisper cyan accents
    { d: 'M -24 196 C 28 154, 46 82, 134 52 C 188 34, 212 -10, 232 -32', stroke: 'rgba(255,255,255,0.88)', 'stroke-width': '1.9', 'stroke-linecap': 'round', class: 'vine-pulse', filter: `url(#hv-${uid})` },
    { d: 'M 416 616 C 368 656, 350 718, 286 776 C 248 810, 240 842, 244 878', stroke: 'rgba(0,229,255,0.56)', 'stroke-width': '1.4', 'stroke-linecap': 'round', class: 'vine-pulse-slow', filter: `url(#hv-${uid})` },
    // Pinpoint synaptic nodes on outer braid intersections
    { d: 'M 116 60 L 116 60', stroke: 'rgba(0,229,255,0.0)' },
  ];
  for (const attrs of strands) svg.appendChild(svgEl('path', attrs));
  svg.append(
    svgEl('circle', { cx: '116', cy: '60', r: '3.0', fill: '#000000', stroke: 'rgba(0,229,255,0.78)', 'stroke-width': '1.1' }),
    svgEl('circle', { cx: '116', cy: '60', r: '1.2', fill: '#00E5FF' }),
    svgEl('circle', { cx: '302', cy: '760', r: '2.8', fill: '#000000', stroke: 'rgba(255,255,255,0.74)', 'stroke-width': '1.0' }),
    svgEl('circle', { cx: '34', cy: '642', r: '2.6', fill: '#000000', stroke: 'rgba(255,255,255,0.68)', 'stroke-width': '1.0' }),
  );
  return svg;
}

/**
 * Builds the dual-layer out-of-focus white knotted SVG backdrop for the Blackout Loading Pulse.
 * Pure vector, zero external URLs, breathes smoothly around a single center #00E5FF pinpoint.
 */
export function buildBlackoutKnotsMarkup(): string {
  const knots = [
    'M -40 160 C 90 290, 260 120, 430 280',
    'M -30 420 C 120 310, 260 540, 430 390',
    'M -40 690 C 140 560, 250 720, 430 610',
    'M 60 -20 C 140 240, 270 320, 140 540 C 80 640, 210 760, 190 880',
    'M 340 -20 C 230 210, 120 390, 270 590 C 330 670, 260 770, 310 880',
    'M -20 310 C 160 440, 240 420, 420 510',
  ];
  const makeLayer = (cls: string, strokeW: number, opacity: number): string =>
    `<svg class="${cls}" viewBox="0 0 390 844" fill="none" preserveAspectRatio="xMidYMid slice" aria-hidden="true">` +
    knots.map((d) => `<path d="${d}" stroke="rgba(255,255,255,${opacity})" stroke-width="${strokeW}" stroke-linecap="round" />`).join('') +
    `</svg>`;
  return `${makeLayer('eye-blackout-layer pulse-wide-bloom', 10, 0.24)}${makeLayer('eye-blackout-layer pulse-soft-wire', 3.4, 0.56)}`;
}

/**
 * Generates lightweight monochrome architectural cover art as an inline SVG data URI
 * for Worlds Discovery cards (zero external network URLs, zero base64 bloat).
 */
export function buildProceduralWorldCover(seed: number, variant: 'orbital' | 'archive' | 'spire' | 'vault'): string {
  const s = Math.abs(seed);
  const shift = (s % 5) * 14 - 28;
  let art = '';
  if (variant === 'orbital') {
    art =
      `<circle cx="150" cy="148" r="78" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="1.2"/>` +
      `<ellipse cx="150" cy="152" rx="118" ry="34" transform="rotate(${-18 + (s % 10)} 150 152)" fill="none" stroke="rgba(255,255,255,0.44)" stroke-width="1.4"/>` +
      `<ellipse cx="150" cy="152" rx="134" ry="44" transform="rotate(${-18 + (s % 10)} 150 152)" fill="none" stroke="rgba(156,163,175,0.22)" stroke-width="0.9"/>` +
      `<circle cx="${150 + shift}" cy="144" r="3.2" fill="#00e5ff"/>`;
  } else if (variant === 'archive') {
    art =
      `<path d="M52 380 L52 140 Q150 40 248 140 L248 380" fill="none" stroke="rgba(255,255,255,0.28)" stroke-width="1.4"/>` +
      `<path d="M84 380 L84 166 Q150 96 216 166 L216 380" fill="none" stroke="rgba(156,163,175,0.26)" stroke-width="1.1"/>` +
      `<path d="M116 380 L116 196 Q150 152 184 196 L184 380" fill="none" stroke="rgba(255,255,255,0.18)" stroke-width="1.0"/>` +
      `<line x1="150" y1="84" x2="150" y2="330" stroke="rgba(255,255,255,0.16)" stroke-width="1"/>`;
  } else if (variant === 'spire') {
    art =
      `<polygon points="150,42 178,390 122,390" fill="rgba(255,255,255,0.04)" stroke="rgba(255,255,255,0.34)" stroke-width="1.2"/>` +
      `<line x1="150" y1="24" x2="150" y2="390" stroke="rgba(255,255,255,0.25)" stroke-width="0.9"/>` +
      `<circle cx="150" cy="128" r="24" fill="none" stroke="rgba(156,163,175,0.28)" stroke-width="1"/>` +
      `<circle cx="150" cy="128" r="2.6" fill="#00e5ff"/>`;
  } else {
    art =
      `<rect x="64" y="96" width="172" height="224" rx="22" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="1.2"/>` +
      `<rect x="92" y="128" width="116" height="160" rx="14" fill="none" stroke="rgba(156,163,175,0.26)" stroke-width="1.1"/>` +
      `<line x1="30" y1="208" x2="270" y2="208" stroke="rgba(255,255,255,0.14)" stroke-width="1"/>` +
      `<circle cx="150" cy="208" r="46" fill="none" stroke="rgba(255,255,255,0.32)" stroke-width="1.3"/>`;
  }
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 400">` +
    `<defs><radialGradient id="g" cx="50%" cy="38%" r="72%"><stop offset="0%" stop-color="#1e2633"/><stop offset="62%" stop-color="#0b0e14"/><stop offset="100%" stop-color="#000000"/></radialGradient></defs>` +
    `<rect width="300" height="400" fill="url(#g)"/>${art}` +
    `<path d="M-10 ${120 + (s % 40)} C90 ${180 - (s % 30)}, 210 ${100 + (s % 40)}, 310 ${190 + (s % 25)}" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="1.2"/>` +
    `</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
