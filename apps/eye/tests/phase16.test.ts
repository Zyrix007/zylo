import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  COMPOSITE_FRAG_SHADER,
  EYE_SPRINGS,
  ZYLO_ICON_NAMES,
  ZYLO_ICON_SPECS,
  animateZyloIconVerb,
  auditObserverText,
  buildZyloIconSvg,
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
    const srcFiles = ['src/ui/play.ts', 'src/ui/lifecycle.ts', 'src/ui/worlds-gallery.ts', 'src/ui/hub.ts', 'src/ui/app.ts', 'src/ui/feedback.ts', 'src/ui/text-format.ts', 'src/ui/liquid-glass.ts', 'src/ui/zylo-icons.ts'];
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

  it('ships complete original Zylo filament icon set with 1.5px round strokes, <=240ms verbs, and zero stock glyphs', () => {
    const required = ['save', 'rollback', 'model', 'close', 'harness', 'send', 'menu', 'settings', 'worlds', 'characters', 'memory', 'play', 'back', 'search'];
    assert.deepEqual([...ZYLO_ICON_NAMES].sort(), [...required].sort());

    const bodies = new Set<string>();
    for (const name of ZYLO_ICON_NAMES) {
      const spec = ZYLO_ICON_SPECS[name];
      assert.ok(spec.durationMs > 0 && spec.durationMs <= 240, `${name} verb exceeds 240ms: ${spec.durationMs}`);
      assert.ok(!bodies.has(spec.body), `Duplicate icon geometry for ${name}`);
      bodies.add(spec.body);

      const svg = buildZyloIconSvg(name, { size: 16 });
      assert.ok(svg.includes('viewBox="0 0 24 24"'), `${name} missing 24x24 viewBox`);
      assert.ok(svg.includes('stroke-width="1.5"'), `${name} missing 1.5px stroke`);
      assert.ok(svg.includes('stroke-linecap="round"'), `${name} missing round linecap`);
      assert.ok(svg.includes('stroke-linejoin="round"'), `${name} missing round linejoin`);
      assert.ok(svg.includes('aria-hidden="true"'), `${name} missing aria-hidden`);
      assert.ok(svg.includes('focusable="false"'), `${name} missing focusable="false"`);
      assert.ok(svg.includes('class="zylo-pin'), `${name} missing pinpoint anchor`);
      assert.ok(!/#00e5ff/i.test(svg), `${name} must not hardcode cyan in idle SVG markup`);
    }

    // Reduced motion verb must fire wire callback without throwing or leaving dangling animation state.
    let burstOrigin: string | undefined;
    const handle = animateZyloIconVerb(null, 'save', {
      reducedMotion: true,
      onWireBurst: (id) => {
        burstOrigin = id;
      },
      originId: 'replay',
    });
    assert.equal(burstOrigin, 'replay');
    handle.cancel();

    // Ensure zero stock/material glyph remnants across apps/eye UI and index.html.
    const uiFiles = [
      'index.html',
      'src/ui/play.ts',
      'src/ui/lifecycle.ts',
      'src/ui/worlds-gallery.ts',
      'src/ui/hub.ts',
      'src/ui/app.ts',
      'src/ui/feedback.ts',
      'src/ui/onboarding.ts',
      'src/ui/zylo-icons.ts',
    ];
    const forbiddenStockPatterns: ReadonlyArray<{ label: string; re: RegExp }> = [
      { label: 'arrow_back remnant', re: /\barrow_back\b/ },
      { label: 'material-icons/symbols class', re: /\bmaterial-(?:icons|symbols)\b/ },
      { label: 'stock chevron path', re: /M15 18l-6-6 6-6/ },
      { label: 'stock send arrow path', re: /M12 19V5M5 12l7-7 7 7/ },
      { label: 'stock bookmark path', re: /M19 21l-7-5-7 5V5/ },
      { label: 'stock undo path', re: /M21 17a9 9 0 00-15-6\.7L3 13/ },
      { label: 'stock eye-off path', re: /M17\.94 17\.94/ },
      { label: 'stock sliders path', re: /M4 21v-7M4 10V3/ },
      { label: 'stock search circle', re: /cx="11" cy="11" r="7"/ },
      { label: 'stock 3-dot filled menu', re: /cx="6" cy="12" r="1\.7"/ },
      { label: 'non-1.5px favicon stroke', re: /stroke-width=['"]2['"]/ },
      { label: 'unicode ellipsis menu glyph', re: /⋯|⋮/ },
    ];
    for (const rel of uiFiles) {
      const content = fs.readFileSync(path.join(EYE_ROOT, rel), 'utf8');
      for (const p of forbiddenStockPatterns) {
        assert.ok(!p.re.test(content), `Found ${p.label} in ${rel}`);
      }
    }

    // Confirm CSS gates Zylo icon motion on both prefers-reduced-motion and data-reduced-motion.
    const eyeCss = fs.readFileSync(path.join(EYE_ROOT, 'styles', 'eye.css'), 'utf8');
    assert.ok(eyeCss.includes('.zylo-icon[data-verb-active="true"] .zylo-pin'));
    assert.ok(eyeCss.includes('.eye-shell[data-reduced-motion="true"] .zylo-icon'));
    assert.ok(eyeCss.includes('.eye-play-dock') && /eye-play-dock\s*\{[^}]*gap:\s*var\(--space-2\)/.test(eyeCss));
  });
});
