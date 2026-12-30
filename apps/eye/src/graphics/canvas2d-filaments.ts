/**
 * Hand-written Canvas2D 3-plane knotted-void fallback renderer mirroring `webgl2-filaments.ts`
 * (airy-void-haze, far shadow tendrils, mid silver-grey knots, near crisp white silk strands,
 * specular knot intersections, pinpoint ~2% cyan pulses, dynamic presenceOpacity).
 */
import { projectPoint3D, sampleLiquidCurlOffset } from './math3d.js';
import {
  EYE_PALETTE,
  buildNodeMembraneRing3D,
  buildTopology3DFilaments,
  hitTestNode,
  projectNodes3D,
  type EyeRenderState,
  type ProjectedNode,
  type TopologyGraph,
} from './topology.js';
import type { EyeRendererInstance, RendererCallbacks } from './webgl2-filaments.js';

export function createCanvas2dRenderer(
  host: HTMLElement,
  graph: TopologyGraph,
  callbacks: RendererCallbacks,
): EyeRendererInstance {
  const canvas = document.createElement('canvas');
  canvas.className = 'eye-surface-canvas';
  canvas.setAttribute('aria-label', 'Zylo knotted-void neural canvas (Canvas2D fallback)');
  canvas.setAttribute('data-renderer', 'canvas2d');
  host.appendChild(canvas);

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    host.removeChild(canvas);
    throw new Error('Canvas2D context unavailable.');
  }

  let lastNodes: ProjectedNode[] = [];
  let cachedStrands: ReturnType<typeof buildTopology3DFilaments> | null = null;
  let lastStrandKey = '';

  const handlePointer = (ev: PointerEvent): void => {
    const rect = canvas.getBoundingClientRect();
    const hit = hitTestNode(lastNodes, ev.clientX - rect.left, ev.clientY - rect.top);
    if (hit) callbacks.onNodeSelect(hit.node.id);
  };

  canvas.addEventListener('pointerdown', handlePointer);

  return {
    mode: 'canvas2d',
    render(state: EyeRenderState): void {
      const rect = host.getBoundingClientRect();
      const width = Math.max(120, Math.round(rect.width || host.clientWidth || 640));
      const height = Math.max(120, Math.round(rect.height || host.clientHeight || 400));
      const dpr = state.lowPower ? 1 : Math.min(2, globalThis.devicePixelRatio || 1);
      const cw = Math.round(width * dpr);
      const ch = Math.round(height * dpr);
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw;
        canvas.height = ch;
      }

      const key = `${width < height ? 'P' : 'L'}`;
      if (!cachedStrands || key !== lastStrandKey) {
        cachedStrands = [...buildTopology3DFilaments(graph, width, height)].sort(
          (a, b) => (a.plane ?? 2) - (b.plane ?? 2),
        );
        lastStrandKey = key;
      }

      const { nodes, viewProj } = projectNodes3D(graph, width, height, state);
      lastNodes = nodes;
      callbacks.onProjectedNodes?.(nodes, width, height);

      const focusId = state.hoveredNodeId ?? state.activeNodeId ?? state.portalNodeId ?? null;
      const timeSec = state.paused ? 0 : state.timeSec ?? state.pulsePhase * 12;
      const flowAmp = state.paused ? 0 : state.lowPower ? 0.008 : 0.017;
      const presence = state.presenceOpacity ?? (state.lowPower ? 0.1 : 0.9);
      const globalAlpha = Math.max(0.08, Math.min(1, presence * Math.max(0.18, state.apertureOpen ?? 1)));
      const waveProg = state.waveProgress ?? -1;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.fillStyle = EYE_PALETTE.void;
      ctx.fillRect(0, 0, width, height);

      // Subtle airy-void-haze
      const haze = ctx.createRadialGradient(width * 0.5, height * 0.48, 0, width * 0.5, height * 0.48, Math.max(width, height) * 0.62);
      haze.addColorStop(0, `rgba(20, 24, 34, ${(0.38 * globalAlpha).toFixed(3)})`);
      haze.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = haze;
      ctx.fillRect(0, 0, width, height);

      ctx.globalAlpha = globalAlpha;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.globalCompositeOperation = 'lighter';

      for (const st of cachedStrands) {
        if (st.points.length < 2) continue;
        const plane = st.plane ?? (st.isAmbientTendril ? 1 : 2);
        const active = focusId !== null && (st.fromId === focusId || st.toId === focusId) && !st.isAmbientTendril;

        ctx.beginPath();
        let moved = false;
        for (let i = 0; i < st.points.length; i++) {
          const baseP = st.points[i]!;
          const off = flowAmp > 0 ? sampleLiquidCurlOffset(baseP, timeSec, flowAmp * (plane === 0 ? 0.65 : 1)) : { x: 0, y: 0, z: 0 };
          const pr = projectPoint3D(
            { x: baseP.x + off.x, y: baseP.y + off.y, z: baseP.z + off.z },
            viewProj,
            width,
            height,
          );
          if (!pr.visible) continue;
          if (!moved) {
            ctx.moveTo(pr.x, pr.y);
            moved = true;
          } else {
            ctx.lineTo(pr.x, pr.y);
          }
        }
        if (!moved) continue;

        if (state.errorMode) {
          ctx.lineWidth = plane === 0 ? 6 : 1.4;
          ctx.strokeStyle = 'rgba(74, 78, 87, 0.25)';
        } else if (plane === 0) {
          ctx.lineWidth = 10;
          ctx.strokeStyle = 'rgba(72, 82, 96, 0.14)';
        } else if (plane === 1) {
          ctx.lineWidth = active ? 2.4 : 2.1;
          ctx.strokeStyle = active ? 'rgba(180, 240, 250, 0.36)' : 'rgba(156, 163, 175, 0.26)';
        } else {
          ctx.lineWidth = active ? 1.7 : 1.15;
          ctx.strokeStyle = active ? 'rgba(190, 245, 255, 0.56)' : 'rgba(243, 244, 246, 0.42)';
        }
        ctx.stroke();

        // Specular knot intersection beads / pinpoint traveling pulse
        if (!state.errorMode && plane >= 1 && (active || waveProg >= 0 || st.strandIndex === 0)) {
          const rawT =
            waveProg >= 0
              ? waveProg - st.branchIndex * 0.11
              : (state.pulsePhase + st.strandIndex * 0.17 + st.branchIndex * 0.13) % 1;
          if (rawT >= 0 && rawT <= 1) {
            const pt = st.points[Math.min(st.points.length - 1, Math.floor(rawT * (st.points.length - 1)))]!;
            const pr = projectPoint3D(pt, viewProj, width, height);
            if (pr.visible) {
              ctx.beginPath();
              ctx.arc(pr.x, pr.y, active ? 2.8 : 1.9, 0, Math.PI * 2);
              ctx.fillStyle = active ? EYE_PALETTE.cyanActive : EYE_PALETTE.wireBright;
              ctx.fill();
            }
          }
        }
      }

      // Subtle silk membrane halos framing each node clearing
      for (const pn of nodes) {
        if (!pn.visible) continue;
        const isActive = focusId === pn.node.id;
        for (let s = 0; s < Math.min(3, pn.node.ring_strands); s++) {
          const ring3d = buildNodeMembraneRing3D(pn.node, s * 2, width, height, 38);
          ctx.beginPath();
          let started = false;
          for (let i = 0; i < ring3d.length; i++) {
            const baseP = ring3d[i]!;
            const off = flowAmp > 0 ? sampleLiquidCurlOffset(baseP, timeSec, flowAmp * 0.32) : { x: 0, y: 0, z: 0 };
            const pr = projectPoint3D(
              { x: baseP.x + off.x, y: baseP.y + off.y, z: baseP.z + off.z },
              viewProj,
              width,
              height,
            );
            if (!pr.visible) continue;
            if (!started) {
              ctx.moveTo(pr.x, pr.y);
              started = true;
            } else {
              ctx.lineTo(pr.x, pr.y);
            }
          }
          if (!started) continue;
          ctx.lineWidth = isActive ? 1.2 : 0.85;
          ctx.strokeStyle = state.errorMode
            ? 'rgba(74, 78, 87, 0.28)'
            : isActive
              ? 'rgba(0, 229, 255, 0.36)'
              : 'rgba(229, 231, 235, 0.22)';
          ctx.stroke();
        }
      }

      ctx.restore();
    },
    dispose(): void {
      canvas.removeEventListener('pointerdown', handlePointer);
      canvas.remove();
    },
  };
}
