import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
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
} from 'zylo-core';
import { createNodeFsAdapter, isEexist, isEnoent } from './node-fs.js';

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

export const WORLD_DIRS = ['current_report', 'memories', 'episodes'] as const;
export const WORLD_FILES = ['manifest.json', 'base_map.json', 'receipts.jsonl', '.zylo_idempotency.json'] as const;
export const LOCK_FILE = '.zylo_lock';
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

export async function assertNoSymlinkAt(
  fullPath: string,
  relLabel: string,
): Promise<'missing' | 'file' | 'dir'> {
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

export async function isUnsafeForceSystemDir(rootDir: string): Promise<boolean> {
  if (rootDir === path.parse(rootDir).root) return true;
  const candidates = [path.resolve(os.homedir()), path.resolve(os.tmpdir())];
  let targetReal = rootDir;
  try {
    targetReal = await fs.realpath(rootDir);
  } catch (err) {
    if (!isEnoent(err)) throw err;
  }
  for (const candidate of candidates) {
    if (rootDir === candidate || targetReal === candidate) return true;
    try {
      const candidateReal = await fs.realpath(candidate);
      if (rootDir === candidateReal || targetReal === candidateReal) return true;
    } catch {
      // Ignore missing candidate dirs.
    }
  }
  return false;
}

export async function writeAtomicDirect(absPath: string, content: string): Promise<void> {
  const nonce = `${process.pid}-${Date.now()}-${randomBytes(4).toString('hex')}`;
  const tmpPath = `${absPath}.tmp.${nonce}`;
  try {
    await fs.writeFile(tmpPath, content, { encoding: 'utf8', flag: 'wx' });
    await fs.rename(tmpPath, absPath);
  } catch (err) {
    await fs.unlink(tmpPath).catch(() => undefined);
    throw err;
  }
}

export interface ExtraWorldFile {
  readonly fileName: string;
  readonly content: string;
}

/**
 * Pre-validates and resets Zylo-owned files inside a non-empty directory while
 * holding an exclusive `wx` `.zylo_lock` across both deletion and rewrite so
 * concurrent writers cannot interleave, unrelated user files are preserved, and
 * symlinks/system directories are never touched.
 */
export async function resetExistingWorldUnderLock(
  rootDir: string,
  manifest: ZyloRulesetManifest,
  baseMap: BaseMap,
  options?: {
    readonly baseMapJson?: string;
    readonly extraFiles?: readonly ExtraWorldFile[];
  },
): Promise<{ preservedEntries: string[]; replacedExisting: boolean }> {
  if (await isUnsafeForceSystemDir(rootDir)) {
    throw new ZyloDevError('INVALID_DIR', `Refusing --force on system directory "${rootDir}"`);
  }

  const extraFiles = options?.extraFiles ?? [];
  const ownedFileNames = new Set<string>([...WORLD_FILES, LOCK_FILE]);
  for (const ef of extraFiles) {
    if (
      !ef.fileName ||
      ef.fileName.includes('/') ||
      ef.fileName.includes('\\') ||
      ef.fileName.includes('..') ||
      ef.fileName.includes('\0') ||
      ownedFileNames.has(ef.fileName)
    ) {
      throw new ZyloDevError('INVALID_EXTRA_FILE', `Invalid extra world file name "${ef.fileName}"`);
    }
    ownedFileNames.add(ef.fileName);
  }

  // Never steal an active or stale store lock during --force re-init.
  const lockPath = path.join(rootDir, LOCK_FILE);
  const lockKind = await assertNoSymlinkAt(lockPath, LOCK_FILE);
  if (lockKind !== 'missing') {
    throw new ZyloDevError(
      'STORE_LOCKED',
      `Refusing --force while "${LOCK_FILE}" exists. Ensure no Zylo process is writing before removing it.`,
    );
  }

  try {
    await fs.writeFile(lockPath, `${process.pid}-${Date.now()}\n`, {
      encoding: 'utf8',
      flag: 'wx',
    });
  } catch (err) {
    if (isEexist(err)) {
      throw new ZyloDevError(
        'STORE_LOCKED',
        `Exclusive store lock "${LOCK_FILE}" is already held`,
      );
    }
    throw err;
  }

  try {
    const existingEntries = await fs.readdir(rootDir);
    const filesToDelete: string[] = [];

    // Pre-validate every known Zylo path (and extra target files) before deleting a single byte.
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

    for (const ef of extraFiles) {
      const full = path.join(rootDir, ef.fileName);
      const kind = await assertNoSymlinkAt(full, ef.fileName);
      if (kind === 'dir') {
        throw new ZyloDevError('INVALID_DIRECTORY', `Expected file at "${ef.fileName}", found directory`);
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

    const ownedNames = new Set<string>([...ownedFileNames, ...WORLD_DIRS]);
    const preservedEntries = existingEntries.filter((entry) => !ownedNames.has(entry)).sort();

    for (const filePath of filesToDelete) {
      await fs.unlink(filePath);
    }

    for (const dirName of WORLD_DIRS) {
      await fs.mkdir(path.join(rootDir, dirName), { recursive: true });
    }
    await writeAtomicDirect(
      path.join(rootDir, 'manifest.json'),
      `${JSON.stringify(manifest, null, 2)}\n`,
    );
    await writeAtomicDirect(
      path.join(rootDir, 'base_map.json'),
      options?.baseMapJson ?? `${JSON.stringify(baseMap, null, 2)}\n`,
    );
    await writeAtomicDirect(path.join(rootDir, 'receipts.jsonl'), '');
    await writeAtomicDirect(path.join(rootDir, '.zylo_idempotency.json'), '{}\n');
    for (const ef of extraFiles) {
      await writeAtomicDirect(path.join(rootDir, ef.fileName), ef.content);
    }

    return { preservedEntries, replacedExisting: filesToDelete.length > 0 };
  } finally {
    await fs.unlink(lockPath).catch(() => undefined);
  }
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

  if (rootDir === path.parse(rootDir).root) {
    throw new ZyloDevError('INVALID_DIR', `Refusing to initialize filesystem root "${rootDir}"`);
  }

  // Validate both core contracts in memory before touching disk.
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

  const rootKind = await assertNoSymlinkAt(rootDir, rootDir);
  if (rootKind === 'file') {
    throw new ZyloDevError('NOT_A_DIRECTORY', `Target path "${rootDir}" exists and is not a directory`);
  }

  let preservedEntries: string[] = [];
  let replacedExisting = false;

  if (rootKind === 'dir' && (await fs.readdir(rootDir)).length > 0) {
    if (!force) {
      throw new ZyloDevError(
        'WORLD_DIR_NOT_EMPTY',
        `Target directory "${rootDir}" is not empty. Pass --force to re-initialize Zylo world files safely.`,
      );
    }
    const resetRes = await resetExistingWorldUnderLock(rootDir, manifest, baseMap);
    preservedEntries = resetRes.preservedEntries;
    replacedExisting = resetRes.replacedExisting;
  } else {
    if (rootKind === 'missing') {
      await fs.mkdir(rootDir, { recursive: true });
      await assertNoSymlinkAt(rootDir, rootDir);
    }
    const store = new FileSystemPcmStore({ fs: createNodeFsAdapter(rootDir) });
    await store.initLayout();
    await store.writeManifest(manifest);
    await store.writeBaseMap(baseMap);
  }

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
