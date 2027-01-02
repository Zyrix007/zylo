/**
 * M2 Worlds View (`apps/eye/src/ui/views/worlds.ts`)
 *
 * Restores Phase 1.8 (`d2741f2`) museum gallery craft on top of the smoked-glass M2 shell:
 * - `Gallery / State / Timeline` tab strip matching Ledger.
 * - Staggered 2-column 2.5D museum plates (`aspect-ratio: 3/4`) with gentle `±6deg` cant
 *   springing flat when centered in viewport, hovered, or focused.
 * - Connecting white + warm tungsten gold branch thread SVG with synaptic junction nodes.
 * - Honest Empty-App mode (`Empty ledger` + `New World Slot` plate) vs neutral zero-token
 *   Workbench showcase plates (`Meridian Relay`, `Outer-Sector Archive`, `Null-Spire`, `Kestrel Vault`).
 * - Live fuzzy search with tungsten `<mark>` match highlight, pinpoint filter pills,
 *   local Stage backdrop picker, World State cold-storage recall, and Timeline fork/promotion controls.
 */
import { getSceneBackground, pickLocalImageDataUrl, setSceneBackground } from '../media-slots.js';
import { formatCount, highlightFuzzyDom, scoreFuzzy } from '../text-format.js';
import { createZyloIcon } from '../zylo-icons.js';
import type { M2MountedView, M2ViewContext } from './types.js';
import { pluralize } from './types.js';

type WorldsTab = 'gallery' | 'state' | 'timeline';

interface WorldCardSpec {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly status: 'active' | 'forked' | 'cold';
  readonly badgeLabel: string;
  readonly tags: readonly string[];
  readonly motif: 'ring' | 'arch' | 'beam' | 'grid';
  readonly isCreateSlot?: boolean;
}

const WORKBENCH_SHOWCASE_CARDS: readonly WorldCardSpec[] = Object.freeze([
  {
    id: 'bmap_workbench_preview',
    title: 'Meridian Relay',
    subtitle: 'Silent orbital post',
    status: 'active',
    badgeLabel: '14 ep',
    tags: ['orbital', 'baseline'],
    motif: 'ring',
  },
  {
    id: 'wb_archive',
    title: 'Outer-Sector Archive',
    subtitle: 'Sunken ledger hall',
    status: 'forked',
    badgeLabel: '9 ep',
    tags: ['archive', 'branch'],
    motif: 'arch',
  },
  {
    id: 'wb_spire',
    title: 'Null-Spire',
    subtitle: 'Starless glass spire',
    status: 'active',
    badgeLabel: '6 ep',
    tags: ['observatory', 'baseline'],
    motif: 'beam',
  },
  {
    id: 'wb_vault',
    title: 'Kestrel Vault',
    subtitle: 'Frozen transit ring',
    status: 'cold',
    badgeLabel: '3 ep',
    tags: ['cold', 'sealed'],
    motif: 'grid',
  },
]);

function buildCoverSvg(motif: WorldCardSpec['motif'], active: boolean, isCreateSlot?: boolean): string {
  const accent = active ? '#e5a94c' : 'rgba(242,239,233,0.45)';
  const stroke = isCreateSlot ? 'rgba(242,239,233,0.20)' : 'rgba(242,239,233,0.24)';
  const sub = 'rgba(164,171,182,0.16)';
  let shapes = '';
  if (isCreateSlot) {
    shapes =
      `<circle cx="150" cy="176" r="56" fill="none" stroke="${stroke}" stroke-width="1" stroke-dasharray="4 6"/>` +
      `<line x1="150" y1="152" x2="150" y2="200" stroke="rgba(229,169,76,0.72)" stroke-width="1.35" stroke-linecap="round"/>` +
      `<line x1="126" y1="176" x2="174" y2="176" stroke="rgba(229,169,76,0.72)" stroke-width="1.35" stroke-linecap="round"/>`;
  } else if (motif === 'ring') {
    shapes =
      `<circle cx="150" cy="148" r="76" fill="none" stroke="${sub}" stroke-width="1"/>` +
      `<ellipse cx="150" cy="152" rx="112" ry="30" transform="rotate(-14 150 152)" fill="none" stroke="${stroke}" stroke-width="1.2"/>` +
      `<circle cx="150" cy="144" r="3.4" fill="${accent}"/>`;
  } else if (motif === 'arch') {
    shapes =
      `<path d="M58 380 L58 150 Q150 56 242 150 L242 380" fill="none" stroke="${stroke}" stroke-width="1.2"/>` +
      `<path d="M90 380 L90 174 Q150 110 210 174 L210 380" fill="none" stroke="${sub}" stroke-width="1"/>` +
      `<line x1="150" y1="88" x2="150" y2="332" stroke="${sub}" stroke-width="0.9"/>` +
      `<circle cx="150" cy="108" r="2.8" fill="${accent}"/>`;
  } else if (motif === 'beam') {
    shapes =
      `<polygon points="150,48 176,386 124,386" fill="rgba(242,239,233,0.025)" stroke="${stroke}" stroke-width="1.1"/>` +
      `<line x1="150" y1="26" x2="150" y2="386" stroke="${sub}" stroke-width="0.9"/>` +
      `<circle cx="150" cy="132" r="22" fill="none" stroke="${sub}" stroke-width="1"/>` +
      `<circle cx="150" cy="132" r="3" fill="${accent}"/>`;
  } else {
    shapes =
      `<rect x="68" y="96" width="164" height="214" rx="18" fill="none" stroke="${stroke}" stroke-width="1.1"/>` +
      `<rect x="98" y="132" width="104" height="142" rx="12" fill="none" stroke="${sub}" stroke-width="1"/>` +
      `<circle cx="150" cy="204" r="38" fill="none" stroke="${stroke}" stroke-width="1.1"/>` +
      `<circle cx="150" cy="204" r="2.8" fill="${accent}"/>`;
  }
  return `<svg viewBox="0 0 300 400" preserveAspectRatio="xMidYMid slice" class="m2-world-art" aria-hidden="true">${shapes}</svg>`;
}

/**
 * Connecting white + warm tungsten gold branch threads weaving between staggered gallery plates.
 */
function buildGalleryVinesSvg(): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const el = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string>) => {
    const n = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    return n;
  };
  const svg = el('svg', {
    class: 'm2-world-vines',
    viewBox: '0 0 390 540',
    fill: 'none',
    preserveAspectRatio: 'none',
    'aria-hidden': 'true',
  });
  const paths: ReadonlyArray<Record<string, string>> = [
    { d: 'M 164 218 C 194 188, 198 112, 224 72', stroke: 'rgba(242,239,233,0.18)', 'stroke-width': '1.05', 'stroke-linecap': 'round' },
    { d: 'M 164 218 C 194 188, 198 112, 224 72', stroke: 'rgba(248,246,241,0.44)', 'stroke-width': '1.2', 'stroke-linecap': 'round', class: 'm2-world-vine-pulse' },
    { d: 'M 224 268 C 198 286, 188 294, 164 310', stroke: 'rgba(229,169,76,0.28)', 'stroke-width': '1.1', 'stroke-linecap': 'round' },
    { d: 'M 224 268 C 198 286, 188 294, 164 310', stroke: 'rgba(240,179,84,0.72)', 'stroke-width': '1.35', 'stroke-linecap': 'round', class: 'm2-world-vine-pulse-slow' },
    { d: 'M 164 476 C 196 456, 198 386, 224 352', stroke: 'rgba(242,239,233,0.16)', 'stroke-width': '1.0', 'stroke-linecap': 'round' },
  ];
  for (const a of paths) svg.appendChild(el('path', a));

  svg.append(
    el('circle', { cx: '195', cy: '146', r: '2.4', fill: '#0c0f14', stroke: 'rgba(242,239,233,0.44)', 'stroke-width': '1' }),
    el('circle', { cx: '194', cy: '290', r: '3.2', fill: '#0c0f14', stroke: 'rgba(240,179,84,0.85)', 'stroke-width': '1.15' }),
    el('circle', { cx: '194', cy: '290', r: '1.3', fill: '#f0b354' }),
    el('circle', { cx: '196', cy: '416', r: '2.2', fill: '#0c0f14', stroke: 'rgba(242,239,233,0.36)', 'stroke-width': '1' }),
  );
  return svg;
}

export function mountWorldsView(ctx: M2ViewContext): M2MountedView {
  let tab: WorldsTab = 'gallery';
  let activeFilter: 'all' | 'active' | 'forked' | 'cold' = 'all';
  let searchQuery = '';
  let focusedCardId: string | null = null;
  let debounce: ReturnType<typeof setTimeout> | null = null;

  const root = document.createElement('section');
  root.className = 'm2-view m2-worlds';
  root.setAttribute('aria-label', 'Worlds');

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
  h1.textContent = ctx.label('Worlds');
  const sub = document.createElement('span');
  sub.className = 'm2-subtitle';
  sub.textContent = ctx.workbenchActive ? 'Active base map and preview branches' : 'Indexes and timelines';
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

  // Restored Phase 1.8 Gallery / State / Timeline strip
  const tabBar = document.createElement('div');
  tabBar.className = 'm2-tab-rail';
  tabBar.setAttribute('role', 'tablist');
  tabBar.setAttribute('aria-label', 'Worlds sections');

  const scroll = document.createElement('div');
  scroll.className = 'm2-scroll';
  const inner = document.createElement('div');
  inner.className = 'm2-content';
  scroll.appendChild(inner);

  const buildWorlds = (): WorldCardSpec[] => {
    if (ctx.workbenchActive) {
      return [...WORKBENCH_SHOWCASE_CARDS];
    }
    const ws = ctx.session.getWorldStateView();
    const list: WorldCardSpec[] = [
      {
        id: ctx.session.baseMap.base_map_id,
        title: ctx.session.baseMap.title || 'Empty ledger',
        subtitle: ws.total_entries === 0 ? 'Current local base map' : `Base v${ws.base_map_version} · ${pluralize(ws.total_entries, 'entry', 'entries')}`,
        status: 'active',
        badgeLabel: ctx.session.closedEpisodes.length > 0 ? `${ctx.session.closedEpisodes.length} ep` : 'Empty',
        tags: ['active', 'base'],
        motif: 'ring',
      },
    ];
    ctx.session.forks.forEach((fork, idx) => {
      list.push({
        id: fork.fork_id,
        title: /^fork_(\d+)$/i.test(fork.fork_id) ? `Branch ${idx + 1}` : fork.fork_id.replace(/_/g, ' '),
        subtitle: `${pluralize(fork.report.entries.length, 'entry', 'entries')} · isolated branch`,
        status: 'forked',
        badgeLabel: `B-${idx + 1}`,
        tags: ['forked', 'branch'],
        motif: idx % 2 === 0 ? 'arch' : 'beam',
      });
    });
    if (ws.cold_entries > 0) {
      list.push({
        id: 'cold_storage_index',
        title: 'Cold storage',
        subtitle: 'Dormant entries off the hot desk',
        status: 'cold',
        badgeLabel: pluralize(ws.cold_entries, 'item'),
        tags: ['cold', 'archive'],
        motif: 'grid',
      });
    }
    if (list.length < 2) {
      list.push({
        id: '__create__',
        title: 'New World Slot',
        subtitle: 'Open timeline or create branch',
        status: 'active',
        badgeLabel: 'Open',
        tags: ['new'],
        motif: 'beam',
        isCreateSlot: true,
      });
    }
    return list;
  };

  let activeCardEls: HTMLElement[] = [];

  const updateCenteredFocus = (): void => {
    if (tab !== 'gallery' || activeCardEls.length === 0) return;
    const sRect = scroll.getBoundingClientRect();
    if (sRect.height === 0) return;
    const mid = sRect.top + sRect.height * 0.48;
    let best: HTMLElement | null = null;
    let bestDist = Infinity;
    for (const el of activeCardEls) {
      const r = el.getBoundingClientRect();
      if (r.width === 0) continue;
      const d = Math.abs(r.top + r.height * 0.5 - mid);
      if (d < bestDist) {
        bestDist = d;
        best = el;
      }
    }
    for (const el of activeCardEls) {
      el.dataset['centered'] = el === best ? 'true' : 'false';
    }
  };

  const renderGalleryTab = (): void => {
    const searchWrap = document.createElement('label');
    searchWrap.className = 'm2-search';
    const sIcon = document.createElement('span');
    sIcon.className = 'm2-search-icon';
    sIcon.setAttribute('aria-hidden', 'true');
    sIcon.appendChild(createZyloIcon('worlds', { size: 16 }));
    const searchInput = document.createElement('input');
    searchInput.type = 'search';
    searchInput.className = 'm2-search-input';
    searchInput.value = searchQuery;
    searchInput.placeholder = 'Search worlds or tags';
    searchInput.setAttribute('aria-label', 'Search worlds');
    searchInput.setAttribute('enterkeyhint', 'search');
    searchWrap.append(sIcon, searchInput);

    const filters = document.createElement('div');
    filters.className = 'm2-filter-row';
    filters.setAttribute('role', 'group');
    filters.setAttribute('aria-label', 'Filter worlds');

    const stage = document.createElement('div');
    stage.className = 'm2-world-stage';
    const vines = buildGalleryVinesSvg();
    const grid = document.createElement('div');
    grid.className = 'm2-world-grid is-staggered';
    stage.append(vines, grid);

    const renderGrid = (): void => {
      const q = searchQuery.trim();
      const all = buildWorlds();
      const filtered = all.filter((w) => {
        if (activeFilter !== 'all' && w.status !== activeFilter) return false;
        if (!q) return true;
        return Boolean(scoreFuzzy(q, `${w.title} ${w.subtitle} ${w.tags.join(' ')}`));
      });
      grid.innerHTML = '';
      activeCardEls = [];
      vines.style.display = filtered.length < 2 ? 'none' : '';

      if (filtered.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'm2-empty-card';
        empty.textContent = q ? 'No worlds match that search.' : 'No worlds in this view yet.';
        grid.appendChild(empty);
        return;
      }

      filtered.forEach((w, idx) => {
        const isRight = idx % 2 === 1;
        const card = document.createElement('button');
        card.type = 'button';
        card.className = `m2-world-card ${isRight ? 'is-right' : 'is-left'}${w.status === 'active' && !w.isCreateSlot ? ' is-active' : ''}${w.isCreateSlot ? ' is-create-slot' : ''}`;
        card.dataset['centered'] = focusedCardId === w.id || (focusedCardId === null && idx === 0) ? 'true' : 'false';

        const bgUrl = !w.isCreateSlot ? getSceneBackground(w.id) : null;
        if (bgUrl) {
          const img = document.createElement('img');
          img.className = 'm2-world-cover-img';
          img.src = bgUrl;
          img.alt = '';
          const scrim = document.createElement('span');
          scrim.className = 'm2-world-scrim';
          scrim.setAttribute('aria-hidden', 'true');
          card.append(img, scrim);
        } else {
          card.innerHTML = buildCoverSvg(w.motif, w.status === 'active' && !w.isCreateSlot, w.isCreateSlot);
        }

        const badge = document.createElement('span');
        badge.className = 'm2-world-badge';
        if (w.status === 'active' && !w.isCreateSlot) {
          const dot = document.createElement('span');
          dot.className = 'm2-world-dot';
          dot.setAttribute('aria-hidden', 'true');
          badge.appendChild(dot);
        }
        const badgeTxt = document.createElement('span');
        badgeTxt.textContent = w.badgeLabel;
        badge.appendChild(badgeTxt);

        const meta = document.createElement('div');
        meta.className = 'm2-world-meta';
        const t = document.createElement('span');
        t.className = 'm2-world-title';
        highlightFuzzyDom(t, w.title, q);
        const s = document.createElement('span');
        s.className = 'm2-world-sub';
        s.textContent = w.subtitle;
        meta.append(t, s);

        card.append(badge, meta);
        card.addEventListener('pointerenter', () => {
          focusedCardId = w.id;
          for (const el of activeCardEls) el.dataset['centered'] = el === card ? 'true' : 'false';
        });
        card.addEventListener('focus', () => {
          focusedCardId = w.id;
          for (const el of activeCardEls) el.dataset['centered'] = el === card ? 'true' : 'false';
        });
        card.addEventListener('click', () => {
          ctx.bridge.haptic('selection');
          focusedCardId = w.id;
          if (w.isCreateSlot) {
            tab = 'timeline';
            render();
          } else if (w.status === 'cold') {
            tab = 'state';
            render();
          } else {
            ctx.selectTab('stage');
          }
        });
        activeCardEls.push(card);
        grid.appendChild(card);
      });
      requestAnimationFrame(updateCenteredFocus);
    };

    for (const [id, label, hasDot] of [
      ['all', 'All', false],
      ['active', 'Active', true],
      ['forked', 'Forked', false],
      ['cold', 'Cold storage', false],
    ] as const) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'm2-chip';
      chip.setAttribute('aria-pressed', String(id === activeFilter));
      chip.dataset['active'] = String(id === activeFilter);
      if (hasDot) {
        const dot = document.createElement('span');
        dot.className = 'm2-world-dot';
        dot.setAttribute('aria-hidden', 'true');
        chip.appendChild(dot);
      }
      const txt = document.createElement('span');
      txt.textContent = label;
      chip.appendChild(txt);
      chip.addEventListener('click', () => {
        activeFilter = id;
        for (const el of Array.from(filters.querySelectorAll<HTMLButtonElement>('.m2-chip'))) {
          const on = el === chip;
          el.dataset['active'] = String(on);
          el.setAttribute('aria-pressed', String(on));
        }
        ctx.bridge.haptic('selection');
        renderGrid();
      });
      filters.appendChild(chip);
    }

    searchInput.addEventListener('input', () => {
      searchQuery = searchInput.value;
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(renderGrid, 120);
    });

    // Scrollable Episode Shelf strip (Resume / Revisit / Fork)
    const shelfLabel = document.createElement('h2');
    shelfLabel.className = 'm2-section-label';
    shelfLabel.textContent = ctx.label('Episode shelf');
    const shelfRow = document.createElement('div');
    shelfRow.className = 'm2-episode-shelf';
    shelfRow.setAttribute('aria-label', ctx.label('Episode shelf'));

    const shelfItems: Array<{ title: string; meta: string; status: string; action: 'resume' | 'revisit' | 'fork' }> =
      ctx.workbenchActive
        ? [
            { title: 'Meridian Relay', meta: 'Turn 14 · Preview', status: 'Active', action: 'resume' },
            { title: 'Outer-Sector Log', meta: 'Snapshot 001', status: 'Sealed', action: 'revisit' },
            { title: 'Silent Meridian', meta: 'Alternate path', status: 'Fork', action: 'fork' },
          ]
        : ctx.turns.length > 0 || ctx.session.closedEpisodes.length > 0 || ctx.session.snapshots.length > 0
          ? [
              {
                title: ctx.session.baseMap.title || ctx.label('Empty world'),
                meta: `Turn ${formatCount(ctx.session.currentTurn)}`,
                status: 'Active',
                action: 'resume',
              },
              ...ctx.session.snapshots.slice(-2).reverse().map((s) => ({
                title: s.snapshot_id.replace(/^snap_/i, 'Checkpoint '),
                meta: `Turn ${formatCount(s.turn)}`,
                status: 'Sealed',
                action: 'revisit' as const,
              })),
            ]
          : [];

    if (shelfItems.length === 0) {
      const emptyShelf = document.createElement('div');
      emptyShelf.className = 'm2-group m2-form-pad m2-empty-shelf';
      const eTitle = document.createElement('span');
      eTitle.className = 'm2-row-title';
      eTitle.textContent = ctx.label('Empty ledger ready');
      const eSub = document.createElement('p');
      eSub.className = 'm2-muted';
      eSub.textContent = 'No episodes sealed yet. Mount the zero-token preview or import a world to populate your shelf.';
      emptyShelf.append(eTitle, eSub);
      shelfRow.appendChild(emptyShelf);
    } else {
      for (const item of shelfItems) {
        const sc = document.createElement('div');
        sc.className = 'm2-episode-card';
        const st = document.createElement('span');
        st.className = `m2-badge${item.status === 'Active' ? ' is-gold' : ''}`;
        st.textContent = item.status;
        const ti = document.createElement('strong');
        ti.className = 'm2-episode-title';
        ti.textContent = item.title;
        const me = document.createElement('span');
        me.className = 'm2-row-sub';
        me.textContent = item.meta;
        const btns = document.createElement('div');
        btns.className = 'm2-episode-btns';
        const b1 = document.createElement('button');
        b1.type = 'button';
        b1.className = 'm2-chip';
        b1.textContent = item.action === 'resume' ? ctx.label('Resume') : item.action === 'revisit' ? ctx.label('Revisit') : ctx.label('Fork');
        b1.addEventListener('click', () => {
          ctx.bridge.haptic('selection');
          if (item.action === 'resume') {
            ctx.selectTab('stage');
          } else if (item.action === 'revisit') {
            ctx.selectTab('ledger');
          } else {
            try {
              const nextNum = ctx.session.forks.length + 1;
              ctx.session.createWhatIfFork(`fork_${nextNum}`);
              ctx.toast(`Created branch ${nextNum}.`);
              render();
            } catch (err) {
              ctx.toast(err instanceof Error ? err.message : String(err));
            }
          }
        });
        btns.appendChild(b1);
        sc.append(st, ti, me, btns);
        shelfRow.appendChild(sc);
      }
    }

    // Native <dialog> bottom-sheet helper (`closedby="any"` + fallback backdrop click)
    const openBottomSheet = (sheetTitle: string, buildBody: (body: HTMLElement, close: () => void) => void): void => {
      const dlg = document.createElement('dialog');
      dlg.className = 'm2-sheet';
      dlg.setAttribute('aria-label', sheetTitle);
      dlg.setAttribute('closedby', 'any');

      const handle = document.createElement('div');
      handle.className = 'm2-sheet-handle';
      handle.setAttribute('aria-hidden', 'true');

      const head = document.createElement('div');
      head.className = 'm2-sheet-head';
      const titleEl = document.createElement('h3');
      titleEl.className = 'm2-sheet-title';
      titleEl.textContent = sheetTitle;
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'm2-btn m2-btn-ghost';
      closeBtn.textContent = 'Close';
      head.append(titleEl, closeBtn);

      const body = document.createElement('div');
      body.className = 'm2-sheet-body';

      const close = (): void => {
        if (typeof dlg.close === 'function' && dlg.open) dlg.close();
        dlg.remove();
      };
      closeBtn.addEventListener('click', close);
      dlg.addEventListener('cancel', (ev) => {
        ev.preventDefault();
        close();
      });
      dlg.addEventListener('click', (ev) => {
        if (ev.target === dlg) close();
      });

      buildBody(body, close);
      dlg.append(handle, head, body);
      root.appendChild(dlg);
      if (typeof dlg.showModal === 'function') {
        dlg.showModal();
      } else {
        dlg.setAttribute('open', '');
      }
    };

    // Compact 3-button strip triggering bottom sheets (declutters gallery scroll)
    const toolsStrip = document.createElement('div');
    toolsStrip.className = 'm2-sheet-triggers';

    const bgTrigger = document.createElement('button');
    bgTrigger.type = 'button';
    bgTrigger.className = 'm2-btn';
    bgTrigger.textContent = ctx.label('Stage backdrop');
    bgTrigger.addEventListener('click', () => {
      ctx.bridge.haptic('selection');
      openBottomSheet(ctx.label('Stage backdrop'), (body, close) => {
        const subLine = document.createElement('p');
        subLine.className = 'm2-muted';
        const refreshBg = (): void => {
          const has = Boolean(getSceneBackground(ctx.session.baseMap.base_map_id));
          subLine.textContent = has
            ? 'Custom local image active behind Stage prose.'
            : 'Default ambient obsidian field active.';
        };
        refreshBg();
        const row = document.createElement('div');
        row.className = 'm2-btn-row';
        const pickBtn = document.createElement('button');
        pickBtn.type = 'button';
        pickBtn.className = 'm2-btn m2-btn-primary';
        pickBtn.textContent = ctx.label('Choose');
        pickBtn.addEventListener('click', () => {
          void pickLocalImageDataUrl(960, 0.78).then((url) => {
            if (!url) return;
            setSceneBackground(ctx.session.baseMap.base_map_id, url);
            ctx.updateBackdrop();
            refreshBg();
            renderGrid();
            ctx.bridge.haptic('success');
            ctx.toast('Stage backdrop updated.');
            close();
          });
        });
        const clearBtn = document.createElement('button');
        clearBtn.type = 'button';
        clearBtn.className = 'm2-btn m2-btn-ghost';
        clearBtn.textContent = ctx.label('Clear');
        clearBtn.addEventListener('click', () => {
          setSceneBackground(ctx.session.baseMap.base_map_id, null);
          ctx.updateBackdrop();
          refreshBg();
          renderGrid();
          ctx.bridge.haptic('selection');
          ctx.toast('Backdrop cleared.');
        });
        row.append(pickBtn, clearBtn);
        body.append(subLine, row);
      });
    });

    const impTrigger = document.createElement('button');
    impTrigger.type = 'button';
    impTrigger.className = 'm2-btn';
    impTrigger.textContent = ctx.label('Import world');
    impTrigger.addEventListener('click', () => {
      ctx.bridge.haptic('selection');
      openBottomSheet(ctx.label('Import world'), (body, close) => {
        const impNote = document.createElement('p');
        impNote.className = 'm2-muted';
        impNote.textContent = 'Imports SillyTavern V2/V3 PNG or JSON, Lorebooks, Perchance, or Markdown notes locally.';
        const impRow = document.createElement('div');
        impRow.className = 'm2-btn-row';
        const impFileBtn = document.createElement('button');
        impFileBtn.type = 'button';
        impFileBtn.className = 'm2-btn m2-btn-primary';
        impFileBtn.textContent = ctx.bridge.isNative ? 'Import files (SAF)' : 'Import file';
        impFileBtn.addEventListener('click', () => {
          ctx.bridge.haptic('medium');
          if (ctx.bridge.isNative) {
            void ctx.bridge.safPickDocuments().then(async (pick) => {
              if (!pick || pick.files.length === 0) return;
              const imported = await ctx.session.importFromSafPick(pick);
              if (imported.length > 0) {
                ctx.bridge.haptic('success');
                ctx.fireWireBurst('worlds');
                ctx.toast(`Imported ${imported[0]!.title} (${imported[0]!.nodeCount} nodes).`);
                close();
                render();
              } else {
                ctx.toast('No supported world format found in selected files.');
              }
            });
            return;
          }
          const fileInput = document.createElement('input');
          fileInput.type = 'file';
          fileInput.accept = '.json,.png,.txt,.md,.markdown';
          fileInput.addEventListener('change', () => {
            const f = fileInput.files?.[0];
            if (!f) return;
            const isPng = f.name.toLowerCase().endsWith('.png');
            const reader = new FileReader();
            reader.onload = () => {
              void (async () => {
                try {
                  const raw = typeof reader.result === 'string' ? reader.result : '';
                  const payloadData = isPng ? (raw.split(',')[1] ?? '') : raw;
                  const imported = await ctx.session.importWorldPayload({
                    fileName: f.name,
                    encoding: isPng ? 'base64' : 'utf8',
                    data: payloadData,
                  });
                  ctx.bridge.haptic('success');
                  ctx.fireWireBurst('worlds');
                  ctx.toast(`Imported ${imported.title} (${imported.nodeCount} nodes).`);
                  close();
                  render();
                } catch (err) {
                  ctx.toast(err instanceof Error ? err.message : String(err));
                }
              })();
            };
            if (isPng) reader.readAsDataURL(f);
            else reader.readAsText(f);
          });
          fileInput.click();
        });
        impRow.appendChild(impFileBtn);

        if (ctx.bridge.isNative) {
          const impDirBtn = document.createElement('button');
          impDirBtn.type = 'button';
          impDirBtn.className = 'm2-btn';
          impDirBtn.textContent = 'Import folder';
          impDirBtn.addEventListener('click', () => {
            ctx.bridge.haptic('medium');
            void ctx.bridge.safPickFolder().then(async (pick) => {
              if (!pick || pick.files.length === 0) return;
              const imported = await ctx.session.importFromSafPick(pick);
              ctx.toast(`Imported ${imported.length} world${imported.length === 1 ? '' : 's'} from folder.`);
              close();
              render();
            });
          });
          impRow.appendChild(impDirBtn);
        }
        body.append(impNote, impRow);
      });
    });

    const wikiTrigger = document.createElement('button');
    wikiTrigger.type = 'button';
    wikiTrigger.className = 'm2-btn';
    wikiTrigger.textContent = ctx.label('Live Wiki JIT');
    wikiTrigger.addEventListener('click', () => {
      ctx.bridge.haptic('selection');
      openBottomSheet(ctx.label('Live Wiki JIT'), (body, close) => {
        const binding = ctx.session.wikiBinding;
        const wikiInfo = document.createElement('p');
        wikiInfo.className = 'm2-muted';
        wikiInfo.textContent = binding
          ? `${binding.label} · ${binding.priority === 'primary' ? 'Domain wiki (primary)' : 'Wikipedia (fallback)'} · ${binding.cadence.mode.replace('_', ' ')}`
          : 'Bind a MediaWiki API endpoint (wiki.gg or Fandom). Wikipedia acts only as fallback.';
        const wikiApiInput = document.createElement('input');
        wikiApiInput.type = 'url';
        wikiApiInput.className = 'm2-input';
        wikiApiInput.placeholder = 'https://example.wiki.gg/api.php';
        wikiApiInput.value = binding?.apiUrl ?? '';
        wikiApiInput.setAttribute('aria-label', 'MediaWiki API URL');
        const wikiQueryInput = document.createElement('input');
        wikiQueryInput.type = 'text';
        wikiQueryInput.className = 'm2-input';
        wikiQueryInput.placeholder = 'Article title to fetch into Base Map';
        wikiQueryInput.setAttribute('aria-label', 'Wiki article title');
        const wikiBtns = document.createElement('div');
        wikiBtns.className = 'm2-btn-row';
        const bindBtn = document.createElement('button');
        bindBtn.type = 'button';
        bindBtn.className = 'm2-btn';
        bindBtn.textContent = 'Bind source';
        bindBtn.addEventListener('click', () => {
          if (!wikiApiInput.value.trim()) return;
          void ctx.session.bindWikiSource(wikiApiInput.value.trim()).then((next) => {
            ctx.bridge.haptic('selection');
            ctx.toast(`Bound ${next.label} (${next.priority}).`);
            close();
            render();
          }).catch((err: unknown) => {
            ctx.toast(err instanceof Error ? err.message : String(err));
          });
        });
        const fetchWikiBtn = document.createElement('button');
        fetchWikiBtn.type = 'button';
        fetchWikiBtn.className = 'm2-btn m2-btn-primary';
        fetchWikiBtn.textContent = 'Fetch and append';
        fetchWikiBtn.addEventListener('click', () => {
          const apiUrl = wikiApiInput.value.trim() || ctx.session.wikiBinding?.apiUrl || '';
          const q = wikiQueryInput.value.trim();
          if (!apiUrl || !q) {
            ctx.toast('Enter both a MediaWiki API URL and an article title.');
            return;
          }
          ctx.bridge.haptic('medium');
          void ctx.bridge.wikiFetchExtract(apiUrl, q).then(async (res) => {
            const count = await ctx.session.ingestWikiExtract(res);
            ctx.bridge.haptic('success');
            ctx.toast(`Appended "${res.title}" (${count} base nodes).`);
            close();
            render();
          }).catch((err: unknown) => {
            ctx.toast(err instanceof Error ? err.message : String(err));
          });
        });
        wikiBtns.append(bindBtn, fetchWikiBtn);
        body.append(wikiInfo, wikiApiInput, wikiQueryInput, wikiBtns);
      });
    });

    toolsStrip.append(bgTrigger, impTrigger, wikiTrigger);

    renderGrid();
    inner.append(searchWrap, filters, toolsStrip, shelfLabel, shelfRow, stage);
  };

  const renderStateTab = (): void => {
    const ws = ctx.session.getWorldStateView();
    const metrics = document.createElement('div');
    metrics.className = 'm2-stat-grid';
    for (const [k, v, acc] of [
      ['Base map', `v${ws.base_map_version}`, true],
      ['Entries', formatCount(ws.total_entries), false],
      ['Hot / Cold', `${ws.hot_entries} / ${ws.cold_entries}`, false],
      ['Divergences', formatCount(ws.divergences.length), false],
    ] as const) {
      const card = document.createElement('div');
      card.className = 'm2-stat';
      const kl = document.createElement('span');
      kl.className = 'm2-stat-k';
      kl.textContent = k;
      const vl = document.createElement('span');
      vl.className = `m2-stat-v${acc ? ' is-accent' : ''}`;
      vl.textContent = v;
      card.append(kl, vl);
      metrics.appendChild(card);
    }

    const coldLabel = document.createElement('h2');
    coldLabel.className = 'm2-section-label';
    coldLabel.textContent = `Cold storage · ${pluralize(ws.cold_ids.length, 'entry', 'entries')}`;
    const coldGroup = document.createElement('div');
    coldGroup.className = 'm2-group';
    if (ws.cold_ids.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'm2-row';
      const p = document.createElement('span');
      p.className = 'm2-muted';
      p.textContent = 'No dormant entries in cold storage.';
      empty.appendChild(p);
      coldGroup.appendChild(empty);
    } else {
      for (const id of ws.cold_ids) {
        const row = document.createElement('div');
        row.className = 'm2-row';
        const info = document.createElement('span');
        info.className = 'm2-row-title';
        info.textContent = id.replace(/_/g, ' ');
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'm2-chip';
        btn.textContent = 'Recall';
        btn.addEventListener('click', () => {
          ctx.session.pinColdEntry(id);
          ctx.bridge.haptic('selection');
          ctx.fireWireBurst('worlds');
          ctx.toast('Entry recalled to active context.');
          render();
        });
        row.append(info, btn);
        coldGroup.appendChild(row);
      }
    }

    inner.append(metrics, coldLabel, coldGroup);
  };

  const renderTimelineTab = (): void => {
    const metrics = document.createElement('div');
    metrics.className = 'm2-stat-grid';
    for (const [k, v, acc] of [
      ['Promotions', formatCount(ctx.session.promotions.length), false],
      ['Branches', formatCount(ctx.session.forks.length), true],
      ['Episodes', formatCount(ctx.session.closedEpisodes.length), false],
      ['Turn', formatCount(ctx.session.currentTurn), false],
    ] as const) {
      const card = document.createElement('div');
      card.className = 'm2-stat';
      const kl = document.createElement('span');
      kl.className = 'm2-stat-k';
      kl.textContent = k;
      const vl = document.createElement('span');
      vl.className = `m2-stat-v${acc ? ' is-accent' : ''}`;
      vl.textContent = v;
      card.append(kl, vl);
      metrics.appendChild(card);
    }

    const tlLabel = document.createElement('h2');
    tlLabel.className = 'm2-section-label';
    tlLabel.textContent = 'What-if timeline';
    const tlGroup = document.createElement('div');
    tlGroup.className = 'm2-group m2-tl-wrap';

    const tlList = document.createElement('div');
    tlList.className = 'm2-tl-list';
    const spine = document.createElement('span');
    spine.className = 'm2-tl-line';
    spine.setAttribute('aria-hidden', 'true');
    tlList.appendChild(spine);

    const addNode = (title: string, meta: string, active: boolean, badgeLabel: string): void => {
      const row = document.createElement('div');
      row.className = 'm2-tl-row';
      const node = document.createElement('span');
      node.className = `m2-tl-node${active ? ' is-active' : ''}`;
      node.setAttribute('aria-hidden', 'true');
      const mCol = document.createElement('div');
      mCol.className = 'm2-row-meta';
      const t = document.createElement('span');
      t.className = 'm2-row-title';
      t.textContent = title;
      const s = document.createElement('span');
      s.className = 'm2-row-sub';
      s.textContent = meta;
      mCol.append(t, s);
      const b = document.createElement('span');
      b.className = `m2-badge${active ? ' is-active' : ''}`;
      b.textContent = badgeLabel;
      row.append(node, mCol, b);
      tlList.appendChild(row);
    };

    addNode(ctx.session.baseMap.title || 'Baseline ledger', `Turn ${formatCount(ctx.session.currentTurn)}`, true, 'Trunk');
    ctx.session.forks.forEach((f, idx) => {
      addNode(
        /^fork_(\d+)$/i.test(f.fork_id) ? `Branch ${idx + 1}` : f.fork_id.replace(/_/g, ' '),
        pluralize(f.report.entries.length, 'entry', 'entries'),
        false,
        'Isolated',
      );
    });
    tlGroup.appendChild(tlList);

    const actions = document.createElement('div');
    actions.className = 'm2-btn-row';
    const forkBtn = document.createElement('button');
    forkBtn.type = 'button';
    forkBtn.className = 'm2-btn m2-btn-primary';
    forkBtn.textContent = 'Create what-if branch';
    forkBtn.addEventListener('click', () => {
      try {
        const nextNum = ctx.session.forks.length + 1;
        ctx.session.createWhatIfFork(`fork_${nextNum}`);
        ctx.bridge.haptic('success');
        ctx.fireWireBurst('worlds');
        ctx.toast(`Created Branch ${nextNum}. Parent preserved.`);
        render();
      } catch (err) {
        ctx.toast(err instanceof Error ? err.message : String(err));
      }
    });
    const promoBtn = document.createElement('button');
    promoBtn.type = 'button';
    promoBtn.className = 'm2-btn';
    promoBtn.textContent = 'Promote aftermath';
    promoBtn.addEventListener('click', () => {
      try {
        const res = ctx.session.promoteAftermathV2();
        ctx.bridge.haptic('medium');
        ctx.fireWireBurst('worlds');
        ctx.toast(`Promoted base map v${res.promoted_base_map.version}.`);
        render();
      } catch (err) {
        ctx.toast(err instanceof Error ? err.message : String(err));
      }
    });
    actions.append(forkBtn, promoBtn);

    const note = document.createElement('p');
    note.className = 'm2-muted';
    note.textContent = 'Branch paths stay isolated until merged.';

    inner.append(metrics, tlLabel, tlGroup, actions, note);
  };

  const render = (): void => {
    tabBar.innerHTML = '';
    for (const [id, label] of [
      ['gallery', 'Gallery'],
      ['state', 'State'],
      ['timeline', 'Timeline'],
    ] as const) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'm2-tab';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(tab === id));
      btn.dataset['active'] = String(tab === id);
      btn.textContent = ctx.label(label);
      btn.addEventListener('click', () => {
        if (tab === id) return;
        tab = id;
        ctx.bridge.haptic('selection');
        render();
      });
      tabBar.appendChild(btn);
    }

    inner.innerHTML = '';
    if (tab === 'gallery') renderGalleryTab();
    else if (tab === 'state') renderStateTab();
    else renderTimelineTab();
  };

  render();
  root.append(bar, tabBar, scroll);

  const onScroll = (): void => {
    bar.dataset['scrolled'] = scroll.scrollTop > 8 ? 'true' : 'false';
    updateCenteredFocus();
  };
  scroll.addEventListener('scroll', onScroll, { passive: true });

  return {
    element: root,
    dispose() {
      if (debounce) clearTimeout(debounce);
      scroll.removeEventListener('scroll', onScroll);
    },
  };
}
