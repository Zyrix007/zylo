/**
 * M2 OS-Native Living-Instrument Shell (`apps/eye/src/ui/shell-v2.ts`)
 *
 * Unifies Phase 1.8's iconic visual soul with M2's native Tauri v2 Android plumbing:
 * - Immediate launch onto the full-brightness living WebGL2 3-plane filament field
 *   (`0.92` on Hub with Kawase bloom, `0.46` behind smoked-glass sheets, `0.44` empty Stage,
 *   `0.22` active Reading Room) — single opacity source of truth (zero CSS double-dimming).
 * - Iconic floating `1+5` smoked-glass filament constellation (`mountVoidNodeLayer`) with
 *   live instrument readouts, bone/tungsten reticle, almond eyelid aperture wake, parallax
 *   camera orbit, portal fly-through streak, and wire signal bursts.
 * - Clean M2 engineering spine retained intact: `native/bridge.ts`, `native/insets.ts`,
 *   `gestures/edge-back.ts` left-edge swipe-back, single unified top-layer `toast.ts`,
 *   modular `views/*`, Packs/Sync/Models/Diagnostics, and strict touch-vs-fine-pointer gating.
 */
import { appendOverlayEntry, createBaseMap, createCurrentReport, resolveRulesetManifest } from 'zylo-core';
import { EyeSession } from '../adapters/engine-session.js';
import { TauriPcmStore } from '../adapters/tauri-pcm-store.js';
import { probeEyeHardware } from '../adapters/hardware.js';
import { attachEdgeSwipeBack } from '../gestures/edge-back.js';
import { EyeFallbackController } from '../graphics/fallback-controller.js';
import { DEFAULT_EYE_TOPOLOGY } from '../graphics/topology.js';
import { createNativeBridge, type NativeBridge } from '../native/bridge.js';
import { bindNativeInsetsAndLifecycle } from '../native/insets.js';
import { createHubPulseOverlay } from './hub-pulse.js';
import { mountVoidNodeLayer, type VoidNodeLayerController } from './hub.js';
import { lexiconLabel, mapErrorForVoice } from './lexicon.js';
import { getSceneBackground } from './media-slots.js';
import { LIFECYCLE_COPY } from './observer-copy-b.js';
import { mountOnboardingView } from './onboarding.js';
import { applyBlueNoiseDither, scoreFuzzy } from './text-format.js';
import { createToastController } from './toast.js';
import { buildBlackoutKnotsMarkup } from './vines.js';
import { mountDiagnosticsView } from './views/diagnostics.js';
import { mountLedgerView } from './views/ledger.js';
import { mountModelsView } from './views/models.js';
import { mountPacksView } from './views/packs.js';
import { mountSettingsView } from './views/settings.js';
import { mountStageView } from './views/stage.js';
import { mountSyncView } from './views/sync.js';
import { mountTerminalView } from './views/terminal.js';
import { mountWorkshopView } from './views/workshop.js';
import { mountWorldsView } from './views/worlds.js';
import type { M2MountedView, M2Prefs, M2RouteId, M2StageTurn, M2TabId, M2ViewContext } from './views/types.js';
import { pluralize } from './views/types.js';
import { createZyloIcon, type ZyloIconName } from './zylo-icons.js';

const PREFS_KEY = 'zylo.eye.m2_prefs.v1';
const SVG_NS = 'http://www.w3.org/2000/svg';

const PREVIEW_TURNS: readonly M2StageTurn[] = Object.freeze([
  {
    id: 'wb_0',
    meta: 'Preview · 0 tokens',
    speaker: 'Ledger',
    body: 'Sample scene loaded locally. Zero model calls dispatched and zero tokens spent.',
    kind: 'system',
  },
  {
    id: 'wb_1',
    meta: 'Turn 13',
    speaker: 'Kai',
    body: 'I place the unsealed cipher key beside her terminal and wait for the glass shutter to clear.',
    kind: 'input',
  },
  {
    id: 'wb_2',
    meta: 'Turn 14',
    speaker: 'Lyra Vance',
    body: 'She sets the slate down without looking up. Outside the curved glass, the relay ring drifts across the meridian in complete silence.',
    kind: 'narration',
    accent: true,
  },
]);

function applyPreviewFixture(session: EyeSession): void {
  const baseMap = createBaseMap({
    schema_version: '1.0.0',
    base_map_id: 'bmap_preview_meridian',
    project_id: session.projectId,
    version: 1,
    title: 'Meridian Relay',
    created_at: '2026-12-30T00:00:00.000Z',
    nodes: {
      sector_alpha: {
        node_id: 'sector_alpha',
        kind: 'location',
        title: 'Sector Alpha',
        target_path: 'locations.sector_alpha',
        structural: false,
        data: { status: 'nominal', light: 'low' },
      },
      relay_bay: {
        node_id: 'relay_bay',
        kind: 'location',
        title: 'Relay Bay',
        target_path: 'locations.relay_bay',
        structural: false,
        data: { status: 'standby' },
      },
    },
  });
  let report = createCurrentReport(baseMap);
  report = appendOverlayEntry(report, baseMap, {
    entry_id: 'ov_preview_01',
    entry_kind: 'override',
    category: 'personal',
    link: { kind: 'base_map_node', node_id: 'sector_alpha' },
    episode_id: 'ep_preview_01',
    target_path: 'locations.sector_alpha.status',
    canonical_key: 'locations.sector_alpha.status',
    operation: 'set',
    previous_value: 'nominal',
    new_value: 'standby',
    canon_basis: 'player_divergence',
    epistemic_status: 'confirmed_fact',
    turn: 13,
    timestamp: '2026-12-30T00:01:00.000Z',
    relevance_reason: 'preview fixture',
  });
  session.baseMap = baseMap;
  session.currentReport = report;
  session.currentTurn = 14;
  session.setManifest(resolveRulesetManifest('episode_mode'));
  if (session.characterRegistry.characters.length === 0) {
    session.upsertCharacter({
      character_id: 'lyra_vance',
      name: 'Lyra Vance',
      voice: 'measured',
      knowledge_known: ['Relay ring orbit telemetry'],
      knowledge_unknown: ['Unsealed cipher origin'],
      imperfection_rules: ['Withholds conclusions until verified'],
    });
    session.setActiveCharacters(['lyra_vance']);
  }
  if (session.snapshots.length === 0) {
    session.saveSnapshot();
  }
}

function loadPrefs(reducedDefault: boolean): M2Prefs {
  try {
    const raw = globalThis.localStorage?.getItem(PREFS_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<M2Prefs>;
      return {
        playSerif: Boolean(p.playSerif),
        inkLuminance: Number.isFinite(Number(p.inkLuminance))
          ? Math.max(72, Math.min(100, Math.round(Number(p.inkLuminance))))
          : 93,
        reducedMotion: typeof p.reducedMotion === 'boolean' ? p.reducedMotion : reducedDefault,
        keepScreenOn: Boolean(p.keepScreenOn),
        guidedVoice: Boolean(p.guidedVoice),
        rendererPref:
          p.rendererPref === 'plain_text' || p.rendererPref === 'canvas2d' || p.rendererPref === 'webgl2'
            ? p.rendererPref
            : 'auto',
        textScale: p.textScale === 1.15 || p.textScale === 1.3 ? p.textScale : 1,
        audioCues: Boolean(p.audioCues),
        observerLexicon: typeof p.observerLexicon === 'boolean' ? p.observerLexicon : true,
        onboardingDone: Boolean(p.onboardingDone),
        onboardingTrack: p.onboardingTrack === 'guided' ? 'guided' : 'clinical',
      };
    }
  } catch {
    // Ignore storage failures.
  }
  return {
    playSerif: false,
    inkLuminance: 93,
    reducedMotion: reducedDefault,
    keepScreenOn: false,
    guidedVoice: false,
    rendererPref: 'auto',
    textScale: 1,
    audioCues: false,
    observerLexicon: true,
    onboardingDone: false,
    onboardingTrack: 'clinical',
  };
}

/**
 * Bone-paper & Leica tungsten filament eye reticle (harmonized with index.html favicon).
 */
function buildReticleSvg(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 48 34');
  svg.setAttribute('width', '38');
  svg.setAttribute('height', '27');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.classList.add('m2-reticle-svg');

  const lid = document.createElementNS(SVG_NS, 'path');
  lid.setAttribute('d', 'M3 17 Q24 5.5 45 17 Q24 28.5 3 17 Z');
  lid.setAttribute('fill', 'none');
  lid.setAttribute('stroke', '#f2efe9');
  lid.setAttribute('stroke-width', '1.4');
  lid.setAttribute('stroke-linecap', 'round');
  lid.setAttribute('stroke-linejoin', 'round');

  const cyanArc = document.createElementNS(SVG_NS, 'circle');
  cyanArc.setAttribute('cx', '24');
  cyanArc.setAttribute('cy', '17');
  cyanArc.setAttribute('r', '7.4');
  cyanArc.setAttribute('fill', 'none');
  cyanArc.setAttribute('stroke', 'rgba(58, 230, 255, 0.55)');
  cyanArc.setAttribute('stroke-width', '0.9');
  cyanArc.setAttribute('stroke-dasharray', '14 33');
  cyanArc.classList.add('m2-reticle-cyan-arc');

  const iris = document.createElementNS(SVG_NS, 'circle');
  iris.setAttribute('cx', '24');
  iris.setAttribute('cy', '17');
  iris.setAttribute('r', '5.0');
  iris.setAttribute('fill', 'none');
  iris.setAttribute('stroke', '#e5a94c');
  iris.setAttribute('stroke-width', '1.25');

  const pupil = document.createElementNS(SVG_NS, 'circle');
  pupil.setAttribute('cx', '24');
  pupil.setAttribute('cy', '17');
  pupil.setAttribute('r', '2.1');
  pupil.setAttribute('fill', '#e5a94c');
  pupil.classList.add('m2-reticle-pupil');

  svg.append(cyanArc, lid, iris, pupil);
  return svg;
}

interface DarkroomWakeController {
  play(reducedMotion: boolean, onPeak?: () => void): void;
  skip(): void;
  setOpen(o: number): void;
  dispose(): void;
}

/**
 * GPU-composited cold-boot optical wake choreography (zero per-frame SVG path mutations):
 * 0–160ms:  Dual gold + cyan horizontal ignition seam scales outward from center iris pin.
 * 130–590ms: Top & bottom obsidian shutter panels part cleanly via `translate3d` while iris expands.
 * ~210ms:   Fires `onPeak()` so WebGL2 synaptic wave + dual gold/cyan wire burst sweep in sync.
 * Tap/key skips immediately; reduced motion opens statically without flash.
 */
function createDarkroomAperture(host: HTMLElement): DarkroomWakeController {
  const topShutter = document.createElement('div');
  topShutter.className = 'm2-shutter-top';
  topShutter.setAttribute('aria-hidden', 'true');

  const botShutter = document.createElement('div');
  botShutter.className = 'm2-shutter-bot';
  botShutter.setAttribute('aria-hidden', 'true');

  const seamEl = document.createElement('div');
  seamEl.className = 'm2-wake-seam';
  seamEl.setAttribute('aria-hidden', 'true');

  // Aspect-safe centered optical iris overlay (non-stretched circles on phone & desktop)
  const irisEl = document.createElement('div');
  irisEl.className = 'm2-wake-iris';
  irisEl.setAttribute('aria-hidden', 'true');
  irisEl.innerHTML =
    '<svg viewBox="0 0 240 240" width="240" height="240" fill="none">' +
    '<circle class="m2-wake-ring is-bone" cx="120" cy="120" r="56" stroke="rgba(242,239,233,0.42)" stroke-width="1"/>' +
    '<circle class="m2-wake-ring is-gold" cx="120" cy="120" r="72" stroke="#f0b354" stroke-width="1.35" stroke-dasharray="58 168" stroke-linecap="round"/>' +
    '<circle class="m2-wake-ring is-cyan" cx="120" cy="120" r="82" stroke="#3ae6ff" stroke-width="1.2" stroke-dasharray="46 210" stroke-linecap="round"/>' +
    '<circle class="m2-wake-pin" cx="120" cy="120" r="2.1" fill="#f6d18a"/>' +
    '<line x1="120" y1="36" x2="120" y2="52" stroke="rgba(242,239,233,0.38)" stroke-width="1"/>' +
    '<line x1="120" y1="188" x2="120" y2="204" stroke="rgba(242,239,233,0.38)" stroke-width="1"/>' +
    '<line x1="36" y1="120" x2="52" y2="120" stroke="rgba(58,230,255,0.55)" stroke-width="1"/>' +
    '<line x1="188" y1="120" x2="204" y2="120" stroke="rgba(240,179,84,0.65)" stroke-width="1"/>' +
    '</svg>';

  const wakePinEl = irisEl.querySelector<SVGCircleElement>('.m2-wake-pin');
  host.append(topShutter, botShutter, seamEl, irisEl);

  let rafId: number | null = null;
  let running = false;
  let activePeakCb: (() => void) | null = null;
  let peakFired = false;

  const applyFrame = (open: number, seamReach: number): void => {
    const o = Math.max(0, Math.min(1, open));
    const s = Math.max(0, Math.min(1, seamReach));
    const shiftPct = (o * 104).toFixed(2);
    topShutter.style.transform = `translate3d(0, -${shiftPct}%, 0)`;
    botShutter.style.transform = `translate3d(0, ${shiftPct}%, 0)`;

    const seamOp = Math.max(0, 1 - o * 2.2) * Math.min(1, s * 1.4);
    seamEl.style.opacity = seamOp.toFixed(3);
    seamEl.style.transform = `translate3d(0, -50%, 0) scaleX(${(0.06 + s * 0.94).toFixed(3)})`;
    if (wakePinEl) {
      wakePinEl.style.opacity = Math.max(0, 1 - o * 2.8).toFixed(3);
    }

    host.style.opacity = o >= 0.992 ? '0' : '1';
    host.classList.toggle('is-open', o >= 0.992);
  };

  const stop = (): void => {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    running = false;
  };

  const finish = (): void => {
    stop();
    if (!peakFired && activePeakCb) {
      peakFired = true;
      const cb = activePeakCb;
      activePeakCb = null;
      cb();
    }
    applyFrame(1, 1);
    host.dataset['wake'] = 'done';
    host.style.pointerEvents = 'none';
  };

  const onSkipPointer = (): void => {
    if (running) finish();
  };
  host.addEventListener('pointerdown', onSkipPointer);

  applyFrame(1, 1);

  return {
    setOpen(o: number): void {
      if (running) return;
      applyFrame(o, 1);
    },
    play(reducedMotion: boolean, onPeak?: () => void): void {
      stop();
      activePeakCb = onPeak ?? null;
      peakFired = false;
      if (reducedMotion || typeof requestAnimationFrame !== 'function') {
        finish();
        return;
      }
      running = true;
      host.dataset['wake'] = 'active';
      host.style.pointerEvents = 'auto';
      applyFrame(0, 0.04);

      let lastNow: number | null = null;
      let elapsed = 0;
      const totalMs = 600;
      const tick = (now: number): void => {
        if (!running) return;
        if (lastNow === null) {
          lastNow = now;
        } else {
          // Clamp frame delta so cold-start shader compile stalls never skip the wake animation.
          elapsed += Math.min(48, Math.max(0, now - lastNow));
          lastNow = now;
        }

        const seamT = Math.min(1, elapsed / 160);
        const seamEased = 1 - Math.pow(1 - seamT, 3);

        const openRaw = Math.max(0, Math.min(1, (elapsed - 120) / 470));
        const openEased = 1 - Math.pow(1 - openRaw, 3.2);

        applyFrame(openEased, seamEased);

        const irisScale = 0.62 + openEased * 1.85;
        const irisOp = elapsed < 190 ? Math.min(1, elapsed / 95) : Math.max(0, 1 - (elapsed - 190) / 360);
        irisEl.style.opacity = irisOp.toFixed(3);
        irisEl.style.transform = `translate3d(-50%, -50%, 0) scale(${irisScale.toFixed(3)}) rotate(${(elapsed * 0.06).toFixed(1)}deg)`;

        if (!peakFired && elapsed >= 210 && activePeakCb) {
          peakFired = true;
          const cb = activePeakCb;
          activePeakCb = null;
          cb();
        }

        if (elapsed >= totalMs) {
          finish();
          return;
        }
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
    },
    skip(): void {
      if (running) finish();
    },
    dispose(): void {
      stop();
      host.removeEventListener('pointerdown', onSkipPointer);
      topShutter.remove();
      botShutter.remove();
      seamEl.remove();
      irisEl.remove();
    },
  };
}

const NAV_TABS: ReadonlyArray<{ id: M2TabId; label: string; icon: ZyloIconName; key: string }> = [
  { id: 'stage', label: 'Stage', icon: 'play', key: '1' },
  { id: 'worlds', label: 'Worlds', icon: 'worlds', key: '2' },
  { id: 'ledger', label: 'Ledger', icon: 'memory', key: '3' },
  { id: 'settings', label: 'Settings', icon: 'settings', key: '4' },
];

function nodeIdToRoute(nodeId: string): M2RouteId {
  if (nodeId === 'hub') return 'stage';
  if (nodeId === 'worlds') return 'worlds';
  if (nodeId === 'characters') return 'cast';
  if (nodeId === 'bridge') return 'models';
  if (nodeId === 'replay') return 'ledger';
  return 'settings';
}

export interface MountM2Options {
  readonly bridge?: NativeBridge;
  readonly session?: EyeSession;
}

export function mountM2NativeApp(rootEl: HTMLElement, options: MountM2Options = {}): () => void {
  const hw = probeEyeHardware();
  const bridge = options.bridge ?? createNativeBridge();
  const prefs = loadPrefs(hw.reduced_motion);

  const savePrefs = (): void => {
    try {
      globalThis.localStorage?.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {
      // Ignore quota errors.
    }
  };

  // Clear root and mount layered living-instrument skeleton
  rootEl.innerHTML = '';
  rootEl.className = 'm2-shell';
  rootEl.dataset['surface'] = 'hub';
  rootEl.dataset['subview'] = 'false';

  const bgStage = document.createElement('div');
  bgStage.className = 'm2-ambient-stage';
  bgStage.setAttribute('aria-hidden', 'true');

  const sceneBg = document.createElement('div');
  sceneBg.className = 'm2-scene-backdrop';
  sceneBg.setAttribute('aria-hidden', 'true');
  sceneBg.hidden = true;
  const sceneImg = document.createElement('img');
  sceneImg.className = 'm2-scene-img';
  sceneImg.alt = '';
  const sceneScrim = document.createElement('div');
  sceneScrim.className = 'm2-scene-scrim';
  sceneBg.append(sceneImg, sceneScrim);

  const apertureLayer = document.createElement('div');
  apertureLayer.className = 'm2-aperture-layer';
  apertureLayer.setAttribute('aria-hidden', 'true');

  const portalStreak = document.createElement('div');
  portalStreak.className = 'm2-portal-streak';
  portalStreak.setAttribute('aria-hidden', 'true');

  // Floating 1+5 optical plaques anchored dynamically over the 3D WebGL2 knots
  const nodesLayer = document.createElement('nav');
  nodesLayer.className = 'eye-nodes-layer';
  nodesLayer.setAttribute('aria-label', 'Instrument hub');

  // Quiet borderless Hub header (tapping reticle pulses a synaptic wave)
  const hubHeader = document.createElement('header');
  hubHeader.className = 'm2-hub-header';

  const brandBtn = document.createElement('button');
  brandBtn.type = 'button';
  brandBtn.className = 'm2-hub-brand';
  brandBtn.setAttribute('aria-label', 'Pulse topology field');
  const emblem = document.createElement('span');
  emblem.className = 'm2-hub-emblem';
  const reticleSvg = buildReticleSvg();
  emblem.appendChild(reticleSvg);
  const brandMeta = document.createElement('span');
  brandMeta.className = 'm2-hub-meta';
  const wordmark = document.createElement('span');
  wordmark.className = 'm2-wordmark';
  wordmark.textContent = 'Zylo';
  const hubStatus = document.createElement('span');
  hubStatus.className = 'm2-hub-status';
  hubStatus.textContent = 'Local ledger ready';
  brandMeta.append(wordmark, hubStatus);
  brandBtn.append(emblem, brandMeta);

  const hubCmdBtn = document.createElement('button');
  hubCmdBtn.type = 'button';
  hubCmdBtn.className = 'm2-hub-cmd';
  hubCmdBtn.setAttribute('aria-label', 'Open command palette');
  hubCmdBtn.setAttribute('aria-keyshortcuts', 'Control+k /');
  const hubCmdIcon = createZyloIcon('menu', { size: 18 });
  hubCmdIcon.classList.add('m2-hub-cmd-icon');
  const hubCmdKbd = document.createElement('kbd');
  hubCmdKbd.className = 'm2-kbd m2-hub-cmd-kbd';
  hubCmdKbd.textContent = 'K';
  hubCmdBtn.append(hubCmdIcon, hubCmdKbd);
  hubHeader.append(brandBtn, hubCmdBtn);

  // Sub-surface view host (hidden while Hub is active)
  const viewHost = document.createElement('main');
  viewHost.className = 'm2-view-host';
  viewHost.id = 'm2-main-target';
  viewHost.tabIndex = -1;

  // Floating smoked-glass pill navigation rail (shown only on root sub-tabs)
  const nav = document.createElement('nav');
  nav.className = 'm2-nav-rail';
  nav.setAttribute('aria-label', 'Primary navigation');

  // Blackout loading pulse (active only during connecting/prefill)
  const blackoutEl = document.createElement('div');
  blackoutEl.className = 'm2-blackout-pulse';
  blackoutEl.setAttribute('role', 'status');
  blackoutEl.setAttribute('aria-live', 'polite');
  blackoutEl.setAttribute('aria-label', 'Loading');
  blackoutEl.hidden = true;
  const blackoutKnots = document.createElement('div');
  blackoutKnots.className = 'eye-blackout-knots';
  blackoutKnots.innerHTML = buildBlackoutKnotsMarkup();
  const blackoutPin = document.createElement('span');
  blackoutPin.className = 'm2-blackout-pinpoint';
  blackoutPin.setAttribute('aria-hidden', 'true');
  const blackoutAbort = document.createElement('button');
  blackoutAbort.type = 'button';
  blackoutAbort.className = 'm2-blackout-abort';
  blackoutAbort.textContent = 'Stop';
  blackoutAbort.hidden = true;
  blackoutEl.append(blackoutKnots, blackoutPin, blackoutAbort);

  const toastHost = document.createElement('div');
  toastHost.className = 'm2-toast-host';
  const liveFallback = document.createElement('div');
  liveFallback.className = 'm2-sr-only';
  liveFallback.setAttribute('role', 'status');
  liveFallback.setAttribute('aria-live', 'polite');

  const paletteHost = document.createElement('div');
  paletteHost.className = 'm2-palette-host';
  paletteHost.hidden = true;

  const grainVeil = document.createElement('div');
  grainVeil.className = 'm2-grain';
  grainVeil.setAttribute('aria-hidden', 'true');

  const hubPulseHost = document.createElement('div');
  hubPulseHost.className = 'm2-hub-pulse-layer';
  hubPulseHost.setAttribute('aria-hidden', 'true');

  const onboardingHost = document.createElement('div');
  onboardingHost.className = 'm2-onboarding-host';
  onboardingHost.hidden = true;

  rootEl.append(
    bgStage,
    sceneBg,
    hubPulseHost,
    nodesLayer,
    hubHeader,
    viewHost,
    nav,
    portalStreak,
    apertureLayer,
    paletteHost,
    blackoutEl,
    toastHost,
    liveFallback,
    grainVeil,
    onboardingHost,
  );
  void applyBlueNoiseDither(rootEl);

  const toastCtrl = createToastController(toastHost);
  const apertureCtrl = createDarkroomAperture(apertureLayer);
  const hubPulse = createHubPulseOverlay(hubPulseHost, DEFAULT_EYE_TOPOLOGY);

  // Runtime state
  let lifecyclePaused = false;
  let session: EyeSession | null = options.session ?? null;
  let workbenchActive = false;
  let streaming = false;
  let blackoutActive = false;
  let installedPackCount = 0;
  let syncSummary = 'Local';
  let loadedLiteRtModelName: string | null = null;
  let exitDialogEl: HTMLDialogElement | null = null;
  const turns: M2StageTurn[] = [];
  const stack: M2RouteId[] = ['hub'];
  let activeView: M2MountedView | null = null;
  let paletteOpen = false;
  let pendingRoute = false;
  let portalTimer: ReturnType<typeof setTimeout> | null = null;
  let staggerTimer: ReturnType<typeof setTimeout> | null = null;
  let bootOpened = false;

  const isTab = (r: M2RouteId): r is M2TabId =>
    r === 'stage' || r === 'worlds' || r === 'ledger' || r === 'settings';

  const currentRoute = (): M2RouteId => stack[stack.length - 1] ?? 'hub';
  const activeTabOf = (r: M2RouteId): M2TabId | null => {
    if (r === 'hub') return null;
    if (isTab(r)) return r;
    if (r === 'cast') return 'ledger';
    if (r === 'terminal') return 'stage';
    return 'settings';
  };

  const firePortalStreak = (): void => {
    if (prefs.reducedMotion) return;
    if (portalTimer !== null) clearTimeout(portalTimer);
    portalStreak.classList.remove('is-active');
    void portalStreak.offsetWidth;
    portalStreak.classList.add('is-active');
    portalTimer = setTimeout(() => {
      portalStreak.classList.remove('is-active');
      portalTimer = null;
    }, 320);
  };

  const setBlackout = (active: boolean, allowAbort = false): void => {
    blackoutActive = active;
    rootEl.dataset['blackout'] = active ? 'true' : 'false';
    blackoutEl.hidden = !active;
    blackoutAbort.hidden = !(active && allowAbort);
  };

  const fireWireBurst = (originId = 'hub'): void => {
    bgCtrl?.fireSignalBurst(originId);
    if (!prefs.reducedMotion && currentRoute() === 'hub') {
      hubPulse.fireChromaticBurst();
    }
  };

  // Mount the iconic 1+5 floating filament Hub plaques (reusing Phase 1.8's mountVoidNodeLayer)
  const voidNodesCtrl: VoidNodeLayerController = mountVoidNodeLayer(nodesLayer, DEFAULT_EYE_TOPOLOGY, {
    onSelect: (nodeId) => {
      bridge.haptic('light');
      openFromHubNode(nodeId);
    },
    onHover: (nodeId) => {
      bgCtrl?.setHoveredNode(nodeId);
      hubPulse.setActiveNode(nodeId);
    },
    onWireBurst: (originId) => fireWireBurst(originId ?? 'hub'),
    isReducedMotion: () => prefs.reducedMotion,
  });

  // Replace static desktop-only hint inside `.eye-hub-hint` with pointer-aware touch/desktop lines
  const hubHintEl = rootEl.querySelector<HTMLElement>('.eye-hub-hint');
  if (hubHintEl) {
    hubHintEl.textContent = '';
    const touchHint = document.createElement('span');
    touchHint.className = 'm2-hint-touch';
    touchHint.textContent = 'Drag field · Tap node to open';
    const kbdHint = document.createElement('span');
    kbdHint.className = 'm2-hint-kbd';
    kbdHint.textContent = '1–6 open · K commands · Esc returns';
    hubHintEl.append(touchHint, kbdHint);
  }

  // Add subtle tungsten pinpoint indicator onto the center Play pupil plaque
  const pupilCapsule = voidNodesCtrl.getCapsuleElement('hub');
  if (pupilCapsule) {
    const pin = document.createElement('span');
    pin.className = 'm2-plaque-dot';
    pin.setAttribute('aria-hidden', 'true');
    const row = pupilCapsule.querySelector('.eye-capsule-label-row');
    if (row) row.appendChild(pin);
  }

  const label = (plain: string): string => lexiconLabel(plain, prefs.observerLexicon);

  const getActiveModelLabel = (): string => {
    if (session?.useBuiltInLiteRt && loadedLiteRtModelName) {
      return `${loadedLiteRtModelName} (local)`;
    }
    if (session?.selectedModelId?.trim()) {
      return session.selectedModelId.trim();
    }
    if (session?.lastProbe?.status === 'hired' && session.lastProbe.models[0]) {
      return session.lastProbe.models[0];
    }
    if (loadedLiteRtModelName && session?.useBuiltInLiteRt) {
      return `${loadedLiteRtModelName} (local)`;
    }
    return label('No model probed');
  };

  const refreshLiteRtStatus = (): void => {
    void bridge.litertStatus().then((st) => {
      loadedLiteRtModelName = st.loaded ? (st.modelName ?? st.modelPath ?? 'Local model') : null;
      syncHubReadouts();
    }).catch(() => {
      loadedLiteRtModelName = null;
    });
  };

  let disposeOnboarding: (() => void) | null = null;
  const openOnboarding = (): void => {
    disposeOnboarding?.();
    onboardingHost.innerHTML = '';
    onboardingHost.hidden = false;
    rootEl.dataset['onboarding'] = 'true';
    bgCtrl?.setApertureTarget(0.32);
    disposeOnboarding = mountOnboardingView(
      onboardingHost,
      session?.pureHarness ?? true,
      {
        onToneChange(observerLexicon) {
          prefs.observerLexicon = observerLexicon;
          savePrefs();
          syncPrefsToDom();
          syncNavUi();
        },
        onComplete(result) {
          prefs.onboardingDone = true;
          prefs.onboardingTrack = result.track;
          prefs.observerLexicon = result.observerLexicon;
          savePrefs();
          if (session) session.pureHarness = result.pureHarness;
          delete rootEl.dataset['onboarding'];
          onboardingHost.hidden = true;
          onboardingHost.innerHTML = '';
          disposeOnboarding = null;
          syncPrefsToDom();
          syncNavUi();
          bridge.haptic('success');
          if (!bootOpened) {
            runColdBootWake();
          } else {
            bgCtrl?.setApertureTarget(1);
            fireWireBurst('hub');
          }
          if (result.launchTarget === 'terminal' || result.launchTarget === 'workshop') {
            stack.length = 0;
            stack.push('hub', result.launchTarget);
            mountRoute('push');
          }
        },
        onHighlightNode(nodeId) {
          bgCtrl?.setHoveredNode(nodeId);
          hubPulse.setActiveNode(nodeId);
        },
        onPreviewAperture(openAmount) {
          bgCtrl?.setApertureTarget(Math.max(0.28, Math.min(1, 0.28 + openAmount * 0.72)));
        },
      },
      prefs.observerLexicon,
    );
  };

  const syncHubReadouts = (): void => {
    if (!session) return;
    const isLiteRtReady = Boolean(session.useBuiltInLiteRt && loadedLiteRtModelName);
    const isConnected = isLiteRtReady || session.lastProbe?.status === 'hired';
    const activeModel = getActiveModelLabel();
    const worldCount = 1 + session.forks.length;
    const charCount = session.characterRegistry.characters.length;
    const snapCount = session.snapshots.length;

    const descriptors: Record<string, string> = {
      hub: turns.length > 0 ? `Turn ${session.currentTurn} · Resume` : workbenchActive ? 'Preview ready' : label('Empty ledger ready'),
      worlds: workbenchActive ? session.baseMap.title || 'Meridian Relay' : pluralize(worldCount, 'index', 'indexes'),
      characters: pluralize(charCount, 'profile'),
      bridge: isConnected ? activeModel : label('No model probed'),
      replay: pluralize(snapCount, 'snapshot'),
      settings: `${syncSummary} · ${installedPackCount === 0 ? '0 packs' : pluralize(installedPackCount, 'pack')}`,
    };
    const plaqueTitles: Record<string, string> = {
      hub: label('Play'),
      worlds: label('Worlds'),
      characters: label('Cast'),
      bridge: label('Models and seals'),
      replay: label('Ledger'),
      settings: label('Settings'),
    };

    for (const [id, text] of Object.entries(descriptors)) {
      const cap = voidNodesCtrl.getCapsuleElement(id);
      const codeEl = cap?.querySelector<HTMLElement>('.eye-capsule-code');
      if (codeEl) codeEl.textContent = text;
      const lblEl = cap?.querySelector<HTMLElement>('.eye-capsule-label');
      if (lblEl && plaqueTitles[id]) lblEl.textContent = plaqueTitles[id]!;
    }

    hubStatus.textContent = workbenchActive
      ? `${session.baseMap.title} · Preview (0 tokens)`
      : isConnected
        ? `${activeModel} ready`
        : label('Local workspace');
  };

  let bgCtrl: EyeFallbackController | null = null;
  let recenterAll: () => void = () => {
    void bridge.recenterMotion();
  };

  let syncMotionSensor: () => void = () => {};
  const updateBackdrop = (): void => {
    const route = currentRoute();
    const hasCustomBg = route === 'stage' && session ? getSceneBackground(session.baseMap.base_map_id) : null;
    if (hasCustomBg) {
      sceneImg.src = hasCustomBg;
      sceneBg.hidden = false;
    } else {
      sceneBg.hidden = true;
    }

    // Single source of truth for living filament visibility (CSS .m2-ambient-stage stays opacity: 1)
    const opacity =
      prefs.rendererPref === 'plain_text' || lifecyclePaused
        ? 0
        : route === 'hub'
          ? 1.0
          : route === 'stage'
            ? turns.length === 0
              ? 0.48
              : 0.24
            : 0.50;

    const shouldLowPower = lifecyclePaused || streaming || (route === 'stage' && turns.length > 0);
    bgCtrl?.setPresenceOpacity(opacity);
    bgCtrl?.setLowPower(shouldLowPower);
    if (route !== 'hub' || prefs.reducedMotion || bgCtrl?.mode === 'plain_text') {
      hubPulseHost.style.transform = '';
      nodesLayer.style.transform = '';
    }
    syncMotionSensor();
  };

  const syncPrefsToDom = (): void => {
    rootEl.dataset['reducedMotion'] = String(prefs.reducedMotion);
    rootEl.dataset['playSerif'] = String(prefs.playSerif);
    rootEl.dataset['lexicon'] = prefs.observerLexicon ? 'observer' : 'plain';
    rootEl.style.setProperty('--eye-ink-lum', `${prefs.inkLuminance}%`);
    rootEl.style.setProperty('--eye-font-scale', String(prefs.textScale));
    if (bgCtrl) {
      bgCtrl.setPaused(prefs.reducedMotion || lifecyclePaused);
      rootEl.dataset['renderer'] = bgCtrl.mode;
    }
  };

  const syncNavUi = (): void => {
    const cur = currentRoute();
    const activeTab = activeTabOf(cur);
    const subview = cur !== 'hub' && !isTab(cur) && cur !== 'cast';
    rootEl.dataset['surface'] = cur;
    rootEl.dataset['subview'] = String(subview);
    for (const btn of Array.from(nav.querySelectorAll<HTMLButtonElement>('.m2-nav-btn'))) {
      const tabId = btn.dataset['tab'] as M2TabId | undefined;
      const tabSpec = NAV_TABS.find((t) => t.id === tabId);
      const lblEl = btn.querySelector<HTMLElement>('.m2-nav-label');
      if (lblEl && tabSpec) {
        lblEl.textContent = label(tabSpec.label);
        btn.setAttribute('aria-label', label(tabSpec.label));
      }
      const on = activeTab !== null && btn.dataset['tab'] === activeTab;
      btn.dataset['active'] = String(on);
      if (on) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    }
    syncHubReadouts();
  };

  const clearViewHost = (): void => {
    activeView?.dispose?.();
    activeView = null;
    viewHost.innerHTML = '';
  };

  const goHome = (): void => {
    if (paletteOpen) closePalette();
    setBlackout(false);
    const alreadyHome = currentRoute() === 'hub' && stack.length === 1;
    if (alreadyHome) {
      bgCtrl?.fireSynapticWave('hub');
      if (!prefs.reducedMotion) hubPulse.fireChromaticBurst();
      return;
    }
    bridge.haptic('light');
    firePortalStreak();
    stack.length = 0;
    stack.push('hub');
    clearViewHost();
    bgCtrl?.resetPortalCamera();
    bgCtrl?.setApertureTarget(1);
    bgCtrl?.fireSynapticWave('hub');
    syncNavUi();
    updateBackdrop();
    if (!prefs.reducedMotion) hubPulse.fireChromaticBurst();
  };

  const openFromHubNode = (nodeId: string): void => {
    const target = nodeIdToRoute(nodeId);
    const launch = (): void => {
      if (currentRoute() === target) return;
      stack.length = 0;
      stack.push('hub');
      stack.push(target);
      mountRoute('push');
    };
    if (currentRoute() === 'hub' && bgCtrl && bgCtrl.mode !== 'plain_text' && !prefs.reducedMotion) {
      firePortalStreak();
      hubPulse.fireChromaticBurst();
      bgCtrl.flyThroughToNode(nodeId, launch);
    } else {
      launch();
    }
  };

  // Capture-phase WebGL context recovery so transient GPU/driver loss restores WebGL2 instead of sticking on plain_text
  let contextRecoverTimer: ReturnType<typeof setTimeout> | null = null;
  const onWebglLost = (ev: Event): void => {
    ev.preventDefault();
    rootEl.dataset['renderer'] = 'plain_text';
  };
  const onWebglRestored = (): void => {
    if (contextRecoverTimer !== null) clearTimeout(contextRecoverTimer);
    contextRecoverTimer = setTimeout(() => {
      contextRecoverTimer = null;
      if (prefs.rendererPref !== 'plain_text') {
        bgCtrl?.setPreference(prefs.rendererPref);
        syncPrefsToDom();
        updateBackdrop();
      }
    }, 180);
  };
  bgStage.addEventListener('webglcontextlost', onWebglLost, true);
  bgStage.addEventListener('webglcontextrestored', onWebglRestored, true);

  // Initialize living 3-plane WebGL2/Canvas2D engine at full aperture (wake mask drives real-time reveal)
  try {
    bgCtrl = new EyeFallbackController(bgStage, {
      graph: DEFAULT_EYE_TOPOLOGY,
      paused: prefs.reducedMotion,
      preference: prefs.rendererPref,
      initialAperture: 1,
      onModeChange: () => syncPrefsToDom(),
      onParallaxUpdate: (px, py) => {
        rootEl.style.setProperty('--eye-parallax-x', px.toFixed(3));
        rootEl.style.setProperty('--eye-parallax-y', py.toFixed(3));
        const pupil = reticleSvg.querySelector('.m2-reticle-pupil');
        if (pupil) {
          pupil.setAttribute('cx', (24 + px * 2.4).toFixed(2));
          pupil.setAttribute('cy', (17 + py * 1.4).toFixed(2));
        }
        if (!prefs.reducedMotion && currentRoute() === 'hub' && bgCtrl?.mode !== 'plain_text') {
          hubPulseHost.style.transform = `translate3d(${(px * 15).toFixed(2)}px, ${(py * 11).toFixed(2)}px, 0)`;
          nodesLayer.style.transform = `translate3d(${(px * 8.5).toFixed(2)}px, ${(py * 5.5).toFixed(2)}px, 0)`;
        }
      },
      onProjectedNodes: (nodes, width, height) => {
        hubPulse.updateProjected(nodes, width, height);
        voidNodesCtrl.updateProjected(
          nodes,
          bgCtrl?.currentState.hoveredNodeId ?? bgCtrl?.currentState.activeNodeId ?? null,
        );
      },
      onNodeSelect: (nodeId) => openFromHubNode(nodeId),
    });
    rootEl.dataset['renderer'] = bgCtrl.mode;
  } catch {
    bgCtrl = null;
    rootEl.dataset['renderer'] = 'plain_text';
  }

  const runColdBootWake = (): void => {
    if (bootOpened) return;
    bootOpened = true;
    bgCtrl?.setApertureTarget(1);
    apertureCtrl.play(prefs.reducedMotion, () => {
      bgCtrl?.fireSynapticWave('hub');
      if (!prefs.reducedMotion) {
        hubPulse.fireChromaticBurst();
        voidNodesCtrl.playBootSettle('hub');
      }
    });
  };

  const openExitRitual = (): void => {
    exitDialogEl?.remove();
    try {
      session?.saveSnapshot();
    } catch {
      // Keep exit ritual available even on empty ledger.
    }
    const dlg = document.createElement('dialog');
    dlg.className = 'm2-sheet m2-exit-dialog';
    dlg.setAttribute('closedby', 'any');
    dlg.setAttribute('aria-label', label('Save & Exit'));
    dlg.addEventListener('click', (ev) => {
      if (ev.target === dlg) dlg.close();
    });
    dlg.addEventListener('close', () => {
      dlg.remove();
      if (exitDialogEl === dlg) exitDialogEl = null;
    });

    const handle = document.createElement('div');
    handle.className = 'm2-sheet-handle';
    handle.setAttribute('aria-hidden', 'true');

    const eyesWrap = document.createElement('div');
    eyesWrap.className = 'm2-exit-eyes';
    eyesWrap.setAttribute('aria-hidden', 'true');
    eyesWrap.innerHTML =
      '<svg viewBox="0 0 120 44" width="120" height="44" fill="none">' +
      '<path d="M6 22 Q30 7 54 22 Q30 37 6 22 Z" stroke="#f2efe9" stroke-width="1.4" stroke-linejoin="round"/>' +
      '<circle cx="30" cy="22" r="5" fill="#e5a94c"/>' +
      '<circle cx="30" cy="22" r="8.2" stroke="rgba(229,169,76,0.45)" stroke-width="1"/>' +
      '<path d="M66 22 Q90 7 114 22 Q90 37 66 22 Z" stroke="#f2efe9" stroke-width="1.4" stroke-linejoin="round"/>' +
      '<circle cx="90" cy="22" r="5" fill="#3ae6ff"/>' +
      '<circle cx="90" cy="22" r="8.2" stroke="rgba(58,230,255,0.45)" stroke-width="1"/>' +
      '</svg>';

    const titleEl = document.createElement('h2');
    titleEl.className = 'm2-sheet-title';
    titleEl.textContent = label('Save & Exit');

    const line1 = document.createElement('p');
    line1.className = 'm2-exit-line';
    line1.textContent = LIFECYCLE_COPY.save_exit_line_1;
    const line2 = document.createElement('p');
    line2.className = 'm2-muted';
    line2.textContent = LIFECYCLE_COPY.save_exit_line_2;

    const btnRow = document.createElement('div');
    btnRow.className = 'm2-btn-row';
    const stayBtn = document.createElement('button');
    stayBtn.type = 'button';
    stayBtn.className = 'm2-btn';
    stayBtn.textContent = 'Stay';
    stayBtn.addEventListener('click', () => dlg.close());

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'm2-btn m2-btn-primary';
    closeBtn.textContent = 'Close app';
    closeBtn.addEventListener('click', () => {
      dlg.close();
      if (bridge.isNative) {
        void bridge.signalExitAllowed();
      } else {
        toastCtrl.show('Checkpoint saved locally.', {
          reducedMotion: prefs.reducedMotion,
          liveFallbackEl: liveFallback,
        });
      }
    });
    btnRow.append(stayBtn, closeBtn);
    dlg.append(handle, eyesWrap, titleEl, line1, line2, btnRow);
    rootEl.appendChild(dlg);
    exitDialogEl = dlg;
    if (typeof dlg.showModal === 'function') dlg.showModal();
    else dlg.setAttribute('open', '');
  };

  const mountRoute = (direction: 'push' | 'pop' | 'tab'): void => {
    if (!session) {
      pendingRoute = true;
      return;
    }
    const route = currentRoute();
    if (route === 'hub') {
      clearViewHost();
      bgCtrl?.resetPortalCamera();
      syncNavUi();
      updateBackdrop();
      return;
    }

    activeView?.dispose?.();
    activeView = null;

    const ctx: M2ViewContext = {
      session,
      bridge,
      prefs,
      turns,
      streaming,
      workbenchActive,
      label,
      openOnboarding,
      openExitRitual,
      getActiveModelLabel,
      recenterMotion: () => recenterAll(),
      setPrefs(patch) {
        Object.assign(prefs, patch);
        savePrefs();
        syncPrefsToDom();
        syncNavUi();
        if (patch.rendererPref) bgCtrl?.setPreference(patch.rendererPref);
        updateBackdrop();
      },
      pushRoute(next) {
        if (next === 'hub') {
          goHome();
          return;
        }
        if (currentRoute() === next) return;
        stack.push(next);
        mountRoute('push');
      },
      selectTab(tab) {
        if (currentRoute() === tab) return;
        stack.length = 0;
        stack.push('hub');
        stack.push(tab);
        mountRoute('tab');
      },
      goHome,
      popRoute,
      openPalette,
      toast(msg, opts) {
        toastCtrl.show(msg, {
          ...opts,
          reducedMotion: prefs.reducedMotion,
          liveFallbackEl: liveFallback,
        });
      },
      toggleWorkbench() {
        workbenchActive = !workbenchActive;
        turns.length = 0;
        if (workbenchActive && session) {
          applyPreviewFixture(session);
          turns.push(...PREVIEW_TURNS);
          fireWireBurst('hub');
          ctx.toast('Preview scene loaded (0 tokens).');
        } else {
          if (session) {
            session.baseMap = createBaseMap({
              schema_version: '1.0.0',
              base_map_id: 'bmap_empty_app',
              project_id: session.projectId,
              version: 1,
              title: 'Empty Ledger',
              created_at: '2026-12-30T00:00:00.000Z',
              nodes: {},
            });
            session.currentReport = createCurrentReport(session.baseMap);
            session.currentTurn = 0;
          }
          ctx.toast('Returned to empty ledger.');
        }
        syncHubReadouts();
        updateBackdrop();
        if (currentRoute() !== 'hub') mountRoute('tab');
      },
      updateBackdrop,
      fireWireBurst,
      dispatchPrompt(text) {
        if (!session) return;
        turns.push({
          id: `in_${Date.now()}`,
          meta: `Turn ${session.currentTurn + 1}`,
          speaker: 'Player',
          body: text,
          kind: 'input',
        });
        fireWireBurst('hub');

        const useLiteRt = session.useBuiltInLiteRt && bridge.isNative;
        if (!useLiteRt && (!session.lastProbe || session.lastProbe.status !== 'hired')) {
          turns.push({
            id: `sys_${Date.now()}`,
            meta: label('No model probed'),
            speaker: label('Ledger'),
            body: `No verified model endpoint connected. Open ${label('Settings')} → ${label('Models and seals')} to load an on-device file or probe an endpoint.`,
            kind: 'system',
          });
          mountRoute('tab');
          return;
        }

        streaming = true;
        updateBackdrop();
        bgCtrl?.setStreamState({ loading: true, errorMode: false });
        setBlackout(true, true);
        if (prefs.keepScreenOn) void bridge.setKeepScreenOn(true);
        mountRoute('tab');
        let acc = '';

        const handleState = (ev: { phase: string; detail?: string }): void => {
          const waiting = ev.phase === 'connecting' || ev.phase === 'prefill';
          setBlackout(waiting, waiting);
          bgCtrl?.setStreamState({
            loading: waiting,
            thinking: ev.phase === 'thinking',
            errorMode: ev.phase === 'error',
          });
          activeView?.updateStream?.(ev.phase, acc, ev.detail ?? ev.phase);
        };
        const handleDelta = (delta: string): void => {
          if (blackoutActive) setBlackout(false);
          acc += delta;
          activeView?.updateStream?.('streaming', acc, 'Streaming');
        };
        const handleDone = (res: { ok: boolean; text: string; error_code?: string | null; error_message?: string | null }): void => {
          streaming = false;
          setBlackout(false);
          bgCtrl?.setStreamState({ loading: false, thinking: false, errorMode: !res.ok });
          updateBackdrop();
          if (res.ok && res.text.trim()) {
            turns.push({
              id: `narr_${Date.now()}`,
              meta: `Turn ${session!.currentTurn}`,
              body: res.text,
              kind: 'narration',
              accent: true,
            });
          } else if (!res.ok) {
            const voice = mapErrorForVoice(
              res.error_code,
              res.error_message ?? 'Generation ended with an error.',
              prefs.observerLexicon,
            );
            turns.push({
              id: `err_${Date.now()}`,
              meta: voice.title,
              speaker: label('Ledger'),
              body: voice.summary,
              kind: 'system',
            });
          }
          if (currentRoute() === 'stage') mountRoute('tab');
        };

        if (useLiteRt) {
          void session
            .runLiteRtLocalTurn({
              promptText: text,
              enableThinking: session.localEngineThinking,
              onState: handleState,
              onVisibleDelta: handleDelta,
            })
            .then(handleDone);
          return;
        }

        const probe = session.lastProbe!;
        const model = session.selectedModelId?.trim() || probe.models[0] || 'local-model';
        const url =
          probe.runtime === 'ollama'
            ? `${probe.base_url}/api/chat`
            : `${probe.base_url}/chat/completions`;
        void session
          .runLiveStreamTurn({
            url,
            runtime: probe.runtime,
            model,
            promptText: text,
            onState: handleState,
            onVisibleDelta: handleDelta,
          })
          .then(handleDone);
      },
      abortStream() {
        if (session?.cancelActiveStream()) {
          streaming = false;
          setBlackout(false);
          bgCtrl?.setStreamState({ loading: false, thinking: false });
          updateBackdrop();
          toastCtrl.show('Generation stopped.', {
            reducedMotion: prefs.reducedMotion,
            liveFallbackEl: liveFallback,
          });
          if (currentRoute() === 'stage') mountRoute('tab');
        }
      },
      async runDryRun(text) {
        if (!session) return;
        fireWireBurst('replay');
        const dry = await session.runDryRunTurn(text);
        const chars = JSON.stringify(dry.payload).length;
        turns.push({
          id: `dry_${Date.now()}`,
          meta: 'Dry-run · 0 tokens',
          speaker: label('Ledger'),
          body: `Dry-run checked (${chars} chars payload). Zero tokens spent.`,
          kind: 'system',
        });
        if (currentRoute() === 'stage') mountRoute('tab');
      },
      appendSystemTurn(meta, body) {
        turns.push({ id: `sys_${Date.now()}`, meta, speaker: label('Ledger'), body, kind: 'system' });
        if (currentRoute() === 'stage') mountRoute('tab');
      },
      refreshHeader() {
        refreshLiteRtStatus();
        syncNavUi();
      },
      getRendererStatus() {
        const mode = bgCtrl?.mode ?? 'plain_text';
        return {
          mode,
          detail: mode === 'webgl2' ? '3D shader active' : mode === 'canvas2d' ? '2D fallback' : 'Graphics paused',
          fpsNote: prefs.reducedMotion ? 'static' : 'adaptive',
        };
      },
      getSyncSummary: () => syncSummary,
      getInstalledPackCount: () => installedPackCount,
    };

    if (route === 'stage') activeView = mountStageView(ctx);
    else if (route === 'worlds') activeView = mountWorldsView(ctx);
    else if (route === 'ledger') activeView = mountLedgerView(ctx, 'checkpoints');
    else if (route === 'cast') activeView = mountLedgerView(ctx, 'cast');
    else if (route === 'models') activeView = mountModelsView(ctx);
    else if (route === 'packs') activeView = mountPacksView(ctx);
    else if (route === 'sync') activeView = mountSyncView(ctx);
    else if (route === 'diagnostics') activeView = mountDiagnosticsView(ctx);
    else if (route === 'terminal') activeView = mountTerminalView(ctx);
    else if (route === 'workshop') activeView = mountWorkshopView(ctx);
    else activeView = mountSettingsView(ctx);

    const nextEl = activeView.element;
    nextEl.dataset['enter'] = prefs.reducedMotion ? 'none' : direction;
    viewHost.innerHTML = '';
    viewHost.appendChild(nextEl);
    syncNavUi();
    updateBackdrop();
    requestAnimationFrame(() => {
      nextEl.dataset['ready'] = 'true';
    });
  };

  const popRoute = (): void => {
    if (blackoutActive) {
      setBlackout(false);
      return;
    }
    if (paletteOpen) {
      closePalette();
      return;
    }
    if (stack.length > 1) {
      stack.pop();
      if (currentRoute() === 'hub') {
        firePortalStreak();
        bgCtrl?.resetPortalCamera();
        bgCtrl?.fireSynapticWave('hub');
      }
      mountRoute('pop');
      return;
    }
    if (currentRoute() !== 'hub') {
      goHome();
    }
  };

  const handleBack = (): boolean => {
    if (blackoutActive) {
      setBlackout(false);
      return true;
    }
    if (paletteOpen) {
      closePalette();
      return true;
    }
    if (stack.length > 1 || currentRoute() !== 'hub') {
      popRoute();
      return true;
    }
    return false;
  };

  // Hub header events
  const onBrandClick = (): void => {
    bridge.haptic('light');
    bgCtrl?.fireSynapticWave('hub');
    if (!prefs.reducedMotion) hubPulse.fireChromaticBurst();
  };
  const onHubCmdClick = (): void => {
    bridge.haptic('selection');
    openPalette();
  };
  const onBlackoutAbort = (): void => {
    bridge.haptic('warning');
    session?.cancelActiveStream();
    streaming = false;
    setBlackout(false);
    bgCtrl?.setStreamState({ loading: false, thinking: false });
    updateBackdrop();
    toastCtrl.show('Generation stopped.', {
      reducedMotion: prefs.reducedMotion,
      liveFallbackEl: liveFallback,
    });
  };
  brandBtn.addEventListener('click', onBrandClick);
  hubCmdBtn.addEventListener('click', onHubCmdClick);
  blackoutAbort.addEventListener('click', onBlackoutAbort);

  // Build floating smoked-glass pill nav rail (sub-surfaces only)
  for (const item of NAV_TABS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'm2-nav-btn';
    btn.dataset['tab'] = item.id;
    btn.setAttribute('aria-label', item.label);
    const icon = createZyloIcon(item.icon, { size: 20 });
    const lbl = document.createElement('span');
    lbl.className = 'm2-nav-label';
    lbl.textContent = item.label;
    btn.append(icon, lbl);
    btn.addEventListener('click', () => {
      bridge.haptic('selection');
      if (currentRoute() === item.id) return;
      stack.length = 0;
      stack.push('hub');
      stack.push(item.id);
      mountRoute('tab');
    });
    nav.appendChild(btn);
  }

  // Command palette
  const closePalette = (): void => {
    paletteOpen = false;
    paletteHost.hidden = true;
    paletteHost.innerHTML = '';
  };

  const openPalette = (): void => {
    if (paletteOpen) {
      closePalette();
      return;
    }
    paletteOpen = true;
    paletteHost.hidden = false;
    paletteHost.innerHTML = '';

    const backdrop = document.createElement('div');
    backdrop.className = 'm2-palette-backdrop';
    backdrop.addEventListener('click', (ev) => {
      if (ev.target === backdrop) closePalette();
    });

    const panel = document.createElement('div');
    panel.className = 'm2-palette';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Command palette');

    const input = document.createElement('input');
    input.type = 'search';
    input.className = 'm2-input';
    input.placeholder = 'Jump to view or action…';
    input.setAttribute('aria-label', 'Filter commands');

    const list = document.createElement('div');
    list.className = 'm2-palette-list';

    const jumpTo = (target: M2RouteId): void => {
      if (target === 'hub') {
        goHome();
        return;
      }
      if (isTab(target) || target === 'cast') {
        stack.length = 0;
        stack.push('hub');
        stack.push(target);
        mountRoute('tab');
      } else {
        stack.push(target);
        mountRoute('push');
      }
    };

    const actions: Array<{ label: string; key?: string; run: () => void }> = [
      { label: 'Hub constellation', key: 'Esc', run: () => jumpTo('hub') },
      { label: label('Stage'), key: '1', run: () => jumpTo('stage') },
      { label: label('Worlds'), key: '2', run: () => jumpTo('worlds') },
      { label: label('Ledger'), key: '3', run: () => jumpTo('ledger') },
      { label: label('Cast'), run: () => jumpTo('cast') },
      { label: label('Settings'), key: '4', run: () => jumpTo('settings') },
      { label: label('Models and seals'), run: () => jumpTo('models') },
      { label: label('Packs'), run: () => jumpTo('packs') },
      { label: label('Sync'), run: () => jumpTo('sync') },
      { label: label('Diagnostics'), run: () => jumpTo('diagnostics') },
      { label: label('Terminal Mode'), run: () => jumpTo('terminal') },
      { label: label('Workshop Bridge'), run: () => jumpTo('workshop') },
      {
        label: workbenchActive ? label('Clear preview scene') : label('Load preview scene'),
        run: () => {
          workbenchActive = !workbenchActive;
          turns.length = 0;
          if (workbenchActive && session) {
            applyPreviewFixture(session);
            turns.push(...PREVIEW_TURNS);
          }
          syncHubReadouts();
          updateBackdrop();
          if (currentRoute() !== 'hub') mountRoute('tab');
        },
      },
      { label: label('Save & Exit'), run: () => openExitRitual() },
    ];

    const renderList = (): void => {
      const q = input.value.trim();
      list.innerHTML = '';
      for (const act of actions) {
        if (q && !scoreFuzzy(q, act.label)) continue;
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'm2-palette-item';
        const lbl = document.createElement('span');
        lbl.textContent = act.label;
        b.appendChild(lbl);
        if (act.key) {
          const k = document.createElement('kbd');
          k.className = 'm2-kbd';
          k.textContent = act.key;
          b.appendChild(k);
        }
        b.addEventListener('click', () => {
          closePalette();
          bridge.haptic('selection');
          act.run();
        });
        list.appendChild(b);
      }
    };
    input.addEventListener('input', renderList);
    renderList();

    panel.append(input, list);
    backdrop.appendChild(panel);
    paletteHost.appendChild(backdrop);
    requestAnimationFrame(() => input.focus());
  };

  // Living 3D parallax + inertial drag/wheel physics + passive gyro tilt
  let gyroX = 0;
  let gyroY = 0;
  let dragX = 0;
  let dragY = 0;
  let velX = 0;
  let velY = 0;
  let dragActive = false;
  let dragPointerId: number | null = null;
  let lastPtrX = 0;
  let lastPtrY = 0;
  let lastPtrTs = 0;
  let inertiaRaf: number | null = null;
  let lastBrandTapMs = 0;

  const applyCombinedParallax = (): void => {
    const tx = Math.max(-1, Math.min(1, gyroX + dragX));
    const ty = Math.max(-1, Math.min(1, gyroY + dragY));
    bgCtrl?.setParallaxTarget(tx, ty);
  };

  const stopInertia = (): void => {
    if (inertiaRaf !== null) {
      cancelAnimationFrame(inertiaRaf);
      inertiaRaf = null;
    }
  };

  const startInertiaCoast = (): void => {
    stopInertia();
    if (prefs.reducedMotion || lifecyclePaused || typeof requestAnimationFrame !== 'function') {
      dragX = 0;
      dragY = 0;
      velX = 0;
      velY = 0;
      applyCombinedParallax();
      return;
    }
    let lastTs = performance.now();
    const tick = (now: number): void => {
      if (dragActive || prefs.reducedMotion || lifecyclePaused) {
        inertiaRaf = null;
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      // Exponential velocity damping + soft spring return toward resting gyro target
      const damping = Math.exp(-5.4 * dt);
      const springK = 3.2;
      velX = (velX - dragX * springK * dt) * damping;
      velY = (velY - dragY * springK * dt) * damping;
      dragX = Math.max(-1, Math.min(1, dragX + velX * dt));
      dragY = Math.max(-1, Math.min(1, dragY + velY * dt));
      applyCombinedParallax();
      if (Math.hypot(dragX, dragY) < 0.004 && Math.hypot(velX, velY) < 0.006) {
        dragX = 0;
        dragY = 0;
        velX = 0;
        velY = 0;
        applyCombinedParallax();
        inertiaRaf = null;
        return;
      }
      inertiaRaf = requestAnimationFrame(tick);
    };
    inertiaRaf = requestAnimationFrame(tick);
  };

  recenterAll = (): void => {
    gyroX = 0;
    gyroY = 0;
    dragX = 0;
    dragY = 0;
    velX = 0;
    velY = 0;
    stopInertia();
    applyCombinedParallax();
    void bridge.recenterMotion().then((ok) => {
      if (ok) {
        toastCtrl.show('Tilt center recalibrated.', {
          reducedMotion: prefs.reducedMotion,
          liveFallbackEl: liveFallback,
        });
      }
    });
  };

  const onHubPointerDown = (ev: PointerEvent): void => {
    if (currentRoute() !== 'hub' || prefs.reducedMotion || lifecyclePaused) return;
    const tgt = ev.target as HTMLElement | null;
    if (tgt?.closest('button, a, input, textarea, [role="dialog"], .m2-onboarding-host')) return;
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    stopInertia();
    dragActive = true;
    dragPointerId = ev.pointerId;
    lastPtrX = ev.clientX;
    lastPtrY = ev.clientY;
    lastPtrTs = performance.now();
    velX = 0;
    velY = 0;
    try {
      rootEl.setPointerCapture(ev.pointerId);
    } catch {
      // Capture unsupported on synthetic events.
    }
  };

  const onPointerMove = (ev: PointerEvent): void => {
    if (prefs.reducedMotion || lifecyclePaused) return;
    const w = rootEl.clientWidth || 390;
    const h = rootEl.clientHeight || 844;
    rootEl.style.setProperty('--mx', `${((ev.clientX / w) * 100).toFixed(1)}%`);
    rootEl.style.setProperty('--my', `${((ev.clientY / h) * 100).toFixed(1)}%`);
    if (dragActive && ev.pointerId === dragPointerId) {
      const now = performance.now();
      const dt = Math.max(0.004, (now - lastPtrTs) / 1000);
      const dxNorm = ((ev.clientX - lastPtrX) / (w * 0.42));
      const dyNorm = ((ev.clientY - lastPtrY) / (h * 0.42));
      dragX = Math.max(-1, Math.min(1, dragX + dxNorm));
      dragY = Math.max(-1, Math.min(1, dragY + dyNorm));
      velX = velX * 0.35 + (dxNorm / dt) * 0.65;
      velY = velY * 0.35 + (dyNorm / dt) * 0.65;
      lastPtrX = ev.clientX;
      lastPtrY = ev.clientY;
      lastPtrTs = now;
      applyCombinedParallax();
      return;
    }
    if (ev.pointerType === 'mouse' && currentRoute() === 'hub') {
      dragX = Math.max(-0.65, Math.min(0.65, ((ev.clientX / w) * 2 - 1) * 0.65));
      dragY = Math.max(-0.65, Math.min(0.65, ((ev.clientY / h) * 2 - 1) * 0.65));
      applyCombinedParallax();
    }
  };

  const onHubPointerUp = (ev: PointerEvent): void => {
    if (!dragActive || ev.pointerId !== dragPointerId) return;
    dragActive = false;
    dragPointerId = null;
    try {
      rootEl.releasePointerCapture(ev.pointerId);
    } catch {
      // Ignore release mismatch.
    }
    startInertiaCoast();
  };

  const onPointerLeave = (): void => {
    if (!dragActive) startInertiaCoast();
  };

  const onHubWheel = (ev: WheelEvent): void => {
    if (currentRoute() !== 'hub' || prefs.reducedMotion || lifecyclePaused) return;
    ev.preventDefault();
    const scale = 0.0022;
    dragX = Math.max(-1, Math.min(1, dragX + ev.deltaX * scale));
    dragY = Math.max(-1, Math.min(1, dragY + ev.deltaY * scale));
    velX += ev.deltaX * 0.006;
    velY += ev.deltaY * 0.006;
    applyCombinedParallax();
    startInertiaCoast();
  };

  const onBrandDoubleTap = (): void => {
    const now = performance.now();
    if (now - lastBrandTapMs < 320) {
      recenterAll();
    }
    lastBrandTapMs = now;
  };
  brandBtn.addEventListener('pointerup', onBrandDoubleTap, { passive: true });

  let nativeTiltActive = false;
  let lastMotionEnabled: boolean | null = null;
  syncMotionSensor = (): void => {
    const readingStage = currentRoute() === 'stage' && turns.length > 0;
    const shouldSense = !prefs.reducedMotion && !lifecyclePaused && !readingStage;
    if (shouldSense !== lastMotionEnabled) {
      lastMotionEnabled = shouldSense;
      void bridge.setMotionTiltEnabled(shouldSense);
    }
  };
  const onDeviceOrientation = (ev: DeviceOrientationEvent): void => {
    if (nativeTiltActive || prefs.reducedMotion || lifecyclePaused || ev.gamma === null || ev.beta === null) return;
    if (currentRoute() === 'stage' && turns.length > 0) return;
    gyroX = Math.max(-1, Math.min(1, ev.gamma / 22));
    gyroY = Math.max(-1, Math.min(1, (ev.beta - 42) / 22));
    applyCombinedParallax();
  };
  rootEl.addEventListener('pointerdown', onHubPointerDown, { passive: true });
  rootEl.addEventListener('pointermove', onPointerMove, { passive: true });
  rootEl.addEventListener('pointerup', onHubPointerUp, { passive: true });
  rootEl.addEventListener('pointercancel', onHubPointerUp, { passive: true });
  rootEl.addEventListener('pointerleave', onPointerLeave, { passive: true });
  rootEl.addEventListener('wheel', onHubWheel, { passive: false });
  const detachMotionTilt = bridge.onMotionTilt((tilt) => {
    nativeTiltActive = true;
    if (prefs.reducedMotion || lifecyclePaused || (currentRoute() === 'stage' && turns.length > 0)) return;
    gyroX = tilt.gx;
    gyroY = tilt.gy;
    applyCombinedParallax();
    rootEl.style.setProperty('--eye-tilt-x', tilt.gx.toFixed(3));
    rootEl.style.setProperty('--eye-tilt-y', tilt.gy.toFixed(3));
  });
  const canGyro =
    typeof globalThis.DeviceOrientationEvent !== 'undefined' &&
    typeof (globalThis.DeviceOrientationEvent as unknown as { requestPermission?: unknown }).requestPermission !==
      'function';
  if (canGyro) {
    globalThis.addEventListener?.('deviceorientation', onDeviceOrientation, { passive: true });
  }

  // Native insets, lifecycle & back hooks (+ foreground SSE replay + Observer thermal notice)
  let lastThermalNotified: string | null = null;
  const detachNative = bindNativeInsetsAndLifecycle(rootEl, bridge, (payload) => {
    const wasPaused = lifecyclePaused;
    lifecyclePaused = payload.state !== 'foreground';
    if (lifecyclePaused) {
      void bridge.ttsStop();
      stopInertia();
    } else if (wasPaused) {
      void session?.replayActiveNativeStream();
    }
    if (
      (payload.thermal === 'serious' || payload.thermal === 'critical') &&
      payload.thermal !== lastThermalNotified
    ) {
      lastThermalNotified = payload.thermal;
      const msg =
        payload.thermal === 'critical'
          ? 'Device temperature critical. Lowering graphics load.'
          : 'Device running warm. Adaptive pacing active.';
      toastCtrl.show(msg, {
        reducedMotion: prefs.reducedMotion,
        liveFallbackEl: liveFallback,
      });
      void bridge.postObserverNotification('Zylo thermal notice', msg);
    } else if (payload.thermal === 'nominal') {
      lastThermalNotified = null;
    }
    syncPrefsToDom();
    updateBackdrop();
    syncMotionSensor();
  });
  const detachBack = bridge.onBackPressed(handleBack);
  syncMotionSensor();

  // Left-edge swipe-back gesture matching native Android predictive back feel
  const detachEdgeSwipe = attachEdgeSwipeBack(rootEl, {
    canPop: () => stack.length > 1 || currentRoute() !== 'hub',
    isReducedMotion: () => prefs.reducedMotion,
    onProgress(_ratio, dx) {
      if (activeView?.element) {
        activeView.element.style.transition = 'none';
        activeView.element.style.transform = `translate3d(${dx}px, 0, 0)`;
      }
    },
    onCommit() {
      if (activeView?.element) {
        activeView.element.style.transition = '';
        activeView.element.style.transform = '';
      }
      bridge.haptic('selection');
      popRoute();
    },
    onCancel() {
      if (activeView?.element) {
        activeView.element.style.transition = 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)';
        activeView.element.style.transform = 'translate3d(0, 0, 0)';
      }
    },
  });

  // Keyboard shortcuts (desktop / hardware keyboard)
  const onKeyDown = (ev: KeyboardEvent): void => {
    apertureCtrl.skip();
    const tag = (ev.target as HTMLElement | null)?.tagName;
    const typing = tag === 'INPUT' || tag === 'TEXTAREA';
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k') {
      ev.preventDefault();
      openPalette();
      return;
    }
    if (ev.key === 'Escape') {
      if (handleBack()) ev.preventDefault();
      return;
    }
    if (typing) return;
    if (ev.key === '/') {
      ev.preventDefault();
      openPalette();
      return;
    }
    if (currentRoute() === 'hub' && ev.key >= '1' && ev.key <= '6') {
      const node = DEFAULT_EYE_TOPOLOGY.nodes[Number(ev.key) - 1];
      if (node) openFromHubNode(node.id);
      return;
    }
    if (ev.key === '1') {
      stack.length = 0;
      stack.push('hub', 'stage');
      mountRoute('tab');
    } else if (ev.key === '2') {
      stack.length = 0;
      stack.push('hub', 'worlds');
      mountRoute('tab');
    } else if (ev.key === '3') {
      stack.length = 0;
      stack.push('hub', 'ledger');
      mountRoute('tab');
    } else if (ev.key === '4') {
      stack.length = 0;
      stack.push('hub', 'settings');
      mountRoute('tab');
    }
  };
  window.addEventListener('keydown', onKeyDown);

  // Stagger non-critical startup IPC slightly past first paint to keep cold boot silky.
  staggerTimer = setTimeout(() => {
    staggerTimer = null;
    void bridge.packsList().then((rows) => {
      installedPackCount = rows.filter((r) => r.installed).length;
      syncHubReadouts();
    });
    void bridge.syncStatus().then((st) => {
      syncSummary = st.connected ? 'GitHub' : 'Local';
      syncHubReadouts();
    });
    refreshLiteRtStatus();
  }, 180);

  // Boot cleanly onto onboarding (first launch) or the living filament Hub (Empty App default)
  syncPrefsToDom();
  syncNavUi();
  updateBackdrop();
  if (!prefs.onboardingDone) {
    openOnboarding();
  } else {
    runColdBootWake();
  }

  if (session) {
    syncHubReadouts();
    if (pendingRoute) mountRoute('tab');
  } else {
    const pcmStore = new TauriPcmStore(bridge);
    void EyeSession.create({
      projectId: 'proj_local_eye',
      pcm: pcmStore,
      nativeBridge: bridge,
    }).then((created: EyeSession) => {
      session = created;
      syncHubReadouts();
      if (pendingRoute) mountRoute('tab');
    });
  }

  return () => {
    if (portalTimer !== null) clearTimeout(portalTimer);
    if (staggerTimer !== null) clearTimeout(staggerTimer);
    if (contextRecoverTimer !== null) clearTimeout(contextRecoverTimer);
    exitDialogEl?.remove();
    exitDialogEl = null;
    stopInertia();
    disposeOnboarding?.();
    bgStage.removeEventListener('webglcontextlost', onWebglLost, true);
    bgStage.removeEventListener('webglcontextrestored', onWebglRestored, true);
    window.removeEventListener('keydown', onKeyDown);
    rootEl.removeEventListener('pointerdown', onHubPointerDown);
    rootEl.removeEventListener('pointermove', onPointerMove);
    rootEl.removeEventListener('pointerup', onHubPointerUp);
    rootEl.removeEventListener('pointercancel', onHubPointerUp);
    rootEl.removeEventListener('pointerleave', onPointerLeave);
    rootEl.removeEventListener('wheel', onHubWheel);
    brandBtn.removeEventListener('pointerup', onBrandDoubleTap);
    if (canGyro) globalThis.removeEventListener?.('deviceorientation', onDeviceOrientation);
    brandBtn.removeEventListener('click', onBrandClick);
    hubCmdBtn.removeEventListener('click', onHubCmdClick);
    blackoutAbort.removeEventListener('click', onBlackoutAbort);
    detachEdgeSwipe();
    detachBack();
    detachMotionTilt();
    detachNative();
    activeView?.dispose?.();
    toastCtrl.dispose();
    hubPulse.dispose();
    voidNodesCtrl.dispose();
    apertureCtrl.dispose();
    bgCtrl?.dispose();
  };
}
