import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import {
  createBaseMap,
  evaluateBlindReveals,
  evaluateDivergenceForManifest,
  isBlindModeActive,
  parseRulesetManifest,
  resolveRulesetManifest,
  type BaseMap,
  type ZyloRulesetManifest,
} from 'zylo-core';
import { ZyloDevError } from './init.js';
import { createNodeFsAdapter, createReadOnlyFsAdapter } from './node-fs.js';
import {
  buildDefaultProfile,
  detectLocalComputeBackend,
  loadProfile,
  parseSafeJsonText,
  redactProfileForOutput,
  type ByomProfile,
  type HardwareComputeReport,
  type RedactedByomProfile,
} from './profiles.js';
import {
  buildOpenAiPayload,
  classifyInternRoute,
  executeRoutedTurn,
  type FetchLike,
  type LadderTier,
  type OutboundChatPayload,
  type RouteDecision,
  type SeparatedPlayOutput,
} from './router.js';
import { buildBaseMapVectorDocs, openLocalVectorStore, type VectorSearchHit } from './vector-store.js';

export const DEFAULT_MAX_CANON_ATTEMPTS = 3;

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

export interface PlayOptions {
  readonly dir: string;
  readonly profileName?: string;
  readonly profilesDir?: string;
  readonly prompt?: string;
  readonly task?: string;
  readonly ladder?: LadderTier;
  readonly forceCombo?: boolean;
  readonly forceAirGap?: boolean;
  readonly dryRun?: boolean;
  readonly useVectors?: boolean;
  readonly vectorDbPath?: string;
  readonly topK?: number;
  readonly maxCanonAttempts?: number;
  readonly unlockedRevealIds?: readonly string[];
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly fetchFn?: FetchLike;
}

export interface PlayResult {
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
  readonly play_auto_persisted_turn: boolean;
  readonly profile: RedactedByomProfile;
  readonly hardware: HardwareComputeReport;
  readonly route: RouteDecision;
  readonly vector_context: {
    readonly enabled: boolean;
    readonly backend: 'sqlite' | 'json' | 'none';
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

interface BaseMapCanonSignals {
  readonly forbiddenPatterns: readonly string[];
  readonly isPreModern: boolean;
  readonly hasCanonDeathRule: boolean;
}

function extractBaseMapCanonSignals(baseMap: BaseMap): BaseMapCanonSignals {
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

function detectDraftCanonIssues(
  draftText: string,
  signals: BaseMapCanonSignals,
): { forbiddenPatterns: string[]; contradictsCanon: boolean; detail: string | null } {
  const lower = draftText.toLowerCase();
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

function filterBlindVectorHits(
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

  // Cross-leak guard: when a Layer 3 spoiler was blocked on this query, withhold
  // untagged sibling docs (e.g. Base Map canon-spine summaries) that share >= 2 rare
  // plot terms with the blocked spoiler so locked plot beats cannot leak around the gate.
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

export async function runPlayTurn(options: PlayOptions): Promise<PlayResult> {
  const resolvedDir = path.resolve(options.dir);
  const st = await fs.lstat(resolvedDir);
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw new ZyloDevError('INVALID_DIR', `Expected real directory at "${options.dir}"`);
  }

  // Strictly read-only world access — bridge can never mutate base_map.json or current_report/.
  const ro = createReadOnlyFsAdapter(createNodeFsAdapter(resolvedDir));
  const [manifestRaw, baseMapRaw] = await Promise.all([
    ro.readFileUtf8('manifest.json'),
    ro.readFileUtf8('base_map.json'),
  ]);
  if (manifestRaw === null || baseMapRaw === null) {
    throw new ZyloDevError('INVALID_WORLD', 'World directory must contain manifest.json and base_map.json');
  }
  const manifest = parseRulesetManifest(parseSafeJsonText(manifestRaw, 'manifest.json'));
  const baseMap = createBaseMap(parseSafeJsonText(baseMapRaw, 'base_map.json'));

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
  const redactedProfile = redactProfileForOutput(profile, env);

  const hardware = await detectLocalComputeBackend(
    profile.local.backend,
    profile.local.threads,
    profile.local.gpu_layers,
    { env },
  );

  const promptText = options.prompt?.trim() || 'Continue scene from verified canon.';
  const vectorEnabled = options.useVectors !== undefined ? options.useVectors : profile.vector_store.enabled;
  const resolvedVectorDbPath = options.vectorDbPath ?? profile.vector_store.db_path ?? undefined;
  let vectorBackend: 'sqlite' | 'json' | 'none' = 'none';
  let vectorPath: string | null = null;
  let indexedCount = 0;
  let rawVectorHits: VectorSearchHit[] = [];

  if (vectorEnabled) {
    const store = await openLocalVectorStore({
      worldDir: resolvedDir,
      ...(resolvedVectorDbPath !== undefined ? { dbPath: resolvedVectorDbPath } : {}),
      backend: profile.vector_store.backend,
      dim: profile.vector_store.dim,
      vssExtensionPath: profile.vector_store.vss_extension_path,
    });
    try {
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
    } finally {
      await store.close();
    }
  }

  // Seam 2: Blind Mode Layer 3 gate — strip locked metadata BEFORE prompt injection or output return.
  const { safeHits: vectorHits, blockedHitIds } = filterBlindVectorHits(
    rawVectorHits,
    manifest,
    baseMap.title,
    options.unlockedRevealIds,
  );
  const spoilersBlocked = blockedHitIds.length;

  const route = classifyInternRoute(profile, {
    ...(options.task !== undefined ? { task: options.task } : {}),
    ...(options.ladder !== undefined ? { ladder: options.ladder } : {}),
    ...(options.forceCombo !== undefined ? { forceCombo: options.forceCombo } : {}),
    ...(options.forceAirGap !== undefined ? { forceAirGap: options.forceAirGap } : {}),
    apiKeyPresent: redactedProfile.api.api_key_configured,
  });

  // Resolve in-memory manifest applying the active ladder tier without mutating manifest.json on disk.
  const effectiveManifest = resolveRulesetManifest(manifest, { difficulty_tier: route.ladder });
  const canonSignals = extractBaseMapCanonSignals(baseMap);

  const systemContext = [
    `Zylo Engine canon lock: world_id=${baseMap.base_map_id}, stage=${manifest.stage}, gravity=${manifest.gravity}.`,
    `Ladder tier: ${route.ladder}. Task class: ${route.task_class}.`,
    'Base Map facts are immutable. Do not invent contradictions.',
  ].join(' ');

  const targetModel =
    route.primary === 'api' ? profile.api.model : route.primary === 'local' ? profile.local.model : 'none';
  const payload = buildOpenAiPayload(targetModel, systemContext, promptText, vectorHits);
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
      play_auto_persisted_turn: false,
      profile: redactedProfile,
      hardware,
      route,
      vector_context: {
        enabled: vectorEnabled,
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
      },
    };
  }

  // Seam 1: Post-draft canon validator using frozen zylo-core evaluateDivergenceForManifest.
  const maxCanonAttempts = Math.max(1, Math.min(options.maxCanonAttempts ?? DEFAULT_MAX_CANON_ATTEMPTS, 5));
  const systemMessages: string[] = [];
  let internAttempts = 0;
  let canonViolationsRejected = 0;
  let actionReverted = false;
  let finalRouted: SeparatedPlayOutput | null = null;
  let activeSystemContext = systemContext;

  for (let attempt = 1; attempt <= maxCanonAttempts; attempt++) {
    internAttempts += 1;
    const routed = await executeRoutedTurn({
      profile,
      route,
      systemContext: activeSystemContext,
      userPrompt: promptText,
      vectorHits,
      env,
      ...(options.fetchFn ? { fetchFn: options.fetchFn } : {}),
    });

    if (attempt === 1) {
      systemMessages.push(...routed.system.messages);
      if (spoilersBlocked > 0) {
        systemMessages.push(
          `Spoiler gate active. ${spoilersBlocked} locked memory ${spoilersBlocked === 1 ? 'entry' : 'entries'} withheld from intern context.`,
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

    // Violation detected by core L4/L5 policy: reject draft, revert action, log Observer notice, and re-roll.
    canonViolationsRejected += 1;
    actionReverted = true;
    const codeLabel = decision.violation_code ?? 'CANON_VIOLATION';
    const detailSuffix = canonCheck.detail ? ` (${canonCheck.detail})` : '';

    if (attempt < maxCanonAttempts) {
      systemMessages.push(
        `Canon violation detected [${codeLabel}]${detailSuffix}. Draft rejected and action reverted. Re-roll requested (${attempt}/${maxCanonAttempts}).`,
      );
      activeSystemContext = `${systemContext} Previous draft rejected for canon violation (${decision.reason}). Stay strictly within immutable Base Map canon.`;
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
    },
  };

  // Seam 3: Turn auto-persistence — index completed non-reverted turn into local vector store automatically.
  let playAutoPersistedTurn = false;
  if (vectorEnabled && resolvedRouted.intern.ok && !actionReverted) {
    const store = await openLocalVectorStore({
      worldDir: resolvedDir,
      ...(resolvedVectorDbPath !== undefined ? { dbPath: resolvedVectorDbPath } : {}),
      backend: profile.vector_store.backend,
      dim: profile.vector_store.dim,
      vssExtensionPath: profile.vector_store.vss_extension_path,
    });
    try {
      const turnDocId = `turn:${Date.now()}:${randomUUID().slice(0, 8)}`;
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
    } finally {
      await store.close();
    }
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
    play_auto_persisted_turn: playAutoPersistedTurn,
    profile: redactedProfile,
    hardware,
    route,
    vector_context: {
      enabled: vectorEnabled,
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
