/**
 * Phase 1.5 v5 Top-level Eye application shell:
 * Boot Closed Eye -> spring eyelid morph -> Locked Knotted-Void Hub (`~90%` presence)
 * -> wire-driven directional motion-blur portal (`280-340ms`) -> Liquid Glass Sheet (`~50%` presence)
 * or Active Roleplay Turn Surface (`~10%` presence + optional blurred Scene Background)
 * + Blackout Loading Pulse (UI opacity 0 while dual out-of-focus white knots breathe around cyan pinpoint).
 */
import { createBaseMap, resolveRulesetManifest, appendOverlayEntry, createCurrentReport } from 'zylo-core';
import { attachVisualViewportInset, probeEyeHardware } from '../adapters/hardware.js';
import { EyeSession, type EyeSurfaceId } from '../adapters/engine-session.js';
import { attachEyeGestures, attachNavigationBack, pushSurfaceState } from '../gestures/gestures.js';
import {
  animateSpringEntrance,
  attachMagneticHover,
  runViewTransition,
  triggerHaptic,
} from '../gestures/springs.js';
import { EyeApertureController, EyeSvgController } from '../graphics/eye-svg.js';
import { EyeFallbackController } from '../graphics/fallback-controller.js';
import {
  DEFAULT_EYE_TOPOLOGY,
  getChamberForNodeId,
  type EyeChamberId,
} from '../graphics/topology.js';
import { showUndoToast } from './feedback.js';
import {
  mountCommandPalette,
  mountVoidNodeLayer,
  nextFontScale,
  showObserverToast,
  type CommandPaletteAction,
  type VoidNodeLayerController,
} from './hub.js';
import { initLiquidGlassRefraction } from './liquid-glass.js';
import { mountLifecycleView, type LifecyclePanelController, type LifecycleTabId } from './lifecycle.js';
import { getMediaState, getSceneBackground } from './media-slots.js';
import { LIFECYCLE_COPY, WORKSHOP_BRIDGE_QUIP_POOL } from './observer-copy-b.js';
import { OBSERVER_CORE_LINES } from './observer-copy.js';
import { mountOnboardingView } from './onboarding.js';
import { mountPlayView, type ChronicleEntryInput, type PlayViewController } from './play.js';
import { applyBlueNoiseDither } from './text-format.js';
import { buildBlackoutKnotsMarkup } from './vines.js';

const WORKBENCH_CHRONICLE_ENTRIES: readonly ChronicleEntryInput[] = Object.freeze([
  {
    meta: 'WORKBENCH // 00 // ZERO TOKENS',
    body: 'Preview ledger loaded locally. No model request was dispatched and zero tokens were spent.',
    kind: 'system',
  },
  {
    meta: 'TURN 13',
    speaker: 'Kai',
    body: 'I place the unsealed cipher key beside her terminal and wait for the glass shutter to clear.',
    kind: 'input',
  },
  {
    meta: 'TURN 14',
    speaker: 'Lyra Vance',
    body: 'She sets the slate down without looking up. Outside the curved glass, the relay ring drifts across the meridian in complete silence.',
    kind: 'narration',
    accent: true,
  },
]);

function applyWorkbenchFixture(session: EyeSession): void {
  const baseMap = createBaseMap({
    schema_version: '1.0.0',
    base_map_id: 'bmap_workbench_preview',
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
    entry_id: 'ov_wb_01',
    entry_kind: 'override',
    category: 'personal',
    link: { kind: 'base_map_node', node_id: 'sector_alpha' },
    episode_id: 'ep_wb_01',
    target_path: 'locations.sector_alpha.status',
    canonical_key: 'locations.sector_alpha.status',
    operation: 'set',
    previous_value: 'nominal',
    new_value: 'drift_logged',
    canon_basis: 'player_divergence',
    epistemic_status: 'confirmed_fact',
    turn: 14,
    timestamp: '2026-12-30T00:01:00.000Z',
    relevance_reason: 'workbench preview',
  });
  const manifest = resolveRulesetManifest('sandbox', {
    blind_mode: {
      enabled: true,
      title: 'Sealed Index',
      blurb: 'Progressive disclosure preview.',
      warning_gates: [
        { gate_id: 'wb_g1', step_index: 1, title: 'Context Integrity', warning: 'Template parity verified.' },
        { gate_id: 'wb_g2', step_index: 2, title: 'Fallback Quantization', warning: 'Slight prose drift above 24K.' },
      ],
      reveal_rules: [
        {
          reveal_id: 'wb_rev_1',
          trigger_kind: 'milestone',
          trigger_ref: 'relay_checked',
          label: 'Relay Telemetry Note',
          summary: 'Conduit seal verified under preview fixture.',
        },
      ],
    },
  });
  session.baseMap = baseMap;
  session.currentReport = report;
  session.setManifest(manifest);
  session.currentTurn = 14;
  session.upsertCharacter({
    character_id: 'lyra_vance',
    name: 'Lyra Vance',
    voice: 'Measured, concise, factual.',
    knowledge_known: ['sector_alpha', 'relay_bay'],
    knowledge_unknown: [],
    imperfection_rules: [],
  });
  session.setActiveCharacters(['lyra_vance']);
  session.storeBundle.replay.load([
    {
      schema_version: '1.0.0',
      event_id: 'evt_wb_1',
      session_id: 'sess_wb',
      project_id: session.projectId,
      episode_id: 'ep_wb_01',
      sequence: 1,
      turn: 14,
      timestamp: '2026-12-30T00:00:00.000Z',
      source: { layer: 'writer' },
      type: 'narration',
      payload: { text: 'Sector Alpha telemetry stabilized. Zero tokens spent.', perspective: 'second' },
    },
  ]);
  if (session.snapshots.length === 0) session.saveSnapshot();
}

export function mountEyeApp(rootEl: HTMLElement): () => void {
  const detachVv = attachVisualViewportInset(rootEl);
  const hw = probeEyeHardware();

  const emblemEl = rootEl.querySelector<HTMLElement>('#eye-emblem');
  const viewportEl = rootEl.querySelector<HTMLElement>('#eye-viewport');
  const sceneBackdrop = rootEl.querySelector<HTMLElement>('#eye-scene-backdrop');
  const sceneBackdropImg = rootEl.querySelector<HTMLImageElement>('#eye-scene-backdrop-img');
  const apertureLayer = rootEl.querySelector<HTMLElement>('#eye-aperture-layer');
  const portalStreak = rootEl.querySelector<HTMLElement>('#eye-portal-streak');
  const blackoutEl = rootEl.querySelector<HTMLElement>('#eye-blackout-pulse');
  const blackoutKnots = rootEl.querySelector<HTMLElement>('#eye-blackout-knots');
  const blackoutAbort = rootEl.querySelector<HTMLButtonElement>('#eye-blackout-abort');
  const nodesLayer = rootEl.querySelector<HTMLElement>('#eye-nodes-layer');
  const statusEl = rootEl.querySelector<HTMLElement>('#eye-status-line');
  const toastRail = rootEl.querySelector<HTMLElement>('#eye-toast-rail');
  const overlaySlot = rootEl.querySelector<HTMLElement>('#eye-overlay-slot');
  const paletteSlot = rootEl.querySelector<HTMLElement>('#eye-palette-slot');
  const homeTrigger = rootEl.querySelector<HTMLButtonElement>('#eye-home-trigger');
  const cmdTrigger = rootEl.querySelector<HTMLButtonElement>('#eye-cmd-trigger');

  if (blackoutKnots) {
    blackoutKnots.innerHTML = buildBlackoutKnotsMarkup();
  }

  const queryParams =
    typeof globalThis.location !== 'undefined' ? new URLSearchParams(globalThis.location.search) : null;
  const startWorkbench = queryParams?.get('workbench') === '1';

  let session: EyeSession | null = null;
  let activeSurface: EyeSurfaceId = 'onboarding';
  let activeChamber: EyeChamberId = 'play';
  let activeWorldId = 'bmap_empty_harness';
  let activeWorldTitle: string | undefined;
  let reducedMotion = hw.reduced_motion;
  let workbenchActive = startWorkbench;
  let disposed = false;
  let streamingActive = false;
  let blackoutActive = false;
  let blackoutTimer: number | null = null;
  let unmountSurface: (() => void) | null = null;
  let unmountPalette: (() => void) | null = null;
  let playCtrl: PlayViewController | null = null;
  let lifecycleCtrl: LifecyclePanelController | null = null;
  let voidNodesCtrl: VoidNodeLayerController | null = null;
  let controller: EyeFallbackController | null = null;
  let apertureCtrl: EyeApertureController | null = null;

  const PREF_KEY = 'zylo.eye.p16_prefs.v1';
  const loadPrefs = (): { playSerif: boolean; inkLuminance: number; audioCues: boolean } => {
    try {
      const raw = globalThis.localStorage?.getItem(PREF_KEY);
      if (!raw) return { playSerif: false, inkLuminance: 90, audioCues: false };
      const parsed = JSON.parse(raw) as Partial<{ playSerif: boolean; inkLuminance: number; audioCues: boolean }>;
      const lum = Number(parsed.inkLuminance);
      return {
        playSerif: Boolean(parsed.playSerif),
        inkLuminance: Number.isFinite(lum) ? Math.max(72, Math.min(100, Math.round(lum))) : 90,
        audioCues: Boolean(parsed.audioCues),
      };
    } catch {
      return { playSerif: false, inkLuminance: 90, audioCues: false };
    }
  };
  const prefs = loadPrefs();
  const savePrefs = (): void => {
    try {
      globalThis.localStorage?.setItem(PREF_KEY, JSON.stringify(prefs));
    } catch {
      // Ignore storage quota / privacy blocks.
    }
  };

  applyBlueNoiseDither(rootEl);
  rootEl.dataset['playSerif'] = prefs.playSerif ? 'true' : 'false';
  rootEl.style.setProperty('--eye-ink-lum', `${prefs.inkLuminance}%`);
  const glassHandle = initLiquidGlassRefraction(rootEl);
  const wakeLockSupported =
    typeof globalThis.navigator !== 'undefined' &&
    Boolean((globalThis.navigator as Navigator & { wakeLock?: unknown }).wakeLock);

  const eyeSvg = emblemEl
    ? new EyeSvgController(emblemEl, {
        state: reducedMotion ? 'paused' : 'idle',
        reducedMotion,
        compact: true,
      })
    : null;

  if (apertureLayer) {
    apertureCtrl = new EyeApertureController(apertureLayer, 0);
  }

  const syncSceneBackdrop = (): void => {
    if (!sceneBackdrop || !sceneBackdropImg) return;
    if (activeSurface !== 'play') {
      sceneBackdrop.hidden = true;
      return;
    }
    const bgUrl = getSceneBackground(activeWorldId) ?? getSceneBackground('default');
    if (bgUrl) {
      sceneBackdropImg.src = bgUrl;
      sceneBackdrop.hidden = false;
    } else {
      sceneBackdrop.hidden = true;
    }
  };

  const setBlackoutPulse = (active: boolean, opts?: { allowAbort?: boolean; autoCloseMs?: number }): void => {
    if (blackoutTimer !== null) {
      globalThis.clearTimeout(blackoutTimer);
      blackoutTimer = null;
    }
    blackoutActive = active;
    rootEl.dataset['blackout'] = active ? 'true' : 'false';
    if (blackoutEl) blackoutEl.hidden = !active;
    if (blackoutAbort) blackoutAbort.hidden = !(active && opts?.allowAbort);
    if (active && opts?.autoCloseMs) {
      blackoutTimer = globalThis.setTimeout(() => {
        setBlackoutPulse(false);
      }, opts.autoCloseMs);
    }
  };

  const firePortalStreak = (): void => {
    if (!portalStreak || reducedMotion) return;
    portalStreak.classList.remove('is-active');
    void portalStreak.offsetWidth;
    portalStreak.classList.add('is-active');
    globalThis.setTimeout(() => portalStreak.classList.remove('is-active'), 330);
  };

  const syncRootAttrs = (): void => {
    rootEl.dataset['surface'] = activeSurface;
    rootEl.dataset['chamber'] = activeChamber;
    rootEl.dataset['reducedMotion'] = reducedMotion ? 'true' : 'false';
    rootEl.dataset['playSerif'] = prefs.playSerif ? 'true' : 'false';
    rootEl.style.setProperty('--eye-ink-lum', `${prefs.inkLuminance}%`);
    if (controller) {
      rootEl.dataset['renderer'] = controller.mode;
      rootEl.dataset['lowPower'] = controller.currentState.lowPower ? 'true' : 'false';
      rootEl.dataset['apertureOpen'] = (controller.currentState.apertureOpen ?? 0) >= 0.85 ? 'true' : 'false';
    }
    eyeSvg?.update({
      state: controller?.currentState.errorMode
        ? 'error'
        : reducedMotion
          ? 'paused'
          : activeSurface === 'onboarding'
            ? 'blink'
            : activeSurface === 'play' || activeSurface === 'lifecycle'
              ? 'tracking'
              : 'idle',
      reducedMotion,
    });
    playCtrl?.setDockState({
      hasSnapshots: (session?.snapshots.length ?? 0) > 0,
      pureHarness: session?.pureHarness ?? true,
    });
    syncSceneBackdrop();
  };

  const setStatus = (line: string, toast = false): void => {
    if (statusEl) statusEl.textContent = line;
    if (toast) showObserverToast(toastRail, line);
  };

  const clearOverlay = (): void => {
    unmountSurface?.();
    unmountSurface = null;
    playCtrl?.dispose();
    playCtrl = null;
    lifecycleCtrl?.dispose();
    lifecycleCtrl = null;
    if (overlaySlot) overlaySlot.innerHTML = '';
  };

  const closePalette = (): void => {
    unmountPalette?.();
    unmountPalette = null;
  };

  const updateGpuThrottle = (): void => {
    if (!controller) return;
    // Presence contract: ~90% Hub, ~50% behind translucent sheets, ~10% in PLAY.
    const shouldThrottle = activeSurface === 'play' || streamingActive;
    const presence =
      activeSurface === 'play'
        ? 0.1
        : activeSurface === 'lifecycle'
          ? 0.5
          : 0.9;
    controller.setPresenceOpacity(presence);
    controller.setLowPower(shouldThrottle);
    syncRootAttrs();
  };

  const openSaveExitRitual = (): void => {
    if (!overlaySlot) return;
    clearOverlay();
    if (session) session.saveSnapshot();
    const wrap = document.createElement('section');
    wrap.className = 'eye-exit-ritual';
    wrap.setAttribute('aria-label', 'Save and exit confirmation');
    const seam = document.createElement('span');
    seam.className = 'eye-exit-seam';
    seam.setAttribute('aria-hidden', 'true');
    const msg = document.createElement('p');
    msg.className = 'eye-exit-copy';
    msg.textContent = `${LIFECYCLE_COPY.save_exit_line_1} ${LIFECYCLE_COPY.save_exit_line_2}`;
    const resumeBtn = document.createElement('button');
    resumeBtn.type = 'button';
    resumeBtn.className = 'eye-btn liquid-glass';
    resumeBtn.textContent = 'Resume';
    resumeBtn.addEventListener('click', () => {
      triggerHaptic('blink');
      blinkHome();
    });
    wrap.append(seam, msg, resumeBtn);
    overlaySlot.appendChild(wrap);
    const anim = animateSpringEntrance(wrap, { fromY: 8, fromScale: 0.99, durationMs: 320 });
    unmountSurface = () => {
      anim.cancel();
      wrap.remove();
    };
    activeSurface = 'lifecycle';
    updateGpuThrottle();
    controller?.setPresenceOpacity(0.18);
  };

  const openPlaySurface = (
    worldId?: string,
    worldTitle?: string,
    morphOpts?: { readonly sourceEl?: HTMLElement; readonly heroName?: string },
  ): void => {
    if (!overlaySlot || !session) return;
    if (worldId) activeWorldId = worldId;
    else activeWorldId = session.baseMap.base_map_id;
    activeWorldTitle = worldTitle;
    activeSurface = 'play';
    activeChamber = 'play';
    pushSurfaceState('play');
    clearOverlay();
    updateGpuThrottle();

    const activeChar =
      session.characterRegistry.characters.find((c) => session!.activeCharacterIds.includes(c.character_id)) ??
      session.characterRegistry.characters[0];

    playCtrl = mountPlayView(overlaySlot, {
      worldId: activeWorldId,
      episodeLabel: `EPISODE ${String(Math.max(1, session.currentTurn || 1)).padStart(2, '0')}`,
      characterTitle: activeChar?.name ?? activeWorldTitle ?? getMediaState().characterName,
      isReducedMotion: () => reducedMotion,
      onSceneBgChanged: () => syncSceneBackdrop(),
      onWireBurst: (originId) => controller?.fireSignalBurst(originId ?? 'hub'),
      onUndoNotify: (msg, onUndo) => {
        showUndoToast(toastRail, msg, { onUndo, reducedMotion });
      },
      onBranchTurn: () => {
        try {
          const id = `fork_${session!.forks.length + 1}`;
          session!.createWhatIfFork(id, session!.currentTurn);
          setStatus(`Fork ${id} created. Parent preserved.`, true);
        } catch (err) {
          setStatus(err instanceof Error ? err.message : String(err), true);
        }
      },
      onDispatch: (promptText) => {
        if (!session?.lastProbe || session.lastProbe.status !== 'hired') {
          playCtrl?.appendEntry({
            meta: 'OBSERVER // UNPROBED',
            body: 'Endpoint unprobed. Open MODELS and probe before dispatch.',
            kind: 'system',
          });
          setStatus('Endpoint unprobed.', true);
          return;
        }
        const model = session.lastProbe.models[0] ?? 'local';
        const url =
          session.lastProbe.runtime === 'ollama'
            ? `${session.lastProbe.base_url}/api/chat`
            : `${session.lastProbe.base_url}/chat/completions`;
        void (async () => {
          streamingActive = true;
          updateGpuThrottle();
          controller?.setStreamState({ loading: true, errorMode: false });
          setBlackoutPulse(true, { allowAbort: true });
          const res = await session!.runLiveStreamTurn({
            url,
            runtime: session!.lastProbe!.runtime,
            model,
            promptText,
            onState: (ev) => {
              playCtrl?.setStreamState(ev);
              const waiting = ev.phase === 'connecting' || ev.phase === 'prefill';
              setBlackoutPulse(waiting, { allowAbort: waiting });
              controller?.setStreamState({
                loading: waiting,
                thinking: ev.phase === 'thinking',
                errorMode: ev.phase === 'error',
              });
            },
            onVisibleDelta: (delta) => {
              if (blackoutActive) setBlackoutPulse(false);
              playCtrl?.appendLogLine(delta);
            },
          });
          streamingActive = false;
          setBlackoutPulse(false);
          controller?.setStreamState({ loading: false, thinking: false, errorMode: !res.ok });
          updateGpuThrottle();
          if (!res.ok) {
            setStatus(res.error_message ?? 'Stream ended with error.', true);
          } else {
            playCtrl?.setLogText(res.text);
            setStatus(OBSERVER_CORE_LINES.stream_complete, true);
          }
        })();
      },
      onAbort: () => {
        if (session?.cancelActiveStream()) {
          streamingActive = false;
          setBlackoutPulse(false);
          updateGpuThrottle();
          setStatus(OBSERVER_CORE_LINES.stream_aborted, true);
        }
      },
      onDryRun: (promptText) => {
        if (!session) return;
        void (async () => {
          const dry = await session!.runDryRunTurn(promptText);
          playCtrl?.setDryRunResult(dry);
          setStatus('Dry-run complete. Zero tokens spent.', true);
        })();
      },
      onReplayStep: () => {
        if (!session) return;
        const step = session.stepReplay();
        if (step.event) {
          playCtrl?.appendLogLine(`[replay ${step.index + 1}/${step.total} tokens=0] ${step.event.type}`);
        } else {
          playCtrl?.appendLogLine('[replay] End of stream (tokens=0).');
        }
      },
      onReplayReset: () => {
        session?.resetReplay();
        playCtrl?.appendEntry({
          meta: 'REPLAY // RESET',
          body: 'Replay cursor reset to 0. Zero tokens spent.',
          kind: 'system',
        });
      },
      onSave: () => {
        if (!session) return;
        const snap = session.saveSnapshot();
        setStatus(`${LIFECYCLE_COPY.save_exit_line_1} (${snap.snapshot_id})`, true);
        syncRootAttrs();
      },
      onRollback: () => {
        if (!session || session.snapshots.length === 0) return;
        const last = session.snapshots[session.snapshots.length - 1]!;
        session.rollbackToSnapshot(last.snapshot_id);
        setStatus(`Rolled back to ${last.snapshot_id}.`, true);
        syncRootAttrs();
      },
      onOpenModel: () => enterNodePortal('bridge'),
      onCloseEpisode: () => {
        if (!session) return;
        try {
          const closed = session.closeEpisode();
          setStatus(`Episode closed (${closed.packet.episode_id}, verified=${closed.verified}).`, true);
        } catch (err) {
          setStatus(err instanceof Error ? err.message : String(err), true);
        }
        syncRootAttrs();
      },
      onTogglePureHarness: () => {
        if (!session) return;
        session.pureHarness = !session.pureHarness;
        setStatus(
          session.pureHarness
            ? OBSERVER_CORE_LINES.pure_harness_ready
            : WORKSHOP_BRIDGE_QUIP_POOL[0] ?? OBSERVER_CORE_LINES.workshop_bridge_ready,
          true,
        );
        syncRootAttrs();
      },
      onBlinkHome: () => blinkHome(),
    });

    if (workbenchActive) {
      playCtrl.setEntries(WORKBENCH_CHRONICLE_ENTRIES);
    }
    playCtrl.setDockState({
      hasSnapshots: session.snapshots.length > 0,
      pureHarness: session.pureHarness,
    });
    void session.getDualProjectionSummary().then((summary) => playCtrl?.setProjectionBadge(summary));
    syncRootAttrs();

    const destHeader = overlaySlot.querySelector<HTMLElement>('.eye-play-header');
    if (destHeader && morphOpts?.heroName && !reducedMotion) {
      destHeader.style.viewTransitionName = morphOpts.heroName;
    }
    void morphOpts?.sourceEl;
  };

  const openChamber = (chamber: Exclude<EyeChamberId, 'play'>, initialTab?: LifecycleTabId): void => {
    if (!overlaySlot || !session) return;
    activeSurface = 'lifecycle';
    activeChamber = chamber;
    pushSurfaceState(`chamber:${chamber}`);
    clearOverlay();
    updateGpuThrottle();

    lifecycleCtrl = mountLifecycleView(
      overlaySlot,
      session,
      {
        onStateChanged: (line) => setStatus(line, true),
        onProviderTierChanged: () => syncRootAttrs(),
        onBlinkHome: () => blinkHome(),
        onOpenCommandPalette: () => toggleCommandPalette(),
        onOpenPlayWorld: (wid, title, sourceEl) => {
          if (sourceEl && !reducedMotion) {
            sourceEl.style.viewTransitionName = 'eye-card-hero';
          }
          void runViewTransition(() => {
            if (sourceEl) sourceEl.style.viewTransitionName = '';
            openPlaySurface(wid, title, {
              ...(sourceEl ? { sourceEl } : {}),
              heroName: 'eye-card-hero',
            });
          }, reducedMotion).finally(() => {
            if (sourceEl) sourceEl.style.viewTransitionName = '';
            const destHeader = overlaySlot?.querySelector<HTMLElement>('.eye-play-header');
            if (destHeader) destHeader.style.viewTransitionName = '';
            const destTitle = overlaySlot?.querySelector<HTMLElement>('.eye-play-title');
            if (destTitle) {
              destTitle.tabIndex = -1;
              destTitle.focus({ preventScroll: true });
            }
          });
        },
        onSceneBgChanged: () => syncSceneBackdrop(),
        onPreviewBlackout: () => setBlackoutPulse(true, { allowAbort: false, autoCloseMs: 2200 }),
        onOpenSaveExitRitual: () => openSaveExitRitual(),
        onWireBurst: (originId) => controller?.fireSignalBurst(originId ?? 'hub'),
        onTogglePlaySerif: () => {
          prefs.playSerif = !prefs.playSerif;
          savePrefs();
          setStatus(`Serif prose: ${prefs.playSerif ? 'on' : 'off'}.`, true);
          syncRootAttrs();
        },
        onSetInkLuminance: (lum) => {
          prefs.inkLuminance = Math.max(72, Math.min(100, Math.round(lum)));
          savePrefs();
          rootEl.style.setProperty('--eye-ink-lum', `${prefs.inkLuminance}%`);
        },
        onToggleAudioCues: () => {
          prefs.audioCues = !prefs.audioCues;
          savePrefs();
          setStatus(`Audio cues: ${prefs.audioCues ? 'on' : 'off'}.`, true);
        },
        isReducedMotion: () => reducedMotion,
        onTogglePlainText: () => {
          if (!controller) return;
          controller.setPreference(controller.currentPreference === 'plain_text' ? 'auto' : 'plain_text');
          setStatus(`Renderer preference: ${controller.currentPreference}.`, true);
          syncRootAttrs();
        },
        onCycleFontScale: () => {
          if (!session) return;
          session.fontScale = nextFontScale(session.fontScale);
          rootEl.style.setProperty('--eye-font-scale', String(session.fontScale));
          setStatus(`Text scale: ${Math.round(session.fontScale * 100)}%.`, true);
          syncRootAttrs();
        },
        onToggleReducedMotion: () => {
          reducedMotion = !reducedMotion;
          controller?.setPaused(reducedMotion);
          setStatus(`Reduced motion: ${reducedMotion ? 'on' : 'off'}.`, true);
          syncRootAttrs();
        },
        onTogglePureHarness: () => {
          if (!session) return;
          session.pureHarness = !session.pureHarness;
          setStatus(
            session.pureHarness
              ? OBSERVER_CORE_LINES.pure_harness_ready
              : WORKSHOP_BRIDGE_QUIP_POOL[0] ?? OBSERVER_CORE_LINES.workshop_bridge_ready,
            true,
          );
          syncRootAttrs();
        },
        onToggleWorkbench: () => {
          workbenchActive = !workbenchActive;
          if (workbenchActive && session) {
            applyWorkbenchFixture(session);
            setStatus('Workbench fixture active. Zero tokens spent.', true);
          } else {
            setStatus('Workbench cleared.', true);
          }
          lifecycleCtrl?.refresh();
          syncRootAttrs();
        },
        onSaveSnapshot: () => {
          if (!session) return;
          const snap = session.saveSnapshot();
          controller?.fireSignalBurst('replay');
          setStatus(`${LIFECYCLE_COPY.save_exit_line_1} (${snap.snapshot_id})`, true);
          syncRootAttrs();
        },
        onRollbackSnapshot: () => {
          if (!session || session.snapshots.length === 0) return;
          const last = session.snapshots[session.snapshots.length - 1]!;
          session.rollbackToSnapshot(last.snapshot_id);
          setStatus(`Rolled back to ${last.snapshot_id}.`, true);
          syncRootAttrs();
        },
        onCloseEpisode: () => {
          if (!session) return;
          try {
            const closed = session.closeEpisode();
            setStatus(`Episode closed (${closed.packet.episode_id}, verified=${closed.verified}).`, true);
          } catch (err) {
            setStatus(err instanceof Error ? err.message : String(err), true);
          }
          syncRootAttrs();
        },
      },
      {
        chamber,
        ...(initialTab ? { initialTab } : {}),
        getRuntimeMeta: () => ({
          rendererMode: controller?.mode ?? 'plain_text',
          rendererPref: controller?.currentPreference ?? 'auto',
          fontScale: session?.fontScale ?? 1,
          reducedMotion,
          pureHarness: session?.pureHarness ?? true,
          workbenchActive,
          avgFrameMs: controller?.frameStats.avgFrameMs ?? 0,
          avgRafMs: controller?.frameStats.avgRafMs ?? 0,
          framesRendered: controller?.frameStats.frames ?? 0,
          dprScale: controller?.frameStats.dprScale ?? 1,
          batterySave: controller?.frameStats.batterySave ?? false,
          refractionTier: glassHandle.tier,
          wakeLockSupported,
          playSerif: prefs.playSerif,
          inkLuminance: prefs.inkLuminance,
          audioCues: prefs.audioCues,
          vectorBackend: session?.storeBundle.vector_backend ?? 'memory',
          fallbackErrors: controller?.fallbackDiagnostics.errors ?? [],
          contextLostReason: controller?.fallbackDiagnostics.contextLostReason ?? null,
        }),
      },
    );
    syncRootAttrs();
  };

  const BOOT_KEY = 'zylo.eye.booted.v1';
  let bootPlayedMemory = false;
  const hasPlayedBoot = (): boolean => {
    if (bootPlayedMemory) return true;
    try {
      return Boolean(globalThis.sessionStorage?.getItem(BOOT_KEY));
    } catch {
      return false;
    }
  };
  const markBootPlayed = (): void => {
    bootPlayedMemory = true;
    try {
      globalThis.sessionStorage?.setItem(BOOT_KEY, '1');
    } catch {
      // Ignore storage blocks.
    }
  };
  const runOnceBootChoreography = (): void => {
    if (hasPlayedBoot()) return;
    markBootPlayed();
    if (reducedMotion) return;
    // B4: eye-open -> field breathes in -> capsules stagger-settle (<= 140ms cap).
    controller?.fireSynapticWave('hub');
    voidNodesCtrl?.playBootSettle('hub');
  };

  const blinkHome = (): void => {
    closePalette();
    setBlackoutPulse(false);
    if (activeSurface === 'onboarding') return;
    triggerHaptic('blink');
    firePortalStreak();
    controller?.resetPortalCamera();
    controller?.setApertureTarget(1);
    void runViewTransition(() => {
      activeSurface = 'hub';
      clearOverlay();
      updateGpuThrottle();
      syncRootAttrs();
      controller?.fireSynapticWave('hub');
      setStatus(OBSERVER_CORE_LINES.status_watching);
    }, reducedMotion);
  };

  const enterNodePortal = (nodeId: string): void => {
    closePalette();
    if (!session) return;
    const chamber = getChamberForNodeId(nodeId);
    activeChamber = chamber;
    const mountTarget = (): void => {
      const capsuleEl = activeSurface === 'hub' ? voidNodesCtrl?.getCapsuleElement(nodeId) ?? null : null;
      if (capsuleEl && !reducedMotion) {
        capsuleEl.style.viewTransitionName = 'eye-portal-hero';
      }
      void runViewTransition(() => {
        if (capsuleEl) capsuleEl.style.viewTransitionName = '';
        if (chamber === 'play') openPlaySurface(undefined, undefined, { heroName: 'eye-portal-hero' });
        else {
          openChamber(chamber);
          const destHeader = overlaySlot?.querySelector<HTMLElement>('.eye-chamber-header');
          if (destHeader && !reducedMotion) {
            destHeader.style.viewTransitionName = 'eye-portal-hero';
          }
        }
      }, reducedMotion).finally(() => {
        if (capsuleEl) capsuleEl.style.viewTransitionName = '';
        const destEl = overlaySlot?.querySelector<HTMLElement>('.eye-chamber-header, .eye-play-header');
        if (destEl) destEl.style.viewTransitionName = '';
        const heading = overlaySlot?.querySelector<HTMLElement>('.eye-panel-title, .eye-play-title');
        if (heading) {
          heading.tabIndex = -1;
          heading.focus({ preventScroll: true });
        }
      });
    };

    if (activeSurface === 'hub' && controller && controller.mode !== 'plain_text' && !reducedMotion) {
      firePortalStreak();
      setStatus(`Entering ${chamber.toUpperCase()}.`);
      controller.flyThroughToNode(nodeId, mountTarget);
    } else {
      mountTarget();
    }
  };

  const openOnboarding = (): void => {
    if (!overlaySlot || !session) return;
    activeSurface = 'onboarding';
    clearOverlay();
    controller?.setPresenceOpacity(0.9);
    controller?.setLowPower(false);
    controller?.setApertureTarget(0);
    apertureCtrl?.setOpen(0);
    unmountSurface = mountOnboardingView(overlaySlot, session.pureHarness, {
      onHighlightNode: (nodeId) => controller?.setStreamState({ activeNodeId: nodeId }),
      onPreviewAperture: (amt) => controller?.setApertureTarget(amt),
      onComplete: (res) => {
        if (!session) return;
        session.pureHarness = res.pureHarness;
        setStatus(
          res.pureHarness
            ? OBSERVER_CORE_LINES.pure_harness_ready
            : WORKSHOP_BRIDGE_QUIP_POOL[0] ?? OBSERVER_CORE_LINES.workshop_bridge_ready,
          false,
        );
        activeSurface = 'hub';
        clearOverlay();
        updateGpuThrottle();
        controller?.setApertureTarget(1);
        runOnceBootChoreography();
      },
    });
    syncRootAttrs();
  };

  const toggleCommandPalette = (): void => {
    if (!paletteSlot || !session) return;
    if (unmountPalette) {
      closePalette();
      return;
    }
    const actions: CommandPaletteAction[] = [
      { id: 'hub', label: 'Blink Home // Neural Hub', shortcut: 'ESC', run: () => blinkHome() },
      { id: 'play', label: 'Enter PLAY Chronicle', shortcut: '1', run: () => enterNodePortal('hub') },
      { id: 'worlds', label: 'Open WORLDS Gallery', shortcut: '2', run: () => enterNodePortal('worlds') },
      { id: 'characters', label: 'Open CHARACTERS Cast', shortcut: '3', run: () => enterNodePortal('characters') },
      { id: 'models', label: 'Open MODELS Endpoint', shortcut: '4', run: () => enterNodePortal('bridge') },
      { id: 'memory', label: 'Open MEMORY Snapshots', shortcut: '5', run: () => enterNodePortal('replay') },
      { id: 'settings', label: 'Open SETTINGS Controls', shortcut: '6', run: () => enterNodePortal('settings') },
      {
        id: 'blackout',
        label: 'Preview Blackout Loading Pulse',
        run: () => setBlackoutPulse(true, { allowAbort: false, autoCloseMs: 2200 }),
      },
      {
        id: 'exit_ritual',
        label: 'Save & Exit Ritual',
        run: () => openSaveExitRitual(),
      },
      {
        id: 'workbench',
        label: workbenchActive ? 'Workbench Preview: Active (Clear)' : 'Load Workbench Preview (0 Tokens)',
        run: () => {
          if (!session) return;
          workbenchActive = !workbenchActive;
          if (workbenchActive) {
            applyWorkbenchFixture(session);
            setStatus('Workbench fixture loaded. Zero tokens spent.', true);
          } else {
            const emptyMap = createBaseMap({
              schema_version: '1.0.0',
              base_map_id: 'bmap_empty_harness',
              project_id: session.projectId,
              version: 1,
              title: 'Empty Ledger',
              created_at: new Date().toISOString(),
              nodes: {},
            });
            session.baseMap = emptyMap;
            session.currentReport = createCurrentReport(emptyMap);
            session.currentTurn = 0;
            session.activeCharacterIds = [];
            session.snapshots = [];
            session.storeBundle.replay.load([]);
            activeWorldId = 'bmap_empty_harness';
            activeWorldTitle = undefined;
            setStatus('Workbench cleared.', true);
          }
          if (activeSurface === 'play') openPlaySurface();
          else if (activeSurface === 'lifecycle' && activeChamber !== 'play') openChamber(activeChamber);
        },
      },
      {
        id: 'plain_text',
        label: `Renderer: ${controller?.currentPreference === 'plain_text' ? 'Restore 3D' : 'Plain Text'}`,
        run: () => {
          if (!controller) return;
          controller.setPreference(controller.currentPreference === 'plain_text' ? 'auto' : 'plain_text');
          syncRootAttrs();
        },
      },
      {
        id: 'motion',
        label: `Reduced Motion: ${reducedMotion ? 'Off' : 'On'}`,
        run: () => {
          reducedMotion = !reducedMotion;
          controller?.setPaused(reducedMotion);
          syncRootAttrs();
        },
      },
      {
        id: 'scale',
        label: `Cycle Text Scale (${Math.round(session.fontScale * 100)}%)`,
        run: () => {
          if (!session) return;
          session.fontScale = nextFontScale(session.fontScale);
          rootEl.style.setProperty('--eye-font-scale', String(session.fontScale));
          syncRootAttrs();
        },
      },
    ];
    unmountPalette = mountCommandPalette(paletteSlot, actions, closePalette);
  };

  if (nodesLayer) {
    voidNodesCtrl = mountVoidNodeLayer(nodesLayer, DEFAULT_EYE_TOPOLOGY, {
      onSelect: (nodeId) => enterNodePortal(nodeId),
      onHover: (nodeId) => controller?.setHoveredNode(nodeId),
      onWireBurst: (originId) => controller?.fireSignalBurst(originId ?? 'hub'),
      isReducedMotion: () => reducedMotion,
    });
  }

  if (viewportEl) {
    controller = new EyeFallbackController(viewportEl, {
      graph: DEFAULT_EYE_TOPOLOGY,
      paused: reducedMotion,
      initialAperture: 0,
      onModeChange: () => syncRootAttrs(),
      onApertureUpdate: (amt) => {
        apertureCtrl?.setOpen(amt);
        rootEl.dataset['apertureOpen'] = amt >= 0.85 ? 'true' : 'false';
      },
      onParallaxUpdate: (px, py) => {
        rootEl.style.setProperty('--eye-parallax-x', px.toFixed(3));
        rootEl.style.setProperty('--eye-parallax-y', py.toFixed(3));
      },
      onProjectedNodes: (nodes) => {
        voidNodesCtrl?.updateProjected(
          nodes,
          controller?.currentState.hoveredNodeId ?? controller?.currentState.activeNodeId ?? null,
        );
      },
      onNodeSelect: (nodeId) => enterNodePortal(nodeId),
    });
  }

  const detachGestures = attachEyeGestures(rootEl, {
    onParallax: (nx, ny) => controller?.setParallaxTarget(nx, ny),
    onSwipe: (dir) => {
      if ((dir === 'down' || dir === 'right') && (activeSurface === 'lifecycle' || activeSurface === 'play')) {
        blinkHome();
      }
    },
    onPinch: (kind) => {
      if (kind === 'in' && activeSurface !== 'onboarding') {
        blinkHome();
      }
    },
    onBlink: () => {
      if (blackoutActive) setBlackoutPulse(false);
      else if (unmountPalette) closePalette();
      else if (activeSurface !== 'hub' && activeSurface !== 'onboarding') blinkHome();
    },
    onCommandPalette: () => toggleCommandPalette(),
    onNodeShortcut: (idx) => {
      const node = DEFAULT_EYE_TOPOLOGY.nodes[idx];
      if (node && activeSurface !== 'onboarding') enterNodePortal(node.id);
    },
    onToggleMotion: () => {
      reducedMotion = !reducedMotion;
      controller?.setPaused(reducedMotion);
      setStatus(reducedMotion ? 'Motion paused.' : 'Motion active.', true);
      syncRootAttrs();
    },
  });

  const detachNavBack = attachNavigationBack(() => {
    if (blackoutActive) {
      setBlackoutPulse(false);
      return true;
    }
    if (unmountPalette) {
      closePalette();
      return true;
    }
    if (activeSurface === 'play' || activeSurface === 'lifecycle') {
      blinkHome();
      return true;
    }
    return false;
  });

  const detachCmdMag = cmdTrigger
    ? attachMagneticHover(cmdTrigger, {
        maxOffsetPx: 6,
        isReducedMotion: () => reducedMotion,
      })
    : () => {};

  const onHomeClick = (): void => {
    triggerHaptic('tap');
    if (activeSurface !== 'onboarding') blinkHome();
  };
  const onCmdClick = (): void => {
    triggerHaptic('tap');
    toggleCommandPalette();
  };
  const onBlackoutAbort = (): void => {
    triggerHaptic('tap');
    session?.cancelActiveStream();
    streamingActive = false;
    setBlackoutPulse(false);
    updateGpuThrottle();
    setStatus(OBSERVER_CORE_LINES.stream_aborted, true);
  };
  homeTrigger?.addEventListener('click', onHomeClick);
  cmdTrigger?.addEventListener('click', onCmdClick);
  blackoutAbort?.addEventListener('click', onBlackoutAbort);

  const preferredVec = hw.indexeddb ? 'indexeddb' : hw.opfs ? 'opfs' : 'memory';
  void EyeSession.create({ preferredVectorBackend: preferredVec }).then((created) => {
    if (disposed) {
      void created.dispose();
      return;
    }
    session = created;
    rootEl.style.setProperty('--eye-font-scale', String(session.fontScale));
    if (startWorkbench) {
      applyWorkbenchFixture(session);
      activeSurface = 'hub';
      controller?.setApertureTarget(1);
      apertureCtrl?.setOpen(1);
      updateGpuThrottle();
      runOnceBootChoreography();
      setStatus('Workbench active. Zero tokens spent.');
    } else {
      openOnboarding();
    }
  });

  return () => {
    disposed = true;
    if (blackoutTimer !== null) globalThis.clearTimeout(blackoutTimer);
    closePalette();
    detachCmdMag();
    homeTrigger?.removeEventListener('click', onHomeClick);
    cmdTrigger?.removeEventListener('click', onCmdClick);
    blackoutAbort?.removeEventListener('click', onBlackoutAbort);
    detachNavBack();
    detachGestures();
    clearOverlay();
    glassHandle.dispose();
    voidNodesCtrl?.dispose();
    apertureCtrl?.dispose();
    controller?.dispose();
    eyeSvg?.dispose();
    void session?.dispose();
    detachVv();
  };
}
