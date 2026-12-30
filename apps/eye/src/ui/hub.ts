/**
 * Main Eye Hub action bar & accessibility controls (ac_1, ac_2, oq_ui_4, B1/B4 compliant).
 * One-handed mobile bar: Save, Rollback, Model, Close Episode, Pure Harness.
 * Accessibility controls: Plain Text toggle, Font Scale (1.0 / 1.15 / 1.3), Reduced Motion kill-switch.
 * Diegetic navigation verbs: Zoom-Through (enter node), Wire-Following (switch surface), Blink (exit/refresh).
 */
import type { EyeFontScale, EyeSurfaceId } from '../adapters/engine-session.js';
import type { EyeRendererPreference } from '../graphics/fallback-controller.js';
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
  navBar.className = 'eye-nav-bar';
  navBar.setAttribute('aria-label', 'Eye surface navigation');

  const bottomBar = document.createElement('nav');
  bottomBar.className = 'eye-action-bar';
  bottomBar.setAttribute('aria-label', 'One-handed session actions');

  const makeBtn = (label: string, onClick: () => void): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'eye-btn';
    b.textContent = label;
    b.addEventListener('click', onClick);
    return b;
  };

  const navHub = makeBtn('Hub', () => callbacks.onNavigate('hub'));
  const navPlay = makeBtn('Play', () => callbacks.onNavigate('play'));
  const navLife = makeBtn('Controls', () => callbacks.onNavigate('lifecycle'));
  const btnPlain = makeBtn(A11Y_COPY.plain_text_toggle, callbacks.onTogglePlainText);
  const btnScale = makeBtn(`${A11Y_COPY.font_scale_label}: 100%`, callbacks.onCycleFontScale);
  const btnMotion = makeBtn(`${A11Y_COPY.motion_kill_label}: off`, callbacks.onToggleReducedMotion);
  navBar.append(navHub, navPlay, navLife, btnPlain, btnScale, btnMotion);

  const btnSave = makeBtn(LIFECYCLE_COPY.hub_bar_save, callbacks.onSave);
  const btnRollback = makeBtn(LIFECYCLE_COPY.hub_bar_rollback, callbacks.onRollback);
  const btnModel = makeBtn(LIFECYCLE_COPY.hub_bar_model, callbacks.onOpenModel);
  const btnClose = makeBtn(LIFECYCLE_COPY.hub_bar_close_episode, callbacks.onCloseEpisode);
  const btnHarness = makeBtn(LIFECYCLE_COPY.hub_bar_pure_harness, callbacks.onTogglePureHarness);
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
