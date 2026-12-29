import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { constants as fsConstants } from 'node:fs';
import { ZyloDevError } from './errors.js';
import { probeGraphicsCapabilities, type GraphicsCapabilityReport, type GraphicsProbeInput } from './graphics.js';
import {
  MAX_PROFILE_BYTES,
  assertValidProfileName,
  parseSafeJsonText,
  validateByomProfile,
  type ByomProfile,
  type ComputeBackend,
  type HardwareComputeReport,
} from './profile-core.js';

export * from './profile-core.js';

const PROFILE_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

function isEnoent(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 'ENOENT';
}

export function resolveProfilesDir(customDir?: string, env?: Readonly<Record<string, string | undefined>>): string {
  const e = env ?? process.env;
  const raw = customDir ?? e['ZYLO_PROFILES_DIR'] ?? path.join(os.homedir(), '.config', 'zylo', 'profiles');
  return path.resolve(raw);
}

export function assertPathOutsideDir(candidatePath: string, forbiddenDir: string, code: string, label: string): void {
  const resolvedCandidate = path.resolve(candidatePath);
  const resolvedForbidden = path.resolve(forbiddenDir);
  const rel = path.relative(resolvedForbidden, resolvedCandidate);
  if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) {
    throw new ZyloDevError(
      code,
      `${label} "${resolvedCandidate}" must not reside inside world directory "${resolvedForbidden}"`,
    );
  }
}

async function readProfileFileSafe(filePath: string): Promise<string> {
  let st;
  try {
    st = await fs.lstat(filePath);
  } catch (err) {
    if (isEnoent(err)) {
      throw new ZyloDevError('PROFILE_NOT_FOUND', `Profile file not found: "${filePath}"`);
    }
    throw err;
  }
  if (st.isSymbolicLink()) {
    throw new ZyloDevError('SYMLINK_DETECTED', `Symlinked profile file rejected: "${filePath}"`);
  }
  if (!st.isFile()) {
    throw new ZyloDevError('INVALID_PROFILE', `Profile path is not a regular file: "${filePath}"`);
  }
  if (st.size > MAX_PROFILE_BYTES) {
    throw new ZyloDevError('PROFILE_TOO_LARGE', `Profile file exceeds ${MAX_PROFILE_BYTES} bytes`);
  }
  const handle = await fs.open(filePath, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK);
  try {
    const buf = await handle.readFile();
    if (buf.length > MAX_PROFILE_BYTES) {
      throw new ZyloDevError('PROFILE_TOO_LARGE', `Profile file exceeds ${MAX_PROFILE_BYTES} bytes`);
    }
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buf);
    if (text.startsWith('\uFEFF')) {
      throw new ZyloDevError('INVALID_JSON', 'UTF-8 BOM is not allowed in profile JSON');
    }
    return text;
  } finally {
    await handle.close();
  }
}

export async function saveProfile(
  profile: ByomProfile,
  options?: { profilesDir?: string; worldDir?: string; force?: boolean },
): Promise<{ path: string; profile: ByomProfile }> {
  const validated = validateByomProfile(profile);
  const profilesDir = resolveProfilesDir(options?.profilesDir);
  if (options?.worldDir) {
    assertPathOutsideDir(profilesDir, options.worldDir, 'PROFILE_IN_WORLD_DIR', 'Profile directory');
  }
  const filePath = path.join(profilesDir, `${validated.name}.json`);
  if (options?.worldDir) {
    assertPathOutsideDir(filePath, options.worldDir, 'PROFILE_IN_WORLD_DIR', 'Profile file');
  }
  await fs.mkdir(profilesDir, { recursive: true, mode: 0o700 });
  const dirStat = await fs.lstat(profilesDir);
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
    throw new ZyloDevError('SYMLINK_DETECTED', `Profile directory must be a real directory: "${profilesDir}"`);
  }
  try {
    const existing = await fs.lstat(filePath);
    if (existing.isSymbolicLink()) {
      throw new ZyloDevError('SYMLINK_DETECTED', `Symlinked profile target rejected: "${filePath}"`);
    }
    if (!options?.force) {
      throw new ZyloDevError('PROFILE_EXISTS', `Profile "${validated.name}" already exists; pass --force to overwrite`);
    }
  } catch (err) {
    if (!isEnoent(err)) throw err;
  }
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  const content = `${JSON.stringify(validated, null, 2)}\n`;
  await fs.writeFile(tmpPath, content, { encoding: 'utf8', mode: 0o600 });
  await fs.rename(tmpPath, filePath);
  return { path: filePath, profile: validated };
}

export async function loadProfile(
  name: string,
  options?: { profilesDir?: string; worldDir?: string },
): Promise<{ path: string; profile: ByomProfile }> {
  const safeName = assertValidProfileName(name);
  const profilesDir = resolveProfilesDir(options?.profilesDir);
  const filePath = path.join(profilesDir, `${safeName}.json`);
  if (options?.worldDir) {
    assertPathOutsideDir(filePath, options.worldDir, 'PROFILE_IN_WORLD_DIR', 'Profile file');
  }
  const text = await readProfileFileSafe(filePath);
  const parsed = parseSafeJsonText(text, 'profile');
  const profile = validateByomProfile(parsed);
  if (profile.name !== safeName) {
    throw new ZyloDevError(
      'INVALID_PROFILE',
      `Profile name mismatch: file requested "${safeName}", content declares "${profile.name}"`,
    );
  }
  return { path: filePath, profile };
}

export async function listProfiles(options?: { profilesDir?: string; worldDir?: string }): Promise<string[]> {
  const profilesDir = resolveProfilesDir(options?.profilesDir);
  if (options?.worldDir) {
    assertPathOutsideDir(profilesDir, options.worldDir, 'PROFILE_IN_WORLD_DIR', 'Profile directory');
  }
  let entries: string[];
  try {
    entries = await fs.readdir(profilesDir);
  } catch (err) {
    if (isEnoent(err)) return [];
    throw err;
  }
  return entries
    .filter((name) => name.endsWith('.json') && !name.includes('.tmp.'))
    .map((name) => name.slice(0, -5))
    .filter((name) => PROFILE_NAME_RE.test(name))
    .sort();
}

/**
 * Computes mobile NPU/GPU (Vulkan/OpenCL) optimization flags for Termux / llama.cpp.
 * Purely read-only: reuses AC3's GPU probe and never spawns shell processes.
 */
export async function detectLocalComputeBackend(
  requested: ComputeBackend = 'auto',
  threads = 4,
  gpuLayers = -1,
  probeInput?: GraphicsProbeInput,
): Promise<HardwareComputeReport> {
  const gfx: GraphicsCapabilityReport = await probeGraphicsCapabilities('text', probeInput);
  const env = probeInput?.env ?? process.env;
  const openclHint = Boolean(env['OPENCL_VENDOR_PATH']?.trim()) || gfx.render_nodes.includes('/dev/kgsl-3d0');
  const vulkanHint =
    Boolean(env['VK_ICD_FILENAMES']?.trim()) ||
    Boolean(env['GGML_VK_VISIBLE_DEVICES']?.trim()) ||
    gfx.render_nodes.some((n) => n.startsWith('/dev/dri/renderD'));

  let selected: Exclude<ComputeBackend, 'auto'>;
  const notes: string[] = [];
  if (requested !== 'auto') {
    selected = requested;
    notes.push(`Compute backend explicitly set to ${requested}.`);
  } else if (gfx.is_termux_or_android && openclHint && !vulkanHint) {
    selected = 'opencl';
    notes.push('Adreno/kgsl mobile node detected; OpenCL backend selected for llama.cpp.');
  } else if (vulkanHint) {
    selected = 'vulkan';
    notes.push('Vulkan render node or ICD detected; Vulkan backend selected for llama.cpp.');
  } else if (openclHint) {
    selected = 'opencl';
    notes.push('OpenCL environment detected; OpenCL backend selected for llama.cpp.');
  } else {
    selected = 'cpu';
    notes.push('No mobile GPU/NPU compute device detected; CPU backend selected.');
  }

  const effectiveLayers = selected === 'cpu' ? 0 : gpuLayers < 0 ? (gfx.is_termux_or_android ? 24 : 99) : gpuLayers;
  const args: string[] = ['-t', String(threads), '-ngl', String(effectiveLayers)];
  const envHints: Record<string, string> = {};
  if (selected === 'vulkan') {
    envHints['GGML_VK_VISIBLE_DEVICES'] = env['GGML_VK_VISIBLE_DEVICES'] ?? '0';
  } else if (selected === 'opencl') {
    envHints['GGML_OPENCL_PLATFORM'] = env['GGML_OPENCL_PLATFORM'] ?? '0';
    args.push('--no-mmap');
  }

  return {
    selected_backend: selected,
    requested_backend: requested,
    is_termux_or_android: gfx.is_termux_or_android,
    platform: gfx.platform,
    render_nodes: gfx.render_nodes,
    recommended_gpu_layers: effectiveLayers,
    recommended_threads: threads,
    llama_cpp_args: args,
    env_hints: envHints,
    notes,
  };
}
