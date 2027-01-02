/**
 * M2 Diagnostics View (`apps/eye/src/ui/views/diagnostics.ts`)
 */
import type { NativeHardwareInfo } from '../../native/bridge.js';
import { formatCount } from '../text-format.js';
import { createZyloIcon } from '../zylo-icons.js';
import type { M2MountedView, M2ViewContext } from './types.js';

function formatGb(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes)) return 'Unavailable';
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

export function mountDiagnosticsView(ctx: M2ViewContext): M2MountedView {
  const root = document.createElement('section');
  root.className = 'm2-view m2-subview';
  root.setAttribute('aria-label', 'Diagnostics');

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
  h1.textContent = 'Diagnostics';
  const sub = document.createElement('span');
  sub.className = 'm2-subtitle';
  sub.textContent = 'Runtime backend, hardware probe, and storage';
  titles.append(h1, sub);
  bar.append(backBtn, titles);

  const scroll = document.createElement('div');
  scroll.className = 'm2-scroll';
  const inner = document.createElement('div');
  inner.className = 'm2-content';
  scroll.appendChild(inner);

  const grid = document.createElement('div');
  grid.className = 'm2-stat-grid';
  const renderStats = (
    hw: NativeHardwareInfo,
    vaultLevel: string,
    hookId: string,
  ): void => {
    const r = ctx.getRendererStatus();
    grid.innerHTML = '';
    const rows: Array<[string, string, boolean?]> = [
      ['Shell', hw.source === 'tauri' ? 'Tauri v2' : 'Web preview', true],
      ['Renderer', r.mode, false],
      ['Backend', hw.graphicsBackend, false],
      ['SoC', hw.soc, false],
      ['RAM', formatGb(hw.ramBytes), false],
      ['Storage free', formatGb(hw.availStorageBytes), false],
      ['Thermal', hw.thermal, false],
      ['Battery', hw.batteryPct !== null ? `${hw.batteryPct}%${hw.charging ? ' (charging)' : ''}` : 'Unavailable', false],
      ['Vault backing', vaultLevel, true],
      ['Engine hook', hookId === 'none' ? 'Empty slot' : hookId, false],
      ['API / GLES', hw.apiLevel ? `API ${hw.apiLevel} · ${hw.glesVersion ?? '—'}` : 'Web', false],
      ['Vulkan', hw.vulkanSupported === true ? 'Supported' : hw.vulkanSupported === false ? 'Unavailable' : 'Unknown', false],
      ['Vector store', ctx.session.storeBundle.vector_backend ?? 'indexeddb', false],
      ['Snapshots', formatCount(ctx.session.snapshots.length), false],
    ];
    for (const [k, v, acc] of rows) {
      const card = document.createElement('div');
      card.className = 'm2-stat';
      const kl = document.createElement('span');
      kl.className = 'm2-stat-k';
      kl.textContent = k;
      const vl = document.createElement('span');
      vl.className = `m2-stat-v${acc ? ' is-accent' : ''}`;
      vl.textContent = v;
      card.append(kl, vl);
      grid.appendChild(card);
    }
  };

  let disposed = false;
  void Promise.all([
    ctx.bridge.probeHardware(),
    ctx.bridge.vaultStatus(),
    ctx.bridge.engineHookStatus(),
  ]).then(([hw, vs, hs]) => {
    if (!disposed) {
      const vLabel = vs.strongBoxBacked ? 'StrongBox' : vs.securityLevel;
      renderStats(hw, vLabel, hs.hookId);
    }
  });

  const recsLabel = document.createElement('h2');
  recsLabel.className = 'm2-section-label';
  recsLabel.textContent = 'Hardware posture';
  const note = document.createElement('p');
  note.className = 'm2-muted';
  note.textContent = 'Models and voices are never bundled. Use Settings → Packs or connect an external endpoint in Models and seals.';

  inner.append(grid, recsLabel, note);
  root.append(bar, scroll);

  return {
    element: root,
    dispose() {
      disposed = true;
    },
  };
}
