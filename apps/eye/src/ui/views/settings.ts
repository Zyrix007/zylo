/**
 * M2 Settings View (`apps/eye/src/ui/views/settings.ts`)
 *
 * Clean native grouped list with drill-down rows for:
 * - Models & Seals (BYOM probe + Keystore vault + L1-L5 Ladder + Blind Seals)
 * - Packs (Empty-App pure-data DLC manager — zero bundled weights)
 * - Sync (Local-only default + opt-in GitHub-only Device Flow)
 * - Display & Motion (Serif toggle, luminance, reduced motion, wake-lock, renderer)
 * - Static error lookup (strict Observer wording — fixes `oq_p18_qa (e)`)
 */
import { createZyloIcon } from '../zylo-icons.js';
import type { M2MountedView, M2ViewContext } from './types.js';
import { pluralize } from './types.js';

function createSwitchRow(
  title: string,
  subtitle: string | ((checked: boolean) => string),
  checked: boolean,
  onToggle: (next: boolean) => void,
): HTMLElement {
  const row = document.createElement('div');
  row.className = 'm2-row';
  const meta = document.createElement('div');
  meta.className = 'm2-row-meta';
  const t = document.createElement('span');
  t.className = 'm2-row-title';
  t.textContent = title;
  const s = document.createElement('span');
  s.className = 'm2-row-sub';
  s.textContent = typeof subtitle === 'function' ? subtitle(checked) : subtitle;
  meta.append(t, s);

  const sw = document.createElement('button');
  sw.type = 'button';
  sw.className = 'm2-switch';
  sw.setAttribute('role', 'switch');
  sw.setAttribute('aria-label', title);
  sw.setAttribute('aria-checked', String(checked));
  const thumb = document.createElement('span');
  thumb.className = 'm2-switch-thumb';
  sw.appendChild(thumb);
  sw.addEventListener('click', () => {
    const next = sw.getAttribute('aria-checked') !== 'true';
    sw.setAttribute('aria-checked', String(next));
    if (typeof subtitle === 'function') s.textContent = subtitle(next);
    onToggle(next);
  });

  row.append(meta, sw);
  return row;
}

function createDrillRow(
  title: string,
  subtitle: string,
  badge: string | null,
  onOpen: () => void,
): HTMLButtonElement {
  const row = document.createElement('button');
  row.type = 'button';
  row.className = 'm2-row m2-row-btn';
  const meta = document.createElement('div');
  meta.className = 'm2-row-meta';
  const t = document.createElement('span');
  t.className = 'm2-row-title';
  t.textContent = title;
  const s = document.createElement('span');
  s.className = 'm2-row-sub';
  s.textContent = subtitle;
  meta.append(t, s);

  const trail = document.createElement('span');
  trail.className = 'm2-row-trail';
  if (badge) {
    const b = document.createElement('span');
    b.className = 'm2-badge';
    b.textContent = badge;
    trail.appendChild(b);
  }
  const chev = document.createElement('span');
  chev.className = 'm2-chevron';
  chev.setAttribute('aria-hidden', 'true');
  chev.textContent = '›';
  trail.appendChild(chev);

  row.append(meta, trail);
  row.addEventListener('click', onOpen);
  return row;
}

export function mountSettingsView(ctx: M2ViewContext): M2MountedView {
  const root = document.createElement('section');
  root.className = 'm2-view m2-settings';
  root.setAttribute('aria-label', 'Settings');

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
  const titles = document.createElement('div');
  titles.className = 'm2-topbar-titles';
  const h1 = document.createElement('h1');
  h1.className = 'm2-title';
  h1.textContent = 'Settings';
  const sub = document.createElement('span');
  sub.className = 'm2-subtitle';
  sub.textContent = ctx.bridge.isNative ? 'Android Tauri shell active' : 'Browser preview mode';
  titles.append(h1, sub);
  const cmdBtn = document.createElement('button');
  cmdBtn.type = 'button';
  cmdBtn.className = 'm2-icon-btn m2-kbd-trigger';
  cmdBtn.setAttribute('aria-label', 'Open commands');
  cmdBtn.appendChild(createZyloIcon('menu', { size: 18 }));
  cmdBtn.addEventListener('click', () => {
    ctx.bridge.haptic('selection');
    ctx.openPalette();
  });
  bar.append(backBtn, titles, cmdBtn);

  const scroll = document.createElement('div');
  scroll.className = 'm2-scroll';
  const inner = document.createElement('div');
  inner.className = 'm2-content';

  // Core capabilities drill-down
  const sysLabel = document.createElement('h2');
  sysLabel.className = 'm2-section-label';
  sysLabel.textContent = 'Runtime and extensions';
  const sysGroup = document.createElement('div');
  sysGroup.className = 'm2-group';

  const probeBadge = ctx.session.lastProbe?.status === 'hired' ? 'Connected' : 'Unprobed';
  const packCount = ctx.getInstalledPackCount();
  sysGroup.append(
    createDrillRow(
      'Models and seals',
      'Endpoint probe, Keystore vault, ladder tiers, blind seals',
      probeBadge,
      () => { ctx.bridge.haptic('selection'); ctx.pushRoute('models'); },
    ),
    createDrillRow(
      'Packs',
      'Optional pure-data Archivist and English voice downloads',
      packCount === 0 ? 'None' : pluralize(packCount, 'pack'),
      () => { ctx.bridge.haptic('selection'); ctx.pushRoute('packs'); },
    ),
    createDrillRow(
      'Sync',
      'Local-only by default; optional GitHub private repository',
      ctx.getSyncSummary(),
      () => { ctx.bridge.haptic('selection'); ctx.pushRoute('sync'); },
    ),
  );

  // Reading & display
  const dispLabel = document.createElement('h2');
  dispLabel.className = 'm2-section-label';
  dispLabel.textContent = 'Display and motion';
  const dispGroup = document.createElement('div');
  dispGroup.className = 'm2-group';

  dispGroup.append(
    createSwitchRow(
      'Serif reading font',
      (on) => (on ? 'Source Serif 4 active in Stage' : 'System UI sans default'),
      ctx.prefs.playSerif,
      (next) => {
        ctx.setPrefs({ playSerif: next });
        ctx.bridge.haptic('light');
        ctx.toast(next ? 'Serif reading font enabled.' : 'Sans reading font enabled.');
      },
    ),
    createSwitchRow(
      'Reduced motion',
      (on) => (on ? 'Immediate state swaps' : 'Physical springs active'),
      ctx.prefs.reducedMotion,
      (next) => {
        ctx.setPrefs({ reducedMotion: next });
        ctx.bridge.haptic('light');
        ctx.toast(next ? 'Reduced motion enabled.' : 'Motion enabled.');
      },
    ),
    createSwitchRow(
      'Keep screen awake',
      'Prevent sleep during long local generation turns',
      ctx.prefs.keepScreenOn,
      (next) => {
        ctx.setPrefs({ keepScreenOn: next });
        void ctx.bridge.setKeepScreenOn(next);
        ctx.bridge.haptic('light');
      },
    ),
    createSwitchRow(
      'Observer Lexicon',
      (on) => (on ? 'Chamber / Indexes / Calibrate labels active' : 'Plain labels active'),
      ctx.prefs.observerLexicon,
      (next) => {
        ctx.setPrefs({ observerLexicon: next });
        ctx.bridge.haptic('light');
        ctx.toast(next ? 'Observer Lexicon enabled.' : 'Plain labels enabled.');
      },
    ),
    createSwitchRow(
      'Plain text stage',
      (on) => (on ? 'Ambient graphics paused' : 'Ambient WebGL2 / 2D active'),
      ctx.prefs.rendererPref === 'plain_text',
      (next) => {
        ctx.setPrefs({ rendererPref: next ? 'plain_text' : 'auto' });
        ctx.bridge.haptic('light');
      },
    ),
  );

  // Ink luminance slider
  const lumRow = document.createElement('label');
  lumRow.className = 'm2-range-row';
  const lumTop = document.createElement('div');
  lumTop.className = 'm2-row-meta';
  const lumTitle = document.createElement('span');
  lumTitle.className = 'm2-row-title';
  lumTitle.textContent = 'Ink luminance';
  const lumSub = document.createElement('span');
  lumSub.className = 'm2-row-sub';
  lumSub.textContent = `${ctx.prefs.inkLuminance}% · minimum 4.5:1 contrast floor`;
  lumTop.append(lumTitle, lumSub);
  const slider = document.createElement('input');
  slider.type = 'range';
  slider.className = 'm2-range';
  slider.min = '72';
  slider.max = '100';
  slider.step = '1';
  slider.value = String(ctx.prefs.inkLuminance);
  slider.setAttribute('aria-label', 'Ink luminance percentage');
  slider.addEventListener('input', () => {
    const val = Number(slider.value);
    lumSub.textContent = `${val}% · minimum 4.5:1 contrast floor`;
    ctx.setPrefs({ inkLuminance: val });
  });
  lumRow.append(lumTop, slider);
  dispGroup.appendChild(lumRow);

  // Diagnostics & Preview
  const diagLabel = document.createElement('h2');
  diagLabel.className = 'm2-section-label';
  diagLabel.textContent = 'Workspace and diagnostics';
  const diagGroup = document.createElement('div');
  diagGroup.className = 'm2-group';

  const rStat = ctx.getRendererStatus();
  diagGroup.append(
    createDrillRow(
      'Recenter tilt sensor',
      'Set the current holding posture as neutral gyro zero',
      null,
      () => {
        ctx.bridge.haptic('light');
        ctx.recenterMotion?.();
      },
    ),
    createDrillRow(
      'Replay onboarding',
      `Current track: ${ctx.prefs.onboardingTrack === 'guided' ? 'Guided Watcher' : 'Clinical'}`,
      null,
      () => {
        ctx.bridge.haptic('selection');
        ctx.openOnboarding?.();
      },
    ),
    createSwitchRow(
      'Preview scene fixture',
      (on) => (on ? 'Zero-token sample turns loaded' : 'Empty app ledger default'),
      ctx.workbenchActive,
      () => {
        ctx.toggleWorkbench();
        ctx.bridge.haptic('light');
      },
    ),
    createDrillRow(
      'Diagnostics',
      `Renderer: ${rStat.mode} · ${rStat.detail}`,
      null,
      () => { ctx.bridge.haptic('selection'); ctx.pushRoute('diagnostics'); },
    ),
  );

  // Static Observer error reference (clean, zero playful jokes — fixes oq_p18_qa (e))
  const errLabel = document.createElement('h2');
  errLabel.className = 'm2-section-label';
  errLabel.textContent = 'Error reference';
  const errGroup = document.createElement('div');
  errGroup.className = 'm2-group';
  for (const [code, desc] of [
    ['ECONNREFUSED', 'Loopback TCP connection refused. Start the local runtime on 127.0.0.1 and probe again.'],
    ['CORS_BLOCKED', 'Browser origin denied. In the Tauri Android shell, native reqwest bypasses CORS.'],
    ['HTTP_429', 'Rate limit reached. Generation paused; retry after the upstream backoff window.'],
  ] as const) {
    const row = document.createElement('div');
    row.className = 'm2-row';
    const meta = document.createElement('div');
    meta.className = 'm2-row-meta';
    const t = document.createElement('span');
    t.className = 'm2-row-title m2-mono';
    t.textContent = code;
    const s = document.createElement('span');
    s.className = 'm2-row-sub';
    s.textContent = desc;
    meta.append(t, s);
    row.appendChild(meta);
    errGroup.appendChild(row);
  }

  inner.append(sysLabel, sysGroup, dispLabel, dispGroup, diagLabel, diagGroup, errLabel, errGroup);
  scroll.appendChild(inner);
  root.append(bar, scroll);

  scroll.addEventListener('scroll', () => {
    bar.dataset['scrolled'] = scroll.scrollTop > 8 ? 'true' : 'false';
  }, { passive: true });

  return { element: root };
}
