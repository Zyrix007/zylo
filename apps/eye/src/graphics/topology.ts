/**
 * Shared deterministic neural-topology geometry derived from `ref_m1_neural_topology_v1.jpg`.
 * Pure math (zero DOM / zero Node dependencies) so WebGL2, Canvas2D, Plain Text, and
 * Node tests consume the exact same coordinates, filament membranes, and hit-boxes.
 */

export const MIN_TOUCH_TARGET_PX = 56;

export const EYE_PALETTE = Object.freeze({
  void: '#000000',
  surface: '#0a0a0a',
  hairline: '#2a2a2a',
  wireDim: '#4a4a4a',
  wire: '#8a8a8a',
  wireBright: '#e8e8e8',
  ink: '#f2f2f2',
  inkMuted: '#9a9a9a',
  cyanActive: '#00e5ff',
});

export interface TopologyNode {
  readonly id: string;
  readonly label: string;
  readonly code: string;
  /** Normalized position in [-0.85, 0.85] around viewport center. */
  readonly nx: number;
  readonly ny: number;
  /** Normalized circle radius relative to min(width, height). */
  readonly nr: number;
  readonly ring_strands: number;
}

export interface TopologyEdge {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly bundle_strands: number;
  readonly curvature: number;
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
  readonly active: boolean;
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

export interface ZoomState {
  readonly scale: number;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly focusNodeId: string | null;
}

export interface EyeRenderState {
  readonly activeNodeId: string | null;
  readonly pulsePhase: number;
  readonly loading: boolean;
  readonly thinking: boolean;
  readonly errorMode: boolean;
  readonly paused: boolean;
  readonly statusLine: string;
  readonly zoom: ZoomState;
}

/**
 * Pure harness structural topology (zero narrative, canon, or story semantics).
 */
export const DEFAULT_EYE_TOPOLOGY: TopologyGraph = Object.freeze({
  nodes: Object.freeze([
    Object.freeze({ id: 'hub', label: 'CORE', code: 'C-01', nx: 0.06, ny: -0.02, nr: 0.17, ring_strands: 9 }),
    Object.freeze({ id: 'ledger', label: 'LEDGER', code: 'L-02', nx: -0.34, ny: 0.22, nr: 0.105, ring_strands: 7 }),
    Object.freeze({ id: 'vector', label: 'VECTOR', code: 'V-03', nx: -0.28, ny: -0.30, nr: 0.085, ring_strands: 6 }),
    Object.freeze({ id: 'bridge', label: 'BRIDGE', code: 'B-04', nx: 0.44, ny: -0.24, nr: 0.10, ring_strands: 7 }),
    Object.freeze({ id: 'replay', label: 'REPLAY', code: 'R-05', nx: 0.36, ny: 0.28, nr: 0.11, ring_strands: 7 }),
    Object.freeze({ id: 'ipc', label: 'LOOPBACK', code: 'I-06', nx: 0.04, ny: 0.36, nr: 0.068, ring_strands: 5 }),
  ]),
  edges: Object.freeze([
    Object.freeze({ id: 'e_hub_ledger', from: 'hub', to: 'ledger', bundle_strands: 5, curvature: 0.18 }),
    Object.freeze({ id: 'e_hub_vector', from: 'hub', to: 'vector', bundle_strands: 4, curvature: -0.16 }),
    Object.freeze({ id: 'e_hub_bridge', from: 'hub', to: 'bridge', bundle_strands: 5, curvature: -0.14 }),
    Object.freeze({ id: 'e_hub_replay', from: 'hub', to: 'replay', bundle_strands: 5, curvature: 0.16 }),
    Object.freeze({ id: 'e_hub_ipc', from: 'hub', to: 'ipc', bundle_strands: 4, curvature: 0.12 }),
    Object.freeze({ id: 'e_ledger_ipc', from: 'ledger', to: 'ipc', bundle_strands: 3, curvature: 0.22 }),
    Object.freeze({ id: 'e_ipc_replay', from: 'ipc', to: 'replay', bundle_strands: 3, curvature: -0.20 }),
    Object.freeze({ id: 'e_vector_bridge', from: 'vector', to: 'bridge', bundle_strands: 3, curvature: -0.24 }),
  ]),
});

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
    // Guarantee >= 56px interactive hit-box diameter, scaling upward with node size.
    const hitRadiusPx = Math.max(radiusPx, minHitRadius);
    return {
      node,
      cx,
      cy,
      radiusPx,
      hitRadiusPx,
      hitDiameterPx: hitRadiusPx * 2,
      active: activeNodeId === node.id,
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

/**
 * Generates organic orbital membrane strands hugging a void-black node circle.
 */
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
    const d = Math.hypot(x - pn.cx, y - pn.cy);
    if (d <= pn.hitRadiusPx && d < bestDist) {
      best = pn;
      bestDist = d;
    }
  }
  return best;
}

/**
 * Converts a point on a polyline for the traveling white-impulse highlight.
 */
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
