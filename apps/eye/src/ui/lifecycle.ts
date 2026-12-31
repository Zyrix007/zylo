/**
 * Phase 1.5 v5 Apple Spatial Liquid Glass Tactical Sheets hosting all 5 outer void nodes:
 * - WORLDS (01): Discovery 2.5D Card Gallery + World State + Cold Storage + Aftermath v2 / What-If Fork
 * - CHARACTERS (02): Dual editable Player/Character squircle portrait frames + Cast Registry
 * - MODELS (03): BYOM Endpoint Probe + Dual-Projection + L1-L5 Ladder + 1-6 Blind Seals + Hardware
 * - MEMORY (04): Episodes & Checkpoints tied along a glowing white vertical thread + collapsed Suggestion Box
 * - SETTINGS (05): Overgrown thick braided corner tendrils + Apple role="switch" toggles + Blackout Pulse preview + Diagnostics
 *
 * Every sheet features standard `<- Back`, Liquid Glass `[ K ]` quick-search keycap, `vine-3d-under` / `vine-3d-over`
 * wrapping tendrils, `.is-transmitting` interaction glow boost, Zylo Eye-lens edge roll-off, and >=56px touch targets.
 */
import type { EyeFontScale, EyeSession } from '../adapters/engine-session.js';
import type { EyeRendererMode, EyeRendererPreference } from '../graphics/fallback-controller.js';
import type { EyeChamberId } from '../graphics/topology.js';
import { attachTabSwipe } from '../gestures/gestures.js';
import {
  animateCountUp,
  animateSpringEntrance,
  animateSwitchThumb,
  attachMagneticHoverGroup,
  attachScrollCurvature,
  triggerHaptic,
} from '../gestures/springs.js';
import { createSkeletonCard, playSealTone } from './feedback.js';
import {
  getMediaState,
  pickLocalImageDataUrl,
  setCharacterPortrait,
  setPlayerPortrait,
} from './media-slots.js';
import { A11Y_COPY, BYOM_PROBE_COPY, LADDER_BLIND_COPY, LIFECYCLE_COPY } from './observer-copy-b.js';
import { formatCount, formatRelativeTime } from './text-format.js';
import { buildSectionGutterVines, buildVineOverLayer, buildVineUnderLayer, triggerVineTransmit } from './vines.js';
import { renderWorldsGallery, type WorldCardEntry } from './worlds-gallery.js';
import { animateZyloIconVerb, createZyloIcon, nodeIdToZyloIcon } from './zylo-icons.js';

export type LifecycleTabId =
  | 'gallery'
  | 'probe'
  | 'ladder_blind'
  | 'characters'
  | 'world_state'
  | 'suggestion_box'
  | 'timeline'
  | 'hardware'
  | 'memory'
  | 'settings';

export interface LifecyclePanelCallbacks {
  readonly onStateChanged: (statusLine: string) => void;
  readonly onProviderTierChanged?: (tier: 'permissive' | 'standard' | 'strict') => void;
  readonly onBlinkHome?: () => void;
  readonly onOpenCommandPalette?: () => void;
  readonly onOpenPlayWorld?: (worldId: string, title: string, sourceEl?: HTMLElement) => void;
  readonly onSceneBgChanged?: (worldId: string, dataUrl: string | null) => void;
  readonly onPreviewBlackout?: () => void;
  readonly onOpenSaveExitRitual?: () => void;
  readonly onTogglePlainText?: () => void;
  readonly onCycleFontScale?: () => void;
  readonly onToggleReducedMotion?: () => void;
  readonly onTogglePureHarness?: () => void;
  readonly onToggleWorkbench?: () => void;
  readonly onSaveSnapshot?: () => void;
  readonly onRollbackSnapshot?: () => void;
  readonly onCloseEpisode?: () => void;
  readonly onTogglePlaySerif?: () => void;
  readonly onSetInkLuminance?: (lum: number) => void;
  readonly onToggleAudioCues?: () => void;
  readonly onWireBurst?: (originId?: string) => void;
  readonly isReducedMotion?: () => boolean;
}

export interface LifecyclePanelOptions {
  readonly chamber?: Exclude<EyeChamberId, 'play'>;
  readonly initialTab?: LifecycleTabId;
  readonly getRuntimeMeta?: () => {
    readonly rendererMode: EyeRendererMode;
    readonly rendererPref: EyeRendererPreference;
    readonly fontScale: EyeFontScale;
    readonly reducedMotion: boolean;
    readonly pureHarness: boolean;
    readonly workbenchActive: boolean;
    readonly avgFrameMs: number;
    readonly avgRafMs?: number;
    readonly framesRendered: number;
    readonly vectorBackend: string;
    readonly fallbackErrors?: readonly string[];
    readonly contextLostReason?: string | null;
    readonly playSerif?: boolean;
    readonly inkLuminance?: number;
    readonly audioCues?: boolean;
    readonly dprScale?: number;
    readonly batterySave?: boolean;
    readonly refractionTier?: string;
    readonly wakeLockSupported?: boolean;
  };
}

export interface LifecyclePanelController {
  setTab(tab: LifecycleTabId): void;
  refresh(): void;
  dispose(): void;
}

const CHAMBER_META: Readonly<
  Record<
    Exclude<EyeChamberId, 'play'>,
    {
      readonly code: string;
      readonly title: string;
      readonly footer: string;
      readonly defaultTab: LifecycleTabId;
      readonly tabs: ReadonlyArray<{ id: LifecycleTabId; label: string }>;
    }
  >
> = Object.freeze({
  worlds: {
    code: '01 // DISCOVERY',
    title: 'Worlds & Creator',
    footer: 'Branch paths stay isolated until merged.',
    defaultTab: 'gallery',
    tabs: [
      { id: 'gallery', label: 'Gallery' },
      { id: 'world_state', label: 'State' },
      { id: 'timeline', label: 'Timeline' },
    ],
  },
  characters: {
    code: '02 // CAST',
    title: 'Characters',
    footer: 'Dossiers stay local on this device.',
    defaultTab: 'characters',
    tabs: [{ id: 'characters', label: 'Profiles' }],
  },
  models: {
    code: '03 // MODELS',
    title: 'Models & Seals',
    footer: 'Endpoints are probed before claiming availability.',
    defaultTab: 'probe',
    tabs: [
      { id: 'probe', label: 'Endpoint' },
      { id: 'ladder_blind', label: 'Seals' },
      { id: 'hardware', label: 'Hardware' },
    ],
  },
  memory: {
    code: '04 // MEMORY',
    title: 'Memory & Ledger',
    footer: 'Checkpoints remain sealed across model swaps.',
    defaultTab: 'memory',
    tabs: [
      { id: 'memory', label: 'Memory' },
      { id: 'suggestion_box', label: 'Pacing' },
    ],
  },
  settings: {
    code: '05 // SETTINGS',
    title: 'Settings',
    footer: LIFECYCLE_COPY.save_exit_line_1 + ' ' + LIFECYCLE_COPY.save_exit_line_2,
    defaultTab: 'settings',
    tabs: [
      { id: 'settings', label: 'Controls' },
      { id: 'hardware', label: 'Diagnostics' },
    ],
  },
});

const STATIC_ERROR_TABLE: ReadonlyArray<{ code: string; watcher: string; clinical: string }> = Object.freeze([
  {
    code: 'ECONNREFUSED',
    watcher: 'The local intern did not answer the knock. Start the runtime on 127.0.0.1 and probe again.',
    clinical: 'Loopback TCP connection refused. Verify runtime port and CORS configuration.',
  },
  {
    code: 'CORS_BLOCKED',
    watcher: 'The browser glass refused an uninvited reply. Enable loopback CORS or use the dev proxy.',
    clinical: 'Origin denied by Access-Control-Allow-Origin header.',
  },
  {
    code: 'HTTP_401',
    watcher: 'The credentials were declined at the threshold. Check your memory-only API key.',
    clinical: 'Upstream returned 401 Unauthorized. Key redacted from logs.',
  },
]);

export function mountLifecycleView(
  host: HTMLElement,
  session: EyeSession,
  callbacks: LifecyclePanelCallbacks,
  options?: LifecyclePanelOptions,
): LifecyclePanelController {
  const chamber = options?.chamber ?? 'models';
  const meta = CHAMBER_META[chamber];
  let activeTab: LifecycleTabId = options?.initialTab ?? meta.defaultTab;
  let suggestionBoxOpen = false;
  let guidedWatcherVoice = true;
  let showRawErrors = false;
  let lastError: string | null = null;
  let lastNotice: string | null = null;
  let cleanupGallery: (() => void) | null = null;

  const panel = document.createElement('section');
  panel.className = 'eye-chamber';
  panel.dataset['surface'] = 'lifecycle';
  panel.dataset['chamber'] = chamber;
  panel.setAttribute('aria-label', meta.title);

  // Translucent Apple Liquid Glass Sheet shell
  const sheet = document.createElement('div');
  sheet.className = `eye-sheet liquid-glass${chamber === 'settings' ? ' is-overgrown-sheet' : ''}`;

  // UNDER-LAYER & OVER-LAYER 3D braided white neural tendrils
  sheet.appendChild(buildVineUnderLayer(`${chamber}-u`));
  sheet.appendChild(buildVineOverLayer(`${chamber}-o`, chamber === 'settings'));

  const grabber = document.createElement('div');
  grabber.className = 'eye-sheet-grabber';
  grabber.setAttribute('aria-hidden', 'true');

  // Sheet header with standard <- Back + Title + [ K ]
  const header = document.createElement('header');
  header.className = 'eye-chamber-header';

  const leftHead = document.createElement('div');
  leftHead.className = 'eye-play-header-left';

  const backBtn = document.createElement('button');
  backBtn.type = 'button';
  backBtn.className = 'eye-back-btn liquid-glass';
  backBtn.setAttribute('aria-label', 'Back to neural hub');
  const backLabel = document.createElement('span');
  backLabel.textContent = 'Back';
  backBtn.append(createZyloIcon('back', { size: 16 }), backLabel);
  backBtn.addEventListener('click', () => {
    triggerHaptic('blink');
    animateZyloIconVerb(backBtn, 'back', {
      reducedMotion: callbacks.isReducedMotion?.(),
      onWireBurst: callbacks.onWireBurst,
      originId: chamber,
    });
    pulseTransmit();
    callbacks.onBlinkHome?.();
  });

  const chamberIconName = nodeIdToZyloIcon(chamber);
  const titleGroup = document.createElement('div');
  titleGroup.className = 'eye-chamber-title-group';
  const kickerRow = document.createElement('div');
  kickerRow.className = 'eye-chamber-kicker-row';
  const chamberIcon = createZyloIcon(chamberIconName, { size: 14, active: true });
  const kicker = document.createElement('span');
  kicker.className = 'eye-chamber-kicker';
  kicker.textContent = meta.code;
  kickerRow.append(chamberIcon, kicker);
  const h1 = document.createElement('h1');
  h1.className = 'eye-panel-title';
  h1.textContent = meta.title;
  titleGroup.append(kickerRow, h1);
  leftHead.append(backBtn, titleGroup);

  const cmdKeyBtn = document.createElement('button');
  cmdKeyBtn.type = 'button';
  cmdKeyBtn.className = 'eye-icon-btn liquid-glass';
  cmdKeyBtn.setAttribute('aria-label', 'Open quick search');
  cmdKeyBtn.textContent = 'K';
  cmdKeyBtn.addEventListener('click', () => {
    triggerHaptic('tap');
    callbacks.onOpenCommandPalette?.();
  });

  header.append(leftHead, cmdKeyBtn);

  // Apple segmented Liquid Glass tabs (APG roving tabindex)
  const tabsRow = document.createElement('nav');
  tabsRow.className = 'eye-seg-tabs liquid-glass';
  tabsRow.setAttribute('role', 'tablist');
  tabsRow.setAttribute('aria-label', `${meta.title} sections`);

  // Scrollable content body with Zylo Eye-lens edge roll-off + scroll progress rail
  const scroller = document.createElement('div');
  scroller.className = 'eye-sheet-scroll eye-scroller scroll-edge-rolloff';
  const progressRail = document.createElement('div');
  progressRail.className = 'eye-scroll-progress';
  progressRail.setAttribute('aria-hidden', 'true');
  scroller.appendChild(progressRail);

  const panelId = `eye-tabpanel-${chamber}`;
  const body = document.createElement('div');
  body.id = panelId;
  body.className = 'eye-lifecycle-body';
  body.setAttribute('role', 'tabpanel');
  scroller.appendChild(body);

  const footer = document.createElement('footer');
  footer.className = 'eye-sheet-footer';
  footer.textContent = meta.footer;

  sheet.append(grabber, header, tabsRow, scroller, footer);
  panel.appendChild(sheet);
  host.appendChild(panel);

  const anim = animateSpringEntrance(sheet, { fromY: 22, fromScale: 0.985, durationMs: 320 });
  const detachHeaderMag = attachMagneticHoverGroup(
    sheet,
    '.eye-back-btn, .eye-icon-btn, .eye-seg-tab',
    {
      maxOffsetPx: 6,
      ...(callbacks.isReducedMotion ? { isReducedMotion: callbacks.isReducedMotion } : {}),
    },
  );
  const switchCleanups: Array<() => void> = [];
  const countUpCleanups: Array<() => void> = [];
  const detachCurve = attachScrollCurvature(scroller, {
    itemSelector: '.eye-curve-item',
    ...(callbacks.isReducedMotion ? { isReducedMotion: callbacks.isReducedMotion } : {}),
  });
  const detachTabSwipe = attachTabSwipe(scroller, {
    onSwipeDir: (dir) => {
      if (meta.tabs.length <= 1) return;
      const curIdx = meta.tabs.findIndex((t) => t.id === activeTab);
      if (curIdx < 0) return;
      const nextIdx = curIdx + (dir === 'next' ? 1 : -1);
      const nextTab = meta.tabs[nextIdx];
      if (!nextTab) return;
      triggerHaptic('tap');
      activeTab = nextTab.id;
      lastError = null;
      render();
    },
  });

  const pulseTransmit = (): void => triggerVineTransmit(sheet, 440);

  const makeBtn = (label: string, onClick: () => void, active = false, primary = false): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = primary ? 'eye-btn eye-btn-primary liquid-glass' : 'eye-btn liquid-glass';
    b.textContent = label;
    b.dataset['active'] = active ? 'true' : 'false';
    b.addEventListener('click', () => {
      triggerHaptic('tap');
      pulseTransmit();
      onClick();
    });
    return b;
  };

  const makeSwitchRow = (title: string, sub: string, checked: boolean, onToggle: () => void): HTMLElement => {
    const row = document.createElement('div');
    row.className = 'eye-group-row';
    const textCol = document.createElement('div');
    textCol.className = 'eye-row-meta';
    const t = document.createElement('span');
    t.className = 'eye-row-title';
    t.textContent = title;
    const s = document.createElement('span');
    s.className = 'eye-row-sub';
    s.textContent = sub;
    textCol.append(t, s);

    const sw = document.createElement('button');
    sw.type = 'button';
    sw.className = 'eye-switch';
    sw.setAttribute('role', 'switch');
    sw.setAttribute('aria-checked', checked ? 'true' : 'false');
    sw.setAttribute('aria-label', title);
    const thumb = document.createElement('span');
    thumb.className = 'eye-switch-thumb';
    sw.appendChild(thumb);
    switchCleanups.push(
      animateSwitchThumb(thumb, `${chamber}:${title}`, checked, callbacks.isReducedMotion?.()),
    );
    sw.addEventListener('click', () => {
      triggerHaptic('tap');
      pulseTransmit();
      onToggle();
    });
    row.append(textCol, sw);
    return row;
  };

  const mkGroup = (heading: string, withVines = false): { wrap: HTMLElement; box: HTMLElement } => {
    const wrap = document.createElement('div');
    wrap.className = 'eye-group-wrap eye-curve-item';
    const lbl = document.createElement('span');
    lbl.className = 'eye-group-label';
    lbl.textContent = heading;
    const box = document.createElement('div');
    box.className = 'eye-group-box liquid-glass';
    if (withVines) box.appendChild(buildSectionGutterVines(`${chamber}-${heading.replace(/\W+/g, '')}`));
    wrap.append(lbl, box);
    return { wrap, box };
  };

  const mkStatGrid = (pairs: ReadonlyArray<readonly [string, string, boolean?]>): HTMLElement => {
    const grid = document.createElement('div');
    grid.className = 'eye-telemetry-grid eye-curve-item';
    for (const [k, v, accent] of pairs) {
      const cell = document.createElement('div');
      cell.className = 'eye-stat liquid-glass';
      const sk = document.createElement('span');
      sk.className = 'eye-stat-key';
      sk.textContent = k;
      const sv = document.createElement('span');
      sv.className = 'eye-stat-val';
      if (accent) sv.dataset['accent'] = 'true';
      if (/^\d+$/.test(v.trim())) {
        const num = Number(v.trim());
        countUpCleanups.push(
          animateCountUp(sv, num, {
            reducedMotion: callbacks.isReducedMotion?.() ?? false,
            format: formatCount,
          }),
        );
      } else {
        sv.textContent = v;
      }
      cell.append(sk, sv);
      grid.appendChild(cell);
    }
    return grid;
  };

  const makePortraitCard = (kind: 'player' | 'character', roleLabel: string, fallbackName: string): HTMLElement => {
    const media = getMediaState();
    const card = document.createElement('div');
    card.className = `eye-portrait-card liquid-glass${kind === 'character' ? ' is-character' : ''}`;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `eye-turn-avatar liquid-glass${kind === 'character' ? ' is-character' : ''}`;
    btn.setAttribute('aria-label', `Upload or swap ${kind} portrait`);
    const src = kind === 'player' ? media.playerPortrait : media.characterPortrait;
    if (src) {
      const img = document.createElement('img');
      img.className = 'eye-avatar-img';
      img.src = src;
      img.alt = fallbackName;
      btn.appendChild(img);
    } else {
      const mono = document.createElement('span');
      mono.className = 'eye-avatar-initial';
      mono.textContent = (fallbackName.trim().charAt(0) || 'Z').toUpperCase();
      btn.appendChild(mono);
    }
    const plus = document.createElement('span');
    plus.className = 'eye-avatar-plus';
    plus.setAttribute('aria-hidden', 'true');
    plus.textContent = '+';
    btn.appendChild(plus);
    btn.addEventListener('click', () => {
      triggerHaptic('tap');
      pulseTransmit();
      void pickLocalImageDataUrl(360, 0.82).then((url) => {
        if (!url) return;
        if (kind === 'player') setPlayerPortrait(url);
        else setCharacterPortrait(url);
        callbacks.onStateChanged(`${roleLabel} portrait updated locally.`);
        render();
      });
    });

    const metaCol = document.createElement('div');
    metaCol.className = 'eye-row-meta';
    const top = document.createElement('div');
    top.className = 'eye-ep-row';
    if (kind === 'character') {
      const dot = document.createElement('span');
      dot.className = 'eye-pinpoint-dot';
      dot.setAttribute('aria-hidden', 'true');
      top.appendChild(dot);
    }
    const rl = document.createElement('span');
    rl.className = 'eye-row-sub';
    rl.textContent = roleLabel;
    top.appendChild(rl);
    const nm = document.createElement('span');
    nm.className = 'eye-row-title';
    nm.textContent = fallbackName;
    metaCol.append(top, nm);

    card.append(btn, metaCol);
    return card;
  };

  const renderTabs = (): void => {
    tabsRow.innerHTML = '';
    if (meta.tabs.length <= 1) {
      tabsRow.hidden = true;
      return;
    }
    tabsRow.hidden = false;
    const buttons: HTMLButtonElement[] = [];
    meta.tabs.forEach((spec, idx) => {
      const isSelected = activeTab === spec.id;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = `eye-tab-${chamber}-${spec.id}`;
      btn.className = 'eye-seg-tab';
      btn.textContent = spec.label;
      btn.dataset['active'] = isSelected ? 'true' : 'false';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', isSelected ? 'true' : 'false');
      btn.setAttribute('aria-controls', panelId);
      btn.tabIndex = isSelected ? 0 : -1;
      if (isSelected) {
        body.setAttribute('aria-labelledby', btn.id);
      }
      btn.addEventListener('click', () => {
        triggerHaptic('tap');
        pulseTransmit();
        animateZyloIconVerb(chamberIcon, chamberIconName, {
          reducedMotion: callbacks.isReducedMotion?.(),
          onWireBurst: callbacks.onWireBurst,
          originId: chamber,
        });
        activeTab = spec.id;
        lastError = null;
        render();
      });
      btn.addEventListener('keydown', (ev: KeyboardEvent) => {
        let nextIdx = -1;
        if (ev.key === 'ArrowRight') nextIdx = (idx + 1) % meta.tabs.length;
        else if (ev.key === 'ArrowLeft') nextIdx = (idx - 1 + meta.tabs.length) % meta.tabs.length;
        else if (ev.key === 'Home') nextIdx = 0;
        else if (ev.key === 'End') nextIdx = meta.tabs.length - 1;
        if (nextIdx < 0) return;
        ev.preventDefault();
        const nextSpec = meta.tabs[nextIdx];
        if (!nextSpec) return;
        activeTab = nextSpec.id;
        lastError = null;
        render();
        const nextBtn = tabsRow.querySelector<HTMLButtonElement>(`#eye-tab-${chamber}-${nextSpec.id}`);
        nextBtn?.focus();
      });
      buttons.push(btn);
      tabsRow.appendChild(btn);
    });
    void buttons;
  };

  const renderFeedback = (): void => {
    if (lastError) {
      const e = document.createElement('p');
      e.className = 'eye-feedback eye-feedback-err liquid-glass';
      e.setAttribute('role', 'status');
      e.textContent = lastError;
      body.appendChild(e);
    } else if (lastNotice) {
      const n = document.createElement('p');
      n.className = 'eye-feedback liquid-glass';
      n.setAttribute('role', 'status');
      n.textContent = lastNotice;
      body.appendChild(n);
    }
  };

  const renderProbeTab = (): void => {
    const lp = session.lastProbe;
    const statusText = lp ? lp.status.toUpperCase() : 'UNPROBED';
    const { wrap, box } = mkGroup(`MODEL ENDPOINT // ${statusText}`, true);

    const fields = document.createElement('div');
    fields.className = 'eye-group-pad';

    const urlLbl = document.createElement('label');
    urlLbl.className = 'eye-field';
    const ulText = document.createElement('span');
    ulText.className = 'eye-field-label';
    ulText.textContent = BYOM_PROBE_COPY.url_label;
    const urlInput = document.createElement('input');
    urlInput.type = 'url';
    urlInput.className = 'eye-input';
    urlInput.placeholder = 'http://127.0.0.1:8000/v1';
    urlInput.value = lp?.base_url ?? 'http://127.0.0.1:8000/v1';
    urlLbl.append(ulText, urlInput);

    const keyLbl = document.createElement('label');
    keyLbl.className = 'eye-field';
    const klText = document.createElement('span');
    klText.className = 'eye-field-label';
    klText.textContent = BYOM_PROBE_COPY.key_label;
    const keyInput = document.createElement('input');
    keyInput.type = 'password';
    keyInput.className = 'eye-input';
    keyInput.autocomplete = 'off';
    keyInput.placeholder = 'Memory only, never persisted';
    keyLbl.append(klText, keyInput);

    const keyNote = document.createElement('p');
    keyNote.className = 'eye-muted';
    keyNote.textContent = BYOM_PROBE_COPY.key_note;

    const probeBtn = makeBtn(
      BYOM_PROBE_COPY.probe_button,
      () => {
        void (async () => {
          lastError = null;
          lastNotice = BYOM_PROBE_COPY.state_probing;
          render();
          const res = await session.probeEndpoint({
            baseUrl: urlInput.value,
            ...(keyInput.value ? { apiKey: keyInput.value } : {}),
          });
          keyInput.value = '';
          if (res.status === 'hired') {
            lastNotice = `${res.message}${res.sampler_policy_note ? ` ${res.sampler_policy_note}` : ''}`;
            callbacks.onStateChanged(BYOM_PROBE_COPY.state_hired);
          } else {
            lastError = `${res.error_code ?? 'ERROR'}: ${res.message}${res.guidance ? ` ${res.guidance}` : ''}`;
            callbacks.onStateChanged(BYOM_PROBE_COPY.state_rejected);
          }
          render();
        })();
      },
      false,
      true,
    );

    fields.append(urlLbl, keyLbl, keyNote, probeBtn);
    box.appendChild(fields);

    const tierGroup = mkGroup('DUAL-PROJECTION TIER');
    const tierRow = document.createElement('div');
    tierRow.className = 'eye-group-pad eye-row eye-row-left';
    for (const tier of ['strict', 'standard', 'permissive'] as const) {
      tierRow.appendChild(
        makeBtn(
          tier,
          () => {
            session.setProviderTier(tier);
            callbacks.onProviderTierChanged?.(tier);
            lastNotice = `Dual-projection tier set to ${tier}.`;
            render();
          },
          session.providerTier === tier,
        ),
      );
    }
    tierGroup.box.appendChild(tierRow);

    body.append(wrap, tierGroup.wrap);
    if (lp?.models.length) {
      const modelsPre = document.createElement('pre');
      modelsPre.className = 'eye-log-readout liquid-glass';
      modelsPre.textContent = `REPORTED MODELS\n${lp.models.map((m) => `  ${m}`).join('\n')}`;
      body.appendChild(modelsPre);
    }
    renderFeedback();
  };

  const renderLadderBlindTab = (): void => {
    const ladderGroup = mkGroup('DIFFICULTY LADDER (L1-L5)');
    const ladderPad = document.createElement('div');
    ladderPad.className = 'eye-group-pad';
    const note = document.createElement('p');
    note.className = 'eye-muted';
    note.textContent = LADDER_BLIND_COPY.ladder_note;
    const activeTier = session.getActiveTier();
    const ladderRow = document.createElement('div');
    ladderRow.className = 'eye-row eye-row-left';
    for (const spec of session.listLadderTiers()) {
      ladderRow.appendChild(
        makeBtn(
          `${spec.tier} ${spec.label}`,
          () => {
            session.setDifficultyTier(spec.tier);
            lastNotice = `Tier ${spec.tier} (${spec.label}): crystallization=${spec.crystallization.policy}.`;
            callbacks.onStateChanged(`Tier ${spec.tier} active.`);
            render();
          },
          spec.tier === activeTier,
        ),
      );
    }
    ladderPad.append(note, ladderRow);
    ladderGroup.box.appendChild(ladderPad);

    const sealsGroup = mkGroup(`COMPATIBILITY SEALS // ${session.getBlindSpecRef()}`, true);
    const audit = session.getBlindGateAudit();
    if (audit.total_gates === 0) {
      const empty = document.createElement('div');
      empty.className = 'eye-group-row';
      const p = document.createElement('p');
      p.className = 'eye-muted';
      p.textContent = LADDER_BLIND_COPY.gates_empty;
      empty.appendChild(p);
      sealsGroup.box.appendChild(empty);
    } else {
      const nextStep = session.blindGateProgress.next_step_index;
      for (const step of audit.steps) {
        const row = document.createElement('div');
        row.className = 'eye-group-row';
        const info = document.createElement('div');
        info.className = 'eye-row-meta';
        const t = document.createElement('span');
        t.className = 'eye-row-title';
        t.textContent = step.title;
        const s = document.createElement('span');
        s.className = 'eye-row-sub';
        s.textContent = `SEAL 0${step.step_index} / 0${audit.total_gates}`;
        info.append(t, s);
        row.appendChild(info);

        if (step.acknowledged) {
          const pill = document.createElement('span');
          pill.className = 'eye-seal-pill is-active';
          pill.textContent = 'SEALED';
          row.appendChild(pill);
        } else if (nextStep === step.step_index) {
          row.appendChild(
            makeBtn(
              LADDER_BLIND_COPY.gate_ack_button,
              () => {
                void (async () => {
                  try {
                    const res = await session.acknowledgeNextBlindGate();
                    lastError = null;
                    lastNotice = `Seal ${step.step_index} acknowledged (${res.receiptId}).`;
                    triggerHaptic('portal');
                    callbacks.onWireBurst?.('bridge');
                    playSealTone(Boolean(options?.getRuntimeMeta?.().audioCues));
                    callbacks.onStateChanged(res.unlocked ? LADDER_BLIND_COPY.gates_unlocked : 'Seal recorded.');
                  } catch (err) {
                    lastError = err instanceof Error ? err.message : String(err);
                  }
                  render();
                })();
              },
              true,
              true,
            ),
          );
        } else {
          const pill = document.createElement('span');
          pill.className = 'eye-seal-pill';
          pill.textContent = 'CAUTION';
          row.appendChild(pill);
        }
        sealsGroup.box.appendChild(row);
      }
    }

    const reveals = session.evaluateCurrentReveals();
    const revPre = document.createElement('pre');
    revPre.className = 'eye-log-readout liquid-glass';
    revPre.textContent =
      `PROGRESSIVE REVEALS (${reveals.unlocked_entries.length}/${reveals.total_rules})\n` +
      (reveals.unlocked_entries.length === 0
        ? `  ${LADDER_BLIND_COPY.reveals_none_unlocked}`
        : reveals.unlocked_entries.map((r) => `  ${r.label}: ${r.summary}`).join('\n'));

    body.append(ladderGroup.wrap, sealsGroup.wrap, revPre);
    renderFeedback();
  };

  const renderCharactersTab = (): void => {
    const media = getMediaState();
    const activeChar =
      session.characterRegistry.characters.find((c) => session.activeCharacterIds.includes(c.character_id)) ??
      session.characterRegistry.characters[0];

    const portraitPair = document.createElement('div');
    portraitPair.className = 'eye-portrait-pair eye-curve-item';
    portraitPair.append(
      makePortraitCard('player', 'PLAYER', media.playerName),
      makePortraitCard('character', 'CHARACTER', activeChar?.name ?? media.characterName),
    );

    const creator = mkGroup('CHARACTER CREATOR', true);
    const pad = document.createElement('div');
    pad.className = 'eye-group-pad';

    const idIn = document.createElement('input');
    idIn.className = 'eye-input';
    idIn.placeholder = 'character_id (e.g. actor_01)';
    idIn.setAttribute('aria-label', 'Character identifier');
    const nameIn = document.createElement('input');
    nameIn.className = 'eye-input';
    nameIn.placeholder = 'Display name';
    nameIn.setAttribute('aria-label', 'Display name');
    const voiceIn = document.createElement('input');
    voiceIn.className = 'eye-input';
    voiceIn.placeholder = 'Voice notes (zero secrets)';
    voiceIn.setAttribute('aria-label', 'Voice notes');

    const addBtn = makeBtn(
      'Save Character',
      () => {
        try {
          session.upsertCharacter({
            character_id: idIn.value.trim(),
            name: nameIn.value.trim(),
            voice: voiceIn.value.trim(),
            knowledge_known: [],
            knowledge_unknown: [],
            imperfection_rules: [],
          });
          session.setActiveCharacters([...session.activeCharacterIds, idIn.value.trim()]);
          lastError = null;
          lastNotice = `Character saved: ${idIn.value.trim()}.`;
          render();
        } catch (err) {
          lastError = err instanceof Error ? err.message : String(err);
          render();
        }
      },
      false,
      true,
    );
    pad.append(idIn, nameIn, voiceIn, addBtn);
    creator.box.appendChild(pad);

    const roster = mkGroup('CAST REGISTRY');
    if (session.characterRegistry.characters.length === 0) {
      const row = document.createElement('div');
      row.className = 'eye-group-row';
      const p = document.createElement('p');
      p.className = 'eye-muted';
      p.textContent = 'No characters registered.';
      row.appendChild(p);
      roster.box.appendChild(row);
    } else {
      for (const c of session.characterRegistry.characters) {
        const row = document.createElement('div');
        row.className = 'eye-group-row';
        const info = document.createElement('div');
        info.className = 'eye-row-meta';
        const t = document.createElement('span');
        t.className = 'eye-row-title';
        t.textContent = c.name;
        const s = document.createElement('span');
        s.className = 'eye-row-sub';
        s.textContent = `${c.character_id} // ${c.voice || 'neutral voice'}`;
        info.append(t, s);
        const dot = document.createElement('span');
        dot.className = session.activeCharacterIds.includes(c.character_id)
          ? 'eye-pinpoint-dot'
          : 'eye-muted-dot';
        dot.setAttribute('aria-hidden', 'true');
        row.append(info, dot);
        roster.box.appendChild(row);
      }
    }

    body.append(portraitPair, creator.wrap, roster.wrap);
    renderFeedback();
  };

  const renderWorldStateTab = (): void => {
    const ws = session.getWorldStateView();
    const grid = mkStatGrid([
      ['BASE MAP', `${ws.base_map_id} v${ws.base_map_version}`, true],
      ['ENTRIES', String(ws.total_entries)],
      ['HOT / COLD', `${ws.hot_entries} / ${ws.cold_entries}`],
      ['DIVERGENCES', String(ws.divergences.length)],
    ]);

    const coldGroup = mkGroup(LIFECYCLE_COPY.cold_storage_heading);
    if (ws.cold_ids.length === 0) {
      const row = document.createElement('div');
      row.className = 'eye-group-row';
      const p = document.createElement('p');
      p.className = 'eye-muted';
      p.textContent = 'No dormant entries in cold storage.';
      row.appendChild(p);
      coldGroup.box.appendChild(row);
    } else {
      for (const id of ws.cold_ids) {
        const row = document.createElement('div');
        row.className = 'eye-group-row';
        const info = document.createElement('span');
        info.className = 'eye-row-title';
        info.textContent = id;
        row.append(
          info,
          makeBtn(LIFECYCLE_COPY.cold_storage_recall_button, () => {
            session.pinColdEntry(id);
            lastNotice = `Pinned cold entry ${id} to hot desk.`;
            render();
          }),
        );
        coldGroup.box.appendChild(row);
      }
    }

    body.append(grid, coldGroup.wrap);
    renderFeedback();
  };

  const renderTimelineTab = (): void => {
    const grid = mkStatGrid([
      ['PROMOTIONS', String(session.promotions.length)],
      ['FORKS', String(session.forks.length), true],
      ['EPISODES', String(session.closedEpisodes.length)],
    ]);

    const tlGroup = mkGroup('WHAT-IF TIMELINE', true);
    const tlList = document.createElement('div');
    tlList.className = 'eye-thread-list';
    const spine = document.createElement('span');
    spine.className = 'eye-thread-line';
    spine.setAttribute('aria-hidden', 'true');
    tlList.appendChild(spine);

    const addNode = (title: string, sub: string, active: boolean, badgeLabel: string): void => {
      const row = document.createElement('div');
      row.className = 'eye-thread-row';
      const ring = document.createElement('span');
      ring.className = `eye-thread-node${active ? ' is-active' : ''}`;
      ring.innerHTML = `<span class="${active ? 'eye-pinpoint-dot' : 'eye-white-dot'}"></span>`;
      const metaCol = document.createElement('div');
      metaCol.className = 'eye-row-meta';
      const t = document.createElement('span');
      t.className = 'eye-row-title';
      t.textContent = title;
      const s = document.createElement('span');
      s.className = 'eye-row-sub';
      s.textContent = sub;
      metaCol.append(t, s);
      const b = document.createElement('span');
      b.className = 'eye-row-sub';
      b.textContent = badgeLabel;
      row.append(ring, metaCol, b);
      tlList.appendChild(row);
    };

    addNode(session.baseMap.title || 'Baseline Ledger', `TURN ${session.currentTurn}`, true, 'TRUNK');
    session.forks.forEach((f, idx) => {
      addNode(`WHAT-IF // ${f.fork_id}`, `${f.report.entries.length} entries`, false, `BRANCH ${idx + 1}`);
    });
    tlGroup.box.appendChild(tlList);

    const actions = document.createElement('div');
    actions.className = 'eye-row eye-row-left';
    actions.append(
      makeBtn(
        LIFECYCLE_COPY.aftermath_button,
        () => {
          try {
            const res = session.promoteAftermathV2();
            lastError = null;
            lastNotice = `Promoted ${res.promoted_base_map.base_map_id} v${res.promoted_base_map.version}.`;
            callbacks.onStateChanged('Aftermath v2 generated.');
            render();
          } catch (err) {
            lastError = err instanceof Error ? err.message : String(err);
            render();
          }
        },
        false,
        true,
      ),
      makeBtn(LIFECYCLE_COPY.whatif_button, () => {
        try {
          const id = `fork_${session.forks.length + 1}`;
          const res = session.createWhatIfFork(id, session.currentTurn);
          lastError = null;
          lastNotice = `Fork created: ${res.fork_id}. Parent preserved.`;
          callbacks.onStateChanged(`Fork ${res.fork_id} created.`);
          render();
        } catch (err) {
          lastError = err instanceof Error ? err.message : String(err);
          render();
        }
      }),
    );

    body.append(grid, tlGroup.wrap, actions);
    renderFeedback();
  };

  const renderMemoryTab = (): void => {
    const grid = mkStatGrid([
      ['TURN', String(session.currentTurn), true],
      ['SNAPSHOTS', String(session.snapshots.length)],
      ['ROLLBACKS', String(session.rollbackCount)],
      ['CLOSED', String(session.closedEpisodes.length)],
    ]);

    const actions = document.createElement('div');
    actions.className = 'eye-row eye-row-left';
    actions.append(
      makeBtn(
        LIFECYCLE_COPY.hub_bar_save,
        () => {
          callbacks.onSaveSnapshot?.();
          lastNotice = `${LIFECYCLE_COPY.save_exit_line_1} Snapshots: ${session.snapshots.length}.`;
          render();
        },
        false,
        true,
      ),
      makeBtn(LIFECYCLE_COPY.hub_bar_rollback, () => {
        if (session.snapshots.length === 0) return;
        callbacks.onRollbackSnapshot?.();
        lastNotice = `Rolled back. Turn: ${session.currentTurn}.`;
        render();
      }),
      makeBtn(LIFECYCLE_COPY.hub_bar_close_episode, () => {
        callbacks.onCloseEpisode?.();
        lastNotice = `Closed episodes: ${session.closedEpisodes.length}.`;
        render();
      }),
    );

    // Saved Episode Checkpoints tied along a glowing white vertical thread
    const cpGroup = mkGroup(`SAVED CHECKPOINTS // ${formatCount(session.snapshots.length)} LEDGER POINTS`);
    const thread = document.createElement('div');
    thread.className = 'eye-thread-list';
    const line = document.createElement('span');
    line.className = 'eye-thread-line';
    line.setAttribute('aria-hidden', 'true');
    thread.appendChild(line);

    if (session.snapshots.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'eye-muted';
      empty.textContent = 'No snapshots recorded yet.';
      cpGroup.box.appendChild(empty);
    } else {
      [...session.snapshots].reverse().forEach((s, idx) => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'eye-thread-row eye-thread-btn';
        const ring = document.createElement('span');
        ring.className = `eye-thread-node${idx === 0 ? ' is-active' : ''}`;
        ring.innerHTML = `<span class="${idx === 0 ? 'eye-pinpoint-dot' : 'eye-white-dot'}"></span>`;
        const info = document.createElement('div');
        info.className = 'eye-row-meta';
        const t = document.createElement('span');
        t.className = 'eye-row-title';
        t.textContent = s.snapshot_id;
        const sub = document.createElement('span');
        sub.className = 'eye-row-sub';
        sub.textContent = `TURN ${formatCount(s.turn)} // ${formatRelativeTime(s.saved_at)}`;
        info.append(t, sub);
        const tag = document.createElement('span');
        tag.className = 'eye-row-sub';
        tag.textContent = idx === 0 ? 'CURRENT' : 'RESTORE';
        row.append(ring, info, tag);
        row.addEventListener('click', () => {
          triggerHaptic('tap');
          pulseTransmit();
          session.rollbackToSnapshot(s.snapshot_id);
          lastNotice = `Restored ${s.snapshot_id}.`;
          render();
        });
        thread.appendChild(row);
      });
      cpGroup.box.appendChild(thread);
    }

    body.append(grid, actions, cpGroup.wrap);
    renderFeedback();
  };

  const renderSuggestionBoxTab = (): void => {
    const note = document.createElement('p');
    note.className = 'eye-muted';
    note.textContent = LIFECYCLE_COPY.suggestion_box_hidden_note;

    const toggle = makeBtn(
      suggestionBoxOpen ? 'Hide Suggestion Box' : 'Show Suggestion Box',
      () => {
        suggestionBoxOpen = !suggestionBoxOpen;
        render();
      },
      suggestionBoxOpen,
    );

    body.append(note, toggle);
    if (!suggestionBoxOpen) {
      renderFeedback();
      return;
    }

    const group = mkGroup('STYLE RULES & SOFT PACING');
    const pad = document.createElement('div');
    pad.className = 'eye-group-pad';

    const idIn = document.createElement('input');
    idIn.className = 'eye-input';
    idIn.placeholder = 'rule_id (e.g. concise_dialogue)';
    const ruleIn = document.createElement('input');
    ruleIn.className = 'eye-input';
    ruleIn.placeholder = 'Persistent style rule (zero secrets)';
    const addBtn = makeBtn(
      'Save Rule',
      () => {
        try {
          session.upsertSuggestionRule({ id: idIn.value.trim(), rule: ruleIn.value.trim(), enabled: true });
          lastError = null;
          lastNotice = `Rule saved: ${idIn.value.trim()}.`;
          render();
        } catch (err) {
          lastError = err instanceof Error ? err.message : String(err);
          render();
        }
      },
      false,
      true,
    );

    const pacingH = document.createElement('span');
    pacingH.className = 'eye-field-label';
    pacingH.textContent = LIFECYCLE_COPY.habit7_heading;
    const targetIn = document.createElement('input');
    targetIn.type = 'number';
    targetIn.className = 'eye-input';
    targetIn.value = String(session.habit7Pacing.target_words);
    const savePacing = makeBtn('Update Target Words', () => {
      try {
        const target = Number(targetIn.value);
        session.setHabit7Pacing({
          enabled: true,
          min_soft_words: Math.min(200, target),
          target_words: target,
          max_soft_words: Math.max(1500, target),
        });
        lastError = null;
        lastNotice = `Soft pacing target set to ${target} words.`;
        render();
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        render();
      }
    });

    pad.append(idIn, ruleIn, addBtn, pacingH, targetIn, savePacing);
    group.box.appendChild(pad);
    body.appendChild(group.wrap);
    renderFeedback();
  };

  const renderSettingsTab = (): void => {
    const rm = options?.getRuntimeMeta?.();
    const displayGroup = mkGroup('DISPLAY & MOTION');
    displayGroup.box.append(
      makeSwitchRow(
        'Guided Watcher',
        guidedWatcherVoice ? 'OBSERVER PRESENCE' : 'CLINICAL LABELS',
        guidedWatcherVoice,
        () => {
          guidedWatcherVoice = !guidedWatcherVoice;
          render();
        },
      ),
      makeSwitchRow(
        A11Y_COPY.motion_kill_label,
        rm?.reducedMotion ? 'STATIC FALLBACK' : 'LIVE SPRINGS',
        Boolean(rm?.reducedMotion),
        () => {
          callbacks.onToggleReducedMotion?.();
          render();
        },
      ),
      makeSwitchRow(
        A11Y_COPY.plain_text_toggle,
        rm?.rendererPref === 'plain_text' ? 'TEXT ACCESSIBILITY' : '3D KNOTTED VOID',
        rm?.rendererPref === 'plain_text',
        () => {
          callbacks.onTogglePlainText?.();
          render();
        },
      ),
    );

    const scaleRow = document.createElement('div');
    scaleRow.className = 'eye-group-row';
    const scaleMeta = document.createElement('div');
    scaleMeta.className = 'eye-row-meta';
    scaleMeta.innerHTML = `<span class="eye-row-title">${A11Y_COPY.font_scale_label}</span><span class="eye-row-sub">${Math.round((rm?.fontScale ?? session.fontScale) * 100)}%</span>`;
    scaleRow.append(
      scaleMeta,
      makeBtn('Cycle', () => {
        callbacks.onCycleFontScale?.();
        render();
      }),
    );
    displayGroup.box.appendChild(scaleRow);

    // Phase 1.6 Reading & Feedback preferences (approved veto items: all safe defaults)
    displayGroup.box.append(
      makeSwitchRow(
        'Serif prose (PLAY)',
        rm?.playSerif ? 'SOURCE SERIF 4 ACTIVE' : 'SANS DEFAULT (OFF)',
        Boolean(rm?.playSerif),
        () => {
          callbacks.onTogglePlaySerif?.();
          render();
        },
      ),
      makeSwitchRow(
        'Audio cues',
        rm?.audioCues ? 'SUBTLE SEAL TONE ON' : 'SILENT DEFAULT (OFF)',
        Boolean(rm?.audioCues),
        () => {
          callbacks.onToggleAudioCues?.();
          render();
        },
      ),
    );

    const lumVal = Math.max(72, Math.min(100, rm?.inkLuminance ?? 90));
    const lumRow = document.createElement('label');
    lumRow.className = 'eye-range-row';
    const lumMeta = document.createElement('div');
    lumMeta.className = 'eye-row-meta';
    const lumTitle = document.createElement('span');
    lumTitle.className = 'eye-row-title';
    lumTitle.textContent = 'Ink luminance';
    const lumSub = document.createElement('span');
    lumSub.className = 'eye-row-sub';
    lumSub.textContent = `${lumVal}% // PAPER-WHITE FLOOR >= 4.5:1`;
    lumMeta.append(lumTitle, lumSub);
    const lumSlider = document.createElement('input');
    lumSlider.type = 'range';
    lumSlider.className = 'eye-range';
    lumSlider.min = '72';
    lumSlider.max = '100';
    lumSlider.step = '1';
    lumSlider.value = String(lumVal);
    lumSlider.setAttribute('aria-label', 'Ink luminance percentage');
    lumSlider.addEventListener('input', () => {
      const next = Number(lumSlider.value);
      lumSub.textContent = `${next}% // PAPER-WHITE FLOOR >= 4.5:1`;
      callbacks.onSetInkLuminance?.(next);
    });
    lumRow.append(lumMeta, lumSlider);
    displayGroup.box.appendChild(lumRow);

    const harnessGroup = mkGroup('HARNESS & PREVIEW');
    harnessGroup.box.append(
      makeSwitchRow(
        LIFECYCLE_COPY.hub_bar_pure_harness,
        (rm?.pureHarness ?? session.pureHarness) ? 'PURE HARNESS' : 'WORKSHOP BRIDGE',
        rm?.pureHarness ?? session.pureHarness,
        () => {
          callbacks.onTogglePureHarness?.();
          render();
        },
      ),
      makeSwitchRow(
        'Workbench Preview',
        rm?.workbenchActive ? 'ZERO-TOKEN FIXTURE ACTIVE' : 'EMPTY APP LEDGER',
        Boolean(rm?.workbenchActive),
        () => {
          callbacks.onToggleWorkbench?.();
          render();
        },
      ),
    );

    const actionsRow = document.createElement('div');
    actionsRow.className = 'eye-group-pad eye-row eye-row-left';
    actionsRow.append(
      makeBtn('Preview Blackout Pulse', () => {
        callbacks.onPreviewBlackout?.();
      }),
      makeBtn('Save & Exit Ritual', () => {
        callbacks.onOpenSaveExitRitual?.();
      }),
    );
    harnessGroup.box.appendChild(actionsRow);

    // Static Dual-Voice Error Lookup
    const errGroup = mkGroup('STATIC ERROR LOOKUP');
    for (const item of STATIC_ERROR_TABLE) {
      const row = document.createElement('div');
      row.className = 'eye-group-row';
      const metaCol = document.createElement('div');
      metaCol.className = 'eye-row-meta';
      const t = document.createElement('span');
      t.className = 'eye-row-title';
      t.textContent = item.code;
      const s = document.createElement('span');
      s.className = 'eye-row-sub';
      s.textContent = showRawErrors || !guidedWatcherVoice ? item.clinical : item.watcher;
      metaCol.append(t, s);
      row.appendChild(metaCol);
      errGroup.box.appendChild(row);
    }
    errGroup.box.appendChild(
      makeSwitchRow('Show raw error', 'CLINICAL DIAGNOSTICS', showRawErrors, () => {
        showRawErrors = !showRawErrors;
        render();
      }),
    );

    body.append(displayGroup.wrap, harnessGroup.wrap, errGroup.wrap);
    renderFeedback();
  };

  const renderHardwareTab = (): void => {
    const note = document.createElement('p');
    note.className = 'eye-muted';
    note.textContent = LIFECYCLE_COPY.hardware_honesty;

    const data = session.getHardwarePanelData();
    const rm = options?.getRuntimeMeta?.();
    const rendererLabel = rm
      ? `${rm.rendererMode} (${rm.rendererPref})`
      : data.capabilities.recommended_renderer;
    const grid = mkStatGrid([
      ['RENDERER', rendererLabel, true],
      [
        'SUBMIT / RAF',
        rm ? `${rm.avgFrameMs}ms / ${rm.avgRafMs ?? 0}ms (${formatCount(rm.framesRendered)}f)` : 'pending',
      ],
      ['WEBGL2 / 2D', `${data.capabilities.webgl2} / ${data.capabilities.canvas2d}`],
      ['VECTOR STORE', rm?.vectorBackend ?? session.storeBundle.vector_backend],
      ['DPR SCALE', `${(rm?.dprScale ?? 1).toFixed(2)}x`],
      ['BATTERY', rm?.batterySave ? 'save (<25%)' : 'nominal'],
      ['REFRACTION', rm?.refractionTier ?? 'frosted_baseline'],
      ['WAKELOCK', rm?.wakeLockSupported ? 'supported' : 'unavailable'],
    ]);

    const fallbackLine =
      rm?.contextLostReason
        ? `fallback=context_lost:${rm.contextLostReason}`
        : rm?.fallbackErrors && rm.fallbackErrors.length > 0
          ? `fallback=${rm.fallbackErrors.join('; ')}`
          : 'fallback=none';

    const log = document.createElement('pre');
    log.className = 'eye-log-readout liquid-glass';
    log.textContent = [
      `  ${fallbackLine}`,
      ...data.recommendations.map(
        (r) => `  [${r.lane}] ${r.label} (>=${r.min_memory_gb}GB) compatible=${r.compatible}`,
      ),
    ].join('\n');

    body.append(note, grid, log);
    renderFeedback();
  };

  let skeletonTimer: number | null = null;

  const render = (): void => {
    if (skeletonTimer !== null) {
      globalThis.clearTimeout(skeletonTimer);
      skeletonTimer = null;
    }
    for (const fn of switchCleanups) fn();
    switchCleanups.length = 0;
    for (const fn of countUpCleanups) fn();
    countUpCleanups.length = 0;
    cleanupGallery?.();
    cleanupGallery = null;
    renderTabs();
    body.innerHTML = '';

    const mountActiveTab = (): void => {
      body.innerHTML = '';
      if (activeTab === 'gallery') {
        cleanupGallery = renderWorldsGallery(body, sheet, scroller, session, {
          workbenchActive: Boolean(options?.getRuntimeMeta?.().workbenchActive),
          onSelectWorld: (card: WorldCardEntry, sourceEl?: HTMLElement) => {
            callbacks.onOpenPlayWorld?.(card.id, card.title, sourceEl);
          },
          onSceneBgChanged: (worldId, url) => {
            callbacks.onSceneBgChanged?.(worldId, url);
          },
          onOpenTimeline: () => {
            activeTab = 'timeline';
            render();
          },
          onWireBurst: callbacks.onWireBurst,
          isReducedMotion: callbacks.isReducedMotion,
        });
      } else if (activeTab === 'probe') renderProbeTab();
      else if (activeTab === 'ladder_blind') renderLadderBlindTab();
      else if (activeTab === 'characters') renderCharactersTab();
      else if (activeTab === 'world_state') renderWorldStateTab();
      else if (activeTab === 'memory') renderMemoryTab();
      else if (activeTab === 'suggestion_box') renderSuggestionBoxTab();
      else if (activeTab === 'timeline') renderTimelineTab();
      else if (activeTab === 'settings') renderSettingsTab();
      else renderHardwareTab();
    };

    const reduced = callbacks.isReducedMotion?.() ?? false;
    if (activeTab === 'gallery' && !reduced) {
      // Zero-CLS fixed-height skeleton shimmer -> crossfade into gallery.
      body.append(createSkeletonCard('card'));
      skeletonTimer = globalThis.setTimeout(() => {
        skeletonTimer = null;
        mountActiveTab();
      }, 90);
    } else {
      mountActiveTab();
    }
  };

  render();

  return {
    setTab(tab: LifecycleTabId): void {
      activeTab = tab;
      lastError = null;
      render();
    },
    refresh(): void {
      render();
    },
    dispose(): void {
      if (skeletonTimer !== null) globalThis.clearTimeout(skeletonTimer);
      for (const fn of switchCleanups) fn();
      switchCleanups.length = 0;
      for (const fn of countUpCleanups) fn();
      countUpCleanups.length = 0;
      detachHeaderMag();
      cleanupGallery?.();
      detachTabSwipe();
      detachCurve();
      anim.cancel();
      panel.remove();
    },
  };
}
