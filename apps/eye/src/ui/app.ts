/**
 * Top-level Eye application shell wiring onboarding -> hub <-> play <-> lifecycle (Lane B).
 * Keeps Lane A `mountEyeLaneAPreview` intact alongside `mountEyeApp`.
 */
import { attachVisualViewportInset, probeEyeHardware } from '../adapters/hardware.js';
import { EyeSession, type EyeSurfaceId } from '../adapters/engine-session.js';
import { EyeSvgController } from '../graphics/eye-svg.js';
import { EyeFallbackController } from '../graphics/fallback-controller.js';
import { DEFAULT_EYE_TOPOLOGY } from '../graphics/topology.js';
import { mountHubBars, nextFontScale, type HubBarController } from './hub.js';
import { mountLifecycleView, type LifecyclePanelController } from './lifecycle.js';
import { LIFECYCLE_COPY, WORKSHOP_BRIDGE_QUIP_POOL } from './observer-copy-b.js';
import { OBSERVER_CORE_LINES } from './observer-copy.js';
import { mountOnboardingView } from './onboarding.js';
import { mountPlayView, type PlayViewController } from './play.js';

export function mountEyeApp(rootEl: HTMLElement): () => void {
  const detachVv = attachVisualViewportInset(rootEl);
  const hw = probeEyeHardware();

  const emblemEl = rootEl.querySelector<HTMLElement>('#eye-emblem');
  const viewportEl = rootEl.querySelector<HTMLElement>('#eye-viewport');
  const statusEl = rootEl.querySelector<HTMLElement>('#eye-status-line');
  const telemetryEl = rootEl.querySelector<HTMLElement>('#eye-telemetry');
  const navSlot = rootEl.querySelector<HTMLElement>('#eye-nav-slot');
  const bottomSlot = rootEl.querySelector<HTMLElement>('#eye-bottom-slot');
  const overlaySlot = rootEl.querySelector<HTMLElement>('#eye-overlay-slot');

  let session: EyeSession | null = null;
  let activeSurface: EyeSurfaceId = 'onboarding';
  let reducedMotion = hw.reduced_motion;
  let disposed = false;
  let unmountSurface: (() => void) | null = null;
  let playCtrl: PlayViewController | null = null;
  let lifecycleCtrl: LifecyclePanelController | null = null;
  let hubBars: HubBarController | null = null;

  const eyeSvg = emblemEl
    ? new EyeSvgController(emblemEl, { state: reducedMotion ? 'paused' : 'idle', reducedMotion })
    : null;

  const setStatus = (line: string): void => {
    if (statusEl) statusEl.textContent = line;
  };

  let controller: EyeFallbackController | null = null;

  const updateTelemetry = (): void => {
    if (!controller) return;
    const st = controller.currentState;
    const modeLabel = session?.pureHarness === false ? 'workshop' : 'pure_harness';
    if (telemetryEl) {
      telemetryEl.textContent = `surface=${activeSurface} | renderer=${controller.mode} | mode=${modeLabel} | scale=${Math.round((session?.fontScale ?? 1) * 100)}%`;
    }
    eyeSvg?.update({
      state: st.errorMode ? 'error' : st.paused ? 'paused' : st.activeNodeId ? 'tracking' : 'idle',
      reducedMotion,
    });
    hubBars?.update({
      pureHarness: session?.pureHarness ?? true,
      activeSurface,
      hasSnapshots: (session?.snapshots.length ?? 0) > 0,
      rendererPref: controller.currentPreference,
      fontScale: session?.fontScale ?? 1,
      reducedMotion,
    });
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

  const switchSurface = (next: EyeSurfaceId): void => {
    if (!overlaySlot || !session) return;
    activeSurface = next;
    clearOverlay();

    if (next === 'onboarding') {
      unmountSurface = mountOnboardingView(overlaySlot, session.pureHarness, {
        onHighlightNode: (nodeId) => controller?.setStreamState({ activeNodeId: nodeId }),
        onComplete: (res) => {
          if (!session) return;
          session.pureHarness = res.pureHarness;
          setStatus(
            res.pureHarness
              ? OBSERVER_CORE_LINES.pure_harness_ready
              : WORKSHOP_BRIDGE_QUIP_POOL[0] ?? OBSERVER_CORE_LINES.workshop_bridge_ready,
          );
          switchSurface('hub');
        },
      });
    } else if (next === 'play') {
      playCtrl = mountPlayView(overlaySlot, {
        onDispatch: (promptText) => {
          if (!session?.lastProbe || session.lastProbe.status !== 'hired') {
            playCtrl?.appendLogLine('Endpoint unprobed. Open Model tab and probe before dispatch.');
            return;
          }
          const model = session.lastProbe.models[0] ?? 'local';
          const url =
            session.lastProbe.runtime === 'ollama'
              ? `${session.lastProbe.base_url}/api/chat`
              : `${session.lastProbe.base_url}/chat/completions`;
          void (async () => {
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
            controller?.setStreamState({ loading: false, thinking: false, errorMode: !res.ok });
            if (!res.ok) {
              setStatus(res.error_message ?? 'Stream ended with error.');
            } else {
              playCtrl?.setLogText(res.text);
              setStatus(OBSERVER_CORE_LINES.stream_complete);
            }
          })();
        },
        onAbort: () => {
          if (session?.cancelActiveStream()) {
            setStatus(OBSERVER_CORE_LINES.stream_aborted);
          }
        },
        onDryRun: (promptText) => {
          if (!session) return;
          void (async () => {
            const dry = await session!.runDryRunTurn(promptText);
            playCtrl?.setDryRunResult(dry);
            setStatus('Dry-run complete. Zero tokens spent.');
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
          playCtrl?.setLogText('Replay cursor reset to 0. Zero tokens spent.');
        },
      });
      void session.getDualProjectionSummary().then((summary) => playCtrl?.setProjectionBadge(summary));
    } else if (next === 'lifecycle') {
      lifecycleCtrl = mountLifecycleView(overlaySlot, session, {
        onStateChanged: (line) => setStatus(line),
        onProviderTierChanged: () => updateTelemetry(),
      });
    }
    updateTelemetry();
  };

  if (viewportEl) {
    controller = new EyeFallbackController(viewportEl, {
      graph: DEFAULT_EYE_TOPOLOGY,
      paused: reducedMotion,
      onModeChange: () => updateTelemetry(),
      onNodeSelect: (nodeId) => {
        if (nodeId === 'bridge') switchSurface('lifecycle');
        else if (nodeId === 'replay') switchSurface('play');
        else updateTelemetry();
      },
    });
  }

  const onKeyDown = (ev: KeyboardEvent): void => {
    if (ev.key === 'Escape' && activeSurface !== 'hub' && activeSurface !== 'onboarding') {
      // Blink exit/refresh verb
      switchSurface('hub');
    }
  };
  globalThis.addEventListener?.('keydown', onKeyDown);

  void EyeSession.create().then((created) => {
    if (disposed) {
      void created.dispose();
      return;
    }
    session = created;
    rootEl.style.setProperty('--eye-font-scale', String(session.fontScale));

    if (navSlot && bottomSlot) {
      hubBars = mountHubBars(navSlot, bottomSlot, {
        onSave: () => {
          if (!session) return;
          const snap = session.saveSnapshot();
          setStatus(`${LIFECYCLE_COPY.save_exit_line_1} ${LIFECYCLE_COPY.save_exit_line_2} (${snap.snapshot_id})`);
          updateTelemetry();
        },
        onRollback: () => {
          if (!session || session.snapshots.length === 0) return;
          const last = session.snapshots[session.snapshots.length - 1]!;
          session.rollbackToSnapshot(last.snapshot_id);
          setStatus(`Rolled back to ${last.snapshot_id}.`);
          lifecycleCtrl?.refresh();
          updateTelemetry();
        },
        onOpenModel: () => switchSurface('lifecycle'),
        onCloseEpisode: () => {
          if (!session) return;
          try {
            const closed = session.closeEpisode();
            setStatus(`Episode closed (${closed.packet.episode_id}, verified=${closed.verified}).`);
          } catch (err) {
            setStatus(err instanceof Error ? err.message : String(err));
          }
          lifecycleCtrl?.refresh();
          updateTelemetry();
        },
        onTogglePureHarness: () => {
          if (!session) return;
          session.pureHarness = !session.pureHarness;
          setStatus(
            session.pureHarness
              ? OBSERVER_CORE_LINES.pure_harness_ready
              : WORKSHOP_BRIDGE_QUIP_POOL[0] ?? OBSERVER_CORE_LINES.workshop_bridge_ready,
          );
          updateTelemetry();
        },
        onNavigate: (s) => switchSurface(s),
        onTogglePlainText: () => {
          if (!controller) return;
          controller.setPreference(controller.currentPreference === 'plain_text' ? 'auto' : 'plain_text');
          updateTelemetry();
        },
        onCycleFontScale: () => {
          if (!session) return;
          session.fontScale = nextFontScale(session.fontScale);
          rootEl.style.setProperty('--eye-font-scale', String(session.fontScale));
          updateTelemetry();
        },
        onToggleReducedMotion: () => {
          reducedMotion = !reducedMotion;
          controller?.setPaused(reducedMotion);
          updateTelemetry();
        },
      });
    }

    switchSurface('onboarding');
  });

  return () => {
    disposed = true;
    globalThis.removeEventListener?.('keydown', onKeyDown);
    clearOverlay();
    hubBars?.dispose();
    controller?.dispose();
    eyeSvg?.dispose();
    void session?.dispose();
    detachVv();
  };
}
