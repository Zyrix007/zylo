/**
 * M3 Packs View (`apps/eye/src/ui/views/packs.ts`)
 *
 * Pure-data DLC Pack Manager (Empty App posture: zero weights bundled).
 * Includes live `zylo://pack-progress` bars, SHA-256 verification badge,
 * Needle 3 hard-disabled telemetry indicator, 3D Stage Packs (.glb),
 * local AI engine-hook slot readout, and verified HTTPS manifest installer.
 */
import type {
  EngineHookStatus,
  LiteRtProgressEvent,
  PackCatalogEntry,
  PackProgressEvent,
} from '../../native/bridge.js';
import { createZyloIcon } from '../zylo-icons.js';
import type { M2MountedView, M2ViewContext } from './types.js';

function formatMb(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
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
  backBtn.setAttribute('aria-label', ctx.label('Back'));
  backBtn.appendChild(createZyloIcon('back', { size: 18 }));
  backBtn.addEventListener('click', () => { ctx.bridge.haptic('selection'); ctx.popRoute(); });
  const titles = document.createElement('div');
  titles.className = 'm2-topbar-titles';
  const h1 = document.createElement('h1');
  h1.className = 'm2-title';
  h1.textContent = ctx.label('Packs');
  const sub = document.createElement('span');
  sub.className = 'm2-subtitle';
  sub.textContent = 'Built-in LiteRT-LM runtime, model downloads, and pure-data packs';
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
    ? 'Zero model weights or story files are bundled in the APK. Import or download files into app-private storage.'
    : 'Browser preview. Local model downloads and pack installation run inside the Android app.';

  const hookCard = document.createElement('div');
  hookCard.className = 'm2-group m2-form-pad';
  const modelDlProgress = document.createElement('div');
  modelDlProgress.hidden = true;

  // HTTPS .litertlm / .task model downloader
  const modelLabel = document.createElement('h2');
  modelLabel.className = 'm2-section-label';
  modelLabel.textContent = 'Download on-device model (.litertlm / .task)';
  const modelForm = document.createElement('form');
  modelForm.className = 'm2-group m2-form-pad';
  const mUrlInput = document.createElement('input');
  mUrlInput.type = 'url';
  mUrlInput.className = 'm2-input';
  mUrlInput.placeholder = 'https://.../model.litertlm';
  mUrlInput.setAttribute('aria-label', 'Model HTTPS URL');
  const mShaInput = document.createElement('input');
  mShaInput.type = 'text';
  mShaInput.className = 'm2-input';
  mShaInput.placeholder = 'Optional 64-character SHA-256 hex digest';
  mShaInput.setAttribute('aria-label', 'Optional SHA-256 digest');
  const mBtns = document.createElement('div');
  mBtns.className = 'm2-btn-row';
  const mDlBtn = document.createElement('button');
  mDlBtn.type = 'submit';
  mDlBtn.className = 'm2-btn m2-btn-primary';
  mDlBtn.textContent = ctx.bridge.isNative ? 'Download model' : 'Requires Android app';
  mDlBtn.disabled = !ctx.bridge.isNative;
  const mPickBtn = document.createElement('button');
  mPickBtn.type = 'button';
  mPickBtn.className = 'm2-btn';
  mPickBtn.textContent = ctx.bridge.isNative ? 'Pick local file (SAF)' : 'Open Models';
  mPickBtn.addEventListener('click', () => {
    if (!ctx.bridge.isNative) {
      ctx.pushRoute('models');
      return;
    }
    ctx.bridge.haptic('medium');
    void ctx.bridge.litertPickModel().then((entry) => {
      if (entry) ctx.toast(`Imported ${entry.fileName}. Open Models to load.`);
    }).catch((err: unknown) => {
      ctx.toast(err instanceof Error ? err.message : String(err));
    });
  });
  mBtns.append(mDlBtn, mPickBtn);
  modelForm.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const sourceUrl = mUrlInput.value.trim();
    const sha = mShaInput.value.trim();
    if (!sourceUrl.startsWith('https://')) {
      ctx.toast('Enter an https:// URL pointing to a .litertlm or .task file.');
      return;
    }
    if (sha && !/^[a-fA-F0-9]{64}$/.test(sha)) {
      ctx.toast('SHA-256 digest must be 64 hex characters or left blank.');
      return;
    }
    ctx.bridge.haptic('medium');
    mDlBtn.disabled = true;
    void ctx.bridge.litertDownloadModel({
      sourceUrl,
      ...(sha ? { expectedSha256: sha } : {}),
    }).then((entry) => {
      mDlBtn.disabled = false;
      ctx.toast(`Downloaded ${entry.fileName}. Open Models to load it.`);
      mUrlInput.value = '';
      mShaInput.value = '';
    }).catch((err: unknown) => {
      mDlBtn.disabled = false;
      ctx.toast(err instanceof Error ? err.message : String(err));
    });
  });
  modelForm.append(mUrlInput, mShaInput, mBtns, modelDlProgress);

  const progressMap = new Map<string, PackProgressEvent>();
  let currentPacks: PackCatalogEntry[] = [];
  let selectedPackId = 'pack_archivist_needle3';

  const listHost = document.createElement('div');
  listHost.className = 'm2-pack-list';

  // Pinned HTTPS release installer (avoids hardcoding unverified mirrors)
  const customDetails = document.createElement('details');
  customDetails.className = 'm2-details m2-group';
  const customSum = document.createElement('summary');
  customSum.className = 'm2-details-summary';
  customSum.textContent = 'Install pinned data pack manifest (advanced)';
  const customForm = document.createElement('form');
  customForm.className = 'm2-form-pad';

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
  installBtn.textContent = ctx.bridge.isNative ? 'Download and verify' : 'Requires Android app';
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
  customDetails.append(customSum, customForm);

  const renderHook = (st: EngineHookStatus): void => {
    hookCard.innerHTML = '';
    const row = document.createElement('div');
    row.className = 'm2-row';
    row.style.paddingInline = '0';
    const meta = document.createElement('div');
    meta.className = 'm2-row-meta';
    const t = document.createElement('span');
    t.className = 'm2-row-title';
    t.textContent = st.localInferenceBundled
      ? `Built-in runtime · ${st.hookId}`
      : `Local AI engine hook · ${st.hookId === 'none' ? 'Web preview' : st.hookId}`;
    const s = document.createElement('span');
    s.className = 'm2-row-sub';
    s.textContent = st.localInferenceBundled
      ? 'Google LiteRT-LM 0.21.0 (Apache-2.0, GPU with CPU fallback). Zero bundled weights.'
      : `PanVK bundled: ${st.panvkBundled ? 'Yes' : 'No'} · Telemetry: ${st.needleTelemetryEnv.map(([k, v]) => `${k}=${v}`).join(', ')}`;
    meta.append(t, s);
    const badge = document.createElement('span');
    badge.className = `m2-badge ${st.localInferenceBundled ? 'is-gold' : 'is-cyan'}`;
    badge.textContent = st.localInferenceBundled ? 'Built-in' : 'Empty app';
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
        ? 'No optional data packs installed. Base APK stays free of bundled model weights or stories.'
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
      btn.textContent = p.installed ? 'Remove' : ctx.bridge.isNative ? 'Pin URL below' : 'Requires Android app';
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
          customDetails.open = true;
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

  const detachLiteRt = ctx.bridge.onLiteRtProgress((ev: LiteRtProgressEvent) => {
    if (disposed) return;
    modelDlProgress.hidden = false;
    modelDlProgress.innerHTML = '';
    const txt = document.createElement('p');
    txt.className = 'm2-muted m2-mono-num';
    const pct = ev.totalBytes > 0 ? Math.min(100, Math.round((ev.copiedBytes / ev.totalBytes) * 100)) : 0;
    txt.textContent = ev.stage === 'ready'
      ? ev.message ?? `Ready: ${ev.fileName}`
      : `${ev.stage}: ${ev.fileName} (${formatMb(ev.copiedBytes)}${ev.totalBytes > 0 ? ` / ${formatMb(ev.totalBytes)} · ${pct}%` : ''})`;
    const track = document.createElement('div');
    track.className = 'm2-progress-track';
    const fill = document.createElement('div');
    fill.className = 'm2-progress-fill';
    fill.style.width = `${ev.stage === 'ready' ? 100 : Math.max(4, pct)}%`;
    track.appendChild(fill);
    modelDlProgress.append(txt, track);
  });

  const dataLabel = document.createElement('h2');
  dataLabel.className = 'm2-section-label';
  dataLabel.textContent = 'Optional pure-data packs';

  inner.append(statusNote, hookCard, modelLabel, modelForm, dataLabel, listHost, customDetails);
  root.append(bar, scroll);

  return {
    element: root,
    dispose() {
      disposed = true;
      detachProgress();
      detachLiteRt();
    },
  };
}
