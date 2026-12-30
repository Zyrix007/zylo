/**
 * In-canvas diegetic lifecycle drawer (zero modal popups, ac_4, oq_ui_2, oq_ui_3, B1/B2).
 * Hosts:
 * - BYOM Endpoint Probe (`oq_ui_2`)
 * - 5-Level Difficulty Ladder (`L1`-`L5`)
 * - 3-Layer Blind Mode sequential in-canvas seals + reveals (`oq_ui_3`, engine-driven only)
 * - Character Editor (validated by `zylo-bridge`)
 * - Off-Screen World State Viewer + Cold Storage recall (`evaluateSalienceTiering`)
 * - Hidden Suggestion Box + Habit #7 Soft Pacing (collapsed by default)
 * - Aftermath v2 Promotion (`promoteToBaseMap`) + What-If Fork (`forkWhatIfTimeline`)
 * - Hardware / Model estimate panel (permissive + standard lanes)
 */
import type { EyeSession } from '../adapters/engine-session.js';
import { BYOM_PROBE_COPY, LADDER_BLIND_COPY, LIFECYCLE_COPY } from './observer-copy-b.js';

export type LifecycleTabId =
  | 'probe'
  | 'ladder_blind'
  | 'characters'
  | 'world_state'
  | 'suggestion_box'
  | 'timeline'
  | 'hardware';

export interface LifecyclePanelCallbacks {
  readonly onStateChanged: (statusLine: string) => void;
  readonly onProviderTierChanged?: (tier: 'permissive' | 'standard' | 'strict') => void;
}

export interface LifecyclePanelController {
  setTab(tab: LifecycleTabId): void;
  refresh(): void;
  dispose(): void;
}

export function mountLifecycleView(
  host: HTMLElement,
  session: EyeSession,
  callbacks: LifecyclePanelCallbacks,
): LifecyclePanelController {
  let activeTab: LifecycleTabId = 'probe';
  let suggestionBoxOpen = false;
  let lastError: string | null = null;
  let lastNotice: string | null = null;

  const panel = document.createElement('section');
  panel.className = 'eye-panel eye-lifecycle';
  panel.dataset['surface'] = 'lifecycle';
  panel.setAttribute('aria-label', 'World and model controls');

  const tabsRow = document.createElement('div');
  tabsRow.className = 'eye-row';
  tabsRow.setAttribute('role', 'tablist');

  const body = document.createElement('div');
  body.className = 'eye-lifecycle-body';

  panel.append(tabsRow, body);
  host.appendChild(panel);

  const makeBtn = (label: string, onClick: () => void, active = false): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'eye-btn';
    b.textContent = label;
    b.dataset['active'] = active ? 'true' : 'false';
    b.addEventListener('click', onClick);
    return b;
  };

  const tabSpecs: ReadonlyArray<{ id: LifecycleTabId; label: string }> = [
    { id: 'probe', label: 'Endpoint' },
    { id: 'ladder_blind', label: 'Ladder & Blind' },
    { id: 'characters', label: 'Characters' },
    { id: 'world_state', label: 'World State' },
    { id: 'suggestion_box', label: 'Suggestions' },
    { id: 'timeline', label: 'Aftermath / Fork' },
    { id: 'hardware', label: 'Hardware' },
  ];

  const renderTabs = (): void => {
    tabsRow.innerHTML = '';
    for (const spec of tabSpecs) {
      const btn = makeBtn(
        spec.label,
        () => {
          activeTab = spec.id;
          lastError = null;
          render();
        },
        activeTab === spec.id,
      );
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', activeTab === spec.id ? 'true' : 'false');
      tabsRow.appendChild(btn);
    }
  };

  const renderFeedback = (): void => {
    if (lastError) {
      const e = document.createElement('p');
      e.className = 'eye-feedback eye-feedback-err';
      e.setAttribute('role', 'status');
      e.textContent = lastError;
      body.appendChild(e);
    } else if (lastNotice) {
      const n = document.createElement('p');
      n.className = 'eye-feedback';
      n.setAttribute('role', 'status');
      n.textContent = lastNotice;
      body.appendChild(n);
    }
  };

  const renderProbeTab = (): void => {
    const h = document.createElement('h2');
    h.className = 'eye-panel-title';
    h.textContent = BYOM_PROBE_COPY.heading;

    const urlInput = document.createElement('input');
    urlInput.type = 'url';
    urlInput.className = 'eye-input';
    urlInput.placeholder = 'http://127.0.0.1:8000/v1';
    urlInput.value = session.lastProbe?.base_url ?? 'http://127.0.0.1:8000/v1';
    urlInput.setAttribute('aria-label', BYOM_PROBE_COPY.url_label);

    const keyInput = document.createElement('input');
    keyInput.type = 'password';
    keyInput.className = 'eye-input';
    keyInput.autocomplete = 'off';
    keyInput.placeholder = BYOM_PROBE_COPY.key_label;
    keyInput.setAttribute('aria-label', BYOM_PROBE_COPY.key_label);

    const keyNote = document.createElement('p');
    keyNote.className = 'eye-muted';
    keyNote.textContent = BYOM_PROBE_COPY.key_note;

    const statusChip = document.createElement('span');
    statusChip.className = 'eye-node-chip';
    const lp = session.lastProbe;
    statusChip.dataset['probeStatus'] = lp?.status ?? 'unprobed';
    statusChip.textContent = lp ? `STATUS: ${lp.status.toUpperCase()}` : 'STATUS: UNPROBED';

    const probeBtn = makeBtn(BYOM_PROBE_COPY.probe_button, () => {
      void (async () => {
        lastError = null;
        lastNotice = BYOM_PROBE_COPY.state_probing;
        render();
        const res = await session.probeEndpoint({
          baseUrl: urlInput.value,
          ...(keyInput.value ? { apiKey: keyInput.value } : {}),
        });
        keyInput.value = '';
        if (res.status === 'hired') {
          lastNotice = `${res.message}${res.sampler_policy_note ? ` ${res.sampler_policy_note}` : ''}`;
          callbacks.onStateChanged(BYOM_PROBE_COPY.state_hired);
        } else {
          lastError = `${res.error_code ?? 'ERROR'}: ${res.message}${res.guidance ? ` ${res.guidance}` : ''}`;
          callbacks.onStateChanged(BYOM_PROBE_COPY.state_rejected);
        }
        render();
      })();
    });

    const tierRow = document.createElement('div');
    tierRow.className = 'eye-row';
    for (const tier of ['strict', 'standard', 'permissive'] as const) {
      tierRow.appendChild(
        makeBtn(
          `Tier: ${tier}`,
          () => {
            session.setProviderTier(tier);
            callbacks.onProviderTierChanged?.(tier);
            lastNotice = `Dual-projection tier set to ${tier}.`;
            render();
          },
          session.providerTier === tier,
        ),
      );
    }

    body.append(h, statusChip, urlInput, keyInput, keyNote, probeBtn, tierRow);
    if (lp?.models.length) {
      const modelsPre = document.createElement('pre');
      modelsPre.className = 'eye-plain-log';
      modelsPre.textContent = `Models:\n${lp.models.map((m) => `- ${m}`).join('\n')}`;
      body.appendChild(modelsPre);
    }
    renderFeedback();
  };

  const renderLadderBlindTab = (): void => {
    const h = document.createElement('h2');
    h.className = 'eye-panel-title';
    h.textContent = LADDER_BLIND_COPY.ladder_heading;

    const note = document.createElement('p');
    note.className = 'eye-muted';
    note.textContent = LADDER_BLIND_COPY.ladder_note;

    const activeTier = session.getActiveTier();
    const ladderRow = document.createElement('div');
    ladderRow.className = 'eye-row';
    for (const spec of session.listLadderTiers()) {
      ladderRow.appendChild(
        makeBtn(
          `${spec.tier} ${spec.label}`,
          () => {
            session.setDifficultyTier(spec.tier);
            lastNotice = `Tier set to ${spec.tier} (${spec.label}): crystallization=${spec.crystallization.policy}, ripple=${spec.immersion_policy.ripple_radius}.`;
            callbacks.onStateChanged(`Tier ${spec.tier} active.`);
            render();
          },
          spec.tier === activeTier,
        ),
      );
    }

    const blindH = document.createElement('h3');
    blindH.className = 'eye-sub-title';
    blindH.textContent = `${LADDER_BLIND_COPY.blind_heading} (${session.getBlindSpecRef()})`;

    const blindStatus = document.createElement('p');
    blindStatus.className = 'eye-copy';
    blindStatus.textContent = session.isBlindActive()
      ? LADDER_BLIND_COPY.blind_active
      : LADDER_BLIND_COPY.blind_inactive;

    const audit = session.getBlindGateAudit();
    const gatesWrap = document.createElement('div');
    gatesWrap.className = 'eye-seals-list';
    if (audit.total_gates === 0) {
      const empty = document.createElement('p');
      empty.className = 'eye-muted';
      empty.textContent = LADDER_BLIND_COPY.gates_empty;
      gatesWrap.appendChild(empty);
    } else {
      const nextStep = session.blindGateProgress.next_step_index;
      for (const step of audit.steps) {
        const seal = document.createElement('div');
        seal.className = 'eye-seal-card';
        seal.dataset['acknowledged'] = step.acknowledged ? 'true' : 'false';
        const title = document.createElement('span');
        title.textContent = `Seal ${step.step_index}/${audit.total_gates}: ${step.title}`;
        seal.appendChild(title);
        if (step.acknowledged) {
          const chip = document.createElement('span');
          chip.className = 'eye-node-chip';
          chip.textContent = 'ACKNOWLEDGED';
          seal.appendChild(chip);
        } else if (nextStep === step.step_index) {
          seal.appendChild(
            makeBtn(
              LADDER_BLIND_COPY.gate_ack_button,
              () => {
                void (async () => {
                  try {
                    const res = await session.acknowledgeNextBlindGate();
                    lastError = null;
                    lastNotice = `Seal ${step.step_index} acknowledged (${res.receiptId}). Remaining: ${res.remaining}.`;
                    callbacks.onStateChanged(res.unlocked ? LADDER_BLIND_COPY.gates_unlocked : 'Seal recorded.');
                  } catch (err) {
                    lastError = err instanceof Error ? err.message : String(err);
                  }
                  render();
                })();
              },
              true,
            ),
          );
        } else {
          const chip = document.createElement('span');
          chip.className = 'eye-node-chip';
          chip.textContent = 'SEALED';
          seal.appendChild(chip);
        }
        gatesWrap.appendChild(seal);
      }
    }

    const reveals = session.evaluateCurrentReveals();
    const revH = document.createElement('h3');
    revH.className = 'eye-sub-title';
    revH.textContent = `${LADDER_BLIND_COPY.reveals_heading} (${reveals.unlocked_entries.length}/${reveals.total_rules})`;
    const revLog = document.createElement('pre');
    revLog.className = 'eye-plain-log';
    revLog.textContent =
      reveals.unlocked_entries.length === 0
        ? LADDER_BLIND_COPY.reveals_none_unlocked
        : reveals.unlocked_entries.map((r) => `- ${r.label}: ${r.summary}`).join('\n');

    body.append(h, note, ladderRow, blindH, blindStatus, gatesWrap, revH, revLog);
    renderFeedback();
  };

  const renderCharactersTab = (): void => {
    const h = document.createElement('h2');
    h.className = 'eye-panel-title';
    h.textContent = LIFECYCLE_COPY.character_heading;

    const idIn = document.createElement('input');
    idIn.className = 'eye-input';
    idIn.placeholder = 'character_id (e.g. actor_01)';
    const nameIn = document.createElement('input');
    nameIn.className = 'eye-input';
    nameIn.placeholder = 'display name';
    const voiceIn = document.createElement('input');
    voiceIn.className = 'eye-input';
    voiceIn.placeholder = 'voice notes (no secrets)';

    const addBtn = makeBtn('Save Character', () => {
      try {
        session.upsertCharacter({
          character_id: idIn.value.trim(),
          name: nameIn.value.trim(),
          voice: voiceIn.value.trim(),
          knowledge_known: [],
          knowledge_unknown: [],
          imperfection_rules: [],
        });
        session.setActiveCharacters([...session.activeCharacterIds, idIn.value.trim()]);
        lastError = null;
        lastNotice = `Character saved: ${idIn.value.trim()}.`;
        render();
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        render();
      }
    });

    const list = document.createElement('pre');
    list.className = 'eye-plain-log';
    list.textContent =
      session.characterRegistry.characters.length === 0
        ? 'No characters registered.'
        : session.characterRegistry.characters
            .map((c) => `- ${c.character_id} (${c.name}) active=${session.activeCharacterIds.includes(c.character_id)}`)
            .join('\n');

    body.append(h, idIn, nameIn, voiceIn, addBtn, list);
    renderFeedback();
  };

  const renderWorldStateTab = (): void => {
    const h = document.createElement('h2');
    h.className = 'eye-panel-title';
    h.textContent = LIFECYCLE_COPY.world_state_heading;

    const ws = session.getWorldStateView();
    const summary = document.createElement('pre');
    summary.className = 'eye-plain-log';
    summary.textContent = [
      `base_map=${ws.base_map_id} v${ws.base_map_version}`,
      `entries=${ws.total_entries} hot=${ws.hot_entries} cold=${ws.cold_entries}`,
      `divergences=${ws.divergences.length} crystallizations=${ws.crystallizations.length} diffs=${ws.lineage_diffs.length}`,
      `pinned=${ws.pinned_entry_ids.length}`,
    ].join('\n');

    const coldH = document.createElement('h3');
    coldH.className = 'eye-sub-title';
    coldH.textContent = LIFECYCLE_COPY.cold_storage_heading;

    const coldWrap = document.createElement('div');
    coldWrap.className = 'eye-row';
    if (ws.cold_ids.length === 0) {
      const p = document.createElement('p');
      p.className = 'eye-muted';
      p.textContent = 'No cold entries.';
      coldWrap.appendChild(p);
    } else {
      for (const id of ws.cold_ids) {
        coldWrap.appendChild(
          makeBtn(`${LIFECYCLE_COPY.cold_storage_recall_button}: ${id}`, () => {
            session.pinColdEntry(id);
            lastNotice = `Pinned cold entry ${id} to hot desk.`;
            render();
          }),
        );
      }
    }

    body.append(h, summary, coldH, coldWrap);
    renderFeedback();
  };

  const renderSuggestionBoxTab = (): void => {
    const h = document.createElement('h2');
    h.className = 'eye-panel-title';
    h.textContent = LIFECYCLE_COPY.suggestion_box_heading;

    const note = document.createElement('p');
    note.className = 'eye-muted';
    note.textContent = LIFECYCLE_COPY.suggestion_box_hidden_note;

    const toggle = makeBtn(
      suggestionBoxOpen ? 'Hide Suggestion Box' : 'Show Suggestion Box',
      () => {
        suggestionBoxOpen = !suggestionBoxOpen;
        render();
      },
      suggestionBoxOpen,
    );

    body.append(h, note, toggle);
    if (!suggestionBoxOpen) {
      renderFeedback();
      return;
    }

    const idIn = document.createElement('input');
    idIn.className = 'eye-input';
    idIn.placeholder = 'rule_id (e.g. concise_dialogue)';
    const ruleIn = document.createElement('input');
    ruleIn.className = 'eye-input';
    ruleIn.placeholder = 'persistent style rule (no secrets)';
    const addBtn = makeBtn('Save Rule', () => {
      try {
        session.upsertSuggestionRule({
          id: idIn.value.trim(),
          rule: ruleIn.value.trim(),
          enabled: true,
        });
        lastError = null;
        lastNotice = `Rule saved: ${idIn.value.trim()}.`;
        render();
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        render();
      }
    });

    const pacingH = document.createElement('h3');
    pacingH.className = 'eye-sub-title';
    pacingH.textContent = LIFECYCLE_COPY.habit7_heading;
    const targetIn = document.createElement('input');
    targetIn.type = 'number';
    targetIn.className = 'eye-input';
    targetIn.value = String(session.habit7Pacing.target_words);
    const savePacing = makeBtn('Update Target Words', () => {
      try {
        const target = Number(targetIn.value);
        session.setHabit7Pacing({
          enabled: true,
          min_soft_words: Math.min(200, target),
          target_words: target,
          max_soft_words: Math.max(1500, target),
        });
        lastError = null;
        lastNotice = `Soft pacing target set to ${target} words.`;
        render();
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        render();
      }
    });

    const list = document.createElement('pre');
    list.className = 'eye-plain-log';
    list.textContent =
      session.suggestionBox.rules.length === 0
        ? 'No suggestion rules saved.'
        : session.suggestionBox.rules.map((r) => `- ${r.id}: ${r.rule}`).join('\n');

    body.append(idIn, ruleIn, addBtn, list, pacingH, targetIn, savePacing);
    renderFeedback();
  };

  const renderTimelineTab = (): void => {
    const h = document.createElement('h2');
    h.className = 'eye-panel-title';
    h.textContent = `${LIFECYCLE_COPY.aftermath_heading} / ${LIFECYCLE_COPY.whatif_heading}`;

    const promoteBtn = makeBtn(LIFECYCLE_COPY.aftermath_button, () => {
      try {
        const res = session.promoteAftermathV2();
        lastError = null;
        lastNotice = `Promoted ${res.promoted_base_map.base_map_id} v${res.promoted_base_map.version}. Previous v${res.previous_base_map_version} preserved.`;
        callbacks.onStateChanged('Aftermath v2 generated.');
        render();
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        render();
      }
    });

    const forkBtn = makeBtn(LIFECYCLE_COPY.whatif_button, () => {
      try {
        const id = `fork_${session.forks.length + 1}`;
        const res = session.createWhatIfFork(id, session.currentTurn);
        lastError = null;
        lastNotice = `Fork created: ${res.fork_id} (${res.report.entries.length} entries). Parent preserved.`;
        callbacks.onStateChanged(`Fork ${res.fork_id} created.`);
        render();
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        render();
      }
    });

    const log = document.createElement('pre');
    log.className = 'eye-plain-log';
    log.textContent = [
      `promotions=${session.promotions.length}`,
      `forks=${session.forks.length}`,
      `episodes_closed=${session.closedEpisodes.length}`,
    ].join('\n');

    const row = document.createElement('div');
    row.className = 'eye-row';
    row.append(promoteBtn, forkBtn);
    body.append(h, row, log);
    renderFeedback();
  };

  const renderHardwareTab = (): void => {
    const h = document.createElement('h2');
    h.className = 'eye-panel-title';
    h.textContent = LIFECYCLE_COPY.hardware_heading;

    const note = document.createElement('p');
    note.className = 'eye-muted';
    note.textContent = LIFECYCLE_COPY.hardware_honesty;

    const data = session.getHardwarePanelData();
    const log = document.createElement('pre');
    log.className = 'eye-plain-log';
    log.textContent = [
      `recommended_renderer=${data.capabilities.recommended_renderer}`,
      `webgl2=${data.capabilities.webgl2} canvas2d=${data.capabilities.canvas2d}`,
      `device_memory_gb=${data.capabilities.device_memory_gb ?? 'unknown'} cores=${data.capabilities.hardware_concurrency ?? 'unknown'}`,
      `indexeddb=${data.capabilities.indexeddb} opfs=${data.capabilities.opfs}`,
      '',
      ...data.recommendations.map(
        (r) => `- [${r.lane}] ${r.label} (>=${r.min_memory_gb}GB) compatible=${r.compatible}`,
      ),
    ].join('\n');

    body.append(h, note, log);
    renderFeedback();
  };

  const render = (): void => {
    renderTabs();
    body.innerHTML = '';
    if (activeTab === 'probe') renderProbeTab();
    else if (activeTab === 'ladder_blind') renderLadderBlindTab();
    else if (activeTab === 'characters') renderCharactersTab();
    else if (activeTab === 'world_state') renderWorldStateTab();
    else if (activeTab === 'suggestion_box') renderSuggestionBoxTab();
    else if (activeTab === 'timeline') renderTimelineTab();
    else renderHardwareTab();
  };

  render();

  return {
    setTab(tab: LifecycleTabId): void {
      activeTab = tab;
      lastError = null;
      render();
    },
    refresh(): void {
      render();
    },
    dispose(): void {
      panel.remove();
    },
  };
}
