/**
 * M2 Stage View (`apps/eye/src/ui/views/stage.ts`) — Book-grade Reading Room
 *
 * First-class home destination designed for one-handed late-night reading:
 * - Ruleset Manifest badge + quiet Crystallizing World diff strip.
 * - Vertical spine with editable player/character squircle portraits.
 * - Interactive word-token press-and-hold (380ms + haptic tick + `contextmenu`)
 *   opening a top-layer 3-option Observer popover (`Pin to note`, `Quote in reply`,
 *   `Branch from turn`) with native WebView text-callout suppression.
 * - Conditional Scene Audio/TTS rail (HIDDEN completely when no TTS pack installed).
 * - IME-pinned composer + inverted bone-paper send trigger + honest 2px impulse rail.
 * - Empty App default with clear invitation + opt-in zero-token Workbench preview.
 */
import { getMediaState, pickLocalImageDataUrl, setCharacterPortrait, setPlayerPortrait } from '../media-slots.js';
import { formatCount, renderSafeMarkdownDom, sanitizeVisibleProse } from '../text-format.js';
import { animateZyloIconVerb, createZyloIcon } from '../zylo-icons.js';
import type { M2MountedView, M2ViewContext } from './types.js';
import { pluralize } from './types.js';

function createAvatar(kind: 'player' | 'character', label: string, onPick: () => void): HTMLButtonElement {
  const media = getMediaState();
  const url = kind === 'player' ? media.playerPortrait : media.characterPortrait;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `m2-avatar${kind === 'character' ? ' is-char' : ''}`;
  btn.setAttribute('aria-label', `Change ${kind} portrait`);
  if (url) {
    const img = document.createElement('img');
    img.src = url;
    img.alt = '';
    btn.appendChild(img);
  } else {
    const init = document.createElement('span');
    init.className = 'm2-avatar-init';
    init.textContent = (label.trim().charAt(0) || (kind === 'player' ? 'P' : 'Z')).toUpperCase();
    btn.appendChild(init);
  }
  btn.addEventListener('click', onPick);
  return btn;
}

export function mountStageView(ctx: M2ViewContext): M2MountedView {
  const root = document.createElement('section');
  root.className = 'm2-view m2-stage';
  root.setAttribute('aria-label', ctx.label('Stage'));

  const cleanups: Array<() => void> = [];

  // Shared top-layer 3-option word action popover (`popover="auto"` with viewport-clamped fallback)
  const wordPopover = document.createElement('div');
  wordPopover.className = 'm2-word-popover';
  wordPopover.setAttribute('role', 'menu');
  wordPopover.setAttribute('aria-label', 'Word actions');
  wordPopover.setAttribute('popover', 'auto');
  const supportsPopover = typeof (wordPopover as { showPopover?: () => void }).showPopover === 'function';
  if (!supportsPopover) {
    wordPopover.hidden = true;
  }

  let activeWordEl: HTMLElement | null = null;
  let activeWordText = '';
  let activeTurnNumber = 0;

  const closeWordPopover = (): void => {
    activeWordEl?.classList.remove('is-pressed');
    activeWordEl = null;
    if (supportsPopover) {
      try {
        (wordPopover as { hidePopover?: () => void }).hidePopover?.();
      } catch {
        // Already hidden.
      }
    } else {
      wordPopover.hidden = true;
    }
  };

  const popWordLabel = document.createElement('span');
  popWordLabel.className = 'm2-word-popover-head';
  popWordLabel.textContent = 'Selected word';

  const popActions = document.createElement('div');
  popActions.className = 'm2-word-popover-actions';

  const makePopAction = (plainLabel: string, handler: () => void): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'm2-word-popover-btn';
    b.setAttribute('role', 'menuitem');
    b.textContent = ctx.label(plainLabel);
    b.addEventListener('click', () => {
      ctx.bridge.haptic('light');
      handler();
      closeWordPopover();
    });
    return b;
  };

  const pinBtn = makePopAction('Pin to note', () => {
    if (!activeWordText) return;
    ctx.session.pinColdEntry(activeWordText);
    void ctx.session.storeBundle.pcm
      .createMemory({
        content: `Pinned cue from turn ${activeTurnNumber}: "${activeWordText}"`,
        type: 'working_note',
        scope: 'project',
        project_id: ctx.session.projectId,
        tags: ['pinned', 'stage'],
      })
      .catch(() => {
        // Keep session pin even if persistence rejects.
      });
    ctx.toast(`Pinned "${activeWordText}".`);
  });

  const quoteBtn = makePopAction('Quote in reply', () => {
    if (!activeWordText) return;
    const prefix = input.value.trim() ? `${input.value.trim()} ` : '';
    input.value = `${prefix}"${activeWordText}" `;
    input.style.height = 'auto';
    input.style.height = `${Math.min(120, input.scrollHeight)}px`;
    input.focus();
  });

  const branchBtn = makePopAction('Branch from turn', () => {
    try {
      const nextNum = ctx.session.forks.length + 1;
      ctx.session.createWhatIfFork(`fork_${nextNum}`, activeTurnNumber > 0 ? activeTurnNumber : undefined);
      ctx.bridge.haptic('success');
      ctx.toast(`Forked branch ${nextNum} at turn ${activeTurnNumber || ctx.session.currentTurn}.`);
    } catch (err) {
      ctx.toast(err instanceof Error ? err.message : String(err));
    }
  });

  popActions.append(pinBtn, quoteBtn, branchBtn);
  wordPopover.append(popWordLabel, popActions);

  const openWordMenu = (wordEl: HTMLElement, word: string, x: number, y: number, turnNum: number): void => {
    activeWordEl?.classList.remove('is-pressed');
    activeWordEl = wordEl;
    activeWordEl.classList.add('is-pressed');
    activeWordText = word;
    activeTurnNumber = turnNum;
    popWordLabel.textContent = `"${word}"`;

    if (supportsPopover) {
      try {
        (wordPopover as { showPopover?: () => void }).showPopover?.();
      } catch {
        wordPopover.hidden = false;
      }
    } else {
      wordPopover.hidden = false;
    }

    const vw = globalThis.innerWidth || 390;
    const vh = globalThis.innerHeight || 844;
    const rect = wordEl.getBoundingClientRect();
    const anchorX = Number.isFinite(x) && x > 0 ? x : rect.left + rect.width * 0.5;
    const anchorY = Number.isFinite(y) && y > 0 ? y : rect.top;
    const menuW = 216;
    const menuH = 186;
    const left = Math.max(12, Math.min(vw - menuW - 12, anchorX - menuW * 0.5));
    const top = anchorY > menuH + 88 ? anchorY - menuH - 14 : Math.min(vh - menuH - 24, anchorY + 26);
    wordPopover.style.left = `${Math.round(left)}px`;
    wordPopover.style.top = `${Math.round(top)}px`;
  };

  if (!supportsPopover) {
    const onDocDown = (ev: PointerEvent): void => {
      if (!wordPopover.hidden && !wordPopover.contains(ev.target as Node)) {
        closeWordPopover();
      }
    };
    document.addEventListener('pointerdown', onDocDown);
    cleanups.push(() => document.removeEventListener('pointerdown', onDocDown));
  }

  // Top App Bar
  const bar = document.createElement('header');
  bar.className = 'm2-topbar';

  const backBtn = document.createElement('button');
  backBtn.type = 'button';
  backBtn.className = 'm2-icon-btn';
  backBtn.setAttribute('aria-label', ctx.label('Back'));
  backBtn.appendChild(createZyloIcon('back', { size: 18 }));
  backBtn.addEventListener('click', () => {
    ctx.bridge.haptic('selection');
    ctx.goHome();
  });

  const brand = document.createElement('div');
  brand.className = 'm2-topbar-titles';
  const title = document.createElement('h1');
  title.className = 'm2-title';
  title.textContent = ctx.session.baseMap.title || ctx.label('Stage');
  const sub = document.createElement('span');
  sub.className = 'm2-subtitle';
  const manifestRaw = String((ctx.session.manifest as { preset_id?: string }).preset_id ?? 'sandbox').replace(/_/g, ' ').trim();
  const manifestName = manifestRaw ? manifestRaw.charAt(0).toUpperCase() + manifestRaw.slice(1) : 'Sandbox';
  const diffCount = ctx.session.currentReport.entries.length;
  sub.textContent = `${manifestName} · ${pluralize(diffCount, 'entry', 'entries')}`;
  brand.append(title, sub);

  const actions = document.createElement('div');
  actions.className = 'm2-topbar-actions';

  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'm2-icon-btn';
  saveBtn.setAttribute('aria-label', ctx.label('Save snapshot'));
  const saveIcon = createZyloIcon('save', { size: 18 });
  saveBtn.appendChild(saveIcon);
  saveBtn.addEventListener('click', () => {
    ctx.bridge.haptic('success');
    ctx.fireWireBurst('replay');
    animateZyloIconVerb(saveBtn, 'save', { reducedMotion: ctx.prefs.reducedMotion });
    const snap = ctx.session.saveSnapshot();
    const label = snap.snapshot_id.replace(/^snap_/i, 'checkpoint ');
    saveBtn.dataset['flash'] = 'true';
    setTimeout(() => { delete saveBtn.dataset['flash']; }, 900);
    ctx.toast(`Saved ${label}.`);
  });

  const cmdBtn = document.createElement('button');
  cmdBtn.type = 'button';
  cmdBtn.className = 'm2-icon-btn m2-kbd-trigger';
  cmdBtn.setAttribute('aria-label', ctx.label('Open commands'));
  const menuIcon = createZyloIcon('menu', { size: 18 });
  cmdBtn.appendChild(menuIcon);
  cmdBtn.addEventListener('click', () => {
    ctx.bridge.haptic('selection');
    ctx.openPalette();
  });

  actions.append(saveBtn, cmdBtn);
  bar.append(backBtn, brand, actions);

  // Pinned live streaming header OUTSIDE `.m2-scroll` so status never clips under topbar
  const liveHeader = document.createElement('div');
  liveHeader.className = 'm2-live-header';
  liveHeader.hidden = !ctx.streaming;
  const liveHeaderMeta = document.createElement('span');
  liveHeaderMeta.className = 'm2-live-header-text';
  liveHeaderMeta.textContent = 'Waiting on stream bytes.';
  const liveHeaderStop = document.createElement('button');
  liveHeaderStop.type = 'button';
  liveHeaderStop.className = 'm2-chip';
  liveHeaderStop.textContent = 'Stop';
  liveHeaderStop.addEventListener('click', () => {
    ctx.bridge.haptic('warning');
    ctx.abortStream();
  });
  const liveHeaderImpulse = document.createElement('div');
  liveHeaderImpulse.className = 'm2-impulse';
  const liveHeaderBar = document.createElement('span');
  liveHeaderBar.className = 'm2-impulse-bar';
  liveHeaderImpulse.appendChild(liveHeaderBar);
  liveHeader.append(liveHeaderMeta, liveHeaderStop, liveHeaderImpulse);

  // Scrollable reading area
  const scroll = document.createElement('div');
  scroll.className = 'm2-scroll m2-stage-scroll';

  const column = document.createElement('div');
  column.className = 'm2-prose-col';

  // Crystallizing World quiet context strip
  const statusStrip = document.createElement('div');
  statusStrip.className = 'm2-context-strip';
  const tierSpec = ctx.session.listLadderTiers().find((t) => t.tier === ctx.session.getActiveTier());
  const worldState = ctx.session.getWorldStateView();
  const sLeft = document.createElement('span');
  sLeft.textContent = `Tier ${ctx.session.getActiveTier()} · ${tierSpec?.label ?? 'Standard'}`;
  const sRight = document.createElement('span');
  sRight.className = 'm2-mono-num';
  sRight.textContent = `Turn ${formatCount(ctx.session.currentTurn)} · ${pluralize(worldState.total_entries, 'note')}`;
  statusStrip.append(sLeft, sRight);

  // Conditional Scene Audio/TTS bar — completely absent when no TTS pack installed
  const audioBar = document.createElement('div');
  audioBar.className = 'm2-audio-bar';
  audioBar.hidden = !ctx.bridge.hasInstalledTtsPack();
  if (!audioBar.hidden) {
    const playAudioBtn = document.createElement('button');
    playAudioBtn.type = 'button';
    playAudioBtn.className = 'm2-chip';
    playAudioBtn.textContent = 'Play scene audio';
    playAudioBtn.addEventListener('click', () => {
      const lastNarr = [...ctx.turns].reverse().find((t) => t.kind === 'narration');
      if (!lastNarr) {
        ctx.toast('No narration turn to play.');
        return;
      }
      ctx.bridge.haptic('light');
      void ctx.bridge.ttsStreamScene(lastNarr.speaker ?? 'narrator', 'default', lastNarr.body).then((res) => {
        ctx.toast(res.message);
      });
    });
    const stopAudioBtn = document.createElement('button');
    stopAudioBtn.type = 'button';
    stopAudioBtn.className = 'm2-chip';
    stopAudioBtn.textContent = 'Stop';
    stopAudioBtn.addEventListener('click', () => {
      void ctx.bridge.ttsStop();
      ctx.bridge.haptic('selection');
    });
    const audioMeta = document.createElement('span');
    audioMeta.className = 'm2-muted';
    audioMeta.textContent = 'Local voice pack ready';
    audioBar.append(playAudioBtn, stopAudioBtn, audioMeta);
  }

  // Attach delegated press-and-hold + contextmenu on narration prose containers
  const attachWordMenuGesture = (proseEl: HTMLElement, turnNum: number): void => {
    let holdTimer: ReturnType<typeof setTimeout> | null = null;
    let startX = 0;
    let startY = 0;
    let pendingWordEl: HTMLElement | null = null;

    const clearHold = (): void => {
      if (holdTimer !== null) {
        clearTimeout(holdTimer);
        holdTimer = null;
      }
      pendingWordEl = null;
    };

    const onDown = (ev: PointerEvent): void => {
      if (ev.pointerType === 'mouse' && ev.button !== 0) return;
      const target = (ev.target as HTMLElement | null)?.closest<HTMLElement>('.m2-word-tok');
      if (!target) return;
      clearHold();
      pendingWordEl = target;
      startX = ev.clientX;
      startY = ev.clientY;
      holdTimer = setTimeout(() => {
        const wordEl = pendingWordEl;
        holdTimer = null;
        if (!wordEl) return;
        const word = wordEl.dataset['word'] ?? wordEl.textContent?.trim() ?? '';
        if (!word) return;
        ctx.bridge.haptic('medium');
        openWordMenu(wordEl, word, startX, startY, turnNum);
      }, 380);
    };

    const onMove = (ev: PointerEvent): void => {
      if (holdTimer !== null && Math.hypot(ev.clientX - startX, ev.clientY - startY) > 10) {
        clearHold();
      }
    };

    const onContext = (ev: MouseEvent): void => {
      const target = (ev.target as HTMLElement | null)?.closest<HTMLElement>('.m2-word-tok');
      if (!target) return;
      ev.preventDefault();
      clearHold();
      const word = target.dataset['word'] ?? target.textContent?.trim() ?? '';
      if (!word) return;
      ctx.bridge.haptic('light');
      openWordMenu(target, word, ev.clientX, ev.clientY, turnNum);
    };

    proseEl.addEventListener('pointerdown', onDown);
    proseEl.addEventListener('pointermove', onMove);
    proseEl.addEventListener('pointerup', clearHold);
    proseEl.addEventListener('pointercancel', clearHold);
    proseEl.addEventListener('contextmenu', onContext);
    cleanups.push(() => {
      clearHold();
      proseEl.removeEventListener('pointerdown', onDown);
      proseEl.removeEventListener('pointermove', onMove);
      proseEl.removeEventListener('pointerup', clearHold);
      proseEl.removeEventListener('pointercancel', clearHold);
      proseEl.removeEventListener('contextmenu', onContext);
    });
  };

  const renderTurns = (target: HTMLElement): void => {
    target.innerHTML = '';
    if (ctx.turns.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'm2-empty-stage';

      const mark = document.createElement('div');
      mark.className = 'm2-empty-emblem';
      mark.setAttribute('aria-hidden', 'true');
      mark.innerHTML =
        '<svg viewBox="0 0 88 88" width="72" height="72" fill="none">' +
        '<circle cx="44" cy="44" r="38" stroke="rgba(242,239,233,0.12)" stroke-width="1"/>' +
        '<circle cx="44" cy="44" r="24" stroke="rgba(242,239,233,0.20)" stroke-width="1"/>' +
        '<path d="M12 44 Q44 20 76 44 Q44 68 12 44 Z" stroke="rgba(242,239,233,0.52)" stroke-width="1.2"/>' +
        '<circle cx="44" cy="44" r="7" stroke="rgba(229,169,76,0.65)" stroke-width="1.2"/>' +
        '<circle cx="44" cy="44" r="2.6" fill="#e5a94c"/>' +
        '</svg>';

      const h = document.createElement('h2');
      h.className = 'm2-empty-title';
      h.textContent = ctx.label('Empty ledger ready');
      const p = document.createElement('p');
      p.className = 'm2-empty-copy';
      p.textContent = 'Run a local model file on this device, connect a cloud API, or inspect the zero-token preview scene.';

      // 3-step Getting Started checklist
      const hasModel = ctx.session.useBuiltInLiteRt || ctx.session.lastProbe?.status === 'hired';
      const hasWorld = Object.keys(ctx.session.baseMap.nodes).length > 0;
      const hasSnap = ctx.session.snapshots.length > 0;

      const checklist = document.createElement('div');
      checklist.className = 'm2-checklist';
      checklist.setAttribute('aria-label', ctx.label('Getting started'));

      const makeCheckStep = (
        stepNum: string,
        titleText: string,
        detailText: string,
        done: boolean,
        onGo: () => void,
      ): HTMLButtonElement => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `m2-check-row${done ? ' is-done' : ''}`;
        const badge = document.createElement('span');
        badge.className = 'm2-check-dot';
        badge.textContent = done ? '✓' : stepNum;
        const meta = document.createElement('div');
        meta.className = 'm2-row-meta';
        const t = document.createElement('span');
        t.className = 'm2-row-title';
        t.textContent = titleText;
        const d = document.createElement('span');
        d.className = 'm2-row-sub';
        d.textContent = detailText;
        meta.append(t, d);
        const chev = document.createElement('span');
        chev.className = 'm2-chevron';
        chev.setAttribute('aria-hidden', 'true');
        chev.textContent = '›';
        b.append(badge, meta, chev);
        b.addEventListener('click', () => {
          ctx.bridge.haptic('selection');
          onGo();
        });
        return b;
      };

      checklist.append(
        makeCheckStep(
          '1',
          ctx.label('Connect model'),
          hasModel ? (ctx.getActiveModelLabel?.() ?? 'Engine ready') : 'On-device .litertlm file, home Wi-Fi, or Cloud API',
          hasModel,
          () => ctx.pushRoute('models'),
        ),
        makeCheckStep(
          '2',
          ctx.label('Load world or preview'),
          hasWorld ? ctx.session.baseMap.title : 'Import JSON/PNG/Markdown or mount the 0-token preview',
          hasWorld,
          () => ctx.toggleWorkbench(),
        ),
        makeCheckStep(
          '3',
          ctx.label('Save checkpoint'),
          hasSnap ? `${pluralize(ctx.session.snapshots.length, 'checkpoint')} sealed` : `Or open ${ctx.label('Terminal Mode')} for direct chat`,
          hasSnap,
          () => {
            if (!hasSnap) {
              ctx.pushRoute('terminal');
            } else {
              ctx.selectTab('ledger');
            }
          },
        ),
      );

      const row = document.createElement('div');
      row.className = 'm2-btn-row';
      const wbBtn = document.createElement('button');
      wbBtn.type = 'button';
      wbBtn.className = 'm2-btn m2-btn-primary';
      wbBtn.textContent = ctx.label('Load preview scene');
      wbBtn.addEventListener('click', () => {
        ctx.bridge.haptic('medium');
        ctx.toggleWorkbench();
      });

      const termBtn = document.createElement('button');
      termBtn.type = 'button';
      termBtn.className = 'm2-btn';
      termBtn.textContent = ctx.label('Terminal Mode');
      termBtn.addEventListener('click', () => {
        ctx.bridge.haptic('selection');
        ctx.pushRoute('terminal');
      });

      row.append(wbBtn, termBtn);
      empty.append(mark, h, p, checklist, row);
      target.appendChild(empty);
      return;
    }

    const timeline = document.createElement('div');
    timeline.className = 'm2-turns';
    const spine = document.createElement('span');
    spine.className = 'm2-spine';
    spine.setAttribute('aria-hidden', 'true');
    timeline.appendChild(spine);

    const media = getMediaState();
    ctx.turns.forEach((turn, idx) => {
      const art = document.createElement('article');
      art.className = `m2-turn is-${turn.kind}`;

      if (turn.kind === 'system') {
        const dot = document.createElement('span');
        dot.className = 'm2-system-node';
        dot.setAttribute('aria-hidden', 'true');
        art.appendChild(dot);
      } else {
        const whoKind = turn.kind === 'input' ? 'player' : 'character';
        const label = turn.speaker || (whoKind === 'player' ? media.playerName : media.characterName);
        art.appendChild(
          createAvatar(whoKind, label, () => {
            void pickLocalImageDataUrl(384, 0.82).then((url) => {
              if (!url) return;
              if (whoKind === 'player') setPlayerPortrait(url);
              else setCharacterPortrait(url);
              ctx.bridge.haptic('selection');
              renderTurns(turnsHost);
            });
          }),
        );
      }

      const content = document.createElement('div');
      content.className = 'm2-turn-body';

      const head = document.createElement('div');
      head.className = 'm2-turn-head';
      const who = document.createElement('span');
      who.className = 'm2-turn-speaker';
      who.textContent = turn.speaker ?? (turn.kind === 'system' ? ctx.label('Ledger') : turn.kind === 'input' ? media.playerName : media.characterName);
      if (turn.kind === 'narration' && idx === ctx.turns.length - 1) {
        const pin = document.createElement('span');
        pin.className = 'm2-speaker-dot';
        pin.setAttribute('aria-hidden', 'true');
        who.appendChild(pin);
      }
      const meta = document.createElement('span');
      meta.className = `m2-turn-meta${turn.accent ? ' is-accent' : ''}`;
      meta.textContent = turn.meta;
      head.append(who, meta);

      const prose = document.createElement('div');
      prose.className =
        turn.kind === 'system'
          ? 'm2-turn-system-text m2-md-host'
          : turn.kind === 'input'
            ? 'm2-turn-input-text m2-md-host'
            : 'm2-turn-prose m2-md-host';
      const turnMatch = turn.meta.match(/Turn\s+(\d+)/i);
      const turnNum = turnMatch ? Number(turnMatch[1]) : ctx.session.currentTurn;
      if (turn.kind === 'narration') {
        renderSafeMarkdownDom(prose, turn.body, { wordTokens: true, smart: true });
        attachWordMenuGesture(prose, turnNum);
      } else {
        renderSafeMarkdownDom(prose, sanitizeVisibleProse(turn.body), { wordTokens: false, smart: true });
      }
      content.append(head, prose);

      if (turn.kind === 'narration' && idx === ctx.turns.length - 1) {
        const hint = document.createElement('span');
        hint.className = 'm2-word-hint';
        hint.textContent = 'Hold any word to pin, cite, or fork.';
        content.appendChild(hint);

        const actRow = document.createElement('div');
        actRow.className = 'm2-turn-actions';
        for (const [plainLabel, fn] of [
          ['Continue', () => ctx.dispatchPrompt('Continue the scene.')],
          ['Reroll', () => ctx.dispatchPrompt('Generate an alternate beat from the same state.')],
          ['Branch', () => {
            try {
              const nextNum = ctx.session.forks.length + 1;
              ctx.session.createWhatIfFork(`fork_${nextNum}`);
              ctx.bridge.haptic('success');
              ctx.toast(`Created branch ${nextNum}.`);
            } catch (err) {
              ctx.toast(err instanceof Error ? err.message : String(err));
            }
          }],
        ] as const) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'm2-chip';
          b.textContent = ctx.label(plainLabel);
          b.addEventListener('click', () => {
            ctx.bridge.haptic('light');
            fn();
          });
          actRow.appendChild(b);
        }
        content.appendChild(actRow);
      }

      art.appendChild(content);
      timeline.appendChild(art);
    });
    target.appendChild(timeline);
  };

  const turnsHost = document.createElement('div');
  renderTurns(turnsHost);

  // Live streaming prose container inside reading column (status lives pinned above scroll)
  const liveWrap = document.createElement('div');
  liveWrap.className = 'm2-live-wrap';
  liveWrap.hidden = !ctx.streaming;
  const liveText = document.createElement('div');
  liveText.className = 'm2-turn-prose m2-md-host';
  liveWrap.appendChild(liveText);

  column.append(statusStrip, audioBar, turnsHost, liveWrap);
  scroll.appendChild(column);

  // IME-pinned composer
  const composerDock = document.createElement('div');
  composerDock.className = 'm2-composer-dock';

  const composerShell = document.createElement('form');
  composerShell.className = 'm2-composer-shell';
  composerShell.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const val = input.value.trim();
    if (!val) return;
    input.value = '';
    input.style.height = '';
    ctx.bridge.haptic('medium');
    animateZyloIconVerb(sendBtn, 'send', { reducedMotion: ctx.prefs.reducedMotion });
    ctx.dispatchPrompt(val);
  });

  const input = document.createElement('textarea');
  input.className = 'm2-composer-input';
  input.rows = 1;
  input.placeholder = 'Write an action or line…';
  input.setAttribute('aria-label', 'Message or action');
  input.setAttribute('enterkeyhint', 'send');
  input.addEventListener('input', () => {
    input.style.height = 'auto';
    input.style.height = `${Math.min(120, input.scrollHeight)}px`;
  });
  input.addEventListener('keydown', (ev: KeyboardEvent) => {
    if (ev.key === 'Enter' && !ev.shiftKey) {
      ev.preventDefault();
      composerShell.requestSubmit();
    }
  });

  const sendBtn = document.createElement('button');
  sendBtn.type = ctx.streaming ? 'button' : 'submit';
  sendBtn.className = 'm2-send-btn';
  sendBtn.setAttribute('aria-label', ctx.streaming ? 'Stop generation' : 'Send');
  sendBtn.appendChild(createZyloIcon(ctx.streaming ? 'close' : 'send', { size: 18 }));
  sendBtn.addEventListener('click', (ev) => {
    if (ctx.streaming) {
      ev.preventDefault();
      ctx.bridge.haptic('warning');
      ctx.abortStream();
    }
  });

  composerShell.append(input, sendBtn);
  composerDock.appendChild(composerShell);

  // Utility micro-row under composer: Harness dry-run / Rollback / Active model link
  const utilRow = document.createElement('div');
  utilRow.className = 'm2-stage-utils';
  const dryBtn = document.createElement('button');
  dryBtn.type = 'button';
  dryBtn.className = 'm2-util-link';
  dryBtn.textContent = ctx.label('Dry-run');
  dryBtn.addEventListener('click', () => {
    ctx.bridge.haptic('selection');
    void ctx.runDryRun(input.value.trim() || 'Inspect active scene state.');
  });
  const rbBtn = document.createElement('button');
  rbBtn.type = 'button';
  rbBtn.className = 'm2-util-link';
  const hasRollback = ctx.session.snapshots.length > 0;
  rbBtn.disabled = !hasRollback;
  rbBtn.textContent = ctx.label('Rollback');
  rbBtn.addEventListener('click', () => {
    const latest = ctx.session.snapshots[ctx.session.snapshots.length - 1];
    if (!latest) return;
    ctx.session.rollbackToSnapshot(latest.snapshot_id);
    ctx.bridge.haptic('medium');
    ctx.toast(`Restored ${latest.snapshot_id}.`);
  });
  const probeLink = document.createElement('button');
  probeLink.type = 'button';
  probeLink.className = 'm2-util-link';
  probeLink.textContent = ctx.getActiveModelLabel?.() ?? ctx.label('No model probed');
  probeLink.addEventListener('click', () => {
    ctx.bridge.haptic('selection');
    ctx.pushRoute('models');
  });
  utilRow.append(dryBtn, rbBtn, probeLink);
  composerDock.appendChild(utilRow);

  root.append(bar, liveHeader, scroll, composerDock, wordPopover);

  const onScroll = (): void => {
    bar.dataset['scrolled'] = scroll.scrollTop > 8 ? 'true' : 'false';
    closeWordPopover();
  };
  scroll.addEventListener('scroll', onScroll, { passive: true });

  return {
    element: root,
    updateStream(phase, text, statusText) {
      const active = phase === 'connecting' || phase === 'prefill' || phase === 'thinking' || phase === 'streaming';
      liveHeader.hidden = !active;
      liveHeaderMeta.textContent = statusText || phase;
      liveHeaderMeta.classList.toggle('is-shimmer', phase === 'streaming');
      liveWrap.hidden = !active && !text;
      liveWrap.dataset['phase'] = phase;
      renderSafeMarkdownDom(liveText, text, { wordTokens: false, smart: true });
      sendBtn.setAttribute('aria-label', active ? 'Stop generation' : 'Send');
      sendBtn.type = active ? 'button' : 'submit';
      sendBtn.innerHTML = '';
      sendBtn.appendChild(createZyloIcon(active ? 'close' : 'send', { size: 18 }));
      if (active) scroll.scrollTop = scroll.scrollHeight;
    },
    dispose() {
      scroll.removeEventListener('scroll', onScroll);
      closeWordPopover();
      for (const fn of cleanups) fn();
    },
  };
}
