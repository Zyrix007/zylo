/**
 * Calm dimmed reading surface & play controls (ac_1, ac_2b, ac_5, ac_5b, B3, B6).
 *
 * - White-impulse status text bound STRICTLY to real `sse-client` states (zero synthetic `%`).
 * - Exposed `AbortController` cancel button for 60-70s+ silent-thinking pauses.
 * - Dual-Projection badge displays exact engine counts (`withheld`, `clinical`) only.
 * - Zero-Token Replay stepper & Dry-Run payload viewer (zero network, zero tokens).
 * - IME-safe Enter-to-submit handling (`isComposing` guard).
 */
import type { BridgeTurnResult } from 'zylo-bridge';
import type { StreamStateEvent } from '../adapters/sse-client.js';
import type { DualProjectionSummary } from '../adapters/engine-session.js';
import { A11Y_COPY, LIFECYCLE_COPY } from './observer-copy-b.js';

/**
 * Formats an honest stream phase string with zero synthetic percentage.
 */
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

export interface PlayViewCallbacks {
  readonly onDispatch: (promptText: string) => void;
  readonly onAbort: () => void;
  readonly onDryRun: (promptText: string) => void;
  readonly onReplayStep: () => void;
  readonly onReplayReset: () => void;
}

export interface PlayViewController {
  setLogText(text: string): void;
  appendLogLine(line: string): void;
  setStreamState(ev: StreamStateEvent | null): void;
  setProjectionBadge(summary: DualProjectionSummary | null): void;
  setDryRunResult(res: BridgeTurnResult | null): void;
  setOffline(offline: boolean): void;
  setRefusal(refused: boolean): void;
  dispose(): void;
}

export function mountPlayView(host: HTMLElement, callbacks: PlayViewCallbacks): PlayViewController {
  const panel = document.createElement('section');
  panel.className = 'eye-panel eye-play-surface';
  panel.dataset['surface'] = 'play';
  panel.setAttribute('aria-label', LIFECYCLE_COPY.play_heading);

  const headerRow = document.createElement('div');
  headerRow.className = 'eye-row eye-row-between';

  const heading = document.createElement('h2');
  heading.className = 'eye-panel-title';
  heading.textContent = LIFECYCLE_COPY.play_heading;

  const badge = document.createElement('span');
  badge.className = 'eye-node-chip';
  badge.dataset['role'] = 'dual-projection-badge';
  badge.textContent = formatDualProjectionBadge(null);
  headerRow.append(heading, badge);

  const statusLine = document.createElement('div');
  statusLine.className = 'eye-stream-bar';
  statusLine.setAttribute('role', 'status');
  statusLine.setAttribute('aria-live', 'polite');
  statusLine.textContent = formatHonestStreamStatus(null);

  const banner = document.createElement('div');
  banner.className = 'eye-banner';
  banner.hidden = true;

  const log = document.createElement('pre');
  log.className = 'eye-reading-log';
  log.setAttribute('role', 'log');
  log.setAttribute('aria-live', 'polite');
  log.textContent = 'Ledger ready. Zero tokens spent.';

  const dryRunPre = document.createElement('pre');
  dryRunPre.className = 'eye-payload-preview';
  dryRunPre.hidden = true;
  dryRunPre.setAttribute('aria-label', 'Dry-run outbound payload');

  const composer = document.createElement('textarea');
  composer.className = 'eye-composer';
  composer.rows = 3;
  composer.placeholder = 'Enter turn input.';
  composer.setAttribute('aria-label', LIFECYCLE_COPY.play_composer_label);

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
      if (composer.value.trim()) {
        callbacks.onDispatch(composer.value.trim());
      }
    }
  });

  const makeBtn = (label: string, onClick: () => void): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'eye-btn';
    b.textContent = label;
    b.addEventListener('click', onClick);
    return b;
  };

  const btnSend = makeBtn(LIFECYCLE_COPY.play_send, () => {
    if (composer.value.trim()) callbacks.onDispatch(composer.value.trim());
  });
  const btnAbort = makeBtn(LIFECYCLE_COPY.play_cancel, callbacks.onAbort);
  btnAbort.dataset['role'] = 'abort-stream';
  const btnDryRun = makeBtn(LIFECYCLE_COPY.play_dry_run, () => {
    callbacks.onDryRun(composer.value.trim() || 'Inspect active scene state.');
  });
  const btnReplay = makeBtn(LIFECYCLE_COPY.play_replay_step, callbacks.onReplayStep);
  const btnReplayReset = makeBtn(LIFECYCLE_COPY.play_replay_reset, callbacks.onReplayReset);

  const actions = document.createElement('div');
  actions.className = 'eye-row';
  actions.append(btnSend, btnAbort, btnDryRun, btnReplay, btnReplayReset);

  panel.append(headerRow, statusLine, banner, log, composer, actions, dryRunPre);
  host.appendChild(panel);

  return {
    setLogText(text: string): void {
      log.textContent = text;
    },
    appendLogLine(line: string): void {
      log.textContent = log.textContent ? `${log.textContent}\n${line}` : line;
    },
    setStreamState(ev: StreamStateEvent | null): void {
      statusLine.textContent = formatHonestStreamStatus(ev);
      const active =
        ev?.phase === 'connecting' ||
        ev?.phase === 'prefill' ||
        ev?.phase === 'thinking' ||
        ev?.phase === 'streaming';
      btnAbort.disabled = !active;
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
      panel.remove();
    },
  };
}
