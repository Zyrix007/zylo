/**
 * Workshop Bridge Companion View (`apps/eye/src/ui/views/workshop.ts`)
 *
 * Companion folder bridge for importing local project folders via Android SAF
 * (or web directory input), exporting portable `SKILL.md`, reloading staged
 * assets, and switching between Story App and Pure Harness / Terminal Mode.
 * Strictly zero exclamation marks; calm Observer quips only in Guided Watcher mode.
 */
import { WORKSHOP_BRIDGE_QUIP_POOL } from '../observer-copy-b.js';
import { createZyloIcon } from '../zylo-icons.js';
import type { M2MountedView, M2ViewContext } from './types.js';
import { pluralize } from './types.js';

export function mountWorkshopView(ctx: M2ViewContext): M2MountedView {
  const root = document.createElement('section');
  root.className = 'm2-view m2-subview m2-workshop-view';
  root.setAttribute('aria-label', ctx.label('Workshop Bridge'));

  let attachedLabel = 'No folder attached';
  let fileNames: string[] = [];
  let quipIdx = 0;

  const bar = document.createElement('header');
  bar.className = 'm2-topbar';
  const backBtn = document.createElement('button');
  backBtn.type = 'button';
  backBtn.className = 'm2-icon-btn';
  backBtn.setAttribute('aria-label', ctx.label('Back'));
  backBtn.appendChild(createZyloIcon('back', { size: 18 }));
  backBtn.addEventListener('click', () => {
    ctx.bridge.haptic('selection');
    ctx.popRoute();
  });
  const titles = document.createElement('div');
  titles.className = 'm2-topbar-titles';
  const h1 = document.createElement('h1');
  h1.className = 'm2-title';
  h1.textContent = ctx.label('Workshop Bridge');
  const sub = document.createElement('span');
  sub.className = 'm2-subtitle';
  sub.textContent = 'Folder link, portable skill export, and terminal companion';
  titles.append(h1, sub);
  bar.append(backBtn, titles);

  const scroll = document.createElement('div');
  scroll.className = 'm2-scroll';
  const inner = document.createElement('div');
  inner.className = 'm2-content';

  const statusCard = document.createElement('div');
  statusCard.className = 'm2-group';
  const filesCard = document.createElement('div');
  filesCard.className = 'm2-group';

  const attachFolder = async (): Promise<void> => {
    ctx.bridge.haptic('medium');
    if (ctx.bridge.isNative) {
      const pick = await ctx.bridge.safPickFolder();
      if (!pick || pick.files.length === 0) {
        ctx.toast('Folder selection canceled.');
        return;
      }
      fileNames = pick.files.map((f) => f.relPath || f.name);
      attachedLabel = `${pluralize(pick.files.length, 'file')} staged`;
      const imported = await ctx.session.importFromSafPick(pick);
      if (imported.length > 0) {
        ctx.fireWireBurst('worlds');
        ctx.toast(`Loaded ${imported[0]!.title} (${pluralize(imported[0]!.nodeCount, 'node')}).`);
      } else {
        ctx.toast(`Attached ${pluralize(pick.files.length, 'file')}.`);
      }
      render();
      return;
    }

    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.setAttribute('webkitdirectory', '');
    input.addEventListener('change', () => {
      const list = Array.from(input.files ?? []);
      if (list.length === 0) return;
      fileNames = list.slice(0, 32).map((f) => f.webkitRelativePath || f.name);
      attachedLabel = `${pluralize(list.length, 'file')} selected`;
      const firstWorld = list.find((f) => /\.(json|md|txt|png)$/i.test(f.name));
      if (firstWorld) {
        const isPng = firstWorld.name.toLowerCase().endsWith('.png');
        const reader = new FileReader();
        reader.onload = () => {
          void (async () => {
            try {
              const raw = typeof reader.result === 'string' ? reader.result : '';
              const data = isPng ? (raw.split(',')[1] ?? '') : raw;
              const imp = await ctx.session.importWorldPayload({
                fileName: firstWorld.name,
                encoding: isPng ? 'base64' : 'utf8',
                data,
              });
              ctx.toast(`Loaded ${imp.title} (${pluralize(imp.nodeCount, 'node')}).`);
            } catch {
              ctx.toast(`Attached ${pluralize(list.length, 'file')}.`);
            }
            render();
          })();
        };
        if (isPng) reader.readAsDataURL(firstWorld);
        else reader.readAsText(firstWorld);
      } else {
        ctx.toast(`Attached ${pluralize(list.length, 'file')}.`);
        render();
      }
    });
    input.click();
  };

  const render = (): void => {
    statusCard.innerHTML = '';
    const row = document.createElement('div');
    row.className = 'm2-row';
    const meta = document.createElement('div');
    meta.className = 'm2-row-meta';
    const tt = document.createElement('span');
    tt.className = 'm2-row-title';
    tt.textContent = attachedLabel;
    const ss = document.createElement('span');
    ss.className = 'm2-row-sub';
    ss.textContent = ctx.prefs.onboardingTrack === 'guided'
      ? WORKSHOP_BRIDGE_QUIP_POOL[quipIdx % WORKSHOP_BRIDGE_QUIP_POOL.length]!
      : `Active index: ${ctx.session.baseMap.title || 'Empty chronicle'} (${pluralize(Object.keys(ctx.session.baseMap.nodes).length, 'node')})`;
    meta.append(tt, ss);
    const badge = document.createElement('span');
    badge.className = `m2-badge${fileNames.length > 0 ? ' is-gold' : ''}`;
    badge.textContent = fileNames.length > 0 ? 'Linked' : 'Idle';
    row.append(meta, badge);
    statusCard.appendChild(row);

    const actions = document.createElement('div');
    actions.className = 'm2-form-pad m2-btn-row';
    const attachBtn = document.createElement('button');
    attachBtn.type = 'button';
    attachBtn.className = 'm2-btn m2-btn-primary';
    attachBtn.textContent = ctx.bridge.isNative ? 'Attach folder (SAF)' : 'Attach folder';
    attachBtn.addEventListener('click', () => {
      quipIdx += 1;
      void attachFolder();
    });

    const exportSkillBtn = document.createElement('button');
    exportSkillBtn.type = 'button';
    exportSkillBtn.className = 'm2-btn';
    exportSkillBtn.textContent = 'Export SKILL.md';
    exportSkillBtn.addEventListener('click', () => {
      void ctx.bridge.syncExportSkill(ctx.session.baseMap.title).then(async (md) => {
        if (ctx.bridge.isNative) {
          const ok = await ctx.bridge.safExportText('SKILL.md', 'text/markdown', md);
          ctx.toast(ok ? 'Exported SKILL.md.' : 'Export canceled.');
        } else {
          const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = 'SKILL.md';
          a.click();
          URL.revokeObjectURL(url);
          ctx.toast('Downloaded SKILL.md.');
        }
      });
    });

    actions.append(attachBtn, exportSkillBtn);
    statusCard.appendChild(actions);

    filesCard.innerHTML = '';
    if (fileNames.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'm2-row';
      const p = document.createElement('span');
      p.className = 'm2-muted';
      p.textContent = 'Select a local folder containing JSON lorebooks, PNG cards, or Markdown notes to inspect and ingest them offline.';
      empty.appendChild(p);
      filesCard.appendChild(empty);
    } else {
      for (const name of fileNames.slice(0, 16)) {
        const r = document.createElement('div');
        r.className = 'm2-row';
        const span = document.createElement('span');
        span.className = 'm2-row-sub m2-mono';
        span.textContent = name;
        r.appendChild(span);
        filesCard.appendChild(r);
      }
      if (fileNames.length > 16) {
        const more = document.createElement('div');
        more.className = 'm2-row';
        const span = document.createElement('span');
        span.className = 'm2-muted';
        span.textContent = `${fileNames.length - 16} additional files omitted from preview.`;
        more.appendChild(span);
        filesCard.appendChild(more);
      }
    }
  };

  const switchLabel = document.createElement('h2');
  switchLabel.className = 'm2-section-label';
  switchLabel.textContent = 'Switch workspace';
  const switchCard = document.createElement('div');
  switchCard.className = 'm2-group m2-form-pad m2-btn-row';
  const toStageBtn = document.createElement('button');
  toStageBtn.type = 'button';
  toStageBtn.className = 'm2-btn';
  toStageBtn.textContent = ctx.label('Stage');
  toStageBtn.addEventListener('click', () => {
    ctx.bridge.haptic('selection');
    ctx.selectTab('stage');
  });
  const toTermBtn = document.createElement('button');
  toTermBtn.type = 'button';
  toTermBtn.className = 'm2-btn';
  toTermBtn.textContent = ctx.label('Terminal Mode');
  toTermBtn.addEventListener('click', () => {
    ctx.bridge.haptic('selection');
    ctx.pushRoute('terminal');
  });
  const toSyncBtn = document.createElement('button');
  toSyncBtn.type = 'button';
  toSyncBtn.className = 'm2-btn';
  toSyncBtn.textContent = ctx.label('Sync');
  toSyncBtn.addEventListener('click', () => {
    ctx.bridge.haptic('selection');
    ctx.pushRoute('sync');
  });
  switchCard.append(toStageBtn, toTermBtn, toSyncBtn);

  const filesLabel = document.createElement('h2');
  filesLabel.className = 'm2-section-label';
  filesLabel.textContent = 'Attached files';

  render();
  inner.append(statusCard, filesLabel, filesCard, switchLabel, switchCard);
  scroll.appendChild(inner);
  root.append(bar, scroll);

  return { element: root };
}
