/**
 * M3 Sync, Portable Skill Export & Live LAN Broadcast View
 * (`apps/eye/src/ui/views/sync.ts`)
 *
 * - Optional GitHub-only OAuth Device Flow (`client_id` only, zero `client_secret`)
 *   with live polling honoring `slow_down` intervals and private-repo Contents API sync.
 * - Export portable PCM `SKILL.md` (SAF export on Android, download on web).
 * - Zylo Live LAN Read-Only Broadcast (T2 byte-only SSE fan-out, `_zylo._tcp.` NSD).
 */
import type { LanBroadcastStatus, LanPeerEvent } from '../../native/bridge.js';
import { formatRelativeTime } from '../text-format.js';
import { createZyloIcon } from '../zylo-icons.js';
import type { M2MountedView, M2ViewContext } from './types.js';

export function mountSyncView(ctx: M2ViewContext): M2MountedView {
  const root = document.createElement('section');
  root.className = 'm2-view m2-subview';
  root.setAttribute('aria-label', ctx.label('Sync'));

  const bar = document.createElement('header');
  bar.className = 'm2-topbar';
  const backBtn = document.createElement('button');
  backBtn.type = 'button';
  backBtn.className = 'm2-icon-btn';
  backBtn.setAttribute('aria-label', 'Back');
  backBtn.appendChild(createZyloIcon('back', { size: 18 }));
  backBtn.addEventListener('click', () => { ctx.bridge.haptic('selection'); ctx.popRoute(); });
  const titles = document.createElement('div');
  titles.className = 'm2-topbar-titles';
  const h1 = document.createElement('h1');
  h1.className = 'm2-title';
  h1.textContent = ctx.label('Sync');
  const sub = document.createElement('span');
  sub.className = 'm2-subtitle';
  sub.textContent = 'Private GitHub Device Flow, portable skill export, and LAN broadcast';
  titles.append(h1, sub);
  bar.append(backBtn, titles);

  const scroll = document.createElement('div');
  scroll.className = 'm2-scroll';
  const inner = document.createElement('div');
  inner.className = 'm2-content';
  scroll.appendChild(inner);

  const statusCard = document.createElement('div');
  statusCard.className = 'm2-group';
  const deviceBox = document.createElement('div');
  deviceBox.className = 'm2-group m2-form-pad';
  deviceBox.hidden = true;

  let disposed = false;
  let pollTimer: ReturnType<typeof setTimeout> | null = null;
  let pollIntervalSec = 5;
  let savedClientId = '';
  let savedRepo = 'zylo-private-ledger';
  const discoveredPeers = new Map<string, LanPeerEvent>();

  const stopPolling = (): void => {
    if (pollTimer !== null) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
  };

  const schedulePoll = (delaySec: number): void => {
    stopPolling();
    pollTimer = setTimeout(() => {
      if (disposed) return;
      void ctx.bridge.syncGithubDevicePoll().then(async (outcome) => {
        if (disposed) return;
        if (outcome.status === 'authorized') {
          deviceBox.hidden = true;
          ctx.bridge.haptic('success');
          ctx.toast('GitHub connected. Token stored in hardware vault.');
          await renderStatus();
        } else if (outcome.status === 'pending' || outcome.status === 'slow_down') {
          pollIntervalSec = Math.max(5, outcome.intervalSec ?? pollIntervalSec);
          schedulePoll(pollIntervalSec);
        } else {
          ctx.toast(outcome.message);
          deviceBox.hidden = true;
        }
      });
    }, delaySec * 1000);
  };

  const renderStatus = async (): Promise<void> => {
    const st = await ctx.bridge.syncStatus();
    if (disposed) return;
    statusCard.innerHTML = '';

    const row = document.createElement('div');
    row.className = 'm2-row';
    const meta = document.createElement('div');
    meta.className = 'm2-row-meta';
    const t = document.createElement('span');
    t.className = 'm2-row-title';
    t.textContent = st.connected ? st.repo ?? 'Private repository connected' : 'Local-only mode';
    const s = document.createElement('span');
    s.className = 'm2-row-sub';
    s.textContent = st.connected
      ? `Last synced ${st.lastSyncedAt ? formatRelativeTime(st.lastSyncedAt) : 'never'} · secret scanner active`
      : 'No account required. World ledgers stay on device unless you opt in.';
    meta.append(t, s);
    const badge = document.createElement('span');
    badge.className = `m2-badge${st.connected ? ' is-gold' : ''}`;
    badge.textContent = st.connected ? 'Connected' : 'Offline';
    row.append(meta, badge);
    statusCard.appendChild(row);

    const form = document.createElement('div');
    form.className = 'm2-form-pad';

    if (!st.connected) {
      const disclosure = document.createElement('p');
      disclosure.className = 'm2-muted';
      disclosure.textContent =
        'No built-in GitHub OAuth client_id is embedded in this release. Your worlds stay strictly local unless you supply your own GitHub OAuth App client_id (Device Flow enabled, zero secret required).';

      const adv = document.createElement('details');
      adv.className = 'm2-details';
      const advSum = document.createElement('summary');
      advSum.className = 'm2-details-summary';
      advSum.textContent = 'Connect your own GitHub OAuth App (advanced)';

      const advBody = document.createElement('div');
      advBody.className = 'm2-stack-xs';

      const clientInput = document.createElement('input');
      clientInput.type = 'text';
      clientInput.className = 'm2-input';
      clientInput.placeholder = 'GitHub OAuth App client_id (no secret needed)';
      clientInput.value = savedClientId;
      clientInput.setAttribute('aria-label', 'GitHub OAuth client ID');

      const repoInput = document.createElement('input');
      repoInput.type = 'text';
      repoInput.className = 'm2-input';
      repoInput.placeholder = 'zylo-private-ledger';
      repoInput.value = savedRepo;
      repoInput.setAttribute('aria-label', 'Private repository name');

      const btnRow = document.createElement('div');
      btnRow.className = 'm2-btn-row';
      const ghBtn = document.createElement('button');
      ghBtn.type = 'button';
      ghBtn.className = 'm2-btn m2-btn-primary';
      ghBtn.textContent = 'Start GitHub Device Flow';
      ghBtn.addEventListener('click', () => {
        savedClientId = clientInput.value.trim();
        savedRepo = repoInput.value.trim() || 'zylo-private-ledger';
        if (!savedClientId) {
          ctx.toast('Enter your GitHub OAuth App client_id first.');
          return;
        }
        ctx.bridge.haptic('medium');
        void (async () => {
          await ctx.bridge.syncGithubConfigure(savedClientId, savedRepo);
          const ch = await ctx.bridge.syncGithubDeviceStart(savedClientId);
          deviceBox.innerHTML = '';
          deviceBox.hidden = false;
          if (ch.supported && ch.userCode) {
            const label = document.createElement('p');
            label.className = 'm2-muted';
            label.textContent = `Enter this code at ${ch.verificationUri}. Polling updates automatically.`;
            const codeEl = document.createElement('div');
            codeEl.className = 'm2-device-code';
            codeEl.textContent = ch.userCode;
            const openBtn = document.createElement('button');
            openBtn.type = 'button';
            openBtn.className = 'm2-btn m2-btn-primary';
            openBtn.textContent = 'Open GitHub device page';
            openBtn.addEventListener('click', () => {
              void ctx.bridge.openExternalUrl(ch.verificationUri);
            });
            const cancelBtn = document.createElement('button');
            cancelBtn.type = 'button';
            cancelBtn.className = 'm2-btn m2-btn-ghost';
            cancelBtn.textContent = 'Cancel';
            cancelBtn.addEventListener('click', () => {
              stopPolling();
              deviceBox.hidden = true;
            });
            const bRow = document.createElement('div');
            bRow.className = 'm2-btn-row';
            bRow.append(openBtn, cancelBtn);
            deviceBox.append(label, codeEl, bRow);
            pollIntervalSec = 5;
            schedulePoll(pollIntervalSec);
          } else {
            const msg = document.createElement('p');
            msg.className = 'm2-muted';
            msg.textContent = ctx.bridge.isNative
              ? 'Verify that Device Flow is enabled on your GitHub OAuth App.'
              : 'GitHub OAuth Device Flow requires the Android app. Zero server secret is embedded in Zylo.';
            deviceBox.appendChild(msg);
          }
        })();
      });
      btnRow.appendChild(ghBtn);
      advBody.append(clientInput, repoInput, btnRow);
      adv.append(advSum, advBody);
      form.append(disclosure, adv);
    } else {
      const btnRow = document.createElement('div');
      btnRow.className = 'm2-btn-row';
      const pushBtn = document.createElement('button');
      pushBtn.type = 'button';
      pushBtn.className = 'm2-btn m2-btn-primary';
      pushBtn.textContent = 'Sync now';
      pushBtn.addEventListener('click', () => {
        ctx.bridge.haptic('medium');
        void ctx.bridge.syncPushNow(savedRepo).then(async (res) => {
          ctx.toast(res.message);
          await renderStatus();
        });
      });
      const dcBtn = document.createElement('button');
      dcBtn.type = 'button';
      dcBtn.className = 'm2-btn m2-btn-ghost';
      dcBtn.textContent = 'Disconnect';
      dcBtn.addEventListener('click', () => {
        stopPolling();
        void ctx.bridge.syncGithubDisconnect().then(async () => {
          ctx.toast('GitHub token removed from vault.');
          await renderStatus();
        });
      });
      btnRow.append(pushBtn, dcBtn);
      form.appendChild(btnRow);
    }

    statusCard.appendChild(form);
  };

  // Portable PCM SKILL.md export
  const skillLabel = document.createElement('h2');
  skillLabel.className = 'm2-section-label';
  skillLabel.textContent = 'Portable ledger skill';
  const skillCard = document.createElement('div');
  skillCard.className = 'm2-group m2-form-pad';
  const skillNote = document.createElement('p');
  skillNote.className = 'm2-muted';
  skillNote.textContent = 'Export a plain SKILL.md so CLI or desktop agents can pull and commit against your Git ledger without running an MCP server.';
  const exportBtn = document.createElement('button');
  exportBtn.type = 'button';
  exportBtn.className = 'm2-btn';
  exportBtn.textContent = 'Export SKILL.md';
  exportBtn.addEventListener('click', () => {
    ctx.bridge.haptic('light');
    void ctx.bridge.syncExportSkill(ctx.session.baseMap.title).then(async (md) => {
      if (ctx.bridge.isNative) {
        const ok = await ctx.bridge.safExportText('SKILL.md', 'text/markdown', md);
        ctx.toast(ok ? 'Exported SKILL.md.' : 'Export canceled.');
      } else {
        const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'SKILL.md';
        a.click();
        URL.revokeObjectURL(url);
        ctx.toast('Downloaded SKILL.md.');
      }
    });
  });
  skillCard.append(skillNote, exportBtn);

  // Zylo Live LAN Read-Only Broadcast + NSD discovery
  const lanLabel = document.createElement('h2');
  lanLabel.className = 'm2-section-label';
  lanLabel.textContent = 'Zylo Live LAN (read-only)';
  const lanCard = document.createElement('div');
  lanCard.className = 'm2-group';
  const peersBox = document.createElement('div');
  peersBox.className = 'm2-form-pad';

  const renderLan = (st: LanBroadcastStatus): void => {
    lanCard.innerHTML = '';
    const r = document.createElement('div');
    r.className = 'm2-row';
    const meta = document.createElement('div');
    meta.className = 'm2-row-meta';
    const tt = document.createElement('span');
    tt.className = 'm2-row-title';
    tt.textContent = st.running ? `Broadcasting on port ${st.port ?? 0}` : 'LAN broadcast idle';
    const ss = document.createElement('span');
    ss.className = 'm2-row-sub';
    ss.textContent = st.running
      ? `${st.activeSubscribers} viewer${st.activeSubscribers === 1 ? '' : 's'} · ${st.emittedFrames} frames · GET only (405 write block)`
      : 'Streams raw SSE envelope bytes to nearby viewers over _zylo._tcp.';
    meta.append(tt, ss);
    const badge = document.createElement('span');
    badge.className = `m2-badge${st.running ? ' is-cyan' : ''}`;
    badge.textContent = st.running ? 'Live' : 'Off';
    r.append(meta, badge);
    lanCard.appendChild(r);

    const pad = document.createElement('div');
    pad.className = 'm2-form-pad m2-btn-row';
    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = st.running ? 'm2-btn' : 'm2-btn m2-btn-primary';
    toggleBtn.textContent = st.running ? 'Stop broadcast' : ctx.bridge.isNative ? 'Start broadcast' : 'Requires Android shell';
    toggleBtn.disabled = !ctx.bridge.isNative;
    toggleBtn.addEventListener('click', () => {
      ctx.bridge.haptic('medium');
      const op = st.running
        ? ctx.bridge.lanBroadcastStop()
        : ctx.bridge.lanBroadcastStart({ serviceName: ctx.session.baseMap.title || 'Zylo Live' });
      void op.then((next) => {
        ctx.toast(next.running ? `LAN stream live on port ${next.port}.` : 'LAN broadcast stopped.');
        renderLan(next);
      });
    });

    const scanBtn = document.createElement('button');
    scanBtn.type = 'button';
    scanBtn.className = 'm2-btn';
    scanBtn.textContent = 'Discover peers';
    scanBtn.disabled = !ctx.bridge.isNative;
    scanBtn.addEventListener('click', () => {
      ctx.bridge.haptic('selection');
      void ctx.bridge.lanDiscoverStart().then((ok) => {
        ctx.toast(ok ? 'Scanning _zylo._tcp. on local Wi-Fi.' : 'NSD discovery unavailable.');
      });
    });

    pad.append(toggleBtn, scanBtn);
    lanCard.appendChild(pad);

    peersBox.innerHTML = '';
    if (discoveredPeers.size === 0) {
      const p = document.createElement('p');
      p.className = 'm2-muted';
      p.textContent = 'No nearby Zylo broadcasts discovered yet.';
      peersBox.appendChild(p);
    } else {
      for (const peer of discoveredPeers.values()) {
        const line = document.createElement('p');
        line.className = 'm2-muted';
        line.textContent = `${peer.name} · ${peer.host ? `${peer.host}:${peer.port ?? 0}` : peer.status}`;
        peersBox.appendChild(line);
      }
    }
    lanCard.appendChild(peersBox);
  };

  const detachPeer = ctx.bridge.onLanPeer((peer) => {
    if (disposed) return;
    if (peer.status === 'lost') discoveredPeers.delete(peer.name);
    else discoveredPeers.set(peer.name, peer);
    void ctx.bridge.lanBroadcastStatus().then((st) => {
      if (!disposed) renderLan(st);
    });
  });

  void renderStatus();
  void ctx.bridge.lanBroadcastStatus().then((st) => {
    if (!disposed) renderLan(st);
  });

  const note = document.createElement('p');
  note.className = 'm2-muted';
  note.textContent = 'Zylo maintains no user accounts or hosted database. GitHub sync is strictly optional, scoped to a single private repository, and scanned before every commit.';

  inner.append(statusCard, deviceBox, skillLabel, skillCard, lanLabel, lanCard, note);
  root.append(bar, scroll);
  return {
    element: root,
    dispose() {
      disposed = true;
      stopPolling();
      detachPeer();
      void ctx.bridge.lanDiscoverStop();
    },
  };
}
