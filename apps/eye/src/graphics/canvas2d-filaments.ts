/**
 * Hand-written Canvas2D 3D emissive fallback renderer mirroring `webgl2-filaments.ts`
 * (shared 4x4 perspective camera, curl-noise liquid flow, hollow pitch-black void cavities,
 * additive emissive glow, staggered cyan synaptic waves, GPU low-power throttle).
 */
import {
  buildEyeCamera,
  buildViewProjMatrix,
  projectPoint3D,
  sampleLiquidCurlOffset,
} from './math3d.js';
import {
  EYE_PALETTE,
  buildNodeMembraneRing3D,
  buildTopology3DFilaments,
  getNodeWorldPos,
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
  canvas.setAttribute('aria-label', 'Zylo neural topology canvas (Canvas2D fallback)');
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
      if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
      }

      const key = `${width < height ? 'P' : 'L'}`;
      if (!cachedStrands || key !== lastStrandKey) {
        cachedStrands = buildTopology3DFilaments(graph, width, height);
        lastStrandKey = key;
      }

      const { nodes, viewProj } = projectNodes3D(graph, width, height, state);
      lastNodes = nodes;
      callbacks.onProjectedNodes?.(nodes, width, height);

      // Build camera again only for portal-relative fade awareness.
      const focusId = state.hoveredNodeId ?? state.activeNodeId ?? state.portalNodeId ?? null;
      const timeSec = state.paused ? 0 : state.timeSec ?? state.pulsePhase * 12;
      const flowAmp = state.paused ? 0 : state.lowPower ? 0.008 : 0.017;
      const globalAlpha = state.lowPower ? 0.14 : Math.max(0.06, Math.min(1, state.apertureOpen ?? 1));
      const waveProg = state.waveProgress ?? -1;

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.fillStyle = EYE_PALETTE.void;
      ctx.fillRect(0, 0, width, height);
      ctx.globalAlpha = globalAlpha;
      ctx.globalCompositeOperation = 'lighter';

      // Keep camera call tree clean if viewProj unused edge check runs.
      void buildEyeCamera;
      void buildViewProjMatrix;
      void getNodeWorldPos;

      for (const st of cachedStrands) {
        if (st.points.length < 2) continue;
        const active = focusId !== null && (st.fromId === focusId || st.toId === focusId) && !st.isAmbientTendril;
        ctx.beginPath();
        let moved = false;
        for (let i = 0; i < st.points.length; i++) {
          const baseP = st.points[i]!;
          const off = flowAmp > 0 ? sampleLiquidCurlOffset(baseP, timeSec, flowAmp) : { x: 0, y: 0, z: 0 };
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
        ctx.lineWidth = active ? 1.25 : st.isAmbientTendril ? 0.55 : 0.78;
        ctx.strokeStyle = state.errorMode
          ? 'rgba(74, 78, 87, 0.28)'
          : active
            ? 'rgba(0, 229, 255, 0.55)'
            : st.isAmbientTendril
              ? 'rgba(229, 231, 235, 0.14)'
              : 'rgba(229, 231, 235, 0.30)';
        ctx.stroke();

        // Traveling synaptic impulse dot.
        if (!state.errorMode && !st.isAmbientTendril && (state.loading || state.thinking || active || waveProg >= 0)) {
          const rawT =
            waveProg >= 0
              ? waveProg - st.branchIndex * 0.11
              : (state.pulsePhase + st.strandIndex * 0.14 + st.branchIndex * 0.11) % 1;
          if (rawT >= 0 && rawT <= 1) {
            const idx = Math.min(st.points.length - 1, Math.floor(rawT * (st.points.length - 1)));
            const baseP = st.points[idx]!;
            const off = flowAmp > 0 ? sampleLiquidCurlOffset(baseP, timeSec, flowAmp) : { x: 0, y: 0, z: 0 };
            const pr = projectPoint3D(
              { x: baseP.x + off.x, y: baseP.y + off.y, z: baseP.z + off.z },
              viewProj,
              width,
              height,
            );
            if (pr.visible) {
              ctx.beginPath();
              ctx.arc(pr.x, pr.y, active ? 2.8 : 1.9, 0, Math.PI * 2);
              ctx.fillStyle = active && !state.loading ? EYE_PALETTE.cyanActive : EYE_PALETTE.wireBright;
              ctx.fill();
            }
          }
        }
      }

      // Draw hollow pitch-black void cavities then organic orbital membrane rings.
      for (const pn of nodes) {
        if (!pn.visible) continue;
        ctx.globalCompositeOperation = 'source-over';
        ctx.beginPath();
        ctx.arc(pn.cx, pn.cy, pn.radiusPx * 0.92, 0, Math.PI * 2);
        ctx.fillStyle = EYE_PALETTE.void;
        ctx.fill();

        ctx.globalCompositeOperation = 'lighter';
        const isActive = focusId === pn.node.id;
        for (let s = 0; s < pn.node.ring_strands; s++) {
          const ring3d = buildNodeMembraneRing3D(pn.node, s, width, height, 40);
          ctx.beginPath();
          let started = false;
          for (let i = 0; i < ring3d.length; i++) {
            const baseP = ring3d[i]!;
            const off = flowAmp > 0 ? sampleLiquidCurlOffset(baseP, timeSec, flowAmp * 0.36) : { x: 0, y: 0, z: 0 };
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
          ctx.lineWidth = isActive ? 1.15 : 0.78;
          ctx.strokeStyle = state.errorMode
            ? 'rgba(74, 78, 87, 0.35)'
            : isActive
              ? 'rgba(0, 229, 255, 0.65)'
              : pn.node.isPupil
                ? 'rgba(229, 231, 235, 0.52)'
                : 'rgba(229, 231, 235, 0.36)';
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
