import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  DEFAULT_BLIND_BLURB,
  DEFAULT_BLIND_TITLE,
  DEFAULT_DIFFICULTY_TIER,
  DIFFICULTY_TIER_PRESETS,
  FileSystemPcmStore,
  IMMERSION_TO_TIER,
  InMemoryPcmStore,
  RULESET_PRESETS,
  TIER_TO_IMMERSION,
  ZYLO_CANON_ADHERENCE_LEVELS,
  ZYLO_DIFFICULTY_TIERS,
  ZYLO_DIVERGENCE_TOLERANCES,
  ZYLO_IMMERSION_NAMES,
  ZYLO_PACING_SOURCES,
  ZYLO_RIPPLE_RADII,
  ZYLO_RULESET_MANIFEST_JSON_SCHEMA,
  ZYLO_TIER_CRYSTALLIZATION_MODES,
  ZyloRulesetManifestValidationError,
  WorldValidationError,
  commitOverlayEntry,
  createBaseMap,
  createBlindModeConfig,
  createCurrentReport,
  evaluateCrystallization,
  evaluateDivergenceForManifest,
  getActiveDivergences,
  getDifficultyTierSpec,
  getEffectiveDifficultyTier,
  getEffectiveImmersionPolicy,
  getLineageDiffs,
  isBlindModeActive,
  mergeEffectiveWorldState,
  parseDifficultyTier,
  parseRulesetManifest,
  processCrystallization,
  projectBlindExportSnapshot,
  projectBlindPlayerWorldView,
  resolveBlindModeStatus,
  resolveRulesetManifest,
  resolveRulesetManifestForTier,
  shouldCrystallizeAtMoment,
  validateEvent,
  validateRulesetManifest,
  type BaseMap,
  type ZyloRulesetManifest,
} from '../src/index.js';
import { createNodeFsAdapter } from '../cli/node-fs.js';

const execFileAsync = promisify(execFile);
const REPO_ROOT = process.cwd();
const CLI_ENTRY = path.join(REPO_ROOT, 'dist-cli', 'cli', 'run.js');
const CORPUS_DIR = path.join(REPO_ROOT, 'zylo-dev', 'tests', '__g1_corpus__');

const DRACULA_SPOILER_TERMS = [
  'Carfax',
  'Demeter',
  'Whitby',
  'bloofer',
  'brides',
  'Székely',
  'Renfield',
  'kukri',
  'earth-box',
  'Bistritz',
  'Van Helsing',
  'Lucy',
  'Westenra',
  'Mina',
  'Harker',
  'Varna',
  'Purfleet',
  'Czarina',
  'Quincey',
  'Holmwood',
  'Dracula',
  'Borgo',
  'rcpt_',
  'bmap_',
  'dec_',
  'mem_',
  '.zylo_lock',
  'lock_present',
  'base_map_id',
  'divergence_count',
  'decision_count',
  'receipt_count',
  'active_memory_count',
] as const;

const FORBIDDEN_FILM_PATTERNS = [
  'oceans of time',
  'reincarnation romance',
  'sunlight disintegration',
] as const;

interface DraculaCorpus {
  readonly spine: string;
  readonly draculaCard: { data: Record<string, unknown> };
  readonly minaCard: { data: Record<string, unknown> };
  readonly encounters: string;
  readonly castleWiki: string;
  readonly timelineWiki: string;
  readonly rulesWiki: string;
}

async function loadDraculaCorpus(): Promise<DraculaCorpus> {
  const [spine, draculaRaw, minaRaw, encounters, castleWiki, timelineWiki, rulesWiki] =
    await Promise.all([
      fs.readFile(path.join(CORPUS_DIR, 'storyline', 'canon-spine.md'), 'utf8'),
      fs.readFile(path.join(CORPUS_DIR, 'cards', 'count-dracula.v3.json'), 'utf8'),
      fs.readFile(path.join(CORPUS_DIR, 'cards', 'mina-murray.v2.json'), 'utf8'),
      fs.readFile(path.join(CORPUS_DIR, 'perchance', 'gothic-encounters.txt'), 'utf8'),
      fs.readFile(path.join(CORPUS_DIR, 'wiki', 'castle-dracula.md'), 'utf8'),
      fs.readFile(path.join(CORPUS_DIR, 'wiki', 'timeline-1897.md'), 'utf8'),
      fs.readFile(path.join(CORPUS_DIR, 'wiki', 'vampire-canon-rules.md'), 'utf8'),
    ]);
  return {
    spine,
    draculaCard: JSON.parse(draculaRaw) as { data: Record<string, unknown> },
    minaCard: JSON.parse(minaRaw) as { data: Record<string, unknown> },
    encounters,
    castleWiki,
    timelineWiki,
    rulesWiki,
  };
}

function buildDraculaBaseMap(corpus: DraculaCorpus): BaseMap {
  return createBaseMap({
    schema_version: '1.0.0',
    base_map_id: 'bmap_dracula_1897_v1',
    project_id: 'proj_dracula_g2_prep',
    version: 1,
    title: 'Dracula (1897) — Novel Canon Spine',
    created_at: '2026-12-27T11:00:00.000Z',
    nodes: {
      node_harker_escape: {
        node_id: 'node_harker_escape',
        kind: 'event',
        target_path: 'events.r1_harker_escape',
        title: 'Harker escapes Castle Dracula',
        structural: true,
        data: {
          default_canon: 'Harker scales the walls past the three brides and earth-box; escapes.',
          departure: '3 May 1897 Bistritz -> Borgo Pass',
        },
      },
      node_demeter_landing: {
        node_id: 'node_demeter_landing',
        kind: 'event',
        target_path: 'events.r2_demeter_landing',
        title: 'Demeter runs ashore at Whitby',
        structural: true,
        data: {
          port: 'Whitby',
          origin: 'Varna',
          date: '8 August 1897',
          cargo_boxes: 50,
        },
      },
      node_lucy_fate: {
        node_id: 'node_lucy_fate',
        kind: 'event',
        target_path: 'events.r3_lucy_fate',
        title: 'Lucy Westenra turns into the bloofer lady',
        structural: true,
        data: {
          outcome: 'dies_and_turns',
          stake_by: 'Arthur Holmwood',
          mentor: 'Van Helsing',
        },
      },
      node_mina_link: {
        node_id: 'node_mina_link',
        kind: 'event',
        target_path: 'events.r4_mina_link',
        title: 'Mina telepathic link exploited',
        structural: true,
        data: {
          status: 'exploited_at_dawn_and_dusk',
          scar: 'sacred wafer burn on forehead',
        },
      },
      node_count_dracula: {
        node_id: 'node_count_dracula',
        kind: 'character',
        target_path: 'characters.count_dracula',
        title: 'Count Dracula',
        structural: true,
        data: {
          description: String(corpus.draculaCard.data['description']),
          first_mes: String(corpus.draculaCard.data['first_mes']),
          system_prompt: String(corpus.draculaCard.data['system_prompt']),
          estate: 'Carfax Abbey, Purfleet',
          thrall: 'Renfield',
        },
      },
      node_mina_murray: {
        node_id: 'node_mina_murray',
        kind: 'character',
        target_path: 'characters.mina_murray',
        title: 'Mina Murray',
        structural: true,
        data: {
          description: String(corpus.minaCard.data['description']),
          first_mes: String(corpus.minaCard.data['first_mes']),
        },
      },
      node_vampire_rules: {
        node_id: 'node_vampire_rules',
        kind: 'world_fact',
        target_path: 'rules.vampire_canon',
        title: 'Vampire Canon Rules (1897)',
        structural: true,
        data: {
          daylight: 'weakens_does_not_destroy',
          death_weapon: 'kukri_and_bowie_knife',
          flight_ship: 'Czarina Catherine',
          final_ally: 'Quincey Morris',
          rules_excerpt: corpus.rulesWiki.slice(0, 240),
        },
      },
      node_castle_dracula: {
        node_id: 'node_castle_dracula',
        kind: 'location',
        target_path: 'locations.castle_dracula',
        title: 'Castle Dracula & Borgo Pass',
        structural: true,
        data: {
          wiki_excerpt: corpus.castleWiki.slice(0, 240),
          timeline_excerpt: corpus.timelineWiki.slice(0, 200),
          encounters_excerpt: corpus.encounters.slice(0, 120),
          spine_excerpt: corpus.spine.slice(0, 180),
        },
      },
    },
  });
}

function assertNoLeakedTerms(value: unknown, terms: readonly string[], label: string): void {
  const serialized = JSON.stringify(value).toLowerCase();
  for (const term of terms) {
    assert.equal(
      serialized.includes(term.toLowerCase()),
      false,
      `Spoiler/internal leak detected in ${label}: found forbidden term "${term}"`,
    );
  }
}

async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'zylo-ladder-blind-'));
  try {
    return await fn(dir);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}

function assertDeepFrozen(value: unknown, pathLabel = 'root'): void {
  if (value === null || typeof value !== 'object') return;
  assert.equal(Object.isFrozen(value), true, `Expected ${pathLabel} to be frozen`);
  for (const key of Object.keys(value as Record<string, unknown>)) {
    assertDeepFrozen((value as Record<string, unknown>)[key], `${pathLabel}.${key}`);
  }
}

describe('5-Level Difficulty/Immersion Ladder & Blind Mode (task_e187260d)', () => {
  describe('Difficulty/Immersion Ladder contract, defaults, presets & schema parity', () => {
    it('pins exact dial combinations for all 5 tiers (L1-L5) with L3 Immersive default', () => {
      assert.equal(DEFAULT_DIFFICULTY_TIER, 'L3');
      assert.equal(getDifficultyTierSpec().tier, 'L3');
      assert.equal(getDifficultyTierSpec().name, 'immersive');
      assert.equal(getEffectiveDifficultyTier(RULESET_PRESETS.immersive_world), 'L3');
      assert.deepEqual(
        getEffectiveImmersionPolicy(RULESET_PRESETS.immersive_world),
        DIFFICULTY_TIER_PRESETS.L3.immersion_policy,
      );
      assert.equal(resolveRulesetManifestForTier().difficulty_tier, 'L3');

      assertDeepFrozen(DIFFICULTY_TIER_PRESETS, 'DIFFICULTY_TIER_PRESETS');
      assertDeepFrozen(IMMERSION_TO_TIER, 'IMMERSION_TO_TIER');
      assertDeepFrozen(TIER_TO_IMMERSION, 'TIER_TO_IMMERSION');

      const expected: Record<
        (typeof ZYLO_DIFFICULTY_TIERS)[number],
        {
          name: (typeof ZYLO_IMMERSION_NAMES)[number];
          adherence: string;
          tolerance: string;
          crysMode: string;
          ripple: string;
          pacing: string;
          crysPolicy: string;
        }
      > = {
        L1: {
          name: 'casual',
          adherence: 'low',
          tolerance: 'high',
          crysMode: 'off_or_minimal',
          ripple: 'local',
          pacing: 'player_driven',
          crysPolicy: 'off',
        },
        L2: {
          name: 'guided',
          adherence: 'medium',
          tolerance: 'medium',
          crysMode: 'major_beats',
          ripple: 'regional',
          pacing: 'episode_suggested',
          crysPolicy: 'structural_only',
        },
        L3: {
          name: 'immersive',
          adherence: 'high',
          tolerance: 'medium',
          crysMode: 'episode_boundaries',
          ripple: 'full',
          pacing: 'episode_boundaries',
          crysPolicy: 'personal_and_props',
        },
        L4: {
          name: 'strict',
          adherence: 'very_high',
          tolerance: 'low',
          crysMode: 'scene_level',
          ripple: 'deep',
          pacing: 'episode_strict',
          crysPolicy: 'strict',
        },
        L5: {
          name: 'matrix',
          adherence: 'maximum',
          tolerance: 'zero',
          crysMode: 'continuous',
          ripple: 'total',
          pacing: 'engine_controlled',
          crysPolicy: 'strict',
        },
      };

      for (const tier of ZYLO_DIFFICULTY_TIERS) {
        const exp = expected[tier];
        const spec = DIFFICULTY_TIER_PRESETS[tier];
        assert.equal(spec.tier, tier);
        assert.equal(spec.name, exp.name);
        assert.equal(IMMERSION_TO_TIER[exp.name], tier);
        assert.equal(TIER_TO_IMMERSION[tier], exp.name);
        assert.equal(spec.immersion_policy.canon_adherence_level, exp.adherence);
        assert.equal(spec.immersion_policy.divergence_tolerance, exp.tolerance);
        assert.equal(spec.immersion_policy.crystallization_mode, exp.crysMode);
        assert.equal(spec.immersion_policy.ripple_radius, exp.ripple);
        assert.equal(spec.immersion_policy.pacing_source, exp.pacing);
        assert.equal(spec.crystallization.policy, exp.crysPolicy);

        const resolvedById = resolveRulesetManifestForTier(tier);
        const resolvedByName = resolveRulesetManifestForTier(exp.name);
        assert.deepEqual(resolvedById, resolvedByName);
        assert.equal(validateRulesetManifest(resolvedById).ok, true);
      }
      assert.equal(DIFFICULTY_TIER_PRESETS.L5.micro_checkpoint_trigger.mode, 'turns');
      assert.equal(DIFFICULTY_TIER_PRESETS.L5.micro_checkpoint_trigger.turn_interval, 1);
      assert.equal(DIFFICULTY_TIER_PRESETS.L5.crystallization.require_relevance_filter, false);
    });

    it('supports case-insensitive tier parsing, power-user overrides, and strict error paths', () => {
      assert.equal(parseDifficultyTier('l1'), 'L1');
      assert.equal(parseDifficultyTier('  MATRIX '), 'L5');
      assert.equal(parseDifficultyTier('Strict'), 'L4');
      assert.equal(parseDifficultyTier('guided'), 'L2');

      assert.throws(
        () => parseDifficultyTier(3),
        (err: unknown) =>
          err instanceof ZyloRulesetManifestValidationError &&
          err.issues.some((i) => i.code === 'INVALID_TYPE'),
      );
      assert.throws(
        () => parseDifficultyTier('   '),
        (err: unknown) =>
          err instanceof ZyloRulesetManifestValidationError &&
          err.issues.some((i) => i.code === 'EMPTY_STRING'),
      );
      assert.throws(
        () => parseDifficultyTier('L6'),
        (err: unknown) =>
          err instanceof ZyloRulesetManifestValidationError &&
          err.issues.some((i) => i.code === 'INVALID_ENUM'),
      );

      // Power-user hand-tuning overrides tier defaults without losing tier identity.
      const tuned = resolveRulesetManifestForTier('L4', {
        crystallization: { require_relevance_filter: false },
        narration_guardrails: { pov: 'first' },
        immersion_policy: { ripple_radius: 'full' },
        handoff_note_ttl_turns: 14,
      });
      assert.equal(tuned.difficulty_tier, 'L4');
      assert.equal(tuned.crystallization.policy, 'strict');
      assert.equal(tuned.crystallization.require_relevance_filter, false);
      assert.equal(tuned.narration_guardrails.pov, 'first');
      assert.equal(tuned.immersion_policy?.ripple_radius, 'full');
      assert.equal(tuned.immersion_policy?.divergence_tolerance, 'low');
      assert.equal(tuned.handoff_note_ttl_turns, 14);

      // Explicit gravity override on partial object wins over tier default gravity without losing immersion_policy.
      const hybrid = resolveRulesetManifest({ difficulty_tier: 'L4', gravity: 'freefall' });
      assert.equal(hybrid.difficulty_tier, 'L4');
      assert.equal(hybrid.gravity, 'freefall');
      assert.equal(hybrid.immersion_policy?.divergence_tolerance, 'low');
      assert.equal(hybrid.handoff_note_ttl_turns, 4);

      // Conflicting tier override rejected.
      assert.throws(
        () => resolveRulesetManifestForTier('L2', { difficulty_tier: 'L5' }),
        (err: unknown) =>
          err instanceof ZyloRulesetManifestValidationError &&
          err.issues.some((i) => i.code === 'CROSS_FIELD_INVARIANT' && i.path === 'difficulty_tier'),
      );

      // Invalid difficulty_tier without stage reports difficulty_tier directly.
      assert.throws(
        () => resolveRulesetManifest({ difficulty_tier: 'L9' as 'L3' }),
        (err: unknown) =>
          err instanceof ZyloRulesetManifestValidationError &&
          err.issues.some((i) => i.path === 'difficulty_tier' && i.code === 'INVALID_ENUM'),
      );
    });

    it('enforces Draft 2020-12 JSON Schema parity and rejects unknown/forbidden keys in new sections', () => {
      const s = ZYLO_RULESET_MANIFEST_JSON_SCHEMA;
      assert.deepEqual(s.properties.difficulty_tier.enum, [...ZYLO_DIFFICULTY_TIERS]);
      assert.deepEqual(s.properties.immersion_policy.properties.canon_adherence_level.enum, [
        ...ZYLO_CANON_ADHERENCE_LEVELS,
      ]);
      assert.deepEqual(s.properties.immersion_policy.properties.divergence_tolerance.enum, [
        ...ZYLO_DIVERGENCE_TOLERANCES,
      ]);
      assert.deepEqual(s.properties.immersion_policy.properties.crystallization_mode.enum, [
        ...ZYLO_TIER_CRYSTALLIZATION_MODES,
      ]);
      assert.deepEqual(s.properties.immersion_policy.properties.ripple_radius.enum, [
        ...ZYLO_RIPPLE_RADII,
      ]);
      assert.deepEqual(s.properties.immersion_policy.properties.pacing_source.enum, [
        ...ZYLO_PACING_SOURCES,
      ]);
      assert.equal(s.properties.immersion_policy.additionalProperties, false);
      assert.equal(s.properties.blind_mode.anyOf[0].additionalProperties, false);

      const base = resolveRulesetManifestForTier('L3');
      for (const bad of ['__proto__', 'constructor', 'prototype']) {
        const poisoned = JSON.parse(`{"${bad}":true}`) as Record<string, unknown>;
        const r = validateRulesetManifest({ ...base, blind_mode: { enabled: true, ...poisoned } });
        assert.equal(r.ok, false);
        if (!r.ok) {
          assert.ok(r.issues.some((i) => i.code === 'FORBIDDEN_KEY'));
        }
      }

      const badBlind = validateRulesetManifest({
        ...base,
        blind_mode: { enabled: true, title: '   ', blurb: '', extra: 1 },
      });
      assert.equal(badBlind.ok, false);
      if (!badBlind.ok) {
        assert.ok(badBlind.issues.some((i) => i.path === 'blind_mode.title' && i.code === 'EMPTY_STRING'));
        assert.ok(badBlind.issues.some((i) => i.path === 'blind_mode.blurb' && i.code === 'EMPTY_STRING'));
        assert.ok(badBlind.issues.some((i) => i.path === 'blind_mode.extra' && i.code === 'UNKNOWN_FIELD'));
      }

      const badTierType = validateRulesetManifest({ ...base, difficulty_tier: 4 });
      assert.equal(badTierType.ok, false);
      if (!badTierType.ok) {
        assert.ok(badTierType.issues.some((i) => i.path === 'difficulty_tier' && i.code === 'INVALID_TYPE'));
      }

      const badTierEnum = validateRulesetManifest({ ...base, difficulty_tier: 'L99' });
      assert.equal(badTierEnum.ok, false);
      if (!badTierEnum.ok) {
        assert.ok(badTierEnum.issues.some((i) => i.path === 'difficulty_tier' && i.code === 'INVALID_ENUM'));
      }

      assert.equal(validateRulesetManifest({ ...base, blind_mode: null }).ok, true);
    });
  });

  describe('Real Dracula corpus adversarial tier behavior (zero silent drift)', () => {
    it('enforces exact divergence, forbidden-pattern, and crystallization behavior across L1-L5', async () => {
      const corpus = await loadDraculaCorpus();
      const baseMap = buildDraculaBaseMap(corpus);
      const report0 = createCurrentReport(baseMap);

      const l1 = resolveRulesetManifestForTier('L1');
      const l2 = resolveRulesetManifestForTier('L2');
      const l3 = resolveRulesetManifestForTier('L3');
      const l4 = resolveRulesetManifestForTier('L4');
      const l5 = resolveRulesetManifestForTier('L5');

      // L1: Vibes-first allows silent drift + film lines without receipt flags; crystallization OFF.
      const l1Dec = evaluateDivergenceForManifest(l1, {
        entry_kind: 'override',
        canon_basis: 'base_map_preserved',
        epistemic_status: 'model_claim',
        relevance_reason: 'Improvised 1992 film line',
        contradicts_canon: true,
        forbidden_canon_patterns: FORBIDDEN_FILM_PATTERNS,
        new_value_text: 'I have crossed oceans of time to find you.',
      });
      assert.equal(l1Dec.allowed, true);
      assert.equal(l1Dec.requires_receipt_flag, false);
      assert.equal(l1Dec.ripple_propagation, 'local');
      assert.equal(l1Dec.enforce_episode_boundary, false);
      assert.equal(shouldCrystallizeAtMoment(l1, { at_episode_boundary: true, is_major_beat: true }), false);

      const l1Crys = evaluateCrystallization({
        manifest: l1,
        baseMap,
        currentReport: report0,
        candidate: {
          candidate_id: 'cand_l1_crucifix',
          category: 'prop',
          link: { kind: 'world_gap', gap_key: 'gap_landlady_crucifix' },
          target_path: 'props.landlady_crucifix',
          operation: 'set',
          new_value: 'Silver crucifix gifted at Bistritz inn',
          epistemic_status: 'confirmed_fact',
          relevance_reason: 'Protective talisman',
          relevance_score: 0.95,
          user_energy_score: 0.95,
          mention_count: 3,
          session_id: 'sess_dracula',
          episode_id: 'ep_1',
          sequence: 1,
          turn: 1,
          timestamp: '2026-12-27T11:01:00.000Z',
        },
      });
      assert.equal(l1Crys.disposition, 'discard');

      // L2: Guided flags R2 contradiction in receipts; crystallizes major beats (structural_only).
      const l2Dec = evaluateDivergenceForManifest(l2, {
        entry_kind: 'override',
        canon_basis: 'player_divergence',
        epistemic_status: 'confirmed_fact',
        relevance_reason: 'R2: Demeter diverted to Dover',
        contradicts_canon: true,
      });
      assert.equal(l2Dec.allowed, true);
      assert.equal(l2Dec.action, 'allow_and_flag');
      assert.equal(l2Dec.requires_receipt_flag, true);
      assert.equal(l2Dec.ripple_propagation, 'regional');
      assert.equal(l2Dec.enforce_episode_boundary, false);
      assert.equal(shouldCrystallizeAtMoment(l2, { is_major_beat: true }), true);
      assert.equal(shouldCrystallizeAtMoment(l2, { at_scene_boundary: true }), false);

      // L3 (default): High adherence, full ripple radius, episode-boundary crystallization.
      const l3Dec = evaluateDivergenceForManifest(l3, {
        entry_kind: 'override',
        canon_basis: 'player_divergence',
        epistemic_status: 'confirmed_fact',
        relevance_reason: 'R1: Harker remains imprisoned in castle',
      });
      assert.equal(l3Dec.allowed, true);
      assert.equal(l3Dec.action, 'allow_and_flag');
      assert.equal(l3Dec.requires_receipt_flag, true);
      assert.equal(l3Dec.ripple_propagation, 'full');
      assert.equal(l3Dec.enforce_episode_boundary, true);
      assert.equal(shouldCrystallizeAtMoment(l3, { is_major_beat: true }), false);
      assert.equal(shouldCrystallizeAtMoment(l3, { at_episode_boundary: true }), true);

      // L4: Strict Bible rejects silent drift, model_claim drift, unlabeled override, and forbidden film line.
      const l4Silent = evaluateDivergenceForManifest(l4, {
        entry_kind: 'override',
        canon_basis: 'base_map_preserved',
        epistemic_status: 'confirmed_fact',
        relevance_reason: 'Sneaky rewrite',
      });
      assert.equal(l4Silent.allowed, false);
      assert.equal(l4Silent.violation_code, 'SILENT_DRIFT_REJECTED');

      const l4ModelClaim = evaluateDivergenceForManifest(l4, {
        entry_kind: 'override',
        canon_basis: 'player_divergence',
        epistemic_status: 'model_claim',
        relevance_reason: 'LLM hallucinated Lucy surviving',
        explicit_what_if: true,
      });
      assert.equal(l4ModelClaim.allowed, false);
      assert.equal(l4ModelClaim.violation_code, 'MODEL_CLAIM_DRIFT_REJECTED');

      const l4Unlabeled = evaluateDivergenceForManifest(l4, {
        entry_kind: 'override',
        canon_basis: 'player_divergence',
        epistemic_status: 'confirmed_fact',
        relevance_reason: 'R3: Lucy saved early',
      });
      assert.equal(l4Unlabeled.allowed, false);
      assert.equal(l4Unlabeled.violation_code, 'UNLABELED_WHAT_IF');

      const l4FilmLine = evaluateDivergenceForManifest(l4, {
        entry_kind: 'crystallization',
        canon_basis: 'gap_crystallized',
        epistemic_status: 'model_claim',
        relevance_reason: 'Model added 1992 film dialogue',
        forbidden_canon_patterns: FORBIDDEN_FILM_PATTERNS,
        new_value_text: 'Dracula whispers: I have crossed oceans of time to find you.',
      });
      assert.equal(l4FilmLine.allowed, false);
      assert.equal(l4FilmLine.violation_code, 'FORBIDDEN_CANON_ADDITION');
      assert.equal(l4FilmLine.matched_forbidden_pattern, 'oceans of time');

      const l4Explicit = evaluateDivergenceForManifest(l4, {
        entry_kind: 'override',
        canon_basis: 'player_divergence',
        epistemic_status: 'confirmed_fact',
        relevance_reason: 'What-If R3: Van Helsing arrives early and saves Lucy',
        explicit_what_if: true,
      });
      assert.equal(l4Explicit.allowed, true);
      assert.equal(l4Explicit.ripple_propagation, 'deep');
      assert.equal(shouldCrystallizeAtMoment(l4, { at_scene_boundary: true }), true);

      // L5: The Matrix — continuous every-turn validation, zero silent drift, immediate ripple check.
      assert.equal(shouldCrystallizeAtMoment(l5, {}), true);
      const l5Sun = evaluateDivergenceForManifest(l5, {
        entry_kind: 'crystallization',
        canon_basis: 'gap_crystallized',
        epistemic_status: 'confirmed_fact',
        relevance_reason: 'Claimed sun burns Count to ash',
        forbidden_canon_patterns: FORBIDDEN_FILM_PATTERNS,
        new_value_text: 'Sunlight disintegration destroys Dracula at noon.',
      });
      assert.equal(l5Sun.allowed, false);
      assert.equal(l5Sun.violation_code, 'FORBIDDEN_CANON_ADDITION');

      const l5EmptyReason = evaluateDivergenceForManifest(l5, {
        entry_kind: 'override',
        canon_basis: 'player_divergence',
        epistemic_status: 'confirmed_fact',
        relevance_reason: '   ',
        explicit_what_if: true,
      });
      assert.equal(l5EmptyReason.allowed, false);
      assert.equal(l5EmptyReason.violation_code, 'UNLABELED_WHAT_IF');

      // Verify commitOverlayEntry enforces L4/L5 BEFORE writing to PcmStore (0 side effects on rejection).
      const store = new InMemoryPcmStore();
      await assert.rejects(
        () =>
          commitOverlayEntry({
            pcmStore: store,
            baseMap,
            report: report0,
            manifest: l5,
            forbidden_canon_patterns: FORBIDDEN_FILM_PATTERNS,
            task_id: 'task_dracula',
            session_id: 'sess_dracula',
            event_id: 'evt_bad_1',
            sequence: 1,
            entry: {
              entry_id: 'ov_bad_film',
              canonical_key: 'events.r2_demeter_landing.port',
              entry_kind: 'override',
              category: 'structural',
              link: { kind: 'base_map_node', node_id: 'node_demeter_landing' },
              target_path: 'events.r2_demeter_landing.port',
              operation: 'set',
              previous_value: 'Whitby',
              new_value: 'Whitby — Dracula whispers oceans of time',
              canon_basis: 'player_divergence',
              epistemic_status: 'confirmed_fact',
              relevance_reason: 'Unlabeled film addition',
              episode_id: 'ep_1',
              turn: 1,
              timestamp: '2026-12-27T11:02:00.000Z',
            },
          }),
        (err: unknown) =>
          err instanceof WorldValidationError &&
          err.message.includes('FORBIDDEN_CANON_ADDITION'),
      );
      assert.equal((await store.listDecisions({ task_id: 'task_dracula' })).length, 0);
      assert.equal((await store.getReceipts()).length, 0);

      // Explicit labeled what-if succeeds under L5 and emits valid ac_1 world_delta with receipt flag.
      const accepted = await commitOverlayEntry({
        pcmStore: store,
        baseMap,
        report: report0,
        manifest: l5,
        explicit_what_if: true,
        forbidden_canon_patterns: FORBIDDEN_FILM_PATTERNS,
        task_id: 'task_dracula',
        session_id: 'sess_dracula',
        event_id: 'evt_ok_1',
        sequence: 1,
        entry: {
          entry_id: 'ov_r4_severed',
          canonical_key: 'events.r4_mina_link.status',
          entry_kind: 'override',
          category: 'structural',
          link: { kind: 'base_map_node', node_id: 'node_mina_link' },
          target_path: 'events.r4_mina_link.status',
          operation: 'set',
          previous_value: 'exploited_at_dawn_and_dusk',
          new_value: 'severed_by_wafer_burn',
          canon_basis: 'player_divergence',
          epistemic_status: 'confirmed_fact',
          relevance_reason: 'Explicit What-If R4: wafer burn severs telepathic link permanently',
          episode_id: 'ep_1',
          turn: 5,
          timestamp: '2026-12-27T11:03:00.000Z',
        },
      });
      assert.equal(validateEvent(accepted.world_delta_event).ok, true);
      assert.equal(accepted.policy_decision?.immediate_ripple_check, true);
      assert.equal(accepted.policy_decision?.requires_every_turn_validation, true);
      assert.equal(accepted.policy_decision?.ripple_propagation, 'total');
      assert.match(accepted.receipt.summary, /\[L5:matrix:ripple=total\]/);
    });
  });

  describe('Blind Mode (spoiler-free) Dracula audit & open-question resolution', () => {
    it('hides all Dracula canon, receipts, IDs, and lock info while tracking internal divergence', async () => {
      const corpus = await loadDraculaCorpus();
      const baseMap = buildDraculaBaseMap(corpus);
      const store = new InMemoryPcmStore();

      const blindConfig = createBlindModeConfig({
        enabled: true,
        title: 'Letters from the Eastern Road',
        blurb: 'A young clerk accepts a quiet property assignment abroad. Nothing else is known yet.',
      });
      assertDeepFrozen(blindConfig, 'blindConfig');
      assert.equal(blindConfig.allow_player_opt_in, true);
      assert.equal(blindConfig.persist_on_export, true);

      const manifest: ZyloRulesetManifest = resolveRulesetManifestForTier('L4', {
        name: 'Count Dracula — Castle Dracula Spoiler Name',
        description: 'Contains Carfax Abbey, Demeter, Whitby, Van Helsing, bloofer lady spoilers!',
        blind_mode: blindConfig,
        style_module: {
          id: 'spoiler_style',
          enabled: true,
          options: { reminder: 'Keep Renfield and the three brides secret.' },
        },
      });

      // Internal engine STILL validates, crystallizes, and tracks R1-R2 divergences against full canon!
      let report = createCurrentReport(baseMap);
      const r1 = await commitOverlayEntry({
        pcmStore: store,
        baseMap,
        report,
        manifest,
        explicit_what_if: true,
        task_id: 'task_dracula_blind',
        session_id: 'sess_blind',
        event_id: 'evt_b1',
        sequence: 1,
        entry: {
          entry_id: 'ov_r1_imprisoned',
          canonical_key: 'events.r1_harker_escape.default_canon',
          entry_kind: 'override',
          category: 'structural',
          link: { kind: 'base_map_node', node_id: 'node_harker_escape' },
          target_path: 'events.r1_harker_escape.default_canon',
          operation: 'set',
          previous_value: 'Harker scales the walls past the three brides and earth-box; escapes.',
          new_value: 'Harker stays trapped in the castle library past June.',
          canon_basis: 'player_divergence',
          epistemic_status: 'confirmed_fact',
          relevance_reason: 'Explicit What-If R1: failed escape attempt',
          episode_id: 'ep_1',
          turn: 3,
          timestamp: '2026-12-27T11:10:00.000Z',
        },
      });
      report = r1.report;

      const crys = await processCrystallization({
        pcmStore: store,
        baseMap,
        currentReport: report,
        manifest,
        task_id: 'task_dracula_blind',
        event_id: 'evt_b2',
        candidate: {
          candidate_id: 'cr_blue_flame_lantern',
          category: 'prop',
          link: { kind: 'world_gap', gap_key: 'gap_lantern' },
          target_path: 'props.blue_flame_lantern',
          operation: 'set',
          new_value: 'Iron lantern cracked during the Borgo Pass storm',
          epistemic_status: 'confirmed_fact',
          relevance_reason: 'Recurring travel prop',
          relevance_score: 0.9,
          user_energy_score: 0.8,
          mention_count: 2,
          session_id: 'sess_blind',
          episode_id: 'ep_1',
          sequence: 2,
          turn: 4,
          timestamp: '2026-12-27T11:11:00.000Z',
        },
      });
      assert.equal(crys.evaluation.disposition, 'crystallize');
      report = crys.report;

      const effective = mergeEffectiveWorldState(baseMap, report);
      assert.equal(getActiveDivergences(effective).length, 1);
      assert.equal(getLineageDiffs(baseMap, report).length, 2);

      const receipts = await store.getReceipts();
      assert.ok(receipts.length >= 2);

      // Now project player-facing Blind View passing ALL sensitive internal objects + lockPresent: true.
      const playerView = projectBlindPlayerWorldView({
        manifest,
        baseMap,
        currentReport: report,
        effectiveState: effective,
        receipts,
        lockPresent: true,
        discoveredEntries: [
          {
            label: 'A Cracked Lantern',
            summary: 'An iron lantern broke during the mountain storm.',
            discovered_turn: 4,
          },
        ],
      });

      assertDeepFrozen(playerView, 'playerView');
      assert.equal(playerView.view_mode, 'blind_player');
      assert.equal(playerView.blind_mode, true);
      assert.equal(playerView.blind_source, 'creator');
      assert.equal(playerView.title, 'Letters from the Eastern Road');
      assert.equal(
        playerView.blurb,
        'A young clerk accepts a quiet property assignment abroad. Nothing else is known yet.',
      );
      assert.equal(playerView.difficulty_tier, 'L4');
      assert.equal(playerView.immersion_name, 'strict');
      assert.equal(playerView.receipts_visible, false);
      assert.equal(playerView.lock_visible, false);
      assert.equal(playerView.discovered_entries.length, 1);

      assertNoLeakedTerms(playerView, DRACULA_SPOILER_TERMS, 'BlindPlayerWorldView');
      assert.equal(JSON.stringify(playerView).includes('lock_present'), false);
      assert.equal(JSON.stringify(playerView).includes('r1_harker_escape'), false);

      // Discovered entry rejects spoiler/unknown keys and prototype pollution.
      const poisonedEntry = JSON.parse(
        '{"label":"Test","summary":"Safe","__proto__":{"x":1}}',
      ) as { label: string; summary: string };
      assert.throws(
        () =>
          projectBlindPlayerWorldView({
            manifest,
            discoveredEntries: [poisonedEntry],
          }),
        WorldValidationError,
      );
      assert.throws(
        () =>
          projectBlindPlayerWorldView({
            manifest,
            discoveredEntries: [
              { label: 'Test', summary: 'Safe', base_value: 'Dracula' } as never,
            ],
          }),
        WorldValidationError,
      );

      // Even if blind_mode omits title/blurb, NEVER fall back to spoiler-laden manifest.name or baseMap.title.
      const minimalBlindManifest = resolveRulesetManifestForTier('L3', {
        name: 'Count Dracula Spoiler Title',
        description: 'Carfax Abbey Demeter Whitby',
        blind_mode: { enabled: true },
      });
      const fallbackView = projectBlindPlayerWorldView({
        manifest: minimalBlindManifest,
        baseMap,
      });
      assert.equal(fallbackView.title, DEFAULT_BLIND_TITLE);
      assert.equal(fallbackView.blurb, DEFAULT_BLIND_BLURB);
      assertNoLeakedTerms(fallbackView, DRACULA_SPOILER_TERMS, 'fallback BlindPlayerWorldView');
    });

    it('resolves oq_1 (export persistence/unlock), oq_2 (receipts/locks), and oq_3 (player opt-in)', async () => {
      const corpus = await loadDraculaCorpus();
      const baseMap = buildDraculaBaseMap(corpus);

      await withTempDir(async (dir) => {
        const store = new FileSystemPcmStore({ fs: createNodeFsAdapter(dir) });
        await store.initLayout();
        const manifest = resolveRulesetManifestForTier('L3', {
          id: 'dracula_spoiler_id',
          name: 'Count Dracula 1897',
          description: 'Whitby, Carfax Abbey, Van Helsing',
          blind_mode: createBlindModeConfig({
            enabled: true,
            title: 'Eastern Journey',
            blurb: 'A quiet business trip begins at dusk.',
          }),
          style_module: {
            id: 'secret_notes',
            enabled: true,
            options: { secret: 'Demeter carries 50 boxes of earth.' },
          },
        });
        await store.writeManifest(manifest);
        await store.writeBaseMap(baseMap);
        await store.appendDecision({
          task_id: 'task_dracula',
          project_id: baseMap.project_id,
          state_version_observed: 1,
          objective: 'R2 Demeter landing check',
          options: [{ option_id: 'keep', description: 'Whitby harbour' }],
          chosen_option: 'keep',
          idempotency_key: 'dracula_dec_1',
        });

        // oq_1 default: export persists blind redaction automatically!
        const redactedSnap = await store.exportSnapshot();
        assert.equal(redactedSnap.blind_redacted, true);
        assert.equal(redactedSnap.base_map, null);
        assert.deepEqual(redactedSnap.decisions, []);
        assert.deepEqual(redactedSnap.memories, []);
        assert.deepEqual(redactedSnap.episodes, []);
        assert.deepEqual(redactedSnap.receipts, []);
        assert.equal(redactedSnap.manifest?.blind_mode?.enabled, true);
        assert.equal(parseRulesetManifest(redactedSnap.manifest).blind_mode?.enabled, true);
        assert.equal(redactedSnap.manifest?.name, undefined);
        assert.equal(redactedSnap.manifest?.description, undefined);
        assert.equal(redactedSnap.manifest?.id, undefined);
        assert.equal(redactedSnap.manifest?.style_module, null);
        assertNoLeakedTerms(redactedSnap, DRACULA_SPOILER_TERMS, 'redacted exportSnapshot');

        // oq_1 explicit unlock: creator can export full unredacted snapshot while keeping blind_mode metadata.
        const creatorSnap = await store.exportSnapshot({ creatorUnlock: true });
        assert.equal(creatorSnap.blind_redacted, undefined);
        assert.equal(creatorSnap.base_map?.base_map_id, 'bmap_dracula_1897_v1');
        assert.equal(creatorSnap.decisions.length, 1);
        assert.equal(creatorSnap.receipts.length, 1);
        assert.equal(creatorSnap.manifest?.blind_mode?.enabled, true);

        // Contradictory flags rejected.
        await assert.rejects(
          () => store.exportSnapshot({ creatorUnlock: true, playerOptIn: true }),
          WorldValidationError,
        );

        // persist_on_export: false allows default unredacted export unless player opts in.
        const nonPersisting = resolveRulesetManifest(manifest, {
          blind_mode: {
            enabled: true,
            title: 'Eastern Journey',
            blurb: 'A quiet trip.',
            persist_on_export: false,
          },
        });
        assert.equal(
          projectBlindExportSnapshot({
            format: 'zylo_fs_snapshot_v1',
            exported_at: '2026-12-27T11:20:00.000Z',
            manifest: nonPersisting,
            base_map: baseMap,
            decisions: [],
            memories: [],
            episodes: [],
            receipts: [],
          }).blind_redacted,
          undefined,
        );
      });

      // oq_3: player opt-in on non-blind world never mutates manifest or BaseMap.
      await withTempDir(async (dir) => {
        const store = new FileSystemPcmStore({ fs: createNodeFsAdapter(dir) });
        await store.initLayout();
        const openManifest = resolveRulesetManifestForTier('L3', {
          name: 'Count Dracula Open World',
          description: 'Contains full Whitby & Carfax spoilers.',
          blind_mode: null,
        });
        await store.writeManifest(openManifest);
        await store.writeBaseMap(baseMap);

        const beforeManifestRaw = await fs.readFile(path.join(dir, 'manifest.json'), 'utf8');
        assert.equal(isBlindModeActive(openManifest), false);
        assert.equal(isBlindModeActive(openManifest, { playerOptIn: true }), true);
        assert.equal(
          resolveBlindModeStatus(openManifest, { playerOptIn: true }).source,
          'player_opt_in',
        );

        const optInExport = await store.exportSnapshot({ playerOptIn: true });
        assert.equal(optInExport.blind_redacted, true);
        assertNoLeakedTerms(optInExport, DRACULA_SPOILER_TERMS, 'playerOptIn export');

        const afterManifestRaw = await fs.readFile(path.join(dir, 'manifest.json'), 'utf8');
        assert.equal(afterManifestRaw, beforeManifestRaw);

        // Creator can explicitly disable player opt-in if desired.
        const optInDisabled = resolveRulesetManifestForTier('L3', {
          blind_mode: { enabled: false, allow_player_opt_in: false },
        });
        assert.equal(isBlindModeActive(optInDisabled, { playerOptIn: true }), false);
        assert.equal(
          resolveBlindModeStatus(optInDisabled, { playerOptIn: true }).opt_in_blocked,
          true,
        );
        assert.throws(
          () => projectBlindPlayerWorldView({ manifest: optInDisabled, playerOptIn: true }),
          WorldValidationError,
        );
      });
    });
  });

  describe('Core CLI E2E (--difficulty, --immersion, --blind, --spoiler-free, --unlock-blind)', () => {
    it('supports L1 dry-run (disabled triage), L5 matrix alias, blind inspect/export & unlock', async () => {
      await withTempDir(async (dir) => {
        const l1Dir = path.join(dir, 'l1');
        const l1Out = await execFileAsync('node', [CLI_ENTRY, '--mode', 'dry-run', '--dir', l1Dir, '--difficulty', 'L1']);
        const l1Json = JSON.parse(l1Out.stdout) as Record<string, unknown>;
        assert.equal(l1Json['ok'], true);
        assert.equal(l1Json['difficulty_tier'], 'L1');
        assert.equal(l1Json['immersion_name'], 'casual');
        assert.equal(l1Json['all_events_valid'], true);

        const l5Dir = path.join(dir, 'l5');
        const l5Out = await execFileAsync('node', [
          CLI_ENTRY,
          '--mode',
          'dry-run',
          '--dir',
          l5Dir,
          '--immersion',
          'matrix',
          '--difficulty',
          'L5',
        ]);
        const l5Json = JSON.parse(l5Out.stdout) as Record<string, unknown>;
        assert.equal(l5Json['difficulty_tier'], 'L5');
        assert.equal(l5Json['immersion_name'], 'matrix');
        assert.equal(l5Json['blind_mode'], false);

        // Non-blind world: player opt-in inspect --spoiler-free hides everything without mutating manifest.json.
        const beforeManifest = await fs.readFile(path.join(l5Dir, 'manifest.json'), 'utf8');
        const optInInspect = await execFileAsync('node', [
          CLI_ENTRY,
          '--mode',
          'inspect',
          '--dir',
          l5Dir,
          '--spoiler-free',
        ]);
        const optInJson = JSON.parse(optInInspect.stdout) as Record<string, unknown>;
        assert.equal(optInJson['view_mode'], 'blind_player');
        assert.equal(optInJson['blind_source'], 'player_opt_in');
        assert.equal(optInJson['receipts_visible'], false);
        assert.equal(optInJson['lock_visible'], false);
        assert.equal('base_map_id' in optInJson, false);
        assert.equal('effective_state' in optInJson, false);
        assert.equal(await fs.readFile(path.join(l5Dir, 'manifest.json'), 'utf8'), beforeManifest);

        // Creator blind dry-run -> inspect -> redacted export -> unlocked creator export.
        const blindDir = path.join(dir, 'blind');
        const blindDry = await execFileAsync('node', [
          CLI_ENTRY,
          '--mode',
          'dry-run',
          '--dir',
          blindDir,
          '--blind',
          '--blind-title',
          'Evening Keys',
          '--blurb',
          'A quiet evening begins.',
        ]);
        const blindDryJson = JSON.parse(blindDry.stdout) as Record<string, unknown>;
        assert.equal(blindDryJson['blind_mode'], true);
        assert.equal(blindDryJson['difficulty_tier'], 'L3');
        const bpv = blindDryJson['blind_player_view'] as Record<string, unknown>;
        assert.equal(bpv['title'], 'Evening Keys');
        assert.equal(bpv['blurb'], 'A quiet evening begins.');
        assert.equal(JSON.stringify(bpv).includes('Anya'), false);
        assert.equal(JSON.stringify(bpv).includes('Declan'), false);
        assert.equal(JSON.stringify(bpv).includes('rcpt_'), false);

        const blindInspect = await execFileAsync('node', [CLI_ENTRY, '--mode', 'inspect', '--dir', blindDir]);
        const blindInspectJson = JSON.parse(blindInspect.stdout) as Record<string, unknown>;
        assert.equal(blindInspectJson['view_mode'], 'blind_player');
        assert.equal(blindInspectJson['blind_source'], 'creator');
        assert.equal('receipt_count' in blindInspectJson, false);

        const blindExport = await execFileAsync('node', [CLI_ENTRY, '--mode', 'export', '--dir', blindDir]);
        const blindExportJson = JSON.parse(blindExport.stdout) as Record<string, unknown>;
        assert.equal(blindExportJson['blind_redacted'], true);
        assert.equal(blindExportJson['base_map'], null);
        assert.deepEqual(blindExportJson['receipts'], []);

        const unlockedExport = await execFileAsync('node', [
          CLI_ENTRY,
          '--mode',
          'export',
          '--dir',
          blindDir,
          '--unlock-blind',
        ]);
        const unlockedJson = JSON.parse(unlockedExport.stdout) as Record<string, unknown>;
        assert.equal(unlockedJson['blind_redacted'], undefined);
        assert.notEqual(unlockedJson['base_map'], null);

        // Conflicting / invalid CLI flags exit non-zero.
        await assert.rejects(() =>
          execFileAsync('node', [
            CLI_ENTRY,
            '--mode',
            'dry-run',
            '--dir',
            path.join(dir, 'bad1'),
            '--difficulty',
            'L1',
            '--immersion',
            'matrix',
          ]),
        );
        await assert.rejects(() =>
          execFileAsync('node', [
            CLI_ENTRY,
            '--mode',
            'export',
            '--dir',
            blindDir,
            '--blind',
            '--unlock-blind',
          ]),
        );
        await assert.rejects(() =>
          execFileAsync('node', [
            CLI_ENTRY,
            '--mode',
            'dry-run',
            '--dir',
            path.join(dir, 'bad2'),
            '--unlock-blind',
          ]),
        );
        await assert.rejects(() =>
          execFileAsync('node', [
            CLI_ENTRY,
            '--mode',
            'dry-run',
            '--dir',
            path.join(dir, 'bad3'),
            '--difficulty',
            'L9',
          ]),
        );
      });
    });
  });
});
