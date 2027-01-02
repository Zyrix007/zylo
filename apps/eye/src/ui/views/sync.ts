/**
 * M2 Sync View (`apps/eye/src/ui/views/sync.ts`)
 *
 * Local-only by default. Optional GitHub-only OAuth Device Flow for a single
 * user-owned private repository (zero Zylo account, zero Google/Facebook OAuth,
 * Keystore-stored token, plain Git portability).
 */
import { formatRelativeTime } from '../text-format.js';
import { createZyloIcon } from '../zylo-icons.js';
import type { M2MountedView, M2ViewContext } from './types.js';

export function mountSyncView(ctx: M2ViewContext): M2MountedView {
  const root = document.createElement('section');
  root.className = 'm2-view m2-subview';
  root.setAttribute('aria-label', 'Sync');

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
  h1.textContent = 'Sync';
  const sub = document.createElement('span');
  sub.className = 'm2-subtitle';
  sub.textContent = 'Local-first storage with optional private GitHub';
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
  deviceBox.className = 'm2-callout';
  deviceBox.hidden = true;

  const renderStatus = async (): Promise<void> => {
    const st = await ctx.bridge.syncStatus();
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
      ? `Last synced ${st.lastSyncedAt ? formatRelativeTime(st.lastSyncedAt) : 'never'} · ${st.pendingCommits} pending`
      : 'No account required. World ledgers stay on device unless you opt in.';
    meta.append(t, s);
    const badge = document.createElement('span');
    badge.className = `m2-badge${st.connected ? ' is-active' : ''}`;
    badge.textContent = st.connected ? 'Connected' : 'Offline';
    row.append(meta, badge);
    statusCard.appendChild(row);

    const foot = document.createElement('div');
    foot.className = 'm2-form-pad m2-btn-row';
    if (!st.connected) {
      const ghBtn = document.createElement('button');
      ghBtn.type = 'button';
      ghBtn.className = 'm2-btn m2-btn-primary';
      ghBtn.textContent = 'Sign in with GitHub';
      ghBtn.addEventListener('click', () => {
        ctx.bridge.haptic('medium');
        void ctx.bridge.syncGithubDeviceStart().then((ch) => {
          deviceBox.hidden = false;
          deviceBox.textContent = ch.supported && ch.userCode
            ? `Enter code ${ch.userCode} at ${ch.verificationUri}. Token saves directly to Android Keystore.`
            : 'GitHub OAuth Device Flow requires the Tauri v2 Android shell. No server secret is embedded in Zylo.';
        });
      });
      foot.appendChild(ghBtn);
    } else {
      const pushBtn = document.createElement('button');
      pushBtn.type = 'button';
      pushBtn.className = 'm2-btn m2-btn-primary';
      pushBtn.textContent = 'Sync now';
      pushBtn.addEventListener('click', () => {
        ctx.bridge.haptic('medium');
        void ctx.bridge.syncPushNow().then(async (res) => {
          ctx.toast(res.message);
          await renderStatus();
        });
      });
      foot.appendChild(pushBtn);
    }
    statusCard.appendChild(foot);
  };

  void renderStatus();

  const note = document.createElement('p');
  note.className = 'm2-muted';
  note.textContent = 'Zylo maintains no user accounts or hosted database. GitHub sync is strictly optional, scoped to a single private repository, and stores plain portable Git files.';

  inner.append(statusCard, deviceBox, note);
  root.append(bar, scroll);
  return { element: root };
}
