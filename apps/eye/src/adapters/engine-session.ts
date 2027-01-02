/**
 * Engine-authoritative Lane B session controller (B2 compliant).
 *
 * Every state transition delegates strictly to frozen `zylo-core` and `zylo-bridge` APIs:
 * - Ladder: `resolveRulesetManifestForTier`, `getDifficultyTierSpec`, `getEffectiveDifficultyTier`
 * - Blind Mode: `isBlindModeActive`, `createBlindGateProgress`, `acknowledgeBlindWarningGate`,
 *   `verifyBlindGateProgress`, `getBlindGateAuditView`, `evaluateBlindReveals`, `projectBlindPlayerWorldView`
 * - World State & Cold Storage: `mergeEffectiveWorldState`, `getActiveDivergences`,
 *   `getActiveCrystallizations`, `getLineageDiffs`, `evaluateSalienceTiering`, `filterHotCurrentReport`
 * - Lifecycle: `promoteToBaseMap`, `forkWhatIfTimeline`, `buildEpisodeClosePacket`, `verifyEpisodeClosePacket`
 * - Orchestration: `validateCharacterProfileRegistry`, `validateSuggestionBoxConfig`,
 *   `validateHabit7Pacing`, `filterVectorHitsByProviderTier`, `composeTurnSystemContext`, `runBridgeTurn`
 * - Zero `node:` imports. Zero invented canon/gate/projection semantics.
 */
import {
  DEFAULT_DIFFICULTY_TIER,
  ZYLO_DIFFICULTY_TIERS,
  acknowledgeBlindWarningGate,
  buildEpisodeClosePacket,
  createBaseMap,
  createBlindGateProgress,
  createCurrentReport,
  createKernelLiveCounters,
  evaluateBlindReveals,
  evaluateSalienceTiering,
  filterHotCurrentReport,
  forkWhatIfTimeline,
  getActiveCrystallizations,
  getActiveDivergences,
  getBlindGateAuditView,
  getDifficultyTierSpec,
  getEffectiveDifficultyTier,
  getLineageDiffs,
  isBlindModeActive,
  mergeEffectiveWorldState,
  parseDifficultyTier,
  projectBlindPlayerWorldView,
  projectCurrentReportForProvider,
  promoteToBaseMap,
  resolveRulesetManifest,
  resolveRulesetManifestForTier,
  validateCurrentReport,
  verifyBlindGateProgress,
  verifyEpisodeClosePacket,
  type BaseMap,
  type BaseMapPromotionResult,
  type BlindGateAuditView,
  type BlindGateProgress,
  type BlindPlayerWorldView,
  type BlindRevealEvaluationResult,
  type CurrentReport,
  type EpisodeClosePacket,
  type FsAdapter,
  type WhatIfForkResult,
  type ZyloDifficultyTier,
  type ZyloDifficultyTierSpec,
  type ZyloRulesetManifest,
} from 'zylo-core';
import {
  buildDefaultHabit7Pacing,
  buildDefaultProfile,
  composeTurnSystemContext,
  filterVectorHitsByProviderTier,
  runBridgeTurn,
  validateCharacterProfileRegistry,
  validateHabit7Pacing,
  validateSuggestionBoxConfig,
  type BridgeTurnResult,
  type CharacterProfile,
  type CharacterProfileRegistry,
  type FetchLike,
  type Habit7PacingConfig,
  type ProviderContentTier,
  type SuggestionBoxConfig,
  type SuggestionBoxRule,
} from 'zylo-bridge';
import { probeEyeHardware, type EyeHardwareCapabilities } from './hardware.js';
import { probeByomEndpoint, type ByomProbeResult } from './byom-probe.js';
import {
  StreamingThinkStripper,
  streamRuntimeTurn,
  type SseRuntimeProfileId,
  type StreamStateEvent,
  type StreamTurnResult,
} from './sse-client.js';
import { BLIND_MODE_SPEC_REF, createEyeStoreBundle, type EyeStoreBundle } from './store.js';
import { importCleanRoomPayload, type SimpleImportedWorld } from './saf-import.js';
import type {
  NativeBridge,
  SafPickResult,
  WikiCadenceHint,
  WikiFetchResult,
} from '../native/bridge.js';
import type { PcmStore } from 'zylo-core';

export type EyeFontScale = 1 | 1.15 | 1.3;
export type EyeSurfaceId = 'onboarding' | 'hub' | 'play' | 'lifecycle';
export type EyeOnboardingTrack = 'clinical' | 'guided';

export interface EyeModelProfile {
  readonly id: string;
  readonly label: string;
  readonly baseUrl: string;
  readonly model: string;
  readonly runtime: SseRuntimeProfileId;
  readonly providerTier: ProviderContentTier;
  readonly vaultKeyRef?: string;
  readonly litertVersion?: string;
  readonly thinkingEnabled?: boolean;
}

export interface ModelSwapResult {
  readonly ok: boolean;
  readonly rolledBack: boolean;
  readonly requiresSessionRecreate: boolean;
  readonly activeProfileId: string | null;
  readonly message: string;
  readonly probe?: ByomProbeResult;
}

export interface WikiBindingState {
  readonly apiUrl: string;
  readonly label: string;
  readonly priority: 'primary' | 'fallback';
  readonly cadence: WikiCadenceHint;
  readonly lastFetchedTurn: number | null;
  readonly fetchedTitles: readonly string[];
}

export interface EyeSnapshotRecord {
  readonly snapshot_id: string;
  readonly saved_at: string;
  readonly turn: number;
  readonly base_map: BaseMap;
  readonly current_report: CurrentReport;
  readonly manifest: ZyloRulesetManifest;
  readonly blind_gate_progress: BlindGateProgress;
  readonly unlocked_reveal_ids: readonly string[];
}

export interface DualProjectionSummary {
  readonly provider_tier: ProviderContentTier;
  readonly withheld_count: number;
  readonly clinical_count: number;
  readonly projected_report_entries: number;
}

export interface EyeHardwareRecommendation {
  readonly label: string;
  readonly lane: 'permissive' | 'standard';
  readonly min_memory_gb: number;
  readonly compatible: boolean;
  readonly note: string;
}

export interface EyeHardwarePanelData {
  readonly capabilities: EyeHardwareCapabilities;
  readonly estimate_only: boolean;
  readonly recommendations: readonly EyeHardwareRecommendation[];
}

export interface EyeWorldStateView {
  readonly base_map_id: string;
  readonly base_map_version: number;
  readonly total_entries: number;
  readonly hot_entries: number;
  readonly cold_entries: number;
  readonly divergences: readonly unknown[];
  readonly crystallizations: readonly unknown[];
  readonly lineage_diffs: readonly unknown[];
  readonly cold_ids: readonly string[];
  readonly pinned_entry_ids: readonly string[];
}

export interface EyeSessionInitOptions {
  readonly projectId?: string;
  readonly taskId?: string;
  readonly manifest?: ZyloRulesetManifest;
  readonly baseMap?: BaseMap;
  readonly currentReport?: CurrentReport;
  readonly pcm?: PcmStore;
  readonly nativeBridge?: NativeBridge;
  readonly preferredVectorBackend?: 'indexeddb' | 'opfs' | 'memory';
  readonly pureHarness?: boolean;
  readonly fontScale?: EyeFontScale;
  readonly providerTier?: ProviderContentTier;
}

function createDefaultEmptyBaseMap(projectId: string): BaseMap {
  return createBaseMap({
    schema_version: '1.0.0',
    base_map_id: 'bmap_empty_harness',
    project_id: projectId,
    version: 1,
    title: 'Empty Ledger',
    created_at: '2026-12-30T00:00:00.000Z',
    nodes: {},
  });
}

function createInMemoryFsAdapter(files: Map<string, string>): FsAdapter {
  return {
    async readFileUtf8(relPath: string): Promise<string | null> {
      return files.get(relPath) ?? null;
    },
    async writeFileAtomicUtf8(relPath: string, content: string): Promise<void> {
      files.set(relPath, content);
    },
    async appendFileUtf8(relPath: string, content: string): Promise<void> {
      files.set(relPath, `${files.get(relPath) ?? ''}${content}`);
    },
    async createFileExclusiveUtf8(relPath: string, content: string): Promise<void> {
      if (files.has(relPath)) {
        const err = new Error(`File already exists: ${relPath}`) as Error & { code: string };
        err.code = 'EEXIST';
        throw err;
      }
      files.set(relPath, content);
    },
    async deleteFile(relPath: string): Promise<boolean> {
      return files.delete(relPath);
    },
    async listFiles(): Promise<string[]> {
      return [...files.keys()].sort();
    },
    async ensureDir(): Promise<void> {
      // No-op in memory.
    },
  };
}

export class EyeSession {
  readonly projectId: string;
  readonly taskId: string;
  readonly storeBundle: EyeStoreBundle;
  readonly nativeBridge: NativeBridge | null;

  manifest: ZyloRulesetManifest;
  baseMap: BaseMap;
  currentReport: CurrentReport;
  blindGateProgress: BlindGateProgress;
  unlockedRevealIds: string[] = [];
  milestones: string[] = [];
  currentTurn = 0;

  characterRegistry: CharacterProfileRegistry = validateCharacterProfileRegistry({ characters: [] });
  activeCharacterIds: string[] = [];
  suggestionBox: SuggestionBoxConfig = validateSuggestionBoxConfig({ rules: [] });
  habit7Pacing: Habit7PacingConfig = buildDefaultHabit7Pacing();
  providerTier: ProviderContentTier;
  pureHarness: boolean;
  fontScale: EyeFontScale;
  pinnedEntryIds: string[] = [];
  lastProbe: ByomProbeResult | null = null;
  lastDryRun: BridgeTurnResult | null = null;
  lastStreamState: StreamStateEvent | null = null;
  activeEndpointKey: string | null = null;
  activeVaultKeyRef: string | null = null;
  selectedModelId: string | null = null;
  localEngineBackend: 'gpu' | 'cpu' = 'gpu';
  localEngineThinking = false;
  useBuiltInLiteRt = false;
  modelProfiles: EyeModelProfile[] = [];
  activeProfileId: string | null = null;
  wikiBinding: WikiBindingState | null = null;
  snapshots: EyeSnapshotRecord[] = [];
  forks: WhatIfForkResult[] = [];
  promotions: BaseMapPromotionResult[] = [];
  closedEpisodes: EpisodeClosePacket[] = [];
  rollbackCount = 0;
  modelSwitchCount = 0;

  private activeAbort: AbortController | null = null;
  private activeNativeStreamId: string | null = null;
  private activeLiteRtStreamId: string | null = null;
  private lastNativeSeq = 0;
  private episodeCounter = 0;
  private snapshotCounter = 0;
  private seqCounter = 0;

  private constructor(storeBundle: EyeStoreBundle, opts: EyeSessionInitOptions) {
    this.projectId = opts.projectId ?? 'proj_zylo-phase2-eye';
    this.taskId = opts.taskId ?? 'task_p2_m1_eye_web_ui';
    this.storeBundle = storeBundle;
    this.nativeBridge = opts.nativeBridge ?? null;
    this.manifest = opts.manifest ?? resolveRulesetManifestForTier(DEFAULT_DIFFICULTY_TIER);
    this.baseMap = opts.baseMap ?? createDefaultEmptyBaseMap(this.projectId);
    this.currentReport = opts.currentReport ?? createCurrentReport(this.baseMap);
    this.blindGateProgress = createBlindGateProgress(this.manifest);
    this.providerTier = opts.providerTier ?? 'strict';
    this.pureHarness = opts.pureHarness ?? true;
    this.fontScale = opts.fontScale ?? 1;
  }

  static async create(opts: EyeSessionInitOptions = {}): Promise<EyeSession> {
    const bundle = await createEyeStoreBundle({
      ...(opts.pcm ? { pcm: opts.pcm } : {}),
      ...(opts.preferredVectorBackend !== undefined
        ? { preferredVectorBackend: opts.preferredVectorBackend }
        : {}),
    });
    const session = new EyeSession(bundle, opts);
    if (Object.keys(session.baseMap.nodes).length > 0) {
      await session.storeBundle.indexBaseMap(session.baseMap);
    }
    return session;
  }

  // --- 5-Level Difficulty / Immersion Ladder ---

  listLadderTiers(): readonly ZyloDifficultyTierSpec[] {
    return ZYLO_DIFFICULTY_TIERS.map((tier) => getDifficultyTierSpec(tier));
  }

  getActiveTier(): ZyloDifficultyTier {
    return getEffectiveDifficultyTier(this.manifest);
  }

  setDifficultyTier(tierOrName: ZyloDifficultyTier | string): ZyloDifficultyTierSpec {
    const tier = parseDifficultyTier(tierOrName);
    this.manifest = resolveRulesetManifestForTier(tier, {
      ...(this.manifest.blind_mode ? { blind_mode: this.manifest.blind_mode } : {}),
    });
    return getDifficultyTierSpec(tier);
  }

  // --- 3-Layer Blind Mode (A3 / oq_ui_3: strictly engine-driven) ---

  setManifest(next: ZyloRulesetManifest): void {
    this.manifest = resolveRulesetManifest(next);
    this.blindGateProgress = createBlindGateProgress(this.manifest);
  }

  isBlindActive(playerOptIn = false): boolean {
    return isBlindModeActive(this.manifest, { playerOptIn });
  }

  getBlindGateAudit(): BlindGateAuditView {
    return getBlindGateAuditView(this.manifest, this.blindGateProgress);
  }

  evaluateCurrentReveals(): BlindRevealEvaluationResult {
    const evalRes = evaluateBlindReveals(
      this.manifest,
      {
        currentReport: this.currentReport,
        milestones: this.milestones,
        currentTurn: this.currentTurn,
      },
      this.unlockedRevealIds,
    );
    this.unlockedRevealIds = [...evalRes.unlocked_reveal_ids];
    return evalRes;
  }

  async acknowledgeNextBlindGate(): Promise<{ unlocked: boolean; receiptId: string; remaining: number }> {
    const gates = this.manifest.blind_mode?.warning_gates ?? [];
    const stepIndex = this.blindGateProgress.next_step_index;
    if (stepIndex === null) {
      throw new Error('NO_PENDING_GATE: No unacknowledged sequential warning seals remain.');
    }
    const target = gates[stepIndex - 1];
    if (!target) {
      throw new Error(`INVALID_GATE_STEP: Missing gate at step ${stepIndex}.`);
    }
    const result = await acknowledgeBlindWarningGate({
      pcmStore: this.storeBundle.pcm,
      manifest: this.manifest,
      progress: this.blindGateProgress,
      gate_id: target.gate_id,
      step_index: target.step_index,
      project_id: this.projectId,
      task_id: this.taskId,
    });
    this.blindGateProgress = result.progress;
    return {
      unlocked: result.unlocked,
      receiptId: result.receipt.id,
      remaining: result.remaining_gates,
    };
  }

  async verifyBlindGates(): Promise<{ readonly ok: boolean; readonly code?: string; readonly message?: string }> {
    return verifyBlindGateProgress(this.manifest, this.blindGateProgress);
  }

  getBlindPlayerView(playerOptIn = false): BlindPlayerWorldView {
    return projectBlindPlayerWorldView({
      manifest: this.manifest,
      baseMap: this.baseMap,
      currentReport: this.currentReport,
      playerOptIn,
      gateProgress: this.blindGateProgress,
      revealInput: {
        currentReport: this.currentReport,
        milestones: this.milestones,
        currentTurn: this.currentTurn,
      },
      unlockedRevealIds: this.unlockedRevealIds,
    });
  }

  getBlindSpecRef(): typeof BLIND_MODE_SPEC_REF {
    return BLIND_MODE_SPEC_REF;
  }

  // --- Character Editor, Suggestion Box, Habit #7 Pacing ---

  setCharacterRegistry(raw: unknown): CharacterProfileRegistry {
    this.characterRegistry = validateCharacterProfileRegistry(raw);
    return this.characterRegistry;
  }

  upsertCharacter(profile: CharacterProfile): CharacterProfileRegistry {
    const next = this.characterRegistry.characters.filter((c) => c.character_id !== profile.character_id);
    next.push(profile);
    this.characterRegistry = validateCharacterProfileRegistry({
      schema_version: '1.0.0',
      characters: next,
    });
    return this.characterRegistry;
  }

  setActiveCharacters(ids: readonly string[]): void {
    this.activeCharacterIds = [...new Set(ids)];
  }

  setSuggestionBox(raw: unknown): SuggestionBoxConfig {
    this.suggestionBox = validateSuggestionBoxConfig(raw);
    return this.suggestionBox;
  }

  upsertSuggestionRule(rule: SuggestionBoxRule): SuggestionBoxConfig {
    const next = this.suggestionBox.rules.filter((r) => r.id !== rule.id);
    next.push(rule);
    this.suggestionBox = validateSuggestionBoxConfig({
      schema_version: '1.0.0',
      rules: next,
    });
    return this.suggestionBox;
  }

  setHabit7Pacing(raw: unknown): Habit7PacingConfig {
    this.habit7Pacing = validateHabit7Pacing(raw);
    return this.habit7Pacing;
  }

  setProviderTier(tier: ProviderContentTier): void {
    if (this.providerTier !== tier) {
      this.providerTier = tier;
      this.modelSwitchCount += 1;
    }
  }

  // --- Off-Screen World State Viewer & Cold Storage Recall ---

  pinColdEntry(entryId: string): void {
    if (entryId.trim() && !this.pinnedEntryIds.includes(entryId)) {
      this.pinnedEntryIds.push(entryId);
    }
  }

  getWorldStateView(dormantAfterTurns = 10): EyeWorldStateView {
    const effective = mergeEffectiveWorldState(this.baseMap, this.currentReport);
    const divergences = getActiveDivergences(effective);
    const crystallizations = getActiveCrystallizations(effective);
    const diffs = getLineageDiffs(this.baseMap, this.currentReport);
    const salience = evaluateSalienceTiering({
      baseMap: this.baseMap,
      currentReport: this.currentReport,
      current_turn: this.currentTurn,
      policy: {
        dormant_after_turns: dormantAfterTurns,
        pinned_entry_ids: this.pinnedEntryIds,
      },
    });
    const hotReport = filterHotCurrentReport(this.baseMap, this.currentReport, salience);
    return {
      base_map_id: this.baseMap.base_map_id,
      base_map_version: this.baseMap.version,
      total_entries: this.currentReport.entries.length,
      hot_entries: hotReport.entries.length,
      cold_entries: salience.cold_entry_ids.length,
      divergences,
      crystallizations,
      lineage_diffs: diffs,
      cold_ids: [...salience.cold_entry_ids],
      pinned_entry_ids: [...this.pinnedEntryIds],
    };
  }

  // --- Dual-Projection Badge (strictly engine counts) ---

  async getDualProjectionSummary(promptText = 'status'): Promise<DualProjectionSummary> {
    const rawHits = await this.storeBundle.vector.query(promptText, { topK: 8 });
    const projected = filterVectorHitsByProviderTier(rawHits, this.providerTier);
    const projectedReport = projectCurrentReportForProvider(
      this.baseMap,
      this.currentReport,
      this.providerTier,
    );
    return {
      provider_tier: this.providerTier,
      withheld_count: projected.withheldHitIds.length,
      clinical_count: projected.clinicalProjectedIds.length,
      projected_report_entries: projectedReport.entries.length,
    };
  }

  // --- Aftermath v2 Promotion, What-If Forking, Episode Close ---

  promoteAftermathV2(newTitle?: string): BaseMapPromotionResult {
    const res = promoteToBaseMap({
      baseMap: this.baseMap,
      currentReport: this.currentReport,
      promoted_at: new Date().toISOString(),
      ...(newTitle ? { new_title: newTitle } : {}),
    });
    this.promotions.push(res);
    return res;
  }

  createWhatIfFork(forkId: string, upToTurn?: number): WhatIfForkResult {
    const res = forkWhatIfTimeline({
      fork_id: forkId,
      baseMap: this.baseMap,
      currentReport: this.currentReport,
      selector:
        upToTurn !== undefined
          ? { upToTurn }
          : { upToIndex: Math.max(0, this.currentReport.entries.length - 1) },
      forked_at: new Date().toISOString(),
    });
    this.forks.push(res);
    return res;
  }

  closeEpisode(summary = 'Episode closed.'): { packet: EpisodeClosePacket; verified: boolean } {
    this.episodeCounter += 1;
    this.seqCounter += 1;
    const epId = `ep_${String(this.episodeCounter).padStart(3, '0')}`;
    const counters = createKernelLiveCounters({
      episode_id: epId,
      active_scene_id: 'scene_main',
      turn_start: 1,
    });
    const packet = buildEpisodeClosePacket({
      manifest: this.manifest,
      baseMap: this.baseMap,
      currentReport: this.currentReport,
      counters,
      episode_blueprint: {
        schema_version: '1.0.0',
        blueprint_id: `bp_${epId}`,
        episode_id: epId,
        episode_number: this.episodeCounter,
        title: `Episode ${this.episodeCounter}`,
        source_tier: 'user',
        status: 'ready',
        summary,
        soft_beats: [summary],
        hook_facts: [],
        target_scene_ids: ['scene_main'],
        linked_base_map_node_ids: Object.keys(this.baseMap.nodes),
        estimated_turns: Math.max(1, this.currentTurn),
        facts_not_orders: true,
        world_time_hint: null,
      },
      session_id: `sess_${this.projectId}`,
      event_id: `evt_ep_close_${this.seqCounter}`,
      sequence: this.seqCounter,
      timestamp: new Date().toISOString(),
      summary,
      artifact_id: `art_ep_${epId}`,
      receipt_id: `rcpt_ep_${epId}`,
    });
    const verified = verifyEpisodeClosePacket(packet);
    this.closedEpisodes.push(packet);
    return { packet, verified };
  }

  // --- Save / Load / Rollback ---

  saveSnapshot(): EyeSnapshotRecord {
    this.snapshotCounter += 1;
    const record: EyeSnapshotRecord = {
      snapshot_id: `snap_${String(this.snapshotCounter).padStart(3, '0')}`,
      saved_at: new Date().toISOString(),
      turn: this.currentTurn,
      base_map: createBaseMap(JSON.parse(JSON.stringify(this.baseMap))),
      current_report: (() => {
        const res = validateCurrentReport(JSON.parse(JSON.stringify(this.currentReport)));
        if (!res.ok) throw new Error('INVALID_CURRENT_REPORT');
        return res.value;
      })(),
      manifest: resolveRulesetManifest(JSON.parse(JSON.stringify(this.manifest))),
      blind_gate_progress: JSON.parse(JSON.stringify(this.blindGateProgress)) as BlindGateProgress,
      unlocked_reveal_ids: [...this.unlockedRevealIds],
    };
    this.snapshots.push(record);
    return record;
  }

  rollbackToSnapshot(snapshotId: string): EyeSnapshotRecord {
    const found = this.snapshots.find((s) => s.snapshot_id === snapshotId);
    if (!found) {
      throw new Error(`SNAPSHOT_NOT_FOUND: "${snapshotId}"`);
    }
    this.baseMap = found.base_map;
    this.currentReport = found.current_report;
    this.manifest = found.manifest;
    this.currentTurn = found.turn;
    this.blindGateProgress = found.blind_gate_progress;
    this.unlockedRevealIds = [...found.unlocked_reveal_ids];
    this.rollbackCount += 1;
    return found;
  }

  // --- BYOM Probe (oq_ui_2) ---

  async probeEndpoint(input: {
    baseUrl: string;
    apiKey?: string;
    vaultKeyRef?: string;
    runtimeHint?: SseRuntimeProfileId;
    fetchFn?: FetchLike;
    timeoutMs?: number;
  }): Promise<ByomProbeResult> {
    const result = await probeByomEndpoint({
      baseUrl: input.baseUrl,
      ...(input.apiKey !== undefined ? { apiKey: input.apiKey } : {}),
      ...(input.vaultKeyRef !== undefined ? { vaultKeyRef: input.vaultKeyRef } : {}),
      ...(this.nativeBridge ? { nativeBridge: this.nativeBridge } : {}),
      ...(input.runtimeHint !== undefined ? { runtimeHint: input.runtimeHint } : {}),
      ...(input.fetchFn !== undefined ? { fetchFn: input.fetchFn } : {}),
      ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
    });
    this.lastProbe = result;
    if (result.status === 'hired') {
      this.activeEndpointKey = input.apiKey ?? null;
      this.activeVaultKeyRef = input.vaultKeyRef ?? null;
    }
    return result;
  }

  // --- Live Model Swap (Lane-Quiescent Boundary + Atomic Write + Rollback) ---

  async swapModelProfile(
    next: EyeModelProfile,
    opts?: { readonly fetchFn?: FetchLike; readonly skipProbe?: boolean },
  ): Promise<ModelSwapResult> {
    // 1. Drain / abort any active stream so swap happens on a lane-quiescent boundary.
    this.cancelActiveStream();
    const prevProfiles = [...this.modelProfiles];
    const prevActiveId = this.activeProfileId;
    const prevTier = this.providerTier;
    const prevProbe = this.lastProbe;
    const prevKeyRef = this.activeVaultKeyRef;

    const isPre020Litert =
      next.runtime === 'litert_lm' &&
      Boolean(next.litertVersion && /^0\.(?:[0-9]|1[0-9])(?:\.|$)/.test(next.litertVersion.trim()));

    let probeRes: ByomProbeResult | undefined;
    if (!opts?.skipProbe) {
      probeRes = await this.probeEndpoint({
        baseUrl: next.baseUrl,
        ...(next.vaultKeyRef ? { vaultKeyRef: next.vaultKeyRef } : {}),
        runtimeHint: next.runtime,
        ...(opts?.fetchFn ? { fetchFn: opts.fetchFn } : {}),
      });
      if (probeRes.status !== 'hired') {
        // Atomic rollback to previous profile
        this.modelProfiles = prevProfiles;
        this.activeProfileId = prevActiveId;
        this.providerTier = prevTier;
        this.lastProbe = prevProbe;
        this.activeVaultKeyRef = prevKeyRef;
        this.rollbackCount += 1;
        return {
          ok: false,
          rolledBack: true,
          requiresSessionRecreate: false,
          activeProfileId: prevActiveId,
          message: `Swap rolled back: probe rejected (${probeRes.error_code ?? 'HTTP_ERROR'}).`,
          probe: probeRes,
        };
      }
    }

    const updated = this.modelProfiles.filter((p) => p.id !== next.id);
    updated.push({
      ...next,
      thinkingEnabled: next.runtime === 'litert_lm' ? Boolean(next.thinkingEnabled) : (next.thinkingEnabled ?? true),
    });
    this.modelProfiles = updated;
    this.activeProfileId = next.id;
    this.providerTier = next.providerTier;
    this.activeVaultKeyRef = next.vaultKeyRef ?? null;
    this.modelSwitchCount += 1;

    if (this.nativeBridge) {
      await this.nativeBridge.storePut(
        'model_profiles_v1',
        JSON.stringify({ activeProfileId: this.activeProfileId, profiles: this.modelProfiles }),
      );
    }

    return {
      ok: true,
      rolledBack: false,
      requiresSessionRecreate: isPre020Litert,
      activeProfileId: next.id,
      message: isPre020Litert
        ? `Switched to ${next.label}. Recreate session recommended for LiteRT-LM < 0.20.`
        : `Switched to ${next.label}.`,
      ...(probeRes ? { probe: probeRes } : {}),
    };
  }

  // --- Clean-Room World Import (SAF / File Picker) ---

  async importWorldPayload(input: {
    readonly fileName: string;
    readonly encoding: 'utf8' | 'base64';
    readonly data: string;
  }): Promise<SimpleImportedWorld> {
    const imported = importCleanRoomPayload(input);
    this.baseMap = imported.baseMap;
    this.manifest = imported.manifest;
    this.currentReport = createCurrentReport(this.baseMap);
    this.blindGateProgress = createBlindGateProgress(this.manifest);
    this.unlockedRevealIds = [];
    this.currentTurn = 0;
    if (Object.keys(this.baseMap.nodes).length > 0) {
      await this.storeBundle.indexBaseMap(this.baseMap);
    }
    return imported;
  }

  async importFromSafPick(pick: SafPickResult): Promise<readonly SimpleImportedWorld[]> {
    if (!this.nativeBridge) return [];
    const results: SimpleImportedWorld[] = [];
    try {
      for (const file of pick.files) {
        const staged = await this.nativeBridge.safReadStaged(pick.stagingId, file.relPath);
        if (!staged) continue;
        try {
          const imported = await this.importWorldPayload({
            fileName: file.name,
            encoding: staged.encoding,
            data: staged.data,
          });
          results.push(imported);
        } catch {
          // Skip individual unsupported files in batch folders.
        }
      }
    } finally {
      await this.nativeBridge.safClearStaging(pick.stagingId);
    }
    return results;
  }

  // --- Optional Late-Stage Live Wiki JIT Adapter (Feeds BaseMap, Zero Second Engine) ---

  async bindWikiSource(apiUrl: string, label?: string): Promise<WikiBindingState> {
    const parsed = new URL(apiUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('Wiki endpoint requires https:// URL.');
    }
    const tier = this.getActiveTier();
    const cadence = this.nativeBridge
      ? await this.nativeBridge.wikiCadenceHint(tier, parsed.hostname)
      : {
          tier,
          mode: tier === 'L1' || tier === 'L2' ? 'manual' : tier === 'L4' || tier === 'L5' ? 'strict_verify' : 'arc_beats',
          minTurnsBetweenFetches: tier === 'L1' || tier === 'L2' ? 12 : tier === 'L4' || tier === 'L5' ? 1 : 4,
          priority: parsed.hostname.endsWith('wikipedia.org') ? 'fallback' : 'primary',
        } satisfies WikiCadenceHint;

    this.wikiBinding = {
      apiUrl: apiUrl.trim(),
      label: label?.trim() || parsed.hostname,
      priority: cadence.priority,
      cadence,
      lastFetchedTurn: null,
      fetchedTitles: [],
    };
    return this.wikiBinding;
  }

  async ingestWikiExtract(result: WikiFetchResult): Promise<number> {
    const slug = result.title.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 48) || 'entry';
    const nodeId = `node_wiki_${slug}`;
    const nextNodes = {
      ...this.baseMap.nodes,
      [nodeId]: {
        node_id: nodeId,
        kind: 'world_fact' as const,
        target_path: `wiki/${slug}`,
        title: result.title,
        data: {
          summary: result.extract,
          source_url: result.sourceUrl,
          priority: result.priority,
          truncated: result.truncated,
        },
        structural: false,
        tags: ['wiki', result.priority],
      },
    };
    this.baseMap = createBaseMap({
      ...this.baseMap,
      nodes: nextNodes,
    });
    if (this.wikiBinding) {
      this.wikiBinding = {
        ...this.wikiBinding,
        lastFetchedTurn: this.currentTurn,
        fetchedTitles: [...new Set([...this.wikiBinding.fetchedTitles, result.title])],
      };
    }
    await this.storeBundle.indexBaseMap(this.baseMap);
    return Object.keys(this.baseMap.nodes).length;
  }

  // --- Zero-Token Dry-Run & Replay (B6: zero network, zero tokens) ---

  async runDryRunTurn(promptText: string): Promise<BridgeTurnResult> {
    const fsMap = new Map<string, string>([
      ['manifest.json', JSON.stringify(this.manifest)],
      ['base_map.json', JSON.stringify(this.baseMap)],
    ]);
    const fs = createInMemoryFsAdapter(fsMap);
    const profile = buildDefaultProfile('eye-local', {
      localBaseUrl: this.lastProbe?.base_url ?? 'http://127.0.0.1:8000/v1',
      model: this.lastProbe?.models[0] ?? 'unprobed-local',
      localContentTier: this.providerTier,
    });
    const res = await runBridgeTurn({
      fs,
      profile,
      vectorStore: this.storeBundle.vector,
      prompt: promptText,
      ladder: this.getActiveTier(),
      dryRun: true,
      forceAirGap: true,
      providerTierOverride: this.providerTier,
      unlockedRevealIds: this.unlockedRevealIds,
      pacing: this.habit7Pacing,
      suggestionBox: this.suggestionBox,
      characterProfiles: this.characterRegistry,
      activeCharacterIds: this.activeCharacterIds,
    });
    this.lastDryRun = res;
    return res;
  }

  stepReplay(): ReturnType<EyeStoreBundle['replay']['next']> {
    return this.storeBundle.replay.next();
  }

  resetReplay(): void {
    this.storeBundle.replay.reset();
  }

  // --- Live Streaming SSE Turn (B3: real state events + AbortController + native replay) ---

  cancelActiveStream(): boolean {
    let didCancel = false;
    if (this.activeLiteRtStreamId && this.nativeBridge) {
      void this.nativeBridge.litertCancelStream(this.activeLiteRtStreamId);
      this.activeLiteRtStreamId = null;
      didCancel = true;
    }
    if (this.activeNativeStreamId && this.nativeBridge) {
      void this.nativeBridge.sseAbort(this.activeNativeStreamId);
      this.activeNativeStreamId = null;
      this.lastNativeSeq = 0;
      didCancel = true;
    }
    if (this.activeAbort) {
      this.activeAbort.abort();
      this.activeAbort = null;
      didCancel = true;
    }
    return didCancel;
  }

  async replayActiveNativeStream(): Promise<number> {
    if (!this.activeNativeStreamId || !this.nativeBridge?.isNative) return 0;
    const missed = await this.nativeBridge.sseReplay(this.activeNativeStreamId, this.lastNativeSeq);
    if (missed.length > 0) {
      const last = missed[missed.length - 1]!;
      if (last.seq > this.lastNativeSeq) this.lastNativeSeq = last.seq;
    }
    return missed.length;
  }

  private shouldInjectStoryContext(): boolean {
    if (this.pureHarness) return false;
    if (this.baseMap.base_map_id.startsWith('bmap_empty')) return false;
    return Object.keys(this.baseMap.nodes).length > 0;
  }

  async runLiteRtLocalTurn(options: {
    promptText: string;
    systemPrompt?: string;
    enableThinking?: boolean;
    temperature?: number;
    maxOutputTokens?: number;
    onState?: (ev: StreamStateEvent) => void;
    onVisibleDelta?: (delta: string) => void;
  }): Promise<StreamTurnResult> {
    if (!this.nativeBridge?.isNative) {
      return {
        ok: false,
        phase: 'error',
        runtime: 'litert_lm',
        text: '',
        raw_text: '',
        thinking: { text: '', strippedCount: 0, unclosedStripped: false, thinkingCharsRemoved: 0 },
        elapsed_ms: 0,
        ttfb_ms: null,
        chunks_received: 0,
        frames_received: 0,
        error_code: 'FETCH_ERROR',
        error_message: 'Built-in LiteRT-LM runtime requires the Android app.',
      };
    }

    this.cancelActiveStream();
    const ctrl = new AbortController();
    this.activeAbort = ctrl;
    const startedAt = Date.now();
    let ttfbMs: number | null = null;
    let chunksReceived = 0;
    let framesReceived = 0;
    let rawText = '';
    const thinkStripper = new StreamingThinkStripper();

    const sysContext =
      options.systemPrompt !== undefined
        ? options.systemPrompt
        : this.shouldInjectStoryContext()
          ? composeTurnSystemContext({
              baseMapId: this.baseMap.base_map_id,
              stage: this.manifest.stage,
              gravity: this.manifest.gravity,
              ladder: this.getActiveTier(),
              taskClass: 'story_turn',
              pacing: this.habit7Pacing,
              suggestionBox: this.suggestionBox,
              characterProfiles: this.characterRegistry,
              activeCharacterIds: this.activeCharacterIds,
            }).systemContext
          : '';

    const emitState = (phase: StreamStateEvent['phase'], detail?: string): void => {
      const ev: StreamStateEvent = {
        phase,
        elapsed_ms: Date.now() - startedAt,
        ttfb_ms: ttfbMs,
        chunks_received: chunksReceived,
        thinking_active: phase === 'thinking',
        ...(detail ? { detail } : {}),
      };
      this.lastStreamState = ev;
      options.onState?.(ev);
    };

    emitState('connecting', 'Starting local engine');

    let streamId: string | null = null;
    let settled = false;
    const pendingChunks: Array<{ streamId: string; seq: number; kind: string; data: string }> = [];
    const seenSeq = new Set<number>();

    let resolveDone: ((res: { kind: string; data: string }) => void) | null = null;
    const donePromise = new Promise<{ kind: string; data: string }>((resolve) => {
      resolveDone = resolve;
    });

    const processChunk = (ev: { streamId: string; seq: number; kind: string; data: string }): void => {
      if (settled) return;
      if (!streamId) {
        pendingChunks.push(ev);
        return;
      }
      if (ev.streamId !== streamId) return;
      if (seenSeq.has(ev.seq)) return;
      seenSeq.add(ev.seq);

      if (ev.kind === 'data') {
        if (ev.data === '[DONE]') return;
        framesReceived += 1;
        let delta = '';
        let reasoning = '';
        try {
          const parsed = JSON.parse(ev.data) as {
            choices?: Array<{ delta?: { content?: string; reasoning_content?: string } }>;
          };
          delta = parsed.choices?.[0]?.delta?.content ?? '';
          reasoning = parsed.choices?.[0]?.delta?.reasoning_content ?? '';
        } catch {
          delta = ev.data;
        }
        if (reasoning) {
          emitState('thinking', 'Reasoning locally');
        }
        if (delta) {
          if (ttfbMs === null) ttfbMs = Date.now() - startedAt;
          chunksReceived += 1;
          rawText += delta;
          const visible = thinkStripper.push(delta);
          if (visible) {
            emitState('streaming', 'Streaming on device');
            options.onVisibleDelta?.(visible);
          }
        }
      } else if (ev.kind === 'done' || ev.kind === 'aborted' || ev.kind === 'error') {
        settled = true;
        resolveDone?.({ kind: ev.kind, data: ev.data });
      }
    };

    const unlisten = this.nativeBridge.onSseChunk((ev) => processChunk(ev));
    const onAbort = (): void => {
      if (streamId) {
        void this.nativeBridge?.litertCancelStream(streamId);
      }
      if (!settled) {
        settled = true;
        resolveDone?.({ kind: 'aborted', data: 'Stopped by user.' });
      }
    };
    ctrl.signal.addEventListener('abort', onAbort, { once: true });

    try {
      streamId = await this.nativeBridge.litertGenerateStream({
        systemPrompt: sysContext,
        userPrompt: options.promptText,
        temperature: options.temperature ?? 0.7,
        topK: 40,
        seed: 42,
        maxOutputTokens: options.maxOutputTokens ?? 1024,
        enableThinking: options.enableThinking ?? this.localEngineThinking,
      });
      this.activeLiteRtStreamId = streamId;
      emitState('prefill', 'Preparing local context');
      const queued = pendingChunks.splice(0);
      for (const q of queued) processChunk(q);

      const terminal = await donePromise;
      const thinking = thinkStripper.finalize();
      if (terminal.kind === 'done') {
        this.currentTurn += 1;
        emitState('complete', 'Complete');
        return {
          ok: true,
          phase: 'complete',
          runtime: 'litert_lm',
          text: thinking.text,
          raw_text: rawText,
          thinking,
          elapsed_ms: Date.now() - startedAt,
          ttfb_ms: ttfbMs,
          chunks_received: chunksReceived,
          frames_received: framesReceived,
          error_code: null,
          error_message: null,
        };
      }
      if (terminal.kind === 'aborted') {
        emitState('aborted', terminal.data || 'Stopped');
        return {
          ok: false,
          phase: 'aborted',
          runtime: 'litert_lm',
          text: '',
          raw_text: rawText,
          thinking,
          elapsed_ms: Date.now() - startedAt,
          ttfb_ms: ttfbMs,
          chunks_received: chunksReceived,
          frames_received: framesReceived,
          error_code: 'ABORTED',
          error_message: terminal.data || 'Stopped by user.',
        };
      }
      emitState('error', terminal.data || 'Local engine error');
      return {
        ok: false,
        phase: 'error',
        runtime: 'litert_lm',
        text: '',
        raw_text: rawText,
        thinking,
        elapsed_ms: Date.now() - startedAt,
        ttfb_ms: ttfbMs,
        chunks_received: chunksReceived,
        frames_received: framesReceived,
        error_code: 'FETCH_ERROR',
        error_message: terminal.data || 'Local engine error.',
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      emitState('error', msg);
      return {
        ok: false,
        phase: 'error',
        runtime: 'litert_lm',
        text: '',
        raw_text: rawText,
        thinking: thinkStripper.finalize(),
        elapsed_ms: Date.now() - startedAt,
        ttfb_ms: ttfbMs,
        chunks_received: chunksReceived,
        frames_received: framesReceived,
        error_code: 'FETCH_ERROR',
        error_message: msg,
      };
    } finally {
      unlisten();
      ctrl.signal.removeEventListener('abort', onAbort);
      if (this.activeAbort === ctrl) this.activeAbort = null;
      this.activeLiteRtStreamId = null;
    }
  }

  async runLiveStreamTurn(options: {
    url: string;
    runtime: SseRuntimeProfileId;
    model: string;
    promptText: string;
    systemPromptOverride?: string;
    apiKey?: string;
    vaultKeyRef?: string;
    timeoutMs?: number;
    fetchFn?: FetchLike;
    onState?: (ev: StreamStateEvent) => void;
    onVisibleDelta?: (delta: string) => void;
  }): Promise<StreamTurnResult> {
    this.cancelActiveStream();
    const ctrl = new AbortController();
    this.activeAbort = ctrl;
    const injectStory = options.systemPromptOverride === undefined && this.shouldInjectStoryContext();
    const systemContext =
      options.systemPromptOverride !== undefined
        ? options.systemPromptOverride
        : injectStory
          ? composeTurnSystemContext({
              baseMapId: this.baseMap.base_map_id,
              stage: this.manifest.stage,
              gravity: this.manifest.gravity,
              ladder: this.getActiveTier(),
              taskClass: 'story_turn',
              pacing: this.habit7Pacing,
              suggestionBox: this.suggestionBox,
              characterProfiles: this.characterRegistry,
              activeCharacterIds: this.activeCharacterIds,
            }).systemContext
          : '';
    const dry = injectStory ? await this.runDryRunTurn(options.promptText) : null;
    const keyRef = options.vaultKeyRef ?? this.activeVaultKeyRef ?? undefined;
    try {
      const res = await streamRuntimeTurn({
        url: options.url,
        runtime: options.runtime,
        model: options.model,
        systemContext,
        userPrompt: options.promptText,
        vectorHits: dry?.vector_context.hits ?? [],
        ...(options.apiKey !== undefined ? { apiKey: options.apiKey } : this.activeEndpointKey ? { apiKey: this.activeEndpointKey } : {}),
        ...(keyRef ? { vaultKeyRef: keyRef } : {}),
        ...(this.nativeBridge ? { nativeBridge: this.nativeBridge } : {}),
        ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
        ...(options.fetchFn !== undefined ? { fetchFn: options.fetchFn } : {}),
        signal: ctrl.signal,
        onNativeStreamId: (sid) => {
          this.activeNativeStreamId = sid;
          this.lastNativeSeq = 0;
        },
        onNativeSeq: (seq) => {
          if (seq > this.lastNativeSeq) this.lastNativeSeq = seq;
        },
        onState: (ev) => {
          this.lastStreamState = ev;
          options.onState?.(ev);
        },
        ...(options.onVisibleDelta ? { onVisibleDelta: options.onVisibleDelta } : {}),
      });
      if (res.ok) this.currentTurn += 1;
      return res;
    } finally {
      if (this.activeAbort === ctrl) this.activeAbort = null;
      this.activeNativeStreamId = null;
    }
  }

  // --- Hardware / Model Recommender Panel (real native RAM when provided) ---

  getHardwarePanelData(overrideHw?: EyeHardwareCapabilities, nativeMeasured = false): EyeHardwarePanelData {
    const cap = overrideHw ?? probeEyeHardware();
    const ram = cap.device_memory_gb ?? 0;
    const recommendations: EyeHardwareRecommendation[] = [
      {
        label: 'Compact Local (2B-3B Q4, Standard)',
        lane: 'standard',
        min_memory_gb: 4,
        compatible: ram === 0 ? false : ram >= 4,
        note: 'Fast on-device LiteRT-LM baseline when memory >= 4 GB.',
      },
      {
        label: 'Mid Local (Gemma 4 E2B / 4B Q4)',
        lane: 'permissive',
        min_memory_gb: 6,
        compatible: ram === 0 ? false : ram >= 6,
        note: 'Recommended when memory >= 6 GB (thinking OFF by default for GPU speed).',
      },
      {
        label: 'Flagship Local (Gemma 4 E4B / 8B Q4)',
        lane: 'permissive',
        min_memory_gb: 10,
        compatible: ram === 0 ? false : ram >= 10,
        note: 'Suitable for devices with >= 10 GB detected RAM via native probe.',
      },
    ];
    return {
      capabilities: cap,
      estimate_only: !nativeMeasured,
      recommendations,
    };
  }

  async dispose(): Promise<void> {
    this.cancelActiveStream();
    await this.storeBundle.close();
  }
}
