import {
  DEFAULT_DIFFICULTY_TIER,
  type ZyloBlindModeConfig,
  type ZyloDifficultyTier,
  type ZyloImmersionName,
  type ZyloRulesetManifest,
} from '../manifest/types.js';
import {
  TIER_TO_IMMERSION,
  getEffectiveDifficultyTier,
} from '../manifest/tiers.js';
import {
  BLIND_MODE_KEYS,
  parseRulesetManifest,
} from '../manifest/validate.js';
import {
  WorldValidationError,
  checkAllowedKeys,
  deepCloneJson,
  deepFreeze,
  hasOwn,
  isPlainObject,
  joinPath,
  optionalNonEmptyString,
  optionalSafeInt,
  requireBoolean,
  requireNonEmptyString,
  type WorldValidationIssue,
} from './shared.js';
import type { BaseMap, CurrentReport, EffectiveWorldState } from './types.js';

export const DEFAULT_BLIND_TITLE = 'Untitled Spoiler-Free World' as const;
export const DEFAULT_BLIND_BLURB =
  'Spoiler-free mode is active. Discover this world and its history through play.' as const;
export const BLIND_MODE_NOTICE =
  'Canon details, receipts, internal IDs, and lock metadata are hidden in spoiler-free mode.' as const;

export interface BlindModeStatus {
  readonly active: boolean;
  readonly source: 'creator' | 'player_opt_in' | 'none';
  readonly opt_in_blocked: boolean;
  readonly persist_on_export: boolean;
}

export interface BlindDiscoveredEntry {
  readonly label: string;
  readonly summary: string;
  readonly discovered_turn?: number;
}

/**
 * Strict spoiler-free player-facing projection.
 * Intentionally omits Base Map nodes/titles, raw canon values, previous values,
 * target paths, decision/memory/receipt IDs, counts of hidden divergences, and
 * lock file status (`oq_2`).
 */
export interface BlindPlayerWorldView {
  readonly view_mode: 'blind_player';
  readonly blind_mode: true;
  readonly blind_source: 'creator' | 'player_opt_in';
  readonly title: string;
  readonly blurb: string;
  readonly difficulty_tier: ZyloDifficultyTier;
  readonly immersion_name: ZyloImmersionName;
  readonly receipts_visible: false;
  readonly lock_visible: false;
  readonly discovered_entries: readonly BlindDiscoveredEntry[];
  readonly notice: string;
}

export interface BlindProjectionOptions {
  readonly playerOptIn?: boolean;
  readonly overrideTitle?: string;
  readonly overrideBlurb?: string;
  readonly discoveredEntries?: readonly BlindDiscoveredEntry[];
}

export interface ProjectBlindPlayerWorldViewParams extends BlindProjectionOptions {
  readonly manifest: ZyloRulesetManifest | null;
  /** Accepted so callers may pass full internal state safely; NEVER projected. */
  readonly baseMap?: BaseMap | null;
  /** Accepted so callers may pass full internal state safely; NEVER projected. */
  readonly currentReport?: CurrentReport | null;
  /** Accepted so callers may pass full internal state safely; NEVER projected. */
  readonly effectiveState?: EffectiveWorldState | null;
  /** Accepted so callers may pass full internal state safely; NEVER projected. */
  readonly receipts?: readonly unknown[];
  /** Accepted so callers may pass full internal state safely; NEVER projected. */
  readonly lockPresent?: boolean;
}

export interface BlindExportSnapshotInput<TManifest = ZyloRulesetManifest | null> {
  readonly format: 'zylo_fs_snapshot_v1';
  readonly exported_at: string;
  readonly manifest: TManifest;
  readonly base_map: BaseMap | null;
  readonly decisions: readonly unknown[];
  readonly memories: readonly unknown[];
  readonly episodes: readonly unknown[];
  readonly receipts: readonly unknown[];
}

export interface BlindExportOptions {
  readonly creatorUnlock?: boolean;
  readonly playerOptIn?: boolean;
}

const DISCOVERED_ENTRY_KEYS = new Set(['label', 'summary', 'discovered_turn']);

function checkOptionalBoolean(
  obj: Record<string, unknown>,
  key: string,
  basePath: string,
  issues: WorldValidationIssue[],
): boolean | undefined {
  if (!hasOwn(obj, key)) return undefined;
  const value = obj[key];
  if (typeof value !== 'boolean') {
    issues.push({
      path: joinPath(basePath, key),
      code: 'INVALID_TYPE',
      message: 'Expected boolean',
    });
    return undefined;
  }
  return value;
}

/**
 * Creates and deeply freezes a validated `ZyloBlindModeConfig` with safe
 * defaults resolved for open questions `oq_1` (`persist_on_export: true`) and
 * `oq_3` (`allow_player_opt_in: true`).
 */
export function createBlindModeConfig(input: unknown): ZyloBlindModeConfig {
  const issues: WorldValidationIssue[] = [];
  if (!isPlainObject(input)) {
    throw new WorldValidationError([
      { path: 'blind_mode', code: 'INVALID_TYPE', message: 'Expected plain blind_mode object' },
    ]);
  }
  checkAllowedKeys(input, BLIND_MODE_KEYS, 'blind_mode', issues);
  requireBoolean(input, 'enabled', 'blind_mode', issues);
  optionalNonEmptyString(input, 'title', 'blind_mode', issues);
  optionalNonEmptyString(input, 'blurb', 'blind_mode', issues);
  const allowOptIn = checkOptionalBoolean(input, 'allow_player_opt_in', 'blind_mode', issues);
  const persistOnExport = checkOptionalBoolean(input, 'persist_on_export', 'blind_mode', issues);

  if (issues.length > 0) {
    throw new WorldValidationError(issues);
  }

  const title = typeof input['title'] === 'string' ? input['title'] : undefined;
  const blurb = typeof input['blurb'] === 'string' ? input['blurb'] : undefined;

  return deepFreeze({
    enabled: input['enabled'] as boolean,
    ...(title !== undefined ? { title } : {}),
    ...(blurb !== undefined ? { blurb } : {}),
    allow_player_opt_in: allowOptIn ?? true,
    persist_on_export: persistOnExport ?? true,
  });
}

/**
 * Resolves whether Blind Mode is active for the current view/export:
 * - Creator-marked blind world (`manifest.blind_mode.enabled === true`): always active.
 * - Non-blind world with `playerOptIn: true`: active unless creator set
 *   `allow_player_opt_in: false` (`oq_3`). Never mutates `manifest.json` or `BaseMap`.
 */
export function resolveBlindModeStatus(
  manifest: ZyloRulesetManifest | null | undefined,
  options?: { readonly playerOptIn?: boolean },
): BlindModeStatus {
  const cfg = manifest?.blind_mode ?? null;
  if (cfg?.enabled === true) {
    return deepFreeze({
      active: true,
      source: 'creator',
      opt_in_blocked: false,
      persist_on_export: cfg.persist_on_export !== false,
    });
  }
  if (options?.playerOptIn === true) {
    if (cfg?.allow_player_opt_in === false) {
      return deepFreeze({
        active: false,
        source: 'none',
        opt_in_blocked: true,
        persist_on_export: false,
      });
    }
    return deepFreeze({
      active: true,
      source: 'player_opt_in',
      opt_in_blocked: false,
      persist_on_export: true,
    });
  }
  return deepFreeze({
    active: false,
    source: 'none',
    opt_in_blocked: false,
    persist_on_export: false,
  });
}

export function isBlindModeActive(
  manifest: ZyloRulesetManifest | null | undefined,
  options?: { readonly playerOptIn?: boolean },
): boolean {
  return resolveBlindModeStatus(manifest, options).active;
}

function validateDiscoveredEntries(
  entries: readonly BlindDiscoveredEntry[] | undefined,
): readonly BlindDiscoveredEntry[] {
  if (entries === undefined) return [];
  if (!Array.isArray(entries)) {
    throw new WorldValidationError([
      {
        path: 'discoveredEntries',
        code: 'INVALID_TYPE',
        message: 'Expected array of BlindDiscoveredEntry objects',
      },
    ]);
  }
  const issues: WorldValidationIssue[] = [];
  const cleaned: BlindDiscoveredEntry[] = [];
  for (let i = 0; i < entries.length; i++) {
    const raw = entries[i];
    const basePath = `discoveredEntries[${i}]`;
    if (!isPlainObject(raw)) {
      issues.push({
        path: basePath,
        code: 'INVALID_TYPE',
        message: 'Expected plain discovered entry object',
      });
      continue;
    }
    checkAllowedKeys(raw, DISCOVERED_ENTRY_KEYS, basePath, issues);
    const label = requireNonEmptyString(raw, 'label', basePath, issues);
    const summary = requireNonEmptyString(raw, 'summary', basePath, issues);
    optionalSafeInt(raw, 'discovered_turn', basePath, 0, issues);
    const turn = typeof raw['discovered_turn'] === 'number' ? raw['discovered_turn'] : undefined;
    if (label !== null && summary !== null) {
      cleaned.push({
        label,
        summary,
        ...(turn !== undefined ? { discovered_turn: turn } : {}),
      });
    }
  }
  if (issues.length > 0) {
    throw new WorldValidationError(issues);
  }
  return cleaned;
}

function sanitizeSafeText(value: string | undefined, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : fallback;
}

/**
 * Projects a strictly spoiler-free player-facing view.
 *
 * Security invariant: NEVER reads `manifest.name`, `manifest.description`,
 * `baseMap.title`, `baseMap.nodes`, `currentReport`, `effectiveState`,
 * `receipts`, or `lockPresent` into the returned object. Even if those internal
 * structures contain full spoilers (e.g., Dracula novel spine & character cards),
 * zero characters from them can leak into `BlindPlayerWorldView`.
 */
export function projectBlindPlayerWorldView(
  params: ProjectBlindPlayerWorldViewParams,
): BlindPlayerWorldView {
  if (!isPlainObject(params)) {
    throw new WorldValidationError([
      { path: 'params', code: 'INVALID_TYPE', message: 'Expected plain params object' },
    ]);
  }
  const status = resolveBlindModeStatus(
    params.manifest,
    params.playerOptIn !== undefined ? { playerOptIn: params.playerOptIn } : undefined,
  );
  if (!status.active || status.source === 'none') {
    throw new WorldValidationError([
      {
        path: 'blind_mode',
        code: 'CROSS_FIELD_INVARIANT',
        message: status.opt_in_blocked
          ? 'Player blind-mode opt-in is disabled by creator manifest (allow_player_opt_in: false)'
          : 'Blind mode is not active for this manifest or projection request',
      },
    ]);
  }

  const tier = params.manifest
    ? getEffectiveDifficultyTier(params.manifest)
    : DEFAULT_DIFFICULTY_TIER;
  const cfg = params.manifest?.blind_mode ?? null;

  const title = sanitizeSafeText(
    cfg?.title ?? params.overrideTitle,
    DEFAULT_BLIND_TITLE,
  );
  const blurb = sanitizeSafeText(
    cfg?.blurb ?? params.overrideBlurb,
    DEFAULT_BLIND_BLURB,
  );
  const discoveredEntries = validateDiscoveredEntries(params.discoveredEntries);

  return deepFreeze({
    view_mode: 'blind_player',
    blind_mode: true,
    blind_source: status.source,
    title,
    blurb,
    difficulty_tier: tier,
    immersion_name: TIER_TO_IMMERSION[tier],
    receipts_visible: false,
    lock_visible: false,
    discovered_entries: discoveredEntries,
    notice: BLIND_MODE_NOTICE,
  });
}

function buildRedactedManifest(
  manifest: ZyloRulesetManifest,
  blindView: BlindPlayerWorldView,
): ZyloRulesetManifest {
  const safeBlind: ZyloBlindModeConfig = {
    enabled: true,
    title: blindView.title,
    blurb: blindView.blurb,
    allow_player_opt_in: manifest.blind_mode?.allow_player_opt_in ?? true,
    persist_on_export: true,
  };
  const redacted: Record<string, unknown> = {
    schema_version: manifest.schema_version,
    stage: manifest.stage,
    gravity: manifest.gravity,
    ...(manifest.difficulty_tier !== undefined
      ? { difficulty_tier: manifest.difficulty_tier }
      : {}),
    ...(manifest.immersion_policy !== undefined
      ? { immersion_policy: deepCloneJson(manifest.immersion_policy) }
      : {}),
    blind_mode: safeBlind,
    source_and_depth: deepCloneJson(manifest.source_and_depth),
    crystallization: deepCloneJson(manifest.crystallization),
    micro_checkpoint_trigger: deepCloneJson(manifest.micro_checkpoint_trigger),
    handoff_note_ttl_turns: manifest.handoff_note_ttl_turns,
    world_clock_mode: manifest.world_clock_mode,
    narration_guardrails: deepCloneJson(manifest.narration_guardrails),
    style_module: null,
    boundary_analysis: deepCloneJson(manifest.boundary_analysis),
  };
  return parseRulesetManifest(redacted);
}

/**
 * Redacts a portable `FileSystemWorldSnapshot` when Blind Mode applies
 * (`oq_1` resolution):
 * - Creator-marked blind world persists redaction on export by default
 *   (`persist_on_export !== false`), unless `creatorUnlock: true` is passed.
 * - Non-blind world can be exported spoiler-free via `playerOptIn: true`
 *   (unless creator set `allow_player_opt_in: false`).
 * - Redacted export removes `base_map`, `decisions`, `memories`, `episodes`,
 *   `receipts`, and creator `name`/`description`/`id`/`style_module`.
 */
export function shouldRedactSnapshotForExport(
  manifest: ZyloRulesetManifest | null | undefined,
  options?: BlindExportOptions,
): { readonly redact: boolean; readonly source: 'creator' | 'player_opt_in' | 'none' } {
  if (options?.creatorUnlock === true && options?.playerOptIn === true) {
    throw new WorldValidationError([
      {
        path: 'options',
        code: 'CROSS_FIELD_INVARIANT',
        message: 'Cannot pass both creatorUnlock=true and playerOptIn=true',
      },
    ]);
  }
  if (options?.creatorUnlock === true) {
    return { redact: false, source: 'none' };
  }
  const blindOpts =
    options?.playerOptIn !== undefined ? { playerOptIn: options.playerOptIn } : undefined;
  const status = resolveBlindModeStatus(manifest, blindOpts);
  if (status.opt_in_blocked) {
    throw new WorldValidationError([
      {
        path: 'blind_mode.allow_player_opt_in',
        code: 'CROSS_FIELD_INVARIANT',
        message: 'Player blind-mode opt-in is disabled by creator manifest (allow_player_opt_in: false)',
      },
    ]);
  }
  if (!status.active) {
    return { redact: false, source: 'none' };
  }
  if (status.source === 'creator' && !status.persist_on_export && options?.playerOptIn !== true) {
    return { redact: false, source: 'none' };
  }
  return { redact: true, source: status.source };
}

export function projectBlindExportSnapshot<TSnapshot extends BlindExportSnapshotInput>(
  snapshot: TSnapshot,
  options?: BlindExportOptions,
): TSnapshot & {
  readonly blind_redacted?: true;
  readonly blind_projection?: BlindPlayerWorldView;
} {
  const decision = shouldRedactSnapshotForExport(snapshot.manifest, options);
  if (!decision.redact) {
    return deepCloneJson(snapshot);
  }
  const blindView = projectBlindPlayerWorldView({
    manifest: snapshot.manifest,
    ...(options?.playerOptIn !== undefined ? { playerOptIn: options.playerOptIn } : {}),
  });
  const redactedManifest = snapshot.manifest
    ? buildRedactedManifest(snapshot.manifest, blindView)
    : null;

  return deepFreeze({
    format: 'zylo_fs_snapshot_v1',
    exported_at: snapshot.exported_at,
    manifest: redactedManifest,
    base_map: null,
    decisions: [],
    memories: [],
    episodes: [],
    receipts: [],
    blind_redacted: true as const,
    blind_projection: blindView,
  }) as unknown as TSnapshot & {
    readonly blind_redacted?: true;
    readonly blind_projection?: BlindPlayerWorldView;
  };
}
