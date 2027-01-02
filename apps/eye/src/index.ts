/**
 * Public barrel export for `apps/eye/` ("The Eye" — Phase 1.5 3D Game Diegetic HUD).
 */
export * from './ui/observer-copy.js';
export * from './ui/observer-copy-b.js';
export * from './ui/onboarding.js';
export * from './ui/hub.js';
export * from './ui/play.js';
export * from './ui/lifecycle.js';
export * from './ui/vines.js';
export * from './ui/media-slots.js';
export * from './ui/worlds-gallery.js';
export * from './ui/liquid-glass.js';
export * from './ui/text-format.js';
export * from './ui/feedback.js';
export * from './ui/zylo-icons.js';
export * from './ui/toast.js';
export * from './ui/shell-v2.js';
export * from './ui/lexicon.js';
export * from './ui/app.js';
export * from './native/bridge.js';
export * from './native/insets.js';
export * from './gestures/edge-back.js';
export * from './adapters/store.js';
export * from './adapters/tauri-pcm-store.js';
export * from './adapters/saf-import.js';
export * from './adapters/sse-client.js';
export * from './adapters/hardware.js';
export * from './adapters/renderer-ipc.js';
export * from './adapters/byom-probe.js';
export * from './adapters/engine-session.js';
export * from './gestures/index.js';
export * from './graphics/math3d.js';
export * from './graphics/topology.js';
export * from './graphics/eye-svg.js';
export * from './graphics/webgl2-shaders.js';
export * from './graphics/webgl2-filaments.js';
export * from './graphics/canvas2d-filaments.js';
export * from './graphics/plain-text-view.js';
export * from './graphics/fallback-controller.js';

import { attachVisualViewportInset, probeEyeHardware } from './adapters/hardware.js';
import { EyeSvgController } from './graphics/eye-svg.js';
import { EyeFallbackController } from './graphics/fallback-controller.js';
import { DEFAULT_EYE_TOPOLOGY } from './graphics/topology.js';
import { OBSERVER_CORE_LINES } from './ui/observer-copy.js';

export function mountEyeLaneAPreview(rootEl: HTMLElement): () => void {
  const detachVv = attachVisualViewportInset(rootEl);
  const hw = probeEyeHardware();

  const emblemEl = rootEl.querySelector<HTMLElement>('#eye-emblem');
  const viewportEl = rootEl.querySelector<HTMLElement>('#eye-viewport');
  const statusEl = rootEl.querySelector<HTMLElement>('#eye-status-line');
  const telemetryEl = rootEl.querySelector<HTMLElement>('#eye-telemetry');
  const cycleBtn = rootEl.querySelector<HTMLButtonElement>('#eye-toggle-renderer');
  const motionBtn = rootEl.querySelector<HTMLButtonElement>('#eye-toggle-motion');

  const eyeSvg = emblemEl
    ? new EyeSvgController(emblemEl, {
        state: hw.reduced_motion ? 'paused' : 'idle',
        reducedMotion: hw.reduced_motion,
      })
    : null;

  let controller: EyeFallbackController | null = null;
  const updateHud = (): void => {
    if (!controller) return;
    const st = controller.currentState;
    if (statusEl) statusEl.textContent = st.statusLine || OBSERVER_CORE_LINES.status_watching;
    if (telemetryEl) {
      telemetryEl.textContent = `mode=${controller.mode} | nodes=${DEFAULT_EYE_TOPOLOGY.nodes.length} | active=${st.activeNodeId ?? 'none'} | motion=${st.paused ? 'paused' : 'active'}`;
    }
    if (cycleBtn) {
      cycleBtn.textContent = `Renderer: ${controller.currentPreference}`;
    }
    if (motionBtn) {
      motionBtn.textContent = st.paused ? 'Play' : 'Pause';
    }
    eyeSvg?.update({
      state: st.errorMode ? 'error' : st.paused ? 'paused' : st.activeNodeId ? 'tracking' : 'idle',
      reducedMotion: hw.reduced_motion,
    });
  };

  if (viewportEl) {
    controller = new EyeFallbackController(viewportEl, {
      graph: DEFAULT_EYE_TOPOLOGY,
      paused: hw.reduced_motion,
      onModeChange: () => updateHud(),
      onNodeSelect: () => updateHud(),
    });
  }

  const onCycle = (): void => {
    controller?.cyclePreference();
    updateHud();
  };
  const onMotion = (): void => {
    if (!controller) return;
    controller.setPaused(!controller.currentState.paused);
    updateHud();
  };

  cycleBtn?.addEventListener('click', onCycle);
  motionBtn?.addEventListener('click', onMotion);
  updateHud();

  return () => {
    cycleBtn?.removeEventListener('click', onCycle);
    motionBtn?.removeEventListener('click', onMotion);
    controller?.dispose();
    eyeSvg?.dispose();
    detachVv();
  };
}
