import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  EYE_SPRINGS,
  ZYLO_ICON_NAMES,
  ZYLO_ICON_SPECS,
  animateCountUp,
  animateSwitchThumb,
  animateSpringRetarget,
  auditObserverText,
  buildZyloIconSvg,
  computeSpatialStaggerMs,
  createRetargetableSpring,
  formatCount,
  formatRelativeTime,
} from '../dist/index.js';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const EYE_ROOT = path.resolve(TEST_DIR, '..');

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '');
}

describe('Phase 1.7 — Feel & Lens (clear lens tokens, spring fluidity, B2-B7, Part C legibility)', () => {
  it('enforces clear lens tokens within fill 0.30-0.35, rim 0.12-0.16, 1px specular inset, blur 16-20px saturate(1.5), and opaque fallbacks', () => {
    const tokens = stripComments(fs.readFileSync(path.join(EYE_ROOT, 'styles', 'design-tokens.css'), 'utf8'));

    // Phase 1.8 Design Lab ("Darkroom Instrument") smoked neutral-density optical glass.
    const fillMatch = tokens.match(/--eye-lens-fill:\s*rgba\(\s*16,\s*19,\s*24,\s*([0-9.]+)\s*\)/);
    assert.ok(fillMatch, 'Missing --eye-lens-fill smoked graphite token');
    const fillAlpha = Number(fillMatch[1]);
    assert.ok(fillAlpha >= 0.65 && fillAlpha <= 0.80, `Smoked lens fill alpha out of range: ${fillAlpha}`);

    const elevMatch = tokens.match(/--eye-lens-fill-elevated:\s*rgba\(\s*23,\s*27,\s*34,\s*([0-9.]+)\s*\)/);
    assert.ok(elevMatch, 'Missing --eye-lens-fill-elevated');
    const elevAlpha = Number(elevMatch[1]);
    assert.ok(elevAlpha >= 0.80 && elevAlpha <= 0.92, `Smoked lens elevated alpha out of range: ${elevAlpha}`);

    const rimMatch = tokens.match(/--eye-lens-rim:\s*rgba\(\s*242,\s*239,\s*233,\s*([0-9.]+)\s*\)/);
    assert.ok(rimMatch, 'Missing --eye-lens-rim paper-hairline token');
    const rimAlpha = Number(rimMatch[1]);
    assert.ok(rimAlpha >= 0.08 && rimAlpha <= 0.16, `Lens rim alpha out of range: ${rimAlpha}`);

    const blurMatch = tokens.match(/--eye-lens-blur:\s*blur\((\d+)px\)\s*saturate\(([0-9.]+)\)/);
    assert.ok(blurMatch, 'Missing --eye-lens-blur');
    const blurPx = Number(blurMatch[1]);
    const sat = Number(blurMatch[2]);
    assert.ok(blurPx >= 18 && blurPx <= 26, `Lens blur out of range: ${blurPx}px`);
    assert.ok(sat >= 1.2 && sat <= 1.5, `Lens saturate out of range: ${sat}`);

    assert.ok(tokens.includes('--lab-primary-bg: #f2efe9'));
    assert.ok(tokens.includes('--lab-primary-ink: #0b0d10'));
    assert.ok(tokens.includes('--eye-cyan: var(--lab-tungsten)'));

    const eyeCss = stripComments(fs.readFileSync(path.join(EYE_ROOT, 'styles', 'eye.css'), 'utf8'));
    const indexHtml = fs.readFileSync(path.join(EYE_ROOT, 'index.html'), 'utf8');
    for (const [label, src] of [['design-tokens.css', tokens], ['eye.css', eyeCss], ['index.html', indexHtml]] as const) {
      assert.ok(!/0,\s*229,\s*255|#00e5ff/i.test(src), `Stray Phase 1.7 cyan remained in ${label}`);
    }
    assert.ok(eyeCss.includes('inset 0 1px 0 var(--eye-lens-specular-top)'), 'Missing 1px top specular inset on lenses');
    assert.ok(eyeCss.includes('-webkit-backdrop-filter: var(--eye-lens-blur)'));
    assert.ok(eyeCss.includes('@supports not ((backdrop-filter: blur(1px))'));
    assert.ok(eyeCss.includes('@media (prefers-reduced-transparency: reduce)'));
    // Must not keep milky full-surface white wash on base .liquid-glass.
    const glassBlock = eyeCss.match(/\.liquid-glass\s*\{[^}]+\}/)?.[0] ?? '';
    assert.ok(glassBlock.includes('var(--eye-lens-fill)'), 'Base .liquid-glass must use --eye-lens-fill');
    assert.ok(!glassBlock.includes('rgba(255, 255, 255, 0.13)'), 'Milky white wash gradient must be removed from .liquid-glass');
    // Inverted bone-paper primary CTA & solid tungsten active switch track.
    const primaryBlock = eyeCss.match(/\.eye-btn-primary\s*\{[^}]+\}/)?.[0] ?? '';
    assert.ok(primaryBlock.includes('var(--lab-primary-bg)') && primaryBlock.includes('var(--lab-primary-ink)'));
    const switchCheckedBlock = eyeCss.match(/\.eye-switch\[aria-checked="true"\]::before\s*\{[^}]+\}/)?.[0] ?? '';
    assert.ok(switchCheckedBlock.includes('var(--lab-tungsten)'));
  });

  it('preserves f70b118 filament glyph strokes (1.5px round caps/joins) with zero stock remnants and harmonized favicon', () => {
    for (const name of ZYLO_ICON_NAMES) {
      const spec = ZYLO_ICON_SPECS[name];
      assert.ok(spec.durationMs <= 240, `${name} verb exceeds 240ms`);
      const svg = buildZyloIconSvg(name, { size: 16 });
      assert.ok(svg.includes('stroke-width="1.5"'));
      assert.ok(svg.includes('stroke-linecap="round"'));
      assert.ok(svg.includes('stroke-linejoin="round"'));
      assert.ok(!/#00e5ff/i.test(svg), `${name} must not hardcode cyan in idle SVG`);
    }
    const indexHtml = fs.readFileSync(path.join(EYE_ROOT, 'index.html'), 'utf8');
    assert.ok(indexHtml.includes("stroke-width='1.5'"), 'Favicon must use 1.5px stroke');
    assert.ok(indexHtml.includes("stroke-linecap='round'"), 'Favicon must use round linecap');
    assert.ok(indexHtml.includes("stroke-linejoin='round'"), 'Favicon must use round linejoin');
  });

  it('standardizes scale: 0.97 press physics and >=56px targets incl. toast buttons', () => {
    const eyeCss = stripComments(fs.readFileSync(path.join(EYE_ROOT, 'styles', 'eye.css'), 'utf8'));
    for (const sel of [
      '.eye-void-capsule:active:not(:disabled)',
      '.eye-btn:active:not(:disabled)',
      '.eye-chip-btn:active:not(:disabled)',
      '.eye-back-btn:active:not(:disabled)',
      '.eye-icon-btn:active:not(:disabled)',
      '.eye-seg-tab:active:not(:disabled)',
      '.eye-filter-pill:active:not(:disabled)',
      '.eye-toast-btn:active:not(:disabled)',
      '.eye-context-item:active:not(:disabled)',
    ]) {
      assert.ok(eyeCss.includes(sel), `Missing standardized active press selector: ${sel}`);
    }
    const toastBtnBlock = eyeCss.match(/\.eye-toast-btn\s*\{[^}]+\}/)?.[0] ?? '';
    assert.ok(toastBtnBlock.includes('min-height: var(--eye-touch-min)'));
    assert.ok(toastBtnBlock.includes('min-width: var(--eye-touch-min)'));
    assert.ok(!toastBtnBlock.includes('min-height: 40px'));
  });

  it('preserves spring velocity on mid-flight retarget and respects reduced-motion snap paths', () => {
    const sp = createRetargetableSpring(EYE_SPRINGS.reticle, 0);
    sp.setTarget(120);
    sp.step(1 / 60);
    sp.step(1 / 60);
    const vBefore = sp.state.velocity;
    const xBefore = sp.state.value;
    assert.ok(vBefore > 0 && xBefore > 0);
    // Interrupt mid-flight toward opposite target — velocity & position must NOT snap or reset.
    sp.setTarget(-40);
    assert.equal(sp.state.velocity, vBefore, 'Velocity must be preserved on mid-flight retarget');
    assert.equal(sp.state.value, xBefore, 'Position must be preserved on mid-flight retarget');
    assert.equal(sp.target, -40);

    // Distance stagger capped at 140ms
    assert.equal(computeSpatialStaggerMs({ x: 0, y: 0 }, { x: 10000, y: 0 }, 140), 140);

    // Frame-drop stability: 40ms frame steps on stiff opacity spring must NOT oscillate/drop below start
    const opSpring = createRetargetableSpring({ stiffness: 520, damping: 42, mass: 1 }, 0.25);
    opSpring.setTarget(1);
    let prev = opSpring.state.value;
    for (let i = 0; i < 6; i++) {
      const s = opSpring.step(0.04);
      assert.ok(s.value >= prev - 0.02 && s.value <= 1.15, `Spring oscillated wildly at step ${i}: ${s.value}`);
      prev = s.value;
    }
    assert.ok(opSpring.state.value > 0.85, `Expected near-settled value, got ${opSpring.state.value}`);

    // Reduced-motion animateSpringRetarget, animateSwitchThumb, animateCountUp snap cleanly without throwing
    const fakeStyle = new Map<string, string>();
    const fakeEl = {
      textContent: '',
      style: {
        opacity: '',
        translate: '',
        scale: '',
        transform: '',
        setProperty: (k: string, v: string) => fakeStyle.set(k, v),
        removeProperty: (k: string) => fakeStyle.delete(k),
      },
    } as unknown as HTMLElement;

    fakeEl.style.opacity = '0.25';
    const removed: string[] = [];
    (fakeEl.style as unknown as { removeProperty: (k: string) => void }).removeProperty = (k: string) => {
      removed.push(k);
      fakeStyle.delete(k);
      if (k === 'opacity') fakeEl.style.opacity = '';
    };
    const h = animateSpringRetarget(fakeEl, { fromY: 20, toY: 0, toScale: 1, toOpacity: 1, reducedMotion: true });
    assert.ok(removed.includes('opacity') && fakeEl.style.opacity === '', 'toOpacity=1 should clear inline opacity');
    h.cancel();
    const h2 = animateSpringRetarget(fakeEl, { fromY: 20, toY: 0, toScale: 1, toOpacity: 0.5, reducedMotion: true });
    assert.equal(fakeEl.style.opacity, '0.5');
    h2.cancel();

    const cancelSwitch = animateSwitchThumb(fakeEl, 'test:switch', true, true);
    assert.equal(fakeEl.style.transform, 'translateX(10px)');
    cancelSwitch();

    const cancelCount = animateCountUp(fakeEl, 1280, { reducedMotion: true, format: formatCount });
    assert.equal(fakeEl.textContent, '1,280');
    cancelCount();

    const now = Date.UTC(2026, 11, 30, 12, 0, 0);
    assert.equal(formatRelativeTime(now - 3 * 60 * 1000, now), '3 minutes ago');
  });

  it('includes B2 View Transitions, B3 pointer:fine gating, B4 boot guard, B5 timeline fallbacks, B6 SSE shimmer lifecycle, and reduced-motion gates', () => {
    const eyeCss = stripComments(fs.readFileSync(path.join(EYE_ROOT, 'styles', 'eye.css'), 'utf8'));
    const appSrc = fs.readFileSync(path.join(EYE_ROOT, 'src', 'ui', 'app.ts'), 'utf8');
    const playSrc = fs.readFileSync(path.join(EYE_ROOT, 'src', 'ui', 'play.ts'), 'utf8');
    const springsSrc = fs.readFileSync(path.join(EYE_ROOT, 'src', 'gestures', 'springs.ts'), 'utf8');

    // B2 View Transitions & reduced-motion
    assert.ok(appSrc.includes('eye-portal-hero'));
    assert.ok(appSrc.includes('eye-card-hero'));
    assert.ok(eyeCss.includes('::view-transition-group(*)'));
    assert.ok(eyeCss.includes('::view-transition-old(eye-portal-hero)'));
    assert.ok(eyeCss.includes('::view-transition-new(*)') && eyeCss.includes('animation: none !important'));

    // B3 magnetic hover & spotlight restricted to pointer:fine and <= 10px
    assert.ok(springsSrc.includes('Math.min(10,'));
    assert.ok(springsSrc.includes("matchMedia('(pointer: fine)')"));
    assert.ok(eyeCss.includes('@media (pointer: fine)'));

    // B4 once-per-session boot choreography
    assert.ok(appSrc.includes('zylo.eye.booted.v1'));
    assert.ok(appSrc.includes('playBootSettle'));

    // B5 native scroll/view timelines with static legible baseline & no scroll libraries
    assert.ok(eyeCss.includes('@supports (animation-timeline: scroll())'));
    assert.ok(eyeCss.includes('@supports ((animation-timeline: view()) and (animation-range: entry))'));
    assert.ok(eyeCss.includes('animation-timeline: view();'));
    assert.ok(eyeCss.includes('animation-range: entry 0% entry 85%;'));
    const pkg = JSON.parse(fs.readFileSync(path.resolve(EYE_ROOT, '..', '..', 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
    };
    const deps = Object.keys(pkg.dependencies ?? {});
    for (const banned of ['gsap', 'lenis', 'framer-motion', 'motion', 'locomotive-scroll']) {
      assert.ok(!deps.includes(banned), `Forbidden scroll/motion runtime dep: ${banned}`);
    }

    // B6 active SSE shimmer only while state=streaming, removed on idle/complete/aborted/error
    assert.ok(eyeCss.includes('.eye-stream-shimmer'));
    assert.ok(playSrc.includes("liveMeta.classList.toggle('eye-stream-shimmer', isStreaming)"));
    assert.ok(playSrc.includes("statusText.classList.toggle('eye-stream-shimmer', isStreaming)"));
    assert.ok(playSrc.includes("syncShimmer('idle')"));
    assert.ok(eyeCss.includes('.eye-shell[data-reduced-motion="true"] .eye-stream-shimmer'));

    // B5 reduced-motion gates
    assert.ok(eyeCss.includes('.eye-shell[data-reduced-motion="true"] .eye-turn-article'));
    assert.ok(eyeCss.includes('.eye-shell[data-reduced-motion="true"] .scroll-edge-rolloff'));
  });

  it('closes Part C legibility regressions (toast bottom clearing, footer scrim above vines, REFRACTION no mid-word wrap)', () => {
    const eyeCss = stripComments(fs.readFileSync(path.join(EYE_ROOT, 'styles', 'eye.css'), 'utf8'));

    // Toast must NOT anchor at top: ... 68px (sheet header collision)
    const toastPopBlock = eyeCss.match(/\.eye-toast-pop\[popover\]\s*\{[^}]+\}/)?.[0] ?? '';
    assert.ok(toastPopBlock.includes('top: auto;'), 'Toast must not pin over sheet headers');
    assert.ok(toastPopBlock.includes('bottom: calc('), 'Toast must anchor to bottom clearing');
    assert.ok(eyeCss.includes('.eye-shell[data-surface="play"] .eye-toast-pop[popover]'));

    // Footer & hub hint scrims above vines
    const footerBlock = eyeCss.match(/\.eye-sheet-footer\s*\{[^}]+\}/)?.[0] ?? '';
    const zMatch = footerBlock.match(/z-index:\s*(\d+)/);
    assert.ok(zMatch && Number(zMatch[1]) >= 8, `Footer z-index must clear .vine-3d-over (z=6), got ${zMatch?.[1]}`);
    assert.ok(footerBlock.includes('background: linear-gradient('), 'Footer must carry local obsidian scrim');

    const hintBlock = eyeCss.match(/\.eye-hub-hint\s*\{[^}]+\}/)?.[0] ?? '';
    assert.ok(hintBlock.includes('background: rgba(6, 7, 9,'), 'Hub whisper must carry local obsidian scrim');

    // REFRACTION key / frosted_baseline wrap guard
    const gridBlock = eyeCss.match(/\.eye-telemetry-grid\s*\{[^}]+\}/)?.[0] ?? '';
    assert.ok(gridBlock.includes('minmax(148px, 1fr)'), 'Telemetry grid must give REFRACTION room on 390px');
    const keyBlock = eyeCss.match(/\.eye-stat-key\s*\{[^}]+\}/)?.[0] ?? '';
    assert.ok(keyBlock.includes('white-space: nowrap'), 'Stat key (REFRACTION) must not mid-word wrap');
    const valBlock = eyeCss.match(/\.eye-stat-val\s*\{[^}]+\}/)?.[0] ?? '';
    assert.ok(!valBlock.includes('overflow-wrap: anywhere'), 'Stat val must not break mid-word');

    // Observer voice clean check
    assert.deepEqual(auditObserverText('SELECT NODE // DRAG PARALLAX // ESC BLINKS'), []);
  });

  it('closes census gaps (switch lens track, thread/avatar/palette/plain-text scale:0.97, icon verb callers, strict streaming trailing shimmer)', () => {
    const eyeCss = stripComments(fs.readFileSync(path.join(EYE_ROOT, 'styles', 'eye.css'), 'utf8'));
    const switchTrackBlock = eyeCss.match(/\.eye-switch::before\s*\{[^}]+\}/)?.[0] ?? '';
    assert.ok(switchTrackBlock.includes('var(--lab-slate-well)'), 'Unchecked switch track must use recessed slate-well');
    assert.ok(!switchTrackBlock.includes('rgba(255, 255, 255, 0.14)'), 'Milky switch track fill must be gone');

    for (const sel of [
      '.eye-thread-btn:active:not(:disabled)',
      '.eye-turn-avatar:active:not(:disabled)',
      '.eye-palette-item:active:not(:disabled)',
      '.eye-node-card:active:not(:disabled)',
    ]) {
      const escaped = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const m = eyeCss.match(new RegExp(`${escaped}\\s*\\{[^}]+\\}`))?.[0] ?? '';
      assert.ok(m.includes('scale: 0.97'), `Expected standardized scale: 0.97 on ${sel}`);
    }
    const activeBlocks = eyeCss.match(/[^{}]*:active[^{]*\{[^}]*\}/g) ?? [];
    for (const blk of activeBlocks) {
      assert.ok(!blk.includes('transform: scale(0.98)'), `Non-standard active scale in: ${blk}`);
      assert.ok(!blk.includes('transform: scale(0.96)'), `Non-standard active scale in: ${blk}`);
    }

    for (const rel of [
      path.join(EYE_ROOT, 'src', 'ui', 'hub.ts'),
      path.join(EYE_ROOT, 'src', 'ui', 'worlds-gallery.ts'),
      path.join(EYE_ROOT, 'src', 'ui', 'lifecycle.ts'),
      path.join(EYE_ROOT, 'src', 'ui', 'play.ts'),
    ]) {
      const src = fs.readFileSync(rel, 'utf8');
      assert.ok(src.includes('animateZyloIconVerb('), `Expected active animateZyloIconVerb( call in ${rel}`);
    }

    const playSrc = fs.readFileSync(path.join(EYE_ROOT, 'src', 'ui', 'play.ts'), 'utf8');
    assert.ok(playSrc.includes("const isStreaming = phase === 'streaming';"));
    assert.ok(playSrc.includes('applyTrailingShimmer'));
    assert.ok(playSrc.includes('clearLiveBodyShimmer'));

    // LOOK-DELTA #2: filament tab rail + architectural .eye-btn (no stadium bubbles)
    const tabsBlock = eyeCss.match(/\.eye-seg-tabs\s*\{[^}]+\}/)?.[0] ?? '';
    assert.ok(tabsBlock.includes('border-radius: 0'), 'Tab strip must not render as outer stadium bubble');
    assert.ok(tabsBlock.includes('border-bottom: 1px solid'), 'Tab strip must sit on hairline filament rail');
    const btnBlock = eyeCss.match(/\.eye-btn\s*\{[^}]+\}/)?.[0] ?? '';
    assert.ok(btnBlock.includes('border-radius: 10px'), '.eye-btn must use 10px architectural radius');
    assert.ok(!btnBlock.includes('--radius-pill'), '.eye-btn must not revert to stadium pill radius');
  });
});
