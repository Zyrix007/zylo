/**
 * Pure zero-dependency 3D math & spline primitives for The Eye's WebGL2 / Canvas2D engines.
 * Hand-written 4x4 perspective camera, lookAt, cubic Bezier 3D sampling, and curl-noise field.
 * Zero DOM / zero Node dependencies so Node tests and both renderers share identical math.
 */

export interface Vec3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface Mat4 {
  /** Column-major 16-element matrix (OpenGL / WebGL2 convention). */
  readonly m: Float32Array;
}

export interface ProjectedPoint3D {
  readonly x: number;
  readonly y: number;
  readonly zNdc: number;
  readonly w: number;
  readonly scale: number;
  readonly visible: boolean;
}

export interface Camera3D {
  readonly eye: Vec3;
  readonly target: Vec3;
  readonly up: Vec3;
  readonly fovRad: number;
  readonly near: number;
  readonly far: number;
}

export function vec3Sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function vec3Add(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function vec3Scale(a: Vec3, s: number): Vec3 {
  return { x: a.x * s, y: a.y * s, z: a.z * s };
}

export function vec3Lerp(a: Vec3, b: Vec3, t: number): Vec3 {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
  };
}

export function vec3Dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function vec3Cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

export function vec3Normalize(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len < 1e-6) return { x: 0, y: 0, z: 1 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

export function mat4Identity(): Float32Array {
  const out = new Float32Array(16);
  out[0] = 1;
  out[5] = 1;
  out[10] = 1;
  out[15] = 1;
  return out;
}

export function mat4Multiply(a: Float32Array, b: Float32Array, out?: Float32Array): Float32Array {
  const r = out ?? new Float32Array(16);
  const a00 = a[0]!, a01 = a[1]!, a02 = a[2]!, a03 = a[3]!;
  const a10 = a[4]!, a11 = a[5]!, a12 = a[6]!, a13 = a[7]!;
  const a20 = a[8]!, a21 = a[9]!, a22 = a[10]!, a23 = a[11]!;
  const a30 = a[12]!, a31 = a[13]!, a32 = a[14]!, a33 = a[15]!;

  for (let c = 0; c < 4; c++) {
    const i = c * 4;
    const b0 = b[i]!, b1 = b[i + 1]!, b2 = b[i + 2]!, b3 = b[i + 3]!;
    r[i] = a00 * b0 + a10 * b1 + a20 * b2 + a30 * b3;
    r[i + 1] = a01 * b0 + a11 * b1 + a21 * b2 + a31 * b3;
    r[i + 2] = a02 * b0 + a12 * b1 + a22 * b2 + a32 * b3;
    r[i + 3] = a03 * b0 + a13 * b1 + a23 * b2 + a33 * b3;
  }
  return r;
}

export function mat4Perspective(
  fovRad: number,
  aspect: number,
  near: number,
  far: number,
): Float32Array {
  const f = 1.0 / Math.tan(fovRad * 0.5);
  const nf = 1.0 / (near - far);
  const out = new Float32Array(16);
  out[0] = f / Math.max(0.05, aspect);
  out[5] = f;
  out[10] = (far + near) * nf;
  out[11] = -1;
  out[14] = 2 * far * near * nf;
  return out;
}

export function mat4LookAt(eye: Vec3, target: Vec3, up: Vec3): Float32Array {
  const zAxis = vec3Normalize(vec3Sub(eye, target));
  const xAxis = vec3Normalize(vec3Cross(up, zAxis));
  const yAxis = vec3Cross(zAxis, xAxis);

  const out = new Float32Array(16);
  out[0] = xAxis.x;
  out[1] = yAxis.x;
  out[2] = zAxis.x;
  out[3] = 0;

  out[4] = xAxis.y;
  out[5] = yAxis.y;
  out[6] = zAxis.y;
  out[7] = 0;

  out[8] = xAxis.z;
  out[9] = yAxis.z;
  out[10] = zAxis.z;
  out[11] = 0;

  out[12] = -vec3Dot(xAxis, eye);
  out[13] = -vec3Dot(yAxis, eye);
  out[14] = -vec3Dot(zAxis, eye);
  out[15] = 1;
  return out;
}

export function buildViewProjMatrix(camera: Camera3D, width: number, height: number): Float32Array {
  const aspect = width / Math.max(1, height);
  const proj = mat4Perspective(camera.fovRad, aspect, camera.near, camera.far);
  const view = mat4LookAt(camera.eye, camera.target, camera.up);
  return mat4Multiply(proj, view);
}

export function projectPoint3D(
  p: Vec3,
  viewProj: Float32Array,
  width: number,
  height: number,
): ProjectedPoint3D {
  const cx = viewProj[0]! * p.x + viewProj[4]! * p.y + viewProj[8]! * p.z + viewProj[12]!;
  const cy = viewProj[1]! * p.x + viewProj[5]! * p.y + viewProj[9]! * p.z + viewProj[13]!;
  const cz = viewProj[2]! * p.x + viewProj[6]! * p.y + viewProj[10]! * p.z + viewProj[14]!;
  const cw = viewProj[3]! * p.x + viewProj[7]! * p.y + viewProj[11]! * p.z + viewProj[15]!;
  if (cw <= 0.001) {
    return { x: width * 0.5, y: height * 0.5, zNdc: 2, w: cw, scale: 0, visible: false };
  }
  const ndcX = cx / cw;
  const ndcY = cy / cw;
  const ndcZ = cz / cw;
  const x = (ndcX * 0.5 + 0.5) * width;
  const y = (1 - (ndcY * 0.5 + 0.5)) * height;
  const scale = (height * 0.5) / cw;
  return {
    x,
    y,
    zNdc: ndcZ,
    w: cw,
    scale,
    visible: ndcZ >= -1.2 && ndcZ <= 1.2,
  };
}

export function evalCubicBezier3D(p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3, t: number): Vec3 {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  const c0 = mt2 * mt;
  const c1 = 3 * mt2 * t;
  const c2 = 3 * mt * t2;
  const c3 = t2 * t;
  return {
    x: c0 * p0.x + c1 * p1.x + c2 * p2.x + c3 * p3.x,
    y: c0 * p0.y + c1 * p1.y + c2 * p2.y + c3 * p3.y,
    z: c0 * p0.z + c1 * p1.z + c2 * p2.z + c3 * p3.z,
  };
}

export function sampleCubicBezier3D(
  p0: Vec3,
  p1: Vec3,
  p2: Vec3,
  p3: Vec3,
  segments = 24,
): Vec3[] {
  const pts: Vec3[] = [];
  for (let i = 0; i <= segments; i++) {
    pts.push(evalCubicBezier3D(p0, p1, p2, p3, i / segments));
  }
  return pts;
}

/**
 * Lightweight divergence-free trigonometric curl approximation for Canvas2D / CPU parity
 * matching the WebGL2 vertex shader's liquid "water-flow" filament wave displacement.
 */
export function sampleLiquidCurlOffset(p: Vec3, timeSec: number, amp = 0.018): Vec3 {
  const wx = p.y * 2.1 + timeSec * 0.65;
  const wy = p.z * 1.9 - timeSec * 0.52;
  const wz = p.x * 2.3 + timeSec * 0.44;
  return {
    x: (Math.sin(wx) - Math.cos(wy * 0.8 + p.x * 1.7)) * amp,
    y: (Math.cos(wz * 0.9) - Math.sin(wy + p.y * 1.3)) * amp,
    z: (Math.sin(wx * 0.7 + wz * 0.5)) * amp * 0.7,
  };
}

/**
 * Builds a portrait-aware 3D camera framing the 1+5 neural constellation comfortably
 * with generous breathing room inside both 390x844 mobile and 1440x900 desktop viewports.
 */
export function buildEyeCamera(opts: {
  readonly width: number;
  readonly height: number;
  readonly parallaxX: number;
  readonly parallaxY: number;
  readonly portalProgress: number;
  readonly portalTarget: Vec3 | null;
  readonly portalControl1?: Vec3 | null;
  readonly portalControl2?: Vec3 | null;
}): Camera3D {
  const aspect = opts.width / Math.max(1, opts.height);
  const portraitBoost = aspect < 0.75 ? 1.0 + (0.75 - aspect) * 1.45 : aspect < 1 ? 1.0 + (1 - aspect) * 0.4 : 0.92;
  const baseZ = 3.25 * portraitBoost;
  const px = Math.max(-1, Math.min(1, opts.parallaxX));
  const py = Math.max(-1, Math.min(1, opts.parallaxY));

  const restEye: Vec3 = {
    x: px * 0.34,
    y: -py * 0.24,
    z: baseZ,
  };
  const restTarget: Vec3 = {
    x: px * 0.05,
    y: -py * 0.04,
    z: 0,
  };

  const u = Math.max(0, Math.min(1, opts.portalProgress));
  if (u <= 0.0001 || !opts.portalTarget) {
    return {
      eye: restEye,
      target: restTarget,
      up: { x: 0, y: 1, z: 0 },
      fovRad: (aspect < 0.75 ? 48 : 42) * (Math.PI / 180),
      near: 0.08,
      far: 24,
    };
  }

  // Smoothly fly along a 3D cubic Bezier filament spline THROUGH the selected void ring.
  const ease = u * u * (3 - 2 * u);
  const t = opts.portalTarget;
  const endEye: Vec3 = { x: t.x, y: t.y, z: t.z + 0.14 };
  const c1: Vec3 = opts.portalControl1 ?? {
    x: restEye.x * 0.65 + t.x * 0.35 + (t.y * 0.14),
    y: restEye.y * 0.65 + t.y * 0.35 - (t.x * 0.1),
    z: restEye.z * 0.58 + t.z * 0.42,
  };
  const c2: Vec3 = opts.portalControl2 ?? {
    x: t.x * 0.96 - (t.y * 0.04),
    y: t.y * 0.96 + (t.x * 0.04),
    z: t.z + 0.75,
  };
  const eye = evalCubicBezier3D(restEye, c1, c2, endEye, ease);
  const lookEnd: Vec3 = { x: t.x, y: t.y, z: t.z - 1.2 };
  const target = vec3Lerp(restTarget, lookEnd, ease);

  return {
    eye,
    target,
    up: { x: 0, y: 1, z: 0 },
    fovRad: ((aspect < 0.75 ? 48 : 42) + ease * 18) * (Math.PI / 180),
    near: 0.05,
    far: 28,
  };
}
