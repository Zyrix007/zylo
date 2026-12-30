/**
 * Main Eye Hub diegetic 1+5 void-ring node layer, Command Palette, Observer toast rail,
 * plus backward-compatible M1 `mountHubBars` / `getMobileActionBarDescriptors` exports.
 *
 * Zero stacked top/bottom wireframe button walls. Circles ARE the menus (>=56px hit targets).
 */
import type { EyeFontScale, EyeSurfaceId } from '../adapters/engine-session.js';
import type { EyeRendererPreference } from '../graphics/fallback-controller.js';
import type { ProjectedNode, TopologyGraph } from '../graphics/topology.js';
import { animateSpringEntrance, triggerHaptic } from '../gestures/springs.js';
import { A11Y_COPY, LIFECYCLE_COPY } from './observer-copy-b.js';

export interface HubActionDescriptor {
  readonly id: string;
  readonly label: string;
  readonly active?: boolean;
}

export function getMobileActionBarDescriptors(opts: {
  readonly pureHarness: boolean;
  readonly activeSurface: EyeSurfaceId;
  readonly hasSnapshots: boolean;
}): readonly HubActionDescriptor[] {
  return [
    { id: 'save', label: LIFECYCLE_COPY.hub_bar_save },
    { id: 'rollback', label: LIFECYCLE_COPY.hub_bar_rollback, active: opts.hasSnapshots },
    { id: 'model', label: LIFECYCLE_COPY.hub_bar_model, active: opts.activeSurface === 'lifecycle' },
    { id: 'close_episode', label: LIFECYCLE_COPY.hub_bar_close_episode },
    { id: 'pure_harness', label: LIFECYCLE_COPY.hub_bar_pure_harness, active: opts.pureHarness },
  ];
}

export const FONT_SCALE_OPTIONS: readonly EyeFontScale[] = Object.freeze([1, 1.15, 1.3]);

export function nextFontScale(current: EyeFontScale): EyeFontScale {
  const idx = FONT_SCALE_OPTIONS.indexOf(current);
  return FONT_SCALE_OPTIONS[(idx + 1) % FONT_SCALE_OPTIONS.length] ?? 1;
}

export interface VoidNodeLayerCallbacks {
  readonly onSelect: (nodeId: string) => void;
  readonly onHover?: (nodeId: string | null) => void;
}

export interface VoidNodeLayerController {
  updateProjected(nodes: readonly ProjectedNode[], activeNodeId: string | null): void;
  dispose(): void;
}

/**
 * Mounts crisp accessible DOM `<button>` hit-targets positioned directly over the
 * 3D-projected hollow void rings (`>=56px` hit diameter, keyboard navigable).
 */
export function mountVoidNodeLayer(
  host: HTMLElement,
  graph: TopologyGraph,
  callbacks: VoidNodeLayerCallbacks,
): VoidNodeLayerController {
  const buttons = new Map<string, HTMLButtonElement>();
  const hint = document.createElement('div');
  hint.className = 'eye-hub-hint';
  hint.textContent = 'SELECT NODE  //  DRAG PARALLAX  //  ESC BLINKS';

  const handlers: Array<{ el: HTMLButtonElement; type: string; fn: EventListener }> = [];

  graph.nodes.forEach((node, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'eye-void-node';
    btn.dataset['nodeId'] = node.id;
    btn.dataset['pupil'] = node.isPupil ? 'true' : 'false';
    btn.dataset['active'] = node.isPupil ? 'true' : 'false';
    btn.setAttribute('aria-label', `${node.label} node (shortcut ${idx + 1})`);
    btn.setAttribute('aria-keyshortcuts', String(idx + 1));

    const ring = document.createElement('span');
    ring.className = 'eye-void-node-ring';
    ring.setAttribute('aria-hidden', 'true');

    const label = document.createElement('span');
    label.className = 'eye-void-node-label';
    label.textContent = node.label;

    const code = document.createElement('span');
    code.className = 'eye-void-node-code';
    code.textContent = node.code;

    btn.append(ring, label, code);

    const onClick = (): void => {
      triggerHaptic('portal');
      callbacks.onSelect(node.id);
    };
    const onEnter = (): void => callbacks.onHover?.(node.id);
    const onLeave = (): void => callbacks.onHover?.(null);

    btn.addEventListener('click', onClick);
    btn.addEventListener('pointerenter', onEnter);
    btn.addEventListener('pointerleave', onLeave);
    btn.addEventListener('focus', onEnter);
    btn.addEventListener('blur', onLeave);

    handlers.push(
      { el: btn, type: 'click', fn: onClick as EventListener },
      { el: btn, type: 'pointerenter', fn: onEnter as EventListener },
      { el: btn, type: 'pointerleave', fn: onLeave as EventListener },
      { el: btn, type: 'focus', fn: onEnter as EventListener },
      { el: btn, type: 'blur', fn: onLeave as EventListener },
    );

    buttons.set(node.id, btn);
    host.appendChild(btn);
  });

  const parentShell = host.parentElement;
  if (parentShell) {
    parentShell.appendChild(hint);
  }

  return {
    updateProjected(nodes, activeNodeId): void {
      for (const pn of nodes) {
        const btn = buttons.get(pn.node.id);
        if (!btn) continue;
        if (!pn.visible) {
          btn.style.opacity = '0';
          btn.style.pointerEvents = 'none';
          continue;
        }
        const diam = Math.max(56, Math.round(pn.hitDiameterPx * 0.92));
        btn.style.opacity = '1';
        btn.style.pointerEvents = 'auto';
        btn.style.width = `${diam}px`;
        btn.style.height = `${diam}px`;
        btn.style.transform = `translate3d(${pn.cx.toFixed(1)}px, ${pn.cy.toFixed(1)}px, 0) translate(-50%, -50%)`;
        const isActive = activeNodeId ? activeNodeId === pn.node.id : Boolean(pn.node.isPupil);
        btn.dataset['active'] = isActive ? 'true' : 'false';
      }
      const inHub = parentShell?.dataset['surface'] === 'hub';
      hint.style.opacity = inHub ? '0.68' : '0';
    },
    dispose(): void {
      for (const h of handlers) {
        h.el.removeEventListener(h.type, h.fn);
      }
      for (const btn of buttons.values()) btn.remove();
      buttons.clear();
      hint.remove();
    },
  };
}

export interface CommandPaletteAction {
  readonly id: string;
  readonly label: string;
  readonly shortcut?: string;
  readonly run: () => void;
}

export function mountCommandPalette(
  host: HTMLElement,
  actions: readonly CommandPaletteAction[],
  onClose: () => void,
): () => void {
  host.innerHTML = '';
  const backdrop = document.createElement('div');
  backdrop.className = 'eye-palette-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-label', 'Command palette');

  const panel = document.createElement('div');
  panel.className = 'eye-palette-panel';

  const input = document.createElement('input');
  input.type = 'search';
  input.className = 'eye-input';
  input.placeholder = 'Filter command.';
  input.setAttribute('aria-label', 'Filter commands');

  const list = document.createElement('div');
  list.className = 'eye-palette-list eye-scroller';

  const renderItems = (query: string): void => {
    list.innerHTML = '';
    const q = query.trim().toLowerCase();
    const filtered = q
      ? actions.filter((a) => a.label.toLowerCase().includes(q) || a.id.toLowerCase().includes(q))
      : actions;
    if (filtered.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'eye-muted';
      empty.textContent = 'No matching commands.';
      list.appendChild(empty);
      return;
    }
    for (const act of filtered) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'eye-palette-item';
      const lbl = document.createElement('span');
      lbl.textContent = act.label;
      const key = document.createElement('span');
      key.className = 'eye-palette-key';
      key.textContent = act.shortcut ?? '';
      btn.append(lbl, key);
      btn.addEventListener('click', () => {
        triggerHaptic('tap');
        onClose();
        act.run();
      });
      list.appendChild(btn);
    }
  };

  input.addEventListener('input', () => renderItems(input.value));
  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) onClose();
  });

  panel.append(input, list);
  backdrop.appendChild(panel);
  host.appendChild(backdrop);
  renderItems('');
  const anim = animateSpringEntrance(panel, { fromY: -10, fromScale: 0.99, durationMs: 220 });
  globalThis.setTimeout(() => input.focus(), 10);

  return () => {
    anim.cancel();
    backdrop.remove();
  };
}

export function showObserverToast(railEl: HTMLElement | null, message: string, durationMs = 3400): void {
  if (!railEl) return;
  railEl.innerHTML = '';
  const toast = document.createElement('div');
  toast.className = 'eye-toast';
  toast.textContent = message;
  railEl.appendChild(toast);
  const anim = animateSpringEntrance(toast, { fromY: -6, fromScale: 0.98, durationMs: 220 });
  globalThis.setTimeout(() => {
    anim.cancel();
    if (toast.parentElement === railEl) toast.remove();
  }, durationMs);
}

/* --- Backward-compatible M1 HubBar exports (zero permanent bar rendered in Phase 1.5 shell) --- */

export interface HubBarCallbacks {
  readonly onSave: () => void;
  readonly onRollback: () => void;
  readonly onOpenModel: () => void;
  readonly onCloseEpisode: () => void;
  readonly onTogglePureHarness: () => void;
  readonly onNavigate: (surface: EyeSurfaceId) => void;
  readonly onTogglePlainText: () => void;
  readonly onCycleFontScale: () => void;
  readonly onToggleReducedMotion: () => void;
}

export interface HubBarController {
  update(state: {
    readonly pureHarness: boolean;
    readonly activeSurface: EyeSurfaceId;
    readonly hasSnapshots: boolean;
    readonly rendererPref: EyeRendererPreference;
    readonly fontScale: EyeFontScale;
    readonly reducedMotion: boolean;
  }): void;
  dispose(): void;
}

export function mountHubBars(
  navHost: HTMLElement,
  bottomHost: HTMLElement,
  callbacks: HubBarCallbacks,
): HubBarController {
  const navBar = document.createElement('nav');
  navBar.className = 'eye-wire-tabs';
  navBar.setAttribute('aria-label', 'Eye surface navigation');

  const bottomBar = document.createElement('nav');
  bottomBar.className = 'eye-play-dock';
  bottomBar.setAttribute('aria-label', 'One-handed session actions');

  const makeBtn = (label: string, onClick: () => void, cls: string): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.textContent = label;
    b.addEventListener('click', onClick);
    return b;
  };

  const navHub = makeBtn('Hub', () => callbacks.onNavigate('hub'), 'eye-wire-tab');
  const navPlay = makeBtn('Play', () => callbacks.onNavigate('play'), 'eye-wire-tab');
  const navLife = makeBtn('Controls', () => callbacks.onNavigate('lifecycle'), 'eye-wire-tab');
  const btnPlain = makeBtn(A11Y_COPY.plain_text_toggle, callbacks.onTogglePlainText, 'eye-wire-tab');
  const btnScale = makeBtn(`${A11Y_COPY.font_scale_label}: 100%`, callbacks.onCycleFontScale, 'eye-wire-tab');
  const btnMotion = makeBtn(`${A11Y_COPY.motion_kill_label}: off`, callbacks.onToggleReducedMotion, 'eye-wire-tab');
  navBar.append(navHub, navPlay, navLife, btnPlain, btnScale, btnMotion);

  const btnSave = makeBtn(LIFECYCLE_COPY.hub_bar_save, callbacks.onSave, 'eye-dock-btn');
  const btnRollback = makeBtn(LIFECYCLE_COPY.hub_bar_rollback, callbacks.onRollback, 'eye-dock-btn');
  const btnModel = makeBtn(LIFECYCLE_COPY.hub_bar_model, callbacks.onOpenModel, 'eye-dock-btn');
  const btnClose = makeBtn(LIFECYCLE_COPY.hub_bar_close_episode, callbacks.onCloseEpisode, 'eye-dock-btn');
  const btnHarness = makeBtn(LIFECYCLE_COPY.hub_bar_pure_harness, callbacks.onTogglePureHarness, 'eye-dock-btn');
  bottomBar.append(btnSave, btnRollback, btnModel, btnClose, btnHarness);

  navHost.appendChild(navBar);
  bottomHost.appendChild(bottomBar);

  return {
    update(st): void {
      navHub.dataset['active'] = st.activeSurface === 'hub' ? 'true' : 'false';
      navPlay.dataset['active'] = st.activeSurface === 'play' ? 'true' : 'false';
      navLife.dataset['active'] = st.activeSurface === 'lifecycle' ? 'true' : 'false';
      btnPlain.dataset['active'] = st.rendererPref === 'plain_text' ? 'true' : 'false';
      btnScale.textContent = `${A11Y_COPY.font_scale_label}: ${Math.round(st.fontScale * 100)}%`;
      btnMotion.dataset['active'] = st.reducedMotion ? 'true' : 'false';
      btnMotion.textContent = `${A11Y_COPY.motion_kill_label}: ${st.reducedMotion ? 'on' : 'off'}`;
      btnRollback.dataset['active'] = st.hasSnapshots ? 'true' : 'false';
      btnRollback.disabled = !st.hasSnapshots;
      btnHarness.dataset['active'] = st.pureHarness ? 'true' : 'false';
      btnHarness.setAttribute('aria-pressed', st.pureHarness ? 'true' : 'false');
    },
    dispose(): void {
      navBar.remove();
      bottomBar.remove();
    },
  };
}
