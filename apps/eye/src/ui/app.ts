/**
 * Phase 1.5 Top-level Eye application shell:
 * Boot Closed Eye (almond SVG seam) -> spring eyelid morph -> Open 3D WebGL2 Fluid Hub
 * -> 3D Bezier portal fly-through + staggered cyan synaptic waves -> borderless Tactical Chamber
 * or Cinematic Chronicle Play Surface (with automatic mobile GPU coexistence throttle).
 *
 * Preserves 100% of M1's real engine/bridge/SSE/replay/lifecycle wiring plus a zero-token
 * Workbench toggle (`?workbench=1` or Command Palette / SETTINGS) for visual inspection.
 */
import { createBaseMap, resolveRulesetManifest, appendOverlayEntry, createCurrentReport } from 'zylo-core';
import { attachVisualViewportInset, probeEyeHardware } from '../adapters/hardware.js';
import { EyeSession, type EyeSurfaceId } from '../adapters/engine-session.js';
import { attachEyeGestures } from '../gestures/gestures.js';
import { runViewTransition, triggerHaptic } from '../gestures/springs.js';
import { EyeApertureController, EyeSvgController } from '../graphics/eye-svg.js';
import { EyeFallbackController } from '../graphics/fallback-controller.js';
import {
  DEFAULT_EYE_TOPOLOGY,
  getChamberForNodeId,
  type EyeChamberId,
} from '../graphics/topology.js';
import {
  mountCommandPalette,
  mountVoidNodeLayer,
  nextFontScale,
  showObserverToast,
  type CommandPaletteAction,
  type VoidNodeLayerController,
} from './hub.js';
import { mountLifecycleView, type LifecyclePanelController, type LifecycleTabId } from './lifecycle.js';
import { LIFECYCLE_COPY, WORKSHOP_BRIDGE_QUIP_POOL } from './observer-copy-b.js';
import { OBSERVER_CORE_LINES } from './observer-copy.js';
import { mountOnboardingView } from './onboarding.js';
import { mountPlayView, type ChronicleEntryInput, type PlayViewController } from './play.js';

const WORKBENCH_CHRONICLE_ENTRIES: readonly ChronicleEntryInput[] = Object.freeze([
  {
    meta: 'WORKBENCH // 00 // ZERO TOKENS',
    body: 'Preview ledger loaded locally. No model request was dispatched and zero tokens were spent.',
    kind: 'system',
  },
  {
    meta: 'TURN 01 // SECTOR ALPHA // BASELINE',
    body: 'Concrete arches carry the hum of cooling fans. Rain collects in thin black mirrors along the deck grating while the telemetry needle holds steady on the center line.',
    kind: 'narration',
    accent: true,
  },
  {
    meta: 'INPUT // TURN 02',
    body: 'Inspect the relay conduit and record the pressure drift to the overlay ledger.',
    kind: 'input',
  },
  {
    meta: 'TURN 02 // CANON VERIFIED // LOCAL',
    body: 'Gauge reading drops by three divisions. The base schematic stays untouched; the drift writes cleanly into the active overlay with a matching receipt timestamp.',
    kind: 'narration',
  },
]);

function applyWorkbenchFixture(session: EyeSession): void {
  const baseMap = createBaseMap({
    schema_version: '1.0.0',
    base_map_id: 'bmap_workbench_preview',
    project_id: session.projectId,
    version: 1,
    title: 'Neutral Structural Sector',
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
    turn: 1,
    timestamp: '2026-12-30T00:01:00.000Z',
    relevance_reason: 'workbench preview',
  });
  const manifest = resolveRulesetManifest('sandbox', {
    blind_mode: {
      enabled: true,
      title: 'Sealed Index',
      blurb: 'Progressive disclosure preview.',
      warning_gates: [
        { gate_id: 'wb_g1', step_index: 1, title: 'Acknowledge Structural Index', warning: 'Reveal index metadata.' },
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
  session.currentTurn = 2;
  session.upsertCharacter({
    character_id: 'unit_obs_01',
    name: 'Station Observer',
    voice: 'Measured, concise, factual.',
    knowledge_known: ['sector_alpha', 'relay_bay'],
    knowledge_unknown: [],
    imperfection_rules: [],
  });
  session.setActiveCharacters(['unit_obs_01']);
  session.storeBundle.replay.load([
    {
      schema_version: '1.0.0',
      event_id: 'evt_wb_1',
      session_id: 'sess_wb',
      project_id: session.projectId,
      episode_id: 'ep_wb_01',
      sequence: 1,
      turn: 1,
      timestamp: '2026-12-30T00:00:00.000Z',
      source: { layer: 'writer' },
      type: 'narration',
      payload: { text: 'Sector Alpha telemetry stabilized. Zero tokens spent.', perspective: 'second' },
    },
  ]);
  session.saveSnapshot();
}

export function mountEyeApp(rootEl: HTMLElement): () => void {
  const detachVv = attachVisualViewportInset(rootEl);
  const hw = probeEyeHardware();

  const emblemEl = rootEl.querySelector<HTMLElement>('#eye-emblem');
  const viewportEl = rootEl.querySelector<HTMLElement>('#eye-viewport');
  const apertureLayer = rootEl.querySelector<HTMLElement>('#eye-aperture-layer');
  const nodesLayer = rootEl.querySelector<HTMLElement>('#eye-nodes-layer');
  const statusEl = rootEl.querySelector<HTMLElement>('#eye-status-line');
  const toastRail = rootEl.querySelector<HTMLElement>('#eye-toast-rail');
  const overlaySlot = rootEl.querySelector<HTMLElement>('#eye-overlay-slot');
  const paletteSlot = rootEl.querySelector<HTMLElement>('#eye-palette-slot');
  const homeTrigger = rootEl.querySelector<HTMLButtonElement>('#eye-home-trigger');
  const cmdTrigger = rootEl.querySelector<HTMLButtonElement>('#eye-cmd-trigger');

  const queryParams =
    typeof globalThis.location !== 'undefined' ? new URLSearchParams(globalThis.location.search) : null;
  const startWorkbench = queryParams?.get('workbench') === '1';

  let session: EyeSession | null = null;
  let activeSurface: EyeSurfaceId = 'onboarding';
  let activeChamber: EyeChamberId = 'play';
  let reducedMotion = hw.reduced_motion;
  let workbenchActive = startWorkbench;
  let disposed = false;
  let streamingActive = false;
  let unmountSurface: (() => void) | null = null;
  let unmountPalette: (() => void) | null = null;
  let playCtrl: PlayViewController | null = null;
  let lifecycleCtrl: LifecyclePanelController | null = null;
  let voidNodesCtrl: VoidNodeLayerController | null = null;
  let controller: EyeFallbackController | null = null;
  let apertureCtrl: EyeApertureController | null = null;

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

  const syncRootAttrs = (): void => {
    rootEl.dataset['surface'] = activeSurface;
    rootEl.dataset['chamber'] = activeChamber;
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
    // Automatically throttle WebGL2 during Play reading OR active local LLM streaming.
    const shouldThrottle = activeSurface === 'play' || streamingActive;
    controller.setLowPower(shouldThrottle);
    syncRootAttrs();
  };

  const openPlaySurface = (): void => {
    if (!overlaySlot || !session) return;
    activeSurface = 'play';
    activeChamber = 'play';
    clearOverlay();
    updateGpuThrottle();

    playCtrl = mountPlayView(overlaySlot, {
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
          const res = await session!.runLiveStreamTurn({
            url,
            runtime: session!.lastProbe!.runtime,
            model,
            promptText,
            onState: (ev) => {
              playCtrl?.setStreamState(ev);
              controller?.setStreamState({
                loading: ev.phase === 'connecting' || ev.phase === 'prefill',
                thinking: ev.phase === 'thinking',
                errorMode: ev.phase === 'error',
              });
            },
            onVisibleDelta: (delta) => playCtrl?.appendLogLine(delta),
          });
          streamingActive = false;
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
  };

  const openChamber = (chamber: Exclude<EyeChamberId, 'play'>, initialTab?: LifecycleTabId): void => {
    if (!overlaySlot || !session) return;
    activeSurface = 'lifecycle';
    activeChamber = chamber;
    clearOverlay();
    updateGpuThrottle();

    lifecycleCtrl = mountLifecycleView(
      overlaySlot,
      session,
      {
        onStateChanged: (line) => setStatus(line, true),
        onProviderTierChanged: () => syncRootAttrs(),
        onBlinkHome: () => blinkHome(),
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
          framesRendered: controller?.frameStats.frames ?? 0,
          vectorBackend: session?.storeBundle.vector_backend ?? 'memory',
        }),
      },
    );
    syncRootAttrs();
  };

  const blinkHome = (): void => {
    closePalette();
    if (activeSurface === 'onboarding') {
      return;
    }
    triggerHaptic('blink');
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
      void runViewTransition(() => {
        if (chamber === 'play') openPlaySurface();
        else openChamber(chamber);
      }, reducedMotion);
    };

    if (activeSurface === 'hub' && controller && controller.mode !== 'plain_text' && !reducedMotion) {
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
        syncRootAttrs();
        // Critically damped spring morph parts the almond eyelids to reveal the live 3D neural field.
        controller?.setApertureTarget(1);
        controller?.fireSynapticWave('hub');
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
      { id: 'worlds', label: 'Open WORLDS Ledger', shortcut: '2', run: () => enterNodePortal('worlds') },
      { id: 'characters', label: 'Open CHARACTERS Cast', shortcut: '3', run: () => enterNodePortal('characters') },
      { id: 'models', label: 'Open MODELS Endpoint', shortcut: '4', run: () => enterNodePortal('bridge') },
      { id: 'memory', label: 'Open MEMORY Snapshots', shortcut: '5', run: () => enterNodePortal('replay') },
      { id: 'settings', label: 'Open SETTINGS Controls', shortcut: '6', run: () => enterNodePortal('settings') },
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
      onProjectedNodes: (nodes) => {
        voidNodesCtrl?.updateProjected(nodes, controller?.currentState.hoveredNodeId ?? controller?.currentState.activeNodeId ?? null);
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
      if (unmountPalette) closePalette();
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

  const onHomeClick = (): void => {
    if (activeSurface !== 'onboarding') blinkHome();
  };
  const onCmdClick = (): void => toggleCommandPalette();
  homeTrigger?.addEventListener('click', onHomeClick);
  cmdTrigger?.addEventListener('click', onCmdClick);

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
      setStatus('Workbench active. Zero tokens spent.');
      syncRootAttrs();
    } else {
      openOnboarding();
    }
  });

  return () => {
    disposed = true;
    closePalette();
    homeTrigger?.removeEventListener('click', onHomeClick);
    cmdTrigger?.removeEventListener('click', onCmdClick);
    detachGestures();
    clearOverlay();
    voidNodesCtrl?.dispose();
    apertureCtrl?.dispose();
    controller?.dispose();
    eyeSvg?.dispose();
    void session?.dispose();
    detachVv();
  };
}
