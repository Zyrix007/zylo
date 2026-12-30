/**
 * Phase 1.5 Cinematic Chronicle Play Surface (ac_1, ac_2b, ac_5, ac_5b, B3, B6).
 *
 * - Borderless narrative/dialogue typography anchored by a vertical canon hairline.
 * - ZERO speech bubbles, ZERO avatar circles, ZERO messenger headers.
 * - Honest SSE white-impulse loading rail bound strictly to real `sse-client` states (0 synthetic %).
 * - Exposed `AbortController` cancel trigger for 60-70s+ silent-thinking pauses.
 * - Dual-Projection badge displays exact engine counts (`withheld`, `clinical`) only.
 * - Minimal floating 5-control dock (Save, Rollback, Model, Close Ep, Harness).
 * - IME-safe Enter-to-submit handling (`isComposing` guard).
 */
import type { BridgeTurnResult } from 'zylo-bridge';
import type { StreamStateEvent } from '../adapters/sse-client.js';
import type { DualProjectionSummary } from '../adapters/engine-session.js';
import { animateSpringEntrance, smoothScrollTo, triggerHaptic } from '../gestures/springs.js';
import { A11Y_COPY, LIFECYCLE_COPY } from './observer-copy-b.js';

export function formatHonestStreamStatus(ev: StreamStateEvent | null): string {
  if (!ev || ev.phase === 'idle') return 'state=idle';
  const secs = (ev.elapsed_ms / 1000).toFixed(1);
  if (ev.phase === 'connecting') return `state=connecting elapsed=${secs}s`;
  if (ev.phase === 'prefill') {
    return `state=prefill elapsed=${secs}s (local baseline 11-18s, no synthetic progress)`;
  }
  if (ev.phase === 'thinking') {
    return `state=thinking_silent elapsed=${secs}s chunks=${ev.chunks_received}`;
  }
  if (ev.phase === 'streaming') {
    const ttfb = ev.ttfb_ms !== null ? ` ttfb=${(ev.ttfb_ms / 1000).toFixed(1)}s` : '';
    return `state=streaming${ttfb} chunks=${ev.chunks_received}`;
  }
  if (ev.phase === 'complete') {
    return `state=complete elapsed=${secs}s chunks=${ev.chunks_received}`;
  }
  if (ev.phase === 'aborted') {
    return `state=aborted elapsed=${secs}s`;
  }
  return `state=error elapsed=${secs}s${ev.detail ? ` detail=${ev.detail}` : ''}`;
}

export function formatDualProjectionBadge(summary: DualProjectionSummary | null): string {
  if (!summary) return `${LIFECYCLE_COPY.dual_projection_label}: pending`;
  return `${LIFECYCLE_COPY.dual_projection_label} [${summary.provider_tier}]: withheld=${summary.withheld_count} clinical=${summary.clinical_count}`;
}

export interface ChronicleEntryInput {
  readonly meta: string;
  readonly body: string;
  readonly kind?: 'narration' | 'input' | 'system';
  readonly accent?: boolean;
}

export interface PlayViewCallbacks {
  readonly onDispatch: (promptText: string) => void;
  readonly onAbort: () => void;
  readonly onDryRun: (promptText: string) => void;
  readonly onReplayStep: () => void;
  readonly onReplayReset: () => void;
  readonly onSave?: () => void;
  readonly onRollback?: () => void;
  readonly onOpenModel?: () => void;
  readonly onCloseEpisode?: () => void;
  readonly onTogglePureHarness?: () => void;
  readonly onBlinkHome?: () => void;
}

export interface PlayViewController {
  setLogText(text: string): void;
  appendLogLine(line: string): void;
  appendEntry(entry: ChronicleEntryInput): void;
  setEntries(entries: readonly ChronicleEntryInput[]): void;
  setStreamState(ev: StreamStateEvent | null): void;
  setProjectionBadge(summary: DualProjectionSummary | null): void;
  setDryRunResult(res: BridgeTurnResult | null): void;
  setDockState(st: { readonly hasSnapshots: boolean; readonly pureHarness: boolean }): void;
  setOffline(offline: boolean): void;
  setRefusal(refused: boolean): void;
  dispose(): void;
}

export function mountPlayView(host: HTMLElement, callbacks: PlayViewCallbacks): PlayViewController {
  const panel = document.createElement('section');
  panel.className = 'eye-play-surface';
  panel.dataset['surface'] = 'play';
  panel.dataset['streaming'] = 'false';
  panel.setAttribute('aria-label', LIFECYCLE_COPY.play_heading);

  // Subtle top reading header (hairline-bottom only, zero chrome clutter)
  const header = document.createElement('div');
  header.className = 'eye-play-header';

  const titleGroup = document.createElement('div');
  titleGroup.className = 'eye-row eye-row-left';

  const kicker = document.createElement('span');
  kicker.className = 'eye-chamber-kicker';
  kicker.textContent = '00 // CHRONICLE';

  const badge = document.createElement('span');
  badge.className = 'eye-node-chip';
  badge.dataset['role'] = 'dual-projection-badge';
  badge.textContent = formatDualProjectionBadge(null);

  titleGroup.append(kicker, badge);

  const headerTools = document.createElement('div');
  headerTools.className = 'eye-row';

  const makeToolBtn = (label: string, onClick: () => void, cls = 'eye-btn eye-btn-ghost'): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.textContent = label;
    b.addEventListener('click', () => {
      triggerHaptic('tap');
      onClick();
    });
    return b;
  };

  let toolsExpanded = false;
  const toolsDrawer = document.createElement('div');
  toolsDrawer.className = 'eye-row eye-row-left';
  toolsDrawer.hidden = true;

  const btnDryRun = makeToolBtn(LIFECYCLE_COPY.play_dry_run, () => {
    callbacks.onDryRun(composer.value.trim() || 'Inspect active scene state.');
  });
  const btnReplay = makeToolBtn(LIFECYCLE_COPY.play_replay_step, callbacks.onReplayStep);
  const btnReplayReset = makeToolBtn(LIFECYCLE_COPY.play_replay_reset, callbacks.onReplayReset);
  toolsDrawer.append(btnDryRun, btnReplay, btnReplayReset);

  const btnToolsToggle = makeToolBtn('INSPECT', () => {
    toolsExpanded = !toolsExpanded;
    toolsDrawer.hidden = !toolsExpanded;
    btnToolsToggle.dataset['active'] = toolsExpanded ? 'true' : 'false';
  });

  if (callbacks.onBlinkHome) {
    headerTools.appendChild(makeToolBtn('BLINK', callbacks.onBlinkHome));
  }
  headerTools.appendChild(btnToolsToggle);
  header.append(titleGroup, headerTools);

  // Scrollable borderless chronicle reading column with vertical canon hairline
  const scrollArea = document.createElement('div');
  scrollArea.className = 'eye-play-scroll eye-scroller';

  const column = document.createElement('div');
  column.className = 'eye-chronicle-column';
  column.setAttribute('role', 'log');
  column.setAttribute('aria-live', 'polite');

  const banner = document.createElement('div');
  banner.className = 'eye-banner';
  banner.hidden = true;

  const dryRunPre = document.createElement('pre');
  dryRunPre.className = 'eye-payload-preview';
  dryRunPre.hidden = true;
  dryRunPre.setAttribute('aria-label', 'Dry-run outbound payload');

  const addEntryNode = (entry: ChronicleEntryInput): HTMLElement => {
    const wrap = document.createElement('article');
    wrap.className = 'eye-chronicle-entry';
    const meta = document.createElement('div');
    meta.className = 'eye-chronicle-meta';
    meta.dataset['accent'] = entry.accent ? 'true' : 'false';
    meta.textContent = entry.meta;
    const body = document.createElement('p');
    body.className =
      entry.kind === 'input'
        ? 'eye-chronicle-input-echo'
        : entry.kind === 'system'
          ? 'eye-muted'
          : 'eye-chronicle-prose';
    body.textContent = entry.body;
    wrap.append(meta, body);
    column.appendChild(wrap);
    return wrap;
  };

  addEntryNode({
    meta: 'OBSERVER // STANDBY',
    body: 'Ledger ready. Zero tokens spent. Bind an endpoint under MODELS or run zero-token replay.',
    kind: 'system',
  });

  const outer = document.createElement('div');
  outer.className = 'eye-chronicle-outer';

  const liveStreamWrap = document.createElement('div');
  liveStreamWrap.className = 'eye-chronicle-entry';
  liveStreamWrap.hidden = true;
  const liveMeta = document.createElement('div');
  liveMeta.className = 'eye-chronicle-meta';
  liveMeta.dataset['accent'] = 'true';
  liveMeta.textContent = 'LIVE // STREAM';
  const liveBody = document.createElement('p');
  liveBody.className = 'eye-chronicle-prose';
  liveStreamWrap.append(liveMeta, liveBody);

  toolsDrawer.className = 'eye-row eye-row-left eye-play-tools';
  outer.append(banner, toolsDrawer, column, liveStreamWrap, dryRunPre);
  scrollArea.appendChild(outer);

  // Footer: honest white-impulse SSE rail + hairline composer + minimal 5-control dock
  const footer = document.createElement('footer');
  footer.className = 'eye-play-footer';

  const impulseTrack = document.createElement('div');
  impulseTrack.className = 'eye-impulse-track';
  impulseTrack.setAttribute('aria-hidden', 'true');
  const impulseBar = document.createElement('div');
  impulseBar.className = 'eye-impulse-bar';
  impulseTrack.appendChild(impulseBar);

  const statusLine = document.createElement('div');
  statusLine.className = 'eye-stream-bar';
  statusLine.setAttribute('role', 'status');
  statusLine.setAttribute('aria-live', 'polite');

  const statusText = document.createElement('span');
  statusText.textContent = formatHonestStreamStatus(null);

  const btnAbort = makeToolBtn(LIFECYCLE_COPY.play_cancel, callbacks.onAbort, 'eye-btn');
  btnAbort.dataset['role'] = 'abort-stream';
  btnAbort.disabled = true;
  btnAbort.hidden = true;

  statusLine.append(statusText, btnAbort);

  const composerWrap = document.createElement('div');
  composerWrap.className = 'eye-play-composer-wrap';

  const composer = document.createElement('textarea');
  composer.className = 'eye-composer';
  composer.rows = 1;
  composer.placeholder = 'Enter turn input.';
  composer.setAttribute('aria-label', LIFECYCLE_COPY.play_composer_label);

  const submitCurrent = (): void => {
    const val = composer.value.trim();
    if (!val) return;
    composer.value = '';
    addEntryNode({ meta: 'INPUT // TURN', body: val, kind: 'input' });
    smoothScrollTo(scrollArea, scrollArea.scrollHeight);
    callbacks.onDispatch(val);
  };

  let composing = false;
  composer.addEventListener('compositionstart', () => {
    composing = true;
  });
  composer.addEventListener('compositionend', () => {
    composing = false;
  });
  composer.addEventListener('keydown', (ev: KeyboardEvent) => {
    if (ev.key === 'Enter' && !ev.shiftKey && !composing && !ev.isComposing) {
      ev.preventDefault();
      submitCurrent();
    }
  });

  const btnSend = makeToolBtn(LIFECYCLE_COPY.play_send, submitCurrent, 'eye-btn eye-btn-primary');
  composerWrap.append(composer, btnSend);

  // Minimal floating 5-control action dock (Save, Rollback, Model, Close Ep, Harness)
  const dock = document.createElement('nav');
  dock.className = 'eye-play-dock';
  dock.setAttribute('aria-label', 'Session action dock');

  const mkDockBtn = (label: string, fn?: () => void): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'eye-dock-btn';
    b.textContent = label;
    if (fn) {
      b.addEventListener('click', () => {
        triggerHaptic('tap');
        fn();
      });
    } else {
      b.disabled = true;
    }
    return b;
  };

  const dockSave = mkDockBtn(LIFECYCLE_COPY.hub_bar_save, callbacks.onSave);
  const dockRollback = mkDockBtn(LIFECYCLE_COPY.hub_bar_rollback, callbacks.onRollback);
  const dockModel = mkDockBtn('Model Swap', callbacks.onOpenModel);
  const dockClose = mkDockBtn(LIFECYCLE_COPY.hub_bar_close_episode, callbacks.onCloseEpisode);
  const dockHarness = mkDockBtn(LIFECYCLE_COPY.hub_bar_pure_harness, callbacks.onTogglePureHarness);
  dock.append(dockSave, dockRollback, dockModel, dockClose, dockHarness);

  footer.append(impulseTrack, statusLine, composerWrap, dock);
  panel.append(header, scrollArea, footer);
  host.appendChild(panel);
  const anim = animateSpringEntrance(panel, { fromY: 14, fromScale: 0.992, durationMs: 340 });

  return {
    setLogText(text: string): void {
      liveStreamWrap.hidden = true;
      liveBody.textContent = '';
      addEntryNode({ meta: 'CHRONICLE // ACCEPTED', body: text, kind: 'narration', accent: true });
      smoothScrollTo(scrollArea, scrollArea.scrollHeight);
    },
    appendLogLine(line: string): void {
      if (line.startsWith('[')) {
        addEntryNode({ meta: 'REPLAY // ZERO-TOKEN', body: line, kind: 'system' });
      } else {
        liveStreamWrap.hidden = false;
        liveBody.textContent = `${liveBody.textContent}${line}`;
      }
      smoothScrollTo(scrollArea, scrollArea.scrollHeight);
    },
    appendEntry(entry: ChronicleEntryInput): void {
      addEntryNode(entry);
      smoothScrollTo(scrollArea, scrollArea.scrollHeight);
    },
    setEntries(entries: readonly ChronicleEntryInput[]): void {
      column.innerHTML = '';
      for (const e of entries) addEntryNode(e);
    },
    setStreamState(ev: StreamStateEvent | null): void {
      statusText.textContent = formatHonestStreamStatus(ev);
      const active =
        ev?.phase === 'connecting' ||
        ev?.phase === 'prefill' ||
        ev?.phase === 'thinking' ||
        ev?.phase === 'streaming';
      panel.dataset['streaming'] = active ? 'true' : 'false';
      btnAbort.disabled = !active;
      btnAbort.hidden = !active;
      btnAbort.dataset['active'] = active ? 'true' : 'false';
      panel.dataset['error'] = ev?.phase === 'error' ? 'true' : 'false';
    },
    setProjectionBadge(summary: DualProjectionSummary | null): void {
      badge.textContent = formatDualProjectionBadge(summary);
    },
    setDryRunResult(res: BridgeTurnResult | null): void {
      if (!res) {
        dryRunPre.hidden = true;
        dryRunPre.textContent = '';
        return;
      }
      dryRunPre.hidden = false;
      dryRunPre.textContent = JSON.stringify(
        {
          dry_run: res.dry_run,
          tokens_used: res.intern.tokens_used,
          route: res.route,
          spoilers_blocked: res.spoilers_blocked,
          projection_withheld_count: res.projection_withheld_count,
          projection_clinical_count: res.projection_clinical_count,
          payload: res.payload,
        },
        null,
        2,
      );
      badge.textContent = `${LIFECYCLE_COPY.dual_projection_label} [${res.route.provider_tier}]: withheld=${res.projection_withheld_count} clinical=${res.projection_clinical_count}`;
      smoothScrollTo(scrollArea, scrollArea.scrollHeight);
    },
    setDockState(st): void {
      dockRollback.disabled = !st.hasSnapshots || !callbacks.onRollback;
      dockRollback.dataset['active'] = st.hasSnapshots ? 'true' : 'false';
      dockHarness.dataset['active'] = st.pureHarness ? 'true' : 'false';
      dockHarness.setAttribute('aria-pressed', st.pureHarness ? 'true' : 'false');
    },
    setOffline(offline: boolean): void {
      banner.hidden = !offline;
      if (offline) banner.textContent = A11Y_COPY.offline_banner;
    },
    setRefusal(refused: boolean): void {
      banner.hidden = !refused;
      panel.dataset['error'] = refused ? 'true' : 'false';
      if (refused) banner.textContent = A11Y_COPY.refusal_banner;
    },
    dispose(): void {
      anim.cancel();
      panel.remove();
    },
  };
}
