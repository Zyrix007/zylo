/**
 * Mobile-safe 3-plane 3D WebGL2 (GLSL ES 3.00) knotted-void renderer (zero Three.js, zero runtime deps).
 * Hardened for real Android Chrome (Adreno / Mali / PowerVR):
 * - Explicit gl.bindAttribLocation() BEFORE linkProgram() on every program (no cross-program slot drift).
 * - Unbinds TEXTURE0 and TEXTURE1 after composite pass & before binding sceneFbo (fixes silent mobile feedback-loop drops).
 * - TEXTURE_MAX_LEVEL = 0 + RGBA8 / UNSIGNED_BYTE + gl.checkFramebufferStatus() === gl.FRAMEBUFFER_COMPLETE.
 * - alpha: false, premultipliedAlpha: false, explicit state resets (no cull/scissor/stencil/depth).
 * - Built-in startup solid #FFFFFF (alpha=1.0) test ribbon readPixels() verification:
 *   * Test A (direct-to-screen): throws if blank so fallback-controller steps immediately to Canvas2D.
 *   * Test B (bloom FBO round-trip): disables bloom FBOs permanently if blank, keeping direct WebGL2 visible.
 * - Optional `?gl_diag=1` renders the solid bright #FFFFFF test ribbon live across screen center + exposes diagnostics.
 */
import {
  buildNodeMembraneRing3D,
  buildTopology3DFilaments,
  hitTestNode,
  projectNodes3D,
  type EyeRenderState,
  type ProjectedNode,
  type TopologyGraph,
} from './topology.js';
import type { Vec3 } from './math3d.js';
import {
  BRIGHT_FRAG_SHADER,
  COMPOSITE_FRAG_SHADER,
  DIAG_FRAG_SHADER,
  FILAMENT_FRAG_SHADER,
  FILAMENT_VERT_SHADER,
  HAZE_FRAG_SHADER,
  KAWASE_FRAG_SHADER,
  QUAD_VERT_SHADER,
} from './webgl2-shaders.js';

export interface EyeRendererInstance {
  readonly mode: 'webgl2' | 'canvas2d' | 'plain_text';
  render(state: EyeRenderState): void;
  dispose(): void;
}

export interface RendererCallbacks {
  readonly onNodeSelect: (nodeId: string) => void;
  readonly onContextLost?: () => void;
  readonly onProjectedNodes?: (nodes: readonly ProjectedNode[], width: number, height: number) => void;
}

export interface Webgl2DiagInfo {
  readonly gpuRenderer: string;
  readonly fboStatus: string;
  readonly directTestRgb: readonly [number, number, number];
  readonly bloomTestRgb: readonly [number, number, number];
  readonly bloomEnabled: boolean;
  readonly glError: number;
  readonly diagRibbonVisible: boolean;
}

interface RenderTarget {
  readonly fbo: WebGLFramebuffer;
  readonly tex: WebGLTexture;
  readonly width: number;
  readonly height: number;
}

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('WebGL2 shader allocation failed.');
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader) ?? 'compile error';
    gl.deleteShader(shader);
    throw new Error(`WebGL2 shader error: ${info}`);
  }
  return shader;
}

function linkProgram(
  gl: WebGL2RenderingContext,
  vertSrc: string,
  fragSrc: string,
  attribBindings: ReadonlyArray<readonly [number, string]>,
): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
  const prog = gl.createProgram();
  if (!prog) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    throw new Error('WebGL2 program allocation failed.');
  }
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  for (const [loc, name] of attribBindings) {
    gl.bindAttribLocation(prog, loc, name);
  }
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(prog) ?? 'link error';
    gl.deleteProgram(prog);
    throw new Error(`WebGL2 link error: ${info}`);
  }
  return prog;
}

function unbindTextureUnits(gl: WebGL2RenderingContext): void {
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, null);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, null);
}

function deleteTarget(gl: WebGL2RenderingContext, t: RenderTarget | null): void {
  if (!t) return;
  unbindTextureUnits(gl);
  gl.deleteFramebuffer(t.fbo);
  gl.deleteTexture(t.tex);
}

function createVerifiedTarget(gl: WebGL2RenderingContext, width: number, height: number): RenderTarget {
  unbindTextureUnits(gl);
  const tex = gl.createTexture();
  const fbo = gl.createFramebuffer();
  if (!tex || !fbo) {
    if (tex) gl.deleteTexture(tex);
    if (fbo) gl.deleteFramebuffer(fbo);
    throw new Error('WebGL2 framebuffer allocation failed.');
  }

  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_BASE_LEVEL, 0);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, 0);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);

  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.bindTexture(gl.TEXTURE_2D, null);

  if (status !== gl.FRAMEBUFFER_COMPLETE) {
    gl.deleteFramebuffer(fbo);
    gl.deleteTexture(tex);
    throw new Error(`WebGL2 RGBA8 framebuffer incomplete (status=0x${status.toString(16)}).`);
  }

  return { fbo, tex, width, height };
}

function resetDrawState(gl: WebGL2RenderingContext): void {
  gl.disable(gl.DEPTH_TEST);
  gl.disable(gl.CULL_FACE);
  gl.disable(gl.SCISSOR_TEST);
  gl.disable(gl.STENCIL_TEST);
  gl.colorMask(true, true, true, true);
}

interface StaticMesh {
  readonly triVerts: Float32Array;
  readonly triCount: number;
  readonly pointVerts: Float32Array;
  readonly pointCount: number;
  readonly activeEdgeFlags: ReadonlyArray<{ nodeFrom: string; nodeTo: string; startVert: number; vertCount: number }>;
  readonly membraneRanges: ReadonlyArray<{ nodeId: string; startVert: number; vertCount: number }>;
}

// Interleaved layout: [x, y, z, phase, r, g, b, a, edgeActive, branchIdx, signedEdge, planeTier] = 12 floats
const STRIDE_FLOATS = 12;

function appendRibbon(
  arr: number[],
  points: readonly Vec3[],
  halfWidth: number,
  plane: 0 | 1 | 2,
  r: number,
  g: number,
  b: number,
  baseAlpha: number,
  branchIdx: number,
  taperEnds: boolean,
): void {
  const n = points.length;
  if (n < 2) return;
  const push = (p: Vec3, phase: number, alpha: number, edgeSign: number): void => {
    arr.push(p.x, p.y, p.z, phase, r, g, b, alpha, 0, branchIdx, edgeSign, plane);
  };

  for (let i = 0; i < n - 1; i++) {
    const p0 = points[i]!;
    const p1 = points[i + 1]!;
    const prev = points[Math.max(0, i - 1)]!;
    const next = points[Math.min(n - 1, i + 2)]!;

    let tx0 = p1.x - prev.x;
    let ty0 = p1.y - prev.y;
    const l0 = Math.hypot(tx0, ty0) || 1;
    tx0 /= l0;
    ty0 /= l0;
    const nx0 = -ty0;
    const ny0 = tx0;

    let tx1 = next.x - p0.x;
    let ty1 = next.y - p0.y;
    const l1 = Math.hypot(tx1, ty1) || 1;
    tx1 /= l1;
    ty1 /= l1;
    const nx1 = -ty1;
    const ny1 = tx1;

    const ph0 = i / Math.max(1, n - 1);
    const ph1 = (i + 1) / Math.max(1, n - 1);
    const w0 = halfWidth * (taperEnds ? 0.65 + 0.35 * Math.sin(ph0 * Math.PI) : 1);
    const w1 = halfWidth * (taperEnds ? 0.65 + 0.35 * Math.sin(ph1 * Math.PI) : 1);
    const a0 = taperEnds ? baseAlpha * Math.max(0.16, 1 - Math.pow(ph0, 1.8) * 0.84) : baseAlpha;
    const a1 = taperEnds ? baseAlpha * Math.max(0.16, 1 - Math.pow(ph1, 1.8) * 0.84) : baseAlpha;

    const p0L: Vec3 = { x: p0.x + nx0 * w0, y: p0.y + ny0 * w0, z: p0.z };
    const p0R: Vec3 = { x: p0.x - nx0 * w0, y: p0.y - ny0 * w0, z: p0.z };
    const p1L: Vec3 = { x: p1.x + nx1 * w1, y: p1.y + ny1 * w1, z: p1.z };
    const p1R: Vec3 = { x: p1.x - nx1 * w1, y: p1.y - ny1 * w1, z: p1.z };

    push(p0L, ph0, a0, 1);
    push(p0R, ph0, a0, -1);
    push(p1L, ph1, a1, 1);
    push(p1L, ph1, a1, 1);
    push(p0R, ph0, a0, -1);
    push(p1R, ph1, a1, -1);
  }
}

function buildGeometryBuffers(graph: TopologyGraph, width: number, height: number): StaticMesh {
  const aspect = width / Math.max(1, height);
  const triData: number[] = [];
  const pointData: number[] = [];
  const activeEdgeFlags: Array<{ nodeFrom: string; nodeTo: string; startVert: number; vertCount: number }> = [];
  const membraneRanges: Array<{ nodeId: string; startVert: number; vertCount: number }> = [];

  const strands = buildTopology3DFilaments(graph, width, height);
  const ordered = [...strands].sort((a, b) => (a.plane ?? 2) - (b.plane ?? 2));

  for (const st of ordered) {
    const startVert = triData.length / STRIDE_FLOATS;
    const plane: 0 | 1 | 2 = st.plane ?? (st.isAmbientTendril ? 1 : 2);
    const isTendril = Boolean(st.isAmbientTendril);

    let r = 0.94;
    let g = 0.96;
    let b = 0.99;
    let alpha = 0.36;
    let widthWorld = st.ribbonWidth ?? 0.012;

    if (plane === 0) {
      r = 0.44;
      g = 0.5;
      b = 0.58;
      alpha = 0.18;
      widthWorld = st.ribbonWidth ?? 0.072;
    } else if (plane === 1) {
      r = 0.72;
      g = 0.76;
      b = 0.82;
      alpha = isTendril ? 0.28 : 0.34;
      widthWorld = st.ribbonWidth ?? 0.024;
    } else {
      r = 0.97;
      g = 0.98;
      b = 1.0;
      alpha = isTendril ? 0.38 : 0.44 + (st.strandIndex % 2) * 0.1;
      widthWorld = st.ribbonWidth ?? 0.012;
    }

    appendRibbon(
      triData,
      st.points,
      widthWorld,
      plane,
      r,
      g,
      b,
      alpha,
      st.branchIndex,
      isTendril && st.edgeId.startsWith('tendril_'),
    );

    activeEdgeFlags.push({
      nodeFrom: st.fromId,
      nodeTo: st.toId,
      startVert,
      vertCount: triData.length / STRIDE_FLOATS - startVert,
    });

    if (plane >= 1 && st.strandIndex === 0) {
      const n = st.points.length;
      for (const frac of [0.22, 0.52, 0.8]) {
        const pt = st.points[Math.min(n - 1, Math.floor(frac * (n - 1)))]!;
        pointData.push(pt.x, pt.y, pt.z, frac, 0.96, 0.98, 1.0, plane === 2 ? 0.72 : 0.4, 0, st.branchIndex, 0, plane);
      }
    }
  }

  for (const node of graph.nodes) {
    const startVert = triData.length / STRIDE_FLOATS;
    const isPupil = Boolean(node.isPupil);
    const branchIdx = graph.nodes.indexOf(node);
    for (let s = 0; s < Math.min(4, node.ring_strands); s++) {
      const ring = buildNodeMembraneRing3D(node, s * 2, width, height, 44);
      const alpha = isPupil ? 0.28 - s * 0.04 : 0.2 - s * 0.03;
      appendRibbon(triData, ring, isPupil ? 0.012 : 0.009, 2, 0.94, 0.96, 1.0, Math.max(0.06, alpha), branchIdx, false);
    }
    membraneRanges.push({
      nodeId: node.id,
      startVert,
      vertCount: triData.length / STRIDE_FLOATS - startVert,
    });
  }

  for (let i = 0; i < 48; i++) {
    const phi = i * 2.39996;
    const rad = 0.75 + ((i * 13) % 15) * 0.16;
    const x = Math.cos(phi) * rad * (aspect < 0.72 ? 0.9 : 1.3);
    const y = Math.sin(phi) * rad * 1.0;
    const z = -0.25 - ((i * 11) % 9) * 0.22;
    pointData.push(x, y, z, (i % 10) / 10, 0.85, 0.88, 0.94, 0.26, 0, i % 6, 0, 1);
  }

  return {
    triVerts: new Float32Array(triData),
    triCount: triData.length / STRIDE_FLOATS,
    pointVerts: new Float32Array(pointData),
    pointCount: pointData.length / STRIDE_FLOATS,
    activeEdgeFlags,
    membraneRanges,
  };
}

function readCenterPixel(gl: WebGL2RenderingContext, w: number, h: number): [number, number, number] {
  const px = new Uint8Array(4);
  gl.readPixels(Math.floor(w * 0.5), Math.floor(h * 0.5), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  return [px[0] ?? 0, px[1] ?? 0, px[2] ?? 0];
}

export function createWebgl2Renderer(
  host: HTMLElement,
  graph: TopologyGraph,
  callbacks: RendererCallbacks,
): EyeRendererInstance {
  const diagEnabled =
    typeof globalThis.location !== 'undefined' &&
    new URLSearchParams(globalThis.location.search).get('gl_diag') === '1';

  const canvas = document.createElement('canvas');
  canvas.className = 'eye-surface-canvas';
  canvas.setAttribute('aria-label', 'Zylo 3D knotted-void neural canvas (WebGL2)');
  canvas.setAttribute('data-renderer', 'webgl2');
  host.appendChild(canvas);

  const gl = canvas.getContext('webgl2', {
    antialias: true,
    alpha: false,
    premultipliedAlpha: false,
    powerPreference: 'default',
    preserveDrawingBuffer: false,
  });
  if (!gl) {
    host.removeChild(canvas);
    throw new Error('WebGL2 context unavailable.');
  }

  const filBindings: ReadonlyArray<readonly [number, string]> = [
    [0, 'a_pos'],
    [1, 'a_phase'],
    [2, 'a_color'],
    [3, 'a_meta'],
  ];
  const quadBindings: ReadonlyArray<readonly [number, string]> = [[0, 'a_quad']];

  let filProg: WebGLProgram;
  let hazeProg: WebGLProgram;
  let diagProg: WebGLProgram;
  let brightProg: WebGLProgram;
  let kawaseProg: WebGLProgram;
  let compProg: WebGLProgram;
  let triVao: WebGLVertexArrayObject;
  let triBuf: WebGLBuffer;
  let pointVao: WebGLVertexArrayObject;
  let pointBuf: WebGLBuffer;
  let quadVao: WebGLVertexArrayObject;
  let quadBuf: WebGLBuffer;
  let diagVao: WebGLVertexArrayObject;
  let diagBuf: WebGLBuffer;
  let bloomSupported = true;
  let diagInfo: Webgl2DiagInfo | null = null;

  try {
    filProg = linkProgram(gl, FILAMENT_VERT_SHADER, FILAMENT_FRAG_SHADER, filBindings);
    hazeProg = linkProgram(gl, QUAD_VERT_SHADER, HAZE_FRAG_SHADER, quadBindings);
    diagProg = linkProgram(gl, QUAD_VERT_SHADER, DIAG_FRAG_SHADER, quadBindings);
    brightProg = linkProgram(gl, QUAD_VERT_SHADER, BRIGHT_FRAG_SHADER, quadBindings);
    kawaseProg = linkProgram(gl, QUAD_VERT_SHADER, KAWASE_FRAG_SHADER, quadBindings);
    compProg = linkProgram(gl, QUAD_VERT_SHADER, COMPOSITE_FRAG_SHADER, quadBindings);

    const mkVaoBuf = (): [WebGLVertexArrayObject, WebGLBuffer] => {
      const vao = gl.createVertexArray();
      const buf = gl.createBuffer();
      if (!vao || !buf) throw new Error('WebGL2 buffer allocation failed.');
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      const stride = STRIDE_FLOATS * 4;
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 1, gl.FLOAT, false, stride, 12);
      gl.enableVertexAttribArray(2);
      gl.vertexAttribPointer(2, 4, gl.FLOAT, false, stride, 16);
      gl.enableVertexAttribArray(3);
      gl.vertexAttribPointer(3, 4, gl.FLOAT, false, stride, 32);
      gl.bindVertexArray(null);
      return [vao, buf];
    };

    [triVao, triBuf] = mkVaoBuf();
    [pointVao, pointBuf] = mkVaoBuf();

    const qVao = gl.createVertexArray();
    const qBuf = gl.createBuffer();
    if (!qVao || !qBuf) throw new Error('WebGL2 quad allocation failed.');
    quadVao = qVao;
    quadBuf = qBuf;
    gl.bindVertexArray(quadVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW,
    );
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    // Solid bright #FFFFFF (alpha 1.0) horizontal test ribbon at NDC center ([-0.92..0.92, -0.05..0.05])
    const dVao = gl.createVertexArray();
    const dBuf = gl.createBuffer();
    if (!dVao || !dBuf) throw new Error('WebGL2 diag ribbon allocation failed.');
    diagVao = dVao;
    diagBuf = dBuf;
    gl.bindVertexArray(diagVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, diagBuf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-0.92, -0.05, 0.92, -0.05, -0.92, 0.05, -0.92, 0.05, 0.92, -0.05, 0.92, 0.05]),
      gl.STATIC_DRAW,
    );
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    // --- TEST A: Direct-to-screen solid #FFFFFF alpha=1.0 test ribbon readPixels() verification ---
    canvas.width = 64;
    canvas.height = 64;
    resetDrawState(gl);
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, 64, 64);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(diagProg);
    gl.bindVertexArray(diagVao);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    const directRgb = readCenterPixel(gl, 64, 64);
    if (directRgb[0] < 200 || directRgb[1] < 200 || directRgb[2] < 200) {
      throw new Error(`WebGL2 direct #FFFFFF ribbon test failed (rgb=${directRgb.join(',')}).`);
    }

    // --- TEST B: RGBA8 FBO + composite round-trip readPixels() verification ---
    let bloomRgb: [number, number, number] = [0, 0, 0];
    let fboStatus = 'UNCHECKED';
    try {
      const pScene = createVerifiedTarget(gl, 64, 64);
      const pBloom = createVerifiedTarget(gl, 32, 32);
      fboStatus = 'FRAMEBUFFER_COMPLETE';
      try {
        unbindTextureUnits(gl);
        gl.bindFramebuffer(gl.FRAMEBUFFER, pScene.fbo);
        gl.viewport(0, 0, 64, 64);
        gl.clearColor(0, 0, 0, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.useProgram(diagProg);
        gl.bindVertexArray(diagVao);
        gl.drawArrays(gl.TRIANGLES, 0, 6);

        gl.bindFramebuffer(gl.FRAMEBUFFER, pBloom.fbo);
        gl.viewport(0, 0, 32, 32);
        gl.clearColor(0, 0, 0, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);

        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, 64, 64);
        gl.clearColor(0, 0, 0, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.useProgram(compProg);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, pScene.tex);
        gl.uniform1i(gl.getUniformLocation(compProg, 'u_scene'), 0);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, pBloom.tex);
        gl.uniform1i(gl.getUniformLocation(compProg, 'u_bloom'), 1);
        gl.uniform1f(gl.getUniformLocation(compProg, 'u_bloomStrength'), 0.0);
        gl.uniform1f(gl.getUniformLocation(compProg, 'u_opacity'), 1.0);
        gl.uniform1f(gl.getUniformLocation(compProg, 'u_vignetteStrength'), 0.0);
        gl.uniform1f(gl.getUniformLocation(compProg, 'u_time'), 0.0);
        gl.uniform2f(gl.getUniformLocation(compProg, 'u_resolution'), 64.0, 64.0);
        gl.uniform1f(gl.getUniformLocation(compProg, 'u_refractStrength'), 0.0);
        gl.bindVertexArray(quadVao);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        unbindTextureUnits(gl);
        bloomRgb = readCenterPixel(gl, 64, 64);
        if (bloomRgb[0] < 200 || bloomRgb[1] < 200 || bloomRgb[2] < 200) {
          bloomSupported = false;
        }
      } finally {
        deleteTarget(gl, pScene);
        deleteTarget(gl, pBloom);
      }
    } catch {
      fboStatus = 'INCOMPLETE_DIRECT_ONLY';
      bloomSupported = false;
    }

    const glErr = gl.getError();
    const dbgExt = gl.getExtension('WEBGL_debug_renderer_info');
    const gpuRenderer = dbgExt
      ? String(gl.getParameter(dbgExt.UNMASKED_RENDERER_WEBGL))
      : String(gl.getParameter(gl.RENDERER));

    diagInfo = {
      gpuRenderer,
      fboStatus,
      directTestRgb: directRgb,
      bloomTestRgb: bloomRgb,
      bloomEnabled: bloomSupported,
      glError: glErr,
      diagRibbonVisible: diagEnabled,
    };
    (globalThis as Record<string, unknown>)['__ZYLO_GL_DIAG__'] = diagInfo;
    gl.bindVertexArray(null);
  } catch (err) {
    host.removeChild(canvas);
    throw err;
  }

  let diagBadge: HTMLPreElement | null = null;
  if (diagEnabled && diagInfo) {
    diagBadge = document.createElement('pre');
    diagBadge.className = 'eye-gl-diag';
    diagBadge.textContent =
      `GL_DIAG\n` +
      `gpu=${diagInfo.gpuRenderer}\n` +
      `fbo=${diagInfo.fboStatus} bloom=${diagInfo.bloomEnabled}\n` +
      `directRGB=${diagInfo.directTestRgb.join(',')} bloomRGB=${diagInfo.bloomTestRgb.join(',')}\n` +
      `glErr=0x${diagInfo.glError.toString(16)}`;
    (host.parentElement ?? host).appendChild(diagBadge);
  }

  const uFil = {
    viewProj: gl.getUniformLocation(filProg, 'u_viewProj'),
    time: gl.getUniformLocation(filProg, 'u_time'),
    flowAmp: gl.getUniformLocation(filProg, 'u_flowAmp'),
    pulsePhase: gl.getUniformLocation(filProg, 'u_pulsePhase'),
    waveProgress: gl.getUniformLocation(filProg, 'u_waveProgress'),
    waveActiveBranch: gl.getUniformLocation(filProg, 'u_waveActiveBranch'),
    energy: gl.getUniformLocation(filProg, 'u_energy'),
    pointSize: gl.getUniformLocation(filProg, 'u_pointSize'),
    isPoints: gl.getUniformLocation(filProg, 'u_isPoints'),
  };
  const uHaze = { opacity: gl.getUniformLocation(hazeProg, 'u_opacity') };
  const uBright = {
    tex: gl.getUniformLocation(brightProg, 'u_tex'),
    texel: gl.getUniformLocation(brightProg, 'u_texel'),
    threshold: gl.getUniformLocation(brightProg, 'u_threshold'),
  };
  const uKawase = {
    tex: gl.getUniformLocation(kawaseProg, 'u_tex'),
    texel: gl.getUniformLocation(kawaseProg, 'u_texel'),
    offset: gl.getUniformLocation(kawaseProg, 'u_offset'),
  };
  const uComp = {
    scene: gl.getUniformLocation(compProg, 'u_scene'),
    bloom: gl.getUniformLocation(compProg, 'u_bloom'),
    bloomStrength: gl.getUniformLocation(compProg, 'u_bloomStrength'),
    opacity: gl.getUniformLocation(compProg, 'u_opacity'),
    vignetteStrength: gl.getUniformLocation(compProg, 'u_vignetteStrength'),
    time: gl.getUniformLocation(compProg, 'u_time'),
    resolution: gl.getUniformLocation(compProg, 'u_resolution'),
    refractStrength: gl.getUniformLocation(compProg, 'u_refractStrength'),
  };

  let sceneFbo: RenderTarget | null = null;
  let brightFbo: RenderTarget | null = null;
  let blurFboA: RenderTarget | null = null;
  let blurFboB: RenderTarget | null = null;
  let mesh: StaticMesh | null = null;
  let lastMeshKey = '';
  let lastActiveKey = '';
  let lastNodes: ProjectedNode[] = [];
  let cachedTriVerts: Float32Array | null = null;

  const rebuildTargets = (cw: number, ch: number): void => {
    deleteTarget(gl, sceneFbo);
    deleteTarget(gl, brightFbo);
    deleteTarget(gl, blurFboA);
    deleteTarget(gl, blurFboB);
    sceneFbo = null;
    brightFbo = null;
    blurFboA = null;
    blurFboB = null;
    if (!bloomSupported) return;
    try {
      const bw = Math.max(64, Math.floor(cw * 0.5));
      const bh = Math.max(64, Math.floor(ch * 0.5));
      const qw = Math.max(32, Math.floor(cw * 0.25));
      const qh = Math.max(32, Math.floor(ch * 0.25));
      sceneFbo = createVerifiedTarget(gl, cw, ch);
      brightFbo = createVerifiedTarget(gl, bw, bh);
      blurFboA = createVerifiedTarget(gl, qw, qh);
      blurFboB = createVerifiedTarget(gl, qw, qh);
    } catch {
      deleteTarget(gl, sceneFbo);
      deleteTarget(gl, brightFbo);
      deleteTarget(gl, blurFboA);
      deleteTarget(gl, blurFboB);
      sceneFbo = null;
      brightFbo = null;
      blurFboA = null;
      blurFboB = null;
      bloomSupported = false;
    }
  };

  const ensureGeometry = (width: number, height: number): void => {
    const key = `${width < height ? 'P' : 'L'}:${Math.round(width / 32)}:${Math.round(height / 32)}`;
    if (mesh && key === lastMeshKey) return;
    lastMeshKey = key;
    mesh = buildGeometryBuffers(graph, width, height);
    cachedTriVerts = new Float32Array(mesh.triVerts);
    lastActiveKey = '';

    gl.bindBuffer(gl.ARRAY_BUFFER, pointBuf);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.pointVerts, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, triBuf);
    gl.bufferData(gl.ARRAY_BUFFER, cachedTriVerts, gl.DYNAMIC_DRAW);
  };

  const syncHighlightColors = (focusId: string | null, errorMode: boolean): void => {
    if (!mesh || !cachedTriVerts) return;
    const key = `${focusId ?? 'none'}:${errorMode ? 'err' : 'ok'}`;
    if (key === lastActiveKey) return;
    lastActiveKey = key;

    cachedTriVerts.set(mesh.triVerts);
    const setVertColor = (vIdx: number, r: number, g: number, b: number, aScale: number, edgeFlag: number): void => {
      const o = vIdx * STRIDE_FLOATS;
      cachedTriVerts![o + 4] = r;
      cachedTriVerts![o + 5] = g;
      cachedTriVerts![o + 6] = b;
      cachedTriVerts![o + 7] = Math.min(0.95, cachedTriVerts![o + 7]! * aScale);
      cachedTriVerts![o + 8] = edgeFlag;
    };

    if (errorMode) {
      const count = cachedTriVerts.length / STRIDE_FLOATS;
      for (let v = 0; v < count; v++) {
        setVertColor(v, 0.29, 0.31, 0.35, 0.65, 0);
      }
    } else if (focusId) {
      for (const e of mesh.activeEdgeFlags) {
        if (e.nodeFrom !== focusId && e.nodeTo !== focusId) continue;
        for (let v = e.startVert; v < e.startVert + e.vertCount; v++) {
          setVertColor(v, 0.72, 0.96, 1.0, 1.25, 1);
        }
      }
      for (const m of mesh.membraneRanges) {
        if (m.nodeId !== focusId) continue;
        for (let v = m.startVert; v < m.startVert + m.vertCount; v++) {
          setVertColor(v, 0.14, 0.91, 1.0, 1.35, 1);
        }
      }
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, triBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, cachedTriVerts);
  };

  const drawSceneGeometry = (
    viewProj: Float32Array,
    timeSec: number,
    flowAmp: number,
    pulsePhase: number,
    waveProg: number,
    focusId: string | null,
    energy: number,
    dpr: number,
    hazeOpacity: number,
    errorMode: boolean,
  ): void => {
    resetDrawState(gl);
    gl.disable(gl.BLEND);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);

    // Subtle airy-void-haze gradient base
    gl.useProgram(hazeProg);
    if (uHaze.opacity) gl.uniform1f(uHaze.opacity, hazeOpacity);
    gl.bindVertexArray(quadVao);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    gl.useProgram(filProg);
    if (uFil.viewProj) gl.uniformMatrix4fv(uFil.viewProj, false, viewProj);
    if (uFil.time) gl.uniform1f(uFil.time, timeSec);
    if (uFil.flowAmp) gl.uniform1f(uFil.flowAmp, flowAmp);
    if (uFil.pulsePhase) gl.uniform1f(uFil.pulsePhase, pulsePhase);
    if (uFil.waveProgress) gl.uniform1f(uFil.waveProgress, waveProg);
    if (uFil.waveActiveBranch) gl.uniform1f(uFil.waveActiveBranch, focusId ? 1.0 : 0.0);
    if (uFil.energy) gl.uniform1f(uFil.energy, energy);
    if (uFil.pointSize) gl.uniform1f(uFil.pointSize, 6.4 * dpr);

    if (mesh) {
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE, gl.ONE, gl.ONE);
      if (uFil.isPoints) gl.uniform1f(uFil.isPoints, 0.0);
      gl.bindVertexArray(triVao);
      gl.drawArrays(gl.TRIANGLES, 0, mesh.triCount);

      if (!errorMode && mesh.pointCount > 0) {
        if (uFil.isPoints) gl.uniform1f(uFil.isPoints, 1.0);
        gl.bindVertexArray(pointVao);
        gl.drawArrays(gl.POINTS, 0, mesh.pointCount);
      }
      gl.disable(gl.BLEND);
    }

    if (diagEnabled) {
      gl.disable(gl.BLEND);
      gl.useProgram(diagProg);
      gl.bindVertexArray(diagVao);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }

    gl.bindVertexArray(null);
  };

  const handlePointer = (ev: PointerEvent): void => {
    if (ev.target !== canvas) return;
    const rect = canvas.getBoundingClientRect();
    const hit = hitTestNode(lastNodes, ev.clientX - rect.left, ev.clientY - rect.top);
    if (hit) callbacks.onNodeSelect(hit.node.id);
  };

  const handleContextLost = (ev: Event): void => {
    ev.preventDefault();
    callbacks.onContextLost?.();
  };

  canvas.addEventListener('pointerdown', handlePointer);
  canvas.addEventListener('webglcontextlost', handleContextLost);

  return {
    mode: 'webgl2',
    render(state: EyeRenderState): void {
      const rect = host.getBoundingClientRect();
      const width = Math.max(120, Math.round(rect.width || host.clientWidth || 640));
      const height = Math.max(120, Math.round(rect.height || host.clientHeight || 400));
      const baseDpr = state.lowPower ? 1 : Math.min(2.0, globalThis.devicePixelRatio || 1);
      const dpr = Math.max(0.75, Math.min(2.0, baseDpr * (state.dprScale ?? 1.0)));
      const cw = Math.round(width * dpr);
      const ch = Math.round(height * dpr);
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw;
        canvas.height = ch;
        rebuildTargets(cw, ch);
      }

      ensureGeometry(width, height);
      const focusId = state.hoveredNodeId ?? state.activeNodeId ?? state.portalNodeId ?? null;
      syncHighlightColors(focusId, state.errorMode);

      const { nodes, viewProj } = projectNodes3D(graph, width, height, state);
      lastNodes = nodes;
      callbacks.onProjectedNodes?.(nodes, width, height);

      const timeSec = state.paused ? 0 : state.timeSec ?? state.pulsePhase * 12;
      const aperture = state.apertureOpen ?? 1;
      const presence = state.presenceOpacity ?? (state.lowPower ? 0.1 : 0.9);
      const effectiveOpacity = Math.max(0.08, Math.min(1, presence * Math.max(0.18, aperture)));
      const burst = state.signalBurst ?? 0;
      const flowAmp = state.paused ? 0 : state.lowPower ? 0.008 : state.loading ? 0.032 : 0.018 + burst * 0.012;
      const waveProg = state.waveProgress ?? -1;
      const lowPower = Boolean(state.lowPower);
      const energy = (state.errorMode ? 0.45 : state.loading ? 1.15 : 0.72 + aperture * 0.1) + burst * 0.28;
      const useBloom =
        !lowPower &&
        !state.batterySave &&
        !state.errorMode &&
        bloomSupported &&
        Boolean(sceneFbo && brightFbo && blurFboA && blurFboB);

      // Unbind both texture units BEFORE writing into any FBO (prevents mobile feedback-loop drops).
      unbindTextureUnits(gl);

      if (!useBloom) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, cw, ch);
        drawSceneGeometry(
          viewProj,
          timeSec,
          flowAmp,
          state.pulsePhase,
          waveProg,
          focusId,
          energy * effectiveOpacity,
          dpr,
          effectiveOpacity,
          state.errorMode,
        );
        return;
      }

      // PASS 1: 3-plane knotted wiring into verified RGBA8 scene FBO
      gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFbo!.fbo);
      gl.viewport(0, 0, sceneFbo!.width, sceneFbo!.height);
      drawSceneGeometry(
        viewProj,
        timeSec,
        flowAmp,
        state.pulsePhase,
        waveProg,
        focusId,
        energy,
        dpr,
        1.0,
        state.errorMode,
      );

      // PASS 2-3: Lightweight 2-step Kawase bloom (unbind target textures cleanly between steps)
      gl.disable(gl.BLEND);
      gl.bindVertexArray(quadVao);

      gl.bindFramebuffer(gl.FRAMEBUFFER, brightFbo!.fbo);
      gl.viewport(0, 0, brightFbo!.width, brightFbo!.height);
      gl.useProgram(brightProg);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sceneFbo!.tex);
      if (uBright.tex) gl.uniform1i(uBright.tex, 0);
      if (uBright.texel) gl.uniform2f(uBright.texel, 1 / sceneFbo!.width, 1 / sceneFbo!.height);
      if (uBright.threshold) gl.uniform1f(uBright.threshold, state.loading ? 0.12 : 0.2);
      gl.drawArrays(gl.TRIANGLES, 0, 6);

      gl.useProgram(kawaseProg);
      if (uKawase.tex) gl.uniform1i(uKawase.tex, 0);
      const passes: Array<[RenderTarget, RenderTarget, number]> = [
        [brightFbo!, blurFboA!, 1.35],
        [blurFboA!, blurFboB!, 2.65],
      ];
      for (const [src, dst, offset] of passes) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo);
        gl.viewport(0, 0, dst.width, dst.height);
        gl.bindTexture(gl.TEXTURE_2D, src.tex);
        if (uKawase.texel) gl.uniform2f(uKawase.texel, 1 / src.width, 1 / src.height);
        if (uKawase.offset) gl.uniform1f(uKawase.offset, offset);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
      }

      // PASS 4: Composite to #000000 AMOLED screen & immediately unbind texture units!
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, cw, ch);
      gl.useProgram(compProg);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sceneFbo!.tex);
      if (uComp.scene) gl.uniform1i(uComp.scene, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, blurFboB!.tex);
      if (uComp.bloom) gl.uniform1i(uComp.bloom, 1);
      if (uComp.bloomStrength) gl.uniform1f(uComp.bloomStrength, state.loading ? 1.15 : 0.64 + burst * 0.24);
      if (uComp.opacity) gl.uniform1f(uComp.opacity, effectiveOpacity);
      if (uComp.vignetteStrength) gl.uniform1f(uComp.vignetteStrength, 0.3);
      if (uComp.time) gl.uniform1f(uComp.time, timeSec);
      if (uComp.resolution) gl.uniform2f(uComp.resolution, cw, ch);
      if (uComp.refractStrength) {
        const refractAmt = state.paused || lowPower ? 0.0 : 0.012;
        gl.uniform1f(uComp.refractStrength, refractAmt);
      }
      gl.drawArrays(gl.TRIANGLES, 0, 6);

      unbindTextureUnits(gl);
      gl.bindVertexArray(null);
    },
    dispose(): void {
      canvas.removeEventListener('pointerdown', handlePointer);
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      diagBadge?.remove();
      deleteTarget(gl, sceneFbo);
      deleteTarget(gl, brightFbo);
      deleteTarget(gl, blurFboA);
      deleteTarget(gl, blurFboB);
      gl.deleteBuffer(triBuf);
      gl.deleteBuffer(pointBuf);
      gl.deleteBuffer(quadBuf);
      gl.deleteBuffer(diagBuf);
      gl.deleteVertexArray(triVao);
      gl.deleteVertexArray(pointVao);
      gl.deleteVertexArray(quadVao);
      gl.deleteVertexArray(diagVao);
      gl.deleteProgram(filProg);
      gl.deleteProgram(hazeProg);
      gl.deleteProgram(diagProg);
      gl.deleteProgram(brightProg);
      gl.deleteProgram(kawaseProg);
      gl.deleteProgram(compProg);
      canvas.remove();
    },
  };
}
