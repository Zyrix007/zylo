/**
 * M2 Ledger View (`apps/eye/src/ui/views/ledger.ts`)
 *
 * Unifies Checkpoints/Snapshots, What-If Forks, Cold Storage, and Cast
 * (characters + off-screen presence) into a single structured workspace with
 * clean top segment switching and zero duplicated sheets.
 */
import { formatCount, formatRelativeTime } from '../text-format.js';
import { createZyloIcon } from '../zylo-icons.js';
import type { M2MountedView, M2ViewContext } from './types.js';
import { pluralize } from './types.js';

type LedgerTab = 'checkpoints' | 'forks' | 'cast';

export function mountLedgerView(ctx: M2ViewContext, initialTab: LedgerTab = 'checkpoints'): M2MountedView {
  let tab: LedgerTab = initialTab;

  const root = document.createElement('section');
  root.className = 'm2-view m2-ledger';
  root.setAttribute('aria-label', ctx.label('Ledger'));

  const bar = document.createElement('header');
  bar.className = 'm2-topbar';
  const backBtn = document.createElement('button');
  backBtn.type = 'button';
  backBtn.className = 'm2-icon-btn';
  backBtn.setAttribute('aria-label', ctx.label('Back'));
  backBtn.appendChild(createZyloIcon('back', { size: 18 }));
  backBtn.addEventListener('click', () => {
    ctx.bridge.haptic('selection');
    ctx.goHome();
  });
  const titles = document.createElement('div');
  titles.className = 'm2-topbar-titles';
  const h1 = document.createElement('h1');
  h1.className = 'm2-title';
  h1.textContent = ctx.label('Ledger');
  const sub = document.createElement('span');
  sub.className = 'm2-subtitle';
  sub.textContent = `${ctx.label('Checkpoints')}, ${ctx.label('Branches').toLowerCase()}, and ${ctx.label('Cast').toLowerCase()}`;
  titles.append(h1, sub);
  const cmdBtn = document.createElement('button');
  cmdBtn.type = 'button';
  cmdBtn.className = 'm2-icon-btn m2-kbd-trigger';
  cmdBtn.setAttribute('aria-label', ctx.label('Open commands'));
  cmdBtn.appendChild(createZyloIcon('menu', { size: 18 }));
  cmdBtn.addEventListener('click', () => {
    ctx.bridge.haptic('selection');
    ctx.openPalette();
  });
  bar.append(backBtn, titles, cmdBtn);

  const tabBar = document.createElement('div');
  tabBar.className = 'm2-tab-rail';
  tabBar.setAttribute('role', 'tablist');
  tabBar.setAttribute('aria-label', `${ctx.label('Ledger')} sections`);

  const scroll = document.createElement('div');
  scroll.className = 'm2-scroll';
  const inner = document.createElement('div');
  inner.className = 'm2-content';
  scroll.appendChild(inner);

  const renderCheckpoints = (): void => {
    const metrics = document.createElement('div');
    metrics.className = 'm2-stat-grid';
    for (const [k, v, acc] of [
      ['Turn', formatCount(ctx.session.currentTurn), true],
      ['Snapshots', formatCount(ctx.session.snapshots.length), false],
      ['Forks', formatCount(ctx.session.forks.length), false],
      ['Closed', formatCount(ctx.session.closedEpisodes.length), false],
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

    const actions = document.createElement('div');
    actions.className = 'm2-btn-row';
    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'm2-btn m2-btn-primary';
    saveBtn.textContent = ctx.label('Save snapshot');
    saveBtn.addEventListener('click', () => {
      const snap = ctx.session.saveSnapshot();
      const label = snap.snapshot_id.replace(/^snap_/i, 'checkpoint ');
      ctx.bridge.haptic('success');
      ctx.fireWireBurst('replay');
      ctx.toast(`Saved ${label}.`);
      render();
    });
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'm2-btn';
    closeBtn.textContent = ctx.label('Close episode');
    closeBtn.addEventListener('click', () => {
      ctx.session.closeEpisode();
      ctx.bridge.haptic('medium');
      ctx.fireWireBurst('replay');
      ctx.toast(`Closed ${pluralize(ctx.session.closedEpisodes.length, 'episode')}.`);
      render();
    });
    actions.append(saveBtn, closeBtn);

    const groupLabel = document.createElement('h2');
    groupLabel.className = 'm2-section-label';
    groupLabel.textContent = `Saved checkpoints · ${pluralize(ctx.session.snapshots.length, 'point')}`;

    const group = document.createElement('div');
    group.className = 'm2-group';
    if (ctx.session.snapshots.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'm2-row';
      const t = document.createElement('span');
      t.className = 'm2-muted';
      t.textContent = 'No snapshots recorded yet. Save one to anchor rollback.';
      empty.appendChild(t);
      group.appendChild(empty);
    } else {
      [...ctx.session.snapshots].reverse().forEach((s, idx) => {
        const snapLabel = /^snap_(\w+)$/i.test(s.snapshot_id)
          ? `Checkpoint ${s.snapshot_id.replace(/^snap_/i, '')}`
          : s.snapshot_id.replace(/_/g, ' ');
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'm2-row m2-row-btn';
        const dot = document.createElement('span');
        dot.className = `m2-dot${idx === 0 ? ' is-active' : ''}`;
        dot.setAttribute('aria-hidden', 'true');
        const meta = document.createElement('div');
        meta.className = 'm2-row-meta';
        const t = document.createElement('span');
        t.className = 'm2-row-title';
        t.textContent = snapLabel;
        const subLine = document.createElement('span');
        subLine.className = 'm2-row-sub';
        subLine.textContent = `Turn ${formatCount(s.turn)} · ${formatRelativeTime(s.saved_at)}`;
        meta.append(t, subLine);
        const tag = document.createElement('span');
        tag.className = 'm2-badge';
        tag.textContent = idx === 0 ? 'Current' : 'Restore';
        row.append(dot, meta, tag);
        row.addEventListener('click', () => {
          ctx.session.rollbackToSnapshot(s.snapshot_id);
          ctx.bridge.haptic('medium');
          ctx.fireWireBurst('replay');
          ctx.toast(`Restored ${snapLabel}.`);
          render();
        });
        group.appendChild(row);
      });
    }

    inner.append(metrics, actions, groupLabel, group);
  };

  const renderForks = (): void => {
    const ws = ctx.session.getWorldStateView();

    const actRow = document.createElement('div');
    actRow.className = 'm2-btn-row';
    const forkBtn = document.createElement('button');
    forkBtn.type = 'button';
    forkBtn.className = 'm2-btn m2-btn-primary';
    forkBtn.textContent = 'Create what-if branch';
    forkBtn.addEventListener('click', () => {
      try {
        const nextNum = ctx.session.forks.length + 1;
        const id = `fork_${nextNum}`;
        ctx.session.createWhatIfFork(id);
        ctx.bridge.haptic('success');
        ctx.fireWireBurst('worlds');
        ctx.toast(`Created Branch ${nextNum}. Parent preserved.`);
        render();
      } catch (err) {
        ctx.toast(err instanceof Error ? err.message : String(err));
      }
    });
    actRow.appendChild(forkBtn);

    const tlLabel = document.createElement('h2');
    tlLabel.className = 'm2-section-label';
    tlLabel.textContent = 'Branches';
    const tlGroup = document.createElement('div');
    tlGroup.className = 'm2-group';

    const trunk = document.createElement('div');
    trunk.className = 'm2-row';
    const tDot = document.createElement('span');
    tDot.className = 'm2-dot is-active';
    const tMeta = document.createElement('div');
    tMeta.className = 'm2-row-meta';
    const tTitle = document.createElement('span');
    tTitle.className = 'm2-row-title';
    tTitle.textContent = ctx.session.baseMap.title || 'Baseline ledger';
    const tSub = document.createElement('span');
    tSub.className = 'm2-row-sub';
    tSub.textContent = `Turn ${formatCount(ctx.session.currentTurn)} · ${pluralize(ws.total_entries, 'entry', 'entries')}`;
    tMeta.append(tTitle, tSub);
    const tTag = document.createElement('span');
    tTag.className = 'm2-badge is-active';
    tTag.textContent = 'Trunk';
    trunk.append(tDot, tMeta, tTag);
    tlGroup.appendChild(trunk);

    ctx.session.forks.forEach((f, idx) => {
      const r = document.createElement('div');
      r.className = 'm2-row';
      const d = document.createElement('span');
      d.className = 'm2-dot';
      const m = document.createElement('div');
      m.className = 'm2-row-meta';
      const tt = document.createElement('span');
      tt.className = 'm2-row-title';
      tt.textContent = /^fork_(\d+)$/i.test(f.fork_id) ? `Branch ${idx + 1}` : f.fork_id.replace(/_/g, ' ');
      const ss = document.createElement('span');
      ss.className = 'm2-row-sub';
      ss.textContent = pluralize(f.report.entries.length, 'entry', 'entries');
      m.append(tt, ss);
      const b = document.createElement('span');
      b.className = 'm2-badge';
      b.textContent = 'Alternate';
      r.append(d, m, b);
      tlGroup.appendChild(r);
    });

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
        const r = document.createElement('div');
        r.className = 'm2-row';
        const name = document.createElement('span');
        name.className = 'm2-row-title';
        name.textContent = id;
        const pin = document.createElement('button');
        pin.type = 'button';
        pin.className = 'm2-chip';
        pin.textContent = 'Recall';
        pin.addEventListener('click', () => {
          ctx.session.pinColdEntry(id);
          ctx.bridge.haptic('selection');
          ctx.toast(`Recalled ${id} to active context.`);
          render();
        });
        r.append(name, pin);
        coldGroup.appendChild(r);
      }
    }

    inner.append(actRow, tlLabel, tlGroup, coldLabel, coldGroup);
  };

  const renderCast = (): void => {
    const characters = ctx.session.characterRegistry.characters;
    const label = document.createElement('h2');
    label.className = 'm2-section-label';
    label.textContent = `Characters · ${pluralize(characters.length, 'profile')}`;
    const group = document.createElement('div');
    group.className = 'm2-group';

    if (characters.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'm2-row';
      const p = document.createElement('span');
      p.className = 'm2-muted';
      p.textContent = 'No character profiles added yet.';
      empty.appendChild(p);
      group.appendChild(empty);
    } else {
      for (const c of characters) {
        const active = ctx.session.activeCharacterIds.includes(c.character_id);
        const r = document.createElement('div');
        r.className = 'm2-row';
        const dot = document.createElement('span');
        dot.className = `m2-dot${active ? ' is-active' : ''}`;
        const m = document.createElement('div');
        m.className = 'm2-row-meta';
        const tt = document.createElement('span');
        tt.className = 'm2-row-title';
        tt.textContent = c.name;
        const ss = document.createElement('span');
        ss.className = 'm2-row-sub';
        ss.textContent = c.voice || 'Neutral voice';
        m.append(tt, ss);
        const tag = document.createElement('span');
        tag.className = `m2-badge${active ? ' is-active' : ''}`;
        tag.textContent = active ? 'In scene' : 'Off-screen';
        r.append(dot, m, tag);
        group.appendChild(r);
      }
    }

    const addForm = document.createElement('form');
    addForm.className = 'm2-group m2-form-pad';
    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.className = 'm2-input';
    nameInput.placeholder = 'Character name';
    nameInput.setAttribute('aria-label', 'Character name');
    const voiceInput = document.createElement('input');
    voiceInput.type = 'text';
    voiceInput.className = 'm2-input';
    voiceInput.placeholder = 'Voice or demeanor note (optional)';
    voiceInput.setAttribute('aria-label', 'Character voice');
    const submit = document.createElement('button');
    submit.type = 'submit';
    submit.className = 'm2-btn m2-btn-primary';
    submit.textContent = 'Add character';
    addForm.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const name = nameInput.value.trim();
      if (!name) return;
      const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || `char_${characters.length + 1}`;
      ctx.session.upsertCharacter({
        character_id: id,
        name,
        voice: voiceInput.value.trim() || 'measured',
        knowledge_known: [],
        knowledge_unknown: [],
        imperfection_rules: [],
      });
      ctx.bridge.haptic('success');
      ctx.toast(`Added ${name}.`);
      render();
    });
    addForm.append(nameInput, voiceInput, submit);
    inner.append(label, group, addForm);
  };

  const render = (): void => {
    inner.innerHTML = '';
    for (const el of Array.from(tabBar.querySelectorAll<HTMLButtonElement>('.m2-tab'))) {
      const on = el.dataset['tab'] === tab;
      el.dataset['active'] = String(on);
      el.setAttribute('aria-selected', String(on));
    }
    if (tab === 'checkpoints') renderCheckpoints();
    else if (tab === 'forks') renderForks();
    else renderCast();
  };

  for (const [id, label] of [
    ['checkpoints', 'Checkpoints'],
    ['forks', 'Branches'],
    ['cast', 'Cast'],
  ] as const) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'm2-tab';
    btn.dataset['tab'] = id;
    btn.setAttribute('role', 'tab');
    btn.textContent = ctx.label(label);
    btn.addEventListener('click', () => {
      tab = id;
      ctx.bridge.haptic('selection');
      render();
    });
    tabBar.appendChild(btn);
  }

  render();
  root.append(bar, tabBar, scroll);
  scroll.addEventListener('scroll', () => {
    bar.dataset['scrolled'] = scroll.scrollTop > 8 ? 'true' : 'false';
  }, { passive: true });

  return { element: root };
}
