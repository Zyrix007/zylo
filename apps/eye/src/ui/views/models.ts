/**
 * M3 Models, Built-In LiteRT-LM Local Engine, Cloud/Wi-Fi Probe, Keystore Vault,
 * Searchable Model Picker + Manual Model ID, Hardware Recommender & Blind Seals
 * (`apps/eye/src/ui/views/models.ts`)
 */
import type {
  LiteRtModelEntry,
  LiteRtProgressEvent,
  LiteRtStatus,
  NativeHardwareInfo,
  VaultStatusInfo,
} from '../../native/bridge.js';
import { inferRuntimeFromUrl } from '../../adapters/byom-probe.js';
import type { DualProjectionSummary, EyeModelProfile } from '../../adapters/engine-session.js';
import { probeEyeHardware } from '../../adapters/hardware.js';
import type { SseRuntimeProfileId } from '../../adapters/sse-client.js';
import { mapErrorForVoice } from '../lexicon.js';
import { createZyloIcon } from '../zylo-icons.js';
import type { M2MountedView, M2ViewContext } from './types.js';

type ConnectionPreset = 'phone' | 'wifi' | 'cloud';

function formatGb(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes) || bytes <= 0) return 'Unavailable';
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function formatMb(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

export function mountModelsView(ctx: M2ViewContext): M2MountedView {
  const root = document.createElement('section');
  root.className = 'm2-view m2-subview';
  root.setAttribute('aria-label', ctx.label('Models and seals'));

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
  h1.textContent = ctx.label('Models and seals');
  const sub = document.createElement('span');
  sub.className = 'm2-subtitle';
  sub.textContent = 'On-device LiteRT-LM, Wi-Fi servers, cloud APIs, and rules';
  titles.append(h1, sub);
  bar.append(backBtn, titles);

  const scroll = document.createElement('div');
  scroll.className = 'm2-scroll';
  const inner = document.createElement('div');
  inner.className = 'm2-content';
  scroll.appendChild(inner);

  const initialUrl = ctx.session.lastProbe?.base_url ?? '';
  let preset: ConnectionPreset = ctx.session.useBuiltInLiteRt
    ? 'phone'
    : initialUrl.startsWith('https://')
      ? 'cloud'
      : initialUrl
        ? 'wifi'
        : ctx.bridge.isNative
          ? 'phone'
          : 'cloud';

  let urlDraft =
    initialUrl ||
    (preset === 'cloud' ? 'https://integrate.api.nvidia.com/v1' : 'http://127.0.0.1:8000/v1');
  let selectedRuntime: SseRuntimeProfileId =
    ctx.session.lastProbe?.runtime ?? inferRuntimeFromUrl(urlDraft);
  let manualModelId = ctx.session.selectedModelId ?? ctx.session.lastProbe?.models[0] ?? '';
  let modelFilter = '';

  let noticeTitle = '';
  let noticeSummary = '';
  let noticeTechnical = '';
  let vaultSaved = false;
  let vaultInfo: VaultStatusInfo | null = null;
  let dualProj: DualProjectionSummary | null = null;
  let nativeHw: NativeHardwareInfo | null = null;
  let litertStatus: LiteRtStatus | null = null;
  let litertModels: readonly LiteRtModelEntry[] = [];
  let litertFreeBytes = 0;
  let litertProgress: LiteRtProgressEvent | null = null;
  let loadingModelPath: string | null = null;
  let disposed = false;

  const refreshLiteRt = async (): Promise<void> => {
    const [st, listed] = await Promise.all([
      ctx.bridge.litertStatus(),
      ctx.bridge.litertListModels(),
    ]);
    if (disposed) return;
    litertStatus = st;
    litertModels = listed.models;
    litertFreeBytes = listed.freeBytes || st.freeBytes;
    if (st.loaded) {
      ctx.session.useBuiltInLiteRt = true;
    }
    render();
  };

  void Promise.all([
    ctx.bridge.vaultHas('byom_api_key'),
    ctx.bridge.vaultStatus(),
    ctx.session.getDualProjectionSummary('status'),
    ctx.bridge.probeHardware(),
    ctx.bridge.litertStatus(),
    ctx.bridge.litertListModels(),
  ]).then(([has, vStatus, proj, hw, ltStatus, ltList]) => {
    if (disposed) return;
    vaultSaved = has;
    vaultInfo = vStatus;
    dualProj = proj;
    nativeHw = hw;
    litertStatus = ltStatus;
    litertModels = ltList.models;
    litertFreeBytes = ltList.freeBytes || ltStatus.freeBytes;
    render();
  });

  const detachLitertProgress = ctx.bridge.onLiteRtProgress((ev) => {
    if (disposed) return;
    litertProgress = ev;
    if (ev.stage === 'ready') {
      ctx.toast(ev.message ?? 'Model ready.');
      void refreshLiteRt();
      return;
    }
    if (ev.stage === 'error' || ev.stage === 'canceled') {
      if (ev.message) ctx.toast(ev.message);
      litertProgress = null;
    }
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

  const applyPreset = (next: ConnectionPreset): void => {
    preset = next;
    if (next === 'phone') {
      ctx.session.useBuiltInLiteRt = Boolean(litertStatus?.loaded);
    } else if (next === 'wifi') {
      ctx.session.useBuiltInLiteRt = false;
      if (!urlDraft || urlDraft.startsWith('https://')) {
        urlDraft = 'http://127.0.0.1:8000/v1';
      }
      selectedRuntime = inferRuntimeFromUrl(urlDraft);
    } else {
      ctx.session.useBuiltInLiteRt = false;
      if (!urlDraft || urlDraft.startsWith('http://127.0.0.1') || urlDraft.startsWith('http://localhost')) {
        urlDraft = 'https://integrate.api.nvidia.com/v1';
      }
      selectedRuntime = inferRuntimeFromUrl(urlDraft);
    }
    ctx.bridge.haptic('selection');
    render();
  };

  const render = (): void => {
    inner.innerHTML = '';
    const lp = ctx.session.lastProbe;

    // 3 Plain Connection Presets
    const presetLabel = document.createElement('h2');
    presetLabel.className = 'm2-section-label';
    presetLabel.textContent = 'Connection source';
    const presetRow = document.createElement('div');
    presetRow.className = 'm2-filter-row m2-preset-row';
    presetRow.setAttribute('role', 'tablist');
    for (const [id, lbl] of [
      ['phone', ctx.label('This Phone')],
      ['wifi', ctx.label('Home Wi-Fi')],
      ['cloud', ctx.label('Cloud API')],
    ] as const) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'm2-chip';
      chip.setAttribute('role', 'tab');
      chip.setAttribute('aria-selected', String(preset === id));
      chip.dataset['active'] = String(preset === id);
      chip.textContent = lbl;
      chip.addEventListener('click', () => applyPreset(id));
      presetRow.appendChild(chip);
    }
    inner.append(presetLabel, presetRow);

    if (preset === 'phone') {
      const localLabel = document.createElement('h2');
      localLabel.className = 'm2-section-label';
      localLabel.textContent = litertStatus?.loaded
        ? `On-device LiteRT-LM · Loaded (${litertStatus.backend.toUpperCase()})`
        : 'On-device LiteRT-LM · Built-in runtime';

      const card = document.createElement('div');
      card.className = 'm2-group m2-form-pad';

      const head = document.createElement('div');
      head.className = 'm2-row';
      head.style.paddingInline = '0';
      const meta = document.createElement('div');
      meta.className = 'm2-row-meta';
      const t = document.createElement('span');
      t.className = 'm2-row-title';
      t.textContent = ctx.bridge.isNative
        ? 'LiteRT-LM Android 0.21.0'
        : 'LiteRT-LM (Android app only)';
      const s = document.createElement('span');
      s.className = 'm2-row-sub';
      s.textContent = ctx.bridge.isNative
        ? `Zero external server required · ${litertFreeBytes > 0 ? `${formatGb(litertFreeBytes)} free` : 'App-private storage'}`
        : 'Select a .litertlm or .task model file inside the Android APK to run offline on GPU/CPU.';
      meta.append(t, s);
      const badge = document.createElement('span');
      badge.className = `m2-badge${litertStatus?.loaded ? ' is-gold' : ' is-cyan'}`;
      badge.textContent = litertStatus?.loaded ? 'Active' : 'Apache-2.0';
      head.append(meta, badge);
      card.appendChild(head);

      // GPU / CPU backend & thinking toggle (default OFF for 4B mobile speed)
      const optRow = document.createElement('div');
      optRow.className = 'm2-filter-row is-wrap';
      for (const [bId, bLbl] of [
        ['gpu', 'GPU (fallback CPU)'],
        ['cpu', 'CPU only'],
      ] as const) {
        const c = document.createElement('button');
        c.type = 'button';
        c.className = 'm2-chip';
        c.dataset['active'] = String(ctx.session.localEngineBackend === bId);
        c.textContent = bLbl;
        c.addEventListener('click', () => {
          ctx.session.localEngineBackend = bId;
          ctx.bridge.haptic('selection');
          render();
        });
        optRow.appendChild(c);
      }
      const thinkChip = document.createElement('button');
      thinkChip.type = 'button';
      thinkChip.className = 'm2-chip';
      thinkChip.dataset['active'] = String(ctx.session.localEngineThinking);
      thinkChip.textContent = ctx.session.localEngineThinking ? 'Thinking: On' : 'Thinking: Off';
      thinkChip.addEventListener('click', () => {
        ctx.session.localEngineThinking = !ctx.session.localEngineThinking;
        ctx.bridge.haptic('selection');
        render();
      });
      optRow.appendChild(thinkChip);
      card.appendChild(optRow);

      const actRow = document.createElement('div');
      actRow.className = 'm2-btn-row';
      const pickBtn = document.createElement('button');
      pickBtn.type = 'button';
      pickBtn.className = 'm2-btn m2-btn-primary';
      pickBtn.textContent = ctx.bridge.isNative ? 'Pick .litertlm / .task file' : 'Requires Android app';
      pickBtn.disabled = !ctx.bridge.isNative;
      pickBtn.addEventListener('click', () => {
        ctx.bridge.haptic('medium');
        void ctx.bridge.litertPickModel().then((entry) => {
          if (entry) {
            ctx.toast(`Imported ${entry.fileName}.`);
            void refreshLiteRt();
          }
        }).catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          ctx.toast(msg);
        });
      });
      actRow.appendChild(pickBtn);

      const packsBtn = document.createElement('button');
      packsBtn.type = 'button';
      packsBtn.className = 'm2-btn';
      packsBtn.textContent = `Download in ${ctx.label('Packs')}`;
      packsBtn.addEventListener('click', () => {
        ctx.bridge.haptic('selection');
        ctx.pushRoute('packs');
      });
      actRow.appendChild(packsBtn);

      if (litertStatus?.loaded) {
        const unloadBtn = document.createElement('button');
        unloadBtn.type = 'button';
        unloadBtn.className = 'm2-btn m2-btn-ghost';
        unloadBtn.textContent = 'Unload';
        unloadBtn.addEventListener('click', () => {
          void ctx.bridge.litertUnloadModel().then(() => {
            ctx.session.useBuiltInLiteRt = false;
            ctx.toast('Model unloaded.');
            void refreshLiteRt();
          });
        });
        actRow.appendChild(unloadBtn);
      }
      card.appendChild(actRow);

      if (litertProgress && (litertProgress.stage === 'copying' || litertProgress.stage === 'downloading')) {
        const progBox = document.createElement('div');
        progBox.className = 'm2-stack-xs';
        const pTxt = document.createElement('span');
        pTxt.className = 'm2-muted m2-mono-num';
        const pct =
          litertProgress.totalBytes > 0
            ? Math.min(100, Math.round((litertProgress.copiedBytes / litertProgress.totalBytes) * 100))
            : 0;
        pTxt.textContent = `${litertProgress.stage === 'copying' ? 'Importing' : 'Downloading'} ${litertProgress.fileName}: ${formatMb(litertProgress.copiedBytes)}${litertProgress.totalBytes > 0 ? ` / ${formatMb(litertProgress.totalBytes)} (${pct}%)` : ''}`;
        const track = document.createElement('div');
        track.className = 'm2-progress-track';
        const fill = document.createElement('div');
        fill.className = 'm2-progress-fill';
        fill.style.width = `${Math.max(4, pct)}%`;
        track.appendChild(fill);
        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'm2-btn m2-btn-ghost';
        cancelBtn.textContent = 'Cancel import';
        cancelBtn.addEventListener('click', () => void ctx.bridge.litertCancelImport());
        progBox.append(pTxt, track, cancelBtn);
        card.appendChild(progBox);
      }

      inner.append(localLabel, card);

      // Imported models list
      const listLabel = document.createElement('h2');
      listLabel.className = 'm2-section-label';
      listLabel.textContent = `Device models · ${litertModels.length}`;
      const listGroup = document.createElement('div');
      listGroup.className = 'm2-group';
      if (litertModels.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'm2-row';
        const p = document.createElement('span');
        p.className = 'm2-muted';
        p.textContent = 'No .litertlm or .task model files imported yet. Base APK stays empty-app clean.';
        empty.appendChild(p);
        listGroup.appendChild(empty);
      } else {
        for (const m of litertModels) {
          const r = document.createElement('div');
          r.className = 'm2-row';
          const rm = document.createElement('div');
          rm.className = 'm2-row-meta';
          const mt = document.createElement('span');
          mt.className = 'm2-row-title';
          mt.textContent = m.fileName;
          const ms = document.createElement('span');
          ms.className = 'm2-row-sub m2-mono-num';
          ms.textContent = `${formatMb(m.sizeBytes)}${m.active ? ' · Loaded on device' : ''}`;
          rm.append(mt, ms);
          const btns = document.createElement('div');
          btns.className = 'm2-row-actions';
          const loadBtn = document.createElement('button');
          loadBtn.type = 'button';
          loadBtn.className = m.active ? 'm2-chip' : 'm2-btn m2-btn-primary';
          loadBtn.disabled = loadingModelPath === m.path || m.active;
          loadBtn.textContent = m.active ? 'Loaded' : loadingModelPath === m.path ? 'Loading…' : 'Load';
          loadBtn.addEventListener('click', () => {
            loadingModelPath = m.path;
            render();
            void ctx.bridge.litertLoadModel(m.path, ctx.session.localEngineBackend, 4096).then((st) => {
              loadingModelPath = null;
              ctx.session.useBuiltInLiteRt = st.loaded;
              ctx.toast(
                st.fallbackUsed
                  ? `Loaded ${m.fileName} on CPU fallback.`
                  : `Loaded ${m.fileName} on ${st.backend.toUpperCase()}.`,
              );
              ctx.refreshHeader();
              void refreshLiteRt();
            }).catch((err: unknown) => {
              loadingModelPath = null;
              const mapped = mapErrorForVoice('FETCH_ERROR', err instanceof Error ? err.message : String(err), ctx.prefs.observerLexicon);
              noticeTitle = mapped.title;
              noticeSummary = mapped.summary;
              noticeTechnical = mapped.technical;
              ctx.toast(mapped.title);
              render();
            });
          });
          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'm2-btn m2-btn-ghost';
          delBtn.textContent = 'Delete';
          delBtn.addEventListener('click', () => {
            void ctx.bridge.litertDeleteModel(m.fileName).then(() => {
              if (m.active) ctx.session.useBuiltInLiteRt = false;
              ctx.toast(`Deleted ${m.fileName}.`);
              void refreshLiteRt();
            });
          });
          btns.append(loadBtn, delBtn);
          r.append(rm, btns);
          listGroup.appendChild(r);
        }
      }
      inner.append(listLabel, listGroup);
    } else {
      // Home Wi-Fi / Loopback OR Cloud API
      const epLabel = document.createElement('h2');
      epLabel.className = 'm2-section-label';
      epLabel.textContent = `${preset === 'cloud' ? 'Cloud API' : 'Home Wi-Fi / Loopback'} · ${formatEndpointStatus(lp?.status)}`;

      const form = document.createElement('form');
      form.className = 'm2-group m2-form-pad';

      const urlInput = document.createElement('input');
      urlInput.type = 'url';
      urlInput.className = 'm2-input';
      urlInput.placeholder =
        preset === 'cloud' ? 'https://integrate.api.nvidia.com/v1' : 'http://127.0.0.1:8000/v1';
      urlInput.value = urlDraft;
      urlInput.setAttribute('aria-label', 'Endpoint base URL');

      // Live auto-select OpenAI/OFM for https:// cloud URLs without re-rendering input focus
      const rtNote = document.createElement('span');
      rtNote.className = 'm2-muted';
      const syncRtNote = (): void => {
        rtNote.textContent = `Adapter: ${selectedRuntime === 'openai_ofm' ? 'OpenAI / OFM (Cloud standard)' : selectedRuntime === 'litert_lm' ? 'LiteRT-LM serve' : selectedRuntime}`;
      };
      syncRtNote();

      const rtChips: HTMLButtonElement[] = [];
      urlInput.addEventListener('input', () => {
        urlDraft = urlInput.value;
        const inferred = inferRuntimeFromUrl(urlDraft);
        if (urlDraft.trim().toLowerCase().startsWith('https://')) {
          selectedRuntime = 'openai_ofm';
          for (const c of rtChips) c.dataset['active'] = String(c.dataset['rt'] === 'openai_ofm');
          syncRtNote();
        } else if (urlDraft.includes(':8000') || urlDraft.includes(':11434') || urlDraft.includes(':8080')) {
          selectedRuntime = inferred;
          for (const c of rtChips) c.dataset['active'] = String(c.dataset['rt'] === inferred);
          syncRtNote();
        }
      });

      const keyInput = document.createElement('input');
      keyInput.type = 'password';
      keyInput.className = 'm2-input';
      keyInput.autocomplete = 'off';
      keyInput.placeholder = vaultSaved ? 'Key stored in vault (enter to replace)' : 'API key (optional for local Wi-Fi)';
      keyInput.setAttribute('aria-label', 'API key');

      // Manual Model ID field (always visible so any model works even if /models returns 0)
      const modelInput = document.createElement('input');
      modelInput.type = 'text';
      modelInput.className = 'm2-input';
      modelInput.placeholder = 'Model ID (e.g. meta/llama-3.1-70b-instruct)';
      modelInput.value = manualModelId;
      modelInput.setAttribute('aria-label', 'Manual Model ID');
      modelInput.addEventListener('input', () => {
        manualModelId = modelInput.value;
        ctx.session.selectedModelId = manualModelId.trim() || null;
        ctx.refreshHeader();
      });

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
        ? `Vault: ${backingText}. Native Rust attaches Authorization headers; raw keys never return to the WebView.`
        : 'Browser preview stores presence only and never persists raw keys to disk.';

      const row = document.createElement('div');
      row.className = 'm2-btn-row';
      const probeBtn = document.createElement('button');
      probeBtn.type = 'submit';
      probeBtn.className = 'm2-btn m2-btn-primary';
      probeBtn.textContent = ctx.label('Probe endpoint');
      row.appendChild(probeBtn);

      const saveProfileBtn = document.createElement('button');
      saveProfileBtn.type = 'button';
      saveProfileBtn.className = 'm2-btn';
      saveProfileBtn.textContent = ctx.label('Save as profile');
      saveProfileBtn.addEventListener('click', () => {
        const baseUrl = urlInput.value.trim();
        if (!baseUrl) return;
        const chosenModel = manualModelId.trim() || lp?.models[0] || 'default-model';
        ctx.session.selectedModelId = chosenModel;
        ctx.session.useBuiltInLiteRt = false;
        const profileId = `prof_${selectedRuntime}_${ctx.session.modelProfiles.length + 1}`;
        const profile: EyeModelProfile = {
          id: profileId,
          label: `${selectedRuntime === 'openai_ofm' ? 'Cloud' : selectedRuntime.replace('_', ' ')} · ${chosenModel}`,
          baseUrl,
          model: chosenModel,
          runtime: selectedRuntime,
          providerTier: ctx.session.providerTier,
          ...(vaultSaved ? { vaultKeyRef: 'byom_api_key' } : {}),
          thinkingEnabled: selectedRuntime === 'litert_lm' ? false : true,
        };
        void ctx.session.swapModelProfile(profile, { skipProbe: true }).then((swapRes) => {
          ctx.bridge.haptic('success');
          ctx.toast(swapRes.message);
          ctx.refreshHeader();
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

      // Advanced runtime override folded inside <details>
      const adv = document.createElement('details');
      adv.className = 'm2-details';
      const advSum = document.createElement('summary');
      advSum.className = 'm2-details-summary';
      advSum.textContent = 'Advanced adapter override';
      const rtRow = document.createElement('div');
      rtRow.className = 'm2-filter-row is-wrap';
      for (const [id, lbl] of [
        ['openai_ofm', 'OpenAI / OFM'],
        ['litert_lm', 'LiteRT-LM'],
        ['ollama', 'Ollama'],
        ['llama_cpp', 'llama.cpp'],
      ] as const) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'm2-chip';
        chip.dataset['rt'] = id;
        chip.dataset['active'] = String(selectedRuntime === id);
        chip.textContent = lbl;
        chip.addEventListener('click', () => {
          selectedRuntime = id;
          for (const c of rtChips) c.dataset['active'] = String(c.dataset['rt'] === id);
          syncRtNote();
          ctx.bridge.haptic('selection');
        });
        rtChips.push(chip);
        rtRow.appendChild(chip);
      }
      adv.append(advSum, rtNote, rtRow);

      form.addEventListener('submit', (ev) => {
        ev.preventDefault();
        urlDraft = urlInput.value.trim();
        if (urlDraft.toLowerCase().startsWith('https://')) {
          selectedRuntime = 'openai_ofm';
        }
        ctx.session.useBuiltInLiteRt = false;
        ctx.bridge.haptic('medium');
        ctx.fireWireBurst('bridge');
        const rawKey = keyInput.value;
        void (async () => {
          if (rawKey) {
            vaultSaved = await ctx.bridge.vaultSet('byom_api_key', rawKey);
          }
          const res = await ctx.session.probeEndpoint({
            baseUrl: urlDraft,
            runtimeHint: selectedRuntime,
            ...(rawKey && !ctx.bridge.isNative ? { apiKey: rawKey } : {}),
            ...(vaultSaved && ctx.bridge.isNative ? { vaultKeyRef: 'byom_api_key' } : {}),
          });
          keyInput.value = '';
          if (res.status === 'hired') {
            if (!manualModelId.trim() && res.models.length > 0) {
              manualModelId = res.models[0]!;
              ctx.session.selectedModelId = manualModelId;
            }
            noticeTitle = 'Endpoint verified';
            noticeSummary = res.models.length > 0
              ? `Found ${res.models.length} model${res.models.length === 1 ? '' : 's'}. Pick one below or type a Model ID.`
              : 'Endpoint responded, but /models returned 0 entries. Enter your Model ID manually above.';
            noticeTechnical = `HTTP ${res.http_status ?? 200} · ${res.runtime} · ${res.elapsed_ms} ms`;
            ctx.toast('Endpoint verified.');
          } else {
            const mapped = mapErrorForVoice(res.error_code, res.message, ctx.prefs.observerLexicon);
            noticeTitle = mapped.title;
            noticeSummary = mapped.summary;
            noticeTechnical = mapped.technical;
            ctx.toast(mapped.title);
          }
          ctx.refreshHeader();
          render();
        })();
      });

      form.append(urlInput, keyInput, modelInput, keyNote, row, adv);
      inner.append(epLabel, form);

      // Searchable model picker when /models returns >= 1
      if (lp && lp.status === 'hired' && lp.models.length > 0) {
        const pickLabel = document.createElement('h2');
        pickLabel.className = 'm2-section-label';
        pickLabel.textContent = `Available models · ${lp.models.length}`;
        const pickGroup = document.createElement('div');
        pickGroup.className = 'm2-group m2-form-pad';

        const filterInput = document.createElement('input');
        filterInput.type = 'search';
        filterInput.className = 'm2-search-input m2-input';
        filterInput.placeholder = 'Filter models…';
        filterInput.value = modelFilter;
        filterInput.setAttribute('aria-label', 'Filter available models');

        const listEl = document.createElement('div');
        listEl.className = 'm2-model-picker-list';

        const renderModelOptions = (): void => {
          listEl.innerHTML = '';
          const q = modelFilter.trim().toLowerCase();
          const filtered = q ? lp.models.filter((m) => m.toLowerCase().includes(q)) : lp.models;
          if (filtered.length === 0) {
            const none = document.createElement('p');
            none.className = 'm2-muted';
            none.textContent = 'No models match that filter. You can still type any Model ID above.';
            listEl.appendChild(none);
            return;
          }
          for (const id of filtered.slice(0, 80)) {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = `m2-model-option${manualModelId === id ? ' is-selected' : ''}`;
            b.textContent = id;
            b.addEventListener('click', () => {
              manualModelId = id;
              ctx.session.selectedModelId = id;
              modelInput.value = id;
              ctx.bridge.haptic('selection');
              ctx.toast(`Selected ${id}.`);
              ctx.refreshHeader();
              renderModelOptions();
            });
            listEl.appendChild(b);
          }
          if (filtered.length > 80) {
            const more = document.createElement('p');
            more.className = 'm2-muted';
            more.textContent = `Showing first 80 of ${filtered.length}. Refine the filter to narrow down.`;
            listEl.appendChild(more);
          }
        };

        filterInput.addEventListener('input', () => {
          modelFilter = filterInput.value;
          renderModelOptions();
        });
        renderModelOptions();
        pickGroup.append(filterInput, listEl);
        inner.append(pickLabel, pickGroup);
      }
    }

    if (noticeTitle) {
      const callout = document.createElement('div');
      callout.className = 'm2-callout';
      const titleEl = document.createElement('strong');
      titleEl.textContent = noticeTitle;
      const sumEl = document.createElement('p');
      sumEl.className = 'm2-muted';
      sumEl.textContent = noticeSummary;
      callout.append(titleEl, sumEl);
      if (noticeTechnical) {
        const det = document.createElement('details');
        det.className = 'm2-details-inline';
        const dSum = document.createElement('summary');
        dSum.textContent = 'Technical details';
        const code = document.createElement('code');
        code.className = 'm2-tech-code';
        code.textContent = noticeTechnical;
        det.append(dSum, code);
        callout.appendChild(det);
      }
      inner.appendChild(callout);
    }

    // Live Model Swap (lane-quiescent atomic swap with rollback)
    const swapLabel = document.createElement('h2');
    swapLabel.className = 'm2-section-label';
    swapLabel.textContent = 'Saved profiles';
    const swapGroup = document.createElement('div');
    swapGroup.className = 'm2-group';
    if (ctx.session.modelProfiles.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'm2-row';
      const p = document.createElement('span');
      p.className = 'm2-muted';
      p.textContent = 'Store a profile above to swap models safely with automatic rollback.';
      empty.appendChild(p);
      swapGroup.appendChild(empty);
    } else {
      for (const prof of ctx.session.modelProfiles) {
        const isActive = ctx.session.activeProfileId === prof.id && !ctx.session.useBuiltInLiteRt;
        const r = document.createElement('div');
        r.className = 'm2-row';
        const m = document.createElement('div');
        m.className = 'm2-row-meta';
        const tt = document.createElement('span');
        tt.className = 'm2-row-title';
        tt.textContent = prof.label;
        const ss = document.createElement('span');
        ss.className = 'm2-row-sub';
        ss.textContent = `${prof.baseUrl} · ${prof.model}`;
        m.append(tt, ss);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = isActive ? 'm2-chip' : 'm2-btn';
        btn.disabled = isActive;
        btn.textContent = isActive ? 'Active' : 'Swap';
        btn.addEventListener('click', () => {
          ctx.bridge.haptic('medium');
          void ctx.session.swapModelProfile(prof).then((res) => {
            if (res.ok) {
              manualModelId = prof.model;
              ctx.session.selectedModelId = prof.model;
              ctx.session.useBuiltInLiteRt = false;
            }
            noticeTitle = res.ok ? 'Profile switched' : 'Swap rolled back';
            noticeSummary = res.message;
            noticeTechnical = res.probe?.error_code ?? '';
            ctx.toast(noticeTitle);
            ctx.refreshHeader();
            render();
          });
        });
        r.append(m, btn);
        swapGroup.appendChild(r);
      }
    }
    inner.append(swapLabel, swapGroup);

    // Hardware Spec Recommender (uses REAL native Rust RAM probe instead of browser 8 GB cap!)
    const recLabel = document.createElement('h2');
    recLabel.className = 'm2-section-label';
    recLabel.textContent = 'Hardware recommender and dual-projection';
    const recGroup = document.createElement('div');
    recGroup.className = 'm2-group';

    const nativeRamGb =
      nativeHw?.source === 'tauri' && nativeHw.ramBytes && nativeHw.ramBytes > 0
        ? Number((nativeHw.ramBytes / (1024 * 1024 * 1024)).toFixed(1))
        : null;
    const hwPanel = nativeRamGb !== null
      ? ctx.session.getHardwarePanelData(
          {
            ...probeEyeHardware(),
            device_memory_gb: nativeRamGb,
          },
          true,
        )
      : ctx.session.getHardwarePanelData();

    const recRow = document.createElement('div');
    recRow.className = 'm2-row';
    const recMeta = document.createElement('div');
    recMeta.className = 'm2-row-meta';
    const recTitle = document.createElement('span');
    recTitle.className = 'm2-row-title';
    recTitle.textContent = hwPanel.capabilities.device_memory_gb
      ? `${hwPanel.capabilities.device_memory_gb} GB RAM ${hwPanel.estimate_only ? '(browser estimate)' : '(native probe)'}`
      : 'RAM estimate unavailable';
    const recSub = document.createElement('span');
    recSub.className = 'm2-row-sub';
    recSub.textContent = dualProj
      ? `Provider tier: ${dualProj.provider_tier} · ${dualProj.withheld_count} withheld · ${dualProj.clinical_count} clinical · ${dualProj.projected_report_entries} projected`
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

    for (const rec of hwPanel.recommendations) {
      const rr = document.createElement('div');
      rr.className = 'm2-row';
      const rm = document.createElement('div');
      rm.className = 'm2-row-meta';
      const rt = document.createElement('span');
      rt.className = 'm2-row-title';
      rt.textContent = rec.label;
      const rs = document.createElement('span');
      rs.className = 'm2-row-sub';
      rs.textContent = rec.note;
      rm.append(rt, rs);
      const rb = document.createElement('span');
      rb.className = `m2-badge${rec.compatible ? ' is-gold' : ''}`;
      rb.textContent = rec.compatible ? 'Fits' : `Needs ${rec.min_memory_gb} GB`;
      rr.append(rm, rb);
      recGroup.appendChild(rr);
    }
    inner.append(recLabel, recGroup);

    // L1-L5 Difficulty Ladder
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
      detachLitertProgress();
    },
  };
}
