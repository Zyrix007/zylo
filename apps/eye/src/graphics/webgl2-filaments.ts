/**
 * Hand-written 3D WebGL2 (GLSL ES 3.00) fluid-filament engine (zero Three.js, zero runtime deps).
 * Features:
 * - True (x, y, z) 3D perspective camera + drag/pointer/gyro parallax + Bezier portal fly-through.
 * - Real-time curl-noise liquid flow ("water-flow" filaments) wrapping hollow void cavities.
 * - Pitch-black interior void-cavity occluders keeping rings hollow & legible on #000000 AMOLED.
 * - Multi-pass additive Kawase bloom pipeline (half-res bright extract -> ping-pong blur -> composite).
 * - Mobile GPU coexistence guard: disables bloom & lowers opacity to ~13% during Play/inference.
 * - Emits `onProjectedNodes` so crisp DOM void-ring hit targets track exact 3D projections.
 */
import {
  EYE_PALETTE,
  buildNodeMembraneRing3D,
  buildTopology3DFilaments,
  getNodeWorldPos,
  getNodeWorldRadius,
  hitTestNode,
  projectNodes3D,
  type EyeRenderState,
  type ProjectedNode,
  type TopologyGraph,
} from './topology.js';
import {
  BRIGHT_FRAG_SHADER,
  COMPOSITE_FRAG_SHADER,
  FILAMENT_FRAG_SHADER,
  FILAMENT_VERT_SHADER,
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

function linkProgram(gl: WebGL2RenderingContext, vertSrc: string, fragSrc: string): WebGLProgram {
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

function createTarget(gl: WebGL2RenderingContext, width: number, height: number): RenderTarget {
  const tex = gl.createTexture();
  const fbo = gl.createFramebuffer();
  if (!tex || !fbo) throw new Error('WebGL2 framebuffer allocation failed.');

  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.bindTexture(gl.TEXTURE_2D, null);
  return { fbo, tex, width, height };
}

function deleteTarget(gl: WebGL2RenderingContext, t: RenderTarget | null): void {
  if (!t) return;
  gl.deleteFramebuffer(t.fbo);
  gl.deleteTexture(t.tex);
}

interface StaticMesh {
  readonly lineVerts: Float32Array;
  readonly lineCount: number;
  readonly pointVerts: Float32Array;
  readonly pointCount: number;
  readonly maskVerts: Float32Array;
  readonly maskCount: number;
  readonly activeEdgeFlags: ReadonlyArray<{ nodeFrom: string; nodeTo: string; startVert: number; vertCount: number }>;
  readonly membraneRanges: ReadonlyArray<{ nodeId: string; startVert: number; vertCount: number }>;
}

// Interleaved vertex layout: [x, y, z, phase, r, g, b, a, edgeActive, branchIdx, isMembrane, pulseMask] = 12 floats
const STRIDE_FLOATS = 12;

function buildGeometryBuffers(
  graph: TopologyGraph,
  width: number,
  height: number,
): StaticMesh {
  const aspect = width / Math.max(1, height);
  const spreadX = aspect < 0.72 ? 0.64 : aspect < 1 ? 0.8 : 1.08;
  const spreadY = aspect < 0.72 ? 1.18 : 1.0;

  const lineData: number[] = [];
  const pointData: number[] = [];
  const maskData: number[] = [];
  const activeEdgeFlags: Array<{ nodeFrom: string; nodeTo: string; startVert: number; vertCount: number }> = [];
  const membraneRanges: Array<{ nodeId: string; startVert: number; vertCount: number }> = [];

  const pushVert = (
    arr: number[],
    x: number,
    y: number,
    z: number,
    phase: number,
    r: number,
    g: number,
    b: number,
    a: number,
    edgeActive: number,
    branchIdx: number,
    isMembrane: number,
    pulseMask: number,
  ): void => {
    arr.push(x, y, z, phase, r, g, b, a, edgeActive, branchIdx, isMembrane, pulseMask);
  };

  // 1. Dark hollow void-cavity occluder discs behind membrane rings.
  for (const node of graph.nodes) {
    const base = getNodeWorldPos(node);
    const cx = base.x * spreadX;
    const cy = base.y * spreadY;
    const cz = base.z;
    const rad = getNodeWorldRadius(node) * (aspect < 0.72 ? 0.92 : 1.0) * 0.91;
    const segs = 36;
    for (let i = 0; i < segs; i++) {
      const t0 = (i / segs) * Math.PI * 2;
      const t1 = ((i + 1) / segs) * Math.PI * 2;
      pushVert(maskData, cx, cy, cz, 0, 0, 0, 0, 1, 0, 0, 1, 0);
      pushVert(maskData, cx + Math.cos(t0) * rad, cy + Math.sin(t0) * rad, cz, 0, 0, 0, 0, 1, 0, 0, 1, 0);
      pushVert(maskData, cx + Math.cos(t1) * rad, cy + Math.sin(t1) * rad, cz, 0, 0, 0, 0, 1, 0, 0, 1, 0);
    }
  }

  // 2. Bundled 3D cubic Bezier filament cables & ambient void tendrils.
  const strands = buildTopology3DFilaments(graph, width, height);
  for (const st of strands) {
    const startVert = lineData.length / STRIDE_FLOATS;
    const isTendril = Boolean(st.isAmbientTendril);
    const baseAlpha = isTendril ? 0.14 : 0.28 + (st.strandIndex % 3) * 0.09;
    const tone = isTendril ? 0.62 : 0.84 + (st.strandIndex % 2) * 0.1;
    const n = st.points.length;
    for (let i = 0; i < n - 1; i++) {
      const p0 = st.points[i]!;
      const p1 = st.points[i + 1]!;
      const ph0 = i / Math.max(1, n - 1);
      const ph1 = (i + 1) / Math.max(1, n - 1);
      const a0 = isTendril ? baseAlpha * (1 - ph0 * 0.92) : baseAlpha;
      const a1 = isTendril ? baseAlpha * (1 - ph1 * 0.92) : baseAlpha;
      pushVert(lineData, p0.x, p0.y, p0.z, ph0, tone, tone, tone * 1.01, a0, 0, st.branchIndex, 0, 1);
      pushVert(lineData, p1.x, p1.y, p1.z, ph1, tone, tone, tone * 1.01, a1, 0, st.branchIndex, 0, 1);
    }
    activeEdgeFlags.push({
      nodeFrom: st.fromId,
      nodeTo: st.toId,
      startVert,
      vertCount: lineData.length / STRIDE_FLOATS - startVert,
    });

    // Traveling synaptic dust & junction anchors along filament spines.
    if (!isTendril && st.strandIndex % 2 === 0) {
      for (const frac of [0.22, 0.56, 0.82]) {
        const idx = Math.min(n - 1, Math.floor(frac * (n - 1)));
        const pt = st.points[idx]!;
        pushVert(pointData, pt.x, pt.y, pt.z, frac, 0.9, 0.94, 1.0, 0.62, 0, st.branchIndex, 0, 1);
      }
    }
  }

  // 3. Organic multi-strand hollow void membrane rings wrapping every node cavity.
  for (const node of graph.nodes) {
    const startVert = lineData.length / STRIDE_FLOATS;
    const isPupil = Boolean(node.isPupil);
    const branchIdx = graph.nodes.indexOf(node);
    for (let s = 0; s < node.ring_strands; s++) {
      const ring = buildNodeMembraneRing3D(node, s, width, height, 52);
      const n = ring.length;
      const coreFactor = Math.abs(s - (node.ring_strands - 1) / 2) / Math.max(1, node.ring_strands / 2);
      const alpha = (isPupil ? 0.62 : 0.44) - coreFactor * 0.19;
      const lum = isPupil ? 0.98 : 0.92;
      for (let i = 0; i < n - 1; i++) {
        const p0 = ring[i]!;
        const p1 = ring[i + 1]!;
        const ph0 = i / Math.max(1, n - 1);
        const ph1 = (i + 1) / Math.max(1, n - 1);
        pushVert(lineData, p0.x, p0.y, p0.z, ph0, lum, lum, lum, alpha, 0, branchIdx, 1, 0.65);
        pushVert(lineData, p1.x, p1.y, p1.z, ph1, lum, lum, lum, alpha, 0, branchIdx, 1, 0.65);
      }
    }
    membraneRanges.push({
      nodeId: node.id,
      startVert,
      vertCount: lineData.length / STRIDE_FLOATS - startVert,
    });
  }

  // 4. Sparse deep-field neural dust points for subtle 3D parallax depth.
  for (let i = 0; i < 64; i++) {
    const phi = i * 2.39996;
    const rad = 1.05 + ((i * 17) % 13) * 0.14;
    const x = Math.cos(phi) * rad * (aspect < 0.72 ? 0.7 : 1.15);
    const y = Math.sin(phi) * rad * 0.85;
    const z = -0.35 - ((i * 11) % 9) * 0.28;
    const tone = i % 7 === 0 ? 0.72 : 0.45;
    pushVert(pointData, x, y, z, (i % 10) / 10, tone, tone, tone, 0.28, 0, i % 6, 0, 0.4);
  }

  return {
    lineVerts: new Float32Array(lineData),
    lineCount: lineData.length / STRIDE_FLOATS,
    pointVerts: new Float32Array(pointData),
    pointCount: pointData.length / STRIDE_FLOATS,
    maskVerts: new Float32Array(maskData),
    maskCount: maskData.length / STRIDE_FLOATS,
    activeEdgeFlags,
    membraneRanges,
  };
}

export function createWebgl2Renderer(
  host: HTMLElement,
  graph: TopologyGraph,
  callbacks: RendererCallbacks,
): EyeRendererInstance {
  const canvas = document.createElement('canvas');
  canvas.className = 'eye-surface-canvas';
  canvas.setAttribute('aria-label', 'Zylo 3D neural topology canvas (WebGL2)');
  canvas.setAttribute('data-renderer', 'webgl2');
  host.appendChild(canvas);

  const gl = canvas.getContext('webgl2', {
    antialias: true,
    alpha: false,
    powerPreference: 'default',
    preserveDrawingBuffer: false,
  });
  if (!gl) {
    host.removeChild(canvas);
    throw new Error('WebGL2 context unavailable.');
  }

  let filProg: WebGLProgram;
  let brightProg: WebGLProgram;
  let kawaseProg: WebGLProgram;
  let compProg: WebGLProgram;
  let lineVao: WebGLVertexArrayObject;
  let lineBuf: WebGLBuffer;
  let pointVao: WebGLVertexArrayObject;
  let pointBuf: WebGLBuffer;
  let maskVao: WebGLVertexArrayObject;
  let maskBuf: WebGLBuffer;
  let quadVao: WebGLVertexArrayObject;
  let quadBuf: WebGLBuffer;

  try {
    filProg = linkProgram(gl, FILAMENT_VERT_SHADER, FILAMENT_FRAG_SHADER);
    brightProg = linkProgram(gl, QUAD_VERT_SHADER, BRIGHT_FRAG_SHADER);
    kawaseProg = linkProgram(gl, QUAD_VERT_SHADER, KAWASE_FRAG_SHADER);
    compProg = linkProgram(gl, QUAD_VERT_SHADER, COMPOSITE_FRAG_SHADER);

    const mkVaoBuf = (prog: WebGLProgram): [WebGLVertexArrayObject, WebGLBuffer] => {
      const vao = gl.createVertexArray();
      const buf = gl.createBuffer();
      if (!vao || !buf) throw new Error('WebGL2 buffer allocation failed.');
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      const stride = STRIDE_FLOATS * 4;
      const aPos = gl.getAttribLocation(prog, 'a_pos');
      const aPhase = gl.getAttribLocation(prog, 'a_phase');
      const aColor = gl.getAttribLocation(prog, 'a_color');
      const aMeta = gl.getAttribLocation(prog, 'a_meta');
      if (aPos >= 0) {
        gl.enableVertexAttribArray(aPos);
        gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, stride, 0);
      }
      if (aPhase >= 0) {
        gl.enableVertexAttribArray(aPhase);
        gl.vertexAttribPointer(aPhase, 1, gl.FLOAT, false, stride, 12);
      }
      if (aColor >= 0) {
        gl.enableVertexAttribArray(aColor);
        gl.vertexAttribPointer(aColor, 4, gl.FLOAT, false, stride, 16);
      }
      if (aMeta >= 0) {
        gl.enableVertexAttribArray(aMeta);
        gl.vertexAttribPointer(aMeta, 4, gl.FLOAT, false, stride, 32);
      }
      gl.bindVertexArray(null);
      return [vao, buf];
    };

    [lineVao, lineBuf] = mkVaoBuf(filProg);
    [pointVao, pointBuf] = mkVaoBuf(filProg);
    [maskVao, maskBuf] = mkVaoBuf(filProg);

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
    const qLoc = gl.getAttribLocation(compProg, 'a_quad');
    gl.enableVertexAttribArray(qLoc >= 0 ? qLoc : 0);
    gl.vertexAttribPointer(qLoc >= 0 ? qLoc : 0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
  } catch (err) {
    host.removeChild(canvas);
    throw err;
  }

  // Uniform locations cached once.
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
  };

  let sceneFbo: RenderTarget | null = null;
  let brightFbo: RenderTarget | null = null;
  let blurFboA: RenderTarget | null = null;
  let blurFboB: RenderTarget | null = null;
  let mesh: StaticMesh | null = null;
  let lastMeshKey = '';
  let lastActiveKey = '';
  let lastNodes: ProjectedNode[] = [];
  let cachedLineVerts: Float32Array | null = null;

  const rebuildTargets = (cw: number, ch: number): void => {
    deleteTarget(gl, sceneFbo);
    deleteTarget(gl, brightFbo);
    deleteTarget(gl, blurFboA);
    deleteTarget(gl, blurFboB);
    const bw = Math.max(64, Math.floor(cw * 0.5));
    const bh = Math.max(64, Math.floor(ch * 0.5));
    const qw = Math.max(32, Math.floor(cw * 0.25));
    const qh = Math.max(32, Math.floor(ch * 0.25));
    sceneFbo = createTarget(gl, cw, ch);
    brightFbo = createTarget(gl, bw, bh);
    blurFboA = createTarget(gl, qw, qh);
    blurFboB = createTarget(gl, qw, qh);
  };

  const ensureGeometry = (width: number, height: number): void => {
    const key = `${width < height ? 'P' : 'L'}:${Math.round(width / 24)}:${Math.round(height / 24)}`;
    if (mesh && key === lastMeshKey) return;
    lastMeshKey = key;
    mesh = buildGeometryBuffers(graph, width, height);
    cachedLineVerts = new Float32Array(mesh.lineVerts);
    lastActiveKey = '';

    gl.bindBuffer(gl.ARRAY_BUFFER, pointBuf);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.pointVerts, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, maskBuf);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.maskVerts, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, lineBuf);
    gl.bufferData(gl.ARRAY_BUFFER, cachedLineVerts, gl.DYNAMIC_DRAW);
  };

  const syncHighlightColors = (focusId: string | null, errorMode: boolean): void => {
    if (!mesh || !cachedLineVerts) return;
    const key = `${focusId ?? 'none'}:${errorMode ? 'err' : 'ok'}`;
    if (key === lastActiveKey) return;
    lastActiveKey = key;

    // Reset from pristine template, then tint active filaments/ring membranes.
    cachedLineVerts.set(mesh.lineVerts);

    const setVertColor = (vIdx: number, r: number, g: number, b: number, aScale: number, edgeFlag: number): void => {
      const o = vIdx * STRIDE_FLOATS;
      cachedLineVerts![o + 4] = r;
      cachedLineVerts![o + 5] = g;
      cachedLineVerts![o + 6] = b;
      cachedLineVerts![o + 7] = Math.min(1, cachedLineVerts![o + 7]! * aScale);
      cachedLineVerts![o + 8] = edgeFlag;
    };

    if (errorMode) {
      const count = cachedLineVerts.length / STRIDE_FLOATS;
      for (let v = 0; v < count; v++) {
        setVertColor(v, 0.29, 0.31, 0.35, 0.72, 0);
      }
    } else if (focusId) {
      for (const e of mesh.activeEdgeFlags) {
        const hit = e.nodeFrom === focusId || e.nodeTo === focusId;
        if (!hit) continue;
        for (let v = e.startVert; v < e.startVert + e.vertCount; v++) {
          setVertColor(v, 0.0, 0.898, 1.0, 1.65, 1);
        }
      }
      for (const m of mesh.membraneRanges) {
        if (m.nodeId !== focusId) continue;
        for (let v = m.startVert; v < m.startVert + m.vertCount; v++) {
          setVertColor(v, 0.0, 0.898, 1.0, 1.55, 1);
        }
      }
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, lineBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, cachedLineVerts);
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

  // Use EYE_PALETTE reference so lint stays happy & palette stays single-source.
  void EYE_PALETTE.cyanActive;

  return {
    mode: 'webgl2',
    render(state: EyeRenderState): void {
      const rect = host.getBoundingClientRect();
      const width = Math.max(120, Math.round(rect.width || host.clientWidth || 640));
      const height = Math.max(120, Math.round(rect.height || host.clientHeight || 400));
      const dpr = state.lowPower ? 1 : Math.min(1.75, globalThis.devicePixelRatio || 1);
      const cw = Math.round(width * dpr);
      const ch = Math.round(height * dpr);
      if (canvas.width !== cw || canvas.height !== ch || !sceneFbo) {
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
      const flowAmp = state.paused ? 0 : state.lowPower ? 0.008 : state.loading ? 0.032 : 0.019;
      const waveProg = state.waveProgress ?? -1;
      const energy = state.errorMode ? 0.55 : state.loading ? 1.28 : 1.0 + aperture * 0.08;
      const lowPower = Boolean(state.lowPower);
      const opacity = lowPower ? 0.14 : Math.max(0.06, Math.min(1, aperture));

      // PASS 1: Render 3D scene (void occluders + fluid filament bundles + synaptic points).
      gl.bindFramebuffer(gl.FRAMEBUFFER, sceneFbo!.fbo);
      gl.viewport(0, 0, sceneFbo!.width, sceneFbo!.height);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.disable(gl.DEPTH_TEST);

      gl.useProgram(filProg);
      if (uFil.viewProj) gl.uniformMatrix4fv(uFil.viewProj, false, viewProj);
      if (uFil.time) gl.uniform1f(uFil.time, timeSec);
      if (uFil.flowAmp) gl.uniform1f(uFil.flowAmp, flowAmp);
      if (uFil.pulsePhase) gl.uniform1f(uFil.pulsePhase, state.pulsePhase);
      if (uFil.waveProgress) gl.uniform1f(uFil.waveProgress, waveProg);
      if (uFil.waveActiveBranch) gl.uniform1f(uFil.waveActiveBranch, focusId ? 1.0 : 0.0);
      if (uFil.energy) gl.uniform1f(uFil.energy, energy);
      if (uFil.pointSize) gl.uniform1f(uFil.pointSize, 5.2 * dpr);

      if (mesh) {
        // Additive filament bundles behind void masks, then solid #000000 cavities + glowing rims on top.
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
        if (uFil.isPoints) gl.uniform1f(uFil.isPoints, 0.0);

        gl.bindVertexArray(lineVao);
        gl.drawArrays(gl.LINES, 0, mesh.lineCount);

        // Soft void-cavity occluder stamp (normal blending pure black disc so ring interiors stay crisp!).
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        if (uFil.flowAmp) gl.uniform1f(uFil.flowAmp, 0.0);
        gl.bindVertexArray(maskVao);
        gl.drawArrays(gl.TRIANGLES, 0, mesh.maskCount);

        // Redraw bright cavity membrane rings + synaptic points on top of occluders.
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
        if (uFil.flowAmp) gl.uniform1f(uFil.flowAmp, flowAmp);
        gl.bindVertexArray(lineVao);
        for (const m of mesh.membraneRanges) {
          gl.drawArrays(gl.LINES, m.startVert, m.vertCount);
        }

        if (!state.errorMode && mesh.pointCount > 0) {
          if (uFil.isPoints) gl.uniform1f(uFil.isPoints, 1.0);
          gl.bindVertexArray(pointVao);
          gl.drawArrays(gl.POINTS, 0, mesh.pointCount);
        }
      }

      gl.bindVertexArray(null);
      gl.disable(gl.BLEND);

      // PASS 2-4: Multi-pass additive Kawase bloom (bypassed during lowPower GPU coexistence guard!).
      const bloomActive = !lowPower && !state.errorMode;
      if (bloomActive) {
        gl.bindVertexArray(quadVao);

        // Bright extract
        gl.bindFramebuffer(gl.FRAMEBUFFER, brightFbo!.fbo);
        gl.viewport(0, 0, brightFbo!.width, brightFbo!.height);
        gl.useProgram(brightProg);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, sceneFbo!.tex);
        if (uBright.tex) gl.uniform1i(uBright.tex, 0);
        if (uBright.texel) gl.uniform2f(uBright.texel, 1 / sceneFbo!.width, 1 / sceneFbo!.height);
        if (uBright.threshold) gl.uniform1f(uBright.threshold, state.loading ? 0.14 : 0.22);
        gl.drawArrays(gl.TRIANGLES, 0, 6);

        // Ping-pong Kawase blur passes (offset 1.25 -> 2.4 -> 3.6)
        gl.useProgram(kawaseProg);
        if (uKawase.tex) gl.uniform1i(uKawase.tex, 0);

        const passes: Array<[RenderTarget, RenderTarget, number]> = [
          [brightFbo!, blurFboA!, 1.25],
          [blurFboA!, blurFboB!, 2.35],
          [blurFboB!, blurFboA!, 3.45],
        ];
        for (const [src, dst, offset] of passes) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, dst.fbo);
          gl.viewport(0, 0, dst.width, dst.height);
          gl.bindTexture(gl.TEXTURE_2D, src.tex);
          if (uKawase.texel) gl.uniform2f(uKawase.texel, 1 / src.width, 1 / src.height);
          if (uKawase.offset) gl.uniform1f(uKawase.offset, offset);
          gl.drawArrays(gl.TRIANGLES, 0, 6);
        }
        gl.bindVertexArray(null);
      }

      // PASS 5: Composite onto AMOLED #000000 screen with subtle almond vignette & film dither.
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, cw, ch);
      gl.useProgram(compProg);
      gl.bindVertexArray(quadVao);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sceneFbo!.tex);
      if (uComp.scene) gl.uniform1i(uComp.scene, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, (bloomActive ? blurFboA! : sceneFbo!).tex);
      if (uComp.bloom) gl.uniform1i(uComp.bloom, 1);
      if (uComp.bloomStrength) gl.uniform1f(uComp.bloomStrength, bloomActive ? (state.loading ? 1.55 : 1.18) : 0.0);
      if (uComp.opacity) gl.uniform1f(uComp.opacity, opacity);
      if (uComp.vignetteStrength) gl.uniform1f(uComp.vignetteStrength, lowPower ? 0.25 : 0.52);
      if (uComp.time) gl.uniform1f(uComp.time, timeSec);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      gl.bindVertexArray(null);
    },
    dispose(): void {
      canvas.removeEventListener('pointerdown', handlePointer);
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      deleteTarget(gl, sceneFbo);
      deleteTarget(gl, brightFbo);
      deleteTarget(gl, blurFboA);
      deleteTarget(gl, blurFboB);
      gl.deleteBuffer(lineBuf);
      gl.deleteBuffer(pointBuf);
      gl.deleteBuffer(maskBuf);
      gl.deleteBuffer(quadBuf);
      gl.deleteVertexArray(lineVao);
      gl.deleteVertexArray(pointVao);
      gl.deleteVertexArray(maskVao);
      gl.deleteVertexArray(quadVao);
      gl.deleteProgram(filProg);
      gl.deleteProgram(brightProg);
      gl.deleteProgram(kawaseProg);
      gl.deleteProgram(compProg);
      canvas.remove();
    },
  };
}
