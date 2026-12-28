import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { createBaseMap, parseRulesetManifest } from 'zylo-core';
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
  readonly profile: RedactedByomProfile;
  readonly hardware: HardwareComputeReport;
  readonly route: RouteDecision;
  readonly vector_context: {
    readonly enabled: boolean;
    readonly backend: 'sqlite' | 'json' | 'none';
    readonly db_path: string | null;
    readonly indexed_count: number;
    readonly hits: readonly VectorSearchHit[];
  };
  readonly payload: OutboundChatPayload;
  readonly redacted_headers: Readonly<Record<string, string>>;
  readonly system: SeparatedPlayOutput['system'];
  readonly intern: SeparatedPlayOutput['intern'];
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
  let vectorBackend: 'sqlite' | 'json' | 'none' = 'none';
  let vectorPath: string | null = null;
  let indexedCount = 0;
  let vectorHits: VectorSearchHit[] = [];

  if (vectorEnabled) {
    const store = await openLocalVectorStore({
      worldDir: resolvedDir,
      ...(options.vectorDbPath ?? profile.vector_store.db_path
        ? { dbPath: options.vectorDbPath ?? profile.vector_store.db_path! }
        : {}),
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
      vectorHits = await store.query(promptText, { topK: options.topK ?? profile.vector_store.top_k });
      vectorBackend = store.backend;
      vectorPath = store.db_path;
    } finally {
      await store.close();
    }
  }

  const route = classifyInternRoute(profile, {
    ...(options.task !== undefined ? { task: options.task } : {}),
    ...(options.ladder !== undefined ? { ladder: options.ladder } : {}),
    ...(options.forceCombo !== undefined ? { forceCombo: options.forceCombo } : {}),
    ...(options.forceAirGap !== undefined ? { forceAirGap: options.forceAirGap } : {}),
    apiKeyPresent: redactedProfile.api.api_key_configured,
  });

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
    return {
      ok: true,
      dry_run: true,
      read_only_canon: true,
      world_id: baseMap.base_map_id,
      stage: manifest.stage,
      gravity: manifest.gravity,
      profile: redactedProfile,
      hardware,
      route,
      vector_context: {
        enabled: vectorEnabled,
        backend: vectorBackend,
        db_path: vectorPath,
        indexed_count: indexedCount,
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

  const routed = await executeRoutedTurn({
    profile,
    route,
    systemContext,
    userPrompt: promptText,
    vectorHits,
    env,
    ...(options.fetchFn ? { fetchFn: options.fetchFn } : {}),
  });

  return {
    ok: routed.intern.ok,
    dry_run: false,
    read_only_canon: true,
    world_id: baseMap.base_map_id,
    stage: manifest.stage,
    gravity: manifest.gravity,
    profile: redactedProfile,
    hardware,
    route,
    vector_context: {
      enabled: vectorEnabled,
      backend: vectorBackend,
      db_path: vectorPath,
      indexed_count: indexedCount,
      hits: vectorHits,
    },
    payload,
    redacted_headers: redactedHeaders,
    system: routed.system,
    intern: routed.intern,
  };
}
