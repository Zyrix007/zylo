/**
 * Worlds Discovery 2.5D Card Gallery (`WORLDS 01` — `worlds_discovery_gallery.html` + v5 additions):
 * - Liquid Glass search bar + filter pills (`All`, `Active`, `Forked`, `Cold Storage`, plus tags).
 * - Staggered 2-column 2.5D cover-art cards with gentle `12-16deg` cant springing smoothly flat (`0deg`)
 *   when centered in viewport or hovered/focused.
 * - Corner-to-corner thick organic white/grey neural vines linking cards with synaptic junction nodes.
 * - Honest Empty-App mode vs. neutral zero-token Workbench preview cards.
 * - Optional per-world Scene Background uploader driving PLAY's blurred backdrop.
 */
import type { EyeSession } from '../adapters/engine-session.js';
import {
  animateFlip,
  animateSpringEntrance,
  attachMagneticHover,
  runViewTransition,
  setWorldCardCantTarget,
  triggerHaptic,
} from '../gestures/springs.js';
import { attachLongPress } from '../gestures/gestures.js';
import { getSceneBackground, pickLocalImageDataUrl, setSceneBackground } from './media-slots.js';
import { highlightFuzzyDom, scoreFuzzy } from './text-format.js';
import { buildProceduralWorldCover, triggerVineTransmit } from './vines.js';
import { animateZyloIconVerb, createZyloIcon } from './zylo-icons.js';

export type WorldGalleryFilter = 'all' | 'active' | 'forked' | 'cold' | string;

export interface WorldCardEntry {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly status: 'active' | 'forked' | 'cold';
  readonly episodesLabel: string;
  readonly tags: readonly string[];
  readonly coverVariant: 'orbital' | 'archive' | 'spire' | 'vault';
  readonly seed: number;
  readonly isCreateSlot?: boolean;
}

const WORKBENCH_CARDS: readonly WorldCardEntry[] = Object.freeze([
  {
    id: 'bmap_workbench_preview',
    title: 'Meridian Relay',
    subtitle: 'Silent orbital post',
    status: 'active',
    episodesLabel: '14 EP',
    tags: ['orbital', 'baseline'],
    coverVariant: 'orbital',
    seed: 1,
  },
  {
    id: 'wb_archive',
    title: 'Outer-Sector Archive',
    subtitle: 'Sunken ledger hall',
    status: 'forked',
    episodesLabel: '09 EP',
    tags: ['archive', 'fork'],
    coverVariant: 'archive',
    seed: 2,
  },
  {
    id: 'wb_spire',
    title: 'Null-Spire',
    subtitle: 'Starless glass spire',
    status: 'active',
    episodesLabel: '06 EP',
    tags: ['observatory', 'baseline'],
    coverVariant: 'spire',
    seed: 3,
  },
  {
    id: 'wb_vault',
    title: 'Kestrel Vault',
    subtitle: 'Frozen transit ring',
    status: 'cold',
    episodesLabel: '03 EP',
    tags: ['cold', 'sealed'],
    coverVariant: 'vault',
    seed: 4,
  },
]);

function buildGalleryVinesSvg(uid: string): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const el = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string>) => {
    const n = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    return n;
  };
  const svg = el('svg', {
    class: 'eye-gallery-vines',
    viewBox: '0 0 390 540',
    fill: 'none',
    preserveAspectRatio: 'none',
    'aria-hidden': 'true',
  });
  const defs = el('defs', {});
  const filter = el('filter', {
    id: `gv-${uid}`,
    filterUnits: 'userSpaceOnUse',
    x: '-40',
    y: '-40',
    width: '470',
    height: '620',
  });
  filter.appendChild(el('feGaussianBlur', { stdDeviation: '3.2', result: 'blur' }));
  const merge = el('feMerge', {});
  merge.append(el('feMergeNode', { in: 'blur' }), el('feMergeNode', { in: 'SourceGraphic' }));
  filter.appendChild(merge);
  defs.appendChild(filter);
  svg.appendChild(defs);

  const gFilter = `url(#gv-${uid})`;
  const paths: ReadonlyArray<Record<string, string>> = [
    { d: 'M 4 22 C 36 16, 52 38, 72 48', stroke: 'rgba(156,163,175,0.45)', 'stroke-width': '2.4', 'stroke-linecap': 'round' },
    { d: 'M 386 64 C 354 58, 338 78, 318 86', stroke: 'rgba(156,163,175,0.42)', 'stroke-width': '2.2', 'stroke-linecap': 'round' },
    // Card 1 bottom-right -> Card 2 top-left
    { d: 'M 164 218 C 194 188, 198 112, 224 72', stroke: 'rgba(255,255,255,0.80)', 'stroke-width': '2.8', 'stroke-linecap': 'round', filter: gFilter },
    { d: 'M 160 226 C 196 196, 204 118, 228 78', stroke: 'rgba(156,163,175,0.46)', 'stroke-width': '1.6', 'stroke-linecap': 'round' },
    { d: 'M 164 218 C 194 188, 198 112, 224 72', stroke: 'rgba(255,255,255,0.96)', 'stroke-width': '2.1', 'stroke-linecap': 'round', class: 'vine-pulse' },
    // Card 1 -> Card 3
    { d: 'M 34 232 C 18 258, 20 278, 34 302', stroke: 'rgba(255,255,255,0.74)', 'stroke-width': '2.5', 'stroke-linecap': 'round', filter: gFilter },
    // Diagonal Card 2 -> Card 3
    { d: 'M 224 268 C 198 286, 188 294, 164 310', stroke: 'rgba(255,255,255,0.82)', 'stroke-width': '3.0', 'stroke-linecap': 'round', filter: gFilter },
    { d: 'M 228 276 C 202 296, 192 302, 168 316', stroke: 'rgba(156,163,175,0.46)', 'stroke-width': '1.6', 'stroke-linecap': 'round' },
    { d: 'M 224 268 C 198 286, 188 294, 164 310', stroke: 'rgba(0,229,255,0.72)', 'stroke-width': '1.8', 'stroke-linecap': 'round', class: 'vine-pulse-slow' },
    // Card 2 -> Card 4
    { d: 'M 352 268 C 368 296, 366 322, 352 346', stroke: 'rgba(255,255,255,0.72)', 'stroke-width': '2.4', 'stroke-linecap': 'round', filter: gFilter },
    // Card 3 -> Card 4
    { d: 'M 164 476 C 196 456, 198 386, 224 352', stroke: 'rgba(255,255,255,0.76)', 'stroke-width': '2.8', 'stroke-linecap': 'round', filter: gFilter },
    { d: 'M 168 484 C 204 462, 206 392, 230 358', stroke: 'rgba(156,163,175,0.42)', 'stroke-width': '1.5', 'stroke-linecap': 'round' },
    // Trailing anchors
    { d: 'M 38 492 C 26 514, 12 526, 0 536', stroke: 'rgba(156,163,175,0.36)', 'stroke-width': '2.0', 'stroke-linecap': 'round' },
    { d: 'M 348 518 C 360 528, 374 534, 390 538', stroke: 'rgba(156,163,175,0.36)', 'stroke-width': '2.0', 'stroke-linecap': 'round' },
  ];
  for (const a of paths) svg.appendChild(el('path', a));

  svg.append(
    el('circle', { cx: '195', cy: '146', r: '3.4', fill: '#000000', stroke: 'rgba(255,255,255,0.88)', 'stroke-width': '1.2' }),
    el('circle', { cx: '194', cy: '290', r: '3.6', fill: '#000000', stroke: 'rgba(255,255,255,0.92)', 'stroke-width': '1.2' }),
    el('circle', { cx: '194', cy: '290', r: '1.4', fill: '#00E5FF' }),
    el('circle', { cx: '196', cy: '416', r: '3.2', fill: '#000000', stroke: 'rgba(255,255,255,0.86)', 'stroke-width': '1.15' }),
  );
  return svg;
}

export function collectWorldGalleryCards(session: EyeSession, workbenchActive: boolean): WorldCardEntry[] {
  if (workbenchActive) {
    return [...WORKBENCH_CARDS];
  }
  const ws = session.getWorldStateView();
  const cards: WorldCardEntry[] = [
    {
      id: ws.base_map_id,
      title: session.baseMap.title || 'Empty Ledger',
      subtitle: `Base v${ws.base_map_version} // ${ws.total_entries} entries`,
      status: 'active',
      episodesLabel: `${Math.max(0, session.closedEpisodes.length).toString().padStart(2, '0')} EP`,
      tags: ['baseline', 'active'],
      coverVariant: 'orbital',
      seed: 1,
    },
  ];
  session.forks.forEach((f, idx) => {
    cards.push({
      id: f.fork_id,
      title: `Fork ${f.fork_id}`,
      subtitle: 'What-If timeline branch',
      status: 'forked',
      episodesLabel: `B-${idx + 1}`,
      tags: ['fork', 'timeline'],
      coverVariant: 'archive',
      seed: idx + 2,
    });
  });
  ws.cold_ids.slice(0, 2).forEach((cid, idx) => {
    cards.push({
      id: cid,
      title: cid,
      subtitle: 'Dormant cold storage record',
      status: 'cold',
      episodesLabel: 'COLD',
      tags: ['cold', 'sealed'],
      coverVariant: 'vault',
      seed: idx + 4,
    });
  });
  if (cards.length < 2) {
    cards.push({
      id: '__create__',
      title: 'New World Slot',
      subtitle: 'Load ledger or bind cover',
      status: 'active',
      episodesLabel: 'EMPTY',
      tags: ['new'],
      coverVariant: 'spire',
      seed: 3,
      isCreateSlot: true,
    });
  }
  return cards;
}

export function renderWorldsGallery(
  body: HTMLElement,
  sheetRoot: HTMLElement,
  scroller: HTMLElement,
  session: EyeSession,
  opts: {
    readonly workbenchActive: boolean;
    readonly onSelectWorld: (card: WorldCardEntry, sourceEl?: HTMLElement) => void;
    readonly onSceneBgChanged: (worldId: string, dataUrl: string | null) => void;
    readonly onOpenTimeline: () => void;
    readonly onWireBurst?: ((originId?: string) => void) | undefined;
    readonly isReducedMotion?: (() => boolean) | undefined;
  },
): () => void {
  const cards = collectWorldGalleryCards(session, opts.workbenchActive);
  let activeFilter: WorldGalleryFilter = 'all';
  let query = '';
  let focusedCardId: string | null = cards[0]?.id ?? null;

  const allTags = [...new Set(cards.flatMap((c) => c.tags))].slice(0, 3);

  const controls = document.createElement('div');
  controls.className = 'eye-gallery-controls';

  const searchWrap = document.createElement('label');
  searchWrap.className = 'eye-search-bar liquid-glass';
  const searchIcon = document.createElement('span');
  searchIcon.className = 'eye-search-icon';
  searchIcon.setAttribute('aria-hidden', 'true');
  searchIcon.appendChild(createZyloIcon('search', { size: 16 }));
  const searchInput = document.createElement('input');
  searchInput.type = 'search';
  searchInput.className = 'eye-search-input';
  searchInput.placeholder = 'Search worlds, eras, or tags.';
  searchInput.setAttribute('aria-label', 'Search worlds');
  searchWrap.append(searchIcon, searchInput);

  const pillsRow = document.createElement('div');
  pillsRow.className = 'eye-filter-pills';
  pillsRow.setAttribute('role', 'group');
  pillsRow.setAttribute('aria-label', 'Filter worlds');

  const filterDefs: Array<{ id: string; label: string; dot?: boolean }> = [
    { id: 'all', label: 'All' },
    { id: 'active', label: 'Active', dot: true },
    { id: 'forked', label: 'Forked' },
    { id: 'cold', label: 'Cold Storage' },
    ...allTags.map((t) => ({ id: `tag:${t}`, label: t })),
  ];

  const pillEls: HTMLButtonElement[] = [];
  const cardEls: HTMLElement[] = [];
  const pillMagCleanups: Array<() => void> = [];
  let searchTimer: number | null = null;
  const longPressCleanups: Array<() => void> = [];

  // Native popover="auto" context menu for long-press / right-click on world cards (ac_9 + B2 morph)
  const ctxMenu = document.createElement('div');
  ctxMenu.className = 'eye-context-menu liquid-glass liquid-glass-elevated';
  ctxMenu.setAttribute('popover', 'auto');
  ctxMenu.setAttribute('role', 'menu');
  ctxMenu.setAttribute('aria-label', 'World actions');
  let ctxTargetCard: WorldCardEntry | null = null;

  const hideCtxMenu = (): void => {
    try {
      (ctxMenu as HTMLElement & { hidePopover?: () => void }).hidePopover?.();
    } catch {
      // Ignore if already closed.
    }
  };

  const makeCtxItem = (label: string, fn: (card: WorldCardEntry) => void): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'eye-context-item';
    b.setAttribute('role', 'menuitem');
    b.textContent = label;
    b.addEventListener('click', () => {
      const target = ctxTargetCard;
      hideCtxMenu();
      triggerHaptic('tap');
      if (target) fn(target);
    });
    return b;
  };

  const ctxOpen = makeCtxItem('Open World', (card) => {
    if (card.isCreateSlot) opts.onOpenTimeline();
    else opts.onSelectWorld(card);
  });
  const ctxSetBg = makeCtxItem('Set Scene BG', (card) => {
    void pickLocalImageDataUrl(960, 0.78).then((url) => {
      if (!url) return;
      setSceneBackground(card.id, url);
      opts.onSceneBgChanged(card.id, url);
      syncBgStatus();
    });
  });
  const ctxClearBg = makeCtxItem('Clear Scene BG', (card) => {
    setSceneBackground(card.id, null);
    opts.onSceneBgChanged(card.id, null);
    syncBgStatus();
  });
  const ctxTimeline = makeCtxItem('Open Timeline', () => opts.onOpenTimeline());
  ctxMenu.append(ctxOpen, ctxSetBg, ctxClearBg, ctxTimeline);

  const openCtxMenuAt = (card: WorldCardEntry, x: number, y: number, sourceCardEl?: HTMLElement): void => {
    ctxTargetCard = card;
    ctxClearBg.hidden = !getSceneBackground(card.id);
    let ax = Number.isFinite(x) ? x : 0;
    let ay = Number.isFinite(y) ? y : 0;
    if (ax === 0 && ay === 0 && sourceCardEl) {
      const cr = sourceCardEl.getBoundingClientRect();
      ax = cr.left + 12;
      ay = cr.top + 12;
    }
    const sheetHost = sheetRoot.closest('.eye-sheet') ?? sheetRoot;
    const headerRect = sheetHost.querySelector('.eye-chamber-header')?.getBoundingClientRect();
    const footerRect = sheetHost.querySelector('.eye-sheet-footer')?.getBoundingClientRect();
    const hdrBottom = headerRect && Number.isFinite(headerRect.bottom) ? headerRect.bottom : 108;
    const ftrTop = footerRect && Number.isFinite(footerRect.top) ? footerRect.top : (globalThis.innerHeight || 844) - 48;
    const minTop = Math.max(12, Math.ceil(hdrBottom + 8));
    const maxLeft = Math.max(12, (globalThis.innerWidth || 390) - 216);
    const bottomLimit = Math.floor(ftrTop - 224);
    const maxTop = Math.max(minTop, bottomLimit);
    ctxMenu.style.left = `${Math.max(12, Math.min(maxLeft, Math.round(ax)))}px`;
    ctxMenu.style.top = `${Math.max(minTop, Math.min(maxTop, Math.round(ay)))}px`;
    const reduced = opts.isReducedMotion?.() ?? false;
    if (sourceCardEl && !reduced) {
      sourceCardEl.style.viewTransitionName = 'eye-card-hero';
    }
    void runViewTransition(() => {
      if (sourceCardEl) sourceCardEl.style.viewTransitionName = '';
      if (!reduced) ctxMenu.style.viewTransitionName = 'eye-card-hero';
      try {
        (ctxMenu as HTMLElement & { showPopover?: () => void }).showPopover?.();
      } catch {
        ctxMenu.hidden = false;
      }
      if (!reduced) {
        animateSpringEntrance(ctxMenu, { fromY: -6, fromScale: 0.96, fromOpacity: 0.2, durationMs: 180 });
      }
    }, reduced).finally(() => {
      if (sourceCardEl) sourceCardEl.style.viewTransitionName = '';
      ctxMenu.style.viewTransitionName = '';
      ctxOpen.focus();
    });
  };

  for (const def of filterDefs) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'eye-filter-pill liquid-glass';
    b.dataset['filter'] = def.id;
    b.dataset['selected'] = def.id === 'all' ? 'true' : 'false';
    b.setAttribute('aria-pressed', def.id === 'all' ? 'true' : 'false');
    if (def.dot) {
      const dot = document.createElement('span');
      dot.className = 'eye-pinpoint-dot';
      dot.setAttribute('aria-hidden', 'true');
      b.appendChild(dot);
    }
    const lbl = document.createElement('span');
    lbl.textContent = def.label;
    b.appendChild(lbl);
    b.addEventListener('click', () => {
      triggerHaptic('tap');
      triggerVineTransmit(sheetRoot, 380);
      activeFilter = def.id;
      for (const p of pillEls) {
        const sel = p === b;
        p.dataset['selected'] = sel ? 'true' : 'false';
        p.setAttribute('aria-pressed', sel ? 'true' : 'false');
      }
      animateFlip(() => cardEls, () => renderGrid(), { durationMs: 240 });
    });
    pillMagCleanups.push(
      attachMagneticHover(b, {
        maxOffsetPx: 6,
        ...(opts.isReducedMotion ? { isReducedMotion: opts.isReducedMotion } : {}),
      }),
    );
    pillEls.push(b);
    pillsRow.appendChild(b);
  }

  controls.append(searchWrap, pillsRow);

  const stage = document.createElement('div');
  stage.className = 'eye-gallery-stage';
  stage.appendChild(buildGalleryVinesSvg('wgal'));

  const grid = document.createElement('div');
  grid.className = 'eye-gallery-grid';
  stage.appendChild(grid);

  const bgBar = document.createElement('div');
  bgBar.className = 'eye-gallery-bg-bar liquid-glass';

  const bgMeta = document.createElement('div');
  bgMeta.className = 'eye-row-meta';
  const bgTitle = document.createElement('span');
  bgTitle.className = 'eye-row-title';
  bgTitle.textContent = 'Scene Background';
  const bgSub = document.createElement('span');
  bgSub.className = 'eye-row-sub';
  bgMeta.append(bgTitle, bgSub);

  const bgActions = document.createElement('div');
  bgActions.className = 'eye-row eye-row-left';
  const btnUploadBg = document.createElement('button');
  btnUploadBg.type = 'button';
  btnUploadBg.className = 'eye-chip-btn';
  btnUploadBg.textContent = 'Set BG';
  const btnClearBg = document.createElement('button');
  btnClearBg.type = 'button';
  btnClearBg.className = 'eye-chip-btn';
  btnClearBg.textContent = 'Clear';
  bgActions.append(btnUploadBg, btnClearBg);
  bgBar.append(bgMeta, bgActions);

  const syncBgStatus = (): void => {
    const targetId = focusedCardId ?? session.baseMap.base_map_id;
    const hasBg = Boolean(getSceneBackground(targetId));
    bgSub.textContent = hasBg
      ? `ACTIVE ON ${targetId.toUpperCase()} // BLURRED 18%`
      : 'UNSET // FALLBACK 10% KNOTTED VOID';
    btnClearBg.hidden = !hasBg;
  };

  btnUploadBg.addEventListener('click', () => {
    triggerHaptic('tap');
    const targetId = focusedCardId ?? session.baseMap.base_map_id;
    void pickLocalImageDataUrl(960, 0.78).then((url) => {
      if (!url) return;
      setSceneBackground(targetId, url);
      opts.onSceneBgChanged(targetId, url);
      syncBgStatus();
    });
  });
  btnClearBg.addEventListener('click', () => {
    triggerHaptic('tap');
    const targetId = focusedCardId ?? session.baseMap.base_map_id;
    setSceneBackground(targetId, null);
    opts.onSceneBgChanged(targetId, null);
    syncBgStatus();
  });

  const applyCardCant = (el: HTMLElement, centered: boolean): void => {
    const reduced = opts.isReducedMotion?.() ?? false;
    el.dataset['centered'] = centered ? 'true' : 'false';
    const isRight = el.classList.contains('is-right');
    if (centered) {
      setWorldCardCantTarget(el, 0, 0, 1, reduced);
    } else {
      setWorldCardCantTarget(el, isRight ? -13 : 13, 3, 0.95, reduced);
    }
  };

  const updateCenteredFocus = (): void => {
    if (cardEls.length === 0) return;
    const sRect = scroller.getBoundingClientRect();
    const mid = sRect.top + sRect.height * 0.48;
    let best: HTMLElement | null = null;
    let bestDist = Infinity;
    for (const el of cardEls) {
      const r = el.getBoundingClientRect();
      if (r.width === 0) continue;
      const d = Math.abs(r.top + r.height * 0.5 - mid);
      if (d < bestDist) {
        bestDist = d;
        best = el;
      }
    }
    for (const el of cardEls) {
      applyCardCant(el, el === best);
    }
  };

  const renderGrid = (): void => {
    for (const fn of longPressCleanups) fn();
    longPressCleanups.length = 0;
    grid.innerHTML = '';
    cardEls.length = 0;
    const q = query.trim();

    const scored = cards
      .filter((c) => {
        if (activeFilter === 'all') return true;
        if (activeFilter.startsWith('tag:')) return c.tags.includes(activeFilter.slice(4));
        return c.status === activeFilter;
      })
      .map((card) => {
        if (!q) return { card, score: 0 };
        const best = [card.title, card.subtitle, card.tags.join(' ')]
          .map((field) => scoreFuzzy(q, field)?.score ?? -Infinity)
          .reduce((a, b) => Math.max(a, b), -Infinity);
        return { card, score: best };
      })
      .filter((x) => Number.isFinite(x.score));

    if (q) {
      scored.sort((a, b) => b.score - a.score);
    }

    const galleryVines = stage.querySelector<SVGElement>('.eye-gallery-vines');
    if (galleryVines) {
      galleryVines.style.display = scored.length === 0 ? 'none' : '';
    }

    if (scored.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'eye-muted eye-gallery-empty';
      empty.textContent = 'No matching worlds indexed.';
      grid.appendChild(empty);
      return;
    }

    scored.forEach(({ card }, idx) => {
      const article = document.createElement('article');
      const isRight = idx % 2 === 1;
      article.className = `eye-world-card liquid-glass ${isRight ? 'is-right' : 'is-left'}`;
      article.dataset['status'] = card.status;
      article.dataset['worldId'] = card.id;
      article.dataset['flipKey'] = card.id;
      article.dataset['centered'] = focusedCardId === card.id ? 'true' : 'false';

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'eye-world-card-btn';
      btn.setAttribute('aria-label', `${card.title}, ${card.subtitle}`);

      const img = document.createElement('img');
      img.className = 'eye-world-cover';
      img.src = getSceneBackground(card.id) ?? buildProceduralWorldCover(card.seed, card.coverVariant);
      img.alt = '';

      const scrim = document.createElement('div');
      scrim.className = 'eye-world-scrim';
      scrim.setAttribute('aria-hidden', 'true');

      const topBadge = document.createElement('div');
      topBadge.className = 'eye-world-badge';
      if (card.status === 'active') {
        const dot = document.createElement('span');
        dot.className = 'eye-pinpoint-dot';
        dot.setAttribute('aria-hidden', 'true');
        topBadge.appendChild(dot);
      }
      const ep = document.createElement('span');
      ep.textContent = card.episodesLabel;
      topBadge.appendChild(ep);

      const meta = document.createElement('div');
      meta.className = 'eye-world-meta';
      const title = document.createElement('h2');
      title.className = 'eye-world-title';
      highlightFuzzyDom(title, card.title, q);
      const sub = document.createElement('p');
      sub.className = 'eye-world-sub';
      highlightFuzzyDom(sub, card.subtitle, q);
      meta.append(title, sub);

      btn.append(img, scrim, topBadge, meta);
      btn.addEventListener('click', () => {
        triggerHaptic('portal');
        triggerVineTransmit(sheetRoot, 420);
        focusedCardId = card.id;
        syncBgStatus();
        for (const el of cardEls) applyCardCant(el, el === article);
        if (card.isCreateSlot) opts.onOpenTimeline();
        else opts.onSelectWorld(card, article);
      });
      btn.addEventListener('focus', () => {
        focusedCardId = card.id;
        syncBgStatus();
        for (const el of cardEls) applyCardCant(el, el === article);
      });
      btn.addEventListener('pointerenter', () => applyCardCant(article, true));
      btn.addEventListener('pointerleave', () => applyCardCant(article, focusedCardId === card.id));

      const detachLp = attachLongPress(btn, (x, y) => openCtxMenuAt(card, x, y, article), {
        delayMs: 500,
        onHaptic: () => triggerHaptic('tap'),
      });
      longPressCleanups.push(detachLp);

      article.appendChild(btn);
      cardEls.push(article);
      grid.appendChild(article);
    });
    updateCenteredFocus();
  };

  searchInput.addEventListener('input', () => {
    query = searchInput.value;
    if (searchTimer !== null) globalThis.clearTimeout(searchTimer);
    searchTimer = globalThis.setTimeout(() => {
      searchTimer = null;
      animateZyloIconVerb(searchIcon, 'search', {
        reducedMotion: opts.isReducedMotion?.(),
        onWireBurst: opts.onWireBurst,
        originId: 'worlds',
      });
      animateFlip(() => cardEls, () => renderGrid(), { durationMs: 220 });
    }, 150);
  });

  const onScroll = (): void => updateCenteredFocus();
  scroller.addEventListener('scroll', onScroll, { passive: true });

  body.append(controls, stage, bgBar, ctxMenu);
  renderGrid();
  syncBgStatus();

  return () => {
    if (searchTimer !== null) globalThis.clearTimeout(searchTimer);
    for (const fn of pillMagCleanups) fn();
    pillMagCleanups.length = 0;
    for (const fn of longPressCleanups) fn();
    longPressCleanups.length = 0;
    hideCtxMenu();
    scroller.removeEventListener('scroll', onScroll);
  };
}
