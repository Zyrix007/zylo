import {
  ZYLO_BASE_MAP_NODE_KINDS,
  ZYLO_WORLD_SCHEMA_VERSION,
  type BaseMap,
  type BaseMapNode,
} from './types.js';
import {
  FORBIDDEN_WORLD_KEYS,
  WorldValidationError,
  checkAllowedKeys,
  deepCloneJson,
  deepFreeze,
  hasOwn,
  isPlainObject,
  isValidIsoUtcTimestamp,
  joinPath,
  requireBoolean,
  requireEnum,
  requireNonEmptyString,
  requireSafeInt,
  validateJsonValue,
  validateTargetPath,
  type WorldValidationIssue,
  type WorldValidationResult,
} from './shared.js';

const BASE_MAP_KEYS = new Set([
  'schema_version',
  'base_map_id',
  'project_id',
  'version',
  'title',
  'nodes',
  'created_at',
]);

const BASE_MAP_NODE_KEYS = new Set([
  'node_id',
  'kind',
  'target_path',
  'title',
  'data',
  'structural',
  'tags',
]);

export function validateBaseMap(input: unknown): WorldValidationResult<BaseMap> {
  const issues: WorldValidationIssue[] = [];

  if (!isPlainObject(input)) {
    return {
      ok: false,
      issues: [{ path: '', code: 'INVALID_TYPE', message: 'Expected plain BaseMap object' }],
    };
  }

  checkAllowedKeys(input, BASE_MAP_KEYS, '', issues);

  if (!hasOwn(input, 'schema_version')) {
    issues.push({
      path: 'schema_version',
      code: 'MISSING_FIELD',
      message: 'Required field "schema_version" is missing',
    });
  } else if (typeof input['schema_version'] !== 'string') {
    issues.push({ path: 'schema_version', code: 'INVALID_TYPE', message: 'Expected string' });
  } else if (input['schema_version'] !== ZYLO_WORLD_SCHEMA_VERSION) {
    issues.push({
      path: 'schema_version',
      code: 'INVALID_ENUM',
      message: `Expected schema_version "${ZYLO_WORLD_SCHEMA_VERSION}"`,
    });
  }

  requireNonEmptyString(input, 'base_map_id', '', issues);
  requireNonEmptyString(input, 'project_id', '', issues);
  requireSafeInt(input, 'version', '', 1, issues);
  requireNonEmptyString(input, 'title', '', issues);

  const createdAt = requireNonEmptyString(input, 'created_at', '', issues);
  if (createdAt !== null && !isValidIsoUtcTimestamp(createdAt)) {
    issues.push({
      path: 'created_at',
      code: 'INVALID_TIMESTAMP',
      message: 'Expected valid ISO 8601 UTC timestamp',
    });
  }

  if (!hasOwn(input, 'nodes')) {
    issues.push({ path: 'nodes', code: 'MISSING_FIELD', message: 'Required field "nodes" is missing' });
  } else if (!isPlainObject(input['nodes'])) {
    issues.push({ path: 'nodes', code: 'INVALID_TYPE', message: 'Expected plain nodes record' });
  } else {
    const nodesObj = input['nodes'];
    const seenPaths = new Set<string>();
    for (const mapKey of Object.keys(nodesObj)) {
      const nodePath = joinPath('nodes', mapKey);
      if (FORBIDDEN_WORLD_KEYS.has(mapKey)) {
        issues.push({
          path: nodePath,
          code: 'FORBIDDEN_KEY',
          message: `Forbidden node key "${mapKey}"`,
        });
        continue;
      }
      if (mapKey.trim().length === 0) {
        issues.push({ path: nodePath, code: 'EMPTY_STRING', message: 'Node key must be non-empty' });
        continue;
      }
      const node = nodesObj[mapKey];
      if (!isPlainObject(node)) {
        issues.push({ path: nodePath, code: 'INVALID_TYPE', message: 'Expected plain BaseMapNode object' });
        continue;
      }
      checkAllowedKeys(node, BASE_MAP_NODE_KEYS, nodePath, issues);
      const nodeId = requireNonEmptyString(node, 'node_id', nodePath, issues);
      if (nodeId !== null && nodeId !== mapKey) {
        issues.push({
          path: joinPath(nodePath, 'node_id'),
          code: 'CROSS_FIELD_INVARIANT',
          message: `node_id "${nodeId}" must match nodes key "${mapKey}"`,
        });
      }
      requireEnum(node, 'kind', ZYLO_BASE_MAP_NODE_KINDS, nodePath, issues);
      const targetPath = hasOwn(node, 'target_path')
        ? validateTargetPath(node['target_path'], joinPath(nodePath, 'target_path'), issues)
        : (issues.push({
            path: joinPath(nodePath, 'target_path'),
            code: 'MISSING_FIELD',
            message: 'Required field "target_path" is missing',
          }),
          null);
      if (targetPath !== null) {
        if (seenPaths.has(targetPath)) {
          issues.push({
            path: joinPath(nodePath, 'target_path'),
            code: 'DUPLICATE_VALUE',
            message: `Duplicate target_path "${targetPath}" in BaseMap`,
          });
        } else {
          for (const existingPath of seenPaths) {
            if (
              targetPath.startsWith(`${existingPath}.`) ||
              existingPath.startsWith(`${targetPath}.`)
            ) {
              issues.push({
                path: joinPath(nodePath, 'target_path'),
                code: 'MERGE_PATH_COLLISION',
                message: `target_path "${targetPath}" collides hierarchically with existing BaseMap node path "${existingPath}"`,
              });
              break;
            }
          }
          seenPaths.add(targetPath);
        }
      }
      requireNonEmptyString(node, 'title', nodePath, issues);
      requireBoolean(node, 'structural', nodePath, issues);
      if (!hasOwn(node, 'data')) {
        issues.push({
          path: joinPath(nodePath, 'data'),
          code: 'MISSING_FIELD',
          message: 'Required field "data" is missing',
        });
      } else if (!isPlainObject(node['data'])) {
        issues.push({
          path: joinPath(nodePath, 'data'),
          code: 'INVALID_TYPE',
          message: 'Expected plain JSON object for node data',
        });
      } else {
        validateJsonValue(node['data'], joinPath(nodePath, 'data'), issues);
      }

      if (hasOwn(node, 'tags')) {
        const tags = node['tags'];
        const tagsPath = joinPath(nodePath, 'tags');
        if (!Array.isArray(tags)) {
          issues.push({ path: tagsPath, code: 'INVALID_TYPE', message: 'Expected array of strings' });
        } else {
          const seenTags = new Set<string>();
          for (let i = 0; i < tags.length; i++) {
            const tag = tags[i];
            if (typeof tag !== 'string') {
              issues.push({ path: `${tagsPath}[${i}]`, code: 'INVALID_TYPE', message: 'Expected string' });
            } else if (tag.trim().length === 0) {
              issues.push({ path: `${tagsPath}[${i}]`, code: 'EMPTY_STRING', message: 'Expected non-empty string' });
            } else if (seenTags.has(tag)) {
              issues.push({ path: `${tagsPath}[${i}]`, code: 'DUPLICATE_VALUE', message: `Duplicate tag "${tag}"` });
            } else {
              seenTags.add(tag);
            }
          }
        }
      }
    }
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }
  return { ok: true, value: input as unknown as BaseMap };
}

/**
 * Validates, deep-clones, and deeply freezes a canonical Base Map so callers
 * can never mutate Base Map canon during play (even by holding input refs).
 */
export function createBaseMap(input: unknown): BaseMap {
  const cloned = deepCloneJson(input);
  const result = validateBaseMap(cloned);
  if (!result.ok) {
    throw new WorldValidationError(result.issues);
  }
  return deepFreeze(result.value);
}

export function assertBaseMapImmutable(baseMap: BaseMap): void {
  if (!Object.isFrozen(baseMap) || !Object.isFrozen(baseMap.nodes)) {
    throw new WorldValidationError([
      {
        path: '',
        code: 'BASE_MAP_IMMUTABLE',
        message: 'BaseMap must be deeply frozen via createBaseMap()',
      },
    ]);
  }
  for (const key of Object.keys(baseMap.nodes)) {
    const node = baseMap.nodes[key];
    if (node && (!Object.isFrozen(node) || !Object.isFrozen(node.data))) {
      throw new WorldValidationError([
        {
          path: `nodes.${key}`,
          code: 'BASE_MAP_IMMUTABLE',
          message: `BaseMap node "${key}" must be deeply frozen`,
        },
      ]);
    }
  }
}

export function getBaseMapNode(baseMap: BaseMap, nodeId: string): BaseMapNode | null {
  if (FORBIDDEN_WORLD_KEYS.has(nodeId)) return null;
  if (!hasOwn(baseMap.nodes as Record<string, unknown>, nodeId)) return null;
  return baseMap.nodes[nodeId] ?? null;
}

export function findBaseMapNodeByPath(baseMap: BaseMap, targetPath: string): BaseMapNode | null {
  for (const key of Object.keys(baseMap.nodes)) {
    const node = baseMap.nodes[key];
    if (node && node.target_path === targetPath) {
      return node;
    }
  }
  return null;
}

export interface NestedBaseMapLookup {
  readonly node: BaseMapNode;
  readonly found: boolean;
  readonly value: unknown;
  readonly blockedByPrimitive: boolean;
}

export function getNestedBaseMapValue(
  baseMap: BaseMap,
  targetPath: string,
): NestedBaseMapLookup | null {
  for (const key of Object.keys(baseMap.nodes)) {
    const node = baseMap.nodes[key];
    if (!node) continue;
    if (node.target_path === targetPath) {
      return { node, found: true, value: node.data, blockedByPrimitive: false };
    }
    const prefix = `${node.target_path}.`;
    if (!targetPath.startsWith(prefix)) continue;
    const segments = targetPath.slice(prefix.length).split('.');
    let cursor: unknown = node.data;
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i]!;
      if (!isPlainObject(cursor)) {
        return { node, found: false, value: undefined, blockedByPrimitive: true };
      }
      if (!hasOwn(cursor, seg)) {
        return { node, found: false, value: undefined, blockedByPrimitive: false };
      }
      cursor = cursor[seg];
    }
    return { node, found: true, value: cursor, blockedByPrimitive: false };
  }
  return null;
}

export interface BaseMapPathConflict {
  readonly code: 'BASE_MAP_IMMUTABLE' | 'MERGE_PATH_COLLISION';
  readonly node: BaseMapNode;
  readonly message: string;
}

/**
 * Checks whether a crystallization target_path collides with immutable Base Map
 * canon: exact match, ancestor wipe, defined nested field, or primitive prefix.
 * Open gap sub-paths under an existing node (e.g. characters.kael.coffee_habit)
 * are allowed when that key is absent from Base Map node.data.
 */
export function findBaseMapPathConflict(
  baseMap: BaseMap,
  targetPath: string,
): BaseMapPathConflict | null {
  for (const key of Object.keys(baseMap.nodes)) {
    const node = baseMap.nodes[key];
    if (!node) continue;
    if (node.target_path === targetPath) {
      return {
        code: 'BASE_MAP_IMMUTABLE',
        node,
        message: `Cannot crystallize over immutable BaseMap node "${node.node_id}" at "${targetPath}"`,
      };
    }
    if (node.target_path.startsWith(`${targetPath}.`)) {
      return {
        code: 'BASE_MAP_IMMUTABLE',
        node,
        message: `Cannot crystallize at ancestor path "${targetPath}" over BaseMap node "${node.node_id}" ("${node.target_path}")`,
      };
    }
  }
  const nested = getNestedBaseMapValue(baseMap, targetPath);
  if (nested?.found) {
    return {
      code: 'BASE_MAP_IMMUTABLE',
      node: nested.node,
      message: `Cannot crystallize over defined BaseMap field "${targetPath}" inside node "${nested.node.node_id}"`,
    };
  }
  if (nested?.blockedByPrimitive) {
    return {
      code: 'MERGE_PATH_COLLISION',
      node: nested.node,
      message: `Cannot crystallize at "${targetPath}": prefix inside BaseMap node "${nested.node.node_id}" is a non-object value`,
    };
  }
  return null;
}
