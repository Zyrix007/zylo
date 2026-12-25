import type { JsonObject, JsonValue } from '../events/types.js';
import { assertBaseMapImmutable, createBaseMap } from '../world/base-map.js';
import { mergeEffectiveWorldState } from '../world/merge.js';
import { createCurrentReport, validateCurrentReport } from '../world/overlay.js';
import { sliceCurrentReport } from '../world/rehydrate.js';
import {
  WorldValidationError,
  checkAllowedKeys,
  deepCloneJson,
  deepFreeze,
  hasOwn,
  isPlainObject,
  isValidIsoUtcTimestamp,
  type WorldValidationIssue,
} from '../world/shared.js';
import type { BaseMap, BaseMapNode, CurrentReport, CurrentReportSliceSelector } from '../world/types.js';
import type { BaseMapPromotionResult, WhatIfForkResult } from './types.js';

function getValueAtPath(root: Record<string, unknown>, path: string): { found: boolean; value: unknown } {
  const segments = path.split('.');
  let cursor: unknown = root;
  for (const seg of segments) {
    if (!isPlainObject(cursor) || !hasOwn(cursor, seg)) {
      return { found: false, value: undefined };
    }
    cursor = cursor[seg];
  }
  return { found: true, value: cursor };
}

function setNestedObjectPath(target: Record<string, unknown>, relPath: string, value: JsonValue): void {
  const segs = relPath.split('.');
  let cursor = target;
  for (let i = 0; i < segs.length - 1; i++) {
    const seg = segs[i]!;
    if (!hasOwn(cursor, seg) || !isPlainObject(cursor[seg])) {
      cursor[seg] = {};
    }
    cursor = cursor[seg] as Record<string, unknown>;
  }
  cursor[segs[segs.length - 1]!] = deepCloneJson(value);
}

function sanitizeNodeId(rawPath: string): string {
  return `gap_${rawPath.replace(/[^a-zA-Z0-9_-]+/g, '_')}`;
}

export interface PromoteToBaseMapParams {
  readonly baseMap: BaseMap;
  readonly currentReport: CurrentReport;
  readonly promoted_at: string;
  readonly new_base_map_id?: string;
  readonly new_title?: string;
}

/**
 * Pure, non-destructive Base Map Promotion for post-ending Aftermath play:
 * bakes the full `EffectiveWorldState` into a brand-new immutable `BaseMap`
 * (`version + 1`) with a zeroed `CurrentReport`, leaving `BaseMap` v1 and the
 * prior `CurrentReport` strictly untouched.
 */
export function promoteToBaseMap(params: PromoteToBaseMapParams): BaseMapPromotionResult {
  if (!isPlainObject(params)) {
    throw new WorldValidationError([
      { path: 'params', code: 'INVALID_TYPE', message: 'Expected plain PromoteToBaseMapParams object' },
    ]);
  }
  const pIssues: WorldValidationIssue[] = [];
  checkAllowedKeys(
    params as unknown as Record<string, unknown>,
    new Set(['baseMap', 'currentReport', 'promoted_at', 'new_base_map_id', 'new_title']),
    'params',
    pIssues,
  );
  if (pIssues.length > 0) {
    throw new WorldValidationError(pIssues);
  }
  assertBaseMapImmutable(params.baseMap);
  const reportRes = validateCurrentReport(params.currentReport);
  if (!reportRes.ok) {
    throw new WorldValidationError(reportRes.issues);
  }
  if (!isValidIsoUtcTimestamp(params.promoted_at)) {
    throw new WorldValidationError([
      { path: 'promoted_at', code: 'INVALID_TIMESTAMP', message: 'Expected valid ISO 8601 UTC timestamp' },
    ]);
  }

  const effective = mergeEffectiveWorldState(params.baseMap, reportRes.value);
  const tree = effective.resolved_tree as unknown as Record<string, unknown>;
  const nextNodes: Record<string, BaseMapNode> = {};
  const basePaths: string[] = [];

  // 1. Re-bake every existing Base Map node with its merged effective subtree.
  for (const nodeId of Object.keys(params.baseMap.nodes).sort()) {
    const node = params.baseMap.nodes[nodeId]!;
    basePaths.push(node.target_path);
    const lookup = getValueAtPath(tree, node.target_path);
    const nextData = lookup.found && isPlainObject(lookup.value)
      ? (deepCloneJson(lookup.value) as JsonObject)
      : deepCloneJson(node.data);
    nextNodes[node.node_id] = {
      node_id: node.node_id,
      kind: node.kind,
      target_path: node.target_path,
      title: node.title,
      structural: node.structural,
      data: nextData,
      ...(node.tags ? { tags: [...node.tags] } : {}),
    };
  }

  // 2. Promote crystallized world_gap entries into non-colliding BaseMap nodes.
  const gapPaths: Array<{ path: string; value: JsonValue; structural: boolean }> = [];
  for (const entry of Object.values(effective.entries)) {
    if (entry.lineage !== 'crystallized') continue;
    const collidesWithBase = basePaths.some(
      (bp) =>
        entry.target_path === bp ||
        entry.target_path.startsWith(`${bp}.`) ||
        bp.startsWith(`${entry.target_path}.`),
    );
    if (!collidesWithBase) {
      gapPaths.push({
        path: entry.target_path,
        value: deepCloneJson(entry.value),
        structural: entry.category === 'structural',
      });
    }
  }

  // Group non-colliding crystallized leaves under the shallowest safe prefix
  // that does not collide with any existing Base Map node path.
  const grouped = new Map<string, { data: Record<string, unknown>; structural: boolean }>();
  const sortedGaps = gapPaths.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));

  for (const gap of sortedGaps) {
    const segs = gap.path.split('.');
    // Choose a prefix length >= 1 where the prefix neither equals nor is an ancestor of a base path.
    // Fold one level up for paths with 3+ segments (any value type) and for 2-segment
    // primitive paths, so multi-segment gap leaves group under a shared prefix while
    // 2-segment object paths keep their own node for direct entry lookup in the effective state.
    let prefixLen = segs.length;
    if (segs.length > 2 || (segs.length === 2 && !isPlainObject(gap.value))) {
      prefixLen = segs.length - 1;
    }
    // Push deeper if chosen prefix collides with any existing basePath or is a primitive leaf inside an existing group.
    let prefix = segs.slice(0, prefixLen).join('.');
    while (
      prefixLen < segs.length &&
      basePaths.some((bp) => bp === prefix || bp.startsWith(`${prefix}.`) || prefix.startsWith(`${bp}.`))
    ) {
      prefixLen += 1;
      prefix = segs.slice(0, prefixLen).join('.');
    }

    const existingGroup = grouped.get(prefix);
    if (prefixLen === segs.length && isPlainObject(gap.value)) {
      const merged = existingGroup?.data ?? {};
      for (const k of Object.keys(gap.value)) {
        merged[k] = deepCloneJson((gap.value as Record<string, JsonValue>)[k]);
      }
      grouped.set(prefix, {
        data: merged,
        structural: (existingGroup?.structural ?? false) || gap.structural,
      });
    } else if (prefixLen === segs.length) {
      // Standalone primitive gap at a single-segment path: wrap in { value } so node.data stays an object.
      grouped.set(prefix, {
        data: { ...(existingGroup?.data ?? {}), value: gap.value },
        structural: (existingGroup?.structural ?? false) || gap.structural,
      });
    } else {
      const rel = segs.slice(prefixLen).join('.');
      const targetObj = existingGroup?.data ?? {};
      setNestedObjectPath(targetObj, rel, gap.value);
      grouped.set(prefix, {
        data: targetObj,
        structural: (existingGroup?.structural ?? false) || gap.structural,
      });
    }
  }

  const sortedPrefixes = [...grouped.keys()].sort((a, b) => {
    const depthDiff = a.split('.').length - b.split('.').length;
    if (depthDiff !== 0) return depthDiff;
    return a < b ? -1 : a > b ? 1 : 0;
  });

  const survivingRoots = new Map<string, { data: Record<string, unknown>; structural: boolean }>();
  for (const prefix of sortedPrefixes) {
    const info = grouped.get(prefix)!;
    const rootAncestor = [...survivingRoots.keys()].find((root) => prefix.startsWith(`${root}.`));
    if (rootAncestor) {
      const parentInfo = survivingRoots.get(rootAncestor)!;
      const rel = prefix.slice(rootAncestor.length + 1);
      const existing = getValueAtPath(parentInfo.data, rel);
      if (existing.found && isPlainObject(existing.value) && isPlainObject(info.data)) {
        // Merge child data into existing parent subtree instead of replacing it,
        // so sibling fields (e.g. sub.alpha and sub.deep.beta) are preserved together.
        const merged = {
          ...(existing.value as Record<string, unknown>),
          ...(info.data as Record<string, unknown>),
        } as JsonObject;
        setNestedObjectPath(parentInfo.data, rel, merged);
      } else {
        setNestedObjectPath(parentInfo.data, rel, info.data as JsonObject);
      }
      if (info.structural) parentInfo.structural = true;
      continue;
    }
    survivingRoots.set(prefix, info);
  }

  for (const [prefix, info] of survivingRoots.entries()) {
    let nodeId = sanitizeNodeId(prefix);
    while (hasOwn(nextNodes as Record<string, unknown>, nodeId)) {
      nodeId = `${nodeId}_x`;
    }
    nextNodes[nodeId] = {
      node_id: nodeId,
      kind: 'world_fact',
      target_path: prefix,
      title: `Promoted canon: ${prefix}`,
      structural: info.structural,
      data: info.data as JsonObject,
      tags: ['promoted_from_overlay'],
    };
  }

  const promotedBaseMap = createBaseMap({
    schema_version: params.baseMap.schema_version,
    base_map_id: params.new_base_map_id ?? `${params.baseMap.base_map_id}_v${params.baseMap.version + 1}`,
    project_id: params.baseMap.project_id,
    version: params.baseMap.version + 1,
    title: params.new_title ?? `${params.baseMap.title} (v${params.baseMap.version + 1})`,
    created_at: params.promoted_at,
    nodes: nextNodes,
  });

  const freshReport = createCurrentReport(promotedBaseMap);
  const promotedEffective = mergeEffectiveWorldState(promotedBaseMap, freshReport);

  return deepFreeze({
    previous_base_map_id: params.baseMap.base_map_id,
    previous_base_map_version: params.baseMap.version,
    promoted_from_entry_count: reportRes.value.entries.length,
    promoted_base_map: promotedBaseMap,
    fresh_report: freshReport,
    effective_state: promotedEffective,
    promoted_at: params.promoted_at,
  });
}

export interface ForkWhatIfTimelineParams {
  readonly fork_id: string;
  readonly baseMap: BaseMap;
  readonly currentReport: CurrentReport;
  readonly selector: CurrentReportSliceSelector;
  readonly forked_at: string;
}

/**
 * Pure, non-destructive What-If Timeline Forking from any checkpoint, entry,
 * index, or turn. Leaves parent `BaseMap` v1, parent `CurrentReport`, and
 * prior receipts untouched.
 */
export function forkWhatIfTimeline(params: ForkWhatIfTimelineParams): WhatIfForkResult {
  if (!isPlainObject(params)) {
    throw new WorldValidationError([
      { path: 'params', code: 'INVALID_TYPE', message: 'Expected plain ForkWhatIfTimelineParams object' },
    ]);
  }
  const pIssues: WorldValidationIssue[] = [];
  checkAllowedKeys(
    params as unknown as Record<string, unknown>,
    new Set(['fork_id', 'baseMap', 'currentReport', 'selector', 'forked_at']),
    'params',
    pIssues,
  );
  if (pIssues.length > 0) {
    throw new WorldValidationError(pIssues);
  }
  assertBaseMapImmutable(params.baseMap);
  if (typeof params.fork_id !== 'string' || params.fork_id.trim().length === 0) {
    throw new WorldValidationError([
      { path: 'fork_id', code: 'EMPTY_STRING', message: 'fork_id must be a non-empty string' },
    ]);
  }
  if (!isValidIsoUtcTimestamp(params.forked_at)) {
    throw new WorldValidationError([
      { path: 'forked_at', code: 'INVALID_TIMESTAMP', message: 'Expected valid ISO 8601 UTC timestamp' },
    ]);
  }

  const slicedReport = sliceCurrentReport(params.currentReport, params.baseMap, params.selector);
  const forkedBaseMap = createBaseMap(deepCloneJson(params.baseMap));
  const forkedEffective = mergeEffectiveWorldState(forkedBaseMap, slicedReport);

  return deepFreeze({
    fork_id: params.fork_id,
    parent_base_map_id: params.baseMap.base_map_id,
    parent_base_map_version: params.baseMap.version,
    forked_at_selector: deepCloneJson(params.selector),
    forked_at: params.forked_at,
    base_map: forkedBaseMap,
    report: slicedReport,
    effective_state: forkedEffective,
  });
}
