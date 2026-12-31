/**
 * Locked Front Menu — Knotted Void Hub (`front_menu_knotted_void_hub.html`):
 * - Wide `>=56px` Apple Spatial Liquid Glass pill capsules resting organically over live wire clearings.
 * - ~2% pinpoint `#00E5FF`: tiny 6px glowing dots on `PLAY` and active node (`CHARACTERS` default whisper-rim).
 * - Minimal bottom whisper: `SELECT NODE // DRAG PARALLAX // ESC BLINKS`.
 * - Preserves backward-compatible M1 exports (`getMobileActionBarDescriptors`, `mountHubBars`).
 */
import type { EyeFontScale, EyeSurfaceId } from '../adapters/engine-session.js';
import type { EyeRendererPreference } from '../graphics/fallback-controller.js';
import type { ProjectedNode, TopologyGraph } from '../graphics/topology.js';
import { attachHubArrowNav } from '../gestures/gestures.js';
import {
  animateSpringEntrance,
  animateSpringRetarget,
  attachMagneticHover,
  computeSpatialStaggerMs,
  triggerHaptic,
} from '../gestures/springs.js';
import { showUndoToast } from './feedback.js';
import { A11Y_COPY, LIFECYCLE_COPY } from './observer-copy-b.js';
import { highlightFuzzyDom, scoreFuzzy } from './text-format.js';
import { buildHubCornerVines } from './vines.js';
import { animateZyloIconVerb, createZyloIcon, nodeIdToZyloIcon } from './zylo-icons.js';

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
  readonly onWireBurst?: (originId?: string) => void;
  readonly isReducedMotion?: () => boolean;
}

export interface VoidNodeLayerController {
  updateProjected(nodes: readonly ProjectedNode[], activeNodeId: string | null): void;
  getCapsuleElement(nodeId: string): HTMLButtonElement | null;
  playBootSettle(originId?: string): void;
  dispose(): void;
}

/**
 * Mounts wide Liquid Lens pill capsules (`>=56px` tall, smooth pill ends) positioned over
 * 3D-projected wire clearings inside the locked `1+5` knotted-void layout.
 */
export function mountVoidNodeLayer(
  host: HTMLElement,
  graph: TopologyGraph,
  callbacks: VoidNodeLayerCallbacks,
): VoidNodeLayerController {
  const buttons = new Map<string, HTMLButtonElement>();
  const hint = document.createElement('div');
  hint.className = 'eye-hub-hint';
  hint.textContent = 'Press 1–6 to open · K for commands · Esc returns';

  const NODE_DESCRIPTORS: Readonly<Record<string, string>> = {
    hub: 'Resume session',
    worlds: 'Indexes & forks',
    characters: 'Cast & bounds',
    bridge: 'Endpoints & seals',
    replay: 'Checkpoints & pacing',
    settings: 'Reading & display',
  };

  const toTitleCase = (raw: string): string =>
    raw.toLowerCase().replace(/\b[a-z]/g, (ch) => ch.toUpperCase());

  const handlers: Array<{ el: HTMLButtonElement; type: string; fn: EventListener }> = [];
  const magneticCleanups: Array<() => void> = [];
  const bootTimers: number[] = [];

  graph.nodes.forEach((node, idx) => {
    const iconName = nodeIdToZyloIcon(node.id);
    const displayLabel = toTitleCase(node.label);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `eye-void-capsule liquid-glass${node.isPupil ? ' is-pupil liquid-glass-elevated' : ''}`;
    btn.dataset['nodeId'] = node.id;
    btn.dataset['pupil'] = node.isPupil ? 'true' : 'false';
    const defaultActive = Boolean(node.isPupil || node.id === 'characters');
    btn.dataset['active'] = node.isPupil ? 'true' : 'false';
    btn.setAttribute('aria-label', `${displayLabel} (${NODE_DESCRIPTORS[node.id] ?? node.label}, shortcut ${idx + 1})`);
    btn.setAttribute('aria-keyshortcuts', String(idx + 1));

    const labelRow = document.createElement('span');
    labelRow.className = 'eye-capsule-label-row';

    const icon = createZyloIcon(iconName, { size: node.isPupil ? 16 : 15, active: defaultActive });
    labelRow.appendChild(icon);

    const textCol = document.createElement('span');
    textCol.className = 'eye-capsule-text';

    const label = document.createElement('span');
    label.className = node.isPupil ? 'eye-capsule-label is-pupil' : 'eye-capsule-label';
    label.textContent = displayLabel;

    const desc = document.createElement('span');
    desc.className = 'eye-capsule-code';
    desc.textContent = NODE_DESCRIPTORS[node.id] ?? '';

    textCol.append(label, desc);
    labelRow.appendChild(textCol);

    const kbd = document.createElement('kbd');
    kbd.className = 'eye-capsule-kbd';
    kbd.setAttribute('aria-hidden', 'true');
    kbd.textContent = String(idx + 1);

    btn.append(labelRow, kbd);

    const onClick = (): void => {
      triggerHaptic('portal');
      animateZyloIconVerb(btn, iconName, {
        reducedMotion: callbacks.isReducedMotion?.(),
        onWireBurst: callbacks.onWireBurst,
        originId: node.id,
      });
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

    magneticCleanups.push(
      attachMagneticHover(btn, {
        maxOffsetPx: 8,
        ...(callbacks.isReducedMotion ? { isReducedMotion: callbacks.isReducedMotion } : {}),
      }),
    );

    buttons.set(node.id, btn);
    host.appendChild(btn);
  });

  const parentShell = host.parentElement;
  const hubVines = buildHubCornerVines('hub');
  if (parentShell) {
    parentShell.appendChild(hubVines);
    parentShell.appendChild(hint);
  }
  const detachArrowNav = attachHubArrowNav(host);
  const lastTransform = new Map<string, string>();
  const lastPositions = new Map<string, { x: number; y: number }>();

  return {
    updateProjected(nodes, activeNodeId): void {
      const hostRect = host.getBoundingClientRect();
      const hw = hostRect.width || 390;
      const hh = hostRect.height || 844;
      for (const pn of nodes) {
        const btn = buttons.get(pn.node.id);
        if (!btn) continue;
        if (!pn.visible) {
          btn.style.opacity = '0';
          btn.style.pointerEvents = 'none';
          continue;
        }
        lastPositions.set(pn.node.id, { x: pn.cx, y: pn.cy });
        // Subtle radial lens scale falloff ("Zylo Eye-Lens Curvature") via 2D-safe translate3d
        // (avoids per-frame inline perspective/rotateX compositing bugs with backdrop-filter on Android Chrome).
        const dx = (pn.cx - hw * 0.5) / Math.max(1, hw * 0.5);
        const dy = (pn.cy - hh * 0.5) / Math.max(1, hh * 0.5);
        const radial = Math.min(1, Math.hypot(dx, dy));
        const lensScale = pn.node.isPupil ? 1.0 : 1 - radial * 0.035;
        const rx = Math.round(pn.cx * 2) / 2;
        const ry = Math.round(pn.cy * 2) / 2;
        const sc = Math.round(lensScale * 200) / 200;
        const tf = `translate3d(${rx}px, ${ry}px, 0) translate(-50%, -50%) scale(${sc})`;

        if (lastTransform.get(pn.node.id) !== tf) {
          btn.style.transform = tf;
          lastTransform.set(pn.node.id, tf);
        }
        if (btn.dataset['bootHidden'] !== 'true') {
          btn.style.opacity = '1';
        }
        btn.style.pointerEvents = 'auto';
        const isActive = activeNodeId ? activeNodeId === pn.node.id : pn.node.isPupil;
        btn.dataset['active'] = isActive ? 'true' : 'false';
      }
      // Apply distance-based spatial transition stagger from active node (0..140ms capped).
      const originPos = activeNodeId ? lastPositions.get(activeNodeId) : undefined;
      if (originPos) {
        for (const [id, btn] of buttons) {
          const p = lastPositions.get(id);
          if (!p) continue;
          const delay = id === activeNodeId ? 0 : computeSpatialStaggerMs(originPos, p, 140);
          btn.style.transitionDelay = `${delay}ms`;
        }
      }
      const inHub = parentShell?.dataset['surface'] === 'hub';
      hint.style.opacity = inHub ? '0.92' : '0';
      hubVines.style.opacity = inHub ? '1' : '0';
    },
    getCapsuleElement(nodeId: string): HTMLButtonElement | null {
      return buttons.get(nodeId) ?? null;
    },
    playBootSettle(originId = 'hub'): void {
      if (callbacks.isReducedMotion?.()) return;
      const originPos = lastPositions.get(originId) ?? {
        x: (globalThis.innerWidth || 390) * 0.5,
        y: (globalThis.innerHeight || 844) * 0.5,
      };
      for (const [id, btn] of buttons) {
        const pos = lastPositions.get(id) ?? originPos;
        const delayMs = id === originId ? 0 : computeSpatialStaggerMs(originPos, pos, 140);
        btn.dataset['bootHidden'] = 'true';
        btn.style.opacity = '0.01';
        const timer = globalThis.setTimeout(() => {
          delete btn.dataset['bootHidden'];
          animateSpringRetarget(btn, {
            fromY: 14,
            fromScale: 0.94,
            toY: 0,
            toScale: 1,
            toOpacity: 1,
            reducedMotion: callbacks.isReducedMotion?.() ?? false,
          });
        }, delayMs);
        bootTimers.push(timer);
      }
    },
    dispose(): void {
      for (const t of bootTimers) globalThis.clearTimeout(t);
      bootTimers.length = 0;
      for (const fn of magneticCleanups) fn();
      magneticCleanups.length = 0;
      detachArrowNav();
      for (const h of handlers) {
        h.el.removeEventListener(h.type, h.fn);
      }
      for (const btn of buttons.values()) btn.remove();
      buttons.clear();
      lastTransform.clear();
      lastPositions.clear();
      hubVines.remove();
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
  panel.className = 'eye-palette-panel liquid-glass liquid-glass-elevated';

  const input = document.createElement('input');
  input.type = 'search';
  input.className = 'eye-input';
  input.placeholder = 'Filter command.';
  input.setAttribute('aria-label', 'Filter commands');
  input.setAttribute('enterkeyhint', 'search');

  const list = document.createElement('div');
  list.className = 'eye-palette-list eye-scroller';

  let debounceTimer: number | null = null;

  const renderItems = (rawQuery: string): void => {
    list.innerHTML = '';
    const q = rawQuery.trim();
    const ranked = actions
      .map((action) => {
        if (!q) return { action, score: 0 };
        const mLabel = scoreFuzzy(q, action.label)?.score ?? -Infinity;
        const mId = scoreFuzzy(q, action.id)?.score ?? -Infinity;
        return { action, score: Math.max(mLabel, mId) };
      })
      .filter((x) => Number.isFinite(x.score));
    if (q) ranked.sort((a, b) => b.score - a.score);

    if (ranked.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'eye-muted';
      empty.textContent = 'No matching commands.';
      list.appendChild(empty);
      return;
    }
    for (const { action: act } of ranked) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'eye-palette-item';
      const lbl = document.createElement('span');
      highlightFuzzyDom(lbl, act.label, q);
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

  input.addEventListener('input', () => {
    if (debounceTimer !== null) globalThis.clearTimeout(debounceTimer);
    debounceTimer = globalThis.setTimeout(() => {
      debounceTimer = null;
      renderItems(input.value);
    }, 150);
  });
  backdrop.addEventListener('click', (ev) => {
    if (ev.target === backdrop) onClose();
  });

  panel.append(input, list);
  backdrop.appendChild(panel);
  host.appendChild(backdrop);
  renderItems('');
  const anim = animateSpringEntrance(panel, { fromY: -10, fromScale: 0.985, durationMs: 240 });
  globalThis.setTimeout(() => input.focus(), 10);

  return () => {
    if (debounceTimer !== null) globalThis.clearTimeout(debounceTimer);
    anim.cancel();
    backdrop.remove();
  };
}

export function showObserverToast(railEl: HTMLElement | null, message: string, durationMs = 3400): void {
  showUndoToast(railEl, message, { durationMs });
}

/* --- Backward-compatible M1 HubBar exports --- */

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
