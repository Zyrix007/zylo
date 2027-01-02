/**
 * Hub Filament Overlay & Dual Gold+Cyan Pulse (`apps/eye/src/ui/hub-pulse.ts`)
 *
 * Lives strictly outside frozen `apps/eye/src/graphics/` (`0 B` diff):
 * - Consumes live 3D-projected node positions directly from `EyeFallbackController`
 *   so every vector wire and pulse tracks camera drag/gyro parallax 1:1.
 * - Draws razor-crisp white silk Bezier filament strands over the dark field so the
 *   constellation lines pop clearly on AMOLED phone screens.
 * - Runs simultaneous dual-temperature pulses: warm Leica tungsten gold (`#f0b354`)
 *   and luminous optical cyan (`#3ae6ff`) counter-traveling along the live graph.
 * - Fires a brief harmonic chromatic shockwave on boot wake, brand tap, or node launch.
 */
import type { ProjectedNode, TopologyGraph } from '../graphics/topology.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string>,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, v);
  }
  return el;
}

interface EdgeNodes {
  readonly from: string;
  readonly to: string;
  readonly curvature: number;
  readonly isHubSpoke: boolean;
  readonly halo: SVGPathElement;
  readonly silk: SVGPathElement;
  readonly silkTwin: SVGPathElement;
  readonly pulseGold: SVGPathElement;
  readonly pulseCyan: SVGPathElement;
}

interface NodeAnchor {
  readonly id: string;
  readonly isPupil: boolean;
  readonly group: SVGGElement;
}

export interface HubPulseController {
  updateProjected(nodes: readonly ProjectedNode[], width: number, height: number): void;
  fireChromaticBurst(originX?: number, originY?: number): void;
  setActiveNode(nodeId: string | null): void;
  dispose(): void;
}

/**
 * Builds an organic curved quadratic Bezier SVG path matching edge curvature.
 */
function buildArcPath(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  curvature: number,
  offsetFactor = 1,
): string {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const bow = Math.min(82, len * Math.abs(curvature) * 0.85) * Math.sign(curvature || 1) * offsetFactor;
  const cx = (x1 + x2) * 0.5 + nx * bow;
  const cy = (y1 + y2) * 0.5 + ny * bow;
  return `M${x1.toFixed(1)} ${y1.toFixed(1)} Q${cx.toFixed(1)} ${cy.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`;
}

export function createHubPulseOverlay(
  host: HTMLElement,
  graph: TopologyGraph,
): HubPulseController {
  const svg = svgEl('svg', {
    class: 'm2-hub-wires',
    fill: 'none',
    'aria-hidden': 'true',
  });

  const defs = svgEl('defs', {});

  // Soft dual chromatic radial bloom behind the central pupil junction
  const auraGold = svgEl('radialGradient', { id: 'm2-aura-gold', cx: '50%', cy: '50%', r: '50%' });
  auraGold.append(
    svgEl('stop', { offset: '0%', 'stop-color': '#f0b354', 'stop-opacity': '0.26' }),
    svgEl('stop', { offset: '55%', 'stop-color': '#e5a94c', 'stop-opacity': '0.06' }),
    svgEl('stop', { offset: '100%', 'stop-color': '#e5a94c', 'stop-opacity': '0' }),
  );

  const auraCyan = svgEl('radialGradient', { id: 'm2-aura-cyan', cx: '50%', cy: '50%', r: '50%' });
  auraCyan.append(
    svgEl('stop', { offset: '0%', 'stop-color': '#3ae6ff', 'stop-opacity': '0.24' }),
    svgEl('stop', { offset: '55%', 'stop-color': '#3ae6ff', 'stop-opacity': '0.05' }),
    svgEl('stop', { offset: '100%', 'stop-color': '#3ae6ff', 'stop-opacity': '0' }),
  );

  defs.append(auraGold, auraCyan);
  svg.appendChild(defs);

  // Breathing dual gold + cyan core halo anchored to the projected Play pupil
  const auraGroup = svgEl('g', { class: 'm2-hub-aura-group' });
  const coreGoldCircle = svgEl('circle', {
    class: 'm2-core-aura is-gold',
    r: '132',
    fill: 'url(#m2-aura-gold)',
  });
  const coreCyanCircle = svgEl('circle', {
    class: 'm2-core-aura is-cyan',
    r: '116',
    fill: 'url(#m2-aura-cyan)',
  });
  auraGroup.append(coreGoldCircle, coreCyanCircle);
  svg.appendChild(auraGroup);

  const edgesLayer = svgEl('g', { class: 'm2-hub-edge-layer' });
  const anchorsLayer = svgEl('g', { class: 'm2-hub-anchor-layer' });
  const burstLayer = svgEl('g', { class: 'm2-hub-burst-layer' });

  const edgeRefs: EdgeNodes[] = [];
  graph.edges.forEach((edge, idx) => {
    const isHubSpoke = edge.from === 'hub' || edge.to === 'hub';
    const delayGold = `-${(idx * 0.65).toFixed(2)}s`;
    const delayCyan = `-${(idx * 0.65 + 1.85).toFixed(2)}s`;
    const dur = `${(isHubSpoke ? 4.4 : 5.6 + (idx % 3) * 0.7).toFixed(2)}s`;

    const halo = svgEl('path', {
      class: `m2-wire-halo${isHubSpoke ? ' is-spoke' : ''}`,
    });
    const silk = svgEl('path', {
      class: `m2-wire-silk${isHubSpoke ? ' is-spoke' : ''}`,
    });
    const silkTwin = svgEl('path', {
      class: `m2-wire-twin${isHubSpoke ? ' is-spoke' : ''}`,
    });

    const pulseGold = svgEl('path', {
      class: `m2-wire-pulse is-gold${isHubSpoke ? ' is-spoke' : ''}`,
      pathLength: '100',
    });
    pulseGold.style.animationDuration = dur;
    pulseGold.style.animationDelay = delayGold;

    const pulseCyan = svgEl('path', {
      class: `m2-wire-pulse is-cyan${isHubSpoke ? ' is-spoke' : ''}`,
      pathLength: '100',
    });
    pulseCyan.style.animationDuration = `${(Number.parseFloat(dur) * 1.08).toFixed(2)}s`;
    pulseCyan.style.animationDelay = delayCyan;

    edgesLayer.append(halo, silk, silkTwin, pulseGold, pulseCyan);
    edgeRefs.push({
      from: edge.from,
      to: edge.to,
      curvature: edge.curvature,
      isHubSpoke,
      halo,
      silk,
      silkTwin,
      pulseGold,
      pulseCyan,
    });
  });

  const anchorRefs = new Map<string, NodeAnchor>();
  for (const node of graph.nodes) {
    const g = svgEl('g', {
      class: `m2-hub-anchor${node.isPupil ? ' is-pupil' : ''}`,
    });
    const r = node.isPupil ? 54 : 34;
    const outer = svgEl('circle', {
      class: 'm2-anchor-ring',
      cx: '0',
      cy: '0',
      r: String(r),
    });
    g.appendChild(outer);
    if (node.isPupil) {
      const goldArc = svgEl('circle', {
        class: 'm2-anchor-arc is-gold',
        cx: '0',
        cy: '0',
        r: '68',
        pathLength: '100',
      });
      const cyanArc = svgEl('circle', {
        class: 'm2-anchor-arc is-cyan',
        cx: '0',
        cy: '0',
        r: '76',
        pathLength: '100',
      });
      g.append(goldArc, cyanArc);
    }
    anchorsLayer.appendChild(g);
    anchorRefs.set(node.id, { id: node.id, isPupil: Boolean(node.isPupil), group: g });
  }

  // Twin chromatic shockwave rings (triggered on boot wake, reticle tap, or action burst)
  const burstGold = svgEl('circle', { class: 'm2-burst-ring is-gold', r: '24' });
  const burstCyan = svgEl('circle', { class: 'm2-burst-ring is-cyan', r: '24' });
  burstLayer.append(burstGold, burstCyan);

  svg.append(edgesLayer, anchorsLayer, burstLayer);
  host.appendChild(svg);

  let lastHubPos = { x: 195, y: 422 };
  let lastSizeKey = '';
  let burstTimer: ReturnType<typeof setTimeout> | null = null;
  let activeNodeId: string | null = null;

  const syncActiveClasses = (): void => {
    for (const ref of edgeRefs) {
      const hot = activeNodeId !== null && (ref.from === activeNodeId || ref.to === activeNodeId);
      ref.silk.classList.toggle('is-hot', hot);
      ref.pulseGold.classList.toggle('is-hot', hot);
      ref.pulseCyan.classList.toggle('is-hot', hot);
    }
    for (const [id, anc] of anchorRefs) {
      anc.group.classList.toggle('is-hot', activeNodeId === id);
    }
  };

  return {
    updateProjected(nodes, width, height): void {
      const w = Math.max(120, Math.round(width));
      const h = Math.max(120, Math.round(height));
      const sk = `${w}x${h}`;
      if (sk !== lastSizeKey) {
        lastSizeKey = sk;
        svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
      }

      const byId = new Map<string, ProjectedNode>();
      for (const pn of nodes) {
        byId.set(pn.node.id, pn);
        const anc = anchorRefs.get(pn.node.id);
        if (anc) {
          anc.group.setAttribute('transform', `translate(${pn.cx.toFixed(1)} ${pn.cy.toFixed(1)})`);
          anc.group.setAttribute('opacity', pn.visible ? '1' : '0');
        }
        if (pn.node.id === 'hub' && pn.visible) {
          lastHubPos = { x: pn.cx, y: pn.cy };
          coreGoldCircle.setAttribute('cx', (pn.cx - 22).toFixed(1));
          coreGoldCircle.setAttribute('cy', (pn.cy - 14).toFixed(1));
          coreCyanCircle.setAttribute('cx', (pn.cx + 26).toFixed(1));
          coreCyanCircle.setAttribute('cy', (pn.cy + 16).toFixed(1));
        }
      }

      for (const ref of edgeRefs) {
        const a = byId.get(ref.from);
        const b = byId.get(ref.to);
        if (!a || !b || !a.visible || !b.visible) {
          ref.halo.setAttribute('opacity', '0');
          ref.silk.setAttribute('opacity', '0');
          ref.silkTwin.setAttribute('opacity', '0');
          ref.pulseGold.setAttribute('opacity', '0');
          ref.pulseCyan.setAttribute('opacity', '0');
          continue;
        }
        const dMain = buildArcPath(a.cx, a.cy, b.cx, b.cy, ref.curvature, 1);
        const dTwin = buildArcPath(a.cx, a.cy, b.cx, b.cy, ref.curvature, -0.45);
        ref.halo.setAttribute('d', dMain);
        ref.silk.setAttribute('d', dMain);
        ref.silkTwin.setAttribute('d', dTwin);
        ref.pulseGold.setAttribute('d', dMain);
        ref.pulseCyan.setAttribute('d', dTwin);
        ref.halo.removeAttribute('opacity');
        ref.silk.removeAttribute('opacity');
        ref.silkTwin.removeAttribute('opacity');
        ref.pulseGold.removeAttribute('opacity');
        ref.pulseCyan.removeAttribute('opacity');
      }
    },

    fireChromaticBurst(originX, originY): void {
      const cx = (originX ?? lastHubPos.x).toFixed(1);
      const cy = (originY ?? lastHubPos.y).toFixed(1);
      burstGold.setAttribute('cx', cx);
      burstGold.setAttribute('cy', cy);
      burstCyan.setAttribute('cx', cx);
      burstCyan.setAttribute('cy', cy);

      if (burstTimer !== null) clearTimeout(burstTimer);
      burstLayer.classList.remove('is-firing');
      // Force SVG animation restart cleanly
      void svg.getBoundingClientRect();
      burstLayer.classList.add('is-firing');
      burstTimer = setTimeout(() => {
        burstLayer.classList.remove('is-firing');
        burstTimer = null;
      }, 980);
    },

    setActiveNode(nodeId): void {
      if (activeNodeId === nodeId) return;
      activeNodeId = nodeId;
      syncActiveClasses();
    },

    dispose(): void {
      if (burstTimer !== null) clearTimeout(burstTimer);
      svg.remove();
    },
  };
}
