/**
 * M2 OS-Native Stage-First Shell (`apps/eye/src/ui/shell-v2.ts`)
 *
 * Full structural redesign inside `apps/eye/` assuming Tauri v2 Android integration:
 * - Immediate Stage-first launch on `#060709` (no modal sheet pile, no 3-screen quiz gate).
 * - One-thumb 4-destination hairline bottom rail (`Stage · Worlds · Ledger · Settings`),
 *   morphing cleanly into a left studio rail on wide screens (>= 860px).
 * - True push/pop route stack synced to `zylo://back-pressed` AND left-edge swipe-back.
 * - Real `WindowInsetsCompat` + IME inset binding + `onPause`/`onStop` WebGL2/audio throttling.
 * - Single unified top-layer toast queue (zero double-toast overlap).
 * - Desktop keyboard shortcuts (`1–4`, `K` command palette, `Esc` back) strictly gated to fine pointer.
 */
import { appendOverlayEntry, createBaseMap, createCurrentReport, resolveRulesetManifest } from 'zylo-core';
import { EyeSession } from '../adapters/engine-session.js';
import { probeEyeHardware } from '../adapters/hardware.js';
import { attachEdgeSwipeBack } from '../gestures/edge-back.js';
import { EyeFallbackController } from '../graphics/fallback-controller.js';
import { DEFAULT_EYE_TOPOLOGY } from '../graphics/topology.js';
import { createNativeBridge, type NativeBridge } from '../native/bridge.js';
import { bindNativeInsetsAndLifecycle } from '../native/insets.js';
import { getSceneBackground } from './media-slots.js';
import { applyBlueNoiseDither, scoreFuzzy } from './text-format.js';
import { createToastController } from './toast.js';
import { mountDiagnosticsView } from './views/diagnostics.js';
import { mountLedgerView } from './views/ledger.js';
import { mountModelsView } from './views/models.js';
import { mountPacksView } from './views/packs.js';
import { mountSettingsView } from './views/settings.js';
import { mountStageView } from './views/stage.js';
import { mountSyncView } from './views/sync.js';
import { mountWorldsView } from './views/worlds.js';
import type { M2MountedView, M2Prefs, M2RouteId, M2StageTurn, M2TabId, M2ViewContext } from './views/types.js';
import { createZyloIcon, type ZyloIconName } from './zylo-icons.js';

const PREFS_KEY = 'zylo.eye.m2_prefs.v1';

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
        inkLuminance: Number.isFinite(Number(p.inkLuminance)) ? Math.max(72, Math.min(100, Math.round(Number(p.inkLuminance)))) : 93,
        reducedMotion: typeof p.reducedMotion === 'boolean' ? p.reducedMotion : reducedDefault,
        keepScreenOn: Boolean(p.keepScreenOn),
        guidedVoice: Boolean(p.guidedVoice),
        rendererPref: p.rendererPref === 'plain_text' || p.rendererPref === 'canvas2d' || p.rendererPref === 'webgl2' ? p.rendererPref : 'auto',
        textScale: p.textScale === 1.15 || p.textScale === 1.3 ? p.textScale : 1,
        audioCues: Boolean(p.audioCues),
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
  };
}

const NAV_TABS: ReadonlyArray<{ id: M2TabId; label: string; icon: ZyloIconName; key: string }> = [
  { id: 'stage', label: 'Stage', icon: 'play', key: '1' },
  { id: 'worlds', label: 'Worlds', icon: 'worlds', key: '2' },
  { id: 'ledger', label: 'Ledger', icon: 'memory', key: '3' },
  { id: 'settings', label: 'Settings', icon: 'settings', key: '4' },
];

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

  // Clear root and mount semantic native shell skeleton
  rootEl.innerHTML = '';
  rootEl.className = 'm2-shell';
  rootEl.dataset['surface'] = 'stage';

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

  const viewHost = document.createElement('main');
  viewHost.className = 'm2-view-host';
  viewHost.id = 'm2-main-target';
  viewHost.tabIndex = -1;

  const nav = document.createElement('nav');
  nav.className = 'm2-nav-rail';
  nav.setAttribute('aria-label', 'Primary navigation');

  const toastHost = document.createElement('div');
  toastHost.className = 'm2-toast-host';
  const liveFallback = document.createElement('div');
  liveFallback.className = 'm2-sr-only';
  liveFallback.setAttribute('role', 'status');
  liveFallback.setAttribute('aria-live', 'polite');

  const paletteHost = document.createElement('div');
  paletteHost.className = 'm2-palette-host';
  paletteHost.hidden = true;

  rootEl.append(bgStage, sceneBg, viewHost, nav, toastHost, liveFallback, paletteHost);
  applyBlueNoiseDither(rootEl);

  const toastCtrl = createToastController(toastHost);

  const syncPrefsToDom = (): void => {
    rootEl.dataset['reducedMotion'] = String(prefs.reducedMotion);
    rootEl.dataset['playSerif'] = String(prefs.playSerif);
    rootEl.style.setProperty('--eye-ink-lum', `${prefs.inkLuminance}%`);
    rootEl.style.setProperty('--eye-font-scale', String(prefs.textScale));
    if (bgCtrl) {
      bgCtrl.setPaused(prefs.reducedMotion || lifecyclePaused);
    }
  };

  let lifecyclePaused = false;
  let bgCtrl: EyeFallbackController | null = null;
  try {
    bgCtrl = new EyeFallbackController(bgStage, {
      graph: DEFAULT_EYE_TOPOLOGY,
      paused: prefs.reducedMotion,
      preference: prefs.rendererPref,
    });
  } catch {
    bgCtrl = null;
  }

  // Runtime state
  let session: EyeSession | null = options.session ?? null;
  let workbenchActive = false;
  let streaming = false;
  let installedPackCount = 0;
  let syncSummary = 'Local';
  const turns: M2StageTurn[] = [];
  const stack: M2RouteId[] = ['stage'];
  let activeView: M2MountedView | null = null;
  let paletteOpen = false;
  let pendingRoute = false;

  const isTab = (r: M2RouteId): r is M2TabId =>
    r === 'stage' || r === 'worlds' || r === 'ledger' || r === 'settings';

  const currentRoute = (): M2RouteId => stack[stack.length - 1] ?? 'stage';
  const activeTabOf = (r: M2RouteId): M2TabId => {
    if (isTab(r)) return r;
    if (r === 'cast') return 'ledger';
    return 'settings';
  };

  const updateBackdrop = (): void => {
    const route = currentRoute();
    const hasCustomBg = route === 'stage' && session ? getSceneBackground(session.baseMap.base_map_id) : null;
    if (hasCustomBg) {
      sceneImg.src = hasCustomBg;
      sceneBg.hidden = false;
    } else {
      sceneBg.hidden = true;
    }
    const opacity =
      prefs.rendererPref === 'plain_text' || lifecyclePaused
        ? 0
        : route === 'stage'
          ? turns.length === 0 ? 0.28 : 0.08
          : 0.22;
    bgCtrl?.setPresenceOpacity(opacity);
    bgCtrl?.setLowPower(route === 'stage' || streaming || lifecyclePaused);
  };

  const syncNavUi = (): void => {
    const cur = currentRoute();
    const activeTab = activeTabOf(cur);
    rootEl.dataset['surface'] = cur;
    rootEl.dataset['subview'] = isTab(cur) ? 'false' : 'true';
    for (const btn of Array.from(nav.querySelectorAll<HTMLButtonElement>('.m2-nav-btn'))) {
      const on = btn.dataset['tab'] === activeTab;
      btn.dataset['active'] = String(on);
      if (on) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    }
  };

  const mountRoute = (direction: 'push' | 'pop' | 'tab'): void => {
    if (!session) {
      pendingRoute = true;
      return;
    }
    activeView?.dispose?.();
    activeView = null;

    const route = currentRoute();
    const ctx: M2ViewContext = {
      session,
      bridge,
      prefs,
      turns,
      streaming,
      workbenchActive,
      setPrefs(patch) {
        Object.assign(prefs, patch);
        savePrefs();
        syncPrefsToDom();
        if (patch.rendererPref) bgCtrl?.setPreference(patch.rendererPref);
        updateBackdrop();
      },
      pushRoute(next) {
        if (currentRoute() === next) return;
        stack.push(next);
        mountRoute('push');
      },
      selectTab(tab) {
        if (currentRoute() === tab && stack.length === 1) return;
        stack.length = 0;
        stack.push(tab);
        mountRoute('tab');
      },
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
        updateBackdrop();
        mountRoute('tab');
      },
      updateBackdrop,
      dispatchPrompt(text) {
        if (!session) return;
        turns.push({
          id: `in_${Date.now()}`,
          meta: `Turn ${session.currentTurn + 1}`,
          speaker: 'Player',
          body: text,
          kind: 'input',
        });
        if (!session.lastProbe || session.lastProbe.status !== 'hired') {
          turns.push({
            id: `sys_${Date.now()}`,
            meta: 'Unprobed endpoint',
            speaker: 'Ledger',
            body: 'No verified model endpoint connected. Open Settings → Models and seals to probe a runtime.',
            kind: 'system',
          });
          mountRoute('tab');
          return;
        }
        const model = session.lastProbe.models[0] ?? 'local';
        const url = session.lastProbe.runtime === 'ollama'
          ? `${session.lastProbe.base_url}/api/chat`
          : `${session.lastProbe.base_url}/chat/completions`;
        streaming = true;
        updateBackdrop();
        if (prefs.keepScreenOn) void bridge.setKeepScreenOn(true);
        mountRoute('tab');
        let acc = '';
        void session.runLiveStreamTurn({
          url,
          runtime: session.lastProbe.runtime,
          model,
          promptText: text,
          onState(ev) {
            activeView?.updateStream?.(ev.phase, acc, ev.detail ?? ev.phase);
          },
          onVisibleDelta(delta) {
            acc += delta;
            activeView?.updateStream?.('streaming', acc, 'Streaming');
          },
        }).then((res) => {
          streaming = false;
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
            turns.push({
              id: `err_${Date.now()}`,
              meta: 'Stream stopped',
              speaker: 'Ledger',
              body: res.error_message ?? 'Generation ended with an error.',
              kind: 'system',
            });
          }
          if (currentRoute() === 'stage') mountRoute('tab');
        });
      },
      abortStream() {
        if (session?.cancelActiveStream()) {
          streaming = false;
          updateBackdrop();
          toastCtrl.show('Generation stopped.', { reducedMotion: prefs.reducedMotion, liveFallbackEl: liveFallback });
          if (currentRoute() === 'stage') mountRoute('tab');
        }
      },
      async runDryRun(text) {
        if (!session) return;
        const dry = await session.runDryRunTurn(text);
        const chars = JSON.stringify(dry.payload).length;
        turns.push({
          id: `dry_${Date.now()}`,
          meta: 'Dry-run · 0 tokens',
          speaker: 'Ledger',
          body: `Dry-run checked (${chars} chars payload). Zero tokens spent.`,
          kind: 'system',
        });
        if (currentRoute() === 'stage') mountRoute('tab');
      },
      appendSystemTurn(meta, body) {
        turns.push({ id: `sys_${Date.now()}`, meta, speaker: 'Ledger', body, kind: 'system' });
        if (currentRoute() === 'stage') mountRoute('tab');
      },
      refreshHeader() { syncNavUi(); },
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
    if (paletteOpen) {
      closePalette();
      return;
    }
    if (stack.length > 1) {
      stack.pop();
      mountRoute('pop');
      return;
    }
    if (currentRoute() !== 'stage') {
      stack.length = 0;
      stack.push('stage');
      mountRoute('pop');
    }
  };

  const handleBack = (): boolean => {
    if (paletteOpen) {
      closePalette();
      return true;
    }
    if (stack.length > 1 || currentRoute() !== 'stage') {
      popRoute();
      return true;
    }
    return false;
  };

  // Build bottom/side navigation rail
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
      if (stack.length === 1 && currentRoute() === item.id) return;
      stack.length = 0;
      stack.push(item.id);
      mountRoute('tab');
    });
    nav.appendChild(btn);
  }

  // Command palette (desktop & quick jump)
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

    const actions: Array<{ label: string; key?: string; run: () => void }> = [
      { label: 'Stage', key: '1', run: () => { stack.length = 0; stack.push('stage'); mountRoute('tab'); } },
      { label: 'Worlds', key: '2', run: () => { stack.length = 0; stack.push('worlds'); mountRoute('tab'); } },
      { label: 'Ledger', key: '3', run: () => { stack.length = 0; stack.push('ledger'); mountRoute('tab'); } },
      { label: 'Settings', key: '4', run: () => { stack.length = 0; stack.push('settings'); mountRoute('tab'); } },
      { label: 'Models and seals', run: () => { stack.push('models'); mountRoute('push'); } },
      { label: 'Packs', run: () => { stack.push('packs'); mountRoute('push'); } },
      { label: 'Sync', run: () => { stack.push('sync'); mountRoute('push'); } },
      { label: 'Diagnostics', run: () => { stack.push('diagnostics'); mountRoute('push'); } },
      { label: 'Toggle preview scene', run: () => {
        workbenchActive = !workbenchActive;
        turns.length = 0;
        if (workbenchActive && session) { applyPreviewFixture(session); turns.push(...PREVIEW_TURNS); }
        mountRoute('tab');
      }},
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

  // Native insets, lifecycle & back hooks
  const detachNative = bindNativeInsetsAndLifecycle(rootEl, bridge, (payload) => {
    lifecyclePaused = payload.state !== 'foreground';
    if (lifecyclePaused) {
      void bridge.ttsStop();
    }
    syncPrefsToDom();
    updateBackdrop();
  });
  const detachBack = bridge.onBackPressed(handleBack);

  // Left-edge swipe-back gesture matching native Android predictive back feel
  const detachEdgeSwipe = attachEdgeSwipeBack(rootEl, {
    canPop: () => stack.length > 1 || currentRoute() !== 'stage',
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
    if (ev.key === '1') { stack.length = 0; stack.push('stage'); mountRoute('tab'); }
    else if (ev.key === '2') { stack.length = 0; stack.push('worlds'); mountRoute('tab'); }
    else if (ev.key === '3') { stack.length = 0; stack.push('ledger'); mountRoute('tab'); }
    else if (ev.key === '4') { stack.length = 0; stack.push('settings'); mountRoute('tab'); }
  };
  window.addEventListener('keydown', onKeyDown);

  // Sync initial pack/sync metadata asynchronously
  void bridge.packsList().then((rows) => {
    installedPackCount = rows.filter((r) => r.installed).length;
  });
  void bridge.syncStatus().then((st) => {
    syncSummary = st.connected ? 'GitHub' : 'Local';
  });

  // Initialize session (Empty App default — zero bundled canon!)
  syncPrefsToDom();
  if (session) {
    mountRoute('tab');
  } else {
    void EyeSession.create({ projectId: 'proj_local_eye' }).then((created: EyeSession) => {
      session = created;
      if (pendingRoute || !activeView) mountRoute('tab');
    });
  }

  return () => {
    window.removeEventListener('keydown', onKeyDown);
    detachEdgeSwipe();
    detachBack();
    detachNative();
    activeView?.dispose?.();
    toastCtrl.dispose();
    bgCtrl?.dispose();
  };
}
