/**
 * Hand-written Canvas2D fallback renderer mirroring `webgl2-filaments.ts` identically
 * (void black circles, bundled orbital filament membranes, white-impulse loading pulse,
 * cyan active-only chips, dimmed-wire error mode, >=56px touch hit-boxes).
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
import type { EyeRendererInstance, RendererCallbacks } from './webgl2-filaments.js';

export function createCanvas2dRenderer(
  host: HTMLElement,
  graph: TopologyGraph,
  callbacks: RendererCallbacks,
): EyeRendererInstance {
  const canvas = document.createElement('canvas');
  canvas.className = 'eye-surface-canvas';
  canvas.setAttribute('aria-label', 'Zylo neural topology canvas (Canvas2D)');
  host.appendChild(canvas);

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    host.removeChild(canvas);
    throw new Error('Canvas2D context unavailable.');
  }

  let lastNodes: ProjectedNode[] = [];

  const handlePointer = (ev: PointerEvent): void => {
    const rect = canvas.getBoundingClientRect();
    const x = ev.clientX - rect.left;
    const y = ev.clientY - rect.top;
    const hit = hitTestNode(lastNodes, x, y);
    if (hit) callbacks.onNodeSelect(hit.node.id);
  };

  canvas.addEventListener('pointerdown', handlePointer);

  return {
    mode: 'canvas2d',
    render(state: EyeRenderState): void {
      const rect = host.getBoundingClientRect();
      const width = Math.max(120, Math.round(rect.width || host.clientWidth || 640));
      const height = Math.max(120, Math.round(rect.height || host.clientHeight || 400));
      const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
      if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.fillStyle = EYE_PALETTE.void;
      ctx.fillRect(0, 0, width, height);

      const projected = projectNodes(graph, width, height, state.activeNodeId, state.zoom);
      lastNodes = projected;
      const filaments = projectFilaments(graph, projected, state.activeNodeId);

      // Draw curved filament bundles.
      for (const fil of filaments) {
        if (fil.points.length < 2) continue;
        ctx.beginPath();
        const first = fil.points[0]!;
        ctx.moveTo(first.x, first.y);
        for (let i = 1; i < fil.points.length; i++) {
          const p = fil.points[i]!;
          ctx.lineTo(p.x, p.y);
        }
        ctx.lineWidth = fil.active ? 1.15 : 0.7;
        ctx.strokeStyle = state.errorMode
          ? 'rgba(74, 74, 74, 0.35)'
          : fil.active
            ? 'rgba(232, 232, 232, 0.65)'
            : 'rgba(138, 138, 138, 0.28)';
        ctx.stroke();

        // Honest white-impulse pulse traveling along active/loading wires.
        if (!state.errorMode && (state.loading || state.thinking || fil.active)) {
          const p = sampleImpulsePoint(fil.points, state.pulsePhase + fil.strandIndex * 0.14);
          if (p) {
            ctx.beginPath();
            ctx.arc(p.x, p.y, fil.active ? 2.6 : 1.9, 0, Math.PI * 2);
            ctx.fillStyle = fil.active && !state.loading ? EYE_PALETTE.cyanActive : EYE_PALETTE.wireBright;
            ctx.fill();
          }
        }
      }

      // Draw void-black interior circles wrapped in organic orbital filament rings.
      for (const pn of projected) {
        ctx.beginPath();
        ctx.arc(pn.cx, pn.cy, pn.radiusPx, 0, Math.PI * 2);
        ctx.fillStyle = EYE_PALETTE.void;
        ctx.fill();

        for (let s = 0; s < pn.node.ring_strands; s++) {
          const ring = sampleNodeMembraneRing(pn, s, 44);
          if (ring.length < 2) continue;
          ctx.beginPath();
          const start = ring[0]!;
          ctx.moveTo(start.x, start.y);
          for (let i = 1; i < ring.length; i++) {
            const p = ring[i]!;
            ctx.lineTo(p.x, p.y);
          }
          ctx.lineWidth = pn.active ? 1.1 : 0.75;
          ctx.strokeStyle = state.errorMode
            ? 'rgba(74, 74, 74, 0.4)'
            : pn.active
              ? 'rgba(0, 229, 255, 0.72)'
              : 'rgba(220, 220, 220, 0.36)';
          ctx.stroke();
        }

        // Sparse monospace micro-readout & cyan chip only on active node.
        ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = state.errorMode ? EYE_PALETTE.wireDim : EYE_PALETTE.ink;
        ctx.fillText(pn.node.label, pn.cx, pn.cy - 6);

        const chipText = pn.active ? `${pn.node.code} ACTIVE` : pn.node.code;
        const chipW = Math.max(44, chipText.length * 6.8 + 10);
        const chipH = 16;
        const chipX = pn.cx - chipW / 2;
        const chipY = pn.cy + 5;
        ctx.fillStyle = pn.active && !state.errorMode ? EYE_PALETTE.cyanActive : EYE_PALETTE.void;
        ctx.fillRect(chipX, chipY, chipW, chipH);
        ctx.strokeStyle =
          pn.active && !state.errorMode ? EYE_PALETTE.cyanActive : EYE_PALETTE.hairline;
        ctx.lineWidth = 1;
        ctx.strokeRect(chipX, chipY, chipW, chipH);
        ctx.fillStyle =
          pn.active && !state.errorMode ? EYE_PALETTE.void : EYE_PALETTE.inkMuted;
        ctx.font = '9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.fillText(chipText, pn.cx, chipY + chipH / 2 + 0.5);
      }

      ctx.restore();
    },
    dispose(): void {
      canvas.removeEventListener('pointerdown', handlePointer);
      canvas.remove();
    },
  };
}
