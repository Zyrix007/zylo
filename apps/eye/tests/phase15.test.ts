import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  BRIGHT_FRAG_SHADER,
  COMPOSITE_FRAG_SHADER,
  DEFAULT_EYE_TOPOLOGY,
  DIAG_FRAG_SHADER,
  EYE_SPRINGS,
  FILAMENT_FRAG_SHADER,
  FILAMENT_VERT_SHADER,
  KAWASE_FRAG_SHADER,
  MIN_TOUCH_TARGET_PX,
  buildApertureMaskPaths,
  buildEyeCamera,
  buildEyeReticleMarkup,
  buildHubCornerVines,
  buildTopology3DFilaments,
  buildVineOverLayer,
  buildViewProjMatrix,
  classifyPinch,
  classifySwipe,
  evalCubicBezier3D,
  getChamberForNodeId,
  isSpringSettled,
  probeEyeHardware,
  projectNodes3D,
  projectPoint3D,
  sampleLiquidCurlOffset,
  sampleSpringProgress,
  stepSpring,
  OBSERVER_CORE_LINES,
  WORKSHOP_BRIDGE_QUIP_POOL,
} from '../dist/index.js';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const EYE_ROOT = path.resolve(TEST_DIR, '..');

describe('Phase 1.5 — 3D topology, shaders, aperture morph, gestures, and design tokens', () => {
  it('enforces locked 1+5 ZUI void-node IA and >=56px non-clipped hit targets at 390x844 and 1440x900', () => {
    assert.equal(DEFAULT_EYE_TOPOLOGY.nodes.length, 6);
    const pupil = DEFAULT_EYE_TOPOLOGY.nodes.find((n) => n.isPupil);
    assert.ok(pupil);
    assert.equal(pupil.id, 'hub');
    assert.equal(pupil.label, 'PLAY');

    const outerLabels = DEFAULT_EYE_TOPOLOGY.nodes.filter((n) => !n.isPupil).map((n) => n.label).sort();
    assert.deepEqual(outerLabels, ['CHARACTERS', 'MEMORY', 'MODELS', 'SETTINGS', 'WORLDS']);
    assert.equal(getChamberForNodeId('hub'), 'play');
    assert.equal(getChamberForNodeId('worlds'), 'worlds');
    assert.equal(getChamberForNodeId('characters'), 'characters');
    assert.equal(getChamberForNodeId('bridge'), 'models');
    assert.equal(getChamberForNodeId('replay'), 'memory');
    assert.equal(getChamberForNodeId('settings'), 'settings');

    for (const [w, h] of [
      [390, 844],
      [1440, 900],
    ] as const) {
      const { nodes } = projectNodes3D(DEFAULT_EYE_TOPOLOGY, w, h, {
        activeNodeId: null,
        parallaxX: 0,
        parallaxY: 0,
        portalProgress: 0,
        portalNodeId: null,
      });
      assert.equal(nodes.length, 6);
      for (const pn of nodes) {
        assert.equal(pn.visible, true, `Node ${pn.node.id} not visible at ${w}x${h}`);
        assert.ok(pn.hitDiameterPx >= MIN_TOUCH_TARGET_PX, `Node ${pn.node.id} hit < 56px at ${w}x${h}`);
        assert.ok(pn.cx >= 24 && pn.cx <= w - 24, `Node ${pn.node.id} X clipped (${pn.cx}) at ${w}x${h}`);
        assert.ok(pn.cy >= 56 && pn.cy <= h - 56, `Node ${pn.node.id} Y clipped (${pn.cy}) at ${w}x${h}`);
      }
      const strands = buildTopology3DFilaments(DEFAULT_EYE_TOPOLOGY, w, h);
      assert.ok(strands.length >= 40, 'Expected rich 3D filament bundle + tendril geometry');
    }
  });

  it('computes 3D perspective camera projection, Bezier portal fly-through, and curl displacement', () => {
    const camIdle = buildEyeCamera({
      width: 1440,
      height: 900,
      parallaxX: 0.4,
      parallaxY: -0.2,
      portalProgress: 0,
      portalTarget: null,
    });
    const camMid = buildEyeCamera({
      width: 1440,
      height: 900,
      parallaxX: 0,
      parallaxY: 0,
      portalProgress: 0.65,
      portalTarget: { x: 0.9, y: -0.35, z: -0.08 },
    });
    assert.ok(camMid.eye.z < camIdle.eye.z, 'Portal camera must fly forward along spline');

    const vp = buildViewProjMatrix(camIdle, 1440, 900);
    const origin = projectPoint3D({ x: 0, y: 0, z: 0 }, vp, 1440, 900);
    assert.equal(origin.visible, true);
    assert.ok(Number.isFinite(origin.x) && Number.isFinite(origin.y));

    const bez = evalCubicBezier3D(
      { x: 0, y: 0, z: 0 },
      { x: 0, y: 1, z: 1 },
      { x: 1, y: 1, z: 2 },
      { x: 1, y: 0, z: 3 },
      0.5,
    );
    assert.ok(bez.y > 0.5 && bez.z > 1);

    const curl = sampleLiquidCurlOffset({ x: 0.3, y: -0.2, z: 0.1 }, 1.5, 0.02);
    assert.ok(Number.isFinite(curl.x) && Number.isFinite(curl.y) && Number.isFinite(curl.z));
  });

  it('morphs SVG almond aperture from closed cyan seam (0) to open peripheral vignette (1)', () => {
    const closed = buildApertureMaskPaths(0);
    const mid = buildApertureMaskPaths(0.45);
    const open = buildApertureMaskPaths(1);

    assert.equal(closed.seamOpacity, 1);
    assert.equal(open.seamOpacity, 0);
    assert.ok(mid.topY < closed.topY && mid.botY > closed.botY);
    assert.ok(open.topY < mid.topY && open.botY > mid.botY);
    assert.ok(open.vignetteOpacity > closed.vignetteOpacity);

    const reticle = buildEyeReticleMarkup({ state: 'tracking', reducedMotion: false });
    assert.ok(reticle.includes('#00e5ff'));
    assert.ok(reticle.includes('data-motion="active"'));
  });

  it('converges critically damped springs and classifies pinch & swipe gestures', () => {
    let st = { value: 0, velocity: 0 };
    for (let i = 0; i < 80; i++) {
      st = stepSpring(st, 1, EYE_SPRINGS.aperture, 1 / 60);
    }
    assert.equal(isSpringSettled(st, 1, 0.02), true);
    const stops = sampleSpringProgress(EYE_SPRINGS.sheet, 16);
    assert.equal(stops[0], 0);
    assert.equal(stops[stops.length - 1], 1);

    assert.equal(classifyPinch(200, 130).kind, 'in');
    assert.equal(classifyPinch(200, 290).kind, 'out');
    assert.equal(classifyPinch(200, 205).kind, 'none');

    assert.equal(classifySwipe(110, 10, 240), 'right');
    assert.equal(classifySwipe(-120, 8, 220), 'left');
    assert.equal(classifySwipe(8, 120, 260), 'down');
    assert.equal(classifySwipe(10, -100, 200), 'up');
    assert.equal(classifySwipe(150, 0, 900), null);
    assert.equal(classifySwipe(30, 0, 120), null);
  });

  it('contains valid GLSL ES 3.00 curl-noise & Kawase bloom shaders and Phase 1.5 design tokens', () => {
    for (const src of [
      FILAMENT_VERT_SHADER,
      FILAMENT_FRAG_SHADER,
      BRIGHT_FRAG_SHADER,
      KAWASE_FRAG_SHADER,
      COMPOSITE_FRAG_SHADER,
      DIAG_FRAG_SHADER,
    ]) {
      assert.ok(src.startsWith('#version 300 es'));
    }
    assert.ok(FILAMENT_VERT_SHADER.includes('curlFlow'));
    assert.ok(FILAMENT_VERT_SHADER.includes('u_viewProj'));
    assert.ok(FILAMENT_FRAG_SHADER.includes('abs(v_edgeDist)'), 'Ribbon edge abs() must run per-fragment');
    assert.ok(COMPOSITE_FRAG_SHADER.includes('u_bloomStrength'));
    assert.ok(DIAG_FRAG_SHADER.includes('vec4(1.0, 1.0, 1.0, 1.0)'), 'Diag shader must output solid #FFFFFF alpha=1.0');
    assert.equal(typeof buildHubCornerVines, 'function');

    const glRendererSrc = fs.readFileSync(path.join(EYE_ROOT, 'src', 'graphics', 'webgl2-filaments.ts'), 'utf8');
    assert.ok(glRendererSrc.includes('FRAMEBUFFER_COMPLETE'), 'WebGL2 renderer must verify RGBA8 FBO completeness');
    assert.ok(!glRendererSrc.includes('RGBA16F'), 'WebGL2 renderer must not assume unverified float FBOs');
    assert.ok(glRendererSrc.includes('unbindTextureUnits'), 'WebGL2 renderer must break cross-frame texture/FBO feedback loops');
    assert.ok(glRendererSrc.includes('bindAttribLocation'), 'WebGL2 renderer must pin attrib locations before linkProgram');
    assert.ok(glRendererSrc.includes('TEXTURE_MAX_LEVEL'), 'WebGL2 FBO textures must pin TEXTURE_MAX_LEVEL=0');
    assert.ok(glRendererSrc.includes('readPixels'), 'WebGL2 init must self-test solid white test ribbon via readPixels');

    const tokensCss = fs.readFileSync(path.join(EYE_ROOT, 'styles', 'design-tokens.css'), 'utf8');
    // Phase 1.8 Design Lab ("Darkroom Instrument") intentionally replaces #000000/#00e5ff skin tokens.
    assert.ok(tokensCss.includes('#060709'));
    assert.ok(tokensCss.includes('#f2efe9'));
    assert.ok(tokensCss.includes('#a4abb6'));
    assert.ok(tokensCss.includes('#e5a94c'));
    assert.ok(tokensCss.includes('@property'));
    assert.ok(tokensCss.includes('prefers-reduced-motion'));

    const eyeCss = fs.readFileSync(path.join(EYE_ROOT, 'styles', 'eye.css'), 'utf8');
    assert.ok(eyeCss.includes('eye-chronicle-column'));
    assert.ok(eyeCss.includes('eye-impulse-bar'));
    assert.ok(eyeCss.includes('liquid-glass'));
    assert.ok(eyeCss.includes('eye-hub-vines'));
    assert.ok(eyeCss.includes('eye-gl-diag'));
    assert.ok(eyeCss.includes('@supports not ((backdrop-filter: blur(1px))'));
    assert.ok(eyeCss.includes('prefers-reduced-motion: no-preference'));
    assert.ok(eyeCss.includes('[data-reduced-motion="true"]'), 'In-app reduced motion toggle must gate CSS animations');
    assert.ok(eyeCss.includes('.eye-portal-streak.is-active'));
    assert.ok(eyeCss.includes('.pulse-wide-bloom'));
  });

  it('probes WebGL2 and Canvas2D on separate canvases, clears [K] circle overlap, and fits 390px status copy', () => {
    const created: Array<{ requested: string[] }> = [];
    let loseCalled = false;
    const hw = probeEyeHardware({
      document: {
        createElement: () => {
          const rec = { requested: [] as string[] };
          created.push(rec);
          return {
            getContext: (id: string) => {
              rec.requested.push(id);
              // Simulate real HTML5 spec: a single canvas cannot hold both webgl2 and 2d.
              if (rec.requested.length > 1) return null;
              if (id === 'webgl2') {
                return {
                  getExtension: () => ({
                    loseContext: () => {
                      loseCalled = true;
                    },
                  }),
                };
              }
              return {};
            },
          };
        },
      },
      innerWidth: 390,
      innerHeight: 844,
    });
    assert.equal(created.length, 2, 'WebGL2 and Canvas2D must be probed on separate canvas elements');
    assert.equal(hw.webgl2, true);
    assert.equal(hw.canvas2d, true);
    assert.equal(loseCalled, true, 'Probe WebGL2 context must be released via WEBGL_lose_context');

    const vinesSrc = fs.readFileSync(path.join(EYE_ROOT, 'src', 'ui', 'vines.ts'), 'utf8');
    assert.ok(!vinesSrc.includes("cx: '380', cy: '50'"), 'Hollow circle overlapping [K] must stay removed');
    assert.equal(typeof buildVineOverLayer, 'function');

    assert.ok(OBSERVER_CORE_LINES.pure_harness_ready.length <= 36);
    assert.ok(OBSERVER_CORE_LINES.workshop_bridge_ready.length <= 36);
    for (const q of WORKSHOP_BRIDGE_QUIP_POOL) {
      assert.ok(q.length <= 36, `Bridge status quip too wide for 390px: ${q}`);
    }
  });
});
