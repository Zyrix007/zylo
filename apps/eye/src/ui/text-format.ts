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

let cachedDitherUrl: string | null | undefined;

/**
 * Generates a lightweight 32x32 procedural blue-noise-style (R2 / IGN) monochrome dither PNG tile
 * to suppress dark-gradient banding on 8-bit AMOLED panels.
 */
export function buildBlueNoiseDataUrl(): string | null {
  if (typeof document === 'undefined') return null;
  if (cachedDitherUrl !== undefined) return cachedDitherUrl;
  const size = 32;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    cachedDitherUrl = null;
    return null;
  }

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
    cachedDitherUrl = `url("${canvas.toDataURL('image/png')}")`;
  } catch {
    cachedDitherUrl = null;
  }
  return cachedDitherUrl;
}

/**
 * Schedules the blue-noise dither PNG generation off the cold-boot critical path.
 */
export function applyBlueNoiseDither(rootEl: HTMLElement): void {
  const apply = (): void => {
    const tile = buildBlueNoiseDataUrl();
    if (tile) {
      rootEl.style.setProperty('--eye-dither-bg', tile);
    }
  };
  const ric = (globalThis as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number })
    .requestIdleCallback;
  if (typeof ric === 'function') {
    ric(apply, { timeout: 600 });
  } else {
    setTimeout(apply, 120);
  }
}

const INTERNAL_LEAK_LINE_RE =
  /^\s*(?:Zylo Engine canon lock:|.*(?:bmap_empty_harness|bmap_empty_app|deep_immersive).*)\s*$/i;

/**
 * Defensive display sanitizer: removes accidental internal engine identifier lines
 * (`bmap_empty_harness`, `deep_immersive`, `Zylo Engine canon lock:`) before rendering.
 */
export function sanitizeVisibleProse(input: string): string {
  if (!input) return '';
  const stripped = input
    .replace(/\r\n/g, '\n')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*$/gi, '');
  const lines = stripped.split('\n');
  const kept = lines.filter((line) => !INTERNAL_LEAK_LINE_RE.test(line));
  return kept.join('\n').replace(/^\n+/, '').trimEnd();
}

export interface SafeMarkdownOptions {
  readonly wordTokens?: boolean;
  readonly smart?: boolean;
}

function appendTextWithOptionalTokens(
  parent: Node,
  rawText: string,
  wordTokens: boolean,
  smart: boolean,
): void {
  const text = smart ? smartPunctuation(rawText) : rawText;
  if (!wordTokens) {
    parent.appendChild(document.createTextNode(text));
    return;
  }
  const parts = text.split(/(\s+)/);
  for (const part of parts) {
    if (!part) continue;
    if (/^\s+$/.test(part)) {
      parent.appendChild(document.createTextNode(part));
      continue;
    }
    const cleanWord = part.replace(/^[^a-zA-Z0-9]+|[^a-zA-Z0-9'’-]+$/g, '') || part;
    const span = document.createElement('span');
    span.className = 'm2-word-tok';
    span.dataset['word'] = cleanWord;
    span.textContent = part;
    parent.appendChild(span);
  }
}

/**
 * Parses inline markdown (`code`, `***bold italic***`, `**bold**`, `*italic*`, `_italic_`)
 * strictly into DOM nodes (zero `innerHTML`, zero XSS surface).
 */
function appendInlineMarkdown(
  parent: Node,
  text: string,
  opts: Required<SafeMarkdownOptions>,
): void {
  const inlineRe =
    /(`[^`\n]+`|\*\*\*[^*\n]+?\*\*\*|\*\*[^*\n]+?\*\*|__[^_\n]+?__|\*[^*\n]+?\*|(?<![A-Za-z0-9])_[^_\n]+?_(?![A-Za-z0-9]))/g;
  let lastIdx = 0;
  let m: RegExpExecArray | null;
  while ((m = inlineRe.exec(text)) !== null) {
    if (m.index > lastIdx) {
      appendTextWithOptionalTokens(parent, text.slice(lastIdx, m.index), opts.wordTokens, opts.smart);
    }
    const tok = m[0];
    if (tok.startsWith('`') && tok.endsWith('`')) {
      const code = document.createElement('code');
      code.className = 'm2-md-code';
      code.textContent = tok.slice(1, -1);
      parent.appendChild(code);
    } else if (tok.startsWith('***') && tok.endsWith('***')) {
      const strong = document.createElement('strong');
      const em = document.createElement('em');
      appendTextWithOptionalTokens(em, tok.slice(3, -3), opts.wordTokens, opts.smart);
      strong.appendChild(em);
      parent.appendChild(strong);
    } else if ((tok.startsWith('**') && tok.endsWith('**')) || (tok.startsWith('__') && tok.endsWith('__'))) {
      const strong = document.createElement('strong');
      appendTextWithOptionalTokens(strong, tok.slice(2, -2), opts.wordTokens, opts.smart);
      parent.appendChild(strong);
    } else {
      const em = document.createElement('em');
      appendTextWithOptionalTokens(em, tok.slice(1, -1), opts.wordTokens, opts.smart);
      parent.appendChild(em);
    }
    lastIdx = inlineRe.lastIndex;
  }
  if (lastIdx < text.length) {
    appendTextWithOptionalTokens(parent, text.slice(lastIdx), opts.wordTokens, opts.smart);
  }
}

/**
 * Zero-dependency XSS-safe block + inline Markdown DOM renderer.
 * Supports fenced code blocks (with Copy button), headings, blockquotes,
 * unordered/ordered lists, horizontal rules, and inline emphasis/code.
 */
export function renderSafeMarkdownDom(
  container: HTMLElement,
  rawInput: string,
  options: SafeMarkdownOptions = {},
): void {
  const opts: Required<SafeMarkdownOptions> = {
    wordTokens: Boolean(options.wordTokens),
    smart: options.smart !== false,
  };
  container.textContent = '';
  const cleaned = sanitizeVisibleProse(rawInput);
  if (!cleaned) return;

  const lines = cleaned.split('\n');
  let i = 0;
  let paragraphBuf: string[] = [];

  const flushParagraph = (): void => {
    if (paragraphBuf.length === 0) return;
    const p = document.createElement('p');
    p.className = 'm2-md-p';
    paragraphBuf.forEach((line, idx) => {
      if (idx > 0) p.appendChild(document.createElement('br'));
      appendInlineMarkdown(p, line, opts);
    });
    container.appendChild(p);
    paragraphBuf = [];
  };

  while (i < lines.length) {
    const line = lines[i] ?? '';

    // Fenced code block
    const fence = line.match(/^\s*```([A-Za-z0-9_+-]*)\s*$/);
    if (fence) {
      flushParagraph();
      const lang = fence[1] || 'text';
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i] ?? '')) {
        codeLines.push(lines[i] ?? '');
        i += 1;
      }
      if (i < lines.length) i += 1; // skip closing fence

      const wrap = document.createElement('div');
      wrap.className = 'm2-md-codeblock';
      const bar = document.createElement('div');
      bar.className = 'm2-md-codehead';
      const langLbl = document.createElement('span');
      langLbl.className = 'm2-md-codelang';
      langLbl.textContent = lang;
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'm2-md-copy';
      copyBtn.textContent = 'Copy';
      const codeText = codeLines.join('\n');
      copyBtn.addEventListener('click', () => {
        const nav = globalThis.navigator as { clipboard?: { writeText?: (t: string) => Promise<void> } } | undefined;
        if (nav?.clipboard?.writeText) {
          void nav.clipboard.writeText(codeText).then(() => {
            copyBtn.textContent = 'Copied';
            setTimeout(() => { copyBtn.textContent = 'Copy'; }, 1400);
          }).catch(() => {
            copyBtn.textContent = 'Unavailable';
            setTimeout(() => { copyBtn.textContent = 'Copy'; }, 1400);
          });
        }
      });
      bar.append(langLbl, copyBtn);
      const pre = document.createElement('pre');
      pre.className = 'm2-md-pre';
      const codeEl = document.createElement('code');
      codeEl.textContent = codeText;
      pre.appendChild(codeEl);
      wrap.append(bar, pre);
      container.appendChild(wrap);
      continue;
    }

    if (!line.trim()) {
      flushParagraph();
      i += 1;
      continue;
    }

    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      flushParagraph();
      const hr = document.createElement('hr');
      hr.className = 'm2-md-hr';
      container.appendChild(hr);
      i += 1;
      continue;
    }

    const heading = line.match(/^\s*(#{1,3})\s+(.+)$/);
    if (heading) {
      flushParagraph();
      const level = Math.min(3, heading[1]!.length) as 1 | 2 | 3;
      const h = document.createElement(`h${level + 2}`);
      h.className = `m2-md-h m2-md-h${level}`;
      appendInlineMarkdown(h, heading[2]!.trim(), opts);
      container.appendChild(h);
      i += 1;
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      flushParagraph();
      const bq = document.createElement('blockquote');
      bq.className = 'm2-md-quote';
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i] ?? '')) {
        quoteLines.push((lines[i] ?? '').replace(/^\s*>\s?/, ''));
        i += 1;
      }
      quoteLines.forEach((ql, idx) => {
        if (idx > 0) bq.appendChild(document.createElement('br'));
        appendInlineMarkdown(bq, ql, opts);
      });
      container.appendChild(bq);
      continue;
    }

    if (/^\s*[-*•]\s+/.test(line)) {
      flushParagraph();
      const ul = document.createElement('ul');
      ul.className = 'm2-md-list';
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i] ?? '')) {
        const li = document.createElement('li');
        appendInlineMarkdown(li, (lines[i] ?? '').replace(/^\s*[-*•]\s+/, ''), opts);
        ul.appendChild(li);
        i += 1;
      }
      container.appendChild(ul);
      continue;
    }

    if (/^\s*\d+[.)]\s+/.test(line)) {
      flushParagraph();
      const ol = document.createElement('ol');
      ol.className = 'm2-md-list is-ordered';
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i] ?? '')) {
        const li = document.createElement('li');
        appendInlineMarkdown(li, (lines[i] ?? '').replace(/^\s*\d+[.)]\s+/, ''), opts);
        ol.appendChild(li);
        i += 1;
      }
      container.appendChild(ol);
      continue;
    }

    paragraphBuf.push(line);
    i += 1;
  }
  flushParagraph();
}

