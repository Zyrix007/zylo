/**
 * M2 Packs View (`apps/eye/src/ui/views/packs.ts`)
 *
 * Darkroom Instrument pure-data DLC Pack Manager per
 * `mem_deployment_recalibration_github_skill_sync` v8.
 * Strictly Empty App posture: zero weights bundled in APK; downloads require
 * Tauri v2 Android shell + SHA-256 verification before atomic rename.
 */
import type { PackCatalogEntry } from '../../native/bridge.js';
import { createZyloIcon } from '../zylo-icons.js';
import type { M2MountedView, M2ViewContext } from './types.js';

function formatMb(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

export function mountPacksView(ctx: M2ViewContext): M2MountedView {
  const root = document.createElement('section');
  root.className = 'm2-view m2-subview';
  root.setAttribute('aria-label', 'Packs');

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
  h1.textContent = 'Packs';
  const sub = document.createElement('span');
  sub.className = 'm2-subtitle';
  sub.textContent = 'Optional local data packs (zero bundled)';
  titles.append(h1, sub);
  bar.append(backBtn, titles);

  const scroll = document.createElement('div');
  scroll.className = 'm2-scroll';
  const inner = document.createElement('div');
  inner.className = 'm2-content';
  scroll.appendChild(inner);

  const statusNote = document.createElement('div');
  statusNote.className = 'm2-callout';
  statusNote.textContent = ctx.bridge.isNative
    ? 'No local packs installed. Downloads stream into app data storage and verify SHA-256 before activation.'
    : 'Browser preview. Pack installation runs in the Tauri v2 Android shell so weights never touch the base bundle.';

  const listHost = document.createElement('div');
  listHost.className = 'm2-pack-list';

  const renderPacks = (packs: PackCatalogEntry[]): void => {
    const installedCount = packs.filter((p) => p.installed).length;
    if (ctx.bridge.isNative) {
      statusNote.textContent = installedCount === 0
        ? 'No local packs installed. Base APK stays empty-app clean.'
        : `${installedCount} local ${installedCount === 1 ? 'pack' : 'packs'} installed.`;
    }
    listHost.innerHTML = '';
    for (const p of packs) {
      const card = document.createElement('div');
      card.className = 'm2-pack-card';

      const head = document.createElement('div');
      head.className = 'm2-pack-head';
      const meta = document.createElement('div');
      meta.className = 'm2-row-meta';
      const title = document.createElement('span');
      title.className = 'm2-row-title';
      title.textContent = p.title;
      const spec = document.createElement('span');
      spec.className = 'm2-row-sub m2-mono-num';
      spec.textContent = `${formatMb(p.sizeBytes)} · v${p.version}`;
      meta.append(title, spec);

      const license = document.createElement('span');
      license.className = 'm2-badge';
      license.textContent = p.spdxLicense;
      head.append(meta, license);

      const desc = document.createElement('p');
      desc.className = 'm2-pack-desc';
      desc.textContent = p.description;

      const fence = document.createElement('p');
      fence.className = 'm2-pack-fence';
      fence.textContent = p.licenseFence;

      const foot = document.createElement('div');
      foot.className = 'm2-btn-row';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = p.installed ? 'm2-btn' : 'm2-btn m2-btn-primary';
      btn.textContent = p.installed ? 'Remove' : ctx.bridge.isNative ? 'Download' : 'Requires Android shell';
      btn.disabled = !p.installed && !ctx.bridge.isNative;
      btn.addEventListener('click', () => {
        ctx.bridge.haptic('medium');
        const op = p.installed ? ctx.bridge.packsRemove(p.id) : ctx.bridge.packsInstall(p.id);
        void op.then(async (res) => {
          ctx.toast(res.message);
          renderPacks(await ctx.bridge.packsList());
        });
      });
      foot.appendChild(btn);

      card.append(head, desc, fence, foot);
      listHost.appendChild(card);
    }
  };

  let disposed = false;
  const packTitles = new Map<string, string>();
  void ctx.bridge.packsList().then((packs) => {
    for (const p of packs) packTitles.set(p.id, p.title);
    if (!disposed) renderPacks(packs);
  });

  const detachProgress = ctx.bridge.onPackProgress((ev) => {
    if (!disposed && ev.stage === 'downloading' && ev.totalBytes > 0) {
      const label = packTitles.get(ev.packId) ?? ev.packId.replace(/^pack_/i, '').replace(/_/g, ' ');
      statusNote.textContent = `Downloading ${label}: ${formatMb(ev.downloadedBytes)} / ${formatMb(ev.totalBytes)}`;
    }
  });

  inner.append(statusNote, listHost);
  root.append(bar, scroll);

  return {
    element: root,
    dispose() {
      disposed = true;
      detachProgress();
    },
  };
}
