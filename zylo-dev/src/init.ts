import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import {
  FileSystemPcmStore,
  RULESET_PRESETS,
  ZYLO_GRAVITIES,
  ZYLO_STAGES,
  createBaseMap,
  resolveRulesetManifest,
  type BaseMap,
  type BaseMapNode,
  type ZyloGravity,
  type ZyloRulesetManifest,
  type ZyloStage,
} from '../../dist/index.js';
import { createNodeFsAdapter, isEnoent } from './node-fs.js';

export interface InitWorldOptions {
  readonly dir: string;
  readonly preset: ZyloStage;
  readonly gravity?: ZyloGravity;
  readonly title?: string;
  readonly force?: boolean;
  readonly now?: () => string;
}

export interface InitWorldResult {
  readonly ok: true;
  readonly root_dir: string;
  readonly preset: ZyloStage;
  readonly gravity: ZyloGravity;
  readonly title: string;
  readonly manifest_id: string;
  readonly base_map_id: string;
  readonly project_id: string;
  readonly created_files: readonly string[];
  readonly forced_reinit: boolean;
  readonly preserved_entries: readonly string[];
}

export class ZyloDevError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(`zylo-dev error [${code}]: ${message}`);
    this.name = 'ZyloDevError';
    this.code = code;
  }
}

const WORLD_DIRS = ['current_report', 'memories', 'episodes'] as const;
const WORLD_FILES = ['manifest.json', 'base_map.json', 'receipts.jsonl', '.zylo_idempotency.json'] as const;
const LOCK_FILE = '.zylo_lock';
const MAX_TITLE_LENGTH = 200;

function slugify(input: string, fallback: string): string {
  const slug = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64)
    .replace(/_+$/g, '');
  return slug.length > 0 ? slug : fallback;
}

function buildStarterNodes(preset: ZyloStage, title: string): Record<string, BaseMapNode> {
  switch (preset) {
    case 'single_character':
      return {
        node_character: {
          node_id: 'node_character',
          kind: 'character',
          target_path: 'characters.lead',
          title: `${title} Lead`,
          structural: true,
          data: { role: 'primary_companion', location: 'starting_scene', mood: 'neutral' },
        },
        node_setting: {
          node_id: 'node_setting',
          kind: 'location',
          target_path: 'locations.start',
          title: 'Opening Setting',
          structural: true,
          data: { atmosphere: 'intimate_quiet' },
        },
      };
    case 'sandbox':
      return {
        node_origin: {
          node_id: 'node_origin',
          kind: 'location',
          target_path: 'locations.origin',
          title: 'Starting Point',
          structural: true,
          data: { open_ended: true },
        },
      };
    case 'immersive_world':
      return {
        node_origin: {
          node_id: 'node_origin',
          kind: 'location',
          target_path: 'locations.origin',
          title: 'Primary Hub',
          structural: true,
          data: { state: 'active' },
        },
        node_world_rule: {
          node_id: 'node_world_rule',
          kind: 'world_fact',
          target_path: 'world_facts.core_premise',
          title: 'Core Premise',
          structural: true,
          data: { premise: `${title} canonical foundation` },
        },
        node_opening_event: {
          node_id: 'node_opening_event',
          kind: 'event',
          target_path: 'events.opening_hook',
          title: 'Opening Hook',
          structural: true,
          data: { outcome: 'unresolved' },
        },
      };
    case 'episode_mode':
      return {
        node_origin: {
          node_id: 'node_origin',
          kind: 'location',
          target_path: 'locations.episode_1_start',
          title: 'Episode 1 Starting Scene',
          structural: true,
          data: { episode_number: 1 },
        },
        node_lead: {
          node_id: 'node_lead',
          kind: 'character',
          target_path: 'characters.lead',
          title: 'Key Character',
          structural: true,
          data: { disposition: 'guarded', location: 'episode_1_start' },
        },
        node_ep1_hook: {
          node_id: 'node_ep1_hook',
          kind: 'event',
          target_path: 'events.episode_1_turn',
          title: 'Episode 1 Turning Point',
          structural: true,
          data: { outcome: 'unresolved' },
        },
      };
  }
}

async function assertNoSymlinkAt(fullPath: string, relLabel: string): Promise<'missing' | 'file' | 'dir'> {
  try {
    const stat = await fs.lstat(fullPath);
    if (stat.isSymbolicLink()) {
      throw new ZyloDevError('SYMLINK_REJECTED', `Refusing to touch symlink at "${relLabel}"`);
    }
    if (stat.isDirectory()) return 'dir';
    if (stat.isFile()) return 'file';
    throw new ZyloDevError('INVALID_ENTRY', `Refusing to touch special file at "${relLabel}"`);
  } catch (err) {
    if (isEnoent(err)) return 'missing';
    throw err;
  }
}

/**
 * Safely prepares `rootDir` for initialization without ever running `rm -rf`
 * over unrelated user files or following symlinks.
 */
async function prepareTargetDir(
  rootDir: string,
  force: boolean,
): Promise<{ preservedEntries: string[]; replacedExisting: boolean }> {
  const parsedRoot = path.parse(rootDir).root;
  if (rootDir === parsedRoot) {
    throw new ZyloDevError('INVALID_DIR', `Refusing to initialize filesystem root "${rootDir}"`);
  }

  const rootKind = await assertNoSymlinkAt(rootDir, rootDir);
  if (rootKind === 'file') {
    throw new ZyloDevError('NOT_A_DIRECTORY', `Target path "${rootDir}" exists and is not a directory`);
  }

  const preservedEntries: string[] = [];
  if (rootKind === 'missing') {
    await fs.mkdir(rootDir, { recursive: true });
    return { preservedEntries, replacedExisting: false };
  }

  const existingEntries = await fs.readdir(rootDir);
  if (existingEntries.length === 0) {
    return { preservedEntries, replacedExisting: false };
  }

  if (!force) {
    throw new ZyloDevError(
      'WORLD_DIR_NOT_EMPTY',
      `Target directory "${rootDir}" is not empty. Pass --force to re-initialize Zylo world files safely.`,
    );
  }

  // Never steal an active or stale store lock during --force re-init.
  const lockKind = await assertNoSymlinkAt(path.join(rootDir, LOCK_FILE), LOCK_FILE);
  if (lockKind !== 'missing') {
    throw new ZyloDevError(
      'STORE_LOCKED',
      `Refusing --force while "${LOCK_FILE}" exists. Ensure no Zylo process is writing before removing it.`,
    );
  }

  // Pre-validate every known Zylo path before deleting a single byte.
  const filesToDelete: string[] = [];
  for (const fileName of WORLD_FILES) {
    const full = path.join(rootDir, fileName);
    const kind = await assertNoSymlinkAt(full, fileName);
    if (kind === 'dir') {
      throw new ZyloDevError('INVALID_DIRECTORY', `Expected file at "${fileName}", found directory`);
    }
    if (kind === 'file') {
      filesToDelete.push(full);
    }
  }

  for (const dirName of WORLD_DIRS) {
    const fullDir = path.join(rootDir, dirName);
    const kind = await assertNoSymlinkAt(fullDir, dirName);
    if (kind === 'file') {
      throw new ZyloDevError('INVALID_DIRECTORY', `Expected directory at "${dirName}", found file`);
    }
    if (kind === 'dir') {
      const subEntries = await fs.readdir(fullDir);
      for (const sub of subEntries) {
        const subFull = path.join(fullDir, sub);
        const subKind = await assertNoSymlinkAt(subFull, `${dirName}/${sub}`);
        if (subKind === 'file' && (sub.endsWith('.json') || sub.includes('.tmp.'))) {
          filesToDelete.push(subFull);
        }
      }
    }
  }

  const ownedNames = new Set<string>([...WORLD_FILES, ...WORLD_DIRS]);
  for (const entry of existingEntries) {
    if (!ownedNames.has(entry)) {
      preservedEntries.push(entry);
    }
  }
  preservedEntries.sort();

  for (const filePath of filesToDelete) {
    await fs.unlink(filePath);
  }

  return { preservedEntries, replacedExisting: filesToDelete.length > 0 };
}

/**
 * Scaffolds a valid, portable `FileSystemPcmStore` world directory for any of
 * the 4 Stage presets and 3 Gravity dials.
 */
export async function initWorld(options: InitWorldOptions): Promise<InitWorldResult> {
  if (!options || typeof options.dir !== 'string' || options.dir.trim().length === 0 || options.dir.includes('\0')) {
    throw new ZyloDevError('INVALID_DIR', '--dir must be a non-empty directory path');
  }
  if (!ZYLO_STAGES.includes(options.preset)) {
    throw new ZyloDevError(
      'INVALID_PRESET',
      `Invalid --preset "${String(options.preset)}". Expected one of: ${ZYLO_STAGES.join(', ')}`,
    );
  }
  if (options.gravity !== undefined && !ZYLO_GRAVITIES.includes(options.gravity)) {
    throw new ZyloDevError(
      'INVALID_GRAVITY',
      `Invalid --gravity "${String(options.gravity)}". Expected one of: ${ZYLO_GRAVITIES.join(', ')}`,
    );
  }

  const basePreset = RULESET_PRESETS[options.preset];
  const rawTitle = options.title ?? `${basePreset.name} World`;
  if (
    typeof rawTitle !== 'string' ||
    rawTitle.trim().length === 0 ||
    rawTitle.length > MAX_TITLE_LENGTH ||
    /[\u0000-\u001f\u007f]/.test(rawTitle)
  ) {
    throw new ZyloDevError(
      'INVALID_TITLE',
      `--title must be a non-empty string up to ${MAX_TITLE_LENGTH} printable characters`,
    );
  }
  const title = rawTitle.trim();
  const slug = slugify(title, options.preset);
  const rootDir = path.resolve(options.dir);
  const force = options.force === true;
  const createdAt = (options.now ?? (() => new Date().toISOString()))();

  const { preservedEntries, replacedExisting } = await prepareTargetDir(rootDir, force);

  const manifest: ZyloRulesetManifest = resolveRulesetManifest(basePreset, {
    id: `manifest_${slug}`,
    name: `${title} Ruleset`,
    ...(options.gravity !== undefined ? { gravity: options.gravity } : {}),
  });

  const baseMap: BaseMap = createBaseMap({
    schema_version: '1.0.0',
    base_map_id: `bmap_${slug}_v1`,
    project_id: `proj_${slug}`,
    version: 1,
    title,
    created_at: createdAt,
    nodes: buildStarterNodes(options.preset, title),
  });

  const store = new FileSystemPcmStore({ fs: createNodeFsAdapter(rootDir) });
  await store.initLayout();
  await store.writeManifest(manifest);
  await store.writeBaseMap(baseMap);

  return {
    ok: true,
    root_dir: rootDir,
    preset: manifest.stage,
    gravity: manifest.gravity,
    title,
    manifest_id: manifest.id ?? `manifest_${slug}`,
    base_map_id: baseMap.base_map_id,
    project_id: baseMap.project_id,
    created_files: [
      'manifest.json',
      'base_map.json',
      'current_report/',
      'memories/',
      'episodes/',
      'receipts.jsonl',
      '.zylo_idempotency.json',
    ],
    forced_reinit: replacedExisting,
    preserved_entries: preservedEntries,
  };
}
