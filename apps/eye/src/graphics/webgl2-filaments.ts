/**
 * Hand-written WebGL2 (GLSL ES 3.00) filament & void-circle renderer (zero Three.js).
 * Emits context-lost callback so `fallback-controller.ts` steps down to Canvas2D cleanly.
 */
import {
  EYE_PALETTE,
  hitTestNode,
  projectFilaments,
  projectNodes,
  sampleImpulsePoint,
  sampleNodeMembraneRing,
  type EyeRenderState,
  type ProjectedNode,
  type TopologyGraph,
} from './topology.js';

const VERT_SHADER = `#version 300 es
in vec2 a_pos;
in vec4 a_color;
uniform vec2 u_res;
out vec4 v_color;
void main() {
  vec2 clip = (a_pos / u_res) * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
  gl_PointSize = 5.0;
  v_color = a_color;
}`;

const FRAG_SHADER = `#version 300 es
precision mediump float;
in vec4 v_color;
out vec4 outColor;
void main() {
  outColor = v_color;
}`;

function hexToRgb(hex: string): readonly [number, number, number] {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return [r, g, b];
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

export interface EyeRendererInstance {
  readonly mode: 'webgl2' | 'canvas2d' | 'plain_text';
  render(state: EyeRenderState): void;
  dispose(): void;
}

export interface RendererCallbacks {
  readonly onNodeSelect: (nodeId: string) => void;
  readonly onContextLost?: () => void;
}

export function createWebgl2Renderer(
  host: HTMLElement,
  graph: TopologyGraph,
  callbacks: RendererCallbacks,
): EyeRendererInstance {
  const canvas = document.createElement('canvas');
  canvas.className = 'eye-surface-canvas';
  canvas.setAttribute('aria-label', 'Zylo neural topology canvas (WebGL2)');
  host.appendChild(canvas);

  const gl = canvas.getContext('webgl2', {
    antialias: true,
    alpha: false,
    powerPreference: 'low-power',
  });
  if (!gl) {
    host.removeChild(canvas);
    throw new Error('WebGL2 context unavailable.');
  }

  let program: WebGLProgram;
  let posBuffer: WebGLBuffer;
  let colorBuffer: WebGLBuffer;
  let vao: WebGLVertexArrayObject;
  let resLoc: WebGLUniformLocation | null = null;

  try {
    const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SHADER);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SHADER);
    const prog = gl.createProgram();
    if (!prog) throw new Error('WebGL2 program allocation failed.');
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
    program = prog;
    const posLoc = gl.getAttribLocation(program, 'a_pos');
    const colLoc = gl.getAttribLocation(program, 'a_color');
    resLoc = gl.getUniformLocation(program, 'u_res');

    const createdVao = gl.createVertexArray();
    const createdPos = gl.createBuffer();
    const createdCol = gl.createBuffer();
    if (!createdVao || !createdPos || !createdCol) {
      throw new Error('WebGL2 buffer allocation failed.');
    }
    vao = createdVao;
    posBuffer = createdPos;
    colorBuffer = createdCol;

    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuffer);
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, colorBuffer);
    gl.enableVertexAttribArray(colLoc);
    gl.vertexAttribPointer(colLoc, 4, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
  } catch (err) {
    host.removeChild(canvas);
    throw err;
  }

  let lastNodes: ProjectedNode[] = [];

  const handlePointer = (ev: PointerEvent): void => {
    const rect = canvas.getBoundingClientRect();
    const x = ev.clientX - rect.left;
    const y = ev.clientY - rect.top;
    const hit = hitTestNode(lastNodes, x, y);
    if (hit) callbacks.onNodeSelect(hit.node.id);
  };

  const handleContextLost = (ev: Event): void => {
    ev.preventDefault();
    callbacks.onContextLost?.();
  };

  canvas.addEventListener('pointerdown', handlePointer);
  canvas.addEventListener('webglcontextlost', handleContextLost);

  const wireRgb = hexToRgb(EYE_PALETTE.wire);
  const brightRgb = hexToRgb(EYE_PALETTE.wireBright);
  const dimRgb = hexToRgb(EYE_PALETTE.wireDim);
  const cyanRgb = hexToRgb(EYE_PALETTE.cyanActive);

  return {
    mode: 'webgl2',
    render(state: EyeRenderState): void {
      const rect = host.getBoundingClientRect();
      const width = Math.max(120, Math.round(rect.width || host.clientWidth || 640));
      const height = Math.max(120, Math.round(rect.height || host.clientHeight || 400));
      const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
      if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
      }

      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

      const projected = projectNodes(graph, width, height, state.activeNodeId, state.zoom);
      lastNodes = projected;
      const filaments = projectFilaments(graph, projected, state.activeNodeId);

      const positions: number[] = [];
      const colors: number[] = [];
      const pulsePos: number[] = [];
      const pulseCol: number[] = [];

      const pushSegment = (
        x1: number,
        y1: number,
        x2: number,
        y2: number,
        rgb: readonly [number, number, number],
        alpha: number,
      ): void => {
        positions.push(x1, y1, x2, y2);
        colors.push(rgb[0], rgb[1], rgb[2], alpha, rgb[0], rgb[1], rgb[2], alpha);
      };

      for (const fil of filaments) {
        const baseRgb = state.errorMode ? dimRgb : fil.active ? brightRgb : wireRgb;
        const baseAlpha = state.errorMode ? 0.28 : fil.active ? 0.65 : 0.26;
        for (let i = 0; i < fil.points.length - 1; i++) {
          const a = fil.points[i];
          const b = fil.points[i + 1];
          if (!a || !b) continue;
          pushSegment(a.x, a.y, b.x, b.y, baseRgb, baseAlpha);
        }

        if (!state.errorMode && (state.loading || state.thinking || fil.active)) {
          const p = sampleImpulsePoint(fil.points, state.pulsePhase + fil.strandIndex * 0.14);
          if (p) {
            const pRgb = fil.active && !state.loading ? cyanRgb : brightRgb;
            pulsePos.push(p.x, p.y);
            pulseCol.push(pRgb[0], pRgb[1], pRgb[2], state.loading ? 0.95 : 0.72);
          }
        }
      }

      for (const pn of projected) {
        const rgb = state.errorMode ? dimRgb : pn.active ? cyanRgb : brightRgb;
        for (let s = 0; s < pn.node.ring_strands; s++) {
          const ring = sampleNodeMembraneRing(pn, s, 44);
          const alpha = state.errorMode ? 0.3 : pn.active ? 0.75 : 0.38;
          for (let i = 0; i < ring.length - 1; i++) {
            const a = ring[i];
            const b = ring[i + 1];
            if (!a || !b) continue;
            pushSegment(a.x, a.y, b.x, b.y, rgb, alpha);
          }
        }
      }

      gl.useProgram(program);
      if (resLoc) gl.uniform2f(resLoc, width, height);
      gl.bindVertexArray(vao);

      gl.bindBuffer(gl.ARRAY_BUFFER, posBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(positions), gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, colorBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(colors), gl.DYNAMIC_DRAW);
      gl.drawArrays(gl.LINES, 0, positions.length / 2);

      if (pulsePos.length > 0) {
        gl.bindBuffer(gl.ARRAY_BUFFER, posBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pulsePos), gl.DYNAMIC_DRAW);
        gl.bindBuffer(gl.ARRAY_BUFFER, colorBuffer);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pulseCol), gl.DYNAMIC_DRAW);
        gl.drawArrays(gl.POINTS, 0, pulsePos.length / 2);
      }

      gl.bindVertexArray(null);
    },
    dispose(): void {
      canvas.removeEventListener('pointerdown', handlePointer);
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      gl.deleteBuffer(posBuffer);
      gl.deleteBuffer(colorBuffer);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(program);
      canvas.remove();
    },
  };
}
