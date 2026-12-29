import { ZyloDevError } from './errors.js';
import { parseSafeJsonText, type ProviderContentTier } from './profile-core.js';
import { isPlainObject } from './renderer.js';
import type { VectorSearchHit } from './vector-core.js';

export const PROMPT_CONFIG_SCHEMA_VERSION = '1.0.0' as const;
export const DEFAULT_HABIT7_TARGET_WORDS = 475;
export const DEFAULT_HABIT7_MIN_SOFT_WORDS = 200;
export const DEFAULT_HABIT7_MAX_SOFT_WORDS = 1500;
const MAX_SUGGESTION_RULES = 100;
const MAX_CHARACTER_PROFILES = 200;
const MAX_TEXT_FIELD = 4000;

const SECRET_VALUE_RE = /\b(?:sk-[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}|ghp_[A-Za-z0-9]{20,}|Bearer\s+[A-Za-z0-9._-]{16,})/i;

function assertNoInlineSecret(text: string, label: string): void {
  if (SECRET_VALUE_RE.test(text)) {
    throw new ZyloDevError('RAW_SECRET_FORBIDDEN', `${label} must not embed API keys or bearer tokens`);
  }
}

function validateStringList(raw: unknown, label: string, maxItems = 64, maxLen = 512): string[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > maxItems) {
    throw new ZyloDevError('INVALID_PROMPT_CONFIG', `${label} must be an array of up to ${maxItems} strings`);
  }
  const out: string[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (typeof item !== 'string' || item.trim().length === 0 || item.length > maxLen) {
      throw new ZyloDevError('INVALID_PROMPT_CONFIG', `${label}[${i}] must be a non-empty string (max ${maxLen} chars)`);
    }
    assertNoInlineSecret(item, `${label}[${i}]`);
    out.push(item.trim());
  }
  return out;
}

// ---------------------------------------------------------------------------
// Habit #7 Dynamic Pacing (soft target only — NEVER an engine rejection cap)
// ---------------------------------------------------------------------------

export interface Habit7PacingConfig {
  readonly enabled: boolean;
  readonly target_words: number;
  readonly min_soft_words: number;
  readonly max_soft_words: number;
  readonly genre?: string;
  readonly episode_boundary_refresh?: boolean;
}

export function buildDefaultHabit7Pacing(overrides?: Partial<Habit7PacingConfig>): Habit7PacingConfig {
  const minSoft = overrides?.min_soft_words ?? DEFAULT_HABIT7_MIN_SOFT_WORDS;
  const maxSoft = overrides?.max_soft_words ?? DEFAULT_HABIT7_MAX_SOFT_WORDS;
  const target = overrides?.target_words ?? DEFAULT_HABIT7_TARGET_WORDS;
  return validateHabit7Pacing({
    enabled: overrides?.enabled ?? true,
    target_words: target,
    min_soft_words: minSoft,
    max_soft_words: maxSoft,
    ...(overrides?.genre !== undefined ? { genre: overrides.genre } : {}),
    ...(overrides?.episode_boundary_refresh !== undefined
      ? { episode_boundary_refresh: overrides.episode_boundary_refresh }
      : {}),
  });
}

export function validateHabit7Pacing(raw: unknown): Habit7PacingConfig {
  if (!isPlainObject(raw)) {
    throw new ZyloDevError('INVALID_PROMPT_CONFIG', 'Habit #7 pacing config must be a plain object');
  }
  const enabled = raw['enabled'] ?? true;
  if (typeof enabled !== 'boolean') {
    throw new ZyloDevError('INVALID_PROMPT_CONFIG', 'pacing.enabled must be a boolean');
  }
  const minSoft = raw['min_soft_words'] ?? DEFAULT_HABIT7_MIN_SOFT_WORDS;
  const maxSoft = raw['max_soft_words'] ?? DEFAULT_HABIT7_MAX_SOFT_WORDS;
  const target = raw['target_words'] ?? DEFAULT_HABIT7_TARGET_WORDS;
  if (
    typeof minSoft !== 'number' || !Number.isSafeInteger(minSoft) || minSoft < 50 || minSoft > 5000 ||
    typeof maxSoft !== 'number' || !Number.isSafeInteger(maxSoft) || maxSoft < minSoft || maxSoft > 8000 ||
    typeof target !== 'number' || !Number.isSafeInteger(target) || target < minSoft || target > maxSoft
  ) {
    throw new ZyloDevError(
      'INVALID_PROMPT_CONFIG',
      'pacing word bounds must satisfy 50 <= min_soft_words <= target_words <= max_soft_words <= 8000',
    );
  }
  const genre = raw['genre'];
  if (genre !== undefined && (typeof genre !== 'string' || genre.trim().length === 0 || genre.length > 100)) {
    throw new ZyloDevError('INVALID_PROMPT_CONFIG', 'pacing.genre must be a non-empty string (max 100 chars)');
  }
  const epRefresh = raw['episode_boundary_refresh'];
  if (epRefresh !== undefined && typeof epRefresh !== 'boolean') {
    throw new ZyloDevError('INVALID_PROMPT_CONFIG', 'pacing.episode_boundary_refresh must be a boolean');
  }
  return {
    enabled,
    target_words: target,
    min_soft_words: minSoft,
    max_soft_words: maxSoft,
    ...(genre !== undefined ? { genre: genre.trim() } : {}),
    ...(epRefresh !== undefined ? { episode_boundary_refresh: epRefresh } : {}),
  };
}

export function formatHabit7PacingDirective(pacing: Habit7PacingConfig, isEpisodeBoundary = false): string {
  if (!pacing.enabled) return '';
  const genrePart = pacing.genre ? ` Genre context: ${pacing.genre}.` : '';
  const boundaryPart =
    isEpisodeBoundary || pacing.episode_boundary_refresh
      ? ' Episode boundary refresh active: treat this scene as a clean context window anchored strictly to current state.'
      : '';
  return (
    `Pacing target (Habit #7, soft guidance only, never a hard cutoff): aim near ~${pacing.target_words} words ` +
    `(dynamic range roughly ${pacing.min_soft_words}-${pacing.max_soft_words} words depending on scene intensity, dialogue tempo, and genre).` +
    genrePart +
    boundaryPart
  );
}

// ---------------------------------------------------------------------------
// Suggestion Box (persistent genre/situation writing rules outside base_map)
// ---------------------------------------------------------------------------

export interface SuggestionBoxRule {
  readonly id: string;
  readonly rule: string;
  readonly enabled: boolean;
  readonly genres?: readonly string[];
  readonly situations?: readonly string[];
  readonly priority?: number;
}

export interface SuggestionBoxConfig {
  readonly schema_version: typeof PROMPT_CONFIG_SCHEMA_VERSION;
  readonly rules: readonly SuggestionBoxRule[];
}

export function validateSuggestionBoxConfig(raw: unknown): SuggestionBoxConfig {
  if (!isPlainObject(raw)) {
    throw new ZyloDevError('INVALID_PROMPT_CONFIG', 'Suggestion Box config must be a plain object');
  }
  if (raw['schema_version'] !== undefined && raw['schema_version'] !== PROMPT_CONFIG_SCHEMA_VERSION) {
    throw new ZyloDevError(
      'INVALID_PROMPT_CONFIG',
      `Unsupported Suggestion Box schema_version "${String(raw['schema_version'])}"`,
    );
  }
  const rulesRaw = raw['rules'];
  if (!Array.isArray(rulesRaw) || rulesRaw.length > MAX_SUGGESTION_RULES) {
    throw new ZyloDevError('INVALID_PROMPT_CONFIG', `Suggestion Box rules must be an array (max ${MAX_SUGGESTION_RULES})`);
  }
  const seenIds = new Set<string>();
  const rules: SuggestionBoxRule[] = [];
  for (let i = 0; i < rulesRaw.length; i++) {
    const item = rulesRaw[i];
    if (!isPlainObject(item)) {
      throw new ZyloDevError('INVALID_PROMPT_CONFIG', `rules[${i}] must be a plain object`);
    }
    const id = item['id'];
    if (typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(id)) {
      throw new ZyloDevError('INVALID_PROMPT_CONFIG', `rules[${i}].id must be a safe identifier (1-64 chars)`);
    }
    if (seenIds.has(id)) {
      throw new ZyloDevError('INVALID_PROMPT_CONFIG', `Duplicate Suggestion Box rule id "${id}"`);
    }
    seenIds.add(id);
    const rule = item['rule'];
    if (typeof rule !== 'string' || rule.trim().length === 0 || rule.length > MAX_TEXT_FIELD) {
      throw new ZyloDevError('INVALID_PROMPT_CONFIG', `rules[${i}].rule must be a non-empty string (max ${MAX_TEXT_FIELD} chars)`);
    }
    assertNoInlineSecret(rule, `rules[${i}].rule`);
    const enabled = item['enabled'] ?? true;
    if (typeof enabled !== 'boolean') {
      throw new ZyloDevError('INVALID_PROMPT_CONFIG', `rules[${i}].enabled must be a boolean`);
    }
    const genres = item['genres'] !== undefined ? validateStringList(item['genres'], `rules[${i}].genres`, 32, 64) : undefined;
    const situations =
      item['situations'] !== undefined ? validateStringList(item['situations'], `rules[${i}].situations`, 32, 64) : undefined;
    const priorityRaw = item['priority'];
    if (
      priorityRaw !== undefined &&
      (typeof priorityRaw !== 'number' || !Number.isSafeInteger(priorityRaw) || priorityRaw < 0 || priorityRaw > 100)
    ) {
      throw new ZyloDevError('INVALID_PROMPT_CONFIG', `rules[${i}].priority must be an integer between 0 and 100`);
    }
    rules.push({
      id,
      rule: rule.trim(),
      enabled,
      ...(genres !== undefined ? { genres } : {}),
      ...(situations !== undefined ? { situations } : {}),
      ...(priorityRaw !== undefined ? { priority: priorityRaw } : {}),
    });
  }
  return { schema_version: PROMPT_CONFIG_SCHEMA_VERSION, rules };
}

export function parseSuggestionBoxJson(rawText: string): SuggestionBoxConfig {
  return validateSuggestionBoxConfig(parseSafeJsonText(rawText, 'suggestion_box.json'));
}

export function selectSuggestionBoxRules(
  config: SuggestionBoxConfig,
  context?: { genre?: string; situation?: string },
): SuggestionBoxRule[] {
  const genreLower = context?.genre?.trim().toLowerCase() ?? '';
  const situationLower = context?.situation?.trim().toLowerCase() ?? '';
  return config.rules
    .filter((r) => {
      if (!r.enabled) return false;
      if (r.genres && r.genres.length > 0) {
        if (!genreLower || !r.genres.some((g) => g.toLowerCase() === genreLower)) return false;
      }
      if (r.situations && r.situations.length > 0) {
        if (!situationLower || !r.situations.some((s) => s.toLowerCase() === situationLower)) return false;
      }
      return true;
    })
    .sort((a, b) => (b.priority ?? 50) - (a.priority ?? 50) || a.id.localeCompare(b.id));
}

// ---------------------------------------------------------------------------
// Per-Character Profiles (outside immutable base_map.json; active-in-scene only)
// ---------------------------------------------------------------------------

export interface CharacterProfile {
  readonly character_id: string;
  readonly name: string;
  readonly voice: string;
  readonly knowledge_known: readonly string[];
  readonly knowledge_unknown: readonly string[];
  readonly imperfection_rules: readonly string[];
  readonly aliases?: readonly string[];
}

export interface CharacterProfileRegistry {
  readonly schema_version: typeof PROMPT_CONFIG_SCHEMA_VERSION;
  readonly characters: readonly CharacterProfile[];
}

export function validateCharacterProfileRegistry(raw: unknown): CharacterProfileRegistry {
  if (!isPlainObject(raw)) {
    throw new ZyloDevError('INVALID_PROMPT_CONFIG', 'Character profile registry must be a plain object');
  }
  if (raw['schema_version'] !== undefined && raw['schema_version'] !== PROMPT_CONFIG_SCHEMA_VERSION) {
    throw new ZyloDevError(
      'INVALID_PROMPT_CONFIG',
      `Unsupported character profile schema_version "${String(raw['schema_version'])}"`,
    );
  }
  const charsRaw = raw['characters'];
  if (!Array.isArray(charsRaw) || charsRaw.length > MAX_CHARACTER_PROFILES) {
    throw new ZyloDevError(
      'INVALID_PROMPT_CONFIG',
      `characters must be an array (max ${MAX_CHARACTER_PROFILES})`,
    );
  }
  const seenIds = new Set<string>();
  const characters: CharacterProfile[] = [];
  for (let i = 0; i < charsRaw.length; i++) {
    const item = charsRaw[i];
    if (!isPlainObject(item)) {
      throw new ZyloDevError('INVALID_PROMPT_CONFIG', `characters[${i}] must be a plain object`);
    }
    const charId = item['character_id'];
    if (typeof charId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(charId)) {
      throw new ZyloDevError('INVALID_PROMPT_CONFIG', `characters[${i}].character_id must be a safe identifier`);
    }
    if (seenIds.has(charId)) {
      throw new ZyloDevError('INVALID_PROMPT_CONFIG', `Duplicate character_id "${charId}"`);
    }
    seenIds.add(charId);
    const name = item['name'];
    if (typeof name !== 'string' || name.trim().length === 0 || name.length > 120) {
      throw new ZyloDevError('INVALID_PROMPT_CONFIG', `characters[${i}].name must be a non-empty string`);
    }
    assertNoInlineSecret(name, `characters[${i}].name`);
    const voice = item['voice'];
    if (typeof voice !== 'string' || voice.trim().length === 0 || voice.length > 1000) {
      throw new ZyloDevError('INVALID_PROMPT_CONFIG', `characters[${i}].voice must be a non-empty string (max 1000 chars)`);
    }
    assertNoInlineSecret(voice, `characters[${i}].voice`);
    const aliases =
      item['aliases'] !== undefined ? validateStringList(item['aliases'], `characters[${i}].aliases`, 16, 100) : undefined;
    characters.push({
      character_id: charId,
      name: name.trim(),
      voice: voice.trim(),
      knowledge_known: validateStringList(item['knowledge_known'], `characters[${i}].knowledge_known`, 64, 512),
      knowledge_unknown: validateStringList(item['knowledge_unknown'], `characters[${i}].knowledge_unknown`, 64, 512),
      imperfection_rules: validateStringList(item['imperfection_rules'], `characters[${i}].imperfection_rules`, 32, 512),
      ...(aliases !== undefined ? { aliases } : {}),
    });
  }
  return { schema_version: PROMPT_CONFIG_SCHEMA_VERSION, characters };
}

export function parseCharacterProfilesJson(rawText: string): CharacterProfileRegistry {
  return validateCharacterProfileRegistry(parseSafeJsonText(rawText, 'character_profiles.json'));
}

/**
 * Selects ONLY active-in-scene characters for prompt injection so off-screen
 * characters never pollute the narrator's turn context (mem_phase2_character_config_offscreen).
 */
export function selectActiveCharacterProfiles(
  registry: CharacterProfileRegistry,
  activeCharacterIds?: readonly string[],
): CharacterProfile[] {
  if (!activeCharacterIds || activeCharacterIds.length === 0) return [];
  const wanted = new Set(activeCharacterIds.map((id) => id.trim().toLowerCase()).filter(Boolean));
  if (wanted.size === 0) return [];
  return registry.characters.filter((c) => {
    if (wanted.has(c.character_id.toLowerCase())) return true;
    if (wanted.has(c.name.toLowerCase())) return true;
    if (c.aliases?.some((a) => wanted.has(a.toLowerCase()))) return true;
    return false;
  });
}

// ---------------------------------------------------------------------------
// Dual-Projection View Filtering (mem_7a07ef93)
// ---------------------------------------------------------------------------

export interface DualProjectionResult {
  readonly hits: VectorSearchHit[];
  readonly clinicalProjectedIds: string[];
  readonly withheldHitIds: string[];
}

/**
 * Enforces mem_7a07ef93 Dual-Projection keyed by the active provider's content tier:
 * - `permissive` (default local uncensored): keeps `full_detail` when present.
 * - `standard` / `strict` (cloud/frontier models): replaces text with `clinical_summary`
 *   and strips `full_detail` from metadata. Entries marked `mature: true` or
 *   `projection_tier: 'permissive_only'` without a `clinical_summary` are withheld so
 *   raw explicit content never enters a strict model's context window.
 */
export function filterVectorHitsByProviderTier(
  hits: readonly VectorSearchHit[],
  providerTier: ProviderContentTier,
): DualProjectionResult {
  const out: VectorSearchHit[] = [];
  const clinicalProjectedIds: string[] = [];
  const withheldHitIds: string[] = [];

  for (const hit of hits) {
    const meta = hit.metadata ?? {};
    const fullDetail = typeof meta['full_detail'] === 'string' && meta['full_detail'].trim().length > 0
      ? meta['full_detail']
      : null;
    const clinicalSummary =
      typeof meta['clinical_summary'] === 'string' && meta['clinical_summary'].trim().length > 0
        ? meta['clinical_summary']
        : null;
    const isMature =
      meta['mature'] === true ||
      meta['explicit'] === true ||
      meta['projection_tier'] === 'permissive_only' ||
      fullDetail !== null;

    if (providerTier === 'permissive') {
      if (fullDetail !== null) {
        out.push({ ...hit, text: fullDetail });
      } else {
        out.push(hit);
      }
      continue;
    }

    // standard or strict provider tier
    if (!isMature) {
      out.push(hit);
      continue;
    }
    if (clinicalSummary !== null) {
      const cleanMeta: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(meta)) {
        if (k === 'full_detail' || k === 'raw_explicit_text' || k === 'explicit_detail') continue;
        cleanMeta[k] = v;
      }
      cleanMeta['projected_as'] = 'clinical_summary';
      clinicalProjectedIds.push(hit.id);
      out.push({
        ...hit,
        text: clinicalSummary,
        metadata: cleanMeta,
      });
      continue;
    }

    // Mature entry lacks a clinical summary -> withhold from strict/standard model completely.
    withheldHitIds.push(hit.id);
  }

  return { hits: out, clinicalProjectedIds, withheldHitIds };
}

// ---------------------------------------------------------------------------
// Combined Turn Prompt Composer
// ---------------------------------------------------------------------------

export interface PromptOrchestrationInput {
  readonly baseMapId: string;
  readonly stage: string;
  readonly gravity: string;
  readonly ladder: string;
  readonly taskClass: string;
  readonly pacing?: Habit7PacingConfig;
  readonly isEpisodeBoundary?: boolean;
  readonly suggestionBox?: SuggestionBoxConfig;
  readonly genre?: string;
  readonly situation?: string;
  readonly characterProfiles?: CharacterProfileRegistry;
  readonly activeCharacterIds?: readonly string[];
  readonly extraDirectives?: readonly string[];
}

export interface ComposedPromptResult {
  readonly systemContext: string;
  readonly injectedRuleIds: readonly string[];
  readonly injectedCharacterIds: readonly string[];
  readonly pacingApplied: boolean;
}

export function composeTurnSystemContext(input: PromptOrchestrationInput): ComposedPromptResult {
  const sections: string[] = [
    `Zylo Engine canon lock: world_id=${input.baseMapId}, stage=${input.stage}, gravity=${input.gravity}.`,
    `Ladder tier: ${input.ladder}. Task class: ${input.taskClass}.`,
    'Base Map and Current Report facts are immutable and authoritative. Do not invent contradictions.',
  ];

  const pacingConfig = input.pacing ?? buildDefaultHabit7Pacing(
    input.genre !== undefined ? { genre: input.genre } : undefined,
  );
  const pacingDirective = formatHabit7PacingDirective(pacingConfig, input.isEpisodeBoundary === true);
  if (pacingDirective) {
    sections.push(pacingDirective);
  }

  const injectedRuleIds: string[] = [];
  if (input.suggestionBox) {
    const matchedRules = selectSuggestionBoxRules(input.suggestionBox, {
      ...(input.genre !== undefined ? { genre: input.genre } : {}),
      ...(input.situation !== undefined ? { situation: input.situation } : {}),
    });
    if (matchedRules.length > 0) {
      for (const r of matchedRules) injectedRuleIds.push(r.id);
      sections.push(
        `Suggestion Box writing rules:\n${matchedRules.map((r) => `- [${r.id}] ${r.rule}`).join('\n')}`,
      );
    }
  }

  const injectedCharacterIds: string[] = [];
  if (input.characterProfiles) {
    const activeChars = selectActiveCharacterProfiles(input.characterProfiles, input.activeCharacterIds);
    if (activeChars.length > 0) {
      const blocks: string[] = [];
      for (const ch of activeChars) {
        injectedCharacterIds.push(ch.character_id);
        const lines: string[] = [
          `Character ${ch.name} (${ch.character_id}):`,
          `  voice: ${ch.voice}`,
        ];
        if (ch.knowledge_known.length > 0) {
          lines.push(`  knows: ${ch.knowledge_known.join('; ')}`);
        }
        if (ch.knowledge_unknown.length > 0) {
          lines.push(`  does_not_know: ${ch.knowledge_unknown.join('; ')}`);
        }
        if (ch.imperfection_rules.length > 0) {
          lines.push(`  imperfections: ${ch.imperfection_rules.join('; ')}`);
        }
        blocks.push(lines.join('\n'));
      }
      sections.push(
        'Active-in-scene character profiles (dialogue may misremember or lie, but Base Map + Current Report remain canonical truth):\n' +
          blocks.join('\n'),
      );
    }
  }

  if (input.extraDirectives && input.extraDirectives.length > 0) {
    for (const d of input.extraDirectives) {
      const trimmed = d.trim();
      if (trimmed) sections.push(trimmed);
    }
  }

  return {
    systemContext: sections.join('\n\n'),
    injectedRuleIds,
    injectedCharacterIds,
    pacingApplied: Boolean(pacingDirective),
  };
}
