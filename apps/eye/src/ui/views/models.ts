/**
 * M3 Models, Keystore Vault, Live Swap, Recommender & Blind Seals View
 * (`apps/eye/src/ui/views/models.ts`)
 */
import type { VaultStatusInfo } from '../../native/bridge.js';
import type { DualProjectionSummary, EyeModelProfile } from '../../adapters/engine-session.js';
import type { SseRuntimeProfileId } from '../../adapters/sse-client.js';
import { createZyloIcon } from '../zylo-icons.js';
import type { M2MountedView, M2ViewContext } from './types.js';

export function mountModelsView(ctx: M2ViewContext): M2MountedView {
  const root = document.createElement('section');
  root.className = 'm2-view m2-subview';
  root.setAttribute('aria-label', ctx.label('Models and seals'));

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
  h1.textContent = ctx.label('Models and seals');
  const sub = document.createElement('span');
  sub.className = 'm2-subtitle';
  sub.textContent = 'Live swap, Keystore vault, recommender, and difficulty rules';
  titles.append(h1, sub);
  bar.append(backBtn, titles);

  const scroll = document.createElement('div');
  scroll.className = 'm2-scroll';
  const inner = document.createElement('div');
  inner.className = 'm2-content';
  scroll.appendChild(inner);

  let notice = '';
  let vaultSaved = false;
  let vaultInfo: VaultStatusInfo | null = null;
  let dualProj: DualProjectionSummary | null = null;
  let selectedRuntime: SseRuntimeProfileId = ctx.session.lastProbe?.runtime ?? 'litert_lm';
  let disposed = false;

  void Promise.all([
    ctx.bridge.vaultHas('byom_api_key'),
    ctx.bridge.vaultStatus(),
    ctx.session.getDualProjectionSummary('status'),
  ]).then(([has, vStatus, proj]) => {
    if (disposed) return;
    vaultSaved = has;
    vaultInfo = vStatus;
    dualProj = proj;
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

    const rtRow = document.createElement('div');
    rtRow.className = 'm2-filter-row is-wrap';
    for (const [id, lbl] of [
      ['litert_lm', 'LiteRT-LM'],
      ['openai_ofm', 'OpenAI / OFM'],
      ['ollama', 'Ollama'],
      ['llama_cpp', 'llama.cpp'],
    ] as const) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'm2-chip';
      chip.dataset['active'] = String(selectedRuntime === id);
      chip.textContent = lbl;
      chip.addEventListener('click', () => {
        selectedRuntime = id;
        ctx.bridge.haptic('selection');
        render();
      });
      rtRow.appendChild(chip);
    }

    const keyInput = document.createElement('input');
    keyInput.type = 'password';
    keyInput.className = 'm2-input';
    keyInput.autocomplete = 'off';
    keyInput.placeholder = vaultSaved ? 'Key stored in vault (enter to replace)' : 'API key (optional)';
    keyInput.setAttribute('aria-label', 'API key');

    const backingText = vaultInfo
      ? vaultInfo.strongBoxBacked
        ? 'Hardware StrongBox AES-256-GCM'
        : vaultInfo.securityLevel === 'tee'
          ? 'Hardware TEE AES-256-GCM'
          : ctx.bridge.isNative
            ? `AndroidKeyStore (${vaultInfo.securityLevel})`
            : 'Web memory presence only'
      : 'Checking vault backing…';

    const keyNote = document.createElement('p');
    keyNote.className = 'm2-muted';
    keyNote.textContent = ctx.bridge.isNative
      ? `Vault: ${backingText}. Rust injects Authorization headers; raw secrets never return to the WebView.`
      : 'Browser preview stores presence only and never persists raw keys to disk.';

    const row = document.createElement('div');
    row.className = 'm2-btn-row';
    const probeBtn = document.createElement('button');
    probeBtn.type = 'submit';
    probeBtn.className = 'm2-btn m2-btn-primary';
    probeBtn.textContent = 'Probe endpoint';
    row.appendChild(probeBtn);

    const saveProfileBtn = document.createElement('button');
    saveProfileBtn.type = 'button';
    saveProfileBtn.className = 'm2-btn';
    saveProfileBtn.textContent = 'Save as profile';
    saveProfileBtn.addEventListener('click', () => {
      const baseUrl = urlInput.value.trim();
      if (!baseUrl) return;
      const profileId = `prof_${selectedRuntime}_${ctx.session.modelProfiles.length + 1}`;
      const modelName = lp?.models[0] ?? 'local-model';
      const profile: EyeModelProfile = {
        id: profileId,
        label: `${selectedRuntime.replace('_', ' ')} · ${modelName}`,
        baseUrl,
        model: modelName,
        runtime: selectedRuntime,
        providerTier: ctx.session.providerTier,
        ...(vaultSaved ? { vaultKeyRef: 'byom_api_key' } : {}),
        thinkingEnabled: selectedRuntime === 'litert_lm' ? false : true,
      };
      void ctx.session.swapModelProfile(profile, { skipProbe: true }).then((swapRes) => {
        ctx.bridge.haptic('success');
        ctx.toast(swapRes.message);
        render();
      });
    });
    row.appendChild(saveProfileBtn);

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
          runtimeHint: selectedRuntime,
          ...(rawKey && !ctx.bridge.isNative ? { apiKey: rawKey } : {}),
          ...(vaultSaved && ctx.bridge.isNative ? { vaultKeyRef: 'byom_api_key' } : {}),
        });
        keyInput.value = '';
        notice = res.status === 'hired'
          ? `Connected. ${res.message}`
          : `${res.error_code ?? 'Error'}: ${res.message}`;
        ctx.toast(res.status === 'hired' ? 'Endpoint verified.' : 'Probe failed.');
        render();
      })();
    });

    form.append(urlInput, rtRow, keyInput, keyNote, row);
    inner.append(epLabel, form);

    if (notice) {
      const callout = document.createElement('div');
      callout.className = 'm2-callout';
      callout.textContent = notice;
      inner.appendChild(callout);
    }

    // Live Model Swap (lane-quiescent atomic swap with rollback)
    const swapLabel = document.createElement('h2');
    swapLabel.className = 'm2-section-label';
    swapLabel.textContent = 'Live model swap';
    const swapGroup = document.createElement('div');
    swapGroup.className = 'm2-group';
    if (ctx.session.modelProfiles.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'm2-row';
      const p = document.createElement('span');
      p.className = 'm2-muted';
      p.textContent = 'Save a probed endpoint above to swap profiles safely at a lane-quiescent boundary with automatic rollback.';
      empty.appendChild(p);
      swapGroup.appendChild(empty);
    } else {
      for (const prof of ctx.session.modelProfiles) {
        const isActive = ctx.session.activeProfileId === prof.id;
        const r = document.createElement('div');
        r.className = 'm2-row';
        const m = document.createElement('div');
        m.className = 'm2-row-meta';
        const tt = document.createElement('span');
        tt.className = 'm2-row-title';
        tt.textContent = prof.label;
        const ss = document.createElement('span');
        ss.className = 'm2-row-sub';
        ss.textContent = `${prof.baseUrl} · ${prof.providerTier} · thinking ${prof.thinkingEnabled ? 'on' : 'off'}`;
        m.append(tt, ss);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = isActive ? 'm2-chip' : 'm2-btn';
        btn.disabled = isActive;
        btn.textContent = isActive ? 'Active' : 'Swap';
        btn.addEventListener('click', () => {
          ctx.bridge.haptic('medium');
          void ctx.session.swapModelProfile(prof).then((res) => {
            notice = res.message;
            ctx.toast(res.ok ? 'Profile switched.' : 'Swap rolled back.');
            render();
          });
        });
        r.append(m, btn);
        swapGroup.appendChild(r);
      }
    }
    inner.append(swapLabel, swapGroup);

    // Hardware Spec Recommender + Dual-Projection counts
    const recLabel = document.createElement('h2');
    recLabel.className = 'm2-section-label';
    recLabel.textContent = 'Hardware recommender and dual-projection';
    const recGroup = document.createElement('div');
    recGroup.className = 'm2-group';
    const hwPanel = ctx.session.getHardwarePanelData();
    const recRow = document.createElement('div');
    recRow.className = 'm2-row';
    const recMeta = document.createElement('div');
    recMeta.className = 'm2-row-meta';
    const recTitle = document.createElement('span');
    recTitle.className = 'm2-row-title';
    recTitle.textContent = `${hwPanel.capabilities.device_memory_gb ? `${hwPanel.capabilities.device_memory_gb} GB RAM detected` : 'RAM estimate unavailable'} · Thinking off default (4B mobile)`;
    const recSub = document.createElement('span');
    recSub.className = 'm2-row-sub';
    recSub.textContent = dualProj
      ? `Provider tier: ${dualProj.provider_tier} · ${dualProj.withheld_count} withheld · ${dualProj.clinical_count} clinical · ${dualProj.projected_report_entries} projected entries`
      : 'Computing dual-projection counts…';
    recMeta.append(recTitle, recSub);
    const tierBtn = document.createElement('button');
    tierBtn.type = 'button';
    tierBtn.className = 'm2-chip';
    tierBtn.textContent = ctx.session.providerTier === 'strict' ? 'Strict' : 'Permissive';
    tierBtn.addEventListener('click', () => {
      const next = ctx.session.providerTier === 'strict' ? 'permissive' : 'strict';
      ctx.session.setProviderTier(next);
      ctx.bridge.haptic('selection');
      void ctx.session.getDualProjectionSummary('status').then((p) => {
        if (!disposed) {
          dualProj = p;
          render();
        }
      });
    });
    recRow.append(recMeta, tierBtn);
    recGroup.appendChild(recRow);
    inner.append(recLabel, recGroup);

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
  return {
    element: root,
    dispose() {
      disposed = true;
    },
  };
}
