/**
 * M2 Worlds View (`apps/eye/src/ui/views/worlds.ts`)
 *
 * Clean, distraction-free world library:
 * - Zero ornamental SVG squiggles.
 * - Live fuzzy search with `<mark>` match highlight.
 * - Sentence-case filter chips + honest singular/plural counts (`1 entry` vs `2 entries`).
 * - Scene background picker stored locally (blurred darkroom stage backdrop).
 */
import { getSceneBackground, pickLocalImageDataUrl, setSceneBackground } from '../media-slots.js';
import { highlightFuzzyDom, scoreFuzzy } from '../text-format.js';
import { createZyloIcon } from '../zylo-icons.js';
import type { M2MountedView, M2ViewContext } from './types.js';
import { pluralize } from './types.js';

interface WorldCardSpec {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly status: 'active' | 'forked' | 'cold';
  readonly entryCount: number;
  readonly tags: readonly string[];
  readonly motif: 'ring' | 'arch' | 'beam' | 'grid';
}

function buildCoverSvg(motif: WorldCardSpec['motif'], active: boolean): string {
  const accent = active ? '#e5a94c' : 'rgba(242,239,233,0.45)';
  const stroke = 'rgba(242,239,233,0.22)';
  const sub = 'rgba(164,171,182,0.16)';
  let shapes = '';
  if (motif === 'ring') {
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

export function mountWorldsView(ctx: M2ViewContext): M2MountedView {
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
  h1.textContent = 'Worlds';
  const sub = document.createElement('span');
  sub.className = 'm2-subtitle';
  sub.textContent = ctx.workbenchActive ? 'Active base map and preview branches' : 'Local world indexes and timelines';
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

  // Search box
  const searchWrap = document.createElement('label');
  searchWrap.className = 'm2-search';
  const sIcon = document.createElement('span');
  sIcon.className = 'm2-search-icon';
  sIcon.setAttribute('aria-hidden', 'true');
  sIcon.appendChild(createZyloIcon('worlds', { size: 16 }));
  const searchInput = document.createElement('input');
  searchInput.type = 'search';
  searchInput.className = 'm2-search-input';
  searchInput.placeholder = 'Search worlds or tags';
  searchInput.setAttribute('aria-label', 'Search worlds');
  searchInput.setAttribute('enterkeyhint', 'search');
  searchWrap.append(sIcon, searchInput);

  // Filter chips
  let activeFilter: 'all' | 'active' | 'forked' | 'cold' = 'all';
  const filters = document.createElement('div');
  filters.className = 'm2-filter-row';
  filters.setAttribute('role', 'tablist');
  filters.setAttribute('aria-label', 'Filter worlds');

  const grid = document.createElement('div');
  grid.className = 'm2-world-grid is-staggered';

  const buildWorlds = (): WorldCardSpec[] => {
    const baseEntries = ctx.session.currentReport.entries.length;
    const coldCount = ctx.session.getWorldStateView().cold_entries;
    const list: WorldCardSpec[] = [
      {
        id: ctx.session.baseMap.base_map_id,
        title: ctx.session.baseMap.title || 'Empty ledger',
        subtitle: ctx.workbenchActive ? 'Workbench preview base map' : 'Current local base map',
        status: 'active',
        entryCount: baseEntries,
        tags: ['active', 'base'],
        motif: 'ring',
      },
    ];
    ctx.session.forks.forEach((fork, idx) => {
      list.push({
        id: fork.fork_id,
        title: /^fork_(\d+)$/i.test(fork.fork_id) ? `Branch ${idx + 1}` : fork.fork_id.replace(/_/g, ' '),
        subtitle: 'What-if branch',
        status: 'forked',
        entryCount: fork.report.entries.length,
        tags: ['forked', 'branch'],
        motif: idx % 2 === 0 ? 'arch' : 'beam',
      });
    });
    if (coldCount > 0) {
      list.push({
        id: 'cold_storage_index',
        title: 'Cold storage',
        subtitle: 'Dormant entries off the hot desk',
        status: 'cold',
        entryCount: coldCount,
        tags: ['cold', 'archive'],
        motif: 'grid',
      });
    }
    return list;
  };

  const renderGrid = (): void => {
    const q = searchInput.value.trim();
    const all = buildWorlds();
    const filtered = all.filter((w) => {
      if (activeFilter !== 'all' && w.status !== activeFilter) return false;
      if (!q) return true;
      return Boolean(scoreFuzzy(q, `${w.title} ${w.subtitle} ${w.tags.join(' ')}`));
    });
    grid.innerHTML = '';

    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'm2-empty-card';
      empty.textContent = q ? 'No worlds match that search.' : 'No worlds in this view yet.';
      grid.appendChild(empty);
      return;
    }

    for (const w of filtered) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `m2-world-card${w.status === 'active' ? ' is-active' : ''}`;
      card.innerHTML = buildCoverSvg(w.motif, w.status === 'active');

      const badge = document.createElement('span');
      badge.className = 'm2-world-badge';
      badge.textContent = w.entryCount === 0 ? 'Empty' : pluralize(w.entryCount, 'entry', 'entries');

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
      card.addEventListener('click', () => {
        ctx.bridge.haptic('selection');
        if (w.status === 'cold') {
          ctx.selectTab('ledger');
        } else {
          ctx.selectTab('stage');
        }
      });
      grid.appendChild(card);
    }
  };

  for (const [id, label] of [
    ['all', 'All'],
    ['active', 'Active'],
    ['forked', 'Forked'],
    ['cold', 'Cold'],
  ] as const) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'm2-chip';
    chip.setAttribute('role', 'tab');
    chip.setAttribute('aria-selected', String(id === activeFilter));
    chip.dataset['active'] = String(id === activeFilter);
    chip.textContent = label;
    chip.addEventListener('click', () => {
      activeFilter = id;
      for (const el of Array.from(filters.querySelectorAll<HTMLButtonElement>('.m2-chip'))) {
        const on = el === chip;
        el.dataset['active'] = String(on);
        el.setAttribute('aria-selected', String(on));
      }
      ctx.bridge.haptic('selection');
      renderGrid();
    });
    filters.appendChild(chip);
  }

  let debounce: ReturnType<typeof setTimeout> | null = null;
  searchInput.addEventListener('input', () => {
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(renderGrid, 120);
  });

  // Scene background card
  const bgGroup = document.createElement('div');
  bgGroup.className = 'm2-group';
  const bgRow = document.createElement('div');
  bgRow.className = 'm2-row';
  const bgMeta = document.createElement('div');
  bgMeta.className = 'm2-row-meta';
  const bgTitle = document.createElement('span');
  bgTitle.className = 'm2-row-title';
  bgTitle.textContent = 'Stage backdrop';
  const bgSub = document.createElement('span');
  bgSub.className = 'm2-row-sub';
  const refreshBg = (): void => {
    const has = Boolean(getSceneBackground(ctx.session.baseMap.base_map_id));
    bgSub.textContent = has ? 'Custom local image active (dimmed behind prose)' : 'Default ambient obsidian field';
  };
  refreshBg();
  bgMeta.append(bgTitle, bgSub);

  const bgBtns = document.createElement('div');
  bgBtns.className = 'm2-row-actions';
  const pickBtn = document.createElement('button');
  pickBtn.type = 'button';
  pickBtn.className = 'm2-btn';
  pickBtn.textContent = 'Choose';
  pickBtn.addEventListener('click', () => {
    void pickLocalImageDataUrl(960, 0.78).then((url) => {
      if (!url) return;
      setSceneBackground(ctx.session.baseMap.base_map_id, url);
      ctx.updateBackdrop();
      refreshBg();
      ctx.bridge.haptic('success');
      ctx.toast('Stage backdrop updated.');
    });
  });
  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = 'm2-btn m2-btn-ghost';
  clearBtn.textContent = 'Clear';
  clearBtn.addEventListener('click', () => {
    setSceneBackground(ctx.session.baseMap.base_map_id, null);
    ctx.updateBackdrop();
    refreshBg();
    ctx.bridge.haptic('selection');
  });
  bgBtns.append(pickBtn, clearBtn);
  bgRow.append(bgMeta, bgBtns);
  bgGroup.appendChild(bgRow);

  renderGrid();
  inner.append(searchWrap, filters, grid, bgGroup);
  scroll.appendChild(inner);
  root.append(bar, scroll);

  scroll.addEventListener('scroll', () => {
    bar.dataset['scrolled'] = scroll.scrollTop > 8 ? 'true' : 'false';
  }, { passive: true });

  return {
    element: root,
    dispose() {
      if (debounce) clearTimeout(debounce);
    },
  };
}
