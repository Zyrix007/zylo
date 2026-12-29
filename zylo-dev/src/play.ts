import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import {
  runBridgeTurn,
  type BridgeTurnResult,
} from './bridge.js';
import { ZyloDevError } from './errors.js';
import { createNodeFsAdapter, createReadOnlyFsAdapter } from './node-fs.js';
import type { ReadTimePipelineScheduler, SingleLaneInferenceMutex } from './pipeline.js';
import {
  buildDefaultProfile,
  detectLocalComputeBackend,
  loadProfile,
  type ByomProfile,
  type HardwareComputeReport,
  type ProviderContentTier,
} from './profiles.js';
import {
  parseCharacterProfilesJson,
  parseSuggestionBoxJson,
  type CharacterProfileRegistry,
  type Habit7PacingConfig,
  type SuggestionBoxConfig,
} from './prompt-orchestrator.js';
import type { FetchLike, LadderTier } from './router.js';
import { openLocalVectorStore } from './vector-store.js';

export const DEFAULT_MAX_CANON_ATTEMPTS = 3;

export interface PlayOptions {
  readonly dir: string;
  readonly profileName?: string;
  readonly profilesDir?: string;
  readonly prompt?: string;
  readonly task?: string;
  readonly ladder?: LadderTier;
  readonly forceCombo?: boolean;
  readonly forceAirGap?: boolean;
  readonly heavyReasoning?: boolean;
  readonly localAvailable?: boolean;
  readonly contextTokensOverride?: number;
  readonly providerTierOverride?: ProviderContentTier;
  readonly dryRun?: boolean;
  readonly useVectors?: boolean;
  readonly vectorDbPath?: string;
  readonly topK?: number;
  readonly maxCanonAttempts?: number;
  readonly unlockedRevealIds?: readonly string[];
  readonly pacing?: Habit7PacingConfig;
  readonly isEpisodeBoundary?: boolean;
  readonly suggestionBox?: SuggestionBoxConfig;
  readonly genre?: string;
  readonly situation?: string;
  readonly characterProfiles?: CharacterProfileRegistry;
  readonly activeCharacterIds?: readonly string[];
  readonly localMutex?: SingleLaneInferenceMutex;
  readonly pipelineScheduler?: ReadTimePipelineScheduler;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly fetchFn?: FetchLike;
  readonly maxBackoffMs?: number;
  readonly sleepFn?: (ms: number) => Promise<void>;
}

export interface PlayResult extends BridgeTurnResult {
  readonly hardware: HardwareComputeReport;
}

async function tryReadBridgeJson(
  worldDir: string,
  relFile: string,
): Promise<string | null> {
  const full = path.join(worldDir, 'bridge', relFile);
  try {
    const st = await fs.lstat(full);
    if (st.isSymbolicLink() || !st.isFile() || st.size > 512 * 1024) return null;
    return await fs.readFile(full, 'utf8');
  } catch {
    return null;
  }
}

export async function runPlayTurn(options: PlayOptions): Promise<PlayResult> {
  const resolvedDir = path.resolve(options.dir);
  const st = await fs.lstat(resolvedDir);
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw new ZyloDevError('INVALID_DIR', `Expected real directory at "${options.dir}"`);
  }

  // Strictly read-only world access — bridge can never mutate base_map.json or current_report/.
  const ro = createReadOnlyFsAdapter(createNodeFsAdapter(resolvedDir));
  const env = options.env ?? process.env;

  let profile: ByomProfile;
  if (options.profileName) {
    profile = (
      await loadProfile(options.profileName, {
        ...(options.profilesDir !== undefined ? { profilesDir: options.profilesDir } : {}),
        worldDir: resolvedDir,
      })
    ).profile;
  } else {
    profile = buildDefaultProfile('default');
  }

  const hardware = await detectLocalComputeBackend(
    profile.local.backend,
    profile.local.threads,
    profile.local.gpu_layers,
    { env },
  );

  // Auto-load optional Suggestion Box & Per-Character Profiles stored outside base_map.json.
  let suggestionBox = options.suggestionBox;
  if (!suggestionBox) {
    const rawSb = await tryReadBridgeJson(resolvedDir, 'suggestion_box.json');
    if (rawSb !== null) suggestionBox = parseSuggestionBoxJson(rawSb);
  }
  let characterProfiles = options.characterProfiles;
  if (!characterProfiles) {
    const rawChars = await tryReadBridgeJson(resolvedDir, 'character_profiles.json');
    if (rawChars !== null) characterProfiles = parseCharacterProfilesJson(rawChars);
  }

  const vectorEnabled = options.useVectors !== undefined ? options.useVectors : profile.vector_store.enabled;
  const resolvedVectorDbPath = options.vectorDbPath ?? profile.vector_store.db_path ?? undefined;
  const store = vectorEnabled
    ? await openLocalVectorStore({
        worldDir: resolvedDir,
        ...(resolvedVectorDbPath !== undefined ? { dbPath: resolvedVectorDbPath } : {}),
        backend: profile.vector_store.backend,
        dim: profile.vector_store.dim,
        vssExtensionPath: profile.vector_store.vss_extension_path,
      })
    : null;

  try {
    const bridgeResult = await runBridgeTurn({
      fs: ro,
      profile,
      vectorStore: store,
      ...(options.prompt !== undefined ? { prompt: options.prompt } : {}),
      ...(options.task !== undefined ? { task: options.task } : {}),
      ...(options.ladder !== undefined ? { ladder: options.ladder } : {}),
      ...(options.forceCombo !== undefined ? { forceCombo: options.forceCombo } : {}),
      ...(options.forceAirGap !== undefined ? { forceAirGap: options.forceAirGap } : {}),
      ...(options.heavyReasoning !== undefined ? { heavyReasoning: options.heavyReasoning } : {}),
      ...(options.localAvailable !== undefined ? { localAvailable: options.localAvailable } : {}),
      ...(options.contextTokensOverride !== undefined ? { contextTokensOverride: options.contextTokensOverride } : {}),
      ...(options.providerTierOverride !== undefined ? { providerTierOverride: options.providerTierOverride } : {}),
      ...(options.dryRun !== undefined ? { dryRun: options.dryRun } : {}),
      ...(options.topK !== undefined ? { topK: options.topK } : {}),
      ...(options.maxCanonAttempts !== undefined ? { maxCanonAttempts: options.maxCanonAttempts } : {}),
      ...(options.unlockedRevealIds !== undefined ? { unlockedRevealIds: options.unlockedRevealIds } : {}),
      ...(options.pacing !== undefined ? { pacing: options.pacing } : {}),
      ...(options.isEpisodeBoundary !== undefined ? { isEpisodeBoundary: options.isEpisodeBoundary } : {}),
      ...(suggestionBox !== undefined ? { suggestionBox } : {}),
      ...(options.genre !== undefined ? { genre: options.genre } : {}),
      ...(options.situation !== undefined ? { situation: options.situation } : {}),
      ...(characterProfiles !== undefined ? { characterProfiles } : {}),
      ...(options.activeCharacterIds !== undefined ? { activeCharacterIds: options.activeCharacterIds } : {}),
      ...(options.localMutex !== undefined ? { localMutex: options.localMutex } : {}),
      ...(options.pipelineScheduler !== undefined ? { pipelineScheduler: options.pipelineScheduler } : {}),
      env,
      ...(options.fetchFn !== undefined ? { fetchFn: options.fetchFn } : {}),
      ...(options.maxBackoffMs !== undefined ? { maxBackoffMs: options.maxBackoffMs } : {}),
      ...(options.sleepFn !== undefined ? { sleepFn: options.sleepFn } : {}),
    });

    return {
      ...bridgeResult,
      hardware,
    };
  } finally {
    if (store) {
      await store.close();
    }
  }
}
