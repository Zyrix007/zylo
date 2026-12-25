import type { JsonObject, JsonValue } from '../events/types.js';
import {
  assertBaseMapImmutable,
  findBaseMapPathConflict,
  getNestedBaseMapValue,
} from './base-map.js';
import { validateCurrentReport } from './overlay.js';
import {
  FORBIDDEN_WORLD_KEYS,
  WorldValidationError,
  canonicalEqualJson,
  deepCloneJson,
  deepFreeze,
  hasOwn,
  isPlainObject,
  validateTargetPath,
  type WorldValidationIssue,
} from './shared.js';
import type {
  BaseMap,
  CurrentReport,
  EffectiveEntryLineage,
  EffectiveWorldEntry,
  EffectiveWorldState,
} from './types.js';

function applyOperation(
  currentValue: JsonValue | undefined,
  operation: 'set' | 'append' | 'remove' | 'increment',
  newValue: JsonValue,
  targetPath: string,
  entryId: string,
): JsonValue {
  switch (operation) {
    case 'set':
      return deepCloneJson(newValue);
    case 'append': {
      if (currentValue === undefined || currentValue === null) {
        return [deepCloneJson(newValue)];
      }
      if (!Array.isArray(currentValue)) {
        throw new WorldValidationError([
          {
            path: targetPath,
            code: 'MERGE_TYPE_CONFLICT',
            message: `Cannot apply "append" in entry "${entryId}" to non-array value`,
          },
        ]);
      }
      return [...deepCloneJson(currentValue), deepCloneJson(newValue)];
    }
    case 'remove': {
      if (currentValue === undefined || currentValue === null) {
        if (newValue === null) return null;
        throw new WorldValidationError([
          {
            path: targetPath,
            code: 'MERGE_TYPE_CONFLICT',
            message: `Cannot apply "remove" in entry "${entryId}" to empty/null value`,
          },
        ]);
      }
      if (Array.isArray(currentValue)) {
        return deepCloneJson(currentValue).filter((item) => !canonicalEqualJson(item, newValue));
      }
      if (isPlainObject(currentValue) && typeof newValue === 'string') {
        if (FORBIDDEN_WORLD_KEYS.has(newValue)) {
          throw new WorldValidationError([
            {
              path: targetPath,
              code: 'FORBIDDEN_KEY',
              message: `Forbidden key "${newValue}" in remove operation`,
            },
          ]);
        }
        const copy = deepCloneJson(currentValue) as Record<string, JsonValue>;
        delete copy[newValue];
        return copy;
      }
      if (newValue === null) {
        return null;
      }
      throw new WorldValidationError([
        {
          path: targetPath,
          code: 'MERGE_TYPE_CONFLICT',
          message: `Cannot apply "remove" in entry "${entryId}" to target type "${typeof currentValue}"`,
        },
      ]);
    }
    case 'increment': {
      if (typeof newValue !== 'number' || !Number.isFinite(newValue)) {
        throw new WorldValidationError([
          {
            path: targetPath,
            code: 'MERGE_TYPE_CONFLICT',
            message: `Entry "${entryId}" increment requires finite numeric new_value`,
          },
        ]);
      }
      if (
        currentValue !== undefined &&
        currentValue !== null &&
        (typeof currentValue !== 'number' || !Number.isFinite(currentValue))
      ) {
        throw new WorldValidationError([
          {
            path: targetPath,
            code: 'MERGE_TYPE_CONFLICT',
            message: `Cannot apply "increment" in entry "${entryId}" to non-numeric value`,
          },
        ]);
      }
      return newValue;
    }
  }
}

function setResolvedTreePath(tree: Record<string, unknown>, path: string, value: JsonValue): void {
  const issues: WorldValidationIssue[] = [];
  const validPath = validateTargetPath(path, path, issues);
  if (!validPath) {
    throw new WorldValidationError(issues);
  }
  const segments = validPath.split('.');
  let cursor = tree;
  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i]!;
    if (FORBIDDEN_WORLD_KEYS.has(seg)) {
      throw new WorldValidationError([
        { path, code: 'FORBIDDEN_KEY', message: `Forbidden segment "${seg}"` },
      ]);
    }
    if (!hasOwn(cursor, seg)) {
      cursor[seg] = {};
    } else if (!isPlainObject(cursor[seg])) {
      throw new WorldValidationError([
        {
          path,
          code: 'MERGE_PATH_COLLISION',
          message: `Path prefix "${segments.slice(0, i + 1).join('.')}" already holds a non-object value`,
        },
      ]);
    }
    cursor = cursor[seg] as Record<string, unknown>;
  }

  const leaf = segments[segments.length - 1]!;
  if (FORBIDDEN_WORLD_KEYS.has(leaf)) {
    throw new WorldValidationError([
      { path, code: 'FORBIDDEN_KEY', message: `Forbidden segment "${leaf}"` },
    ]);
  }
  if (hasOwn(cursor, leaf) && isPlainObject(cursor[leaf]) && !isPlainObject(value)) {
    throw new WorldValidationError([
      {
        path,
        code: 'MERGE_PATH_COLLISION',
        message: `Path "${path}" collides with existing nested object`,
      },
    ]);
  }
  cursor[leaf] = deepCloneJson(value);
}

/**
 * Pure, deterministic EffectiveWorldState resolver:
 *   EffectiveWorldState = merge(BaseMap, CurrentReport)
 *
 * Never mutates either input layer and preserves full lineage (base truth vs
 * active override/ripple/crystallized fact) plus a deeply frozen resolved tree
 * suitable for Writer/Archivist scene packets.
 */
export function mergeEffectiveWorldState(
  baseMap: BaseMap,
  currentReport: CurrentReport,
): EffectiveWorldState {
  assertBaseMapImmutable(baseMap);
  const reportRes = validateCurrentReport(currentReport);
  if (!reportRes.ok) {
    throw new WorldValidationError(reportRes.issues);
  }

  if (
    currentReport.project_id !== baseMap.project_id ||
    currentReport.base_map_id !== baseMap.base_map_id ||
    currentReport.base_map_version !== baseMap.version
  ) {
    throw new WorldValidationError([
      {
        path: 'currentReport',
        code: 'SCOPE_MISMATCH',
        message: 'CurrentReport does not match BaseMap project/id/version',
      },
    ]);
  }

  const workingEntries = new Map<string, EffectiveWorldEntry>();
  const baseNodesByPath = new Map<string, { node_id: string; data: JsonObject }>();

  // Deterministic sorted insertion from immutable Base Map.
  const nodeIds = Object.keys(baseMap.nodes).sort();
  for (const nodeId of nodeIds) {
    const node = baseMap.nodes[nodeId]!;
    const clonedData = deepCloneJson(node.data);
    baseNodesByPath.set(node.target_path, { node_id: node.node_id, data: clonedData });
    workingEntries.set(node.target_path, {
      target_path: node.target_path,
      value: deepCloneJson(clonedData),
      lineage: 'base_map',
      base_node_id: node.node_id,
      base_value: clonedData,
      active_entry_id: null,
      epistemic_status: 'confirmed_fact',
      canon_basis: 'base_map_preserved',
      category: node.structural ? 'structural' : 'flavor',
      applied_entry_ids: [],
    });
  }

  let divergenceCount = 0;
  let crystallizationCount = 0;

  // Replay Current Report entries strictly in append order.
  for (const entry of currentReport.entries) {
    if (entry.entry_kind === 'override' || entry.entry_kind === 'ripple') {
      divergenceCount += 1;
      if (entry.link.kind === 'base_map_node' && !hasOwn(baseMap.nodes as Record<string, unknown>, entry.link.node_id)) {
        throw new WorldValidationError([
          {
            path: entry.entry_id,
            code: 'CROSS_FIELD_INVARIANT',
            message: `Overlay entry references missing BaseMap node "${entry.link.node_id}"`,
          },
        ]);
      }
    } else {
      crystallizationCount += 1;
      const conflict = findBaseMapPathConflict(baseMap, entry.target_path);
      if (conflict) {
        throw new WorldValidationError([
          {
            path: entry.target_path,
            code: conflict.code,
            message: conflict.message,
          },
        ]);
      }
    }

    const prior = workingEntries.get(entry.target_path);
    const nestedBase =
      prior === undefined ? getNestedBaseMapValue(baseMap, entry.target_path) : null;
    const baseSeedValue =
      prior !== undefined
        ? prior.value
        : nestedBase?.found
          ? (deepCloneJson(nestedBase.value) as JsonValue)
          : undefined;
    const nextValue = applyOperation(
      baseSeedValue,
      entry.operation,
      entry.new_value,
      entry.target_path,
      entry.entry_id,
    );

    const lineage: EffectiveEntryLineage =
      entry.entry_kind === 'crystallization' ? 'crystallized' : entry.entry_kind;

    const baseNodeInfo = baseNodesByPath.get(entry.target_path);
    workingEntries.set(entry.target_path, {
      target_path: entry.target_path,
      value: nextValue,
      lineage,
      base_node_id:
        prior?.base_node_id ??
        baseNodeInfo?.node_id ??
        nestedBase?.node.node_id ??
        (entry.link.kind === 'base_map_node' ? entry.link.node_id : null),
      base_value:
        prior?.base_value ??
        (baseNodeInfo
          ? deepCloneJson(baseNodeInfo.data)
          : nestedBase?.found
            ? (deepCloneJson(nestedBase.value) as JsonValue)
            : null),
      active_entry_id: entry.entry_id,
      epistemic_status: entry.epistemic_status,
      canon_basis: entry.canon_basis,
      category: entry.category,
      applied_entry_ids: [...(prior?.applied_entry_ids ?? []), entry.entry_id],
    });
  }

  const entriesRecord: Record<string, EffectiveWorldEntry> = {};
  const resolvedTree: Record<string, unknown> = {};
  const sortedPaths = [...workingEntries.keys()].sort();
  for (const targetPath of sortedPaths) {
    const entry = workingEntries.get(targetPath)!;
    entriesRecord[targetPath] = entry;
    setResolvedTreePath(resolvedTree, targetPath, entry.value);
  }

  return deepFreeze({
    base_map_id: baseMap.base_map_id,
    base_map_version: baseMap.version,
    project_id: baseMap.project_id,
    overlay_entry_count: currentReport.entries.length,
    divergence_count: divergenceCount,
    crystallization_count: crystallizationCount,
    entries: entriesRecord,
    resolved_tree: resolvedTree as JsonObject,
  });
}
