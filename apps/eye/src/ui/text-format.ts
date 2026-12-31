/**
 * Reading typography, fuzzy search + XSS-safe DOM highlight, Intl formatters,
 * and procedural blue-noise / IGN dither tile generator (`ac_8`, `ac_11`, `ac_12`, `ac_13`).
 * Zero runtime dependencies; zero innerHTML injection.
 */

/**
 * Converts straight prose punctuation to typographic curls/dashes/ellipsis.
 * Call ONLY on rendered display prose — never on composer input, raw canon, or JSON/code.
 */
export function smartPunctuation(input: string): string {
  if (!input) return input;
  return input
    .replace(/\.{3}/g, '…')
    .replace(/---/g, '—')
    .replace(/--/g, '–')
    .replace(/(^|[\s([{—–])"(?=\S)/g, '$1“')
    .replace(/"/g, '”')
    .replace(/(^|[\s([{—–])'(?=\S)/g, '$1‘')
    .replace(/'/g, '’');
}

export interface FuzzyMatch {
  readonly score: number;
  readonly indices: readonly number[];
}

/**
 * Clean-room subsequence fuzzy matcher with prefix, word-boundary, and adjacency bonuses.
 */
export function scoreFuzzy(rawQuery: string, candidate: string): FuzzyMatch | null {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return { score: 0, indices: [] };
  const c = candidate.toLowerCase();

  let qi = 0;
  let score = 0;
  let prevIdx = -2;
  const indices: number[] = [];

  for (let ci = 0; ci < c.length && qi < q.length; ci++) {
    if (c[ci] !== q[qi]) continue;
    indices.push(ci);
    let bonus = 1;
    if (ci === 0) bonus += 8;
    else if (/[\s/_-]/.test(c[ci - 1] ?? '')) bonus += 6;
    if (ci === prevIdx + 1) bonus += 5;
    if (qi === 0 && ci > 0) bonus -= Math.min(3, ci * 0.2);
    score += bonus;
    prevIdx = ci;
    qi += 1;
  }

  if (qi < q.length) return null;
  // Prefer tighter matches.
  const span = (indices[indices.length - 1] ?? 0) - (indices[0] ?? 0) + 1;
  score += Math.max(0, 6 - (span - q.length) * 0.35);
  return { score: Number(score.toFixed(2)), indices };
}

/**
 * Renders `text` inside `el` highlighting matched character indices with `<mark>` nodes.
 * Uses pure DOM TextNode construction (zero `innerHTML`).
 */
export function highlightFuzzyDom(el: HTMLElement, text: string, query: string): void {
  el.textContent = '';
  const match = query.trim() ? scoreFuzzy(query, text) : null;
  if (!match || match.indices.length === 0) {
    el.textContent = text;
    return;
  }
  const hitSet = new Set(match.indices);
  let buf = '';
  let inMark = false;

  const flush = (): void => {
    if (!buf) return;
    if (inMark) {
      const m = document.createElement('mark');
      m.className = 'eye-fuzzy-mark';
      m.textContent = buf;
      el.appendChild(m);
    } else {
      el.appendChild(document.createTextNode(buf));
    }
    buf = '';
  };

  for (let i = 0; i < text.length; i++) {
    const isHit = hitSet.has(i);
    if (isHit !== inMark) {
      flush();
      inMark = isHit;
    }
    buf += text[i] ?? '';
  }
  flush();
}

const REL_FMT = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
const NUM_FMT = new Intl.NumberFormat('en');

export function formatCount(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return NUM_FMT.format(Math.round(value));
}

export function formatRelativeTime(isoOrMs: string | number, nowMs = Date.now()): string {
  const ts = typeof isoOrMs === 'number' ? isoOrMs : Date.parse(isoOrMs);
  if (!Number.isFinite(ts)) return 'unknown';
  const diffSec = Math.round((ts - nowMs) / 1000);
  const absSec = Math.abs(diffSec);
  if (absSec < 45) return REL_FMT.format(diffSec, 'second');
  const diffMin = Math.round(diffSec / 60);
  if (Math.abs(diffMin) < 60) return REL_FMT.format(diffMin, 'minute');
  const diffHr = Math.round(diffMin / 60);
  if (Math.abs(diffHr) < 24) return REL_FMT.format(diffHr, 'hour');
  const diffDay = Math.round(diffHr / 24);
  if (Math.abs(diffDay) < 30) return REL_FMT.format(diffDay, 'day');
  const diffMonth = Math.round(diffDay / 30);
  return REL_FMT.format(diffMonth, 'month');
}

/**
 * Generates a 64x64 procedural blue-noise-style (R2 / IGN) monochrome dither PNG tile
 * to suppress dark-gradient banding on 8-bit AMOLED panels.
 */
export function buildBlueNoiseDataUrl(): string | null {
  if (typeof document === 'undefined') return null;
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const img = ctx.createImageData(size, size);
  const data = img.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // Interleaved gradient noise yields high-frequency blue-noise energy distribution.
      const ign = ((52.9829189 * ((0.06711056 * x + 0.00583715 * y) % 1)) % 1 + 1) % 1;
      const v = Math.max(0, Math.min(255, Math.round(ign * 255)));
      const idx = (y * size + x) * 4;
      data[idx] = v;
      data[idx + 1] = v;
      data[idx + 2] = v;
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  try {
    return `url("${canvas.toDataURL('image/png')}")`;
  } catch {
    return null;
  }
}

export function applyBlueNoiseDither(rootEl: HTMLElement): void {
  const tile = buildBlueNoiseDataUrl();
  if (tile) {
    rootEl.style.setProperty('--eye-dither-bg', tile);
  }
}
