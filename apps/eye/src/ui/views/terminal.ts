/**
 * Pure Harness / Terminal Mode View (`apps/eye/src/ui/views/terminal.ts`)
 *
 * Dedicated zero-narrative single-column chat/terminal interface per `mem_614a4468`.
 * - Zero narrative chrome, zero `bmap_empty_harness` / `deep_immersive` injection.
 * - Routes directly to the active built-in LiteRT-LM model OR configured remote API.
 * - Optional collapsible custom system prompt, Silent/Watcher switch, Markdown output
 *   with fenced code Copy buttons, Clear, Export, and return to Story App.
 */
import { mapErrorForVoice } from '../lexicon.js';
import { renderSafeMarkdownDom } from '../text-format.js';
import { createZyloIcon } from '../zylo-icons.js';
import type { M2MountedView, M2ViewContext } from './types.js';

interface TerminalMessage {
  readonly role: 'user' | 'assistant' | 'system';
  readonly text: string;
  readonly meta: string;
  readonly technical?: string;
}

const WATCHER_TERMINAL_QUIPS: readonly string[] = Object.freeze([
  'Channel clear. Zero narrative context attached.',
  'Direct harness ready. Prompt goes straight to the model.',
  'No ledger rules active in this lane.',
]);

export function mountTerminalView(ctx: M2ViewContext): M2MountedView {
  const root = document.createElement('section');
  root.className = 'm2-view m2-subview m2-terminal-view';
  root.setAttribute('aria-label', ctx.label('Terminal Mode'));

  let messages: TerminalMessage[] = [];
  let systemPrompt = '';
  let silentMode = ctx.prefs.onboardingTrack !== 'guided';
  let busy = false;
  let liveAssistantText = '';
  let liveStatus = '';
  let disposed = false;

  const bar = document.createElement('header');
  bar.className = 'm2-topbar';
  const backBtn = document.createElement('button');
  backBtn.type = 'button';
  backBtn.className = 'm2-icon-btn';
  backBtn.setAttribute('aria-label', ctx.label('Back'));
  backBtn.appendChild(createZyloIcon('back', { size: 18 }));
  backBtn.addEventListener('click', () => {
    ctx.bridge.haptic('selection');
    ctx.popRoute();
  });

  const titles = document.createElement('div');
  titles.className = 'm2-topbar-titles';
  const h1 = document.createElement('h1');
  h1.className = 'm2-title';
  h1.textContent = ctx.label('Terminal Mode');
  const sub = document.createElement('span');
  sub.className = 'm2-subtitle';
  const updateModelBadge = (): void => {
    const modelLabel = ctx.getActiveModelLabel?.() ?? 'No model';
    sub.textContent = `${modelLabel} · ${silentMode ? 'Silent' : 'Watcher'}`;
  };
  updateModelBadge();
  titles.append(h1, sub);

  const actions = document.createElement('div');
  actions.className = 'm2-topbar-actions';
  const modelsBtn = document.createElement('button');
  modelsBtn.type = 'button';
  modelsBtn.className = 'm2-chip';
  modelsBtn.textContent = 'Model';
  modelsBtn.addEventListener('click', () => {
    ctx.bridge.haptic('selection');
    ctx.pushRoute('models');
  });
  actions.append(modelsBtn);
  bar.append(backBtn, titles, actions);

  // Pinned live generation status header outside scroll area
  const liveHeader = document.createElement('div');
  liveHeader.className = 'm2-live-header';
  liveHeader.hidden = true;
  const liveHeaderText = document.createElement('span');
  liveHeaderText.className = 'm2-live-header-text';
  const liveStopBtn = document.createElement('button');
  liveStopBtn.type = 'button';
  liveStopBtn.className = 'm2-chip';
  liveStopBtn.textContent = 'Stop';
  liveStopBtn.addEventListener('click', () => {
    ctx.session.cancelActiveStream();
    busy = false;
    liveHeader.hidden = true;
    ctx.toast('Stopped.');
    renderMessages();
  });
  liveHeader.append(liveHeaderText, liveStopBtn);

  const scroll = document.createElement('div');
  scroll.className = 'm2-scroll m2-stage-scroll';
  const inner = document.createElement('div');
  inner.className = 'm2-prose-col m2-terminal-col';

  // Toolbar controls
  const tools = document.createElement('div');
  tools.className = 'm2-btn-row m2-terminal-tools';

  const voiceBtn = document.createElement('button');
  voiceBtn.type = 'button';
  voiceBtn.className = 'm2-chip';
  voiceBtn.textContent = silentMode ? 'Watcher off' : 'Watcher on';
  voiceBtn.setAttribute('aria-pressed', String(!silentMode));
  voiceBtn.addEventListener('click', () => {
    silentMode = !silentMode;
    voiceBtn.textContent = silentMode ? 'Watcher off' : 'Watcher on';
    voiceBtn.setAttribute('aria-pressed', String(!silentMode));
    updateModelBadge();
    if (!silentMode) {
      const line = WATCHER_TERMINAL_QUIPS[messages.length % WATCHER_TERMINAL_QUIPS.length]!;
      ctx.toast(line);
    }
  });

  const storyBtn = document.createElement('button');
  storyBtn.type = 'button';
  storyBtn.className = 'm2-chip';
  storyBtn.textContent = ctx.label('Stage');
  storyBtn.addEventListener('click', () => {
    ctx.bridge.haptic('selection');
    ctx.selectTab('stage');
  });

  const exportBtn = document.createElement('button');
  exportBtn.type = 'button';
  exportBtn.className = 'm2-chip';
  exportBtn.textContent = 'Export';
  exportBtn.addEventListener('click', () => {
    if (messages.length === 0) {
      ctx.toast('Nothing to export yet.');
      return;
    }
    const md = messages.map((m) => `### ${m.role.toUpperCase()} (${m.meta})\n\n${m.text}`).join('\n\n---\n\n');
    void (async () => {
      if (ctx.bridge.isNative) {
        const ok = await ctx.bridge.safExportText('zylo-terminal.md', 'text/markdown', md);
        ctx.toast(ok ? 'Exported transcript.' : 'Export canceled.');
      } else {
        const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'zylo-terminal.md';
        a.click();
        URL.revokeObjectURL(url);
        ctx.toast('Downloaded transcript.');
      }
    })();
  });

  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = 'm2-chip';
  clearBtn.textContent = 'Clear';
  clearBtn.addEventListener('click', () => {
    messages = [];
    liveAssistantText = '';
    renderMessages();
    ctx.toast('Transcript cleared.');
  });

  tools.append(voiceBtn, storyBtn, exportBtn, clearBtn);

  // Optional collapsible system prompt
  const sysDetails = document.createElement('details');
  sysDetails.className = 'm2-details m2-group';
  const sysSummary = document.createElement('summary');
  sysSummary.className = 'm2-details-summary';
  sysSummary.textContent = 'Optional system prompt (empty by default)';
  const sysBody = document.createElement('div');
  sysBody.className = 'm2-form-pad';
  const sysArea = document.createElement('textarea');
  sysArea.className = 'm2-input m2-textarea';
  sysArea.rows = 3;
  sysArea.placeholder = 'Optional instructions sent only in this view…';
  sysArea.setAttribute('aria-label', 'Optional system prompt');
  sysArea.addEventListener('input', () => {
    systemPrompt = sysArea.value;
  });
  sysBody.appendChild(sysArea);
  sysDetails.append(sysSummary, sysBody);

  const feed = document.createElement('div');
  feed.className = 'm2-terminal-feed';

  const renderMessages = (): void => {
    feed.innerHTML = '';
    if (messages.length === 0 && !busy) {
      const empty = document.createElement('div');
      empty.className = 'm2-group m2-form-pad';
      const title = document.createElement('span');
      title.className = 'm2-row-title';
      title.textContent = silentMode
        ? 'Direct model chat ready.'
        : WATCHER_TERMINAL_QUIPS[0]!;
      const note = document.createElement('p');
      note.className = 'm2-muted';
      note.textContent = 'No world state, story rules, or ledger context is injected here. Markdown and fenced code blocks render cleanly.';
      empty.append(title, note);
      feed.appendChild(empty);
      return;
    }

    for (const msg of messages) {
      const card = document.createElement('article');
      card.className = `m2-terminal-msg is-${msg.role}`;
      const meta = document.createElement('div');
      meta.className = 'm2-turn-meta';
      meta.textContent = `${msg.role === 'user' ? 'You' : msg.role === 'assistant' ? 'Model' : 'Notice'} · ${msg.meta}`;
      const body = document.createElement('div');
      body.className = 'm2-md-host';
      if (msg.role === 'assistant') {
        renderSafeMarkdownDom(body, msg.text, { wordTokens: false, smart: false });
      } else {
        body.textContent = msg.text;
      }
      card.append(meta, body);

      if (msg.technical) {
        const det = document.createElement('details');
        det.className = 'm2-details-inline';
        const sum = document.createElement('summary');
        sum.textContent = 'Technical details';
        const pre = document.createElement('code');
        pre.className = 'm2-tech-code';
        pre.textContent = msg.technical;
        det.append(sum, pre);
        card.appendChild(det);
      }
      feed.appendChild(card);
    }

    if (busy) {
      const liveCard = document.createElement('article');
      liveCard.className = 'm2-terminal-msg is-assistant is-streaming';
      const meta = document.createElement('div');
      meta.className = 'm2-turn-meta is-accent';
      meta.textContent = liveStatus || 'Generating…';
      const body = document.createElement('div');
      body.className = 'm2-md-host';
      if (liveAssistantText) {
        renderSafeMarkdownDom(body, liveAssistantText, { wordTokens: false, smart: false });
      } else {
        body.textContent = 'Waiting on stream bytes…';
      }
      liveCard.append(meta, body);
      feed.appendChild(liveCard);
    }
    scroll.scrollTop = scroll.scrollHeight;
  };

  renderMessages();
  inner.append(tools, sysDetails, feed);
  scroll.appendChild(inner);

  // Composer dock
  const dock = document.createElement('div');
  dock.className = 'm2-composer-dock';
  const form = document.createElement('form');
  form.className = 'm2-composer-shell';
  const input = document.createElement('textarea');
  input.className = 'm2-composer-input';
  input.rows = 1;
  input.placeholder = 'Message model directly…';
  input.setAttribute('aria-label', 'Terminal prompt');
  input.setAttribute('enterkeyhint', 'send');
  input.addEventListener('input', () => {
    input.style.height = 'auto';
    input.style.height = `${Math.min(120, input.scrollHeight)}px`;
  });
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' && !ev.shiftKey) {
      ev.preventDefault();
      form.requestSubmit();
    }
  });

  const sendBtn = document.createElement('button');
  sendBtn.type = 'submit';
  sendBtn.className = 'm2-send-btn';
  sendBtn.setAttribute('aria-label', 'Send prompt');
  sendBtn.appendChild(createZyloIcon('send', { size: 18 }));

  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    if (busy) {
      ctx.session.cancelActiveStream();
      busy = false;
      liveHeader.hidden = true;
      renderMessages();
      return;
    }
    const prompt = input.value.trim();
    if (!prompt) return;
    input.value = '';
    input.style.height = '';

    messages.push({ role: 'user', text: prompt, meta: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) });

    const useLocal = ctx.session.useBuiltInLiteRt && ctx.bridge.isNative;
    const probe = ctx.session.lastProbe;
    if (!useLocal && (!probe || probe.status !== 'hired')) {
      messages.push({
        role: 'system',
        text: 'No active engine is connected. Pick a local .litertlm model file or connect an API in Models.',
        meta: 'Unconfigured',
      });
      renderMessages();
      return;
    }

    busy = true;
    liveAssistantText = '';
    liveStatus = useLocal ? 'Starting local engine…' : 'Connecting…';
    liveHeader.hidden = false;
    liveHeaderText.textContent = liveStatus;
    sendBtn.setAttribute('aria-label', 'Stop generation');
    sendBtn.innerHTML = '';
    sendBtn.appendChild(createZyloIcon('close', { size: 18 }));
    renderMessages();

    const onState = (st: { phase: string; detail?: string }): void => {
      if (disposed) return;
      liveStatus = st.detail ?? st.phase;
      liveHeaderText.textContent = liveStatus;
      renderMessages();
    };
    const onDelta = (d: string): void => {
      if (disposed) return;
      liveAssistantText += d;
      liveHeaderText.textContent = useLocal ? 'Streaming on device' : 'Streaming';
      renderMessages();
    };

    const runPromise = useLocal
      ? ctx.session.runLiteRtLocalTurn({
          promptText: prompt,
          systemPrompt,
          enableThinking: ctx.session.localEngineThinking,
          onState,
          onVisibleDelta: onDelta,
        })
      : (() => {
          const model =
            ctx.session.selectedModelId?.trim() ||
            probe!.models[0] ||
            'local-model';
          const url =
            probe!.runtime === 'ollama'
              ? `${probe!.base_url}/api/chat`
              : `${probe!.base_url}/chat/completions`;
          return ctx.session.runLiveStreamTurn({
            url,
            runtime: probe!.runtime,
            model,
            promptText: prompt,
            systemPromptOverride: systemPrompt,
            onState,
            onVisibleDelta: onDelta,
          });
        })();

    void runPromise.then((res) => {
      if (disposed) return;
      busy = false;
      liveHeader.hidden = true;
      sendBtn.setAttribute('aria-label', 'Send prompt');
      sendBtn.innerHTML = '';
      sendBtn.appendChild(createZyloIcon('send', { size: 18 }));
      if (res.ok) {
        messages.push({
          role: 'assistant',
          text: res.text || liveAssistantText,
          meta: `${res.runtime} · ${Math.round(res.elapsed_ms / 100) / 10}s`,
        });
      } else {
        const mapped = mapErrorForVoice(res.error_code, res.error_message ?? 'Request failed', ctx.prefs.observerLexicon);
        messages.push({
          role: 'system',
          text: `${mapped.title}. ${mapped.summary}`,
          meta: 'Stopped',
          technical: mapped.technical,
        });
      }
      liveAssistantText = '';
      updateModelBadge();
      renderMessages();
    });
  });

  form.append(input, sendBtn);
  dock.appendChild(form);
  root.append(bar, liveHeader, scroll, dock);

  return {
    element: root,
    dispose() {
      disposed = true;
    },
  };
}
