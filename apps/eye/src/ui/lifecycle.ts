/**
 * Phase 1.5 Borderless Tactical Game-HUD Chamber hosting all 5 outer void nodes:
 * - WORLDS: world state, cold storage recall, aftermath v2 / what-if fork
 * - CHARACTERS: cast registry, validation (zero secrets)
 * - MODELS: BYOM endpoint probe, dual-projection tier, L1-L5 ladder & 3-layer blind seals, hardware
 * - MEMORY: episodes, save/rollback snapshots, collapsed-by-default suggestion box & Habit 7 pacing
 * - SETTINGS: text scale, reduced motion, plain text, pure harness, zero-token workbench toggle, diagnostics
 *
 * Zero nested wireframe rectangles, zero rounded SaaS cards, zero modal popups, >=56px touch targets.
 */
import type { EyeFontScale, EyeSession } from '../adapters/engine-session.js';
import type { EyeRendererMode, EyeRendererPreference } from '../graphics/fallback-controller.js';
import type { EyeChamberId } from '../graphics/topology.js';
import { animateSpringEntrance, triggerHaptic } from '../gestures/springs.js';
import { A11Y_COPY, BYOM_PROBE_COPY, LADDER_BLIND_COPY, LIFECYCLE_COPY } from './observer-copy-b.js';

export type LifecycleTabId =
  | 'probe'
  | 'ladder_blind'
  | 'characters'
  | 'world_state'
  | 'suggestion_box'
  | 'timeline'
  | 'hardware'
  | 'memory'
  | 'settings';

export interface LifecyclePanelCallbacks {
  readonly onStateChanged: (statusLine: string) => void;
  readonly onProviderTierChanged?: (tier: 'permissive' | 'standard' | 'strict') => void;
  readonly onBlinkHome?: () => void;
  readonly onTogglePlainText?: () => void;
  readonly onCycleFontScale?: () => void;
  readonly onToggleReducedMotion?: () => void;
  readonly onTogglePureHarness?: () => void;
  readonly onToggleWorkbench?: () => void;
  readonly onSaveSnapshot?: () => void;
  readonly onRollbackSnapshot?: () => void;
  readonly onCloseEpisode?: () => void;
}

export interface LifecyclePanelOptions {
  readonly chamber?: Exclude<EyeChamberId, 'play'>;
  readonly initialTab?: LifecycleTabId;
  readonly getRuntimeMeta?: () => {
    readonly rendererMode: EyeRendererMode;
    readonly rendererPref: EyeRendererPreference;
    readonly fontScale: EyeFontScale;
    readonly reducedMotion: boolean;
    readonly pureHarness: boolean;
    readonly workbenchActive: boolean;
    readonly avgFrameMs: number;
    readonly framesRendered: number;
    readonly vectorBackend: string;
  };
}

export interface LifecyclePanelController {
  setTab(tab: LifecycleTabId): void;
  refresh(): void;
  dispose(): void;
}

const CHAMBER_META: Readonly<
  Record<Exclude<EyeChamberId, 'play'>, { readonly code: string; readonly title: string; readonly defaultTab: LifecycleTabId; readonly tabs: ReadonlyArray<{ id: LifecycleTabId; label: string }> }>
> = Object.freeze({
  worlds: {
    code: '01 // WORLDS',
    title: 'World Ledger',
    defaultTab: 'world_state',
    tabs: [
      { id: 'world_state', label: 'State' },
      { id: 'timeline', label: 'Aftermath / Fork' },
    ],
  },
  characters: {
    code: '02 // CHARACTERS',
    title: 'Cast Registry',
    defaultTab: 'characters',
    tabs: [{ id: 'characters', label: 'Profiles' }],
  },
  models: {
    code: '03 // MODELS',
    title: 'Intern Binding',
    defaultTab: 'probe',
    tabs: [
      { id: 'probe', label: 'Endpoint' },
      { id: 'ladder_blind', label: 'Ladder & Blind' },
      { id: 'hardware', label: 'Hardware' },
    ],
  },
  memory: {
    code: '04 // MEMORY',
    title: 'Ledger Memory',
    defaultTab: 'memory',
    tabs: [
      { id: 'memory', label: 'Episodes' },
      { id: 'suggestion_box', label: 'Suggestions' },
    ],
  },
  settings: {
    code: '05 // SETTINGS',
    title: 'Eye Controls',
    defaultTab: 'settings',
    tabs: [
      { id: 'settings', label: 'Display & Mode' },
      { id: 'hardware', label: 'Diagnostics' },
    ],
  },
});

export function mountLifecycleView(
  host: HTMLElement,
  session: EyeSession,
  callbacks: LifecyclePanelCallbacks,
  options?: LifecyclePanelOptions,
): LifecyclePanelController {
  const chamber = options?.chamber ?? 'models';
  const meta = CHAMBER_META[chamber];
  let activeTab: LifecycleTabId = options?.initialTab ?? meta.defaultTab;
  let suggestionBoxOpen = false;
  let lastError: string | null = null;
  let lastNotice: string | null = null;

  const panel = document.createElement('section');
  panel.className = 'eye-chamber eye-scroller';
  panel.dataset['surface'] = 'lifecycle';
  panel.dataset['chamber'] = chamber;
  panel.setAttribute('aria-label', meta.title);

  const inner = document.createElement('div');
  inner.className = 'eye-chamber-inner';

  const header = document.createElement('header');
  header.className = 'eye-chamber-header';

  const titleGroup = document.createElement('div');
  titleGroup.className = 'eye-chamber-title-group';
  const kicker = document.createElement('span');
  kicker.className = 'eye-chamber-kicker';
  kicker.textContent = meta.code;
  const h1 = document.createElement('h1');
  h1.className = 'eye-panel-title';
  h1.textContent = meta.title;
  titleGroup.append(kicker, h1);

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'eye-btn eye-btn-ghost';
  closeBtn.textContent = 'BLINK // HUB';
  closeBtn.addEventListener('click', () => {
    triggerHaptic('blink');
    callbacks.onBlinkHome?.();
  });

  header.append(titleGroup, closeBtn);

  const tabsRow = document.createElement('nav');
  tabsRow.className = 'eye-wire-tabs';
  tabsRow.setAttribute('role', 'tablist');
  tabsRow.setAttribute('aria-label', `${meta.title} sections`);

  const body = document.createElement('div');
  body.className = 'eye-lifecycle-body';

  inner.append(header, tabsRow, body);
  panel.appendChild(inner);
  host.appendChild(panel);
  const anim = animateSpringEntrance(inner, { fromY: 16, fromScale: 0.99, durationMs: 340 });

  const makeBtn = (label: string, onClick: () => void, active = false, primary = false): HTMLButtonElement => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = primary ? 'eye-btn eye-btn-primary' : 'eye-btn';
    b.textContent = label;
    b.dataset['active'] = active ? 'true' : 'false';
    b.addEventListener('click', () => {
      triggerHaptic('tap');
      onClick();
    });
    return b;
  };

  const mkStatGrid = (pairs: ReadonlyArray<readonly [string, string, boolean?]>): HTMLElement => {
    const grid = document.createElement('div');
    grid.className = 'eye-telemetry-grid';
    for (const [k, v, accent] of pairs) {
      const cell = document.createElement('div');
      cell.className = 'eye-stat';
      const sk = document.createElement('span');
      sk.className = 'eye-stat-key';
      sk.textContent = k;
      const sv = document.createElement('span');
      sv.className = 'eye-stat-val';
      if (accent) sv.dataset['accent'] = 'true';
      sv.textContent = v;
      cell.append(sk, sv);
      grid.appendChild(cell);
    }
    return grid;
  };

  const renderTabs = (): void => {
    tabsRow.innerHTML = '';
    if (meta.tabs.length <= 1) {
      tabsRow.hidden = true;
      return;
    }
    tabsRow.hidden = false;
    for (const spec of meta.tabs) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'eye-wire-tab';
      btn.textContent = spec.label;
      btn.dataset['active'] = activeTab === spec.id ? 'true' : 'false';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', activeTab === spec.id ? 'true' : 'false');
      btn.addEventListener('click', () => {
        triggerHaptic('tap');
        activeTab = spec.id;
        lastError = null;
        render();
      });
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
    const spine = document.createElement('div');
    spine.className = 'eye-spine-block';

    const lp = session.lastProbe;
    const statusChip = document.createElement('span');
    statusChip.className = 'eye-node-chip';
    statusChip.dataset['probeStatus'] = lp?.status ?? 'unprobed';
    statusChip.textContent = lp ? `STATUS: ${lp.status.toUpperCase()}` : 'STATUS: UNPROBED';

    const urlField = document.createElement('label');
    urlField.className = 'eye-field';
    const urlLbl = document.createElement('span');
    urlLbl.className = 'eye-field-label';
    urlLbl.textContent = BYOM_PROBE_COPY.url_label;
    const urlInput = document.createElement('input');
    urlInput.type = 'url';
    urlInput.className = 'eye-input';
    urlInput.placeholder = 'http://127.0.0.1:8000/v1';
    urlInput.value = session.lastProbe?.base_url ?? 'http://127.0.0.1:8000/v1';
    urlField.append(urlLbl, urlInput);

    const keyField = document.createElement('label');
    keyField.className = 'eye-field';
    const keyLbl = document.createElement('span');
    keyLbl.className = 'eye-field-label';
    keyLbl.textContent = BYOM_PROBE_COPY.key_label;
    const keyInput = document.createElement('input');
    keyInput.type = 'password';
    keyInput.className = 'eye-input';
    keyInput.autocomplete = 'off';
    keyInput.placeholder = 'Memory only, never persisted';
    keyField.append(keyLbl, keyInput);

    const keyNote = document.createElement('p');
    keyNote.className = 'eye-muted';
    keyNote.textContent = BYOM_PROBE_COPY.key_note;

    const probeBtn = makeBtn(
      BYOM_PROBE_COPY.probe_button,
      () => {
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
      },
      false,
      true,
    );

    const tierH = document.createElement('h2');
    tierH.className = 'eye-sub-title';
    tierH.textContent = 'Dual-Projection Provider Tier';
    const tierRow = document.createElement('div');
    tierRow.className = 'eye-row eye-row-left';
    for (const tier of ['strict', 'standard', 'permissive'] as const) {
      tierRow.appendChild(
        makeBtn(
          tier,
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

    spine.append(statusChip, urlField, keyField, keyNote, probeBtn);
    body.append(spine, tierH, tierRow);
    if (lp?.models.length) {
      const modelsPre = document.createElement('pre');
      modelsPre.className = 'eye-log-readout';
      modelsPre.textContent = `REPORTED MODELS\n${lp.models.map((m) => `  ${m}`).join('\n')}`;
      body.appendChild(modelsPre);
    }
    renderFeedback();
  };

  const renderLadderBlindTab = (): void => {
    const note = document.createElement('p');
    note.className = 'eye-muted';
    note.textContent = LADDER_BLIND_COPY.ladder_note;

    const activeTier = session.getActiveTier();
    const ladderRow = document.createElement('div');
    ladderRow.className = 'eye-row eye-row-left';
    for (const spec of session.listLadderTiers()) {
      ladderRow.appendChild(
        makeBtn(
          `${spec.tier} ${spec.label}`,
          () => {
            session.setDifficultyTier(spec.tier);
            lastNotice = `Tier ${spec.tier} (${spec.label}): crystallization=${spec.crystallization.policy}, ripple=${spec.immersion_policy.ripple_radius}.`;
            callbacks.onStateChanged(`Tier ${spec.tier} active.`);
            render();
          },
          spec.tier === activeTier,
        ),
      );
    }

    const blindH = document.createElement('h2');
    blindH.className = 'eye-sub-title';
    blindH.textContent = `${LADDER_BLIND_COPY.blind_heading} // ${session.getBlindSpecRef()}`;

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
        seal.className = 'eye-seal-row';
        seal.dataset['acknowledged'] = step.acknowledged ? 'true' : 'false';
        const title = document.createElement('span');
        title.textContent = `SEAL 0${step.step_index} / 0${audit.total_gates}  ${step.title}`;
        seal.appendChild(title);
        if (step.acknowledged) {
          const chip = document.createElement('span');
          chip.className = 'eye-node-chip';
          chip.dataset['active'] = 'true';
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
    const revH = document.createElement('h2');
    revH.className = 'eye-sub-title';
    revH.textContent = `${LADDER_BLIND_COPY.reveals_heading} (${reveals.unlocked_entries.length}/${reveals.total_rules})`;
    const revLog = document.createElement('pre');
    revLog.className = 'eye-log-readout';
    revLog.textContent =
      reveals.unlocked_entries.length === 0
        ? LADDER_BLIND_COPY.reveals_none_unlocked
        : reveals.unlocked_entries.map((r) => `  ${r.label}: ${r.summary}`).join('\n');

    body.append(note, ladderRow, blindH, blindStatus, gatesWrap, revH, revLog);
    renderFeedback();
  };

  const renderCharactersTab = (): void => {
    const spine = document.createElement('div');
    spine.className = 'eye-spine-block';

    const idIn = document.createElement('input');
    idIn.className = 'eye-input';
    idIn.placeholder = 'character_id (e.g. actor_01)';
    idIn.setAttribute('aria-label', 'Character identifier');
    const nameIn = document.createElement('input');
    nameIn.className = 'eye-input';
    nameIn.placeholder = 'Display name';
    nameIn.setAttribute('aria-label', 'Display name');
    const voiceIn = document.createElement('input');
    voiceIn.className = 'eye-input';
    voiceIn.placeholder = 'Voice notes (zero secrets)';
    voiceIn.setAttribute('aria-label', 'Voice notes');

    const addBtn = makeBtn(
      'Save Character',
      () => {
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
      },
      false,
      true,
    );

    spine.append(idIn, nameIn, voiceIn, addBtn);

    const list = document.createElement('pre');
    list.className = 'eye-log-readout';
    list.textContent =
      session.characterRegistry.characters.length === 0
        ? 'No characters registered.'
        : session.characterRegistry.characters
            .map((c) => `  ${c.character_id}  ${c.name}  active=${session.activeCharacterIds.includes(c.character_id)}`)
            .join('\n');

    body.append(spine, list);
    renderFeedback();
  };

  const renderWorldStateTab = (): void => {
    const ws = session.getWorldStateView();
    const grid = mkStatGrid([
      ['BASE MAP', `${ws.base_map_id} v${ws.base_map_version}`, true],
      ['ENTRIES', String(ws.total_entries)],
      ['HOT / COLD', `${ws.hot_entries} / ${ws.cold_entries}`],
      ['DIVERGENCES', String(ws.divergences.length)],
      ['CRYSTALLIZED', String(ws.crystallizations.length)],
      ['PINNED', String(ws.pinned_entry_ids.length)],
    ]);

    const coldH = document.createElement('h2');
    coldH.className = 'eye-sub-title';
    coldH.textContent = LIFECYCLE_COPY.cold_storage_heading;

    const coldWrap = document.createElement('div');
    coldWrap.className = 'eye-row eye-row-left';
    if (ws.cold_ids.length === 0) {
      const p = document.createElement('p');
      p.className = 'eye-muted';
      p.textContent = 'No dormant entries in cold storage.';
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

    body.append(grid, coldH, coldWrap);
    renderFeedback();
  };

  const renderMemoryTab = (): void => {
    const grid = mkStatGrid([
      ['TURN', String(session.currentTurn), true],
      ['SNAPSHOTS', String(session.snapshots.length)],
      ['ROLLBACKS', String(session.rollbackCount)],
      ['EPISODES CLOSED', String(session.closedEpisodes.length)],
    ]);

    const actions = document.createElement('div');
    actions.className = 'eye-row eye-row-left';
    actions.append(
      makeBtn(
        LIFECYCLE_COPY.hub_bar_save,
        () => {
          callbacks.onSaveSnapshot?.();
          lastNotice = `${LIFECYCLE_COPY.save_exit_line_1} Snapshots: ${session.snapshots.length}.`;
          render();
        },
        false,
        true,
      ),
      makeBtn(LIFECYCLE_COPY.hub_bar_rollback, () => {
        if (session.snapshots.length === 0) return;
        callbacks.onRollbackSnapshot?.();
        lastNotice = `Rolled back to latest snapshot. Turn: ${session.currentTurn}.`;
        render();
      }),
      makeBtn(LIFECYCLE_COPY.hub_bar_close_episode, () => {
        callbacks.onCloseEpisode?.();
        lastNotice = `Closed episodes: ${session.closedEpisodes.length}.`;
        render();
      }),
    );

    const log = document.createElement('pre');
    log.className = 'eye-log-readout';
    log.textContent =
      session.snapshots.length === 0
        ? 'No snapshots recorded.'
        : session.snapshots.map((s) => `  ${s.snapshot_id}  turn=${s.turn}  saved=${s.saved_at}`).join('\n');

    body.append(grid, actions, log);
    renderFeedback();
  };

  const renderSuggestionBoxTab = (): void => {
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

    body.append(note, toggle);
    if (!suggestionBoxOpen) {
      renderFeedback();
      return;
    }

    const spine = document.createElement('div');
    spine.className = 'eye-spine-block';

    const idIn = document.createElement('input');
    idIn.className = 'eye-input';
    idIn.placeholder = 'rule_id (e.g. concise_dialogue)';
    const ruleIn = document.createElement('input');
    ruleIn.className = 'eye-input';
    ruleIn.placeholder = 'Persistent style rule (zero secrets)';
    const addBtn = makeBtn(
      'Save Rule',
      () => {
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
      },
      false,
      true,
    );

    const pacingH = document.createElement('h2');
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
    list.className = 'eye-log-readout';
    list.textContent =
      session.suggestionBox.rules.length === 0
        ? 'No suggestion rules saved.'
        : session.suggestionBox.rules.map((r) => `  ${r.id}: ${r.rule}`).join('\n');

    spine.append(idIn, ruleIn, addBtn, list, pacingH, targetIn, savePacing);
    body.appendChild(spine);
    renderFeedback();
  };

  const renderTimelineTab = (): void => {
    const grid = mkStatGrid([
      ['PROMOTIONS', String(session.promotions.length)],
      ['FORKS', String(session.forks.length)],
      ['EPISODES', String(session.closedEpisodes.length)],
    ]);

    const row = document.createElement('div');
    row.className = 'eye-row eye-row-left';
    row.append(
      makeBtn(
        LIFECYCLE_COPY.aftermath_button,
        () => {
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
        },
        false,
        true,
      ),
      makeBtn(LIFECYCLE_COPY.whatif_button, () => {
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
      }),
    );

    body.append(grid, row);
    renderFeedback();
  };

  const renderSettingsTab = (): void => {
    const rm = options?.getRuntimeMeta?.();
    const grid = mkStatGrid([
      ['RENDERER', rm ? `${rm.rendererMode} (${rm.rendererPref})` : 'auto', true],
      ['TEXT SCALE', `${Math.round((rm?.fontScale ?? session.fontScale) * 100)}%`],
      ['MOTION', rm?.reducedMotion ? 'reduced' : 'active'],
      ['MODE', (rm?.pureHarness ?? session.pureHarness) ? 'pure_harness' : 'workshop'],
      ['WORKBENCH', rm?.workbenchActive ? 'active' : 'off'],
    ]);

    const row = document.createElement('div');
    row.className = 'eye-row eye-row-left';
    row.append(
      makeBtn(
        `${A11Y_COPY.font_scale_label}: ${Math.round((rm?.fontScale ?? session.fontScale) * 100)}%`,
        () => {
          callbacks.onCycleFontScale?.();
          render();
        },
      ),
      makeBtn(
        `${A11Y_COPY.motion_kill_label}: ${rm?.reducedMotion ? 'on' : 'off'}`,
        () => {
          callbacks.onToggleReducedMotion?.();
          render();
        },
        Boolean(rm?.reducedMotion),
      ),
      makeBtn(
        A11Y_COPY.plain_text_toggle,
        () => {
          callbacks.onTogglePlainText?.();
          render();
        },
        rm?.rendererPref === 'plain_text',
      ),
      makeBtn(
        LIFECYCLE_COPY.hub_bar_pure_harness,
        () => {
          callbacks.onTogglePureHarness?.();
          render();
        },
        rm?.pureHarness ?? session.pureHarness,
      ),
      makeBtn(
        'Workbench (0 Tokens)',
        () => {
          callbacks.onToggleWorkbench?.();
          lastNotice = rm?.workbenchActive
            ? 'Workbench fixture cleared.'
            : 'Zero-token workbench fixture active.';
          render();
        },
        Boolean(rm?.workbenchActive),
        true,
      ),
    );

    const note = document.createElement('p');
    note.className = 'eye-muted';
    note.textContent = 'Workbench loads neutral structural entries locally for visual inspection without network calls or tokens.';

    body.append(grid, row, note);
    renderFeedback();
  };

  const renderHardwareTab = (): void => {
    const note = document.createElement('p');
    note.className = 'eye-muted';
    note.textContent = LIFECYCLE_COPY.hardware_honesty;

    const data = session.getHardwarePanelData();
    const rm = options?.getRuntimeMeta?.();
    const grid = mkStatGrid([
      ['RECOMMENDED', data.capabilities.recommended_renderer, true],
      ['WEBGL2 / 2D', `${data.capabilities.webgl2} / ${data.capabilities.canvas2d}`],
      ['MEMORY / CORES', `${data.capabilities.device_memory_gb ?? '?'}GB / ${data.capabilities.hardware_concurrency ?? '?'}`],
      ['VECTOR STORE', rm?.vectorBackend ?? session.storeBundle.vector_backend],
      ['FRAME AVG', rm ? `${rm.avgFrameMs}ms (${rm.framesRendered}f)` : 'pending'],
      ['IDB / OPFS', `${data.capabilities.indexeddb} / ${data.capabilities.opfs}`],
    ]);

    const log = document.createElement('pre');
    log.className = 'eye-log-readout';
    log.textContent = data.recommendations
      .map((r) => `  [${r.lane}] ${r.label} (>=${r.min_memory_gb}GB) compatible=${r.compatible}`)
      .join('\n');

    body.append(note, grid, log);
    renderFeedback();
  };

  const render = (): void => {
    renderTabs();
    body.innerHTML = '';
    if (activeTab === 'probe') renderProbeTab();
    else if (activeTab === 'ladder_blind') renderLadderBlindTab();
    else if (activeTab === 'characters') renderCharactersTab();
    else if (activeTab === 'world_state') renderWorldStateTab();
    else if (activeTab === 'memory') renderMemoryTab();
    else if (activeTab === 'suggestion_box') renderSuggestionBoxTab();
    else if (activeTab === 'timeline') renderTimelineTab();
    else if (activeTab === 'settings') renderSettingsTab();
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
      anim.cancel();
      panel.remove();
    },
  };
}
