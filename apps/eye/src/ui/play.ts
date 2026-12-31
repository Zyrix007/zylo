/**
 * Phase 1.5 v5 Active Roleplay Turn Surface (`active_roleplay_turn.html` + v5 additions):
 * - NO chat bubbles. Vertical left connected turn spine with dual left-aligned editable squircle portraits
 *   (Player + Character, `+`/swap persisted locally).
 * - Standard `<- Back` top bar, `EPISODE XX` + active speaker/world title, and `menu` (`INSPECT`) drawer
 *   housing Dry Run (0 Tokens), Step Replay, Reset Replay, Dual-Projection badge, and optional Scene Background picker.
 * - Inline turn actions on latest character turn: `Continue`, `Reroll`, `Edit`, `Branch`.
 * - Honest `2px` white-impulse SSE rail (zero fake %) + `Stop` (AbortController).
 * - Floating Liquid Glass prompt composer (IME-safe) + slim 5-control utility strip (`Save`, `Rollback`, `Model`, `Close`, `Harness`).
 * - Zylo Eye-lens edge roll-off + velocity-clamped scroll motion blur.
 */
import type { BridgeTurnResult } from 'zylo-bridge';
import type { StreamStateEvent } from '../adapters/sse-client.js';
import type { DualProjectionSummary } from '../adapters/engine-session.js';
import {
  animateSpringEntrance,
  attachMagneticHoverGroup,
  attachScrollCurvature,
  smoothScrollTo,
  triggerHaptic,
} from '../gestures/springs.js';
import {
  getMediaState,
  getSceneBackground,
  pickLocalImageDataUrl,
  setCharacterPortrait,
  setPlayerPortrait,
  setSceneBackground,
} from './media-slots.js';
import { A11Y_COPY, LIFECYCLE_COPY } from './observer-copy-b.js';
import { smartPunctuation } from './text-format.js';
import { animateZyloIconVerb, createZyloIcon, type ZyloIconName } from './zylo-icons.js';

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
  readonly speaker?: string;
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
  readonly onBranchTurn?: () => void;
  readonly onSceneBgChanged?: (worldId: string, dataUrl: string | null) => void;
  readonly onWireBurst?: (originId?: string) => void;
  readonly onUndoNotify?: (message: string, onUndo: () => void) => void;
  readonly worldId?: string;
  readonly episodeLabel?: string;
  readonly characterTitle?: string;
  readonly isReducedMotion?: () => boolean;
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

function makeAvatarButton(
  kind: 'player' | 'character',
  label: string,
  onSwapped: () => void,
): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `eye-turn-avatar liquid-glass${kind === 'character' ? ' is-character' : ''}`;
  btn.dataset['portraitKind'] = kind;
  btn.setAttribute('aria-label', `Swap ${kind} portrait (${label})`);

  const refresh = (): void => {
    const media = getMediaState();
    const src = kind === 'player' ? media.playerPortrait : media.characterPortrait;
    btn.innerHTML = '';
    if (src) {
      const img = document.createElement('img');
      img.className = 'eye-avatar-img';
      img.src = src;
      img.alt = label;
      btn.appendChild(img);
    } else {
      const mono = document.createElement('span');
      mono.className = 'eye-avatar-initial';
      mono.textContent = (label.trim().charAt(0) || (kind === 'player' ? 'P' : 'Z')).toUpperCase();
      btn.appendChild(mono);
    }
    const plus = document.createElement('span');
    plus.className = 'eye-avatar-plus';
    plus.setAttribute('aria-hidden', 'true');
    plus.textContent = '+';
    btn.appendChild(plus);
  };

  refresh();
  btn.addEventListener('click', () => {
    triggerHaptic('tap');
    void pickLocalImageDataUrl(320, 0.82).then((url) => {
      if (!url) return;
      if (kind === 'player') setPlayerPortrait(url);
      else setCharacterPortrait(url);
      onSwapped();
    });
  });
  return btn;
}

export function mountPlayView(host: HTMLElement, callbacks: PlayViewCallbacks): PlayViewController {
  const worldId = callbacks.worldId ?? 'default';
  const mediaInit = getMediaState();
  const characterTitle = callbacks.characterTitle ?? mediaInit.characterName;
  const episodeLabel = callbacks.episodeLabel ?? 'EPISODE 01';

  const panel = document.createElement('section');
  panel.className = 'eye-play-surface';
  panel.dataset['surface'] = 'play';
  panel.dataset['streaming'] = 'false';
  panel.setAttribute('aria-label', LIFECYCLE_COPY.play_heading);

  // Standard familiar Liquid Glass top bar with Zylo Back + Episode + Inspect (3 pinpoints)
  const header = document.createElement('header');
  header.className = 'eye-play-header liquid-glass';

  const leftGroup = document.createElement('div');
  leftGroup.className = 'eye-play-header-left';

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
      originId: 'hub',
    });
    callbacks.onBlinkHome?.();
  });

  const titleWrap = document.createElement('div');
  titleWrap.className = 'eye-play-title-wrap';
  const epRow = document.createElement('div');
  epRow.className = 'eye-ep-row';
  const epIcon = createZyloIcon('play', { size: 14, active: true });
  const epText = document.createElement('span');
  epText.className = 'eye-chamber-kicker';
  epText.textContent = episodeLabel;
  epRow.append(epIcon, epText);

  const titleEl = document.createElement('h1');
  titleEl.className = 'eye-play-title';
  titleEl.textContent = characterTitle;
  titleWrap.append(epRow, titleEl);

  leftGroup.append(backBtn, titleWrap);

  const moreBtn = document.createElement('button');
  moreBtn.type = 'button';
  moreBtn.className = 'eye-icon-btn liquid-glass';
  moreBtn.setAttribute('aria-label', 'Inspect episode controls');
  moreBtn.setAttribute('aria-expanded', 'false');
  moreBtn.appendChild(createZyloIcon('menu', { size: 18 }));

  header.append(leftGroup, moreBtn);

  // Collapsed inspect drawer (Dry Run, Replay, Dual-Projection badge, optional Scene Background)
  const inspectDrawer = document.createElement('div');
  inspectDrawer.className = 'eye-inspect-drawer liquid-glass';
  inspectDrawer.hidden = true;

  const badge = document.createElement('span');
  badge.className = 'eye-node-chip';
  badge.dataset['role'] = 'dual-projection-badge';
  badge.textContent = formatDualProjectionBadge(null);

  const toolRow = document.createElement('div');
  toolRow.className = 'eye-row eye-row-left';

  const makeChipBtn = (label: string, fn: () => void): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'eye-chip-btn';
    b.textContent = label;
    b.addEventListener('click', () => {
      triggerHaptic('tap');
      fn();
    });
    return b;
  };

  const btnDryRun = makeChipBtn(LIFECYCLE_COPY.play_dry_run, () => {
    callbacks.onDryRun(composer.value.trim() || 'Inspect active scene state.');
  });
  const btnReplay = makeChipBtn(LIFECYCLE_COPY.play_replay_step, callbacks.onReplayStep);
  const btnReplayReset = makeChipBtn(LIFECYCLE_COPY.play_replay_reset, callbacks.onReplayReset);
  const btnSetBg = makeChipBtn('Scene BG', () => {
    void pickLocalImageDataUrl(960, 0.78).then((url) => {
      if (!url) return;
      setSceneBackground(worldId, url);
      callbacks.onSceneBgChanged?.(worldId, url);
      btnClearBg.hidden = false;
    });
  });
  const btnClearBg = makeChipBtn('Clear BG', () => {
    setSceneBackground(worldId, null);
    callbacks.onSceneBgChanged?.(worldId, null);
    btnClearBg.hidden = true;
  });
  btnClearBg.hidden = !getSceneBackground(worldId);

  toolRow.append(btnDryRun, btnReplay, btnReplayReset, btnSetBg, btnClearBg);
  inspectDrawer.append(badge, toolRow);

  moreBtn.addEventListener('click', () => {
    triggerHaptic('tap');
    const next = inspectDrawer.hidden;
    inspectDrawer.hidden = !next;
    moreBtn.setAttribute('aria-expanded', next ? 'true' : 'false');
    moreBtn.dataset['active'] = next ? 'true' : 'false';
    if (next) {
      animateSpringEntrance(inspectDrawer, {
        fromY: -8,
        fromScale: 0.98,
        fromOpacity: 1,
        durationMs: 220,
        ...(callbacks.isReducedMotion ? { reducedMotion: callbacks.isReducedMotion() } : {}),
      });
    }
    animateZyloIconVerb(moreBtn, 'menu', {
      reducedMotion: callbacks.isReducedMotion?.(),
      onWireBurst: callbacks.onWireBurst,
      originId: 'hub',
    });
  });

  // Scrollable reading stream with vertical left connected spine & Zylo Eye-lens edge roll-off
  const scrollArea = document.createElement('div');
  scrollArea.className = 'eye-play-scroll eye-scroller scroll-edge-rolloff';
  const progressRail = document.createElement('div');
  progressRail.className = 'eye-scroll-progress';
  progressRail.setAttribute('aria-hidden', 'true');
  scrollArea.appendChild(progressRail);

  const outer = document.createElement('div');
  outer.className = 'eye-chronicle-outer';

  const banner = document.createElement('div');
  banner.className = 'eye-banner liquid-glass';
  banner.hidden = true;

  const column = document.createElement('div');
  column.className = 'eye-chronicle-column';
  column.setAttribute('role', 'log');
  column.setAttribute('aria-live', 'polite');

  const spineLine = document.createElement('span');
  spineLine.className = 'eye-turn-spine';
  spineLine.setAttribute('aria-hidden', 'true');
  column.appendChild(spineLine);

  const dryRunPre = document.createElement('pre');
  dryRunPre.className = 'eye-payload-preview';
  dryRunPre.hidden = true;
  dryRunPre.setAttribute('aria-label', 'Dry-run outbound payload');

  const storedEntries: ChronicleEntryInput[] = [];
  let lastPromptText = 'Continue active scene.';
  let liveRawText = '';
  let inkWordCount = 0;

  // Screen Wake Lock while reading PLAY & document visible (ac_3).
  let wakeSentinel: { release: () => Promise<void> } | null = null;
  const releaseWakeLock = (): void => {
    if (wakeSentinel) {
      const s = wakeSentinel;
      wakeSentinel = null;
      void s.release().catch(() => undefined);
    }
  };
  const acquireWakeLock = (): void => {
    const nav = globalThis.navigator as
      | (Navigator & {
          wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
        })
      | undefined;
    if (!nav?.wakeLock || typeof nav.wakeLock.request !== 'function') return;
    if (typeof document !== 'undefined' && document.hidden) return;
    if (wakeSentinel) return;
    void nav.wakeLock
      .request('screen')
      .then((s) => {
        wakeSentinel = s;
      })
      .catch(() => undefined);
  };
  const onVisWake = (): void => {
    if (typeof document !== 'undefined' && document.hidden) releaseWakeLock();
    else acquireWakeLock();
  };
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', onVisWake);
  }
  acquireWakeLock();

  const refreshAllAvatars = (): void => {
    renderEntries();
  };

  const buildEntryNode = (entry: ChronicleEntryInput, isLatestNarration: boolean): HTMLElement => {
    const wrap = document.createElement('article');
    wrap.className = `eye-turn-article eye-curve-item kind-${entry.kind ?? 'narration'}`;

    const media = getMediaState();
    const isInput = entry.kind === 'input';
    const isSystem = entry.kind === 'system';

    if (!isSystem) {
      wrap.appendChild(
        makeAvatarButton(
          isInput ? 'player' : 'character',
          entry.speaker ?? (isInput ? media.playerName : characterTitle),
          refreshAllAvatars,
        ),
      );
    } else {
      const nodeMark = document.createElement('span');
      nodeMark.className = 'eye-turn-system-mark';
      nodeMark.setAttribute('aria-hidden', 'true');
      wrap.appendChild(nodeMark);
    }

    const content = document.createElement('div');
    content.className = 'eye-turn-content';

    const metaRow = document.createElement('header');
    metaRow.className = 'eye-turn-header';

    const who = document.createElement('div');
    who.className = 'eye-turn-who';
    const nameEl = document.createElement('span');
    nameEl.className = isSystem ? 'eye-chamber-kicker' : 'eye-turn-speaker';
    nameEl.textContent = isSystem
      ? entry.meta
      : entry.speaker ?? (isInput ? media.playerName : characterTitle);
    who.appendChild(nameEl);
    if (!isInput && !isSystem) {
      const dot = document.createElement('span');
      dot.className = 'eye-pinpoint-dot';
      dot.setAttribute('aria-hidden', 'true');
      who.appendChild(dot);
    }

    const turnTag = document.createElement('span');
    turnTag.className = 'eye-chronicle-meta';
    turnTag.dataset['accent'] = entry.accent ? 'true' : 'false';
    turnTag.textContent = isSystem ? 'LEDGER' : entry.meta;
    metaRow.append(who, turnTag);

    const body = document.createElement('p');
    body.className = isInput
      ? 'eye-chronicle-input-echo'
      : isSystem
        ? 'eye-muted'
        : 'eye-chronicle-prose';
    // Apply smart typography ONLY to rendered narration prose (never player input or JSON/code).
    body.textContent = !isInput && !isSystem ? smartPunctuation(entry.body) : entry.body;

    content.append(metaRow, body);

    if (isLatestNarration) {
      const inlineActions = document.createElement('footer');
      inlineActions.className = 'eye-turn-actions';

      const actContinue = makeChipBtn('Continue', () => {
        callbacks.onDispatch('Continue the current scene from the last recorded state.');
      });
      const actReroll = makeChipBtn('Reroll', () => {
        callbacks.onDispatch(lastPromptText);
      });
      const actEdit = makeChipBtn('Edit', () => {
        const prevText = entry.body;
        const editor = document.createElement('textarea');
        editor.className = 'eye-inline-editor';
        editor.value = prevText;
        editor.rows = 3;
        const saveEdit = makeChipBtn('Apply', () => {
          const nextRaw = editor.value;
          body.textContent = smartPunctuation(nextRaw);
          editor.remove();
          saveEdit.remove();
          body.hidden = false;
          callbacks.onWireBurst?.('hub');
          callbacks.onUndoNotify?.('Turn updated.', () => {
            body.textContent = smartPunctuation(prevText);
          });
        });
        body.hidden = true;
        content.insertBefore(editor, inlineActions);
        content.insertBefore(saveEdit, inlineActions);
        editor.focus();
      });
      const actBranch = makeChipBtn('Branch', () => {
        callbacks.onWireBurst?.('worlds');
        callbacks.onBranchTurn?.();
      });
      inlineActions.append(actContinue, actReroll, actEdit, actBranch);
      content.appendChild(inlineActions);
    }

    wrap.appendChild(content);
    return wrap;
  };

  const renderEntries = (): void => {
    column.innerHTML = '';
    column.appendChild(spineLine);
    let lastNarrIdx = -1;
    for (let i = storedEntries.length - 1; i >= 0; i--) {
      if ((storedEntries[i]?.kind ?? 'narration') === 'narration') {
        lastNarrIdx = i;
        break;
      }
    }
    storedEntries.forEach((e, idx) => {
      column.appendChild(buildEntryNode(e, idx === lastNarrIdx));
    });
  };

  storedEntries.push({
    meta: 'OBSERVER // STANDBY',
    body: 'Ledger ready. Zero tokens spent. Bind an endpoint under MODELS or run zero-token replay.',
    kind: 'system',
  });
  renderEntries();

  const liveStreamWrap = document.createElement('div');
  liveStreamWrap.className = 'eye-turn-article kind-narration';
  liveStreamWrap.hidden = true;
  const liveContent = document.createElement('div');
  liveContent.className = 'eye-turn-content';
  const liveMeta = document.createElement('div');
  liveMeta.className = 'eye-chronicle-meta';
  liveMeta.dataset['accent'] = 'true';
  liveMeta.textContent = 'LIVE // STREAM';
  const liveBody = document.createElement('p');
  liveBody.className = 'eye-chronicle-prose';
  liveContent.append(liveMeta, liveBody);
  liveStreamWrap.append(makeAvatarButton('character', characterTitle, refreshAllAvatars), liveContent);

  outer.append(banner, inspectDrawer, column, liveStreamWrap, dryRunPre);
  scrollArea.appendChild(outer);

  // Floating Liquid Glass bottom dock: white-impulse rail + composer + slim utility strip
  const footer = document.createElement('footer');
  footer.className = 'eye-play-footer';

  const impulseRow = document.createElement('div');
  impulseRow.className = 'eye-impulse-row';
  const impulseTrack = document.createElement('div');
  impulseTrack.className = 'eye-impulse-track';
  impulseTrack.setAttribute('aria-hidden', 'true');
  const impulseBar = document.createElement('div');
  impulseBar.className = 'eye-impulse-bar';
  impulseTrack.appendChild(impulseBar);

  const btnAbort = makeChipBtn('Stop', callbacks.onAbort);
  btnAbort.dataset['role'] = 'abort-stream';
  btnAbort.disabled = true;
  btnAbort.hidden = true;
  impulseRow.append(impulseTrack, btnAbort);

  const statusLine = document.createElement('div');
  statusLine.className = 'eye-stream-bar';
  statusLine.setAttribute('role', 'status');
  statusLine.setAttribute('aria-live', 'polite');
  const statusText = document.createElement('span');
  statusText.textContent = formatHonestStreamStatus(null);
  statusLine.appendChild(statusText);

  const composerBar = document.createElement('div');
  composerBar.className = 'eye-play-composer-wrap liquid-glass liquid-glass-elevated';

  const composer = document.createElement('textarea');
  composer.className = 'eye-composer';
  composer.rows = 1;
  composer.placeholder = 'Message or action...';
  composer.setAttribute('enterkeyhint', 'send');
  composer.setAttribute('inputmode', 'text');
  composer.setAttribute('autocapitalize', 'sentences');
  composer.setAttribute('aria-label', LIFECYCLE_COPY.play_composer_label);

  const submitCurrent = (): void => {
    const val = composer.value.trim();
    if (!val) return;
    composer.value = '';
    lastPromptText = val;
    animateZyloIconVerb(btnSend, 'send', {
      reducedMotion: callbacks.isReducedMotion?.(),
      onWireBurst: callbacks.onWireBurst,
      originId: 'hub',
    });
    storedEntries.push({ meta: 'PLAYER', body: val, kind: 'input' });
    renderEntries();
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

  const btnSend = document.createElement('button');
  btnSend.type = 'button';
  btnSend.className = 'eye-send-btn liquid-glass';
  btnSend.setAttribute('aria-label', LIFECYCLE_COPY.play_send);
  btnSend.appendChild(createZyloIcon('send', { size: 18 }));
  btnSend.addEventListener('click', () => {
    triggerHaptic('tap');
    submitCurrent();
  });
  composerBar.append(composer, btnSend);

  // Slim 5-control utility strip matching active_roleplay_turn.html
  const dock = document.createElement('nav');
  dock.className = 'eye-play-dock liquid-glass';
  dock.setAttribute('aria-label', 'Session utilities');

  const mkDockBtn = (
    label: string,
    iconName: ZyloIconName,
    originId: string,
    fn?: () => void,
  ): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'eye-dock-btn';
    const text = document.createElement('span');
    text.textContent = label;
    b.append(createZyloIcon(iconName, { size: 16 }), text);
    if (fn) {
      b.addEventListener('click', () => {
        triggerHaptic('tap');
        animateZyloIconVerb(b, iconName, {
          reducedMotion: callbacks.isReducedMotion?.(),
          onWireBurst: callbacks.onWireBurst,
          originId,
        });
        fn();
      });
    } else {
      b.disabled = true;
    }
    return b;
  };

  const dockSave = mkDockBtn('Save', 'save', 'replay', callbacks.onSave);
  const dockRollback = mkDockBtn('Rollback', 'rollback', 'replay', callbacks.onRollback);
  const dockModel = mkDockBtn('Model', 'model', 'bridge', callbacks.onOpenModel);
  const dockClose = mkDockBtn('Close', 'close', 'hub', callbacks.onCloseEpisode);
  const dockHarness = mkDockBtn('Harness', 'harness', 'settings', callbacks.onTogglePureHarness);
  dock.append(dockSave, dockRollback, dockModel, dockClose, dockHarness);

  footer.append(impulseRow, statusLine, composerBar, dock);
  panel.append(header, scrollArea, footer);
  host.appendChild(panel);

  const anim = animateSpringEntrance(panel, { fromY: 16, fromScale: 0.99, durationMs: 320 });
  const detachMagnetic = attachMagneticHoverGroup(
    panel,
    '.eye-back-btn, .eye-icon-btn, .eye-send-btn, .eye-dock-btn',
    {
      maxOffsetPx: 6,
      ...(callbacks.isReducedMotion ? { isReducedMotion: callbacks.isReducedMotion } : {}),
    },
  );
  const detachCurve = attachScrollCurvature(scrollArea, {
    itemSelector: '.eye-curve-item',
    ...(callbacks.isReducedMotion ? { isReducedMotion: callbacks.isReducedMotion } : {}),
  });

  let currentStreamPhase: StreamStateEvent['phase'] | 'idle' = 'idle';
  let trailingLiveSpan: HTMLElement | null = null;

  const clearLiveBodyShimmer = (): void => {
    if (trailingLiveSpan) {
      trailingLiveSpan.classList.remove('eye-stream-shimmer');
      trailingLiveSpan = null;
    }
    liveBody.querySelectorAll('.eye-stream-shimmer').forEach((el) => {
      el.classList.remove('eye-stream-shimmer');
    });
  };

  const applyTrailingShimmer = (): void => {
    clearLiveBodyShimmer();
    if (currentStreamPhase !== 'streaming') return;
    if (callbacks.isReducedMotion?.() ?? false) return;
    const spans = liveBody.querySelectorAll<HTMLElement>('.eye-ink-word');
    const last = spans.length > 0 ? spans[spans.length - 1] ?? null : null;
    if (last) {
      last.classList.add('eye-stream-shimmer');
      trailingLiveSpan = last;
    }
  };

  const syncShimmer = (phase: StreamStateEvent['phase'] | 'idle'): void => {
    currentStreamPhase = phase;
    const isStreaming = phase === 'streaming';
    liveMeta.dataset['ssePhase'] = phase;
    statusLine.dataset['ssePhase'] = phase;
    liveMeta.classList.toggle('eye-stream-shimmer', isStreaming);
    statusText.classList.toggle('eye-stream-shimmer', isStreaming);
    if (isStreaming) applyTrailingShimmer();
    else clearLiveBodyShimmer();
  };
  syncShimmer('idle');

  return {
    setLogText(text: string): void {
      liveStreamWrap.hidden = true;
      liveRawText = '';
      inkWordCount = 0;
      clearLiveBodyShimmer();
      liveBody.textContent = '';
      syncShimmer('idle');
      storedEntries.push({ meta: 'TURN // ACCEPTED', body: text, kind: 'narration', accent: true });
      renderEntries();
      smoothScrollTo(scrollArea, scrollArea.scrollHeight);
    },
    appendLogLine(line: string): void {
      if (line.startsWith('[')) {
        storedEntries.push({ meta: 'REPLAY // ZERO-TOKEN', body: line, kind: 'system' });
        renderEntries();
      } else {
        liveStreamWrap.hidden = false;
        liveRawText += line;
        const reduced = callbacks.isReducedMotion?.() ?? false;
        if (reduced) {
          clearLiveBodyShimmer();
          liveBody.textContent = smartPunctuation(liveRawText);
        } else {
          // Word-fade ink-settle (~120ms fade, 20ms stagger capped at 160ms).
          const parts = smartPunctuation(line).split(/(\s+)/);
          for (const part of parts) {
            if (!part) continue;
            if (/^\s+$/.test(part)) {
              liveBody.appendChild(document.createTextNode(part));
            } else {
              const span = document.createElement('span');
              span.className = 'eye-ink-word';
              span.style.animationDelay = `${Math.min(160, (inkWordCount % 8) * 20)}ms`;
              span.textContent = part;
              liveBody.appendChild(span);
              inkWordCount += 1;
            }
          }
          if (currentStreamPhase === 'streaming') {
            applyTrailingShimmer();
          }
        }
      }
      smoothScrollTo(scrollArea, scrollArea.scrollHeight);
    },
    appendEntry(entry: ChronicleEntryInput): void {
      storedEntries.push(entry);
      renderEntries();
      smoothScrollTo(scrollArea, scrollArea.scrollHeight);
    },
    setEntries(entries: readonly ChronicleEntryInput[]): void {
      storedEntries.length = 0;
      storedEntries.push(...entries);
      renderEntries();
    },
    setStreamState(ev: StreamStateEvent | null): void {
      statusText.textContent = formatHonestStreamStatus(ev);
      const phase = ev?.phase ?? 'idle';
      const active =
        phase === 'connecting' || phase === 'prefill' || phase === 'thinking' || phase === 'streaming';
      syncShimmer(phase);
      panel.dataset['streaming'] = active ? 'true' : 'false';
      btnSend.dataset['active'] = active ? 'true' : 'false';
      btnAbort.disabled = !active;
      btnAbort.hidden = !active;
      btnAbort.dataset['active'] = active ? 'true' : 'false';
      panel.dataset['error'] = phase === 'error' ? 'true' : 'false';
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
      const canRollback = st.hasSnapshots && Boolean(callbacks.onRollback);
      dockRollback.disabled = !canRollback;
      dockRollback.setAttribute('aria-disabled', canRollback ? 'false' : 'true');
      dockRollback.dataset['active'] = canRollback ? 'true' : 'false';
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
      if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
        document.removeEventListener('visibilitychange', onVisWake);
      }
      releaseWakeLock();
      detachMagnetic();
      detachCurve();
      anim.cancel();
      panel.remove();
    },
  };
}
