import {
  ZYLO_EVENT_SCHEMA_VERSION,
  type EpisodeClosedEvent,
  type JsonObject,
} from '../events/types.js';
import { parseEvent } from '../events/validate.js';
import type { ZyloRulesetManifest } from '../manifest/types.js';
import { parseRulesetManifest } from '../manifest/validate.js';
import { assertBaseMapImmutable, getBaseMapNode } from '../world/base-map.js';
import { mergeEffectiveWorldState } from '../world/merge.js';
import { validateCurrentReport } from '../world/overlay.js';
import {
  FORBIDDEN_WORLD_KEYS,
  WorldValidationError,
  assertNoForbiddenKeys,
  checkAllowedKeys,
  deepCloneJson,
  deepFreeze,
  hasOwn,
  isPlainObject,
  isValidIsoUtcTimestamp,
  type WorldValidationIssue,
} from '../world/shared.js';
import type { BaseMap, CurrentReport, EffectiveWorldEntry } from '../world/types.js';
import { validateKernelLiveCounters } from './checkpoints.js';
import { evaluateWorldClockKnock } from './pacing.js';
import { evaluateSalienceTiering, filterHotCurrentReport } from './salience.js';
import { validateEpisodeBlueprint } from './sourcing.js';
import {
  ZYLO_EPISODE_SCHEMA_VERSION,
  type CharacterDriftItem,
  type CharacterDriftReport,
  type CharacterSheetBaseline,
  type DivergenceRippleItem,
  type DivergenceRippleReport,
  type EpisodeBlueprint,
  type EpisodeCloseAnalyzers,
  type EpisodeClosePacket,
  type EpisodeOpenWriterBriefing,
  type HangingThreadInput,
  type HangingThreadsReport,
  type KernelLiveCounters,
  type RoomKnowledgeClaim,
  type SaliencePolicy,
  type SecretRoomAuditReport,
  type SecretRoomViolation,
  type SmartDeskNpcScope,
  type UndoFrictionSignalReport,
  type UserEnergyMapItem,
  type UserEnergyMapReport,
  type WorkingNoteTriageInput,
  type WorkingNoteTriageItem,
  type WorkingNoteTriageReport,
  type WorldClockState,
} from './types.js';

/**
 * Pure-JS FIPS 180-4 SHA-256 (zero dependencies, zero `node:` imports)
 * over canonical sorted-key UTF-8 JSON for tamper-evident boundary packets.
 */
function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalStringify(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  const pairs: string[] = [];
  for (const key of keys) {
    if (obj[key] !== undefined) {
      pairs.push(`${JSON.stringify(key)}:${canonicalStringify(obj[key])}`);
    }
  }
  return `{${pairs.join(',')}}`;
}

const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

function sha256Hex(message: string): string {
  const bytes = new TextEncoder().encode(message);
  const bitLen = bytes.length * 8;
  const padLen = ((bytes.length + 9 + 63) >> 6) << 6;
  const padded = new Uint8Array(padLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  const highBits = Math.floor(bitLen / 0x100000000);
  const lowBits = bitLen >>> 0;
  view.setUint32(padLen - 8, highBits, false);
  view.setUint32(padLen - 4, lowBits, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < padLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15]!, 7) ^ rotr(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3);
      const s1 = rotr(w[i - 2]!, 17) ^ rotr(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((word) => word.toString(16).padStart(8, '0'))
    .join('');
}

export function canonicalPacketHash(packetWithoutHash: Record<string, unknown>): string {
  const copy: Record<string, unknown> = {};
  for (const key of Object.keys(packetWithoutHash)) {
    if (key !== 'integrity_hash') {
      copy[key] = packetWithoutHash[key];
    }
  }
  return `sha256:${sha256Hex(canonicalStringify(copy))}`;
}

const CLOSE_PACKET_KEYS = new Set([
  'schema_version',
  'packet_kind',
  'project_id',
  'episode_id',
  'episode_number',
  'switchboard',
  'analyzers',
  'salience',
  'redrafted_draft_episode_ids',
  'episode_closed_event',
  'generated_at',
  'integrity_hash',
]);

const OPEN_BRIEFING_KEYS = new Set([
  'schema_version',
  'packet_kind',
  'project_id',
  'episode_id',
  'episode_number',
  'active_blueprint',
  'smart_desk',
  'knock_check',
  'refreshed_drafts',
  'generated_at',
  'integrity_hash',
]);

const ANALYZER_KEYS = new Set([
  'user_energy_map',
  'character_drift',
  'divergence_ripple',
  'working_note_triage',
  'hanging_threads',
  'secret_room_audit',
  'undo_friction_signal',
]);

const CLOSE_PARAMS_KEYS = new Set([
  'manifest',
  'baseMap',
  'currentReport',
  'counters',
  'episode_blueprint',
  'session_id',
  'event_id',
  'sequence',
  'timestamp',
  'summary',
  'artifact_id',
  'receipt_id',
  'next_episode_id',
  'world_time',
  'model_id',
  'character_sheets',
  'upcoming_drafts',
  'working_notes',
  'hanging_threads',
  'room_knowledge_claims',
  'salience_policy',
]);

const OPEN_PARAMS_KEYS = new Set([
  'manifest',
  'baseMap',
  'currentReport',
  'active_blueprint',
  'active_scene_id',
  'active_npc_node_ids',
  'current_turn',
  'clock',
  'generated_at',
  'npc_secrets',
  'entity_energy',
  'hanging_threads',
  'upcoming_drafts',
  'salience_policy',
  'world_clock_turns_delta',
  'world_clock_minutes_delta',
  'manual_clock_advance',
]);

function hasOnlyAllowedKeys(obj: Record<string, unknown>, allowed: ReadonlySet<string>): boolean {
  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_WORLD_KEYS.has(key) || !allowed.has(key)) return false;
  }
  return true;
}

export function verifyEpisodeClosePacket(packet: unknown): boolean {
  if (!isPlainObject(packet)) return false;
  if (!hasOnlyAllowedKeys(packet, CLOSE_PACKET_KEYS)) return false;
  if (packet['packet_kind'] !== 'episode_close_archivist_review') return false;
  if (packet['schema_version'] !== ZYLO_EPISODE_SCHEMA_VERSION) return false;
  if (typeof packet['integrity_hash'] !== 'string') return false;
  if (!isPlainObject(packet['switchboard']) || !isPlainObject(packet['analyzers'])) return false;
  if (!hasOnlyAllowedKeys(packet['switchboard'], ANALYZER_KEYS)) return false;
  if (!hasOnlyAllowedKeys(packet['analyzers'], ANALYZER_KEYS)) return false;
  try {
    assertNoForbiddenKeys(packet, 'packet');
  } catch {
    return false;
  }
  // Switchboard integrity: disabled analyzers MUST be strictly null.
  for (const key of ANALYZER_KEYS) {
    if (!hasOwn(packet['switchboard'], key) || !hasOwn(packet['analyzers'], key)) return false;
    const enabled = packet['switchboard'][key];
    if (typeof enabled !== 'boolean') return false;
    if (!enabled && packet['analyzers'][key] !== null) {
      return false;
    }
  }
  // Event contract integrity.
  try {
    parseEvent(packet['episode_closed_event']);
  } catch {
    return false;
  }
  const expected = canonicalPacketHash(packet);
  return packet['integrity_hash'] === expected;
}

export function verifyEpisodeOpenBriefing(briefing: unknown): boolean {
  if (!isPlainObject(briefing)) return false;
  if (!hasOnlyAllowedKeys(briefing, OPEN_BRIEFING_KEYS)) return false;
  if (briefing['packet_kind'] !== 'episode_open_writer_briefing') return false;
  if (briefing['schema_version'] !== ZYLO_EPISODE_SCHEMA_VERSION) return false;
  if (typeof briefing['integrity_hash'] !== 'string') return false;
  try {
    assertNoForbiddenKeys(briefing, 'briefing');
  } catch {
    return false;
  }
  const bpRes = validateEpisodeBlueprint(briefing['active_blueprint']);
  if (!bpRes.ok) return false;
  const expected = canonicalPacketHash(briefing);
  return briefing['integrity_hash'] === expected;
}

function buildUserEnergyMap(
  counters: KernelLiveCounters,
  sheets: readonly CharacterSheetBaseline[],
  report: CurrentReport,
): UserEnergyMapReport {
  const sheetByEntity = new Map<string, number>();
  for (const s of sheets) {
    sheetByEntity.set(s.character_id, s.importance_weight);
    sheetByEntity.set(s.target_path, s.importance_weight);
  }
  const rippleByEntity = new Map<string, number>();
  for (const e of report.entries) {
    if (e.entry_kind === 'override' || e.entry_kind === 'ripple') {
      rippleByEntity.set(e.target_path, (rippleByEntity.get(e.target_path) ?? 0) + 1);
      if (e.link.kind === 'base_map_node') {
        rippleByEntity.set(e.link.node_id, (rippleByEntity.get(e.link.node_id) ?? 0) + 1);
      }
    }
  }

  const keys = new Set<string>([
    ...Object.keys(counters.mentions_by_entity),
    ...Object.keys(counters.energy_by_entity),
  ]);
  const ranked: UserEnergyMapItem[] = [];
  let totalEnergy = 0;

  for (const entityId of keys) {
    const mentions = counters.mentions_by_entity[entityId] ?? 0;
    const energy = counters.energy_by_entity[entityId] ?? 0;
    totalEnergy += energy;
    const importance = sheetByEntity.get(entityId) ?? 1;
    const rippleWeight = 1 + (rippleByEntity.get(entityId) ?? 0) * 0.25;
    const weighted = Number((energy * importance * rippleWeight).toFixed(4));
    ranked.push({
      entity_id: entityId,
      mentions,
      energy,
      sheet_importance: importance,
      ripple_weight: rippleWeight,
      weighted_score: weighted,
    });
  }

  ranked.sort((a, b) => {
    if (b.weighted_score !== a.weighted_score) return b.weighted_score - a.weighted_score;
    return a.entity_id < b.entity_id ? -1 : a.entity_id > b.entity_id ? 1 : 0;
  });

  return {
    total_energy: Number(totalEnergy.toFixed(6)),
    ranked_entities: ranked,
  };
}

function buildCharacterDrift(
  sheets: readonly CharacterSheetBaseline[],
  report: CurrentReport,
  effectiveEntries: Readonly<Record<string, EffectiveWorldEntry>>,
): CharacterDriftReport {
  const drifted: CharacterDriftItem[] = [];
  for (const sheet of sheets) {
    for (const field of Object.keys(sheet.baseline_traits)) {
      const baseVal = sheet.baseline_traits[field]!;
      const fullPath = `${sheet.target_path}.${field}`;
      const subEntry = effectiveEntries[fullPath];
      const rootEntry = effectiveEntries[sheet.target_path];
      let currentVal: string | number | boolean | null = baseVal;
      let hitCount = 0;

      if (subEntry) {
        if (
          typeof subEntry.value === 'string' ||
          typeof subEntry.value === 'number' ||
          typeof subEntry.value === 'boolean' ||
          subEntry.value === null
        ) {
          currentVal = subEntry.value;
          hitCount = subEntry.applied_entry_ids.length;
        }
      } else if (rootEntry && isPlainObject(rootEntry.value) && hasOwn(rootEntry.value, field)) {
        const v = rootEntry.value[field];
        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' || v === null) {
          currentVal = v;
          hitCount = report.entries.filter((e) => e.target_path === sheet.target_path || e.target_path === fullPath).length;
        }
      }

      if (currentVal !== baseVal) {
        drifted.push({
          character_id: sheet.character_id,
          target_path: sheet.target_path,
          field,
          baseline_value: baseVal,
          current_value: currentVal,
          classification: hitCount >= 2 ? 'permanent_growth_candidate' : 'temporary_crack',
          entry_count: hitCount,
        });
      }
    }
  }
  return { drifted_characters: drifted };
}

function buildDivergenceRipple(
  report: CurrentReport,
  upcomingDrafts: readonly EpisodeBlueprint[],
): DivergenceRippleReport {
  const divergences = report.entries.filter(
    (e) => e.entry_kind === 'override' || e.entry_kind === 'ripple',
  );
  const impacted: DivergenceRippleItem[] = [];
  const redraftedIds: string[] = [];

  for (const draft of upcomingDrafts) {
    if (draft.status !== 'draft') continue;
    const matchedNodeIds = new Set<string>();
    const matchedEntryIds = new Set<string>();

    for (const entry of divergences) {
      if (
        entry.link.kind === 'base_map_node' &&
        draft.linked_base_map_node_ids.includes(entry.link.node_id)
      ) {
        matchedNodeIds.add(entry.link.node_id);
        matchedEntryIds.add(entry.entry_id);
      }
    }

    if (matchedEntryIds.size > 0) {
      const impact = [...divergences].some(
        (e) => matchedEntryIds.has(e.entry_id) && e.category === 'structural',
      )
        ? 'invalidated'
        : 'affected';
      impacted.push({
        draft_episode_id: draft.episode_id,
        draft_title: draft.title,
        matched_node_ids: [...matchedNodeIds].sort(),
        matched_entry_ids: [...matchedEntryIds].sort(),
        impact,
      });
      redraftedIds.push(draft.episode_id);
    }
  }

  return {
    divergence_count: divergences.length,
    impacted_drafts: impacted,
    redrafted_draft_episode_ids: redraftedIds,
  };
}

function buildWorkingNoteTriage(
  notes: readonly WorkingNoteTriageInput[],
  currentTurn: number,
  report: CurrentReport,
): WorkingNoteTriageReport {
  const crystallizedKeys = new Set(
    report.entries.filter((e) => e.entry_kind === 'crystallization').map((e) => e.canonical_key),
  );
  const items: WorkingNoteTriageItem[] = [];
  const expiredIds: string[] = [];
  const promotionIds: string[] = [];
  const retainedIds: string[] = [];

  for (const note of notes) {
    const expired = currentTurn >= note.created_turn + note.ttl_turns;
    if (crystallizedKeys.has(note.canonical_key)) {
      items.push({
        note_id: note.note_id,
        canonical_key: note.canonical_key,
        action: 'expire',
        reason: 'Already crystallized into Current Report.',
      });
      expiredIds.push(note.note_id);
    } else if (note.repeat_count >= 2 && note.category !== 'flavor') {
      items.push({
        note_id: note.note_id,
        canonical_key: note.canonical_key,
        action: 'promote_to_current_report',
        reason: `Repeated pattern (repeat_count=${note.repeat_count}) in category "${note.category}".`,
      });
      promotionIds.push(note.note_id);
    } else if (expired) {
      items.push({
        note_id: note.note_id,
        canonical_key: note.canonical_key,
        action: 'expire',
        reason: `TTL elapsed (${currentTurn} >= ${note.created_turn + note.ttl_turns}) without promotion.`,
      });
      expiredIds.push(note.note_id);
    } else {
      items.push({
        note_id: note.note_id,
        canonical_key: note.canonical_key,
        action: 'retain',
        reason: `Still within TTL (expires at turn ${note.created_turn + note.ttl_turns}).`,
      });
      retainedIds.push(note.note_id);
    }
  }

  return {
    items,
    expired_ids: expiredIds,
    promotion_candidate_ids: promotionIds,
    retained_ids: retainedIds,
  };
}

function buildHangingThreads(
  threads: readonly HangingThreadInput[],
  currentTurn: number,
): HangingThreadsReport {
  const openThreads: HangingThreadInput[] = [];
  const dueThreads: HangingThreadInput[] = [];
  const resolvedIds: string[] = [];

  for (const t of threads) {
    if (t.resolved) {
      resolvedIds.push(t.thread_id);
    } else {
      openThreads.push(deepCloneJson(t));
      if (t.due_turn !== null && t.due_turn <= currentTurn) {
        dueThreads.push(deepCloneJson(t));
      }
    }
  }

  return {
    open_threads: openThreads,
    due_threads: dueThreads,
    resolved_thread_ids: resolvedIds,
  };
}

function buildSecretRoomAudit(claims: readonly RoomKnowledgeClaim[]): SecretRoomAuditReport {
  const violations: SecretRoomViolation[] = [];
  for (const c of claims) {
    if (c.privacy_tag === 'public') continue;
    if (!c.allowed_entity_ids.includes(c.speaker_id)) {
      violations.push({
        claim_id: c.claim_id,
        speaker_id: c.speaker_id,
        secret_key: c.secret_key,
        privacy_tag: c.privacy_tag,
        scene_id: c.disclosed_in_scene_id,
        reason: `Speaker "${c.speaker_id}" referenced ${c.privacy_tag} knowledge "${c.secret_key}" outside allowed epistemic boundary.`,
      });
    }
  }
  return {
    checked_claims: claims.length,
    violations,
    clean: violations.length === 0,
  };
}

function buildUndoFrictionSignal(counters: KernelLiveCounters): UndoFrictionSignalReport {
  const signals: string[] = [];
  const score = Number(
    (
      counters.rollback_count * 1.5 +
      counters.model_switch_count * 1.0 +
      counters.quick_polish_count * 0.5
    ).toFixed(2),
  );
  if (counters.rollback_count >= 2) signals.push('high_rollback_friction');
  if (counters.model_switch_count >= 2) signals.push('frequent_model_switching');
  if (counters.quick_polish_count >= 3) signals.push('heavy_quick_polish_reliance');
  return {
    rollback_count: counters.rollback_count,
    model_switch_count: counters.model_switch_count,
    quick_polish_count: counters.quick_polish_count,
    friction_score: score,
    signals,
  };
}

export interface BuildEpisodeClosePacketParams {
  readonly manifest: ZyloRulesetManifest;
  readonly baseMap: BaseMap;
  readonly currentReport: CurrentReport;
  readonly counters: KernelLiveCounters;
  readonly episode_blueprint: EpisodeBlueprint;
  readonly session_id: string;
  readonly event_id: string;
  readonly sequence: number;
  readonly timestamp: string;
  readonly summary: string;
  readonly artifact_id: string;
  readonly receipt_id: string;
  readonly next_episode_id?: string | null;
  readonly world_time?: string | null;
  readonly model_id?: string;
  readonly character_sheets?: readonly CharacterSheetBaseline[];
  readonly upcoming_drafts?: readonly EpisodeBlueprint[];
  readonly working_notes?: readonly WorkingNoteTriageInput[];
  readonly hanging_threads?: readonly HangingThreadInput[];
  readonly room_knowledge_claims?: readonly RoomKnowledgeClaim[];
  readonly salience_policy?: SaliencePolicy;
}

/**
 * Deterministic Episode Close Two-Speed Boundary Analysis packet builder.
 * Strictly gates each analyzer by `ac_2`'s `manifest.boundary_analysis`
 * switchboard (disabled => `null`), runs non-destructive Hot/Cold salience
 * tiering, emits an `ac_1`-validated `episode_closed` event, and seals the
 * packet with a canonical SHA-256 `integrity_hash`.
 */
export function buildEpisodeClosePacket(
  params: BuildEpisodeClosePacketParams,
): EpisodeClosePacket {
  if (!isPlainObject(params)) {
    throw new WorldValidationError([
      { path: 'params', code: 'INVALID_TYPE', message: 'Expected plain BuildEpisodeClosePacketParams object' },
    ]);
  }
  const pIssues: WorldValidationIssue[] = [];
  checkAllowedKeys(params as unknown as Record<string, unknown>, CLOSE_PARAMS_KEYS, 'params', pIssues);
  if (pIssues.length > 0) {
    throw new WorldValidationError(pIssues);
  }
  if (params.character_sheets !== undefined) {
    if (!Array.isArray(params.character_sheets)) {
      throw new WorldValidationError([{ path: 'character_sheets', code: 'INVALID_TYPE', message: 'Expected array' }]);
    }
    assertNoForbiddenKeys(params.character_sheets, 'character_sheets');
    for (let i = 0; i < params.character_sheets.length; i++) {
      const s = params.character_sheets[i];
      if (!isPlainObject(s)) {
        throw new WorldValidationError([{ path: `character_sheets[${i}]`, code: 'INVALID_TYPE', message: 'Expected plain object' }]);
      }
      const sIssues: WorldValidationIssue[] = [];
      checkAllowedKeys(s, new Set(['character_id', 'target_path', 'importance_weight', 'baseline_traits']), `character_sheets[${i}]`, sIssues);
      if (typeof s['importance_weight'] !== 'number' || !Number.isFinite(s['importance_weight']) || s['importance_weight'] < 0) {
        sIssues.push({ path: `character_sheets[${i}].importance_weight`, code: 'OUT_OF_RANGE', message: 'Expected finite number >= 0' });
      }
      if (!isPlainObject(s['baseline_traits'])) {
        sIssues.push({ path: `character_sheets[${i}].baseline_traits`, code: 'INVALID_TYPE', message: 'Expected plain baseline_traits object' });
      }
      if (sIssues.length > 0) throw new WorldValidationError(sIssues);
    }
  }
  if (params.working_notes !== undefined) {
    if (!Array.isArray(params.working_notes)) {
      throw new WorldValidationError([{ path: 'working_notes', code: 'INVALID_TYPE', message: 'Expected array' }]);
    }
    assertNoForbiddenKeys(params.working_notes, 'working_notes');
    for (let i = 0; i < params.working_notes.length; i++) {
      const n = params.working_notes[i];
      if (!isPlainObject(n)) {
        throw new WorldValidationError([{ path: `working_notes[${i}]`, code: 'INVALID_TYPE', message: 'Expected plain object' }]);
      }
      const nIssues: WorldValidationIssue[] = [];
      checkAllowedKeys(
        n,
        new Set(['note_id', 'canonical_key', 'target_path', 'created_turn', 'ttl_turns', 'repeat_count', 'category', 'summary']),
        `working_notes[${i}]`,
        nIssues,
      );
      if (nIssues.length > 0) throw new WorldValidationError(nIssues);
    }
  }
  if (params.hanging_threads !== undefined) {
    if (!Array.isArray(params.hanging_threads)) {
      throw new WorldValidationError([{ path: 'hanging_threads', code: 'INVALID_TYPE', message: 'Expected array' }]);
    }
    assertNoForbiddenKeys(params.hanging_threads, 'hanging_threads');
    for (let i = 0; i < params.hanging_threads.length; i++) {
      const t = params.hanging_threads[i];
      if (!isPlainObject(t)) {
        throw new WorldValidationError([{ path: `hanging_threads[${i}]`, code: 'INVALID_TYPE', message: 'Expected plain object' }]);
      }
      const tIssues: WorldValidationIssue[] = [];
      checkAllowedKeys(t, new Set(['thread_id', 'summary', 'due_turn', 'resolved', 'target_path']), `hanging_threads[${i}]`, tIssues);
      if (tIssues.length > 0) throw new WorldValidationError(tIssues);
    }
  }
  if (params.room_knowledge_claims !== undefined) {
    if (!Array.isArray(params.room_knowledge_claims)) {
      throw new WorldValidationError([{ path: 'room_knowledge_claims', code: 'INVALID_TYPE', message: 'Expected array' }]);
    }
    assertNoForbiddenKeys(params.room_knowledge_claims, 'room_knowledge_claims');
    for (let i = 0; i < params.room_knowledge_claims.length; i++) {
      const c = params.room_knowledge_claims[i];
      if (!isPlainObject(c)) {
        throw new WorldValidationError([{ path: `room_knowledge_claims[${i}]`, code: 'INVALID_TYPE', message: 'Expected plain object' }]);
      }
      const cIssues: WorldValidationIssue[] = [];
      checkAllowedKeys(
        c,
        new Set(['claim_id', 'speaker_id', 'secret_key', 'allowed_entity_ids', 'privacy_tag', 'disclosed_in_scene_id']),
        `room_knowledge_claims[${i}]`,
        cIssues,
      );
      const tag = c['privacy_tag'];
      if (tag !== 'public' && tag !== 'private' && tag !== 'secret') {
        cIssues.push({
          path: `room_knowledge_claims[${i}].privacy_tag`,
          code: 'INVALID_ENUM',
          message: 'Expected privacy_tag to be public, private, or secret',
        });
      }
      if (!Array.isArray(c['allowed_entity_ids'])) {
        cIssues.push({
          path: `room_knowledge_claims[${i}].allowed_entity_ids`,
          code: 'INVALID_TYPE',
          message: 'Expected allowed_entity_ids string array',
        });
      }
      if (cIssues.length > 0) throw new WorldValidationError(cIssues);
    }
  }
  assertBaseMapImmutable(params.baseMap);
  const manifest = parseRulesetManifest(params.manifest);
  const reportRes = validateCurrentReport(params.currentReport);
  if (!reportRes.ok) {
    throw new WorldValidationError(reportRes.issues);
  }
  const counterRes = validateKernelLiveCounters(params.counters);
  if (!counterRes.ok) {
    throw new WorldValidationError(counterRes.issues);
  }
  const bpRes = validateEpisodeBlueprint(params.episode_blueprint);
  if (!bpRes.ok) {
    throw new WorldValidationError(bpRes.issues);
  }
  if (!isValidIsoUtcTimestamp(params.timestamp)) {
    throw new WorldValidationError([
      { path: 'timestamp', code: 'INVALID_TIMESTAMP', message: 'Expected valid ISO 8601 UTC timestamp' },
    ]);
  }
  const bp = bpRes.value;
  const counters = counterRes.value;
  if (bp.episode_id !== counters.episode_id) {
    throw new WorldValidationError([
      {
        path: 'counters.episode_id',
        code: 'CROSS_FIELD_INVARIANT',
        message: `counters.episode_id "${counters.episode_id}" must match blueprint episode_id "${bp.episode_id}"`,
      },
    ]);
  }

  const effective = mergeEffectiveWorldState(params.baseMap, reportRes.value);
  const sw = manifest.boundary_analysis;
  const drafts = (params.upcoming_drafts ?? []).map((d) => {
    const r = validateEpisodeBlueprint(d, 'upcoming_draft');
    if (!r.ok) throw new WorldValidationError(r.issues);
    return r.value;
  });

  const divergenceRipple = sw.divergence_ripple
    ? buildDivergenceRipple(reportRes.value, drafts)
    : null;

  const analyzers: EpisodeCloseAnalyzers = {
    user_energy_map: sw.user_energy_map
      ? buildUserEnergyMap(counters, params.character_sheets ?? [], reportRes.value)
      : null,
    character_drift: sw.character_drift
      ? buildCharacterDrift(params.character_sheets ?? [], reportRes.value, effective.entries)
      : null,
    divergence_ripple: divergenceRipple,
    working_note_triage: sw.working_note_triage
      ? buildWorkingNoteTriage(params.working_notes ?? [], counters.current_turn, reportRes.value)
      : null,
    hanging_threads: sw.hanging_threads
      ? buildHangingThreads(params.hanging_threads ?? [], counters.current_turn)
      : null,
    secret_room_audit: sw.secret_room_audit
      ? buildSecretRoomAudit(params.room_knowledge_claims ?? [])
      : null,
    undo_friction_signal: sw.undo_friction_signal
      ? buildUndoFrictionSignal(counters)
      : null,
  };

  const salience = evaluateSalienceTiering({
    baseMap: params.baseMap,
    currentReport: reportRes.value,
    current_turn: counters.current_turn,
    entity_energy: counters.energy_by_entity,
    ...(params.salience_policy !== undefined ? { policy: params.salience_policy } : {}),
  });

  const redraftedIds = divergenceRipple?.redrafted_draft_episode_ids ?? [];

  const source: Record<string, unknown> = {
    layer: 'archivist',
    receipt_id: params.receipt_id,
  };
  if (params.model_id !== undefined) source['model_id'] = params.model_id;

  const payload: Record<string, unknown> = {
    episode_id: bp.episode_id,
    episode_number: bp.episode_number,
    title: bp.title,
    source_tier: bp.source_tier,
    turn_start: counters.turn_start,
    turn_end: counters.current_turn,
    summary: params.summary,
    artifact_id: params.artifact_id,
    receipt_id: params.receipt_id,
    divergence_count: effective.divergence_count,
    redrafted_draft_episode_ids: [...redraftedIds],
  };
  if (params.next_episode_id !== undefined) payload['next_episode_id'] = params.next_episode_id;

  const eventEnvelope: Record<string, unknown> = {
    schema_version: ZYLO_EVENT_SCHEMA_VERSION,
    event_id: params.event_id,
    session_id: params.session_id,
    project_id: params.baseMap.project_id,
    episode_id: bp.episode_id,
    sequence: params.sequence,
    turn: counters.current_turn,
    timestamp: params.timestamp,
    source,
    type: 'episode_closed',
    payload,
  };
  if (params.world_time !== undefined) eventEnvelope['world_time'] = params.world_time;

  const episodeClosedEvent = parseEvent(eventEnvelope) as EpisodeClosedEvent;

  const unsignedPacket: Record<string, unknown> = {
    schema_version: ZYLO_EPISODE_SCHEMA_VERSION,
    packet_kind: 'episode_close_archivist_review',
    project_id: params.baseMap.project_id,
    episode_id: bp.episode_id,
    episode_number: bp.episode_number,
    switchboard: deepCloneJson(sw),
    analyzers,
    salience,
    redrafted_draft_episode_ids: [...redraftedIds],
    episode_closed_event: episodeClosedEvent,
    generated_at: params.timestamp,
  };

  return deepFreeze({
    ...(unsignedPacket as unknown as Omit<EpisodeClosePacket, 'integrity_hash'>),
    integrity_hash: canonicalPacketHash(unsignedPacket),
  });
}

export interface BuildEpisodeOpenBriefingParams {
  readonly manifest: ZyloRulesetManifest;
  readonly baseMap: BaseMap;
  readonly currentReport: CurrentReport;
  readonly active_blueprint: EpisodeBlueprint;
  readonly active_scene_id: string;
  readonly active_npc_node_ids: readonly string[];
  readonly current_turn: number;
  readonly clock: WorldClockState;
  readonly generated_at: string;
  readonly npc_secrets?: Readonly<Record<string, readonly string[]>>;
  readonly entity_energy?: Readonly<Record<string, number>>;
  readonly hanging_threads?: readonly HangingThreadInput[];
  readonly upcoming_drafts?: readonly EpisodeBlueprint[];
  readonly salience_policy?: SaliencePolicy;
  readonly world_clock_turns_delta?: number;
  readonly world_clock_minutes_delta?: number;
  readonly manual_clock_advance?: boolean;
}

/**
 * Deterministic Episode Open Smart Desk Packing briefing for the Writer layer.
 * Excludes cold-archived entries from the default hot desk, runs knock-on-the-door
 * readiness check, and refreshes the next 1-2 draft episodes as soft facts.
 */
export function buildEpisodeOpenBriefing(
  params: BuildEpisodeOpenBriefingParams,
): EpisodeOpenWriterBriefing {
  if (!isPlainObject(params)) {
    throw new WorldValidationError([
      { path: 'params', code: 'INVALID_TYPE', message: 'Expected plain BuildEpisodeOpenBriefingParams object' },
    ]);
  }
  const pIssues: WorldValidationIssue[] = [];
  checkAllowedKeys(params as unknown as Record<string, unknown>, OPEN_PARAMS_KEYS, 'params', pIssues);
  if (typeof params.active_scene_id !== 'string' || params.active_scene_id.trim().length === 0) {
    pIssues.push({ path: 'active_scene_id', code: 'EMPTY_STRING', message: 'Expected non-empty active_scene_id' });
  }
  if (!Array.isArray(params.active_npc_node_ids)) {
    pIssues.push({ path: 'active_npc_node_ids', code: 'INVALID_TYPE', message: 'Expected string array' });
  } else {
    for (let i = 0; i < params.active_npc_node_ids.length; i++) {
      const id = params.active_npc_node_ids[i];
      if (typeof id !== 'string' || id.trim().length === 0) {
        pIssues.push({ path: `active_npc_node_ids[${i}]`, code: 'EMPTY_STRING', message: 'Expected non-empty NPC node id' });
      } else if (FORBIDDEN_WORLD_KEYS.has(id)) {
        pIssues.push({ path: `active_npc_node_ids[${i}]`, code: 'FORBIDDEN_KEY', message: `Forbidden key "${id}"` });
      }
    }
  }
  if (pIssues.length > 0) {
    throw new WorldValidationError(pIssues);
  }
  if (params.npc_secrets !== undefined) {
    if (!isPlainObject(params.npc_secrets)) {
      throw new WorldValidationError([{ path: 'npc_secrets', code: 'INVALID_TYPE', message: 'Expected plain object' }]);
    }
    assertNoForbiddenKeys(params.npc_secrets, 'npc_secrets');
  }
  if (params.entity_energy !== undefined) {
    if (!isPlainObject(params.entity_energy)) {
      throw new WorldValidationError([{ path: 'entity_energy', code: 'INVALID_TYPE', message: 'Expected plain object' }]);
    }
    assertNoForbiddenKeys(params.entity_energy, 'entity_energy');
  }
  if (params.hanging_threads !== undefined) {
    if (!Array.isArray(params.hanging_threads)) {
      throw new WorldValidationError([{ path: 'hanging_threads', code: 'INVALID_TYPE', message: 'Expected array' }]);
    }
    assertNoForbiddenKeys(params.hanging_threads, 'hanging_threads');
  }
  assertBaseMapImmutable(params.baseMap);
  const manifest = parseRulesetManifest(params.manifest);
  const reportRes = validateCurrentReport(params.currentReport);
  if (!reportRes.ok) throw new WorldValidationError(reportRes.issues);
  const bpRes = validateEpisodeBlueprint(params.active_blueprint);
  if (!bpRes.ok) throw new WorldValidationError(bpRes.issues);
  if (!isValidIsoUtcTimestamp(params.generated_at)) {
    throw new WorldValidationError([
      { path: 'generated_at', code: 'INVALID_TIMESTAMP', message: 'Expected valid ISO 8601 UTC timestamp' },
    ]);
  }

  const bp = bpRes.value;
  const partition = evaluateSalienceTiering({
    baseMap: params.baseMap,
    currentReport: reportRes.value,
    current_turn: params.current_turn,
    ...(params.entity_energy !== undefined ? { entity_energy: params.entity_energy } : {}),
    ...(params.salience_policy !== undefined ? { policy: params.salience_policy } : {}),
  });
  const hotReport = filterHotCurrentReport(params.baseMap, reportRes.value, partition);
  const hotEffective = mergeEffectiveWorldState(params.baseMap, hotReport);
  const hotIdSet = new Set(partition.hot_entry_ids);

  const hotEntries: EffectiveWorldEntry[] = [];
  for (const entry of Object.values(hotEffective.entries)) {
    if (entry.active_entry_id !== null && hotIdSet.has(entry.active_entry_id)) {
      hotEntries.push(deepCloneJson(entry));
    }
  }
  hotEntries.sort((a, b) => (a.target_path < b.target_path ? -1 : a.target_path > b.target_path ? 1 : 0));

  const activeNpcs: SmartDeskNpcScope[] = [];
  for (const nodeId of params.active_npc_node_ids) {
    const node = getBaseMapNode(params.baseMap, nodeId);
    if (!node) continue;
    const eff = hotEffective.entries[node.target_path];
    activeNpcs.push({
      character_id: node.node_id,
      target_path: node.target_path,
      known_secrets: [...(params.npc_secrets?.[node.node_id] ?? [])],
      effective_data: eff && isPlainObject(eff.value) ? (deepCloneJson(eff.value) as JsonObject) : null,
    });
  }

  const highEnergyEntities = Object.entries(params.entity_energy ?? {})
    .filter(([, score]) => typeof score === 'number' && Number.isFinite(score) && score >= 0.7)
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .map(([key]) => key);

  const dueThreads = (params.hanging_threads ?? [])
    .filter((t) => !t.resolved && t.due_turn !== null && t.due_turn <= params.current_turn)
    .map((t) => deepCloneJson(t));

  const knockCheck = evaluateWorldClockKnock({
    clock: params.clock,
    manifest,
    ...(params.world_clock_turns_delta !== undefined ? { turns_delta: params.world_clock_turns_delta } : {}),
    ...(params.world_clock_minutes_delta !== undefined
      ? { world_minutes_delta: params.world_clock_minutes_delta }
      : {}),
    ...(params.manual_clock_advance !== undefined ? { manual_advance: params.manual_clock_advance } : {}),
  });

  // Refresh next 1-2 draft episodes strictly as soft facts reflecting latest ripple ids.
  const divergences = reportRes.value.entries.filter(
    (e) => e.entry_kind === 'override' || e.entry_kind === 'ripple',
  );
  const refreshedDrafts: EpisodeBlueprint[] = [];
  for (const draft of (params.upcoming_drafts ?? []).slice(0, 2)) {
    const r = validateEpisodeBlueprint(draft, 'upcoming_draft');
    if (!r.ok) throw new WorldValidationError(r.issues);
    const dv = r.value;
    if (dv.status !== 'draft') continue;
    const rippleIds = divergences
      .filter(
        (e) =>
          e.link.kind === 'base_map_node' &&
          dv.linked_base_map_node_ids.includes(e.link.node_id),
      )
      .map((e) => e.entry_id)
      .sort();
    refreshedDrafts.push({
      ...dv,
      facts_not_orders: true,
      affected_by_ripple_entry_ids: rippleIds,
    });
  }

  const unsignedBriefing: Record<string, unknown> = {
    schema_version: ZYLO_EPISODE_SCHEMA_VERSION,
    packet_kind: 'episode_open_writer_briefing',
    project_id: params.baseMap.project_id,
    episode_id: bp.episode_id,
    episode_number: bp.episode_number,
    active_blueprint: bp,
    smart_desk: {
      active_scene_id: params.active_scene_id,
      active_npcs: activeNpcs,
      hot_entries: hotEntries,
      cold_entry_count_excluded: partition.cold_entries.length,
      high_energy_entities: highEnergyEntities,
      due_hanging_threads: dueThreads,
      relevant_base_map_node_ids: [...bp.linked_base_map_node_ids],
    },
    knock_check: knockCheck,
    refreshed_drafts: refreshedDrafts,
    generated_at: params.generated_at,
  };

  return deepFreeze({
    ...(unsignedBriefing as unknown as Omit<EpisodeOpenWriterBriefing, 'integrity_hash'>),
    integrity_hash: canonicalPacketHash(unsignedBriefing),
  });
}
