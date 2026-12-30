/**
 * Calm semantic DOM plain-text fallback (accessible final tier of WebGL2 -> Canvas2D -> Plain Text).
 * Provides full keyboard navigation, >=56px touch targets, and aria-live Observer readouts.
 */
import type { EyeRenderState, TopologyGraph } from './topology.js';
import type { EyeRendererInstance, RendererCallbacks } from './webgl2-filaments.js';

export function createPlainTextRenderer(
  host: HTMLElement,
  graph: TopologyGraph,
  callbacks: RendererCallbacks,
): EyeRendererInstance {
  const wrapper = document.createElement('div');
  wrapper.className = 'eye-plain-view';
  wrapper.setAttribute('role', 'region');
  wrapper.setAttribute('aria-label', 'Zylo topology plain-text fallback');

  const log = document.createElement('pre');
  log.className = 'eye-plain-log';
  log.setAttribute('role', 'log');
  log.setAttribute('aria-live', 'polite');

  const grid = document.createElement('div');
  grid.className = 'eye-plain-nodes';

  const buttons = new Map<string, HTMLButtonElement>();
  const handlers: Array<{ el: HTMLButtonElement; fn: () => void }> = [];

  for (const node of graph.nodes) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'eye-node-card';
    btn.dataset['nodeId'] = node.id;
    const titleSpan = document.createElement('span');
    titleSpan.textContent = node.label;
    const chipSpan = document.createElement('span');
    chipSpan.className = 'eye-node-chip';
    chipSpan.textContent = node.code;
    btn.appendChild(titleSpan);
    btn.appendChild(chipSpan);

    const fn = (): void => {
      callbacks.onNodeSelect(node.id);
    };
    btn.addEventListener('click', fn);
    handlers.push({ el: btn, fn });
    buttons.set(node.id, btn);
    grid.appendChild(btn);
  }

  wrapper.appendChild(log);
  wrapper.appendChild(grid);
  host.appendChild(wrapper);

  return {
    mode: 'plain_text',
    render(state: EyeRenderState): void {
      const modeTag = state.errorMode
        ? 'error_dimmed'
        : state.thinking
          ? 'thinking_silent'
          : state.loading
            ? 'loading_prefill'
            : 'idle';
      log.textContent = [
        `Renderer: plain_text | State: ${modeTag} | Motion: ${state.paused ? 'paused' : 'active'}`,
        `Status: ${state.statusLine}`,
        `Active node: ${state.activeNodeId ?? 'none'} | Nodes: ${graph.nodes.length} | Edges: ${graph.edges.length}`,
      ].join('\n');

      for (const node of graph.nodes) {
        const btn = buttons.get(node.id);
        if (!btn) continue;
        const active = state.activeNodeId === node.id;
        btn.dataset['active'] = active ? 'true' : 'false';
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
        const chip = btn.querySelector('.eye-node-chip');
        if (chip) {
          chip.textContent = active ? `${node.code} ACTIVE` : node.code;
        }
      }
    },
    dispose(): void {
      for (const h of handlers) {
        h.el.removeEventListener('click', h.fn);
      }
      wrapper.remove();
    },
  };
}
