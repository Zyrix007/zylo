import {
  DEFAULT_DIFFICULTY_TIER,
  FileSystemPcmStore,
  RULESET_PRESETS,
  TIER_TO_IMMERSION,
  acknowledgeBlindWarningGate,
  buildEpisodeClosePacket,
  commitOverlayEntry,
  createBaseMap,
  createBlindModeConfig,
  createCurrentReport,
  createDualProjection,
  createKernelLiveCounters,
  executeHandoffTrigger,
  executeWorkingNoteTriage,
  getBlindGateAuditView,
  getEffectiveDifficultyTier,
  mergeEffectiveWorldState,
  parseDifficultyTier,
  processCrystallization,
  projectBlindPlayerWorldView,
  recordKernelSignal,
  rehydrateCurrentReportFromPcm,
  replayEffectiveWorldStateAt,
  resolveBlindModeStatus,
  resolveEpisodeSource,
  resolveRulesetManifest,
  sweepExpiredHandoffNotes,
  validateEvent,
  verifyEpisodeClosePacket,
  type BaseMap,
  type BlindExportOptions,
  type BlindGateAuditView,
  type BlindPlayerWorldView,
  type CurrentReport,
  type EffectiveWorldState,
  type EpisodeClosePacket,
  type FileSystemWorldSnapshot,
  type ZyloBlindWarningGate,
  type ZyloDifficultyTier,
  type ZyloEvent,
  type ZyloImmersionName,
  type ZyloRulesetManifest,
} from '../src/index.js';
import { createNodeFsAdapter } from './node-fs.js';

export const HARNESS_PROJECT_ID = 'proj_zylo_cli_demo';
export const HARNESS_TASK_ID = 'task_zylo_cli_demo';
export const HARNESS_SESSION_ID = 'sess_zylo_cli_demo';

export interface DryRunOptions {
  readonly difficultyTier?: ZyloDifficultyTier | ZyloImmersionName;
  readonly blind?: boolean;
  readonly blindTitle?: string;
  readonly blindBlurb?: string;
  readonly blindGates?: number;
}

export interface InspectOptions {
  readonly playerBlindOptIn?: boolean;
  readonly blindTitle?: string;
  readonly blindBlurb?: string;
}

export interface AckGateCliResult {
  readonly ok: true;
  readonly gate_id: string;
  readonly step_index: number;
  readonly total_gates: number;
  readonly acknowledged_count: number;
  readonly unlocked: boolean;
  readonly remaining_gates: number;
  readonly receipt_recorded: true;
}

export interface DryRunHarnessResult {
  readonly ok: true;
  readonly root_dir: string;
  readonly difficulty_tier: ZyloDifficultyTier;
  readonly immersion_name: ZyloImmersionName;
  readonly blind_mode: boolean;
  readonly episode_id: string;
  readonly events_emitted: number;
  readonly all_events_valid: boolean;
  readonly event_stream: readonly ZyloEvent[];
  readonly receipts_count: number;
  readonly save_checkpoint_receipt_id: string;
  readonly model_switch_handoff_id: string;
  readonly strict_projection_leaked_raw: boolean;
  readonly ttl_sweep_expired_count: number;
  readonly episode_close_verified: boolean;
  readonly rollback_receipt_id: string;
  readonly rollback_divergence_count: number;
  readonly cold_restart_state_matches: boolean;
  readonly final_effective_state: EffectiveWorldState;
  readonly blind_player_view?: BlindPlayerWorldView;
}

export interface InspectResult {
  readonly root_dir: string;
  readonly manifest_stage: string | null;
  readonly difficulty_tier: ZyloDifficultyTier;
  readonly immersion_name: ZyloImmersionName;
  readonly blind_mode: boolean;
  readonly base_map_id: string | null;
  readonly decision_count: number;
  readonly active_memory_count: number;
  readonly episode_count: number;
  readonly receipt_count: number;
  readonly effective_state: EffectiveWorldState | null;
}

export interface RollbackResult {
  readonly root_dir: string;
  readonly selector_used: string;
  readonly receipt_id: string | null;
  readonly effective_state: EffectiveWorldState;
}

function buildSampleWarningGates(count: number): readonly ZyloBlindWarningGate[] {
  const templates: readonly { title: string; warning: string; ack: string }[] = [
    {
      title: 'Spoiler Warning',
      warning: 'Lifting Blind Mode reveals hidden story canon intended to be discovered through play.',
      ack: 'I understand spoilers will be visible',
    },
    {
      title: 'Irreversible Discovery',
      warning: 'Knowing the full Base Map upfront may reduce surprise and immersion in this session.',
      ack: 'I accept reduced surprise',
    },
    {
      title: 'Creator Soft Lock',
      warning: 'Final confirmation: unlock creator canon view and unredacted snapshot exports.',
      ack: 'Confirm final unlock',
    },
    {
      title: 'Timeline Details Ahead',
      warning: 'Unredacted views include future plot events and canonical endings.',
      ack: 'Proceed to plot details',
    },
    {
      title: 'Audit Records Ahead',
      warning: 'Creator exports also include receipts and decision lineage records.',
      ack: 'Proceed to audit records',
    },
    {
      title: 'Final Unlock Confirmation',
      warning: 'All creator warnings complete. Confirm to lift the Blind Mode soft lock.',
      ack: 'Lift Blind Mode now',
    },
  ];
  const out: ZyloBlindWarningGate[] = [];
  for (let i = 0; i < count; i++) {
    const t = templates[i]!;
    out.push({
      gate_id: `gate_${i + 1}`,
      step_index: i + 1,
      title: t.title,
      warning: t.warning,
      acknowledge_label: t.ack,
    });
  }
  return out;
}

function makeDemoManifest(options?: DryRunOptions): ZyloRulesetManifest {
  const tier = options?.difficultyTier
    ? parseDifficultyTier(options.difficultyTier)
    : DEFAULT_DIFFICULTY_TIER;
  const warningGates =
    options?.blindGates !== undefined ? buildSampleWarningGates(options.blindGates) : undefined;
  const blindConfig = options?.blind
    ? createBlindModeConfig({
        enabled: true,
        ...(options.blindTitle !== undefined ? { title: options.blindTitle } : { title: 'Untitled Evening' }),
        ...(options.blindBlurb !== undefined
          ? { blurb: options.blindBlurb }
          : { blurb: 'An evening begins with keys in hand. Discover the truth through play.' }),
        allow_player_opt_in: true,
        persist_on_export: true,
        ...(warningGates !== undefined ? { warning_gates: warningGates } : {}),
      })
    : null;
  return resolveRulesetManifest(RULESET_PRESETS.immersive_world, {
    id: 'manifest_cli_dry_run',
    name: 'Zylo CLI Dry-Run Ruleset',
    difficulty_tier: tier,
    handoff_note_ttl_turns: 4,
    gravity: 'deep_immersive',
    blind_mode: blindConfig,
  });
}

function makeDemoBaseMap(): BaseMap {
  return createBaseMap({
    schema_version: '1.0.0',
    base_map_id: 'bmap_cli_demo_v1',
    project_id: HARNESS_PROJECT_ID,
    version: 1,
    title: 'Keys Still in Hand (Dry-Run)',
    created_at: '2026-12-25T14:00:00.000Z',
    nodes: {
      node_anya: {
        node_id: 'node_anya',
        kind: 'character',
        target_path: 'characters.anya',
        title: 'Anya',
        structural: true,
        data: { location: 'apartment_doorway', mood: 'calm' },
      },
      node_declan: {
        node_id: 'node_declan',
        kind: 'character',
        target_path: 'characters.declan',
        title: 'Declan',
        structural: true,
        data: { location: 'apartment_couch' },
      },
      node_opening: {
        node_id: 'node_opening',
        kind: 'event',
        target_path: 'events.anniversary_opening',
        title: 'Anniversary Confrontation',
        structural: true,
        data: { outcome: 'unresolved' },
      },
    },
  });
}

/**
 * Executes the complete headless `ac_6` button-driven lifecycle strictly against
 * a local `FileSystemPcmStore` directory (zero cloud, zero web viewer):
 *   1. Init portable folder layout (`manifest.json`, `base_map.json`, etc.)
 *   2. 3-tier episode sourcing (`ac_4`)
 *   3. Divergences + Crystallization (`ac_3`)
 *   4. Save button (manual `micro_checkpoint` + receipt)
 *   5. Model Switch button (`ac_5` handoff + strict dual-projection check)
 *   6. Turn TTL sweep (`ac_5`)
 *   7. Episode Close button (`ac_4` Boundary Analysis + SHA-256 + `ac_5` triage)
 *   8. Cold-restart rehydration & Rollback via receipt (`ac_3` / `ac_6`)
 */
export async function runDryRunScenario(
  rootDir: string,
  options?: DryRunOptions,
): Promise<DryRunHarnessResult> {
  const rawSensitiveToken = 'DRYRUN_LOCAL_EXPLICIT_MARKER_001';
  const events: ZyloEvent[] = [];
  let seq = 1;

  const store = new FileSystemPcmStore({
    fs: createNodeFsAdapter(rootDir),
    now: (() => {
      let tick = 0;
      return () => {
        const ms = Date.UTC(2026, 11, 25, 14, 0, 0) + tick * 1000;
        tick += 1;
        return new Date(ms).toISOString();
      };
    })(),
  });

  await store.initLayout();
  const manifest = makeDemoManifest(options);
  const effectiveTier = getEffectiveDifficultyTier(manifest);
  const blindStatus = resolveBlindModeStatus(manifest);
  const baseMap = makeDemoBaseMap();
  await store.writeManifest(manifest);
  await store.writeBaseMap(baseMap);

  const ep = resolveEpisodeSource({
    episode_number: 1,
    user_candidates: [
      {
        blueprint_id: 'bp_cli_1',
        episode_id: 'ep_cli_1',
        title: 'Keys Still in Hand',
        source_tier: 'user',
        summary: 'Opening confrontation turned unexpected evening drive.',
        soft_beats: ['Stay calm', 'Invite Reva'],
        hook_facts: ['Pre-paid 7:30 PM Italian reservation'],
        target_scene_ids: ['scene_apt', 'scene_marens'],
        linked_base_map_node_ids: ['node_anya', 'node_opening'],
      },
    ],
  }).blueprint;

  let report: CurrentReport = createCurrentReport(baseMap);
  let counters = createKernelLiveCounters({
    episode_id: ep.episode_id,
    active_scene_id: 'scene_apt',
    turn_start: 1,
  });

  // Divergence 1 (Turn 1) -> capture this receipt for Rollback via Receipt proof!
  const ov1 = await commitOverlayEntry({
    pcmStore: store,
    baseMap,
    report,
    task_id: HARNESS_TASK_ID,
    session_id: HARNESS_SESSION_ID,
    event_id: `evt_cli_${seq}`,
    sequence: seq++,
    entry: {
      entry_id: 'ov_opening_calm',
      canonical_key: 'events.anniversary_opening.outcome',
      entry_kind: 'override',
      category: 'structural',
      link: { kind: 'base_map_node', node_id: 'node_opening' },
      target_path: 'events.anniversary_opening.outcome',
      operation: 'set',
      previous_value: 'unresolved',
      new_value: 'anya_invites_reva',
      canon_basis: 'player_divergence',
      epistemic_status: 'confirmed_fact',
      relevance_reason: 'Player chose calm pivot instead of argument',
      episode_id: ep.episode_id,
      turn: 1,
      timestamp: '2026-12-25T14:00:05.000Z',
    },
  });
  report = ov1.report;
  events.push(ov1.world_delta_event);
  const rollbackReceiptId = ov1.receipt.id;

  // Divergence 2 (Turn 2)
  const ov2 = await commitOverlayEntry({
    pcmStore: store,
    baseMap,
    report,
    task_id: HARNESS_TASK_ID,
    session_id: HARNESS_SESSION_ID,
    event_id: `evt_cli_${seq}`,
    sequence: seq++,
    entry: {
      entry_id: 'ov_anya_marens',
      canonical_key: 'characters.anya.location',
      entry_kind: 'override',
      category: 'structural',
      link: { kind: 'base_map_node', node_id: 'node_anya' },
      target_path: 'characters.anya.location',
      operation: 'set',
      previous_value: 'apartment_doorway',
      new_value: 'marens_boutique_ninth',
      canon_basis: 'player_divergence',
      epistemic_status: 'confirmed_fact',
      relevance_reason: 'Moved to boutique before dinner',
      episode_id: ep.episode_id,
      turn: 2,
      timestamp: '2026-12-25T14:00:10.000Z',
    },
  });
  report = ov2.report;
  events.push(ov2.world_delta_event);

  // Crystallization (Turn 2)
  const crys = await processCrystallization({
    pcmStore: store,
    baseMap,
    currentReport: report,
    manifest,
    task_id: HARNESS_TASK_ID,
    event_id: `evt_cli_${seq}`,
    candidate: {
      candidate_id: 'cr_reservation_730',
      canonical_key: 'world_facts.reservation',
      category: 'prop',
      link: { kind: 'world_gap', gap_key: 'gap_reservation' },
      target_path: 'world_facts.reservation',
      operation: 'set',
      new_value: { time: '19:30', prepaid: true, lead_time: '3 months' },
      epistemic_status: 'confirmed_fact',
      relevance_reason: 'High-energy anchor detail',
      relevance_score: 0.9,
      user_energy_score: 0.95,
      mention_count: 2,
      session_id: HARNESS_SESSION_ID,
      episode_id: ep.episode_id,
      sequence: seq++,
      turn: 2,
      timestamp: '2026-12-25T14:00:15.000Z',
    },
  });
  report = crys.report;
  if (crys.world_delta_event) events.push(crys.world_delta_event);

  counters = recordKernelSignal(counters, { kind: 'turn_completed', turn: 2 });
  counters = recordKernelSignal(counters, { kind: 'entity_mention', entity_id: 'node_opening', energy_delta: 3 });

  // Button 1: SAVE (manual handoff + non-silent micro_checkpoint)
  const saveRes = await executeHandoffTrigger({
    pcmStore: store,
    manifest,
    trigger: { manual: true },
    handoff_id: 'hf_cli_save_1',
    project_id: HARNESS_PROJECT_ID,
    task_id: HARNESS_TASK_ID,
    episode_id: ep.episode_id,
    current_turn: 2,
    active_scene_id: 'scene_marens',
    active_mood: 'fleeting_spark',
    subtext_summary: 'Manual save bookmark (fleeting mood expires by turn 6)',
    canonical_key: 'mood.fleeting_spark',
    target_path: 'world_moods.fleeting_spark',
    category: 'flavor',
    timestamp: '2026-12-25T14:00:20.000Z',
    checkpoint: {
      session_id: HARNESS_SESSION_ID,
      event_id: `evt_cli_${seq}`,
      checkpoint_id: 'ckpt_cli_save_1',
      sequence: seq++,
      turn_start: 1,
      summary: 'Manual Save checkpoint',
      crystallized_fact_refs: ['cr_reservation_730'],
    },
  });
  if (saveRes.micro_checkpoint_event) events.push(saveRes.micro_checkpoint_event);

  // Button 2: MODEL SWITCH (permissive -> strict with dual projection)
  const switchRes = await executeHandoffTrigger({
    pcmStore: store,
    manifest,
    trigger: {
      model_switch: {
        from_model_id: 'local-permissive-writer',
        to_model_id: 'strict-frontier-archivist',
      },
    },
    handoff_id: 'hf_cli_switch_1',
    project_id: HARNESS_PROJECT_ID,
    task_id: HARNESS_TASK_ID,
    episode_id: ep.episode_id,
    current_turn: 4,
    active_scene_id: 'scene_marens',
    active_mood: 'trusting',
    subtext_summary: 'Shared honest boundary conversation before dinner.',
    dual_projection: createDualProjection({
      full_detail: rawSensitiveToken,
      clinical_summary: 'Mutual trust increased; calm aftermath; boundaries respected.',
      sensitive: true,
    }),
    canonical_key: 'traits.anya_trust_shift',
    target_path: 'world_traits.anya_trust_shift',
    category: 'personal',
    epistemic_status: 'model_claim',
    repeat_count: 2,
    target_provider_tier: 'strict',
    timestamp: '2026-12-25T14:00:25.000Z',
    checkpoint: {
      session_id: HARNESS_SESSION_ID,
      event_id: `evt_cli_${seq}`,
      checkpoint_id: 'ckpt_cli_switch_1',
      sequence: seq++,
      turn_start: 2,
      summary: 'Silent Model Switch handoff',
      crystallized_fact_refs: ['cr_reservation_730'],
    },
  });
  if (switchRes.micro_checkpoint_event) events.push(switchRes.micro_checkpoint_event);
  const strictLeaked = JSON.stringify(switchRes.projected_note).includes(rawSensitiveToken);

  counters = recordKernelSignal(counters, { kind: 'turn_completed', turn: 6 });
  counters = recordKernelSignal(counters, { kind: 'model_switch', count: 1 });

  // Button 3: EPISODE CLOSE (Boundary Analysis + SHA-256 packet + working_note triage + TTL sweep)
  const closePacket: EpisodeClosePacket = buildEpisodeClosePacket({
    manifest,
    baseMap,
    currentReport: report,
    counters,
    episode_blueprint: ep,
    session_id: HARNESS_SESSION_ID,
    event_id: `evt_cli_${seq}`,
    sequence: seq++,
    timestamp: '2026-12-25T14:00:30.000Z',
    summary: 'Episode 1 dry-run closed cleanly.',
    artifact_id: 'art_cli_ep_1',
    receipt_id: saveRes.receipt?.id ?? 'rcpt_fallback',
    working_notes: [
      {
        note_id: saveRes.stored!.memory_id,
        canonical_key: 'mood.fleeting_spark',
        target_path: 'world_moods.fleeting_spark',
        created_turn: 2,
        ttl_turns: 4,
        repeat_count: 1,
        category: 'flavor',
        summary: 'Fleeting save note',
      },
      {
        note_id: switchRes.stored!.memory_id,
        canonical_key: 'traits.anya_trust_shift',
        target_path: 'world_traits.anya_trust_shift',
        created_turn: 4,
        ttl_turns: 4,
        repeat_count: 2,
        category: 'personal',
        summary: 'Repeated trust shift',
      },
    ],
  });
  const closeVerified = verifyEpisodeClosePacket(closePacket);
  await store.writeEpisodePacket(closePacket);
  events.push(closePacket.episode_closed_event);

  if (closePacket.analyzers.working_note_triage) {
    const triageRes = await executeWorkingNoteTriage({
      triage: closePacket.analyzers.working_note_triage,
      pcmStore: store,
      baseMap,
      currentReport: report,
      manifest,
      task_id: HARNESS_TASK_ID,
      session_id: HARNESS_SESSION_ID,
      episode_id: ep.episode_id,
      current_turn: 6,
      timestamp: '2026-12-25T14:00:35.000Z',
      starting_sequence: seq,
      event_id_prefix: 'evt_cli_triage',
    });
    report = triageRes.report;
    events.push(...triageRes.world_delta_events);
  }

  const sweepRes = await sweepExpiredHandoffNotes({
    pcmStore: store,
    project_id: HARNESS_PROJECT_ID,
    task_id: HARNESS_TASK_ID,
    current_turn: 6,
  });

  // Cold restart proof: spin up a brand-new FileSystemPcmStore instance over the same folder!
  const coldStore = new FileSystemPcmStore({ fs: createNodeFsAdapter(rootDir) });
  const coldBase = await coldStore.readBaseMap();
  if (!coldBase) throw new Error('Cold restart failed to read base_map.json');
  const coldReport = await rehydrateCurrentReportFromPcm({
    pcmStore: coldStore,
    baseMap: coldBase,
    task_id: HARNESS_TASK_ID,
  });
  const liveState = mergeEffectiveWorldState(baseMap, report);
  const coldState = mergeEffectiveWorldState(coldBase, coldReport);
  const coldMatches = JSON.stringify(liveState) === JSON.stringify(coldState);

  // Rollback via receipt proof!
  const rolledBack = await rollbackByReceipt(rootDir, rollbackReceiptId);

  const allEventsValid = events.every((ev) => validateEvent(ev).ok);
  const receipts = await coldStore.getReceipts();
  const blindPlayerView = blindStatus.active
    ? projectBlindPlayerWorldView({
        manifest,
        baseMap: coldBase,
        currentReport: coldReport,
        effectiveState: coldState,
        receipts,
        lockPresent: false,
      })
    : undefined;

  return {
    ok: true,
    root_dir: rootDir,
    difficulty_tier: effectiveTier,
    immersion_name: TIER_TO_IMMERSION[effectiveTier],
    blind_mode: blindStatus.active,
    episode_id: ep.episode_id,
    events_emitted: events.length,
    all_events_valid: allEventsValid,
    event_stream: events,
    receipts_count: receipts.length,
    save_checkpoint_receipt_id: saveRes.receipt!.id,
    model_switch_handoff_id: switchRes.stored!.note.handoff_id,
    strict_projection_leaked_raw: strictLeaked,
    ttl_sweep_expired_count: sweepRes.expired_memory_ids.length,
    episode_close_verified: closeVerified,
    rollback_receipt_id: rollbackReceiptId,
    rollback_divergence_count: rolledBack.effective_state.divergence_count,
    cold_restart_state_matches: coldMatches,
    final_effective_state: coldState,
    ...(blindPlayerView !== undefined ? { blind_player_view: blindPlayerView } : {}),
  };
}

export async function inspectWorldDir(rootDir: string): Promise<InspectResult> {
  const store = new FileSystemPcmStore({ fs: createNodeFsAdapter(rootDir) });
  const pageSize = 100;
  const maxPages = 100;

  const [manifest, baseMap, episodes, receipts] = await Promise.all([
    store.readManifest(),
    store.readBaseMap(),
    store.readAllEpisodePackets(),
    store.getReceipts(),
  ]);

  let decisionCount = 0;
  for (let page = 0; page < maxPages; page++) {
    const batch = await store.listDecisions({
      task_id: HARNESS_TASK_ID,
      limit: pageSize,
      offset: page * pageSize,
    });
    decisionCount += batch.length;
    if (batch.length < pageSize) break;
  }

  let activeMemoryCount = 0;
  for (let page = 0; page < maxPages; page++) {
    const batch = await store.searchMemories({
      limit: pageSize,
      offset: page * pageSize,
    });
    activeMemoryCount += batch.length;
    if (batch.length < pageSize) break;
  }

  let effectiveState: EffectiveWorldState | null = null;
  if (baseMap) {
    const report = await rehydrateCurrentReportFromPcm({
      pcmStore: store,
      baseMap,
      task_id: HARNESS_TASK_ID,
    });
    effectiveState = mergeEffectiveWorldState(baseMap, report);
  }

  const effectiveTier = manifest ? getEffectiveDifficultyTier(manifest) : DEFAULT_DIFFICULTY_TIER;
  const blindStatus = resolveBlindModeStatus(manifest);

  return {
    root_dir: rootDir,
    manifest_stage: manifest?.stage ?? null,
    difficulty_tier: effectiveTier,
    immersion_name: TIER_TO_IMMERSION[effectiveTier],
    blind_mode: blindStatus.active,
    base_map_id: baseMap?.base_map_id ?? null,
    decision_count: decisionCount,
    active_memory_count: activeMemoryCount,
    episode_count: episodes.length,
    receipt_count: receipts.length,
    effective_state: effectiveState,
  };
}

/**
 * CLI-facing inspect helper enforcing Blind Mode (`oq_2`, `oq_3`):
 * returns strictly `BlindPlayerWorldView` (hiding canon, counts, IDs, receipts,
 * and lock metadata) when Blind Mode is enabled by creator or player opt-in.
 */
export async function inspectWorldDirForCli(
  rootDir: string,
  options?: InspectOptions,
): Promise<InspectResult | BlindPlayerWorldView> {
  const store = new FileSystemPcmStore({ fs: createNodeFsAdapter(rootDir) });
  const manifest = await store.readManifest();
  const blindOpts =
    options?.playerBlindOptIn !== undefined ? { playerOptIn: options.playerBlindOptIn } : undefined;
  const blindStatus = resolveBlindModeStatus(manifest, blindOpts);
  if (blindStatus.opt_in_blocked) {
    throw new Error(
      'Player blind-mode opt-in is disabled by creator manifest (allow_player_opt_in: false)',
    );
  }
  if (blindStatus.active) {
    const gateProgress = await store.readBlindGateProgress();
    return projectBlindPlayerWorldView({
      manifest,
      ...(blindOpts ?? {}),
      gateProgress,
      ...(options?.blindTitle !== undefined ? { overrideTitle: options.blindTitle } : {}),
      ...(options?.blindBlurb !== undefined ? { overrideBlurb: options.blindBlurb } : {}),
    });
  }
  return inspectWorldDir(rootDir);
}

/**
 * Layer 2 (Gates): acknowledges the next sequential warning gate in order,
 * persisting a PCM decision + receipt. Omits receipt IDs from the player reply.
 */
export async function acknowledgeBlindGateCli(
  rootDir: string,
  gateId: string,
  stepIndex: number,
): Promise<AckGateCliResult> {
  const store = new FileSystemPcmStore({ fs: createNodeFsAdapter(rootDir) });
  const manifest = await store.readManifest();
  if (!manifest) throw new Error('manifest.json not found in world directory');
  const progress = await store.readBlindGateProgress();
  const baseMap = await store.readBaseMap();
  const ackRes = await acknowledgeBlindWarningGate({
    pcmStore: store,
    manifest,
    progress,
    gate_id: gateId,
    step_index: stepIndex,
    project_id: baseMap?.project_id ?? HARNESS_PROJECT_ID,
    task_id: HARNESS_TASK_ID,
    state_version_observed: baseMap?.version ?? 1,
  });
  return {
    ok: true,
    gate_id: gateId,
    step_index: stepIndex,
    total_gates: ackRes.progress.total_gates,
    acknowledged_count: ackRes.progress.acknowledged_gate_ids.length,
    unlocked: ackRes.unlocked,
    remaining_gates: ackRes.remaining_gates,
    receipt_recorded: true,
  };
}

/**
 * Audit-only view showing Layer 2 warning-gate status and receipt IDs.
 */
export async function getBlindGateAuditCli(rootDir: string): Promise<BlindGateAuditView> {
  const store = new FileSystemPcmStore({ fs: createNodeFsAdapter(rootDir) });
  const [manifest, progress] = await Promise.all([
    store.readManifest(),
    store.readBlindGateProgress(),
  ]);
  return getBlindGateAuditView(manifest, progress);
}

export async function rollbackByReceipt(
  rootDir: string,
  receiptId: string,
): Promise<RollbackResult> {
  const store = new FileSystemPcmStore({ fs: createNodeFsAdapter(rootDir) });
  const baseMap = await store.readBaseMap();
  if (!baseMap) throw new Error('base_map.json not found in world directory');
  const receipt = await store.readReceiptById(receiptId);
  if (!receipt) throw new Error(`Receipt "${receiptId}" not found in receipts.jsonl`);
  const taskId = receipt.task_id ?? HARNESS_TASK_ID;
  const report = await rehydrateCurrentReportFromPcm({ pcmStore: store, baseMap, task_id: taskId });

  const stateKeys = Object.keys(receipt.state_versions);
  const decisionKey = stateKeys.find((k) => k.startsWith('decision:'));
  const memoryKey = stateKeys.find((k) => k.startsWith('memory:'));

  if (decisionKey) {
    const decisionId = decisionKey.slice('decision:'.length);
    const match = report.entries.find((e) => e.decision_id === decisionId);
    if (!match) throw new Error(`Decision "${decisionId}" referenced by receipt "${receiptId}" not found in overlay`);
    return {
      root_dir: rootDir,
      selector_used: `upToEntryId:${match.entry_id}`,
      receipt_id: receiptId,
      effective_state: replayEffectiveWorldStateAt(baseMap, report, { upToEntryId: match.entry_id }),
    };
  }
  if (memoryKey) {
    const memoryId = memoryKey.slice('memory:'.length);
    const match = report.entries.find((e) => e.memory_id === memoryId);
    if (!match) throw new Error(`Memory "${memoryId}" referenced by receipt "${receiptId}" not found in overlay`);
    return {
      root_dir: rootDir,
      selector_used: `upToEntryId:${match.entry_id}`,
      receipt_id: receiptId,
      effective_state: replayEffectiveWorldStateAt(baseMap, report, { upToEntryId: match.entry_id }),
    };
  }

  // Fallback for receipts without an overlay entity key: pure Base Map state.
  return {
    root_dir: rootDir,
    selector_used: 'upToIndex:-1',
    receipt_id: receiptId,
    effective_state: replayEffectiveWorldStateAt(baseMap, report, { upToIndex: -1 }),
  };
}

export async function rollbackByIndex(rootDir: string, upToIndex: number): Promise<RollbackResult> {
  const store = new FileSystemPcmStore({ fs: createNodeFsAdapter(rootDir) });
  const baseMap = await store.readBaseMap();
  if (!baseMap) throw new Error('base_map.json not found in world directory');
  const report = await rehydrateCurrentReportFromPcm({
    pcmStore: store,
    baseMap,
    task_id: HARNESS_TASK_ID,
  });
  return {
    root_dir: rootDir,
    selector_used: `upToIndex:${upToIndex}`,
    receipt_id: null,
    effective_state: replayEffectiveWorldStateAt(baseMap, report, { upToIndex }),
  };
}

export async function exportWorldSnapshot(
  rootDir: string,
  options?: BlindExportOptions,
): Promise<FileSystemWorldSnapshot> {
  const store = new FileSystemPcmStore({ fs: createNodeFsAdapter(rootDir) });
  const gateProgress =
    options?.gateProgress ??
    (options?.creatorUnlock === true ? await store.readBlindGateProgress() : undefined);
  return store.exportSnapshot({
    ...(options ?? {}),
    ...(gateProgress !== undefined ? { gateProgress } : {}),
  });
}
