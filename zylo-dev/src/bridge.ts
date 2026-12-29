/**
 * Runtime-agnostic Bridge / Orchestrator entrypoint (M0 ac_2, zero `node:` imports).
 *
 * Consumed identically by:
 * - Future `apps/eye/` Tauri WebView app (via relative import + IndexedDB/OPFS VectorStore + TauriPcmStore IPC)
 * - Optional Node 22 Termux CLI (`play.ts` / `soak.ts` via Node FsAdapter + sqlite/json VectorStore)
 */
import {
  createBaseMap,
  evaluateBlindReveals,
  evaluateDivergenceForManifest,
  isBlindModeActive,
  parseRulesetManifest,
  resolveRulesetManifest,
  type BaseMap,
  type FsAdapter,
  type ZyloRulesetManifest,
} from 'zylo-core';
import { randomIdHexPure } from './crypto-shim.js';
import { ZyloDevError } from './errors.js';
import type { ReadTimePipelineScheduler, PipelineRunSummary, SingleLaneInferenceMutex } from './pipeline.js';
import {
  buildDefaultProfile,
  parseSafeJsonText,
  redactProfileForOutput,
  type ByomProfile,
  type ProviderContentTier,
  type RedactedByomProfile,
} from './profile-core.js';
import {
  composeTurnSystemContext,
  filterVectorHitsByProviderTier,
  type CharacterProfileRegistry,
  type Habit7PacingConfig,
  type SuggestionBoxConfig,
} from './prompt-orchestrator.js';
import {
  buildOpenAiPayload,
  classifyInternRoute,
  estimateContextTokens,
  executeRoutedTurn,
  stripInlineThinking,
  type FetchLike,
  type LadderTier,
  type OutboundChatPayload,
  type RouteDecision,
  type SeparatedPlayOutput,
} from './router.js';
import {
  buildBaseMapVectorDocs,
  type VectorBackendKind,
  type VectorSearchHit,
  type VectorStore,
} from './vector-core.js';

export * from './errors.js';
export * from './crypto-shim.js';
export * from './profile-core.js';
export * from './vector-core.js';
export * from './router.js';
export * from './prompt-orchestrator.js';
export * from './pipeline.js';
export * from './pcm-async-audit.js';
export * from './renderer.js';
export * from './import-core.js';
export * from './import-card.js';
export * from './import-lorebook.js';
export * from './import-perchance.js';
export * from './bridge-importers.js';

export const DEFAULT_BRIDGE_MAX_CANON_ATTEMPTS = 3;

const PRE_MODERN_ANACHRONISMS = [
  'laser gun',
  'plasma rifle',
  'ray gun',
  'phaser',
  'blaster',
  'lightsaber',
  'nuclear bomb',
  'spaceship',
  'bazooka',
  'machine gun',
] as const;

const VAMPIRE_DEATH_CONTRADICTIONS = [
  'explodes into',
  'he explodes',
  'explodes and dies',
  'vaporizes',
  'disintegrates in sunlight',
  'sunlight disintegration',
  'dies from sunlight',
] as const;

export interface BaseMapCanonSignals {
  readonly forbiddenPatterns: readonly string[];
  readonly isPreModern: boolean;
  readonly hasCanonDeathRule: boolean;
}

export function extractBaseMapCanonSignals(baseMap: BaseMap): BaseMapCanonSignals {
  const patterns = new Set<string>();
  let isPreModern = false;
  let hasCanonDeathRule = false;

  const yearRe = /\b(1[0-8]\d{2}|19[0-4]\d)\b/;
  const texts: string[] = [baseMap.title ?? ''];

  for (const node of Object.values(baseMap.nodes ?? {})) {
    const rec = node as unknown as Record<string, unknown>;
    if (typeof rec['title'] === 'string') texts.push(rec['title']);
    const data = rec['data'];
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      const dataRec = data as Record<string, unknown>;
      if (Array.isArray(dataRec['forbidden_canon_patterns'])) {
        for (const item of dataRec['forbidden_canon_patterns']) {
          if (typeof item === 'string' && item.trim().length > 0) {
            patterns.add(item.trim());
          }
        }
      }
      const content = typeof dataRec['content'] === 'string' ? dataRec['content'] : '';
      if (content) {
        texts.push(content);
        const match = content.match(/\*{0,2}forbidden non-canon additions:\*{0,2}\s*([^\n]+)/i);
        if (match?.[1]) {
          for (const rawPart of match[1].split(/[;.]/)) {
            const quoted = rawPart.match(/"([^"]+)"/);
            const candidate = (quoted?.[1] ?? rawPart)
              .replace(/\([^)]*\)/g, '')
              .replace(/^see\s+\[\[.*$/i, '')
              .trim();
            if (
              candidate.length >= 4 &&
              candidate.length <= 120 &&
              !/^(none|n\/a|nil|tbd)$/i.test(candidate)
            ) {
              patterns.add(candidate);
            }
          }
        }
      }
    }
  }

  for (const text of texts) {
    if (yearRe.test(text)) isPreModern = true;
    if (/stake through heart|throat sheared|crumbles to dust|decapitation/i.test(text)) {
      hasCanonDeathRule = true;
    }
  }

  return {
    forbiddenPatterns: [...patterns],
    isPreModern,
    hasCanonDeathRule,
  };
}

export function detectDraftCanonIssues(
  draftText: string,
  signals: BaseMapCanonSignals,
): { forbiddenPatterns: string[]; contradictsCanon: boolean; detail: string | null } {
  // Always ensure <think> blocks are stripped before scanning canon violations.
  const stripped = stripInlineThinking(draftText).text;
  const lower = stripped.toLowerCase();
  const forbiddenPatterns = [...signals.forbiddenPatterns];
  let contradictsCanon = false;
  let detail: string | null = null;

  if (signals.isPreModern) {
    for (const term of PRE_MODERN_ANACHRONISMS) {
      if (lower.includes(term)) {
        forbiddenPatterns.push(term);
        contradictsCanon = true;
        detail = `anachronism "${term}"`;
        break;
      }
    }
  }

  if (signals.hasCanonDeathRule) {
    for (const phrase of VAMPIRE_DEATH_CONTRADICTIONS) {
      if (lower.includes(phrase)) {
        forbiddenPatterns.push(phrase);
        contradictsCanon = true;
        if (!detail) detail = `canon death contradiction "${phrase}"`;
        break;
      }
    }
  }

  return { forbiddenPatterns, contradictsCanon, detail };
}

const SPOILER_STOPWORDS = new Set([
  'the', 'and', 'for', 'that', 'with', 'this', 'from', 'into', 'later', 'who', 'what', 'when', 'where',
  'chapter', 'spoiler', 'note', 'notes', 'world', 'fact', 'facts', 'canon', 'base', 'map', 'point',
  'about', 'after', 'before', 'their', 'they', 'them', 'have', 'has', 'had', 'was', 'were', 'been',
  'will', 'would', 'could', 'should', 'his', 'her', 'its', 'our', 'your', 'not', 'but', 'are', 'all',
  'any', 'can', 'may', 'must', 'only', 'also', 'then', 'than', 'over', 'under', 'near', 'back', 'down',
  'out', 'off', 'more', 'most', 'some', 'such', 'very', 'count', 'castle', 'house', 'door', 'room',
  'night', 'dark', 'time', 'turn', 'player', 'intern', 'see', 'wiki', 'source', 'file', 'content',
  'heading', 'level', 'default', 'classification', 'basis', 'markdown', 'parent', 'headings',
]);

function extractSpoilerTerms(text: string, titleTokens: ReadonlySet<string>): Set<string> {
  const terms = new Set<string>();
  const matches = text.toLowerCase().match(/[a-z]{4,}/g);
  if (!matches) return terms;
  for (const token of matches) {
    if (!SPOILER_STOPWORDS.has(token) && !titleTokens.has(token)) {
      terms.add(token);
    }
  }
  return terms;
}

function isFullPlotSpineSummary(hit: VectorSearchHit): boolean {
  const idLower = hit.id.toLowerCase();
  const textLower = hit.text.toLowerCase();
  return (
    idLower.includes('canon_spine') ||
    textLower.includes('beats (immutable order)') ||
    textLower.includes('point b:')
  );
}

export function filterBlindVectorHits(
  hits: readonly VectorSearchHit[],
  manifest: ZyloRulesetManifest,
  baseMapTitle?: string,
  explicitUnlockedIds?: readonly string[],
): { safeHits: VectorSearchHit[]; blockedHitIds: string[] } {
  const blindActive = isBlindModeActive(manifest);
  const unlockedIds = new Set<string>(explicitUnlockedIds ?? []);
  if (blindActive) {
    const evalRes = evaluateBlindReveals(manifest, {}, [...unlockedIds]);
    for (const id of evalRes.unlocked_reveal_ids) {
      unlockedIds.add(id);
    }
  }

  const titleTokens = new Set<string>(
    (baseMapTitle ?? '').toLowerCase().match(/[a-z]{4,}/g) ?? [],
  );

  const candidates: VectorSearchHit[] = [];
  const blockedHitIds: string[] = [];
  const blockedTermSets: Set<string>[] = [];

  for (const hit of hits) {
    const meta = hit.metadata ?? {};
    const revealId = typeof meta['reveal_id'] === 'string' ? meta['reveal_id'] : null;
    const explicitUnlocked =
      meta['unlocked'] === true ||
      meta['revealed'] === true ||
      (revealId !== null && unlockedIds.has(revealId)) ||
      unlockedIds.has(hit.id);

    const isLockedSpoiler =
      !explicitUnlocked &&
      (meta['locked'] === true ||
        meta['blind_layer'] === 3 ||
        meta['spoiler'] === true);

    if (isLockedSpoiler) {
      blockedHitIds.push(hit.id);
      const terms = extractSpoilerTerms(hit.text, titleTokens);
      if (terms.size >= 2) blockedTermSets.push(terms);
    } else if (blindActive && !explicitUnlocked && isFullPlotSpineSummary(hit)) {
      blockedHitIds.push(hit.id);
    } else {
      candidates.push(hit);
    }
  }

  if (blockedTermSets.length === 0) {
    return { safeHits: candidates, blockedHitIds };
  }

  const safeHits: VectorSearchHit[] = [];
  for (const hit of candidates) {
    const meta = hit.metadata ?? {};
    const revealId = typeof meta['reveal_id'] === 'string' ? meta['reveal_id'] : null;
    const explicitUnlocked =
      meta['unlocked'] === true ||
      meta['revealed'] === true ||
      (revealId !== null && unlockedIds.has(revealId)) ||
      unlockedIds.has(hit.id);

    if (!explicitUnlocked) {
      const hitTerms = extractSpoilerTerms(hit.text, titleTokens);
      let leaked = false;
      for (const spoilerTerms of blockedTermSets) {
        let overlap = 0;
        for (const term of spoilerTerms) {
          if (hitTerms.has(term)) {
            overlap += 1;
            if (overlap >= 2) {
              leaked = true;
              break;
            }
          }
        }
        if (leaked) break;
      }
      if (leaked) {
        blockedHitIds.push(hit.id);
        continue;
      }
    }
    safeHits.push(hit);
  }

  return { safeHits, blockedHitIds };
}

export interface BridgeTurnOptions {
  readonly fs: FsAdapter;
  readonly profile?: ByomProfile;
  readonly vectorStore?: VectorStore | null;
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

export interface BridgeTurnResult {
  readonly ok: boolean;
  readonly dry_run: boolean;
  readonly read_only_canon: true;
  readonly world_id: string;
  readonly stage: string;
  readonly gravity: string;
  readonly intern_attempts: number;
  readonly canon_violations_rejected: number;
  readonly action_reverted: boolean;
  readonly spoilers_blocked: number;
  readonly projection_withheld_count: number;
  readonly projection_clinical_count: number;
  readonly play_auto_persisted_turn: boolean;
  readonly injected_rule_ids: readonly string[];
  readonly injected_character_ids: readonly string[];
  readonly pipeline_summary: PipelineRunSummary | null;
  readonly profile: RedactedByomProfile;
  readonly route: RouteDecision;
  readonly vector_context: {
    readonly enabled: boolean;
    readonly backend: VectorBackendKind | 'none';
    readonly db_path: string | null;
    readonly indexed_count: number;
    readonly retrieved_count: number;
    readonly blocked_hit_ids: readonly string[];
    readonly hits: readonly VectorSearchHit[];
  };
  readonly payload: OutboundChatPayload;
  readonly redacted_headers: Readonly<Record<string, string>>;
  readonly system: SeparatedPlayOutput['system'];
  readonly intern: SeparatedPlayOutput['intern'];
}

/**
 * Pure runtime-agnostic turn execution pipeline shared between Node CLI and WebView.
 * Never mutates `base_map.json` or `manifest.json`.
 */
export async function runBridgeTurn(options: BridgeTurnOptions): Promise<BridgeTurnResult> {
  const [manifestRaw, baseMapRaw] = await Promise.all([
    options.fs.readFileUtf8('manifest.json'),
    options.fs.readFileUtf8('base_map.json'),
  ]);
  if (manifestRaw === null || baseMapRaw === null) {
    throw new ZyloDevError('INVALID_WORLD', 'World store must contain manifest.json and base_map.json');
  }
  const manifest = parseRulesetManifest(parseSafeJsonText(manifestRaw, 'manifest.json'));
  const baseMap = createBaseMap(parseSafeJsonText(baseMapRaw, 'base_map.json'));

  const env = options.env ?? {};
  const profile = options.profile ?? buildDefaultProfile('default');
  const redactedProfile = redactProfileForOutput(profile, env);

  const promptText = options.prompt?.trim() || 'Continue scene from verified canon.';
  const store = options.vectorStore ?? null;
  let vectorBackend: VectorBackendKind | 'none' = 'none';
  let vectorPath: string | null = null;
  let indexedCount = 0;
  let rawVectorHits: VectorSearchHit[] = [];

  if (store) {
    indexedCount = await store.count();
    if (indexedCount === 0) {
      const docs = buildBaseMapVectorDocs(baseMap);
      if (docs.length > 0) {
        await store.upsertMany(docs);
        indexedCount = await store.count();
      }
    }
    rawVectorHits = await store.query(promptText, { topK: options.topK ?? profile.vector_store.top_k });
    vectorBackend = store.backend;
    vectorPath = store.db_path;
  }

  // Seam 2: Blind Mode Layer 3 gate before prompt composition.
  const { safeHits: blindSafeHits, blockedHitIds } = filterBlindVectorHits(
    rawVectorHits,
    manifest,
    baseMap.title,
    options.unlockedRevealIds,
  );
  const spoilersBlocked = blockedHitIds.length;

  // Estimate prompt context tokens first using blind-safe hits so >4k overflow triggers accurately.
  const prelimComposed = composeTurnSystemContext({
    baseMapId: baseMap.base_map_id,
    stage: manifest.stage,
    gravity: manifest.gravity,
    ladder: options.ladder ?? 'L3',
    taskClass: (options.task ?? 'story_turn').trim().toLowerCase() || 'story_turn',
    ...(options.pacing !== undefined ? { pacing: options.pacing } : {}),
    ...(options.isEpisodeBoundary !== undefined ? { isEpisodeBoundary: options.isEpisodeBoundary } : {}),
    ...(options.suggestionBox !== undefined ? { suggestionBox: options.suggestionBox } : {}),
    ...(options.genre !== undefined ? { genre: options.genre } : {}),
    ...(options.situation !== undefined ? { situation: options.situation } : {}),
    ...(options.characterProfiles !== undefined ? { characterProfiles: options.characterProfiles } : {}),
    ...(options.activeCharacterIds !== undefined ? { activeCharacterIds: options.activeCharacterIds } : {}),
  });

  const estimatedTokens =
    options.contextTokensOverride ??
    estimateContextTokens(
      `${prelimComposed.systemContext}\n${blindSafeHits.map((h) => h.text).join('\n')}\n${promptText}`,
    );

  const route = classifyInternRoute(profile, {
    ...(options.task !== undefined ? { task: options.task } : {}),
    ...(options.ladder !== undefined ? { ladder: options.ladder } : {}),
    ...(options.forceCombo !== undefined ? { forceCombo: options.forceCombo } : {}),
    ...(options.forceAirGap !== undefined ? { forceAirGap: options.forceAirGap } : {}),
    ...(options.heavyReasoning !== undefined ? { heavyReasoning: options.heavyReasoning } : {}),
    ...(options.localAvailable !== undefined ? { localAvailable: options.localAvailable } : {}),
    contextTokens: estimatedTokens,
    apiKeyPresent: redactedProfile.api.api_key_configured,
  });

  // mem_7a07ef93 Dual-Projection keyed by active provider content tier.
  const activeTier: ProviderContentTier = options.providerTierOverride ?? route.provider_tier;
  const projected = filterVectorHitsByProviderTier(blindSafeHits, activeTier);
  const vectorHits = projected.hits;

  const effectiveManifest = resolveRulesetManifest(manifest, { difficulty_tier: route.ladder });
  const canonSignals = extractBaseMapCanonSignals(baseMap);
  const systemContext = prelimComposed.systemContext;

  const targetModel =
    route.primary === 'api' ? profile.api.model : route.primary === 'local' ? profile.local.model : 'none';
  const payload = buildOpenAiPayload(targetModel, systemContext, promptText, vectorHits, route.primary === 'local' ? 0.4 : 0.7, {
    isLocal: route.primary === 'local',
    ...(route.primary === 'api' && profile.api.max_tokens !== undefined ? { maxTokens: profile.api.max_tokens } : {}),
  });
  const redactedHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    ...(route.primary === 'api' && redactedProfile.api.api_key_configured
      ? { Authorization: 'Bearer [REDACTED]' }
      : {}),
  };

  if (options.dryRun) {
    const messages = [
      'Observing.',
      'Dry-run mode active. No tokens spent.',
      route.reason,
      `Vector context: ${vectorHits.length} hits (${vectorBackend}).`,
    ];
    if (spoilersBlocked > 0) {
      messages.push(
        `Spoiler gate active. ${spoilersBlocked} locked memory ${spoilersBlocked === 1 ? 'entry' : 'entries'} withheld from intern context.`,
      );
    }
    if (projected.withheldHitIds.length > 0) {
      messages.push(
        `Dual-projection filter withheld ${projected.withheldHitIds.length} permissive-only ${projected.withheldHitIds.length === 1 ? 'entry' : 'entries'} for tier "${activeTier}".`,
      );
    }
    return {
      ok: true,
      dry_run: true,
      read_only_canon: true,
      world_id: baseMap.base_map_id,
      stage: manifest.stage,
      gravity: manifest.gravity,
      intern_attempts: 0,
      canon_violations_rejected: 0,
      action_reverted: false,
      spoilers_blocked: spoilersBlocked,
      projection_withheld_count: projected.withheldHitIds.length,
      projection_clinical_count: projected.clinicalProjectedIds.length,
      play_auto_persisted_turn: false,
      injected_rule_ids: prelimComposed.injectedRuleIds,
      injected_character_ids: prelimComposed.injectedCharacterIds,
      pipeline_summary: null,
      profile: redactedProfile,
      route,
      vector_context: {
        enabled: store !== null,
        backend: vectorBackend,
        db_path: vectorPath,
        indexed_count: indexedCount,
        retrieved_count: rawVectorHits.length,
        blocked_hit_ids: blockedHitIds,
        hits: vectorHits,
      },
      payload,
      redacted_headers: redactedHeaders,
      system: { persona: 'observer', messages },
      intern: {
        role: 'none',
        ok: true,
        model: targetModel === 'none' ? null : targetModel,
        endpoint: null,
        text: '',
        tokens_used: 0,
        latency_ms: 0,
        degraded_to_local: false,
        fallback_reason: null,
        provider_tier: activeTier,
      },
    };
  }

  // Seam 1: Post-draft canon validation after <think> stripping.
  const maxCanonAttempts = Math.max(1, Math.min(options.maxCanonAttempts ?? DEFAULT_BRIDGE_MAX_CANON_ATTEMPTS, 5));
  const systemMessages: string[] = [];
  let internAttempts = 0;
  let canonViolationsRejected = 0;
  let actionReverted = false;
  let finalRouted: SeparatedPlayOutput | null = null;
  let activeSystemContext = systemContext;
  const localMutex = options.localMutex ?? options.pipelineScheduler?.mutex;

  for (let attempt = 1; attempt <= maxCanonAttempts; attempt++) {
    internAttempts += 1;
    const routed = await executeRoutedTurn({
      profile,
      route,
      systemContext: activeSystemContext,
      userPrompt: promptText,
      vectorHits,
      worldId: baseMap.base_map_id,
      env,
      ...(options.fetchFn ? { fetchFn: options.fetchFn } : {}),
      ...(localMutex ? { localMutex } : {}),
      ...(options.maxBackoffMs !== undefined ? { maxBackoffMs: options.maxBackoffMs } : {}),
      ...(options.sleepFn !== undefined ? { sleepFn: options.sleepFn } : {}),
    });

    if (attempt === 1) {
      systemMessages.push(...routed.system.messages);
      if (spoilersBlocked > 0) {
        systemMessages.push(
          `Spoiler gate active. ${spoilersBlocked} locked memory ${spoilersBlocked === 1 ? 'entry' : 'entries'} withheld from intern context.`,
        );
      }
      if (projected.withheldHitIds.length > 0) {
        systemMessages.push(
          `Dual-projection filter withheld ${projected.withheldHitIds.length} permissive-only ${projected.withheldHitIds.length === 1 ? 'entry' : 'entries'} for tier "${activeTier}".`,
        );
      }
    }

    if (!routed.intern.ok || routed.intern.text.trim().length === 0) {
      if (attempt > 1 && !routed.intern.ok) {
        systemMessages.push(...routed.system.messages);
      }
      finalRouted = routed;
      break;
    }

    const canonCheck = detectDraftCanonIssues(routed.intern.text, canonSignals);
    const decision = evaluateDivergenceForManifest(effectiveManifest, {
      entry_kind: canonCheck.contradictsCanon ? 'override' : 'crystallization',
      canon_basis: 'base_map_preserved',
      epistemic_status: 'model_claim',
      relevance_reason: 'post_draft_canon_check',
      contradicts_canon: canonCheck.contradictsCanon,
      forbidden_canon_patterns: canonCheck.forbiddenPatterns,
      new_value_text: routed.intern.text,
    });

    if (decision.allowed) {
      finalRouted = routed;
      actionReverted = false;
      break;
    }

    canonViolationsRejected += 1;
    actionReverted = true;
    const codeLabel = decision.violation_code ?? 'CANON_VIOLATION';
    const detailSuffix = canonCheck.detail ? ` (${canonCheck.detail})` : '';

    if (attempt < maxCanonAttempts) {
      systemMessages.push(
        `Canon violation detected [${codeLabel}]${detailSuffix}. Draft rejected and action reverted. Re-roll requested (${attempt}/${maxCanonAttempts}).`,
      );
      activeSystemContext = `${systemContext}\n\nPrevious draft rejected for canon violation (${decision.reason}). Stay strictly within immutable Base Map canon.`;
      continue;
    }

    systemMessages.push(
      `Canon violation detected [${codeLabel}]${detailSuffix}. Draft rejected and action reverted. Re-roll cap reached (${maxCanonAttempts}/${maxCanonAttempts}).`,
    );
    finalRouted = {
      system: { persona: 'observer', messages: systemMessages },
      intern: {
        role: 'none',
        ok: true,
        model: routed.intern.model,
        endpoint: routed.intern.endpoint,
        text: '',
        tokens_used: routed.intern.tokens_used,
        latency_ms: routed.intern.latency_ms,
        degraded_to_local: routed.intern.degraded_to_local,
        ...(routed.intern.degraded_from !== undefined ? { degraded_from: routed.intern.degraded_from } : {}),
        fallback_reason: decision.reason,
        ...(routed.intern.thinking_blocks_stripped !== undefined
          ? { thinking_blocks_stripped: routed.intern.thinking_blocks_stripped }
          : {}),
        ...(routed.intern.thinking_chars_stripped !== undefined
          ? { thinking_chars_stripped: routed.intern.thinking_chars_stripped }
          : {}),
        provider_tier: activeTier,
      },
    };
  }

  const resolvedRouted = finalRouted ?? {
    system: { persona: 'observer' as const, messages: systemMessages },
    intern: {
      role: 'none' as const,
      ok: false,
      model: null,
      endpoint: null,
      text: '',
      tokens_used: 0,
      latency_ms: 0,
      degraded_to_local: false,
      fallback_reason: 'No intern response produced.',
      provider_tier: activeTier,
    },
  };

  let playAutoPersistedTurn = false;
  if (store && resolvedRouted.intern.ok && !actionReverted) {
    const turnDocId = `turn:${Date.now()}:${randomIdHexPure(4)}`;
    const turnText = resolvedRouted.intern.text.trim()
      ? `Player: ${promptText}\nIntern: ${resolvedRouted.intern.text}`
      : `Player: ${promptText}`;
    await store.upsert({
      id: turnDocId,
      text: turnText,
      metadata: {
        source: 'play',
        kind: 'turn',
        ladder: route.ladder,
        task_class: route.task_class,
      },
    });
    indexedCount = await store.count();
    playAutoPersistedTurn = true;
  }

  let pipelineSummary: PipelineRunSummary | null = null;
  if (options.pipelineScheduler?.enabled && resolvedRouted.intern.ok && !actionReverted) {
    pipelineSummary = await options.pipelineScheduler.scheduleAfterTurn({
      worldId: baseMap.base_map_id,
      promptText,
      lastResponseText: resolvedRouted.intern.text,
      airGapActive: route.air_gap_active,
    });
  }

  return {
    ok: resolvedRouted.intern.ok,
    dry_run: false,
    read_only_canon: true,
    world_id: baseMap.base_map_id,
    stage: manifest.stage,
    gravity: manifest.gravity,
    intern_attempts: internAttempts,
    canon_violations_rejected: canonViolationsRejected,
    action_reverted: actionReverted,
    spoilers_blocked: spoilersBlocked,
    projection_withheld_count: projected.withheldHitIds.length,
    projection_clinical_count: projected.clinicalProjectedIds.length,
    play_auto_persisted_turn: playAutoPersistedTurn,
    injected_rule_ids: prelimComposed.injectedRuleIds,
    injected_character_ids: prelimComposed.injectedCharacterIds,
    pipeline_summary: pipelineSummary,
    profile: redactedProfile,
    route,
    vector_context: {
      enabled: store !== null,
      backend: vectorBackend,
      db_path: vectorPath,
      indexed_count: indexedCount,
      retrieved_count: rawVectorHits.length,
      blocked_hit_ids: blockedHitIds,
      hits: vectorHits,
    },
    payload,
    redacted_headers: redactedHeaders,
    system: { persona: 'observer', messages: systemMessages },
    intern: resolvedRouted.intern,
  };
}
