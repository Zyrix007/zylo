/**
 * M3 Packs View (`apps/eye/src/ui/views/packs.ts`)
 *
 * Pure-data DLC Pack Manager (Empty App posture: zero weights bundled).
 * Includes live `zylo://pack-progress` bars, SHA-256 verification badge,
 * Needle 3 hard-disabled telemetry indicator, 3D Stage Packs (.glb),
 * local AI engine-hook slot readout, and verified HTTPS manifest installer.
 */
import type { EngineHookStatus, PackCatalogEntry, PackProgressEvent } from '../../native/bridge.js';
import { createZyloIcon } from '../zylo-icons.js';
import type { M2MountedView, M2ViewContext } from './types.js';

function formatMb(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

export function mountPacksView(ctx: M2ViewContext): M2MountedView {
  const root = document.createElement('section');
  root.className = 'm2-view m2-subview';
  root.setAttribute('aria-label', ctx.label('Packs'));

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
  h1.textContent = ctx.label('Packs');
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

  const hookCard = document.createElement('div');
  hookCard.className = 'm2-group';
  const progressMap = new Map<string, PackProgressEvent>();
  let currentPacks: PackCatalogEntry[] = [];
  let selectedPackId = 'pack_archivist_needle3';

  const listHost = document.createElement('div');
  listHost.className = 'm2-pack-list';

  // Pinned HTTPS release installer (avoids hardcoding unverified mirrors)
  const customLabel = document.createElement('h2');
  customLabel.className = 'm2-section-label';
  customLabel.textContent = 'Install pinned HTTPS manifest';
  const customForm = document.createElement('form');
  customForm.className = 'm2-group m2-form-pad';

  const packSelect = document.createElement('select');
  packSelect.className = 'm2-input';
  packSelect.setAttribute('aria-label', 'Target pack');
  packSelect.addEventListener('change', () => {
    selectedPackId = packSelect.value;
  });

  const urlInput = document.createElement('input');
  urlInput.type = 'url';
  urlInput.className = 'm2-input';
  urlInput.placeholder = 'https://releases.example/pack.bin';
  urlInput.setAttribute('aria-label', 'HTTPS pack URL');

  const shaInput = document.createElement('input');
  shaInput.type = 'text';
  shaInput.className = 'm2-input';
  shaInput.placeholder = '64-character SHA-256 hex digest';
  shaInput.setAttribute('aria-label', 'Expected SHA-256 digest');

  const customFoot = document.createElement('div');
  customFoot.className = 'm2-btn-row';
  const installBtn = document.createElement('button');
  installBtn.type = 'submit';
  installBtn.className = 'm2-btn m2-btn-primary';
  installBtn.textContent = ctx.bridge.isNative ? 'Download and verify' : 'Requires Android shell';
  installBtn.disabled = !ctx.bridge.isNative;
  customFoot.appendChild(installBtn);

  customForm.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const url = urlInput.value.trim();
    const sha = shaInput.value.trim();
    if (!url || !/^[a-fA-F0-9]{64}$/.test(sha)) {
      ctx.toast('Enter a valid HTTPS URL and 64-character SHA-256 digest.');
      return;
    }
    ctx.bridge.haptic('medium');
    void ctx.bridge.packsInstall(selectedPackId, { sourceUrl: url, expectedSha256: sha }).then(async (res) => {
      ctx.toast(res.message);
      currentPacks = await ctx.bridge.packsList();
      renderPacks(currentPacks);
    });
  });

  customForm.append(packSelect, urlInput, shaInput, customFoot);

  const renderHook = (st: EngineHookStatus): void => {
    hookCard.innerHTML = '';
    const row = document.createElement('div');
    row.className = 'm2-row';
    const meta = document.createElement('div');
    meta.className = 'm2-row-meta';
    const t = document.createElement('span');
    t.className = 'm2-row-title';
    t.textContent = `Local AI engine hook · ${st.hookId === 'none' ? 'Empty slot' : st.hookId}`;
    const s = document.createElement('span');
    s.className = 'm2-row-sub';
    s.textContent = `PanVK bundled: ${st.panvkBundled ? 'Yes' : 'No'} · Telemetry: ${st.needleTelemetryEnv.map(([k, v]) => `${k}=${v}`).join(', ')}`;
    meta.append(t, s);
    const badge = document.createElement('span');
    badge.className = 'm2-badge is-cyan';
    badge.textContent = 'Empty app';
    row.append(meta, badge);
    hookCard.appendChild(row);
  };

  const renderPacks = (packs: PackCatalogEntry[]): void => {
    currentPacks = packs;
    packSelect.innerHTML = '';
    for (const p of packs) {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = `${p.title} (${formatMb(p.sizeBytes)})`;
      opt.selected = p.id === selectedPackId;
      packSelect.appendChild(opt);
    }

    const installedCount = packs.filter((p) => p.installed).length;
    if (ctx.bridge.isNative) {
      statusNote.textContent = installedCount === 0
        ? 'No local packs installed. Base APK stays empty-app clean.'
        : `${installedCount} local ${installedCount === 1 ? 'pack' : 'packs'} verified on disk.`;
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
      spec.textContent = `${formatMb(p.sizeBytes)} · v${p.version} · sha:${p.sha256Prefix}`;
      meta.append(title, spec);

      const badgeRow = document.createElement('div');
      badgeRow.className = 'm2-btn-row';
      const license = document.createElement('span');
      license.className = 'm2-badge';
      license.textContent = p.spdxLicense;
      badgeRow.appendChild(license);
      if (p.id === 'pack_archivist_needle3') {
        const tel = document.createElement('span');
        tel.className = 'm2-badge is-gold';
        tel.textContent = 'Telemetry off';
        badgeRow.appendChild(tel);
      }
      head.append(meta, badgeRow);

      const desc = document.createElement('p');
      desc.className = 'm2-pack-desc';
      desc.textContent = p.description;

      const fence = document.createElement('p');
      fence.className = 'm2-pack-fence';
      fence.textContent = p.licenseFence;

      card.append(head, desc, fence);

      const prog = progressMap.get(p.id);
      if (prog && (prog.stage === 'downloading' || prog.stage === 'verifying')) {
        const track = document.createElement('div');
        track.className = 'm2-progress-track';
        const fill = document.createElement('div');
        fill.className = 'm2-progress-fill';
        const pct = prog.totalBytes > 0 ? Math.min(100, Math.round((prog.downloadedBytes / prog.totalBytes) * 100)) : 25;
        fill.style.width = `${pct}%`;
        track.appendChild(fill);
        card.appendChild(track);
      }

      const foot = document.createElement('div');
      foot.className = 'm2-btn-row';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = p.installed ? 'm2-btn' : 'm2-btn m2-btn-primary';
      btn.textContent = p.installed ? 'Remove' : ctx.bridge.isNative ? 'Pin URL above' : 'Requires Android shell';
      btn.disabled = !p.installed && !ctx.bridge.isNative;
      btn.addEventListener('click', () => {
        ctx.bridge.haptic('medium');
        if (p.installed) {
          void ctx.bridge.packsRemove(p.id).then(async (res) => {
            ctx.toast(res.message);
            renderPacks(await ctx.bridge.packsList());
          });
        } else {
          selectedPackId = p.id;
          packSelect.value = p.id;
          urlInput.focus();
          ctx.toast('Provide a pinned HTTPS URL and SHA-256 digest to install.');
        }
      });
      foot.appendChild(btn);
      card.appendChild(foot);

      listHost.appendChild(card);
    }
  };

  let disposed = false;
  void Promise.all([ctx.bridge.packsList(), ctx.bridge.engineHookStatus()]).then(([packs, hook]) => {
    if (disposed) return;
    renderHook(hook);
    renderPacks(packs);
  });

  const detachProgress = ctx.bridge.onPackProgress((ev) => {
    if (disposed) return;
    progressMap.set(ev.packId, ev);
    if (ev.stage === 'downloading' && ev.totalBytes > 0) {
      const pTitle = currentPacks.find((p) => p.id === ev.packId)?.title ?? ev.packId;
      statusNote.textContent = `Downloading ${pTitle}: ${formatMb(ev.downloadedBytes)} / ${formatMb(ev.totalBytes)}`;
    } else if (ev.stage === 'verifying') {
      statusNote.textContent = 'Verifying SHA-256 digest before activation.';
    } else if (ev.stage === 'error' && ev.message) {
      statusNote.textContent = ev.message;
    }
    renderPacks(currentPacks);
  });

  inner.append(statusNote, hookCard, listHost, customLabel, customForm);
  root.append(bar, scroll);

  return {
    element: root,
    dispose() {
      disposed = true;
      detachProgress();
    },
  };
}
