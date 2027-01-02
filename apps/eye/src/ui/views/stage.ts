/**
 * M2 Stage View (`apps/eye/src/ui/views/stage.ts`) — Book-grade Reading Room
 *
 * First-class home destination designed for one-handed late-night reading:
 * - Ruleset Manifest badge + quiet Crystallizing World diff strip.
 * - Vertical spine with editable player/character squircle portraits.
 * - Conditional Scene Audio/TTS rail (HIDDEN completely when no TTS pack installed).
 * - IME-pinned composer + inverted bone-paper send trigger + honest 2px impulse rail.
 * - Empty App default with clear invitation + opt-in zero-token Workbench preview.
 */
import { getMediaState, pickLocalImageDataUrl, setCharacterPortrait, setPlayerPortrait } from '../media-slots.js';
import { formatCount, smartPunctuation } from '../text-format.js';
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
  root.setAttribute('aria-label', 'Reading Room');

  // Top App Bar
  const bar = document.createElement('header');
  bar.className = 'm2-topbar';

  const backBtn = document.createElement('button');
  backBtn.type = 'button';
  backBtn.className = 'm2-icon-btn';
  backBtn.setAttribute('aria-label', 'Return to hub');
  backBtn.appendChild(createZyloIcon('back', { size: 18 }));
  backBtn.addEventListener('click', () => {
    ctx.bridge.haptic('selection');
    ctx.goHome();
  });

  const brand = document.createElement('div');
  brand.className = 'm2-topbar-titles';
  const title = document.createElement('h1');
  title.className = 'm2-title';
  title.textContent = ctx.session.baseMap.title || 'Stage';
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
  saveBtn.setAttribute('aria-label', 'Save snapshot');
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
  cmdBtn.setAttribute('aria-label', 'Open commands');
  const menuIcon = createZyloIcon('menu', { size: 18 });
  cmdBtn.appendChild(menuIcon);
  cmdBtn.addEventListener('click', () => {
    ctx.bridge.haptic('selection');
    ctx.openPalette();
  });

  actions.append(saveBtn, cmdBtn);
  bar.append(backBtn, brand, actions);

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
  sRight.textContent = `Turn ${formatCount(ctx.session.currentTurn)} · ${pluralize(worldState.total_entries, 'canon note')}`;
  statusStrip.append(sLeft, sRight);

  // Conditional Scene Audio/TTS bar — completely absent when no TTS pack installed!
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
      h.textContent = 'Empty ledger ready';
      const p = document.createElement('p');
      p.className = 'm2-empty-copy';
      p.textContent = 'Connect a local or API model in Settings, or load the zero-token preview scene to inspect the reading room.';
      const row = document.createElement('div');
      row.className = 'm2-btn-row';

      const wbBtn = document.createElement('button');
      wbBtn.type = 'button';
      wbBtn.className = 'm2-btn m2-btn-primary';
      wbBtn.textContent = 'Load preview scene';
      wbBtn.addEventListener('click', () => {
        ctx.bridge.haptic('medium');
        ctx.toggleWorkbench();
      });

      const modelsBtn = document.createElement('button');
      modelsBtn.type = 'button';
      modelsBtn.className = 'm2-btn';
      modelsBtn.textContent = 'Models and seals';
      modelsBtn.addEventListener('click', () => {
        ctx.bridge.haptic('selection');
        ctx.pushRoute('models');
      });

      row.append(wbBtn, modelsBtn);
      empty.append(mark, h, p, row);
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
      who.textContent = turn.speaker ?? (turn.kind === 'system' ? 'Ledger' : turn.kind === 'input' ? media.playerName : media.characterName);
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

      const prose = document.createElement('p');
      prose.className = turn.kind === 'system' ? 'm2-turn-system-text' : turn.kind === 'input' ? 'm2-turn-input-text' : 'm2-turn-prose';
      prose.textContent = smartPunctuation(turn.body);
      content.append(head, prose);

      if (turn.kind === 'narration' && idx === ctx.turns.length - 1) {
        const actRow = document.createElement('div');
        actRow.className = 'm2-turn-actions';
        for (const [label, fn] of [
          ['Continue', () => ctx.dispatchPrompt('Continue the scene.')],
          ['Reroll', () => ctx.dispatchPrompt('Generate an alternate beat from the same state.')],
          ['Branch', () => {
            try {
              const nextNum = ctx.session.forks.length + 1;
              ctx.session.createWhatIfFork(`fork_${nextNum}`);
              ctx.bridge.haptic('success');
              ctx.toast(`Created Branch ${nextNum}.`);
            } catch (err) {
              ctx.toast(err instanceof Error ? err.message : String(err));
            }
          }],
        ] as const) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'm2-chip';
          b.textContent = label;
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

  // Live streaming panel (honest 2px impulse rail — zero synthetic %)
  const liveWrap = document.createElement('div');
  liveWrap.className = 'm2-live-wrap';
  liveWrap.hidden = !ctx.streaming;
  const liveMeta = document.createElement('div');
  liveMeta.className = 'm2-live-meta';
  liveMeta.textContent = 'Waiting on stream bytes.';
  const impulse = document.createElement('div');
  impulse.className = 'm2-impulse';
  const impulseBar = document.createElement('span');
  impulseBar.className = 'm2-impulse-bar';
  impulse.appendChild(impulseBar);
  const liveText = document.createElement('p');
  liveText.className = 'm2-turn-prose';
  liveWrap.append(liveMeta, impulse, liveText);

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

  // Utility micro-row under composer: Harness dry-run / Rollback
  const utilRow = document.createElement('div');
  utilRow.className = 'm2-stage-utils';
  const dryBtn = document.createElement('button');
  dryBtn.type = 'button';
  dryBtn.className = 'm2-util-link';
  dryBtn.textContent = 'Dry-run';
  dryBtn.addEventListener('click', () => {
    ctx.bridge.haptic('selection');
    void ctx.runDryRun(input.value.trim() || 'Inspect active scene state.');
  });
  const rbBtn = document.createElement('button');
  rbBtn.type = 'button';
  rbBtn.className = 'm2-util-link';
  const hasRollback = ctx.session.snapshots.length > 0;
  rbBtn.disabled = !hasRollback;
  rbBtn.textContent = 'Rollback';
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
  probeLink.textContent = ctx.session.lastProbe?.status === 'hired'
    ? `Model: ${ctx.session.lastProbe.models[0] ?? 'connected'}`
    : 'No model probed';
  probeLink.addEventListener('click', () => {
    ctx.bridge.haptic('selection');
    ctx.pushRoute('models');
  });
  utilRow.append(dryBtn, rbBtn, probeLink);
  composerDock.appendChild(utilRow);

  root.append(bar, scroll, composerDock);

  // Scroll-linked subtle top bar separation (no JS scroll library)
  const onScroll = (): void => {
    bar.dataset['scrolled'] = scroll.scrollTop > 8 ? 'true' : 'false';
  };
  scroll.addEventListener('scroll', onScroll, { passive: true });

  return {
    element: root,
    updateStream(phase, text, statusText) {
      const active = phase === 'connecting' || phase === 'prefill' || phase === 'thinking' || phase === 'streaming';
      liveWrap.hidden = !active && !text;
      liveWrap.dataset['phase'] = phase;
      liveMeta.textContent = statusText || phase;
      liveMeta.classList.toggle('is-shimmer', phase === 'streaming');
      liveText.textContent = smartPunctuation(text);
      sendBtn.setAttribute('aria-label', active ? 'Stop generation' : 'Send');
      sendBtn.type = active ? 'button' : 'submit';
      sendBtn.innerHTML = '';
      sendBtn.appendChild(createZyloIcon(active ? 'close' : 'send', { size: 18 }));
      if (active) scroll.scrollTop = scroll.scrollHeight;
    },
    dispose() {
      scroll.removeEventListener('scroll', onScroll);
    },
  };
}
