/**
 * M2 Models, Keystore Vault, Ladder & Blind Seals View (`apps/eye/src/ui/views/models.ts`)
 *
 * Replaces browser-era "Memory only, never persisted" warnings with an honest
 * Android Keystore vault indicator (secrets never read back to JS) + BYOM
 * probe-before-claim, L1-L5 Ladder, 1-6 Blind Seals, and Hardware Prober.
 */
import { createZyloIcon } from '../zylo-icons.js';
import type { M2MountedView, M2ViewContext } from './types.js';

export function mountModelsView(ctx: M2ViewContext): M2MountedView {
  const root = document.createElement('section');
  root.className = 'm2-view m2-subview';
  root.setAttribute('aria-label', 'Models and seals');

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
  h1.textContent = 'Models and seals';
  const sub = document.createElement('span');
  sub.className = 'm2-subtitle';
  sub.textContent = 'Endpoint probe, Keystore vault, and difficulty rules';
  titles.append(h1, sub);
  bar.append(backBtn, titles);

  const scroll = document.createElement('div');
  scroll.className = 'm2-scroll';
  const inner = document.createElement('div');
  inner.className = 'm2-content';
  scroll.appendChild(inner);

  let notice = '';
  let vaultSaved = false;
  void ctx.bridge.vaultHas('byom_api_key').then((has) => {
    vaultSaved = has;
    render();
  });

  const formatSpecLabel = (raw: string): string => {
    const cleaned = raw
      .replace(/^mem_decision[-_]/i, '')
      .replace(/@(v\d+)$/i, ' $1')
      .replace(/[-_]+/g, ' ')
      .trim();
    return cleaned ? cleaned.charAt(0).toUpperCase() + cleaned.slice(1) : 'Standard';
  };

  const formatEndpointStatus = (status: string | undefined): string => {
    if (!status) return 'Unprobed';
    if (status === 'hired') return 'Connected';
    const text = status.replace(/[-_]+/g, ' ').trim();
    return text.charAt(0).toUpperCase() + text.slice(1);
  };

  const render = (): void => {
    inner.innerHTML = '';
    const lp = ctx.session.lastProbe;

    // Endpoint & Keystore vault
    const epLabel = document.createElement('h2');
    epLabel.className = 'm2-section-label';
    epLabel.textContent = `Endpoint · ${formatEndpointStatus(lp?.status)}`;

    const form = document.createElement('form');
    form.className = 'm2-group m2-form-pad';

    const urlInput = document.createElement('input');
    urlInput.type = 'url';
    urlInput.className = 'm2-input';
    urlInput.placeholder = 'http://127.0.0.1:8000/v1';
    urlInput.value = lp?.base_url ?? 'http://127.0.0.1:8000/v1';
    urlInput.setAttribute('aria-label', 'Endpoint base URL');

    const keyInput = document.createElement('input');
    keyInput.type = 'password';
    keyInput.className = 'm2-input';
    keyInput.autocomplete = 'off';
    keyInput.placeholder = vaultSaved ? 'Key stored in vault (enter to replace)' : 'API key (optional)';
    keyInput.setAttribute('aria-label', 'API key');

    const keyNote = document.createElement('p');
    keyNote.className = 'm2-muted';
    keyNote.textContent = ctx.bridge.isNative
      ? 'Keys are encrypted in Android Keystore and injected by Rust; raw secrets never return to the WebView.'
      : 'Browser preview stores presence only and never persists raw keys to disk.';

    const row = document.createElement('div');
    row.className = 'm2-btn-row';
    const probeBtn = document.createElement('button');
    probeBtn.type = 'submit';
    probeBtn.className = 'm2-btn m2-btn-primary';
    probeBtn.textContent = 'Probe endpoint';
    row.appendChild(probeBtn);

    if (vaultSaved) {
      const clearKeyBtn = document.createElement('button');
      clearKeyBtn.type = 'button';
      clearKeyBtn.className = 'm2-btn m2-btn-ghost';
      clearKeyBtn.textContent = 'Clear key';
      clearKeyBtn.addEventListener('click', () => {
        void ctx.bridge.vaultDelete('byom_api_key').then(() => {
          vaultSaved = false;
          ctx.toast('Stored key deleted.');
          render();
        });
      });
      row.appendChild(clearKeyBtn);
    }

    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      ctx.bridge.haptic('medium');
      ctx.fireWireBurst('bridge');
      const rawKey = keyInput.value;
      void (async () => {
        if (rawKey) {
          vaultSaved = await ctx.bridge.vaultSet('byom_api_key', rawKey);
        }
        const res = await ctx.session.probeEndpoint({
          baseUrl: urlInput.value,
          ...(rawKey ? { apiKey: rawKey } : {}),
        });
        keyInput.value = '';
        notice = res.status === 'hired'
          ? `Connected. ${res.message}`
          : `${res.error_code ?? 'Error'}: ${res.message}`;
        ctx.toast(res.status === 'hired' ? 'Endpoint verified.' : 'Probe failed.');
        render();
      })();
    });

    form.append(urlInput, keyInput, keyNote, row);
    inner.append(epLabel, form);

    if (notice) {
      const callout = document.createElement('div');
      callout.className = 'm2-callout';
      callout.textContent = notice;
      inner.appendChild(callout);
    }

    // L1-L5 Difficulty Ladder (5-segment instrument bar + active tier readout)
    const ladderLabel = document.createElement('h2');
    ladderLabel.className = 'm2-section-label';
    ladderLabel.textContent = 'Difficulty ladder';
    const ladderGroup = document.createElement('div');
    ladderGroup.className = 'm2-group m2-form-pad';
    const ladderRow = document.createElement('div');
    ladderRow.className = 'm2-ladder-grid';
    ladderRow.setAttribute('role', 'radiogroup');
    ladderRow.setAttribute('aria-label', 'Difficulty tier');
    const tiers = ctx.session.listLadderTiers();
    const activeTier = ctx.session.getActiveTier();
    const activeSpec = tiers.find((t) => t.tier === activeTier) ?? tiers[0];
    for (const spec of tiers) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'm2-ladder-btn';
      chip.setAttribute('role', 'radio');
      chip.setAttribute('aria-checked', String(spec.tier === activeTier));
      chip.dataset['active'] = String(spec.tier === activeTier);
      chip.textContent = spec.tier;
      chip.setAttribute('aria-label', `${spec.tier} · ${spec.label}`);
      chip.addEventListener('click', () => {
        ctx.session.setDifficultyTier(spec.tier);
        ctx.bridge.haptic('selection');
        ctx.fireWireBurst('bridge');
        ctx.toast(`Tier ${spec.tier} (${spec.label}) active.`);
        render();
      });
      ladderRow.appendChild(chip);
    }
    const ladderReadout = document.createElement('p');
    ladderReadout.className = 'm2-ladder-readout';
    if (activeSpec) {
      const policyLabel = activeSpec.crystallization.policy.replace(/_/g, ' ');
      ladderReadout.textContent = `${activeSpec.tier} · ${activeSpec.label} — crystallization: ${policyLabel}`;
    }
    ladderGroup.append(ladderRow, ladderReadout);
    inner.append(ladderLabel, ladderGroup);

    // Blind Seals summary
    const sealLabel = document.createElement('h2');
    sealLabel.className = 'm2-section-label';
    sealLabel.textContent = `Compatibility seals · ${formatSpecLabel(ctx.session.getBlindSpecRef())}`;
    const sealGroup = document.createElement('div');
    sealGroup.className = 'm2-group';
    const audit = ctx.session.getBlindGateAudit();
    if (audit.total_gates === 0) {
      const empty = document.createElement('div');
      empty.className = 'm2-row';
      const p = document.createElement('span');
      p.className = 'm2-muted';
      p.textContent = 'No blind compatibility gates registered for this session.';
      empty.appendChild(p);
      sealGroup.appendChild(empty);
    } else {
      for (const step of audit.steps) {
        const r = document.createElement('div');
        r.className = 'm2-row';
        const m = document.createElement('div');
        m.className = 'm2-row-meta';
        const tt = document.createElement('span');
        tt.className = 'm2-row-title';
        tt.textContent = step.title;
        const ss = document.createElement('span');
        ss.className = 'm2-row-sub';
        ss.textContent = `Seal ${step.step_index} of ${audit.total_gates}`;
        m.append(tt, ss);
        const tag = document.createElement('span');
        tag.className = `m2-badge${step.acknowledged ? ' is-active' : ''}`;
        tag.textContent = step.acknowledged ? 'Sealed' : 'Pending';
        r.append(m, tag);
        sealGroup.appendChild(r);
      }
    }
    inner.append(sealLabel, sealGroup);
  };

  render();
  root.append(bar, scroll);
  return { element: root };
}
