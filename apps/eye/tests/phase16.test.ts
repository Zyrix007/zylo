import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  COMPOSITE_FRAG_SHADER,
  EYE_SPRINGS,
  auditObserverText,
  computeSpatialStaggerMs,
  createRetargetableSpring,
  formatCount,
  formatRelativeTime,
  scoreFuzzy,
  smartPunctuation,
} from '../dist/index.js';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const EYE_ROOT = path.resolve(TEST_DIR, '..');

describe('Phase 1.6 — Full Liquid Glass, reading layer, motion, feedback, and SPDX ledger', () => {
  it('formats prose punctuation cleanly without breaking empty strings', () => {
    assert.equal(smartPunctuation(''), '');
    assert.equal(smartPunctuation('"Wait..." she said -- quietly---then paused.'), '“Wait…” she said – quietly—then paused.');
    assert.equal(smartPunctuation("Don't stop."), 'Don’t stop.');
  });

  it('ranks fuzzy matches by prefix/word-boundary/adjacency and ignores non-matches', () => {
    const exact = scoreFuzzy('play', 'Enter PLAY Chronicle');
    const loose = scoreFuzzy('play', 'Peripheral layout');
    const miss = scoreFuzzy('zzz', 'Meridian Relay');
    assert.ok(exact && loose);
    assert.ok(exact.score > loose.score, 'Word-boundary contiguous match must outrank scattered match');
    assert.equal(miss, null);
    assert.deepEqual(scoreFuzzy('', 'anything'), { score: 0, indices: [] });
  });

  it('preserves velocity on mid-flight retargetable spring changes and caps spatial stagger at 140ms', () => {
    const s = createRetargetableSpring(EYE_SPRINGS.reticle, 0);
    s.setTarget(100);
    s.step(1 / 60);
    const vMid = s.state.velocity;
    assert.ok(vMid > 0);
    s.setTarget(-50);
    assert.equal(s.state.velocity, vMid, 'Retargeting must preserve current velocity');
    assert.equal(s.target, -50);

    assert.equal(computeSpatialStaggerMs({ x: 0, y: 0 }, { x: 0, y: 0 }, 140), 0);
    assert.equal(computeSpatialStaggerMs({ x: 0, y: 0 }, { x: 9999, y: 9999 }, 140), 140);
    const mid = computeSpatialStaggerMs({ x: 0, y: 0 }, { x: 280, y: 0 }, 140, 560);
    assert.equal(mid, 70);
  });

  it('formats Intl numbers and relative timestamps cleanly', () => {
    assert.equal(formatCount(12345.6), '12,346');
    const now = Date.UTC(2026, 11, 30, 12, 0, 0);
    assert.equal(formatRelativeTime(now - 5 * 60 * 1000, now), '5 minutes ago');
    assert.equal(formatRelativeTime(now - 2 * 3600 * 1000, now), '2 hours ago');
  });

  it('includes Tier-1 squircle SDF refraction, IGN dither, and CSS progressive enhancements', () => {
    assert.ok(COMPOSITE_FRAG_SHADER.includes('sdSquircle'));
    assert.ok(COMPOSITE_FRAG_SHADER.includes('ignDither'));
    assert.ok(COMPOSITE_FRAG_SHADER.includes('u_refractStrength'));

    const tokensCss = fs.readFileSync(path.join(EYE_ROOT, 'styles', 'design-tokens.css'), 'utf8');
    assert.ok(tokensCss.includes('Source Serif 4'));
    assert.ok(tokensCss.includes('--eye-ink-lum: 90%'));
    assert.ok(tokensCss.includes('source-serif-4-latin-400.woff2'));

    const eyeCss = fs.readFileSync(path.join(EYE_ROOT, 'styles', 'eye.css'), 'utf8');
    assert.ok(eyeCss.includes('text-wrap: balance'));
    assert.ok(eyeCss.includes('text-wrap: pretty'));
    assert.ok(eyeCss.includes('text-box-trim: trim-both'));
    assert.ok(eyeCss.includes('corner-shape: squircle'));
    assert.ok(eyeCss.includes('content-visibility: auto'));
    assert.ok(eyeCss.includes('animation-timeline: scroll(nearest block)'));
    assert.ok(eyeCss.includes('.has-refraction-tier2 .eye-sheet.liquid-glass'));
    assert.ok(eyeCss.includes('prefers-reduced-transparency: reduce'));
    assert.ok(eyeCss.includes('prefers-contrast: more'));
    assert.ok(eyeCss.includes('eye-ink-word'));
    assert.ok(eyeCss.includes('eye-toast-pop[popover]'));
    assert.ok(eyeCss.includes('eye-context-menu[popover]'));
    assert.ok(eyeCss.includes('eye-skeleton'));
    assert.ok(eyeCss.includes('max-inline-size: clamp(58ch, 70ch, 75ch)'));
    assert.ok(eyeCss.includes('line-height: 1.65'));

    // Base .liquid-glass must NOT contain url(#...) displacement filter.
    const baseGlassBlock = eyeCss.match(/\.liquid-glass\s*\{[^}]+\}/)?.[0] ?? '';
    assert.ok(!baseGlassBlock.includes('url(#'), 'Base .liquid-glass must remain frosted blur baseline');
  });

  it('keeps zero native confirm()/alert(), harmonized 1.5px UI icon strokes, unmodified font, and SPDX notices', () => {
    const srcFiles = ['src/ui/play.ts', 'src/ui/lifecycle.ts', 'src/ui/worlds-gallery.ts', 'src/ui/hub.ts', 'src/ui/app.ts', 'src/ui/feedback.ts', 'src/ui/text-format.ts', 'src/ui/liquid-glass.ts'];
    for (const rel of srcFiles) {
      const src = fs.readFileSync(path.join(EYE_ROOT, rel), 'utf8');
      assert.ok(!/\b(?:window\.|globalThis\.)?(?:confirm|alert)\s*\(/.test(src), `Native modal found in ${rel}`);
    }

    const playSrc = fs.readFileSync(path.join(EYE_ROOT, 'src', 'ui', 'play.ts'), 'utf8');
    const lifeSrc = fs.readFileSync(path.join(EYE_ROOT, 'src', 'ui', 'lifecycle.ts'), 'utf8');
    const wgSrc = fs.readFileSync(path.join(EYE_ROOT, 'src', 'ui', 'worlds-gallery.ts'), 'utf8');
    assert.ok(!playSrc.includes('stroke-width="1.8"') && !playSrc.includes('stroke-width="2"') && !playSrc.includes('stroke-width="1.6"'));
    assert.ok(!lifeSrc.includes('stroke-width="1.8"'));
    assert.ok(!wgSrc.includes('stroke-width="1.8"'));
    assert.ok(playSrc.includes('enterkeyhint'));
    assert.ok(playSrc.includes('inputmode'));
    assert.ok(playSrc.includes('autocapitalize'));

    // Confirm unmodified Source Serif 4 subset & SPDX ledger exist.
    const fontPath = path.join(EYE_ROOT, 'assets', 'fonts', 'source-serif-4-latin-400.woff2');
    assert.ok(fs.existsSync(fontPath));
    assert.equal(fs.statSync(fontPath).size, 20088);

    const notices = fs.readFileSync(path.join(EYE_ROOT, 'THIRD_PARTY_NOTICES.md'), 'utf8');
    for (const token of ['OFL-1.1', 'Reserved Font Name', 'Source', 'ISC', 'MIT', 'Lucide', 'Tabler', 'Iconoir', 'CC-BY-NC-SA-3.0', 'GSAP', 'Aceternity']) {
      assert.ok(notices.includes(token), `THIRD_PARTY_NOTICES.md missing ${token}`);
    }

    // Never trust CSS.supports for backdrop-filter url(#...) in runtime code.
    const lgSrc = fs.readFileSync(path.join(EYE_ROOT, 'src', 'ui', 'liquid-glass.ts'), 'utf8');
    const lgCode = lgSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\])\/\/.*$/gm, '$1');
    assert.ok(!lgCode.includes('CSS.supports('), 'Tier-2 probe must be render-verified, never CSS.supports()-gated');
    assert.ok(lgCode.includes('color-interpolation-filters'));

    // Observer voice check on new UI strings.
    for (const line of ['Turn updated.', 'Serif prose: on.', 'Audio cues: off.', 'Dismiss notification', 'No matching worlds indexed.']) {
      assert.deepEqual(auditObserverText(line), [], `Observer voice violation: ${line}`);
    }
  });
});
