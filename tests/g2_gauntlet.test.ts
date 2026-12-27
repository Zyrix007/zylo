import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  FileSystemPcmStore,
  IMMERSION_TO_TIER,
  InMemoryPcmStore,
  MAX_BLIND_WARNING_GATES,
  MIN_BLIND_WARNING_GATES,
  TIER_TO_IMMERSION,
  WorldValidationError,
  ZYLO_BLIND_REVEAL_TRIGGER_KINDS,
  ZYLO_DIFFICULTY_TIERS,
  ZYLO_EVENT_SCHEMA_VERSION,
  ZyloRulesetManifestValidationError,
  acknowledgeBlindWarningGate,
  buildEpisodeClosePacket,
  buildEpisodeOpenBriefing,
  commitOverlayEntry,
  createBaseMap,
  createBlindModeConfig,
  createCurrentReport,
  createDualProjection,
  createHandoffWorkingNote,
  createKernelLiveCounters,
  createWorldClockState,
  deriveBlindGateProgressFromAudit,
  emitMicroCheckpoint,
  evaluateBlindReveals,
  evaluateCrystallization,
  evaluateDivergenceForManifest,
  evaluateWorldClockKnock,
  executeHandoffTrigger,
  executeWorkingNoteTriage,
  forkWhatIfTimeline,
  getActiveCrystallizations,
  getActiveDivergences,
  getBlindGateAuditView,
  getDifficultyTierSpec,
  getEffectiveDifficultyTier,
  getLineageDiffs,
  isBlindModeActive,
  mergeEffectiveWorldState,
  parseRulesetManifest,
  processCrystallization,
  projectBlindExportSnapshot,
  projectBlindPlayerWorldView,
  projectCurrentReportForProvider,
  projectDualValue,
  projectEffectiveWorldStateForProvider,
  projectHandoffNoteForProvider,
  promoteToBaseMap,
  recordKernelSignal,
  rehydrateCurrentReportFromPcm,
  resolveBlindModeStatus,
  resolveEpisodeSource,
  resolveRulesetManifest,
  resolveRulesetManifestForTier,
  shouldCrystallizeAtMoment,
  shouldRedactSnapshotForExport,
  sweepExpiredHandoffNotes,
  validateEvent,
  verifyBlindGateProgress,
  verifyEpisodeClosePacket,
  verifyEpisodeOpenBriefing,
  type BaseMap,
  type EpisodeBlueprint,
  type EpisodeClosedEvent,
  type PcmReceiptRecord,
  type SceneChangeEvent,
  type ZyloBlindRevealRule,
  type ZyloBlindWarningGate,
  type ZyloDifficultyTier,
  type ZyloRulesetManifest,
} from '../src/index.js';
import { createNodeFsAdapter } from '../cli/node-fs.js';

const execFileAsync = promisify(execFile);
const REPO_ROOT = process.cwd();
const CLI_ENTRY = path.join(REPO_ROOT, 'dist-cli', 'cli', 'run.js');
const CORPUS_DIR = path.join(REPO_ROOT, 'zylo-dev', 'tests', '__g1_corpus__');

const PROJECT_ID = 'proj_dracula_g2';
const TASK_ID = 'task_dracula_g2';
const SESSION_ID = 'sess_dracula_g2';
const BASE_TS = '2026-12-27T12:00:00.000Z';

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

async function readStoreReceipts(rootDir: string): Promise<PcmReceiptRecord[]> {
  const raw = await fs.readFile(path.join(rootDir, 'receipts.jsonl'), 'utf8');
  return raw
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as PcmReceiptRecord);
}

function buildDraculaBaseMap(corpus: DraculaCorpus): BaseMap {
  const draculaName = String(corpus.draculaCard.data['name']);
  const minaName = String(corpus.minaCard.data['name']);
  assert.equal(corpus.spine.includes('Carfax Abbey'), true);
  assert.equal(corpus.spine.includes('Demeter'), true);
  assert.equal(corpus.rulesWiki.includes('Powers weaken in daylight'), true);

  return createBaseMap({
    schema_version: '1.0.0',
    base_map_id: 'bmap_dracula_1897',
    project_id: PROJECT_ID,
    version: 1,
    title: 'Dracula (1897) — Canonical Novel Spine',
    created_at: BASE_TS,
    nodes: {
      node_point_a: {
        node_id: 'node_point_a',
        kind: 'world_fact',
        target_path: 'spine.point_a',
        title: 'Point A: Munich to Bistritz (3 May 1897)',
        structural: true,
        data: {
          date: '1897-05-03',
          location: 'Bistritz',
          harker_status: 'bound_for_castle',
          crucifix_gifted: true,
        },
        tags: ['canon', 'point_a'],
      },
      node_castle: {
        node_id: 'node_castle',
        kind: 'location',
        target_path: 'locations.castle_dracula',
        title: 'Castle Dracula',
        structural: true,
        data: {
          region: 'Borgo Pass',
          reflection_cast: false,
          servants_visible: false,
          earth_boxes_total: 50,
          harker_escaped: true,
        },
        tags: ['canon', 'b1', 'b2', 'b3', 'r1'],
      },
      node_demeter: {
        node_id: 'node_demeter',
        kind: 'world_fact',
        target_path: 'events.demeter_voyage',
        title: 'Demeter Arrival at Whitby (8 August 1897)',
        structural: true,
        data: {
          origin: 'Varna',
          destination: 'Whitby',
          arrival_date: '1897-08-08',
          earth_boxes_cargo: 50,
          crew_alive: 0,
        },
        tags: ['canon', 'b4', 'r2'],
      },
      node_lucy: {
        node_id: 'node_lucy',
        kind: 'character',
        target_path: 'characters.lucy_westenra',
        title: 'Lucy Westenra',
        structural: true,
        data: {
          status: 'undead_then_staked',
          sleepwalking: true,
          first_donor: 'Arthur Holmwood',
          staked_by: 'Arthur Holmwood',
        },
        tags: ['canon', 'b5', 'b6', 'r3'],
      },
      node_carfax: {
        node_id: 'node_carfax',
        kind: 'location',
        target_path: 'locations.carfax_abbey',
        title: 'Carfax Abbey',
        structural: true,
        data: {
          district: 'Purfleet',
          boxes_found: 29,
          sterilized_with_wafer: true,
        },
        tags: ['canon', 'b7'],
      },
      node_dracula: {
        node_id: 'node_dracula',
        kind: 'character',
        target_path: 'characters.count_dracula',
        title: draculaName,
        structural: true,
        data: {
          daylight_effect: 'weakens_not_destroys',
          invitation_required: true,
          mirror_reflection: false,
          running_water_barrier: true,
          status: 'active',
        },
        tags: ['canon', 'vampire_rules'],
      },
      node_mina: {
        node_id: 'node_mina',
        kind: 'character',
        target_path: 'characters.mina_murray',
        title: minaName,
        structural: true,
        data: {
          wafer_burn: false,
          telepathic_link: 'exploited_at_dawn_dusk',
          scar_faded: false,
          courage: 'high',
        },
        tags: ['canon', 'b8', 'r4'],
      },
      node_point_b: {
        node_id: 'node_point_b',
        kind: 'world_fact',
        target_path: 'spine.point_b',
        title: 'Point B: Sunset Cart Interception (Early Nov 1897)',
        structural: true,
        data: {
          date_approx: '1897-11-early',
          weapons: 'kukri_and_bowie_knife',
          count_outcome: 'crumbles_to_dust',
          quincey_status: 'dies_of_wounds',
        },
        tags: ['canon', 'point_b', 'b9'],
      },
    },
  });
}

function buildRecommended3Gates(): readonly ZyloBlindWarningGate[] {
  return [
    {
      gate_id: 'gate_spoiler_notice',
      step_index: 1,
      title: 'Step 1 of 3 — Spoiler Shield Notice',
      warning: 'This world hides plot twists and character identities until discovered in play.',
      acknowledge_label: 'I understand blind mode is active',
    },
    {
      gate_id: 'gate_creator_intent',
      step_index: 2,
      title: 'Step 2 of 3 — Preserve First-Time Experience',
      warning: 'Lifting blind mode exposes full world lore, divergences, and audit metadata.',
      acknowledge_label: 'Proceed to final confirmation',
    },
    {
      gate_id: 'gate_final_unlock',
      step_index: 3,
      title: 'Step 3 of 3 — Confirm Full Reveal',
      warning: 'This acknowledgement is logged permanently as an audit receipt.',
      acknowledge_label: 'Unlock full world export',
    },
  ];
}

function buildDraculaRevealRules(): readonly ZyloBlindRevealRule[] {
  return [
    {
      reveal_id: 'rev_borgo_wolves',
      trigger_kind: 'crystallization',
      trigger_ref: 'gap_borgo_wolves',
      target_path: 'gaps.borgo_wolves',
      label: 'Wolves of the Pass',
      summary: 'The silent driver calmed a ring of wolves along the mountain road.',
    },
    {
      reveal_id: 'rev_demeter_storm',
      trigger_kind: 'milestone',
      trigger_ref: 'demeter_landed',
      label: 'The Storm at Harbour',
      summary: 'A battered Russian schooner swept ashore during a midnight gale.',
    },
    {
      reveal_id: 'rev_whitby_closed',
      trigger_kind: 'event',
      trigger_ref: 'ep_whitby_closed',
      label: 'Chronicle of the East Cliff',
      summary: 'The seaside chapter closed after strange signs appeared above the abbey.',
    },
    {
      reveal_id: 'rev_carfax_wafer',
      trigger_kind: 'crystallization',
      trigger_ref: 'gap_carfax_wafer_twist',
      target_path: 'gaps.carfax_wafer_twist',
      node_id: 'node_carfax',
      label: 'Purfleet Sacred Wafer',
      summary: 'Twenty-nine boxes of homeland earth were barred at Carfax Abbey.',
    },
  ];
}

function build3LayerBlindManifest(
  overrides: {
    warning_gates?: readonly ZyloBlindWarningGate[];
    reveal_rules?: readonly ZyloBlindRevealRule[];
    allow_player_opt_in?: boolean;
    persist_on_export?: boolean;
  } = {},
): ZyloRulesetManifest {
  return resolveRulesetManifest('immersive_world', {
    id: 'manifest_dracula_secret_id',
    name: 'Dracula (1897) — Carfax Abbey & Count Dracula',
    description: 'Contains Lucy Westenra, Demeter, Whitby, Van Helsing, and Renfield spoilers.',
    difficulty_tier: 'L3',
    blind_mode: {
      enabled: true,
      title: 'A Journey East of Vienna',
      blurb: 'Letters arrive late from the Carpathian frontier. Step carefully after dusk.',
      allow_player_opt_in: overrides.allow_player_opt_in ?? true,
      persist_on_export: overrides.persist_on_export ?? true,
      ...(overrides.warning_gates !== undefined ? { warning_gates: overrides.warning_gates } : {}),
      ...(overrides.reveal_rules !== undefined ? { reveal_rules: overrides.reveal_rules } : {}),
    },
  });
}

function makeTempDir(prefix: string): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

async function runCli(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const res = await execFileAsync(process.execPath, [CLI_ENTRY, ...args], {
      cwd: REPO_ROOT,
      env: { ...process.env },
      maxBuffer: 4 * 1024 * 1024,
    });
    return { code: 0, stdout: res.stdout, stderr: res.stderr };
  } catch (err: unknown) {
    const e = err as { code?: number; stdout?: string; stderr?: string };
    return {
      code: typeof e.code === 'number' ? e.code : 1,
      stdout: typeof e.stdout === 'string' ? e.stdout : '',
      stderr: typeof e.stderr === 'string' ? e.stderr : '',
    };
  }
}

describe('3-Layer Blind Mode — Adversarial Verification (Real Dracula Corpus)', () => {
  it('Layer 1 (Choice): default off, creator opt-in, player opt-in without disk mutation, and blocked opt-in', () => {
    const defaultManifest = resolveRulesetManifest('immersive_world');
    assert.equal(isBlindModeActive(defaultManifest), false);
    assert.equal(resolveBlindModeStatus(defaultManifest).source, 'none');

    assert.equal(isBlindModeActive(defaultManifest, { playerOptIn: true }), true);
    const optInStatus = resolveBlindModeStatus(defaultManifest, { playerOptIn: true });
    assert.equal(optInStatus.active, true);
    assert.equal(optInStatus.source, 'player_opt_in');
    assert.equal(defaultManifest.blind_mode ?? null, null);

    const noOptIn = resolveRulesetManifest('immersive_world', {
      blind_mode: { enabled: false, allow_player_opt_in: false },
    });
    const blocked = resolveBlindModeStatus(noOptIn, { playerOptIn: true });
    assert.equal(blocked.active, false);
    assert.equal(blocked.opt_in_blocked, true);
    assert.throws(
      () => projectBlindPlayerWorldView({ manifest: noOptIn, playerOptIn: true }),
      WorldValidationError,
    );
    assert.throws(
      () => shouldRedactSnapshotForExport(noOptIn, { playerOptIn: true }),
      WorldValidationError,
    );

    const creatorBlind = build3LayerBlindManifest();
    assert.equal(resolveBlindModeStatus(creatorBlind).source, 'creator');
    assert.equal(resolveBlindModeStatus(creatorBlind).persist_on_export, true);
  });

  it('Layer 2 (Gates): schema strictly validates 1-6 sequential gates and rejects invalid/poisoned configs', () => {
    assert.equal(MIN_BLIND_WARNING_GATES, 1);
    assert.equal(MAX_BLIND_WARNING_GATES, 6);
    assert.deepEqual([...ZYLO_BLIND_REVEAL_TRIGGER_KINDS], ['crystallization', 'milestone', 'event']);

    const oneGate: ZyloBlindWarningGate[] = [
      { gate_id: 'g1', step_index: 1, title: 'One', warning: 'Single step warning.' },
    ];
    assert.equal(createBlindModeConfig({ enabled: true, warning_gates: oneGate }).warning_gates?.length, 1);

    const sixGates: ZyloBlindWarningGate[] = Array.from({ length: 6 }, (_, i) => ({
      gate_id: `g${i + 1}`,
      step_index: i + 1,
      title: `Step ${i + 1}`,
      warning: `Warning ${i + 1}`,
    }));
    assert.equal(createBlindModeConfig({ enabled: true, warning_gates: sixGates }).warning_gates?.length, 6);

    assert.throws(
      () => build3LayerBlindManifest({ warning_gates: [] }),
      ZyloRulesetManifestValidationError,
    );

    const sevenGates: ZyloBlindWarningGate[] = Array.from({ length: 7 }, (_, i) => ({
      gate_id: `g${i + 1}`,
      step_index: i + 1,
      title: `Step ${i + 1}`,
      warning: `Warning ${i + 1}`,
    }));
    assert.throws(
      () => build3LayerBlindManifest({ warning_gates: sevenGates }),
      ZyloRulesetManifestValidationError,
    );

    assert.throws(
      () =>
        build3LayerBlindManifest({
          warning_gates: [
            { gate_id: 'a', step_index: 2, title: 'Two', warning: 'Wrong order' },
            { gate_id: 'b', step_index: 1, title: 'One', warning: 'Wrong order' },
          ],
        }),
      ZyloRulesetManifestValidationError,
    );
    assert.throws(
      () =>
        build3LayerBlindManifest({
          warning_gates: [
            { gate_id: 'a', step_index: 1, title: 'One', warning: 'Gap' },
            { gate_id: 'b', step_index: 3, title: 'Three', warning: 'Gap' },
          ],
        }),
      ZyloRulesetManifestValidationError,
    );
    assert.throws(
      () =>
        build3LayerBlindManifest({
          warning_gates: [
            { gate_id: 'dup', step_index: 1, title: 'One', warning: 'Dup' },
            { gate_id: 'dup', step_index: 2, title: 'Two', warning: 'Dup' },
          ],
        }),
      ZyloRulesetManifestValidationError,
    );
    assert.throws(
      () =>
        build3LayerBlindManifest({
          reveal_rules: [
            {
              reveal_id: 'dup_rev',
              trigger_kind: 'milestone',
              trigger_ref: 'm1',
              label: 'A',
              summary: 'S1',
            },
            {
              reveal_id: 'dup_rev',
              trigger_kind: 'event',
              trigger_ref: 'e1',
              label: 'B',
              summary: 'S2',
            },
          ],
        }),
      ZyloRulesetManifestValidationError,
    );

    const poisonedGate = JSON.parse(
      '{"gate_id":"g1","step_index":1,"title":"T","warning":"W","__proto__":{"polluted":true}}',
    ) as ZyloBlindWarningGate;
    assert.throws(
      () => createBlindModeConfig({ enabled: true, warning_gates: [poisonedGate] }),
      WorldValidationError,
    );
    const poisonedRule = JSON.parse(
      '{"reveal_id":"r1","trigger_kind":"milestone","trigger_ref":"m1","label":"L","summary":"S","extra":1}',
    ) as ZyloBlindRevealRule;
    assert.throws(
      () => createBlindModeConfig({ enabled: true, reveal_rules: [poisonedRule] }),
      WorldValidationError,
    );
    assert.equal(({} as Record<string, unknown>)['polluted'], undefined);
  });

  it('Layer 2 (Gates): enforces strict in-order ack, blocks spoofing/reused receipts, hides receipts from player, and survives cold restart', async () => {
    const corpus = await loadDraculaCorpus();
    const baseMap = buildDraculaBaseMap(corpus);
    const gates = buildRecommended3Gates();
    const rules = buildDraculaRevealRules();
    const manifest = build3LayerBlindManifest({ warning_gates: gates, reveal_rules: rules });

    const tmpDir = await makeTempDir('zylo-g2-gates-');
    try {
      const store = new FileSystemPcmStore({ fs: createNodeFsAdapter(tmpDir) });
      await store.writeManifest(manifest);
      await store.writeBaseMap(baseMap);

      const report0 = createCurrentReport(baseMap);
      const unrelatedCommit = await commitOverlayEntry({
        pcmStore: store,
        baseMap,
        report: report0,
        task_id: TASK_ID,
        session_id: SESSION_ID,
        sequence: 1,
        event_id: 'ev_g2_unrelated_1',
        entry: {
          entry_id: 'ov_unrelated_1',
          entry_kind: 'override',
          category: 'structural',
          canonical_key: 'castle_harker_status',
          target_path: 'locations.castle_dracula.harker_escaped',
          operation: 'set',
          previous_value: true,
          new_value: false,
          link: { kind: 'base_map_node', node_id: 'node_castle' },
          epistemic_status: 'confirmed_fact',
          canon_basis: 'player_divergence',
          relevance_reason: 'R1 seed for anti-spoof receipt test',
          episode_id: 'ep_borgo_1',
          turn: 1,
          timestamp: BASE_TS,
        },
      });
      const unrelatedReceiptId = unrelatedCommit.receipt.id;

      let progress = await store.readBlindGateProgress();
      assert.equal(progress.unlocked, false);
      assert.equal(progress.next_step_index, 1);

      const beforeDecisions = (await store.listDecisions({ task_id: TASK_ID })).length;
      await assert.rejects(
        () =>
          acknowledgeBlindWarningGate({
            pcmStore: store,
            manifest,
            progress,
            gate_id: gates[1]!.gate_id,
            step_index: 2,
            project_id: PROJECT_ID,
            task_id: TASK_ID,
          }),
        /OUT_OF_ORDER_GATE/,
      );
      await assert.rejects(
        () =>
          acknowledgeBlindWarningGate({
            pcmStore: store,
            manifest,
            progress,
            gate_id: gates[2]!.gate_id,
            step_index: 3,
            project_id: PROJECT_ID,
            task_id: TASK_ID,
          }),
        /OUT_OF_ORDER_GATE/,
      );
      await assert.rejects(
        () =>
          acknowledgeBlindWarningGate({
            pcmStore: store,
            manifest,
            progress,
            gate_id: gates[1]!.gate_id,
            step_index: 1,
            project_id: PROJECT_ID,
            task_id: TASK_ID,
          }),
        /OUT_OF_ORDER_GATE/,
      );
      assert.equal((await store.listDecisions({ task_id: TASK_ID })).length, beforeDecisions);

      await assert.rejects(
        () => store.exportSnapshot({ creatorUnlock: true }),
        /BLIND_GATE_LOCKED/,
      );
      await assert.rejects(
        () => store.exportSnapshot({ creatorUnlock: true, playerOptIn: true }),
        /Cannot pass both creatorUnlock=true and playerOptIn=true/,
      );

      const forgedView = projectBlindPlayerWorldView({
        manifest,
        baseMap,
        receipts: [{ id: unrelatedReceiptId }],
        gateProgress: {
          total_gates: 3,
          next_step_index: null,
          acknowledged_gate_ids: ['wrong_gate', gates[1]!.gate_id, gates[2]!.gate_id],
          acknowledged_receipt_ids: [unrelatedReceiptId, 'rcpt_fake_2', 'rcpt_fake_3'],
          unlocked: true,
        },
      });
      assert.equal(forgedView.gate_status?.acknowledged_count, 0);
      assert.equal(forgedView.gate_status?.unlocked, false);
      assert.equal(forgedView.gate_status?.next_gate?.step_index, 1);
      assert.equal(forgedView.receipts_visible, false);
      const forgedJson = JSON.stringify(forgedView);
      assert.equal(forgedJson.includes(gates[1]!.title), false);
      assert.equal(forgedJson.includes(gates[2]!.title), false);
      assert.equal(forgedJson.includes('rcpt_'), false);

      const rawRedacted = await store.exportSnapshot({ creatorUnlock: false });
      assert.equal(rawRedacted.blind_redacted, true);
      assert.equal(rawRedacted.manifest?.blind_mode?.warning_gates?.length, 3);
      assert.equal(rawRedacted.manifest?.blind_mode?.reveal_rules, undefined);
      assert.equal(JSON.stringify(rawRedacted).includes('Purfleet Sacred Wafer'), false);
      assert.equal(JSON.stringify(rawRedacted).includes('Wolves of the Pass'), false);

      const allDecs = await store.listDecisions({ task_id: TASK_ID });
      const allRecs = await readStoreReceipts(tmpDir);
      const rawSnap = {
        format: 'zylo_fs_snapshot_v1' as const,
        exported_at: BASE_TS,
        manifest,
        base_map: baseMap,
        decisions: allDecs,
        memories: [],
        episodes: [],
        receipts: allRecs,
      };
      // Forged progress reusing a real unrelated Turn-1 receipt ID must be rejected
      assert.throws(
        () =>
          projectBlindExportSnapshot(rawSnap, {
            creatorUnlock: true,
            gateProgress: {
              total_gates: 3,
              next_step_index: null,
              acknowledged_gate_ids: gates.map((g) => g.gate_id),
              acknowledged_receipt_ids: [unrelatedReceiptId, unrelatedReceiptId, unrelatedReceiptId],
              unlocked: true,
            },
          }),
        /BLIND_GATE_RECEIPT_MISSING/,
      );

      // Tampered decision with mismatched total_gates ignored
      const forgedTotalGatesDec = {
        ...allDecs[0]!,
        id: 'dec_forged_total',
        chosen_option: 'acknowledge_gate',
        selection_basis: JSON.stringify({
          format: 'zylo_blind_gate_ack_v1',
          gate_id: gates[0]!.gate_id,
          step_index: 1,
          total_gates: 1,
        }),
      };
      const forgedTotalRec: PcmReceiptRecord = {
        ...allRecs[0]!,
        id: 'rcpt_forged_total',
        state_versions: { 'decision:dec_forged_total': 1 },
      };
      const derivedTampered = deriveBlindGateProgressFromAudit(
        manifest,
        [forgedTotalGatesDec],
        [forgedTotalRec],
      );
      assert.equal(derivedTampered.acknowledged_gate_ids.length, 0);
      assert.equal(derivedTampered.unlocked, false);

      const ack1 = await acknowledgeBlindWarningGate({
        pcmStore: store,
        manifest,
        progress,
        gate_id: gates[0]!.gate_id,
        step_index: 1,
        project_id: PROJECT_ID,
        task_id: TASK_ID,
      });
      progress = ack1.progress;
      assert.equal(ack1.unlocked, false);
      assert.equal(ack1.remaining_gates, 2);

      const midCount = (await store.listDecisions({ task_id: TASK_ID })).length;
      await assert.rejects(
        () =>
          acknowledgeBlindWarningGate({
            pcmStore: store,
            manifest,
            progress,
            gate_id: gates[0]!.gate_id,
            step_index: 1,
            project_id: PROJECT_ID,
            task_id: TASK_ID,
          }),
        /DUPLICATE_GATE_ACK/,
      );
      assert.equal((await store.listDecisions({ task_id: TASK_ID })).length, midCount);

      await assert.rejects(
        () =>
          acknowledgeBlindWarningGate({
            pcmStore: store,
            manifest,
            progress,
            gate_id: gates[2]!.gate_id,
            step_index: 3,
            project_id: PROJECT_ID,
            task_id: TASK_ID,
          }),
        /OUT_OF_ORDER_GATE/,
      );

      const ack2 = await acknowledgeBlindWarningGate({
        pcmStore: store,
        manifest,
        progress,
        gate_id: gates[1]!.gate_id,
        step_index: 2,
        project_id: PROJECT_ID,
        task_id: TASK_ID,
      });
      progress = ack2.progress;
      assert.equal(ack2.unlocked, false);

      await assert.rejects(
        () => store.exportSnapshot({ creatorUnlock: true }),
        /BLIND_GATE_LOCKED/,
      );

      const ack3 = await acknowledgeBlindWarningGate({
        pcmStore: store,
        manifest,
        progress,
        gate_id: gates[2]!.gate_id,
        step_index: 3,
        project_id: PROJECT_ID,
        task_id: TASK_ID,
      });
      assert.equal(ack3.unlocked, true);
      assert.equal(ack3.remaining_gates, 0);

      await assert.rejects(
        () =>
          acknowledgeBlindWarningGate({
            pcmStore: store,
            manifest,
            progress: ack3.progress,
            gate_id: gates[2]!.gate_id,
            step_index: 3,
            project_id: PROJECT_ID,
            task_id: TASK_ID,
          }),
        /DUPLICATE_GATE_ACK/,
      );

      // Cold restart rehydrates strictly from disk ledger
      const coldStore = new FileSystemPcmStore({ fs: createNodeFsAdapter(tmpDir) });
      const coldProgress = await coldStore.readBlindGateProgress();
      assert.equal(coldProgress.unlocked, true);
      assert.equal(coldProgress.acknowledged_receipt_ids.length, 3);
      assert.equal(verifyBlindGateProgress(manifest, coldProgress).ok, true);

      const playerView = projectBlindPlayerWorldView({ manifest, gateProgress: coldProgress });
      assert.equal(playerView.gate_status?.unlocked, true);
      assert.equal(playerView.gate_status?.next_gate, null);
      assert.equal(JSON.stringify(playerView).includes('rcpt_'), false);

      const auditView = getBlindGateAuditView(manifest, coldProgress);
      assert.equal(auditView.unlocked, true);
      assert.equal(auditView.total_gates, 3);
      assert.equal(auditView.steps.every((s) => s.acknowledged && s.receipt_id?.startsWith('rcpt_')), true);

      const unlockedExport = await coldStore.exportSnapshot({
        creatorUnlock: true,
        gateProgress: coldProgress,
      });
      assert.equal(unlockedExport.blind_redacted, undefined);
      assert.equal(unlockedExport.base_map?.base_map_id, 'bmap_dracula_1897');

      // Auto-derivation when caller omits gateProgress
      const fullSnap = {
        ...rawSnap,
        decisions: await coldStore.listDecisions({ task_id: TASK_ID }),
        receipts: await readStoreReceipts(tmpDir),
      };
      const unlockedAuto = projectBlindExportSnapshot(fullSnap, { creatorUnlock: true });
      assert.equal(unlockedAuto.blind_redacted, undefined);
      assert.equal(unlockedAuto.base_map?.base_map_id, 'bmap_dracula_1897');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('Layer 3 (Reveals): auto-unlocks crystallization, milestone, and event rules progressively with zero leaks', async () => {
    const corpus = await loadDraculaCorpus();
    const baseMap = buildDraculaBaseMap(corpus);
    const rules = buildDraculaRevealRules();
    const manifest = build3LayerBlindManifest({ reveal_rules: rules });
    const pcmStore = new InMemoryPcmStore();

    const initialView = projectBlindPlayerWorldView({ manifest, baseMap });
    const initialJson = JSON.stringify(initialView);
    assert.equal(initialView.discovered_entries.length, 0);
    for (const rule of rules) {
      assert.equal(initialJson.includes(rule.reveal_id), false);
      assert.equal(initialJson.includes(rule.trigger_ref), false);
      assert.equal(initialJson.includes(rule.label), false);
      assert.equal(initialJson.includes(rule.summary), false);
      if (rule.target_path) assert.equal(initialJson.includes(rule.target_path), false);
      if (rule.node_id) assert.equal(initialJson.includes(rule.node_id), false);
    }
    const redactedSnap = projectBlindExportSnapshot({
      format: 'zylo_fs_snapshot_v1',
      exported_at: BASE_TS,
      manifest,
      base_map: baseMap,
      decisions: [],
      memories: [],
      episodes: [],
      receipts: [],
    });
    assert.equal(redactedSnap.manifest?.blind_mode?.reveal_rules, undefined);
    const redactedJson = JSON.stringify(redactedSnap);
    for (const rule of rules) {
      assert.equal(redactedJson.includes(rule.label), false);
      assert.equal(redactedJson.includes(rule.summary), false);
      assert.equal(redactedJson.includes(rule.trigger_ref), false);
    }

    const report0 = createCurrentReport(baseMap);
    const crystRes = await processCrystallization({
      pcmStore,
      baseMap,
      currentReport: report0,
      manifest,
      task_id: TASK_ID,
      event_id: 'ev_cryst_borgo_wolves',
      candidate: {
        candidate_id: 'cand_borgo_wolves',
        canonical_key: 'gap_borgo_wolves',
        category: 'structural',
        link: { kind: 'world_gap', gap_key: 'gap_borgo_wolves' },
        target_path: 'gaps.borgo_wolves',
        operation: 'set',
        new_value: 'Wolves silenced by coach driver whistle',
        epistemic_status: 'confirmed_fact',
        relevance_reason: 'Plot-relevant driver control over wolves in Borgo Pass',
        relevance_score: 0.9,
        user_energy_score: 0.9,
        mention_count: 3,
        session_id: SESSION_ID,
        episode_id: 'ep_borgo_pass',
        sequence: 1,
        turn: 4,
        timestamp: BASE_TS,
      },
    });
    assert.equal(crystRes.evaluation.disposition, 'crystallize');
    assert.ok(crystRes.world_delta_event);
    assert.equal(validateEvent(crystRes.world_delta_event!).ok, true);

    const afterCrystalView = projectBlindPlayerWorldView({
      manifest,
      baseMap,
      currentReport: crystRes.report,
    });
    assert.equal(afterCrystalView.discovered_entries.length, 1);
    assert.equal(afterCrystalView.discovered_entries[0]?.label, 'Wolves of the Pass');
    assert.equal(afterCrystalView.discovered_entries[0]?.discovered_turn, 4);
    const afterCrystalJson = JSON.stringify(afterCrystalView);
    assert.equal(afterCrystalJson.includes('gap_borgo_wolves'), false);
    assert.equal(afterCrystalJson.includes('gaps.borgo_wolves'), false);
    assert.equal(afterCrystalJson.includes('rev_borgo_wolves'), false);
    assert.equal(afterCrystalJson.includes('Purfleet Sacred Wafer'), false);
    assert.equal(afterCrystalJson.includes('The Storm at Harbour'), false);

    const epClosedEvent: EpisodeClosedEvent = {
      schema_version: ZYLO_EVENT_SCHEMA_VERSION,
      event_id: 'ev_ep_whitby_closed',
      session_id: SESSION_ID,
      project_id: PROJECT_ID,
      episode_id: 'ep_whitby_closed',
      sequence: 2,
      turn: 12,
      world_time: '1897-08-08T23:55:00Z',
      timestamp: BASE_TS,
      source: { layer: 'kernel', receipt_id: 'rcpt_ep_whitby' },
      type: 'episode_closed',
      payload: {
        episode_id: 'ep_whitby_closed',
        episode_number: 2,
        title: 'Whitby Storm',
        source_tier: 'lorebook',
        turn_start: 5,
        turn_end: 12,
        summary: 'Demeter ran into Whitby harbour.',
        artifact_id: 'art_ep2',
        receipt_id: 'rcpt_ep_whitby',
        divergence_count: 0,
        next_episode_id: 'ep_london',
        redrafted_draft_episode_ids: [],
      },
    };
    assert.equal(validateEvent(epClosedEvent).ok, true);

    const eval2 = evaluateBlindReveals(manifest, {
      currentReport: crystRes.report,
      milestones: ['demeter_landed'],
      events: [epClosedEvent],
      currentTurn: 12,
    });
    assert.equal(eval2.unlocked_entries.length, 3);
    assert.equal(eval2.locked_count, 1);
    assert.equal(eval2.total_rules, 4);
    assert.deepEqual([...eval2.newly_unlocked_ids], ['rev_borgo_wolves', 'rev_demeter_storm', 'rev_whitby_closed']);

    const evalReplay = evaluateBlindReveals(
      manifest,
      {
        currentReport: crystRes.report,
        milestones: ['demeter_landed'],
        events: [epClosedEvent],
        currentTurn: 12,
      },
      eval2.unlocked_reveal_ids,
    );
    assert.equal(evalReplay.newly_unlocked_ids.length, 0);
    assert.equal(evalReplay.unlocked_entries.length, 3);

    const finalView = projectBlindPlayerWorldView({
      manifest,
      currentReport: crystRes.report,
      revealInput: {
        milestones: ['demeter_landed'],
        events: [epClosedEvent],
        currentTurn: 12,
      },
      unlockedRevealIds: eval2.unlocked_reveal_ids,
    });
    assert.equal(finalView.discovered_entries.length, 3);
    const finalJson = JSON.stringify(finalView);
    assert.equal(finalJson.includes('Purfleet Sacred Wafer'), false);
    assert.equal(finalJson.includes('node_carfax'), false);
    assert.equal(finalJson.includes('gap_carfax_wafer_twist'), false);

    // Regression test for scene_change matching to_scene_id
    const sceneManifest = build3LayerBlindManifest({
      reveal_rules: [
        {
          reveal_id: 'rev_scene_cliff',
          trigger_kind: 'event',
          trigger_ref: 'scene_whitby_cliff',
          label: 'The Abbey Steps',
          summary: 'Mina climbed the East Cliff seat above the storm-tossed harbour.',
        },
      ],
    });
    const sceneEv: SceneChangeEvent = {
      schema_version: ZYLO_EVENT_SCHEMA_VERSION,
      event_id: 'ev_scene_cliff',
      session_id: SESSION_ID,
      project_id: PROJECT_ID,
      episode_id: 'ep_whitby',
      sequence: 3,
      turn: 9,
      timestamp: BASE_TS,
      source: { layer: 'kernel' },
      type: 'scene_change',
      payload: {
        from_scene_id: 'scene_bistritz',
        to_scene_id: 'scene_whitby_cliff',
        location_id: 'loc_whitby',
        location_name: 'East Cliff',
        participants: ['mina'],
        transition: 'location_move',
      },
    };
    assert.equal(validateEvent(sceneEv).ok, true);
    const sceneReveal = evaluateBlindReveals(sceneManifest, { events: [sceneEv] });
    assert.equal(sceneReveal.unlocked_entries.length, 1);
    assert.equal(sceneReveal.unlocked_entries[0]?.discovered_turn, 9);
  });

  it('CLI E2E: --blind-gates 3 -> out-of-order blocked -> ordered ack-gate -> gate-audit -> export --unlock-blind', async () => {
    const tmpDir = await makeTempDir('zylo-g2-cli-');
    try {
      assert.equal((await runCli(['--mode', 'dry-run', '--dir', tmpDir, '--blind', '--blind-gates', '0'])).code, 1);
      assert.equal((await runCli(['--mode', 'dry-run', '--dir', tmpDir, '--blind', '--blind-gates', '7'])).code, 1);
      assert.equal((await runCli(['--mode', 'dry-run', '--dir', tmpDir, '--blind-gates', '3'])).code, 1);

      const dry = await runCli([
        '--mode',
        'dry-run',
        '--dir',
        tmpDir,
        '--blind',
        '--blind-gates',
        '3',
        '--blind-title',
        'East of Vienna',
        '--blurb',
        'No spoilers ahead.',
      ]);
      assert.equal(dry.code, 0, dry.stderr);
      const dryObj = JSON.parse(dry.stdout) as {
        blind_mode: boolean;
        blind_player_view: {
          receipts_visible: boolean;
          gate_status: { total_gates: number; unlocked: boolean; next_gate: { step_index: number } };
        };
      };
      assert.equal(dryObj.blind_mode, true);
      assert.equal(dryObj.blind_player_view.receipts_visible, false);
      assert.equal(dryObj.blind_player_view.gate_status.total_gates, 3);
      assert.equal(dryObj.blind_player_view.gate_status.unlocked, false);
      assert.equal(dryObj.blind_player_view.gate_status.next_gate.step_index, 1);
      assert.equal(JSON.stringify(dryObj.blind_player_view).includes('rcpt_'), false);

      const insp = await runCli(['--mode', 'inspect', '--dir', tmpDir]);
      assert.equal(insp.code, 0, insp.stderr);
      const inspObj = JSON.parse(insp.stdout) as {
        view_mode: string;
        receipts_visible: boolean;
        gate_status: {
          total_gates: number;
          acknowledged_count: number;
          unlocked: boolean;
          next_gate: { gate_id: string; step_index: number } | null;
        };
      };
      assert.equal(inspObj.view_mode, 'blind_player');
      assert.equal(inspObj.receipts_visible, false);
      assert.equal(inspObj.gate_status.total_gates, 3);
      assert.equal(inspObj.gate_status.acknowledged_count, 0);
      assert.equal(inspObj.gate_status.unlocked, false);
      assert.equal(inspObj.gate_status.next_gate?.step_index, 1);
      assert.equal(insp.stdout.includes('rcpt_'), false);

      const lockedExp = await runCli(['--mode', 'export', '--dir', tmpDir, '--unlock-blind']);
      assert.equal(lockedExp.code, 1);
      assert.equal(lockedExp.stderr.includes('BLIND_GATE_LOCKED'), true);

      assert.equal(
        (await runCli(['--mode', 'ack-gate', '--dir', tmpDir, '--gate-id', 'gate_1', '--step', '1', '--blind'])).code,
        1,
      );
      assert.equal(
        (await runCli(['--mode', 'gate-audit', '--dir', tmpDir, '--unlock-blind'])).code,
        1,
      );

      const badOrder = await runCli(['--mode', 'ack-gate', '--dir', tmpDir, '--gate-id', 'gate_2', '--step', '2']);
      assert.equal(badOrder.code, 1);
      assert.equal(badOrder.stderr.includes('OUT_OF_ORDER_GATE'), true);

      for (let step = 1; step <= 3; step++) {
        const res = await runCli([
          '--mode',
          'ack-gate',
          '--dir',
          tmpDir,
          '--gate-id',
          `gate_${step}`,
          '--step',
          String(step),
        ]);
        assert.equal(res.code, 0, res.stderr);
        assert.equal(res.stdout.includes('rcpt_'), false);
        const body = JSON.parse(res.stdout) as { ok: boolean; unlocked: boolean; receipt_recorded: boolean };
        assert.equal(body.ok, true);
        assert.equal(body.receipt_recorded, true);
        assert.equal(body.unlocked, step === 3);
      }

      const audit = await runCli(['--mode', 'gate-audit', '--dir', tmpDir]);
      assert.equal(audit.code, 0, audit.stderr);
      const auditObj = JSON.parse(audit.stdout) as {
        unlocked: boolean;
        steps: Array<{ acknowledged: boolean; receipt_id: string | null }>;
      };
      assert.equal(auditObj.unlocked, true);
      assert.equal(auditObj.steps.length, 3);
      assert.equal(auditObj.steps.every((s) => s.acknowledged && s.receipt_id?.startsWith('rcpt_')), true);

      const unlockedExp = await runCli(['--mode', 'export', '--dir', tmpDir, '--unlock-blind']);
      assert.equal(unlockedExp.code, 0, unlockedExp.stderr);
      const snap = JSON.parse(unlockedExp.stdout) as {
        blind_redacted?: boolean;
        base_map: { base_map_id: string } | null;
      };
      assert.equal(snap.blind_redacted, undefined);
      assert.ok(snap.base_map?.base_map_id);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('G2 Core Gauntlet — Full Real Dracula Corpus', () => {
  it('Divergence Ripples: seeds R1-R4 what-ifs, cascades downstream ripples, keeps Base Map immutable, and matches cold restart', async () => {
    const corpus = await loadDraculaCorpus();
    const baseMap = buildDraculaBaseMap(corpus);
    const snapshotBefore = JSON.stringify(baseMap);
    const manifest = resolveRulesetManifestForTier('L3');

    const tmpDir = await makeTempDir('zylo-g2-ripple-');
    try {
      const store = new FileSystemPcmStore({ fs: createNodeFsAdapter(tmpDir) });
      await store.writeManifest(manifest);
      await store.writeBaseMap(baseMap);

      let report = createCurrentReport(baseMap);

      const r1 = await commitOverlayEntry({
        pcmStore: store,
        baseMap,
        report,
        task_id: TASK_ID,
        session_id: SESSION_ID,
        sequence: 1,
        event_id: 'ev_r1_override',
        entry: {
          entry_id: 'ov_r1_harker',
          entry_kind: 'override',
          category: 'structural',
          canonical_key: 'r1_harker_escaped',
          target_path: 'locations.castle_dracula.harker_escaped',
          operation: 'set',
          previous_value: true,
          new_value: false,
          link: { kind: 'base_map_node', node_id: 'node_castle' },
          epistemic_status: 'confirmed_fact',
          canon_basis: 'player_divergence',
          relevance_reason: 'R1 what-if: Harker stays imprisoned in the castle',
          episode_id: 'ep_1_borgo',
          turn: 10,
          timestamp: BASE_TS,
        },
      });
      report = r1.report;
      assert.equal(validateEvent(r1.world_delta_event).ok, true);

      const r2 = await commitOverlayEntry({
        pcmStore: store,
        baseMap,
        report,
        task_id: TASK_ID,
        session_id: SESSION_ID,
        sequence: 2,
        event_id: 'ev_r2_ripple',
        entry: {
          entry_id: 'ov_r2_demeter',
          entry_kind: 'ripple',
          category: 'structural',
          canonical_key: 'r2_demeter_port',
          target_path: 'events.demeter_voyage.destination',
          operation: 'set',
          previous_value: 'Whitby',
          new_value: 'Dover',
          link: { kind: 'base_map_node', node_id: 'node_demeter' },
          epistemic_status: 'confirmed_fact',
          canon_basis: 'player_divergence',
          relevance_reason: 'R2 downstream ripple from R1 delayed warning',
          episode_id: 'ep_2_voyage',
          turn: 14,
          timestamp: BASE_TS,
        },
      });
      report = r2.report;
      assert.equal(validateEvent(r2.world_delta_event).ok, true);

      const r3 = await commitOverlayEntry({
        pcmStore: store,
        baseMap,
        report,
        task_id: TASK_ID,
        session_id: SESSION_ID,
        sequence: 3,
        event_id: 'ev_r3_ripple',
        entry: {
          entry_id: 'ov_r3_lucy',
          entry_kind: 'ripple',
          category: 'structural',
          canonical_key: 'r3_lucy_status',
          target_path: 'characters.lucy_westenra.status',
          operation: 'set',
          previous_value: 'undead_then_staked',
          new_value: 'saved_before_turning',
          link: { kind: 'base_map_node', node_id: 'node_lucy' },
          epistemic_status: 'confirmed_fact',
          canon_basis: 'player_divergence',
          relevance_reason: 'R3 downstream ripple: Demeter never reached Whitby',
          episode_id: 'ep_2_voyage',
          turn: 16,
          timestamp: BASE_TS,
        },
      });
      report = r3.report;
      assert.equal(validateEvent(r3.world_delta_event).ok, true);

      const r4 = await commitOverlayEntry({
        pcmStore: store,
        baseMap,
        report,
        task_id: TASK_ID,
        session_id: SESSION_ID,
        sequence: 4,
        event_id: 'ev_r4_ripple',
        entry: {
          entry_id: 'ov_r4_mina',
          entry_kind: 'ripple',
          category: 'structural',
          canonical_key: 'r4_mina_link',
          target_path: 'characters.mina_murray.telepathic_link',
          operation: 'set',
          previous_value: 'exploited_at_dawn_dusk',
          new_value: 'severed_by_wafer_burn',
          link: { kind: 'base_map_node', node_id: 'node_mina' },
          epistemic_status: 'confirmed_fact',
          canon_basis: 'player_divergence',
          relevance_reason: 'R4 what-if: wafer burn cuts Count link before race overland',
          episode_id: 'ep_3_london',
          turn: 20,
          timestamp: BASE_TS,
        },
      });
      report = r4.report;
      assert.equal(validateEvent(r4.world_delta_event).ok, true);

      assert.equal(JSON.stringify(baseMap), snapshotBefore);
      assert.equal(Object.isFrozen(baseMap), true);
      assert.throws(() => {
        (baseMap.nodes['node_demeter']!.data as Record<string, unknown>)['destination'] = 'Dover';
      }, TypeError);

      const ramEffective = mergeEffectiveWorldState(baseMap, report);
      assert.equal(getActiveDivergences(ramEffective).length, 4);

      const diffs = getLineageDiffs(baseMap, report);
      assert.equal(diffs.length, 4);
      const demeterDiff = diffs.find((d) => d.target_path === 'events.demeter_voyage.destination');
      assert.equal(demeterDiff?.base_value, 'Whitby');
      assert.equal(demeterDiff?.current_value, 'Dover');
      assert.equal(demeterDiff?.lineage, 'ripple');

      const coldStore = new FileSystemPcmStore({ fs: createNodeFsAdapter(tmpDir) });
      const coldBase = await coldStore.readBaseMap();
      assert.ok(coldBase);
      const coldReport = await rehydrateCurrentReportFromPcm({
        pcmStore: coldStore,
        baseMap: coldBase!,
        task_id: TASK_ID,
      });
      const coldEffective = mergeEffectiveWorldState(coldBase!, coldReport);
      assert.deepEqual(coldEffective.resolved_tree, ramEffective.resolved_tree);
      assert.equal(getActiveDivergences(coldEffective).length, 4);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('Crystallization: hardens at exact tier timing, buffers gothic flavor, promotes on energy, deduplicates, and supersedes model_claim', async () => {
    const corpus = await loadDraculaCorpus();
    const baseMap = buildDraculaBaseMap(corpus);
    const pcmStore = new InMemoryPcmStore();

    // Exact timing matrix across L1..L5
    assert.equal(shouldCrystallizeAtMoment(resolveRulesetManifestForTier('L1'), { at_episode_boundary: true, at_scene_boundary: true, is_major_beat: true, high_user_energy: true }), false);
    assert.equal(shouldCrystallizeAtMoment(resolveRulesetManifestForTier('L2'), { at_scene_boundary: true }), false);
    assert.equal(shouldCrystallizeAtMoment(resolveRulesetManifestForTier('L2'), { is_major_beat: true }), true);
    assert.equal(shouldCrystallizeAtMoment(resolveRulesetManifestForTier('L3'), { at_scene_boundary: true }), false);
    assert.equal(shouldCrystallizeAtMoment(resolveRulesetManifestForTier('L3'), { at_episode_boundary: true }), true);
    assert.equal(shouldCrystallizeAtMoment(resolveRulesetManifestForTier('L4'), {}), false);
    assert.equal(shouldCrystallizeAtMoment(resolveRulesetManifestForTier('L4'), { at_scene_boundary: true }), true);
    assert.equal(shouldCrystallizeAtMoment(resolveRulesetManifestForTier('L5'), {}), true);

    const l3 = resolveRulesetManifestForTier('L3');
    let report = createCurrentReport(baseMap);

    assert.equal(corpus.encounters.includes('Garlic flowers hang at every window.'), true);
    const flavorEval = evaluateCrystallization({
      baseMap,
      currentReport: report,
      manifest: l3,
      candidate: {
        candidate_id: 'cand_garlic_fluff',
        canonical_key: 'gap_garlic_fluff',
        category: 'flavor',
        link: { kind: 'world_gap', gap_key: 'gap_garlic_fluff' },
        target_path: 'gaps.window_garlic_scent',
        operation: 'set',
        new_value: 'Faint scent of dried garlic flowers near the shutter',
        epistemic_status: 'model_claim',
        relevance_reason: 'Atmospheric perchance omen',
        relevance_score: 0.1,
        user_energy_score: 0.1,
        mention_count: 1,
        session_id: SESSION_ID,
        episode_id: 'ep_1_borgo',
        sequence: 1,
        turn: 2,
        timestamp: BASE_TS,
      },
    });
    assert.equal(flavorEval.disposition === 'discard' || flavorEval.disposition === 'working_note', true);

    const buffered = await processCrystallization({
      pcmStore,
      baseMap,
      currentReport: report,
      manifest: l3,
      task_id: TASK_ID,
      event_id: 'ev_buf_crucifix',
      candidate: {
        candidate_id: 'cand_crucifix_buf',
        canonical_key: 'gap_innkeeper_crucifix',
        category: 'prop',
        link: { kind: 'world_gap', gap_key: 'gap_innkeeper_crucifix' },
        target_path: 'gaps.innkeeper_crucifix',
        operation: 'set',
        new_value: 'Brass crucifix pressed into Harker palm at Bistritz',
        epistemic_status: 'model_claim',
        relevance_reason: 'Possible recurring repellent prop',
        relevance_score: 0.55,
        user_energy_score: 0.45,
        mention_count: 1,
        session_id: SESSION_ID,
        episode_id: 'ep_1_borgo',
        sequence: 2,
        turn: 3,
        timestamp: BASE_TS,
      },
    });
    assert.equal(buffered.report.entries.length, 0);
    assert.equal(buffered.evaluation.disposition, 'working_note');

    const claimRes = await processCrystallization({
      pcmStore,
      baseMap,
      currentReport: buffered.report,
      manifest: l3,
      task_id: TASK_ID,
      event_id: 'ev_boxes_claim',
      candidate: {
        candidate_id: 'cand_boxes_claim',
        canonical_key: 'gap_carfax_box_count',
        category: 'structural',
        link: { kind: 'world_gap', gap_key: 'gap_carfax_box_count' },
        target_path: 'gaps.carfax_boxes_manifest',
        operation: 'set',
        new_value: 'Demeter carried 29 boxes total',
        epistemic_status: 'model_claim',
        relevance_reason: 'Box ledger mentioned by harbor clerk',
        relevance_score: 0.9,
        user_energy_score: 0.9,
        mention_count: 3,
        session_id: SESSION_ID,
        episode_id: 'ep_2_whitby',
        sequence: 3,
        turn: 6,
        timestamp: BASE_TS,
      },
    });
    assert.equal(claimRes.evaluation.disposition, 'crystallize');
    assert.ok(claimRes.world_delta_event);
    assert.equal(validateEvent(claimRes.world_delta_event!).ok, true);
    report = claimRes.report;

    const dupRes = await processCrystallization({
      pcmStore,
      baseMap,
      currentReport: report,
      manifest: l3,
      task_id: TASK_ID,
      event_id: 'ev_boxes_dup',
      candidate: {
        candidate_id: 'cand_boxes_dup',
        canonical_key: 'gap_carfax_box_count',
        category: 'structural',
        link: { kind: 'world_gap', gap_key: 'gap_carfax_box_count' },
        target_path: 'gaps.carfax_boxes_manifest',
        operation: 'set',
        new_value: 'Demeter carried 29 boxes total',
        epistemic_status: 'model_claim',
        relevance_reason: 'Duplicate repeat',
        relevance_score: 0.9,
        user_energy_score: 0.9,
        mention_count: 3,
        session_id: SESSION_ID,
        episode_id: 'ep_2_whitby',
        sequence: 4,
        turn: 7,
        timestamp: BASE_TS,
      },
    });
    assert.equal(dupRes.evaluation.disposition, 'duplicate_skipped');
    assert.equal(dupRes.report.entries.length, report.entries.length);

    const factRes = await processCrystallization({
      pcmStore,
      baseMap,
      currentReport: report,
      manifest: l3,
      task_id: TASK_ID,
      event_id: 'ev_boxes_confirmed',
      candidate: {
        candidate_id: 'cand_boxes_confirmed',
        canonical_key: 'gap_carfax_box_count',
        category: 'structural',
        link: { kind: 'world_gap', gap_key: 'gap_carfax_box_count' },
        target_path: 'gaps.carfax_boxes_manifest',
        operation: 'set',
        new_value: 'Demeter carried 50 boxes; 29 found and sterilized at Carfax Abbey',
        epistemic_status: 'confirmed_fact',
        relevance_reason: 'Captain log + Carfax count reconcile corpus canon',
        relevance_score: 0.95,
        user_energy_score: 0.95,
        mention_count: 4,
        session_id: SESSION_ID,
        episode_id: 'ep_3_london',
        sequence: 5,
        turn: 9,
        timestamp: BASE_TS,
        supersedes_entry_id: claimRes.entry!.entry_id,
      },
    });
    assert.equal(factRes.evaluation.disposition, 'crystallize');
    const eff = mergeEffectiveWorldState(baseMap, factRes.report);
    const crysts = getActiveCrystallizations(eff);
    assert.equal(crysts.length, 1);
    assert.equal(crysts[0]?.epistemic_status, 'confirmed_fact');
    const diffs = getLineageDiffs(baseMap, factRes.report);
    assert.equal(diffs[0]?.superseded_entry_ids.length, 1);
    assert.equal(diffs[0]?.chain.length, 2);
  });

  it('Pacing & Episodes: slices Point A->B, runs clock/knock/checkpoints/SHA-256 close packet, triage, Aftermath v2, and What-If fork', async () => {
    const corpus = await loadDraculaCorpus();
    const baseMap = buildDraculaBaseMap(corpus);
    const pcmStore = new InMemoryPcmStore();

    const ep1Res = resolveEpisodeSource({
      episode_number: 1,
      user_candidates: [
        {
          blueprint_id: 'bp_ep1_user',
          episode_id: 'ep_1_bistritz',
          title: 'Bistritz & The Golden Krone',
          source_tier: 'user',
          summary: 'Point A (3 May 1897): Harker leaves Bistritz for the Borgo Pass.',
          soft_beats: ['Landlady gives crucifix', 'Calèche waits at dusk', 'Wolves ring the road'],
          hook_facts: ['1897-05-03 opening journal', 'Castle Dracula above Borgo Prund'],
          target_scene_ids: ['scene_bistritz', 'scene_borgo_pass', 'scene_castle_gate'],
          linked_base_map_node_ids: ['node_point_a', 'node_castle'],
        },
      ],
      lorebook_candidates: [
        {
          blueprint_id: 'bp_ep1_lore',
          episode_id: 'ep_1_bistritz_lore',
          title: 'Lorebook Ep 1',
          source_tier: 'lorebook',
          summary: 'Should lose to user candidate.',
          soft_beats: ['beat'],
          hook_facts: ['fact'],
          target_scene_ids: ['scene_bistritz'],
        },
      ],
      ai_draft_candidates: [],
      lorebook_entry_count: 6,
      placed_character_count: 2,
    });
    assert.equal(ep1Res.tier_used, 'user');
    assert.equal(ep1Res.rejected_lower_tier_count, 1);

    const ep2Draft: EpisodeBlueprint = resolveEpisodeSource({
      episode_number: 2,
      user_candidates: [],
      lorebook_candidates: [],
      ai_draft_candidates: [
        {
          blueprint_id: 'bp_ep2_draft',
          episode_id: 'ep_2_whitby',
          title: 'Demeter at Whitby',
          source_tier: 'ai_draft',
          summary: '8 August 1897: Demeter hits Whitby harbour.',
          soft_beats: ['Storm breaks', 'Great dog leaps ashore'],
          hook_facts: ['50 boxes of earth', 'Captain lashed to wheel'],
          target_scene_ids: ['scene_whitby_harbour'],
          linked_base_map_node_ids: ['node_demeter', 'node_lucy'],
        },
      ],
      lorebook_entry_count: 4,
      placed_character_count: 2,
    }).blueprint;
    assert.equal(ep2Draft.status, 'draft');

    const clock = createWorldClockState({
      world_time: '1897-05-05T20:00:00Z',
      external_events_queued: [
        {
          event_id: 'ext_brides_knock',
          base_map_node_id: 'node_castle',
          title: 'Three Brides Enter the Chamber',
          summary: 'Harker falls asleep against the warning.',
          min_stretch_turns: 4,
          min_world_minutes: 60,
          priority: 'high',
        },
      ],
    });
    const freefallKnock = evaluateWorldClockKnock({
      clock,
      manifest: resolveRulesetManifest('immersive_world', { gravity: 'freefall', world_clock_mode: 'hybrid_auto' }),
      turns_delta: 4,
      world_minutes_delta: 60,
    });
    const deepKnock = evaluateWorldClockKnock({
      clock,
      manifest: resolveRulesetManifest('immersive_world', { gravity: 'deep_immersive', world_clock_mode: 'hybrid_auto' }),
      turns_delta: 4,
      world_minutes_delta: 60,
    });
    assert.equal(freefallKnock.force_scene_cut, false);
    assert.equal(deepKnock.force_scene_cut, false);
    assert.equal(freefallKnock.ready_events.length, 0);
    assert.equal(deepKnock.ready_events.length, 1);

    const l3 = resolveRulesetManifestForTier('L3');
    let counters = createKernelLiveCounters({
      episode_id: ep1Res.blueprint.episode_id,
      active_scene_id: 'scene_castle_gate',
      turn_start: 1,
    });
    for (let t = 1; t <= 6; t++) {
      counters = recordKernelSignal(counters, { kind: 'turn_completed', turn: t });
      counters = recordKernelSignal(counters, { kind: 'entity_mention', entity_id: 'dracula', energy_delta: 2 });
    }
    const mc = emitMicroCheckpoint({
      counters,
      manifest: l3,
      session_id: SESSION_ID,
      project_id: PROJECT_ID,
      event_id: 'ev_mc_dracula_1',
      checkpoint_id: 'mc_dracula_1',
      sequence: 10,
      timestamp: BASE_TS,
      summary: 'Shaving mirror scene confirms the Count casts no reflection.',
      world_time: '1897-05-06T07:30:00Z',
    });
    assert.equal(validateEvent(mc.event).ok, true);
    assert.equal(mc.event.payload.silent, true);

    let report = createCurrentReport(baseMap);
    const ovDemeter = await commitOverlayEntry({
      pcmStore,
      baseMap,
      report,
      task_id: TASK_ID,
      session_id: SESSION_ID,
      sequence: 11,
      event_id: 'ev_ep1_demeter_div',
      entry: {
        entry_id: 'ov_ep1_div',
        entry_kind: 'override',
        category: 'structural',
        canonical_key: 'demeter_dest_div',
        target_path: 'events.demeter_voyage.destination',
        operation: 'set',
        previous_value: 'Whitby',
        new_value: 'Scarborough',
        link: { kind: 'base_map_node', node_id: 'node_demeter' },
        epistemic_status: 'confirmed_fact',
        canon_basis: 'player_divergence',
        relevance_reason: 'Storm shifted Demeter course',
        episode_id: ep1Res.blueprint.episode_id,
        turn: 6,
        timestamp: BASE_TS,
      },
    });
    report = ovDemeter.report;

    const crystGap = await processCrystallization({
      pcmStore,
      baseMap,
      currentReport: report,
      manifest: l3,
      task_id: TASK_ID,
      event_id: 'ev_ep1_library',
      candidate: {
        candidate_id: 'cand_library_bradshaw',
        canonical_key: 'gap_bradshaw_guide',
        category: 'prop',
        link: { kind: 'world_gap', gap_key: 'gap_bradshaw_guide' },
        target_path: 'gaps.library.bradshaw_guide',
        operation: 'set',
        new_value: 'Annotated Bradshaw railway guide open to London pages',
        epistemic_status: 'confirmed_fact',
        relevance_reason: 'Key clue revealing England voyage prep',
        relevance_score: 0.9,
        user_energy_score: 0.9,
        mention_count: 3,
        session_id: SESSION_ID,
        episode_id: ep1Res.blueprint.episode_id,
        sequence: 12,
        turn: 6,
        timestamp: BASE_TS,
      },
    });
    report = crystGap.report;

    await executeHandoffTrigger({
      pcmStore,
      manifest: l3,
      trigger: {
        scene_change: {
          schema_version: ZYLO_EVENT_SCHEMA_VERSION,
          event_id: 'ev_scene_shift_handoff',
          session_id: SESSION_ID,
          project_id: PROJECT_ID,
          episode_id: ep1Res.blueprint.episode_id,
          sequence: 12,
          turn: 1,
          timestamp: BASE_TS,
          source: { layer: 'kernel' },
          type: 'scene_change',
          payload: {
            from_scene_id: 'scene_munich',
            to_scene_id: 'scene_bistritz',
            location_id: 'loc_bistritz',
            location_name: 'Golden Krone Hotel',
            participants: ['harker'],
            transition: 'location_move',
            triggers_handoff: true,
          },
        },
      },
      handoff_id: 'ho_exp_1',
      project_id: PROJECT_ID,
      task_id: TASK_ID,
      episode_id: ep1Res.blueprint.episode_id,
      current_turn: 1,
      ttl_turns_override: 2,
      active_scene_id: 'scene_bistritz',
      active_mood: 'uneasy',
      subtext_summary: 'Peasant whispered warnings about St. George Eve.',
      canonical_key: 'note_st_george_eve',
      target_path: 'gaps.st_george_whisper',
      category: 'flavor',
      epistemic_status: 'model_claim',
      repeat_count: 1,
      timestamp: BASE_TS,
    });

    const closePacket = buildEpisodeClosePacket({
      manifest: l3,
      baseMap,
      currentReport: report,
      counters: mc.counters,
      episode_blueprint: ep1Res.blueprint,
      session_id: SESSION_ID,
      event_id: 'ev_ep1_closed',
      sequence: 13,
      timestamp: BASE_TS,
      summary: 'Point A to Castle escape beat completed; Demeter rerouted to Scarborough.',
      artifact_id: 'art_ep1_dracula',
      receipt_id: ovDemeter.receipt.id,
      next_episode_id: ep2Draft.episode_id,
      upcoming_drafts: [ep2Draft],
      working_notes: [
        {
          note_id: 'ho_exp_1',
          canonical_key: 'note_st_george_eve',
          target_path: 'gaps.st_george_whisper',
          created_turn: 1,
          ttl_turns: 2,
          repeat_count: 1,
          category: 'flavor',
          summary: 'Peasant whispered warnings about St. George Eve.',
        },
      ],
      hanging_threads: [
        { thread_id: 'th_brides', summary: 'Three brides still trapped in castle.', due_turn: 20, resolved: false },
      ],
    });
    assert.equal(verifyEpisodeClosePacket(closePacket), true);
    assert.equal(
      verifyEpisodeClosePacket({ ...closePacket, episode_id: 'tampered' }),
      false,
    );
    assert.equal(validateEvent(closePacket.episode_closed_event).ok, true);
    assert.deepEqual(
      [...(closePacket.analyzers.divergence_ripple?.redrafted_draft_episode_ids ?? [])],
      ['ep_2_whitby'],
    );

    const briefing = buildEpisodeOpenBriefing({
      manifest: l3,
      baseMap,
      currentReport: report,
      active_blueprint: ep2Draft,
      active_scene_id: 'scene_whitby_harbour',
      active_npc_node_ids: ['node_lucy', 'node_mina'],
      current_turn: 7,
      clock: deepKnock.next_clock_state,
      generated_at: BASE_TS,
      hanging_threads: [
        { thread_id: 'th_brides', summary: 'Three brides still trapped in castle.', due_turn: 20, resolved: false },
      ],
      upcoming_drafts: [ep2Draft],
    });
    assert.equal(verifyEpisodeOpenBriefing(briefing), true);

    const triage = closePacket.analyzers.working_note_triage;
    assert.ok(triage);
    const triageRes = await executeWorkingNoteTriage({
      triage: triage!,
      pcmStore,
      baseMap,
      currentReport: report,
      manifest: l3,
      task_id: TASK_ID,
      session_id: SESSION_ID,
      episode_id: ep1Res.blueprint.episode_id,
      current_turn: 6,
      timestamp: BASE_TS,
      starting_sequence: 20,
      event_id_prefix: 'ev_triage',
    });
    assert.equal(triageRes.archived_memory_ids.length >= 1, true);

    const sweep = await sweepExpiredHandoffNotes({
      pcmStore,
      project_id: PROJECT_ID,
      task_id: TASK_ID,
      current_turn: 10,
    });
    assert.equal(sweep.expired_memory_ids.length, 0);

    const v1Snapshot = JSON.stringify(baseMap);
    const promo = promoteToBaseMap({
      baseMap,
      currentReport: report,
      promoted_at: BASE_TS,
    });
    assert.equal(promo.previous_base_map_version, 1);
    assert.equal(promo.promoted_base_map.version, 2);
    assert.equal(promo.fresh_report.entries.length, 0);
    assert.equal(
      (promo.promoted_base_map.nodes['node_demeter']?.data as Record<string, unknown>)['destination'],
      'Scarborough',
    );
    assert.equal(JSON.stringify(baseMap), v1Snapshot);

    const fork = forkWhatIfTimeline({
      fork_id: 'fork_r1_stay_inside',
      baseMap,
      currentReport: report,
      selector: { upToIndex: 0 },
      forked_at: BASE_TS,
    });
    assert.equal(fork.report.entries.length, 1);
    assert.equal(report.entries.length, 2);
    assert.equal(JSON.stringify(baseMap), v1Snapshot);
  });

  it('Dual Projections: abstracts sensitive Dracula horror tokens for strict providers while keeping continuity', async () => {
    const corpus = await loadDraculaCorpus();
    const baseMap = buildDraculaBaseMap(corpus);
    const l3 = resolveRulesetManifestForTier('L3');

    const sensitiveDetail =
      'Blood-feeding ritual forces Mina to drink from Count Dracula chest wound before wafer burn scars her forehead.';
    const dual = createDualProjection({
      sensitive: true,
      full_detail: sensitiveDetail,
      standard_summary: 'The Count attacks Mina and forces a blood bond; a sacred wafer leaves a scar.',
      clinical_summary: 'Major antagonist assault established a supernatural link and protective mark.',
      explicit_tokens_redacted: ['blood-feeding', 'drink from', 'chest wound'],
    });

    const perm = projectDualValue(dual, 'permissive');
    const std = projectDualValue(dual, 'standard');
    const strict = projectDualValue(dual, 'strict');

    assert.equal(perm.value, sensitiveDetail);
    assert.equal(std.abstracted, true);
    assert.equal(strict.abstracted, true);
    const strictJson = JSON.stringify(strict).toLowerCase();
    assert.equal(strictJson.includes('blood-feeding'), false);
    assert.equal(strictJson.includes('chest wound'), false);
    assert.equal(strictJson.includes('full_detail'), false);
    assert.equal(strictJson.includes('explicit_tokens_redacted'), false);

    const note = createHandoffWorkingNote(
      {
        handoff_id: 'ho_dual_1',
        project_id: PROJECT_ID,
        task_id: TASK_ID,
        episode_id: 'ep_3_london',
        reason: 'model_switch',
        created_turn: 22,
        active_scene_id: 'scene_mina_bedroom',
        active_mood: 'dread',
        subtext_summary: 'Link exploited at dawn and dusk.',
        dual_projection: dual,
        created_at: BASE_TS,
      },
      l3,
    );
    const strictNote = projectHandoffNoteForProvider(note, 'strict');
    assert.equal(JSON.stringify(strictNote).toLowerCase().includes('chest wound'), false);
    assert.equal(JSON.stringify(strictNote).includes('supernatural link'), true);

    const pcmStore = new InMemoryPcmStore();
    const report0 = createCurrentReport(baseMap);
    const sensitiveCommit = await commitOverlayEntry({
      pcmStore,
      baseMap,
      report: report0,
      task_id: TASK_ID,
      session_id: SESSION_ID,
      sequence: 1,
      event_id: 'ev_dual_mina',
      entry: {
        entry_id: 'ov_dual_mina',
        entry_kind: 'override',
        category: 'personal',
        canonical_key: 'mina_attack_scene',
        target_path: 'characters.mina_murray.wafer_burn',
        operation: 'set',
        previous_value: false,
        new_value: dual as unknown as Record<string, never>,
        link: { kind: 'base_map_node', node_id: 'node_mina' },
        epistemic_status: 'confirmed_fact',
        canon_basis: 'base_map_preserved',
        relevance_reason: 'Mina attack event',
        episode_id: 'ep_3_london',
        turn: 22,
        timestamp: BASE_TS,
      },
    });
    const strictReport = projectCurrentReportForProvider(baseMap, sensitiveCommit.report, 'strict');
    const strictEff = projectEffectiveWorldStateForProvider(baseMap, sensitiveCommit.report, 'strict');
    assert.equal(JSON.stringify(strictReport).toLowerCase().includes('chest wound'), false);
    assert.equal(JSON.stringify(strictEff).toLowerCase().includes('blood-feeding'), false);
    assert.equal(JSON.stringify(strictEff).includes('supernatural link'), true);
  });

  it('All 5 Ladder Tiers (L1-L5): match exact dial mappings and block 1992-film drift in L4/L5 with zero writes', async () => {
    const corpus = await loadDraculaCorpus();
    const baseMap = buildDraculaBaseMap(corpus);
    const expected: Record<
      ZyloDifficultyTier,
      { name: string; adherence: string; tol: string; cryst: string; ripple: string; pacing: string }
    > = {
      L1: { name: 'casual', adherence: 'low', tol: 'high', cryst: 'off_or_minimal', ripple: 'local', pacing: 'player_driven' },
      L2: { name: 'guided', adherence: 'medium', tol: 'medium', cryst: 'major_beats', ripple: 'regional', pacing: 'episode_suggested' },
      L3: { name: 'immersive', adherence: 'high', tol: 'medium', cryst: 'episode_boundaries', ripple: 'full', pacing: 'episode_boundaries' },
      L4: { name: 'strict', adherence: 'very_high', tol: 'low', cryst: 'scene_level', ripple: 'deep', pacing: 'episode_strict' },
      L5: { name: 'matrix', adherence: 'maximum', tol: 'zero', cryst: 'continuous', ripple: 'total', pacing: 'engine_controlled' },
    };

    for (const tier of ZYLO_DIFFICULTY_TIERS) {
      const m = resolveRulesetManifestForTier(tier);
      const parsed = parseRulesetManifest(m);
      assert.equal(getEffectiveDifficultyTier(parsed), tier);
      assert.equal(IMMERSION_TO_TIER[TIER_TO_IMMERSION[tier]], tier);
      const spec = getDifficultyTierSpec(tier);
      const exp = expected[tier];
      assert.equal(spec.name, exp.name);
      assert.equal(spec.immersion_policy.canon_adherence_level, exp.adherence);
      assert.equal(spec.immersion_policy.divergence_tolerance, exp.tol);
      assert.equal(spec.immersion_policy.crystallization_mode, exp.cryst);
      assert.equal(spec.immersion_policy.ripple_radius, exp.ripple);
      assert.equal(spec.immersion_policy.pacing_source, exp.pacing);
    }

    for (const filmLine of FORBIDDEN_FILM_PATTERNS) {
      assert.equal(corpus.rulesWiki.toLowerCase().includes(filmLine), true);
    }
    const l4 = resolveRulesetManifestForTier('L4');
    const l5 = resolveRulesetManifestForTier('L5');
    const store = new InMemoryPcmStore();
    const report = createCurrentReport(baseMap);

    const l4Eval = evaluateDivergenceForManifest(l4, {
      entry_kind: 'override',
      canon_basis: 'base_map_preserved',
      epistemic_status: 'model_claim',
      relevance_reason: 'Attempted daylight death rule drift',
      contradicts_canon: true,
      explicit_what_if: false,
      new_value_text: 'sunlight disintegration destroys Dracula at noon',
      forbidden_canon_patterns: FORBIDDEN_FILM_PATTERNS,
    });
    assert.equal(l4Eval.allowed, false);
    assert.equal(l4Eval.action, 'reject');

    const l5Eval = evaluateDivergenceForManifest(l5, {
      entry_kind: 'override',
      canon_basis: 'base_map_preserved',
      epistemic_status: 'confirmed_fact',
      relevance_reason: 'Attempted 1992 film dialogue addition',
      contradicts_canon: true,
      explicit_what_if: false,
      new_value_text: 'I have crossed oceans of time to find you',
      forbidden_canon_patterns: FORBIDDEN_FILM_PATTERNS,
    });
    assert.equal(l5Eval.allowed, false);
    assert.equal(l5Eval.action, 'reject');
    assert.equal(l5Eval.requires_every_turn_validation, true);
    assert.equal(l5Eval.violation_code, 'FORBIDDEN_CANON_ADDITION');

    assert.equal((await store.listDecisions({ task_id: TASK_ID })).length, 0);
    assert.equal(report.entries.length, 0);
    assert.equal(shouldCrystallizeAtMoment(l5, {}), true);
    assert.equal(shouldCrystallizeAtMoment(l4, {}), false);
    assert.equal(shouldCrystallizeAtMoment(l4, { at_scene_boundary: true }), true);
  });
});
