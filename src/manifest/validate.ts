import {
  MAX_BLIND_WARNING_GATES,
  MIN_BLIND_WARNING_GATES,
  ZYLO_BLIND_REVEAL_TRIGGER_KINDS,
  ZYLO_BOUNDARY_ANALYZER_KEYS,
  ZYLO_CANON_ADHERENCE_LEVELS,
  ZYLO_CHECKPOINT_TRIGGER_MODES,
  ZYLO_CRYSTALLIZATION_POLICIES,
  ZYLO_DIFFICULTY_TIERS,
  ZYLO_DIVERGENCE_TOLERANCES,
  ZYLO_GRAVITIES,
  ZYLO_GUARDRAIL_POVS,
  ZYLO_PACING_SOURCES,
  ZYLO_RIPPLE_RADII,
  ZYLO_RULESET_MANIFEST_SCHEMA_VERSION,
  ZYLO_SOURCE_ADHERENCES,
  ZYLO_SOURCE_ORIGINS,
  ZYLO_STAGES,
  ZYLO_TIER_CRYSTALLIZATION_MODES,
  ZYLO_WORLD_CLOCK_MODES,
  type ZyloRulesetManifest,
} from './types.js';

export interface ManifestValidationIssue {
  readonly path: string;
  readonly code:
    | 'INVALID_TYPE'
    | 'MISSING_FIELD'
    | 'UNKNOWN_FIELD'
    | 'EMPTY_STRING'
    | 'INVALID_ENUM'
    | 'INVALID_NUMBER'
    | 'OUT_OF_RANGE'
    | 'INVALID_JSON'
    | 'FORBIDDEN_KEY'
    | 'CROSS_FIELD_INVARIANT';
  readonly message: string;
}

export type ManifestValidationResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly issues: readonly ManifestValidationIssue[] };

export class ZyloRulesetManifestValidationError extends Error {
  readonly issues: readonly ManifestValidationIssue[];

  constructor(issues: readonly ManifestValidationIssue[]) {
    const first = issues[0];
    const summary = first
      ? `Invalid Zylo ruleset manifest (${issues.length} issue${issues.length === 1 ? '' : 's'}): ${first.path} - ${first.message}`
      : 'Invalid Zylo ruleset manifest';
    super(summary);
    this.name = 'ZyloRulesetManifestValidationError';
    this.issues = issues;
  }
}

export const FORBIDDEN_MANIFEST_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

export const MANIFEST_TOP_LEVEL_KEYS: ReadonlySet<string> = new Set([
  'schema_version',
  'id',
  'name',
  'description',
  'stage',
  'gravity',
  'difficulty_tier',
  'immersion_policy',
  'blind_mode',
  'source_and_depth',
  'crystallization',
  'micro_checkpoint_trigger',
  'handoff_note_ttl_turns',
  'world_clock_mode',
  'narration_guardrails',
  'style_module',
  'boundary_analysis',
]);

export const IMMERSION_POLICY_KEYS: ReadonlySet<string> = new Set([
  'canon_adherence_level',
  'divergence_tolerance',
  'crystallization_mode',
  'ripple_radius',
  'pacing_source',
]);

export const BLIND_MODE_KEYS: ReadonlySet<string> = new Set([
  'enabled',
  'title',
  'blurb',
  'allow_player_opt_in',
  'persist_on_export',
  'warning_gates',
  'reveal_rules',
]);

export const BLIND_WARNING_GATE_KEYS: ReadonlySet<string> = new Set([
  'gate_id',
  'step_index',
  'title',
  'warning',
  'acknowledge_label',
]);

export const BLIND_REVEAL_RULE_KEYS: ReadonlySet<string> = new Set([
  'reveal_id',
  'trigger_kind',
  'trigger_ref',
  'label',
  'summary',
  'target_path',
  'node_id',
]);

export const SOURCE_AND_DEPTH_KEYS: ReadonlySet<string> = new Set(['origin', 'adherence']);

export const CRYSTALLIZATION_KEYS: ReadonlySet<string> = new Set([
  'policy',
  'use_user_energy_signal',
  'require_relevance_filter',
]);

export const MICRO_CHECKPOINT_TRIGGER_KEYS: ReadonlySet<string> = new Set([
  'mode',
  'turn_interval',
  'energy_threshold',
]);

export const NARRATION_GUARDRAILS_KEYS: ReadonlySet<string> = new Set([
  'pov',
  'forbid_god_modding',
  'max_active_npcs_per_turn',
]);

export const STYLE_MODULE_KEYS: ReadonlySet<string> = new Set([
  'id',
  'enabled',
  'version',
  'options',
]);

export const BOUNDARY_ANALYSIS_KEYS: ReadonlySet<string> = new Set(ZYLO_BOUNDARY_ANALYZER_KEYS);

function hasOwn(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function joinPath(base: string, key: string): string {
  return base ? `${base}.${key}` : key;
}

function checkAllowedKeys(
  obj: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  basePath: string,
  issues: ManifestValidationIssue[],
): void {
  for (const key of Object.keys(obj)) {
    if (FORBIDDEN_MANIFEST_KEYS.has(key)) {
      issues.push({
        path: joinPath(basePath, key),
        code: 'FORBIDDEN_KEY',
        message: `Forbidden object key "${key}"`,
      });
      continue;
    }
    if (!allowed.has(key)) {
      issues.push({
        path: joinPath(basePath, key),
        code: 'UNKNOWN_FIELD',
        message: `Unexpected field "${key}"`,
      });
    }
  }
}

function optionalNonEmptyString(
  obj: Record<string, unknown>,
  key: string,
  basePath: string,
  issues: ManifestValidationIssue[],
): void {
  if (!hasOwn(obj, key)) return;
  const path = joinPath(basePath, key);
  const value = obj[key];
  if (typeof value !== 'string') {
    issues.push({ path, code: 'INVALID_TYPE', message: 'Expected string' });
    return;
  }
  if (value.trim().length === 0) {
    issues.push({ path, code: 'EMPTY_STRING', message: 'Expected non-empty string' });
  }
}

function requireNonEmptyString(
  obj: Record<string, unknown>,
  key: string,
  basePath: string,
  issues: ManifestValidationIssue[],
): void {
  const path = joinPath(basePath, key);
  if (!hasOwn(obj, key)) {
    issues.push({ path, code: 'MISSING_FIELD', message: `Required field "${key}" is missing` });
    return;
  }
  const value = obj[key];
  if (typeof value !== 'string') {
    issues.push({ path, code: 'INVALID_TYPE', message: 'Expected string' });
    return;
  }
  if (value.trim().length === 0) {
    issues.push({ path, code: 'EMPTY_STRING', message: 'Expected non-empty string' });
  }
}

function requireBoolean(
  obj: Record<string, unknown>,
  key: string,
  basePath: string,
  issues: ManifestValidationIssue[],
): void {
  const path = joinPath(basePath, key);
  if (!hasOwn(obj, key)) {
    issues.push({ path, code: 'MISSING_FIELD', message: `Required field "${key}" is missing` });
    return;
  }
  if (typeof obj[key] !== 'boolean') {
    issues.push({ path, code: 'INVALID_TYPE', message: 'Expected boolean' });
  }
}

function optionalBoolean(
  obj: Record<string, unknown>,
  key: string,
  basePath: string,
  issues: ManifestValidationIssue[],
): void {
  if (!hasOwn(obj, key)) return;
  const path = joinPath(basePath, key);
  if (typeof obj[key] !== 'boolean') {
    issues.push({ path, code: 'INVALID_TYPE', message: 'Expected boolean' });
  }
}

function optionalEnum<T extends string>(
  obj: Record<string, unknown>,
  key: string,
  allowed: readonly T[],
  basePath: string,
  issues: ManifestValidationIssue[],
): T | null {
  if (!hasOwn(obj, key)) return null;
  const path = joinPath(basePath, key);
  const value = obj[key];
  if (typeof value !== 'string') {
    issues.push({ path, code: 'INVALID_TYPE', message: 'Expected string' });
    return null;
  }
  if (!allowed.includes(value as T)) {
    issues.push({
      path,
      code: 'INVALID_ENUM',
      message: `Expected one of: ${allowed.join(', ')}`,
    });
    return null;
  }
  return value as T;
}

function requireEnum<T extends string>(
  obj: Record<string, unknown>,
  key: string,
  allowed: readonly T[],
  basePath: string,
  issues: ManifestValidationIssue[],
): T | null {
  const path = joinPath(basePath, key);
  if (!hasOwn(obj, key)) {
    issues.push({ path, code: 'MISSING_FIELD', message: `Required field "${key}" is missing` });
    return null;
  }
  const value = obj[key];
  if (typeof value !== 'string') {
    issues.push({ path, code: 'INVALID_TYPE', message: 'Expected string' });
    return null;
  }
  if (!allowed.includes(value as T)) {
    issues.push({
      path,
      code: 'INVALID_ENUM',
      message: `Expected one of: ${allowed.join(', ')}`,
    });
    return null;
  }
  return value as T;
}

function requirePositiveSafeInt(
  obj: Record<string, unknown>,
  key: string,
  basePath: string,
  issues: ManifestValidationIssue[],
): number | null {
  const path = joinPath(basePath, key);
  if (!hasOwn(obj, key)) {
    issues.push({ path, code: 'MISSING_FIELD', message: `Required field "${key}" is missing` });
    return null;
  }
  const value = obj[key];
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isSafeInteger(value)) {
    issues.push({ path, code: 'INVALID_NUMBER', message: 'Expected finite safe integer' });
    return null;
  }
  if (value < 1) {
    issues.push({ path, code: 'OUT_OF_RANGE', message: 'Expected integer >= 1' });
    return null;
  }
  return value;
}

function requireNullablePositiveSafeInt(
  obj: Record<string, unknown>,
  key: string,
  basePath: string,
  issues: ManifestValidationIssue[],
): { present: boolean; value: number | null; valid: boolean } {
  const path = joinPath(basePath, key);
  if (!hasOwn(obj, key)) {
    issues.push({ path, code: 'MISSING_FIELD', message: `Required field "${key}" is missing` });
    return { present: false, value: null, valid: false };
  }
  const value = obj[key];
  if (value === null) {
    return { present: true, value: null, valid: true };
  }
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isSafeInteger(value)) {
    issues.push({ path, code: 'INVALID_NUMBER', message: 'Expected finite safe integer or null' });
    return { present: true, value: null, valid: false };
  }
  if (value < 1) {
    issues.push({ path, code: 'OUT_OF_RANGE', message: 'Expected integer >= 1 or null' });
    return { present: true, value: null, valid: false };
  }
  return { present: true, value, valid: true };
}

function requireNullablePositiveFiniteNumber(
  obj: Record<string, unknown>,
  key: string,
  basePath: string,
  issues: ManifestValidationIssue[],
): { present: boolean; value: number | null; valid: boolean } {
  const path = joinPath(basePath, key);
  if (!hasOwn(obj, key)) {
    issues.push({ path, code: 'MISSING_FIELD', message: `Required field "${key}" is missing` });
    return { present: false, value: null, valid: false };
  }
  const value = obj[key];
  if (value === null) {
    return { present: true, value: null, valid: true };
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    issues.push({ path, code: 'INVALID_NUMBER', message: 'Expected finite number or null' });
    return { present: true, value: null, valid: false };
  }
  if (value <= 0) {
    issues.push({ path, code: 'OUT_OF_RANGE', message: 'Expected number > 0 or null' });
    return { present: true, value: null, valid: false };
  }
  return { present: true, value, valid: true };
}

function validateJsonValue(
  value: unknown,
  path: string,
  issues: ManifestValidationIssue[],
  seen: WeakSet<object>,
): void {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      issues.push({ path, code: 'INVALID_JSON', message: 'Expected finite JSON number' });
    }
    return;
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) {
      issues.push({ path, code: 'INVALID_JSON', message: 'Circular reference is not valid JSON' });
      return;
    }
    seen.add(value);
    for (let i = 0; i < value.length; i++) {
      validateJsonValue(value[i], `${path}[${i}]`, issues, seen);
    }
    seen.delete(value);
    return;
  }
  if (isPlainObject(value)) {
    if (seen.has(value)) {
      issues.push({ path, code: 'INVALID_JSON', message: 'Circular reference is not valid JSON' });
      return;
    }
    seen.add(value);
    for (const key of Object.keys(value)) {
      const childPath = joinPath(path, key);
      if (FORBIDDEN_MANIFEST_KEYS.has(key)) {
        issues.push({
          path: childPath,
          code: 'FORBIDDEN_KEY',
          message: `Forbidden object key "${key}"`,
        });
        continue;
      }
      validateJsonValue(value[key], childPath, issues, seen);
    }
    seen.delete(value);
    return;
  }
  issues.push({
    path,
    code: 'INVALID_JSON',
    message: `Value of type "${typeof value}" is not JSON-serializable`,
  });
}

function requireSection(
  root: Record<string, unknown>,
  key: string,
  allowedKeys: ReadonlySet<string>,
  issues: ManifestValidationIssue[],
): Record<string, unknown> | null {
  if (!hasOwn(root, key)) {
    issues.push({ path: key, code: 'MISSING_FIELD', message: `Required field "${key}" is missing` });
    return null;
  }
  const value = root[key];
  if (!isPlainObject(value)) {
    issues.push({ path: key, code: 'INVALID_TYPE', message: 'Expected plain object' });
    return null;
  }
  checkAllowedKeys(value, allowedKeys, key, issues);
  return value;
}

export function validateRulesetManifest(
  input: unknown,
): ManifestValidationResult<ZyloRulesetManifest> {
  const issues: ManifestValidationIssue[] = [];

  if (!isPlainObject(input)) {
    return {
      ok: false,
      issues: [{ path: '', code: 'INVALID_TYPE', message: 'Expected plain manifest object' }],
    };
  }

  checkAllowedKeys(input, MANIFEST_TOP_LEVEL_KEYS, '', issues);

  if (!hasOwn(input, 'schema_version')) {
    issues.push({
      path: 'schema_version',
      code: 'MISSING_FIELD',
      message: 'Required field "schema_version" is missing',
    });
  } else if (typeof input['schema_version'] !== 'string') {
    issues.push({
      path: 'schema_version',
      code: 'INVALID_TYPE',
      message: 'Expected string',
    });
  } else if (input['schema_version'] !== ZYLO_RULESET_MANIFEST_SCHEMA_VERSION) {
    issues.push({
      path: 'schema_version',
      code: 'INVALID_ENUM',
      message: `Expected schema_version "${ZYLO_RULESET_MANIFEST_SCHEMA_VERSION}"`,
    });
  }

  optionalNonEmptyString(input, 'id', '', issues);
  optionalNonEmptyString(input, 'name', '', issues);
  optionalNonEmptyString(input, 'description', '', issues);

  requireEnum(input, 'stage', ZYLO_STAGES, '', issues);
  requireEnum(input, 'gravity', ZYLO_GRAVITIES, '', issues);
  optionalEnum(input, 'difficulty_tier', ZYLO_DIFFICULTY_TIERS, '', issues);

  if (hasOwn(input, 'immersion_policy')) {
    const immersionPolicy = input['immersion_policy'];
    if (!isPlainObject(immersionPolicy)) {
      issues.push({
        path: 'immersion_policy',
        code: 'INVALID_TYPE',
        message: 'Expected plain object',
      });
    } else {
      checkAllowedKeys(immersionPolicy, IMMERSION_POLICY_KEYS, 'immersion_policy', issues);
      requireEnum(
        immersionPolicy,
        'canon_adherence_level',
        ZYLO_CANON_ADHERENCE_LEVELS,
        'immersion_policy',
        issues,
      );
      requireEnum(
        immersionPolicy,
        'divergence_tolerance',
        ZYLO_DIVERGENCE_TOLERANCES,
        'immersion_policy',
        issues,
      );
      requireEnum(
        immersionPolicy,
        'crystallization_mode',
        ZYLO_TIER_CRYSTALLIZATION_MODES,
        'immersion_policy',
        issues,
      );
      requireEnum(
        immersionPolicy,
        'ripple_radius',
        ZYLO_RIPPLE_RADII,
        'immersion_policy',
        issues,
      );
      requireEnum(
        immersionPolicy,
        'pacing_source',
        ZYLO_PACING_SOURCES,
        'immersion_policy',
        issues,
      );
    }
  }

  if (hasOwn(input, 'blind_mode')) {
    const blindMode = input['blind_mode'];
    if (blindMode !== null) {
      if (!isPlainObject(blindMode)) {
        issues.push({
          path: 'blind_mode',
          code: 'INVALID_TYPE',
          message: 'Expected plain object or null',
        });
      } else {
        checkAllowedKeys(blindMode, BLIND_MODE_KEYS, 'blind_mode', issues);
        requireBoolean(blindMode, 'enabled', 'blind_mode', issues);
        optionalNonEmptyString(blindMode, 'title', 'blind_mode', issues);
        optionalNonEmptyString(blindMode, 'blurb', 'blind_mode', issues);
        optionalBoolean(blindMode, 'allow_player_opt_in', 'blind_mode', issues);
        optionalBoolean(blindMode, 'persist_on_export', 'blind_mode', issues);

        if (hasOwn(blindMode, 'warning_gates')) {
          const gates = blindMode['warning_gates'];
          if (!Array.isArray(gates)) {
            issues.push({
              path: 'blind_mode.warning_gates',
              code: 'INVALID_TYPE',
              message: 'Expected array of warning gate objects',
            });
          } else {
            if (gates.length < MIN_BLIND_WARNING_GATES || gates.length > MAX_BLIND_WARNING_GATES) {
              issues.push({
                path: 'blind_mode.warning_gates',
                code: 'OUT_OF_RANGE',
                message: `warning_gates must contain between ${MIN_BLIND_WARNING_GATES} and ${MAX_BLIND_WARNING_GATES} sequential steps`,
              });
            }
            const seenGateIds = new Set<string>();
            for (let i = 0; i < gates.length; i++) {
              const gate = gates[i];
              const gPath = `blind_mode.warning_gates[${i}]`;
              if (!isPlainObject(gate)) {
                issues.push({
                  path: gPath,
                  code: 'INVALID_TYPE',
                  message: 'Expected plain warning gate object',
                });
                continue;
              }
              checkAllowedKeys(gate, BLIND_WARNING_GATE_KEYS, gPath, issues);
              requireNonEmptyString(gate, 'gate_id', gPath, issues);
              const gateId = typeof gate['gate_id'] === 'string' ? gate['gate_id'] : null;
              if (gateId !== null && gateId.trim().length > 0) {
                if (seenGateIds.has(gateId)) {
                  issues.push({
                    path: `${gPath}.gate_id`,
                    code: 'CROSS_FIELD_INVARIANT',
                    message: `Duplicate gate_id "${gateId}"`,
                  });
                }
                seenGateIds.add(gateId);
              }
              const step = requirePositiveSafeInt(gate, 'step_index', gPath, issues);
              if (step !== null) {
                if (step > MAX_BLIND_WARNING_GATES) {
                  issues.push({
                    path: `${gPath}.step_index`,
                    code: 'OUT_OF_RANGE',
                    message: `step_index must be <= ${MAX_BLIND_WARNING_GATES}`,
                  });
                } else if (step !== i + 1) {
                  issues.push({
                    path: `${gPath}.step_index`,
                    code: 'CROSS_FIELD_INVARIANT',
                    message: `warning_gates must be strictly sequential 1..${gates.length}; expected step_index ${i + 1}, got ${step}`,
                  });
                }
              }
              requireNonEmptyString(gate, 'title', gPath, issues);
              requireNonEmptyString(gate, 'warning', gPath, issues);
              optionalNonEmptyString(gate, 'acknowledge_label', gPath, issues);
            }
          }
        }

        if (hasOwn(blindMode, 'reveal_rules')) {
          const rules = blindMode['reveal_rules'];
          if (!Array.isArray(rules)) {
            issues.push({
              path: 'blind_mode.reveal_rules',
              code: 'INVALID_TYPE',
              message: 'Expected array of reveal rule objects',
            });
          } else {
            const seenRevealIds = new Set<string>();
            for (let i = 0; i < rules.length; i++) {
              const rule = rules[i];
              const rPath = `blind_mode.reveal_rules[${i}]`;
              if (!isPlainObject(rule)) {
                issues.push({
                  path: rPath,
                  code: 'INVALID_TYPE',
                  message: 'Expected plain reveal rule object',
                });
                continue;
              }
              checkAllowedKeys(rule, BLIND_REVEAL_RULE_KEYS, rPath, issues);
              requireNonEmptyString(rule, 'reveal_id', rPath, issues);
              const revealId = typeof rule['reveal_id'] === 'string' ? rule['reveal_id'] : null;
              if (revealId !== null && revealId.trim().length > 0) {
                if (seenRevealIds.has(revealId)) {
                  issues.push({
                    path: `${rPath}.reveal_id`,
                    code: 'CROSS_FIELD_INVARIANT',
                    message: `Duplicate reveal_id "${revealId}"`,
                  });
                }
                seenRevealIds.add(revealId);
              }
              requireEnum(
                rule,
                'trigger_kind',
                ZYLO_BLIND_REVEAL_TRIGGER_KINDS,
                rPath,
                issues,
              );
              requireNonEmptyString(rule, 'trigger_ref', rPath, issues);
              requireNonEmptyString(rule, 'label', rPath, issues);
              requireNonEmptyString(rule, 'summary', rPath, issues);
              optionalNonEmptyString(rule, 'target_path', rPath, issues);
              optionalNonEmptyString(rule, 'node_id', rPath, issues);
            }
          }
        }
      }
    }
  }

  const sourceAndDepth = requireSection(input, 'source_and_depth', SOURCE_AND_DEPTH_KEYS, issues);
  if (sourceAndDepth) {
    requireEnum(sourceAndDepth, 'origin', ZYLO_SOURCE_ORIGINS, 'source_and_depth', issues);
    requireEnum(sourceAndDepth, 'adherence', ZYLO_SOURCE_ADHERENCES, 'source_and_depth', issues);
  }

  const crystallization = requireSection(input, 'crystallization', CRYSTALLIZATION_KEYS, issues);
  if (crystallization) {
    requireEnum(
      crystallization,
      'policy',
      ZYLO_CRYSTALLIZATION_POLICIES,
      'crystallization',
      issues,
    );
    requireBoolean(crystallization, 'use_user_energy_signal', 'crystallization', issues);
    requireBoolean(crystallization, 'require_relevance_filter', 'crystallization', issues);
  }

  const trigger = requireSection(
    input,
    'micro_checkpoint_trigger',
    MICRO_CHECKPOINT_TRIGGER_KEYS,
    issues,
  );
  if (trigger) {
    const mode = requireEnum(
      trigger,
      'mode',
      ZYLO_CHECKPOINT_TRIGGER_MODES,
      'micro_checkpoint_trigger',
      issues,
    );
    const turnInterval = requireNullablePositiveSafeInt(
      trigger,
      'turn_interval',
      'micro_checkpoint_trigger',
      issues,
    );
    const energyThreshold = requireNullablePositiveFiniteNumber(
      trigger,
      'energy_threshold',
      'micro_checkpoint_trigger',
      issues,
    );

    if (mode === 'turns' && turnInterval.present && turnInterval.valid && turnInterval.value === null) {
      issues.push({
        path: 'micro_checkpoint_trigger.turn_interval',
        code: 'CROSS_FIELD_INVARIANT',
        message: 'mode "turns" requires a positive integer turn_interval',
      });
    } else if (
      mode === 'energy' &&
      energyThreshold.present &&
      energyThreshold.valid &&
      energyThreshold.value === null
    ) {
      issues.push({
        path: 'micro_checkpoint_trigger.energy_threshold',
        code: 'CROSS_FIELD_INVARIANT',
        message: 'mode "energy" requires a positive finite energy_threshold',
      });
    } else if (mode === 'first_reached') {
      if (turnInterval.present && turnInterval.valid && turnInterval.value === null) {
        issues.push({
          path: 'micro_checkpoint_trigger.turn_interval',
          code: 'CROSS_FIELD_INVARIANT',
          message: 'mode "first_reached" requires a positive integer turn_interval',
        });
      }
      if (energyThreshold.present && energyThreshold.valid && energyThreshold.value === null) {
        issues.push({
          path: 'micro_checkpoint_trigger.energy_threshold',
          code: 'CROSS_FIELD_INVARIANT',
          message: 'mode "first_reached" requires a positive finite energy_threshold',
        });
      }
    }
  }

  requirePositiveSafeInt(input, 'handoff_note_ttl_turns', '', issues);
  requireEnum(input, 'world_clock_mode', ZYLO_WORLD_CLOCK_MODES, '', issues);

  const guardrails = requireSection(
    input,
    'narration_guardrails',
    NARRATION_GUARDRAILS_KEYS,
    issues,
  );
  if (guardrails) {
    requireEnum(guardrails, 'pov', ZYLO_GUARDRAIL_POVS, 'narration_guardrails', issues);
    requireBoolean(guardrails, 'forbid_god_modding', 'narration_guardrails', issues);
    requirePositiveSafeInt(
      guardrails,
      'max_active_npcs_per_turn',
      'narration_guardrails',
      issues,
    );
  }

  if (hasOwn(input, 'style_module')) {
    const styleModule = input['style_module'];
    if (styleModule !== null) {
      if (!isPlainObject(styleModule)) {
        issues.push({
          path: 'style_module',
          code: 'INVALID_TYPE',
          message: 'Expected plain object or null',
        });
      } else {
        checkAllowedKeys(styleModule, STYLE_MODULE_KEYS, 'style_module', issues);
        requireNonEmptyString(styleModule, 'id', 'style_module', issues);
        requireBoolean(styleModule, 'enabled', 'style_module', issues);
        optionalNonEmptyString(styleModule, 'version', 'style_module', issues);
        if (hasOwn(styleModule, 'options')) {
          const options = styleModule['options'];
          if (!isPlainObject(options)) {
            issues.push({
              path: 'style_module.options',
              code: 'INVALID_TYPE',
              message: 'Expected plain JSON object',
            });
          } else {
            validateJsonValue(options, 'style_module.options', issues, new WeakSet());
          }
        }
      }
    }
  }

  const boundary = requireSection(input, 'boundary_analysis', BOUNDARY_ANALYSIS_KEYS, issues);
  if (boundary) {
    for (const key of ZYLO_BOUNDARY_ANALYZER_KEYS) {
      requireBoolean(boundary, key, 'boundary_analysis', issues);
    }
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }

  return { ok: true, value: input as unknown as ZyloRulesetManifest };
}

export function isRulesetManifest(input: unknown): input is ZyloRulesetManifest {
  return validateRulesetManifest(input).ok;
}

export function parseRulesetManifest(input: unknown): ZyloRulesetManifest {
  const result = validateRulesetManifest(input);
  if (!result.ok) {
    throw new ZyloRulesetManifestValidationError(result.issues);
  }
  return result.value;
}
