/**
 * Shared deterministic 3D neural-topology geometry derived from `ref_m1_neural_topology_v1.jpg`
 * and locked 1+5 ZUI void-node IA from `mem_phase15_vision_addendum` v3:
 * - Center Pupil: PLAY / RESUME (`hub`)
 * - 5 Hollow Void Rings: WORLDS (`worlds`), CHARACTERS (`characters`), MODELS (`bridge`),
 *   MEMORY (`replay`), SETTINGS (`settings`).
 *
 * Pure math (zero DOM / zero Node dependencies) so WebGL2, Canvas2D, Plain Text, DOM hit-targets,
 * and Node tests consume identical coordinates, bundled Bezier filaments, and >=56px hit-boxes.
 */
import {
  buildEyeCamera,
  buildViewProjMatrix,
  projectPoint3D,
  sampleCubicBezier3D,
  type Vec3,
} from './math3d.js';

export const MIN_TOUCH_TARGET_PX = 56;

export const EYE_PALETTE = Object.freeze({
  void: '#000000',
  surface: '#050608',
  hairline: '#2a2a2a',
  wireDim: '#4a4e57',
  wire: '#6b7280',
  wireBright: '#e5e7eb',
  ink: '#e5e7eb',
  inkMuted: '#6b7280',
  cyanActive: '#00e5ff',
});

export type EyeChamberId = 'play' | 'worlds' | 'characters' | 'models' | 'memory' | 'settings';

export interface TopologyNode {
  readonly id: string;
  readonly label: string;
  readonly code: string;
  readonly role?: EyeChamberId;
  readonly isPupil?: boolean;
  /** Normalized 2D fallback coordinates in [-0.85, 0.85]. */
  readonly nx: number;
  readonly ny: number;
  /** True 3D world-space coordinates for perspective camera & portal fly-through. */
  readonly wx?: number;
  readonly wy?: number;
  readonly wz?: number;
  /** Normalized circle radius relative to min(width, height) / world units. */
  readonly nr: number;
  readonly wr?: number;
  readonly ring_strands: number;
}

export interface TopologyEdge {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly bundle_strands: number;
  readonly curvature: number;
  readonly zBow?: number;
}

export interface TopologyGraph {
  readonly nodes: readonly TopologyNode[];
  readonly edges: readonly TopologyEdge[];
}

export interface ProjectedNode {
  readonly node: TopologyNode;
  readonly cx: number;
  readonly cy: number;
  readonly radiusPx: number;
  readonly hitRadiusPx: number;
  readonly hitDiameterPx: number;
  readonly depth: number;
  readonly active: boolean;
  readonly visible: boolean;
}

export interface Point2D {
  readonly x: number;
  readonly y: number;
}

export interface ProjectedFilament {
  readonly edgeId: string;
  readonly points: readonly Point2D[];
  readonly active: boolean;
  readonly strandIndex: number;
}

export interface Filament3DStrand {
  readonly edgeId: string;
  readonly points: readonly Vec3[];
  readonly branchIndex: number;
  readonly strandIndex: number;
  readonly fromId: string;
  readonly toId: string;
  readonly isAmbientTendril?: boolean;
  /** Z-depth plane tier: 0 = far blurred shadow tendrils, 1 = mid silver-grey knots, 2 = near crisp white silk strands. */
  readonly plane?: 0 | 1 | 2;
  /** World-space ribbon half-width override for thick organic knotted bundles. */
  readonly ribbonWidth?: number;
}

export interface ZoomState {
  readonly scale: number;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly focusNodeId: string | null;
}

export interface EyeRenderState {
  readonly activeNodeId: string | null;
  readonly hoveredNodeId?: string | null;
  readonly pulsePhase: number;
  readonly timeSec?: number;
  readonly loading: boolean;
  readonly thinking: boolean;
  readonly errorMode: boolean;
  readonly paused: boolean;
  /** Mobile GPU coexistence guard: calm low-FPS peripheral mode & bloom off during Play/inference. */
  readonly lowPower?: boolean;
  /** Explicit presence opacity: ~0.90 Hub, ~0.45-0.55 behind translucent sheets, ~0.10 in PLAY. */
  readonly presenceOpacity?: number;
  /** Aperture eyelid open amount: 0 = closed seam, 1 = fully open 3D knotted void. */
  readonly apertureOpen?: number;
  /** Pointer / drag / gyro camera parallax in [-1, 1]. */
  readonly parallaxX?: number;
  readonly parallaxY?: number;
  /** 3D Bezier portal fly-through progress in [0, 1]. */
  readonly portalProgress?: number;
  readonly portalNodeId?: string | null;
  /** Staggered cyan synaptic wave pulse [-1 = inactive, 0..2.2 = firing outward]. */
  readonly waveProgress?: number;
  readonly waveOriginId?: string | null;
  /** Adaptive resolution scale multiplier (total DPR clamped 0.75..2.0). */
  readonly dprScale?: number;
  /** Battery-aware quality throttle flag (disables bloom & caps FPS). */
  readonly batterySave?: boolean;
  /** Action->wire burst energy [0..1] triggered on save/fork/seal actions. */
  readonly signalBurst?: number;
  readonly statusLine: string;
  readonly zoom: ZoomState;
}

/**
 * Locked 1+5 ZUI void-node IA (pure structural harness labels — zero canon/story semantics).
 * Keeps `hub`, `bridge`, and `replay` node IDs for M1 guided-onboarding & test continuity.
 */
export const DEFAULT_EYE_TOPOLOGY: TopologyGraph = Object.freeze({
  nodes: Object.freeze([
    Object.freeze({
      id: 'hub',
      label: 'PLAY',
      code: '00 // LIVE',
      role: 'play',
      isPupil: true,
      nx: -0.02,
      ny: -0.04,
      wx: -0.04,
      wy: 0.09,
      wz: 0.28,
      nr: 0.145,
      wr: 0.25,
      ring_strands: 10,
    }),
    Object.freeze({
      id: 'worlds',
      label: 'WORLDS',
      code: '01',
      role: 'worlds',
      nx: -0.34,
      ny: -0.38,
      wx: -0.52,
      wy: 0.78,
      wz: -0.18,
      nr: 0.095,
      wr: 0.165,
      ring_strands: 8,
    }),
    Object.freeze({
      id: 'characters',
      label: 'CHARACTERS',
      code: '02',
      role: 'characters',
      nx: 0.48,
      ny: -0.19,
      wx: 0.74,
      wy: 0.42,
      wz: -0.06,
      nr: 0.09,
      wr: 0.16,
      ring_strands: 8,
    }),
    Object.freeze({
      id: 'bridge',
      label: 'MODELS',
      code: '03',
      role: 'models',
      nx: 0.39,
      ny: 0.28,
      wx: 0.62,
      wy: -0.64,
      wz: -0.14,
      nr: 0.1,
      wr: 0.175,
      ring_strands: 8,
    }),
    Object.freeze({
      id: 'replay',
      label: 'MEMORY',
      code: '04',
      role: 'memory',
      nx: -0.49,
      ny: 0.2,
      wx: -0.78,
      wy: -0.42,
      wz: -0.24,
      nr: 0.098,
      wr: 0.17,
      ring_strands: 8,
    }),
    Object.freeze({
      id: 'settings',
      label: 'SETTINGS',
      code: '05',
      role: 'settings',
      nx: -0.06,
      ny: 0.46,
      wx: -0.1,
      wy: -1.0,
      wz: -0.34,
      nr: 0.082,
      wr: 0.145,
      ring_strands: 6,
    }),
  ]),
  edges: Object.freeze([
    Object.freeze({ id: 'e_hub_worlds', from: 'hub', to: 'worlds', bundle_strands: 7, curvature: 0.22, zBow: 0.24 }),
    Object.freeze({ id: 'e_hub_characters', from: 'hub', to: 'characters', bundle_strands: 7, curvature: -0.21, zBow: -0.18 }),
    Object.freeze({ id: 'e_hub_bridge', from: 'hub', to: 'bridge', bundle_strands: 8, curvature: -0.18, zBow: 0.22 }),
    Object.freeze({ id: 'e_hub_replay', from: 'hub', to: 'replay', bundle_strands: 8, curvature: 0.24, zBow: 0.18 }),
    Object.freeze({ id: 'e_hub_settings', from: 'hub', to: 'settings', bundle_strands: 6, curvature: 0.19, zBow: -0.22 }),
    Object.freeze({ id: 'e_worlds_characters', from: 'worlds', to: 'characters', bundle_strands: 5, curvature: -0.28, zBow: -0.32 }),
    Object.freeze({ id: 'e_characters_bridge', from: 'characters', to: 'bridge', bundle_strands: 5, curvature: -0.24, zBow: -0.14 }),
    Object.freeze({ id: 'e_bridge_settings', from: 'bridge', to: 'settings', bundle_strands: 4, curvature: 0.24, zBow: -0.16 }),
    Object.freeze({ id: 'e_settings_replay', from: 'settings', to: 'replay', bundle_strands: 5, curvature: 0.22, zBow: -0.22 }),
    Object.freeze({ id: 'e_replay_worlds', from: 'replay', to: 'worlds', bundle_strands: 5, curvature: -0.26, zBow: -0.26 }),
  ]),
});

export function getNodeWorldPos(node: TopologyNode): Vec3 {
  return {
    x: node.wx ?? node.nx * 2.2,
    y: node.wy ?? -node.ny * 1.9,
    z: node.wz ?? -0.1,
  };
}

export function getNodeWorldRadius(node: TopologyNode): number {
  return node.wr ?? node.nr * 1.7;
}

export function getChamberForNodeId(nodeId: string): EyeChamberId {
  const match = DEFAULT_EYE_TOPOLOGY.nodes.find((n) => n.id === nodeId);
  if (match?.role) return match.role;
  if (nodeId === 'hub') return 'play';
  if (nodeId === 'bridge') return 'models';
  if (nodeId === 'replay') return 'memory';
  if (nodeId === 'worlds') return 'worlds';
  if (nodeId === 'characters') return 'characters';
  return 'settings';
}

export function createZoomState(focusNodeId: string | null = null): ZoomState {
  return { scale: 1, offsetX: 0, offsetY: 0, focusNodeId };
}

export function stepZoomState(current: ZoomState, target: ZoomState, alpha = 0.18): ZoomState {
  const t = Math.max(0, Math.min(1, alpha));
  return {
    scale: current.scale + (target.scale - current.scale) * t,
    offsetX: current.offsetX + (target.offsetX - current.offsetX) * t,
    offsetY: current.offsetY + (target.offsetY - current.offsetY) * t,
    focusNodeId: target.focusNodeId,
  };
}

export function sampleCubicBezier(
  p0: Point2D,
  p1: Point2D,
  p2: Point2D,
  p3: Point2D,
  segments = 20,
): Point2D[] {
  const pts: Point2D[] = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const mt = 1 - t;
    const x =
      mt * mt * mt * p0.x +
      3 * mt * mt * t * p1.x +
      3 * mt * t * t * p2.x +
      t * t * t * p3.x;
    const y =
      mt * mt * mt * p0.y +
      3 * mt * mt * t * p1.y +
      3 * mt * t * t * p2.y +
      t * t * t * p3.y;
    pts.push({ x, y });
  }
  return pts;
}

/**
 * Projects topology nodes using true 3D 4x4 perspective camera when render state is supplied,
 * clamping mobile portrait framing cleanly so void rings never clip off-screen or drop below 56px.
 */
export function projectNodes3D(
  graph: TopologyGraph,
  width: number,
  height: number,
  state: Pick<
    EyeRenderState,
    'activeNodeId' | 'parallaxX' | 'parallaxY' | 'portalProgress' | 'portalNodeId'
  >,
): { nodes: ProjectedNode[]; viewProj: Float32Array; cameraEye: Vec3 } {
  const portalNode = state.portalNodeId
    ? graph.nodes.find((n) => n.id === state.portalNodeId) ?? null
    : null;
  const aspect = width / Math.max(1, height);
  const portraitSpreadX = aspect < 0.72 ? 0.64 : aspect < 1 ? 0.8 : 1.08;
  const portraitSpreadY = aspect < 0.72 ? 1.38 : 1.0;

  const adjustedWorld = (node: TopologyNode): Vec3 => {
    const base = getNodeWorldPos(node);
    return {
      x: base.x * portraitSpreadX,
      y: base.y * portraitSpreadY,
      z: base.z,
    };
  };

  const portalTarget = portalNode ? adjustedWorld(portalNode) : null;
  const camera = buildEyeCamera({
    width,
    height,
    parallaxX: state.parallaxX ?? 0,
    parallaxY: state.parallaxY ?? 0,
    portalProgress: state.portalProgress ?? 0,
    portalTarget,
  });
  const viewProj = buildViewProjMatrix(camera, width, height);
  const minHitRadius = MIN_TOUCH_TARGET_PX / 2;

  const nodes: ProjectedNode[] = graph.nodes.map((node) => {
    const wp = adjustedWorld(node);
    const pr = projectPoint3D(wp, viewProj, width, height);
    const wr = getNodeWorldRadius(node);
    const radiusPx = Math.max(20, wr * pr.scale * (aspect < 0.72 ? 0.92 : 1.0));
    const hitRadiusPx = Math.max(radiusPx, minHitRadius);
    return {
      node,
      cx: pr.x,
      cy: pr.y,
      radiusPx,
      hitRadiusPx,
      hitDiameterPx: hitRadiusPx * 2,
      depth: pr.w,
      active: state.activeNodeId === node.id,
      visible: pr.visible,
    };
  });

  return { nodes, viewProj, cameraEye: camera.eye };
}

/**
 * Generates deterministic 3D cubic Bezier filament bundles wrapping between nodes
 * plus delicate outer neural tendrils sweeping across pure black void (`ref_m1_neural_topology_v1.jpg`).
 */
export function buildTopology3DFilaments(
  graph: TopologyGraph,
  width: number,
  height: number,
): Filament3DStrand[] {
  const aspect = width / Math.max(1, height);
  const spreadX = aspect < 0.72 ? 0.64 : aspect < 1 ? 0.8 : 1.08;
  const spreadY = aspect < 0.72 ? 1.38 : 1.0;

  const byId = new Map<string, { pos: Vec3; r: number }>();
  for (const node of graph.nodes) {
    const base = getNodeWorldPos(node);
    byId.set(node.id, {
      pos: { x: base.x * spreadX, y: base.y * spreadY, z: base.z },
      r: getNodeWorldRadius(node) * (aspect < 0.72 ? 0.92 : 1.0),
    });
  }

  const strands: Filament3DStrand[] = [];

  graph.edges.forEach((edge, edgeIdx) => {
    const a = byId.get(edge.from);
    const b = byId.get(edge.to);
    if (!a || !b) return;

    const dx = b.pos.x - a.pos.x;
    const dy = b.pos.y - a.pos.y;
    const dz = b.pos.z - a.pos.z;
    const dist = Math.hypot(dx, dy, dz) || 1;
    const ux = dx / dist;
    const uy = dy / dist;
    const uz = dz / dist;
    // Perpendicular vector in XY plane for graceful organic bows.
    const xyLen = Math.hypot(dx, dy) || 1;
    const nx = -dy / xyLen;
    const ny = dx / xyLen;

    for (let s = 0; s < edge.bundle_strands; s++) {
      const frac = edge.bundle_strands > 1 ? s / (edge.bundle_strands - 1) - 0.5 : 0;
      const spread = frac * 0.24;
      const bow = (edge.curvature + frac * 0.19) * dist;
      const zArc = (edge.zBow ?? 0.16) + Math.sin(edgeIdx * 1.9 + s * 1.17) * 0.18;

      const p0: Vec3 = {
        x: a.pos.x + ux * (a.r * 0.94) + nx * spread * 0.45,
        y: a.pos.y + uy * (a.r * 0.94) + ny * spread * 0.45,
        z: a.pos.z + uz * (a.r * 0.94) + frac * 0.08,
      };
      const p3: Vec3 = {
        x: b.pos.x - ux * (b.r * 0.94) + nx * spread * 0.45,
        y: b.pos.y - uy * (b.r * 0.94) + ny * spread * 0.45,
        z: b.pos.z - uz * (b.r * 0.94) - frac * 0.08,
      };
      const p1: Vec3 = {
        x: a.pos.x + dx * 0.33 + nx * bow,
        y: a.pos.y + dy * 0.33 + ny * bow,
        z: a.pos.z + dz * 0.33 + zArc,
      };
      const p2: Vec3 = {
        x: a.pos.x + dx * 0.67 + nx * bow * 0.7,
        y: a.pos.y + dy * 0.67 + ny * bow * 0.7,
        z: a.pos.z + dz * 0.67 - zArc * 0.42,
      };

      strands.push({
        edgeId: edge.id,
        points: sampleCubicBezier3D(p0, p1, p2, p3, 28),
        branchIndex: edgeIdx % 6,
        strandIndex: s,
        fromId: edge.from,
        toId: edge.to,
        plane: s % 3 === 0 ? 1 : 2,
        ribbonWidth: s % 3 === 0 ? 0.018 : 0.011,
      });
    }
  });

  // Peripheral organic tendrils sweeping outward from outer nodes into pure black AMOLED void.
  const outerNodes = graph.nodes.filter((n) => !n.isPupil);
  outerNodes.forEach((node, idx) => {
    const info = byId.get(node.id);
    if (!info) return;
    const baseAngle = Math.atan2(info.pos.y, info.pos.x);
    for (let t = 0; t < 4; t++) {
      const fan = (t - 1.5) * 0.36;
      const angle = baseAngle + fan;
      const len = 1.05 + ((idx * 7 + t * 5) % 4) * 0.32;
      const p0: Vec3 = {
        x: info.pos.x + Math.cos(angle) * info.r * 0.9,
        y: info.pos.y + Math.sin(angle) * info.r * 0.9,
        z: info.pos.z,
      };
      const p1: Vec3 = {
        x: p0.x + Math.cos(angle + 0.24) * (len * 0.42),
        y: p0.y + Math.sin(angle + 0.24) * (len * 0.42),
        z: p0.z - 0.22 + (t % 2 === 0 ? 0.14 : -0.18),
      };
      const p2: Vec3 = {
        x: p0.x + Math.cos(angle - 0.28) * (len * 0.78),
        y: p0.y + Math.sin(angle - 0.28) * (len * 0.78),
        z: p0.z - 0.42,
      };
      const p3: Vec3 = {
        x: p0.x + Math.cos(angle + 0.1) * (len * 1.35),
        y: p0.y + Math.sin(angle + 0.1) * (len * 1.35),
        z: p0.z - 0.65 - t * 0.08,
      };
      const plane: 0 | 1 | 2 = t === 0 ? 0 : t === 1 ? 1 : 2;
      strands.push({
        edgeId: `tendril_${node.id}_${t}`,
        points: sampleCubicBezier3D(p0, p1, p2, p3, 22),
        branchIndex: (idx + 1) % 6,
        strandIndex: t,
        fromId: node.id,
        toId: node.id,
        isAmbientTendril: true,
        plane,
        ribbonWidth: plane === 0 ? 0.056 : plane === 1 ? 0.024 : 0.011,
      });
    }
  });

  // Sweeping edge-to-edge 3-plane knotted-void bundles ("God knows where" organic weave, overflowing off-screen).
  const spanX = aspect < 0.72 ? 2.1 : 3.2;
  const spanY = aspect < 0.72 ? 2.5 : 2.1;
  const knotDefs: ReadonlyArray<{
    readonly plane: 0 | 1 | 2;
    readonly p0: Vec3;
    readonly p1: Vec3;
    readonly p2: Vec3;
    readonly p3: Vec3;
    readonly width: number;
    readonly braids: number;
  }> = [
    // Far shadow tendrils (plane 0)
    {
      plane: 0,
      p0: { x: -spanX, y: spanY * 0.78, z: -1.42 },
      p1: { x: -spanX * 0.25, y: -spanY * 0.18, z: -1.2 },
      p2: { x: spanX * 0.32, y: spanY * 0.62, z: -1.35 },
      p3: { x: spanX, y: -spanY * 0.34, z: -1.5 },
      width: 0.105,
      braids: 2,
    },
    {
      plane: 0,
      p0: { x: -spanX, y: -spanY * 0.64, z: -1.38 },
      p1: { x: -spanX * 0.1, y: spanY * 0.45, z: -1.1 },
      p2: { x: spanX * 0.38, y: -spanY * 0.75, z: -1.28 },
      p3: { x: spanX, y: spanY * 0.56, z: -1.45 },
      width: 0.098,
      braids: 2,
    },
    {
      plane: 0,
      p0: { x: -spanX * 0.65, y: spanY, z: -1.32 },
      p1: { x: spanX * 0.45, y: spanY * 0.28, z: -1.16 },
      p2: { x: -spanX * 0.52, y: -spanY * 0.34, z: -1.3 },
      p3: { x: spanX * 0.62, y: -spanY, z: -1.46 },
      width: 0.09,
      braids: 2,
    },
    {
      plane: 0,
      p0: { x: spanX * 0.72, y: spanY, z: -1.28 },
      p1: { x: -spanX * 0.38, y: spanY * 0.52, z: -1.14 },
      p2: { x: spanX * 0.26, y: -spanY * 0.48, z: -1.24 },
      p3: { x: -spanX * 0.84, y: -spanY, z: -1.42 },
      width: 0.088,
      braids: 2,
    },
    // Mid silver-grey knots (plane 1)
    {
      plane: 1,
      p0: { x: -spanX, y: spanY * 0.24, z: -0.68 },
      p1: { x: -spanX * 0.3, y: spanY * 0.9, z: -0.42 },
      p2: { x: spanX * 0.25, y: -spanY * 0.38, z: -0.72 },
      p3: { x: spanX, y: spanY * 0.32, z: -0.58 },
      width: 0.04,
      braids: 3,
    },
    {
      plane: 1,
      p0: { x: -spanX * 0.92, y: -spanY * 0.98, z: -0.62 },
      p1: { x: spanX * 0.14, y: -spanY * 0.05, z: -0.34 },
      p2: { x: -spanX * 0.36, y: spanY * 0.66, z: -0.64 },
      p3: { x: spanX * 0.88, y: spanY * 0.98, z: -0.54 },
      width: 0.036,
      braids: 3,
    },
    {
      plane: 1,
      p0: { x: spanX, y: -spanY * 0.54, z: -0.75 },
      p1: { x: spanX * 0.22, y: spanY * 0.16, z: -0.48 },
      p2: { x: -spanX * 0.28, y: -spanY * 0.82, z: -0.62 },
      p3: { x: -spanX, y: -spanY * 0.14, z: -0.7 },
      width: 0.038,
      braids: 2,
    },
    {
      plane: 1,
      p0: { x: -spanX * 0.42, y: spanY, z: -0.58 },
      p1: { x: -spanX * 0.88, y: spanY * 0.36, z: -0.38 },
      p2: { x: spanX * 0.56, y: spanY * 0.14, z: -0.66 },
      p3: { x: spanX, y: spanY * 0.72, z: -0.52 },
      width: 0.034,
      braids: 2,
    },
    {
      plane: 1,
      p0: { x: -spanX, y: -spanY * 0.82, z: -0.6 },
      p1: { x: -spanX * 0.18, y: -spanY * 0.54, z: -0.35 },
      p2: { x: spanX * 0.42, y: -spanY * 0.92, z: -0.58 },
      p3: { x: spanX, y: -spanY * 0.26, z: -0.68 },
      width: 0.034,
      braids: 2,
    },
    // Near crisp white silk strands (plane 2)
    {
      plane: 2,
      p0: { x: -spanX, y: spanY * 0.48, z: -0.04 },
      p1: { x: -spanX * 0.24, y: spanY * 0.12, z: 0.2 },
      p2: { x: spanX * 0.28, y: spanY * 0.72, z: 0.08 },
      p3: { x: spanX, y: spanY * 0.08, z: -0.08 },
      width: 0.017,
      braids: 3,
    },
    {
      plane: 2,
      p0: { x: -spanX, y: -spanY * 0.28, z: 0.04 },
      p1: { x: -spanX * 0.15, y: -spanY * 0.76, z: 0.24 },
      p2: { x: spanX * 0.34, y: -spanY * 0.16, z: 0.05 },
      p3: { x: spanX, y: -spanY * 0.68, z: -0.1 },
      width: 0.016,
      braids: 3,
    },
    {
      plane: 2,
      p0: { x: -spanX * 0.12, y: spanY, z: 0.02 },
      p1: { x: -spanX * 0.66, y: spanY * 0.22, z: 0.18 },
      p2: { x: spanX * 0.18, y: -spanY * 0.22, z: -0.04 },
      p3: { x: -spanX * 0.38, y: -spanY, z: 0.12 },
      width: 0.015,
      braids: 2,
    },
    {
      plane: 2,
      p0: { x: spanX * 0.36, y: spanY, z: -0.02 },
      p1: { x: spanX * 0.88, y: spanY * 0.16, z: 0.19 },
      p2: { x: -spanX * 0.06, y: -spanY * 0.36, z: 0.08 },
      p3: { x: spanX * 0.56, y: -spanY, z: -0.06 },
      width: 0.015,
      braids: 2,
    },
    {
      plane: 2,
      p0: { x: -spanX, y: spanY * 0.86, z: 0.08 },
      p1: { x: -spanX * 0.42, y: spanY * 0.64, z: 0.22 },
      p2: { x: spanX * 0.14, y: spanY * 0.92, z: 0.06 },
      p3: { x: spanX, y: spanY * 0.44, z: -0.05 },
      width: 0.014,
      braids: 2,
    },
  ];

  knotDefs.forEach((def, kIdx) => {
    for (let b = 0; b < def.braids; b++) {
      const off = (b - (def.braids - 1) / 2) * (def.plane === 0 ? 0.18 : def.plane === 1 ? 0.095 : 0.048);
      const wave = Math.sin(kIdx * 1.7 + b * 2.1) * 0.14;
      strands.push({
        edgeId: `knot_p${def.plane}_${kIdx}_${b}`,
        points: sampleCubicBezier3D(
          { x: def.p0.x, y: def.p0.y + off, z: def.p0.z },
          { x: def.p1.x + wave, y: def.p1.y - off * 0.9, z: def.p1.z + b * 0.04 },
          { x: def.p2.x - wave, y: def.p2.y + off * 1.1, z: def.p2.z - b * 0.04 },
          { x: def.p3.x, y: def.p3.y - off, z: def.p3.z },
          30,
        ),
        branchIndex: (kIdx + b) % 6,
        strandIndex: b,
        fromId: `knot_${kIdx}`,
        toId: `knot_${kIdx}`,
        isAmbientTendril: true,
        plane: def.plane,
        ribbonWidth: def.width * (b === 0 ? 1.0 : 0.74),
      });
    }
  });

  return strands;
}

/**
 * Generates organic 3D orbital membrane rings hugging a hollow void-black cavity.
 */
export function buildNodeMembraneRing3D(
  node: TopologyNode,
  strandIndex: number,
  width: number,
  height: number,
  segments = 52,
): Vec3[] {
  const aspect = width / Math.max(1, height);
  const spreadX = aspect < 0.72 ? 0.64 : aspect < 1 ? 0.8 : 1.08;
  const spreadY = aspect < 0.72 ? 1.38 : 1.0;
  const base = getNodeWorldPos(node);
  const center: Vec3 = { x: base.x * spreadX, y: base.y * spreadY, z: base.z };
  const rBase = getNodeWorldRadius(node) * (aspect < 0.72 ? 0.92 : 1.0);

  const seed = (node.code.charCodeAt(0) * 13 + node.id.length * 19 + strandIndex * 7) * 0.41;
  const ringOffset = (strandIndex - (node.ring_strands - 1) / 2) * 0.011;
  const tiltX = Math.sin(seed * 0.6) * 0.065;
  const tiltY = Math.cos(seed * 0.5) * 0.065;

  const pts: Vec3[] = [];
  for (let i = 0; i <= segments; i++) {
    const theta = (i / segments) * Math.PI * 2;
    const wobble =
      Math.sin(theta * 3 + seed) * (0.008 + (strandIndex % 3) * 0.004) +
      Math.cos(theta * 5 - seed * 0.8) * 0.0045;
    const r = Math.max(0.05, rBase + ringOffset + wobble);
    const lx = Math.cos(theta) * r;
    const ly = Math.sin(theta) * r;
    pts.push({
      x: center.x + lx,
      y: center.y + ly,
      z: center.z + lx * tiltX + ly * tiltY + Math.sin(theta * 2 + seed) * 0.016,
    });
  }
  return pts;
}

/**
 * Legacy-compatible 2D projection helper preserved for unit tests & Canvas fallback checks.
 */
export function projectNodes(
  graph: TopologyGraph,
  width: number,
  height: number,
  activeNodeId: string | null,
  zoom: ZoomState,
): ProjectedNode[] {
  const minDim = Math.max(120, Math.min(width, height));
  const halfW = width / 2;
  const halfH = height / 2;
  const minHitRadius = MIN_TOUCH_TARGET_PX / 2;

  return graph.nodes.map((node) => {
    const baseCx = halfW + node.nx * minDim * 0.96;
    const baseCy = halfH + node.ny * minDim * 0.92;
    const cx = halfW + (baseCx - halfW + zoom.offsetX) * zoom.scale;
    const cy = halfH + (baseCy - halfH + zoom.offsetY) * zoom.scale;
    const radiusPx = Math.max(18, node.nr * minDim * zoom.scale);
    const hitRadiusPx = Math.max(radiusPx, minHitRadius);
    return {
      node,
      cx,
      cy,
      radiusPx,
      hitRadiusPx,
      hitDiameterPx: hitRadiusPx * 2,
      depth: 1,
      active: activeNodeId === node.id,
      visible: true,
    };
  });
}

export function projectFilaments(
  graph: TopologyGraph,
  projectedNodes: readonly ProjectedNode[],
  activeNodeId: string | null,
): ProjectedFilament[] {
  const byId = new Map<string, ProjectedNode>();
  for (const pn of projectedNodes) byId.set(pn.node.id, pn);

  const filaments: ProjectedFilament[] = [];

  for (const edge of graph.edges) {
    const a = byId.get(edge.from);
    const b = byId.get(edge.to);
    if (!a || !b) continue;
    const active = activeNodeId !== null && (edge.from === activeNodeId || edge.to === activeNodeId);

    const dx = b.cx - a.cx;
    const dy = b.cy - a.cy;
    const dist = Math.hypot(dx, dy) || 1;
    const nx = -dy / dist;
    const ny = dx / dist;

    for (let s = 0; s < edge.bundle_strands; s++) {
      const spread = (s - (edge.bundle_strands - 1) / 2) * 0.085;
      const bow = (edge.curvature + spread) * dist;
      const ux = dx / dist;
      const uy = dy / dist;
      const p0: Point2D = {
        x: a.cx + ux * a.radiusPx + nx * spread * 16,
        y: a.cy + uy * a.radiusPx + ny * spread * 16,
      };
      const p3: Point2D = {
        x: b.cx - ux * b.radiusPx + nx * spread * 16,
        y: b.cy - uy * b.radiusPx + ny * spread * 16,
      };
      const p1: Point2D = {
        x: a.cx + dx * 0.34 + nx * bow,
        y: a.cy + dy * 0.34 + ny * bow,
      };
      const p2: Point2D = {
        x: a.cx + dx * 0.66 + nx * bow * 0.72,
        y: a.cy + dy * 0.66 + ny * bow * 0.72,
      };
      filaments.push({
        edgeId: edge.id,
        points: sampleCubicBezier(p0, p1, p2, p3, 20),
        active,
        strandIndex: s,
      });
    }
  }

  return filaments;
}

export function sampleNodeMembraneRing(
  pn: ProjectedNode,
  strandIndex: number,
  segments = 44,
): Point2D[] {
  const pts: Point2D[] = [];
  const seed = (pn.node.code.charCodeAt(0) * 13 + strandIndex * 7) * 0.37;
  const rBase = pn.radiusPx + (strandIndex - (pn.node.ring_strands - 1) / 2) * 2.1;
  for (let i = 0; i <= segments; i++) {
    const theta = (i / segments) * Math.PI * 2;
    const wobble =
      Math.sin(theta * 3 + seed) * (1.5 + (strandIndex % 3) * 0.9) +
      Math.cos(theta * 5 - seed * 0.7) * 0.8;
    const r = Math.max(4, rBase + wobble);
    pts.push({
      x: pn.cx + Math.cos(theta) * r,
      y: pn.cy + Math.sin(theta) * r,
    });
  }
  return pts;
}

export function hitTestNode(
  projectedNodes: readonly ProjectedNode[],
  x: number,
  y: number,
): ProjectedNode | null {
  let best: ProjectedNode | null = null;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const pn of projectedNodes) {
    if (!pn.visible) continue;
    const d = Math.hypot(x - pn.cx, y - pn.cy);
    if (d <= pn.hitRadiusPx && d < bestDist) {
      best = pn;
      bestDist = d;
    }
  }
  return best;
}

export function sampleImpulsePoint(points: readonly Point2D[], tNormalized: number): Point2D | null {
  if (points.length === 0) return null;
  if (points.length === 1) return points[0] ?? null;
  const t = ((tNormalized % 1) + 1) % 1;
  const scaled = t * (points.length - 1);
  const idx = Math.min(points.length - 2, Math.floor(scaled));
  const frac = scaled - idx;
  const a = points[idx];
  const b = points[idx + 1];
  if (!a || !b) return null;
  return {
    x: a.x + (b.x - a.x) * frac,
    y: a.y + (b.y - a.y) * frac,
  };
}
