import * as fs from 'node:fs/promises';
import type { RendererType } from './renderer.js';

export const GRAPHICS_TIERS = ['native_gpu', 'software_gl', 'headless_text'] as const;
export type GraphicsTier = (typeof GRAPHICS_TIERS)[number];

export const FALLBACK_TRANSLATOR_KINDS = ['none', 'canvas2d_translator', 'text_translator'] as const;
export type FallbackTranslatorKind = (typeof FALLBACK_TRANSLATOR_KINDS)[number];

export interface GraphicsProbeInput {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly platform?: string;
  readonly renderNodesPresent?: readonly string[];
}

export interface GraphicsCapabilityReport {
  readonly tier: GraphicsTier;
  readonly platform: string;
  readonly supports_webgl2: boolean;
  readonly supports_webgpu: boolean;
  readonly supports_canvas2d: boolean;
  readonly render_nodes: readonly string[];
  readonly software_renderer_forced: boolean;
  readonly is_termux_or_android: boolean;
  readonly fallback_chain: readonly string[];
  readonly recommended_fallback: FallbackTranslatorKind;
  readonly needs_fallback_bundle: boolean;
  readonly driver_notes: readonly string[];
}

const LINUX_RENDER_NODES = ['/dev/dri/renderD128', '/dev/dri/renderD129', '/dev/kgsl-3d0'] as const;

async function detectRenderNodes(platform: string): Promise<string[]> {
  if (platform !== 'linux' && platform !== 'android') return [];
  const found: string[] = [];
  for (const nodePath of LINUX_RENDER_NODES) {
    try {
      await fs.stat(nodePath);
      found.push(nodePath);
    } catch {
      // Absent or inaccessible device node — treated as unavailable without error.
    }
  }
  return found;
}

function buildFallbackChain(type: RendererType, tier: GraphicsTier): string[] {
  if (type === 'text') return ['text'];
  if (type === 'vn') {
    return tier === 'native_gpu' ? ['vn', 'text'] : ['canvas2d', 'text'];
  }
  if (type === 'threejs') {
    if (tier === 'native_gpu') return ['threejs', 'canvas2d', 'text'];
    if (tier === 'software_gl') return ['canvas2d', 'text'];
    return ['text'];
  }
  // godot
  if (tier === 'native_gpu') return ['godot', 'canvas2d', 'text'];
  if (tier === 'software_gl') return ['canvas2d', 'text'];
  return ['text'];
}

/**
 * Read-only, zero-dependency GPU capability probe.
 * Never spawns shell binaries, never reads user files, and never mutates disk state.
 */
export async function probeGraphicsCapabilities(
  rendererType: RendererType,
  input?: GraphicsProbeInput,
): Promise<GraphicsCapabilityReport> {
  const env = input?.env ?? process.env;
  const platform = input?.platform ?? process.platform;
  const renderNodes =
    input?.renderNodesPresent !== undefined
      ? [...input.renderNodesPresent]
      : await detectRenderNodes(platform);

  const override = (env['ZYLO_GPU_MODE'] ?? '').trim().toLowerCase();
  const libglSoftware =
    env['LIBGL_ALWAYS_SOFTWARE'] === '1' ||
    env['LIBGL_ALWAYS_SOFTWARE']?.toLowerCase() === 'true' ||
    env['GALLIUM_DRIVER']?.toLowerCase() === 'llvmpipe' ||
    env['GALLIUM_DRIVER']?.toLowerCase() === 'softpipe';
  const hasDisplay =
    Boolean(env['DISPLAY']?.trim()) ||
    Boolean(env['WAYLAND_DISPLAY']?.trim()) ||
    platform === 'darwin' ||
    platform === 'win32';
  const isTermuxOrAndroid =
    platform === 'android' ||
    Boolean(env['ANDROID_ROOT']?.trim()) ||
    Boolean(env['TERMUX_VERSION']?.trim());
  const wgpuBackend = (env['WGPU_BACKEND'] ?? '').trim().toLowerCase();

  let tier: GraphicsTier;
  const notes: string[] = [];

  if (override === 'headless' || override === 'text' || override === 'none') {
    tier = 'headless_text';
    notes.push('Graphics override set to headless text mode.');
  } else if (override === 'software' || override === 'canvas2d') {
    tier = 'software_gl';
    notes.push('Graphics override set to software rendering mode.');
  } else if (override === 'native' || override === 'gpu') {
    tier = 'native_gpu';
    notes.push('Graphics override set to native GPU mode.');
  } else if (libglSoftware) {
    tier = 'software_gl';
    notes.push('Software OpenGL environment detected.');
  } else if (renderNodes.length > 0 && hasDisplay) {
    tier = 'native_gpu';
    notes.push(`Hardware render node detected: ${renderNodes[0]}.`);
  } else if ((platform === 'darwin' || platform === 'win32') && !isTermuxOrAndroid) {
    tier = 'native_gpu';
    notes.push(`Platform GPU path assumed available on ${platform}.`);
  } else if (isTermuxOrAndroid && renderNodes.length > 0) {
    tier = 'software_gl';
    notes.push('Mobile render node present without desktop display server; bundling fallback translators.');
  } else if (hasDisplay) {
    tier = 'software_gl';
    notes.push('Display present without hardware render node; software fallback recommended.');
  } else {
    tier = 'headless_text';
    notes.push('No display server or hardware render node detected; text translator selected.');
  }

  const supportsWebgl2 = tier === 'native_gpu';
  const supportsWebgpu =
    tier === 'native_gpu' &&
    !isTermuxOrAndroid &&
    (wgpuBackend !== 'disabled' && wgpuBackend !== 'none');
  const supportsCanvas2d = tier !== 'headless_text';

  const fallbackChain = buildFallbackChain(rendererType, tier);
  const needsFallbackBundle =
    rendererType !== 'text' && (tier !== 'native_gpu' || !supportsWebgpu);
  const recommendedFallback: FallbackTranslatorKind =
    rendererType === 'text' || tier === 'headless_text'
      ? rendererType === 'text'
        ? 'none'
        : 'text_translator'
      : tier === 'software_gl'
        ? 'canvas2d_translator'
        : 'none';

  if (needsFallbackBundle && recommendedFallback !== 'none') {
    notes.push(`Fallback translator assigned: ${recommendedFallback}.`);
  }

  return {
    tier,
    platform,
    supports_webgl2: supportsWebgl2,
    supports_webgpu: supportsWebgpu,
    supports_canvas2d: supportsCanvas2d,
    render_nodes: renderNodes,
    software_renderer_forced: libglSoftware,
    is_termux_or_android: isTermuxOrAndroid,
    fallback_chain: fallbackChain,
    recommended_fallback: recommendedFallback,
    needs_fallback_bundle: needsFallbackBundle,
    driver_notes: notes,
  };
}

/**
 * Zero-dependency plain-text fallback translator emitted into `adapters/fallback-text.mjs`.
 * Converts every locked ac_1 event type into detached Observer-style plain text.
 */
export function buildTextFallbackTranslatorSource(): string {
  return `// Zylo Adapter Fallback Translator — Plain Text (Zero-Token, Read-Only)
// Consumes locked ac_1 Event Stream records without mutating world state.

export function translateEventToText(event) {
  if (!event || typeof event !== 'object' || typeof event.type !== 'string') {
    return '[invalid event]';
  }
  const p = event.payload && typeof event.payload === 'object' ? event.payload : {};
  const turn = typeof event.turn === 'number' ? event.turn : 0;
  switch (event.type) {
    case 'scene_change':
      return \`[t\${turn} scene] \${p.location_name ?? p.to_scene_id ?? 'unknown'} (\${p.transition ?? 'cut'})\`;
    case 'narration':
      return \`[t\${turn} narration] \${String(p.text ?? '')}\`;
    case 'dialogue':
      return \`[t\${turn} \${p.speaker_name ?? p.speaker_id ?? 'unknown'}] \${String(p.text ?? '')}\`;
    case 'emotion_shift':
      return \`[t\${turn} emotion] \${p.entity_name ?? p.entity_id ?? 'entity'}: \${p.from_emotion ?? 'neutral'} -> \${p.to_emotion ?? 'neutral'} (\${p.intensity ?? 0})\`;
    case 'world_delta':
      return \`[t\${turn} delta] \${p.delta_kind ?? 'update'} \${p.target_path ?? ''} (\${p.canon_basis ?? 'unknown'})\`;
    case 'micro_checkpoint':
      return \`[t\${turn} checkpoint] \${p.checkpoint_id ?? 'cp'} — \${p.summary ?? ''}\`;
    case 'episode_closed':
      return \`[t\${turn} episode_closed] \${p.title ?? p.episode_id ?? 'episode'} (divergences: \${p.divergence_count ?? 0})\`;
    default:
      return \`[t\${turn} \${event.type}]\`;
  }
}

export function renderBatchToText(events) {
  if (!Array.isArray(events)) return '';
  return events.map(translateEventToText).join('\\n');
}
`;
}

/**
 * Zero-dependency Canvas2D software fallback translator emitted into `adapters/fallback-canvas2d.mjs`.
 * Produces deterministic 2D draw instructions (no WebGL/WebGPU drivers required).
 */
export function buildCanvas2dFallbackTranslatorSource(): string {
  return `// Zylo Adapter Fallback Translator — Software Canvas2D (Read-Only)
// Maps locked ac_1 Event Stream records to deterministic 2D draw commands
// when native WebGL2/WebGPU drivers are unavailable.

const PALETTE = Object.freeze({
  bg: '#000000',
  fg: '#E5E5E5',
  muted: '#808080',
  accent: '#00E5FF',
});

export function translateEventToCanvas2dCommands(event, viewport = { width: 1280, height: 720 }) {
  const w = Number.isFinite(viewport?.width) ? viewport.width : 1280;
  const h = Number.isFinite(viewport?.height) ? viewport.height : 720;
  if (!event || typeof event !== 'object' || typeof event.type !== 'string') {
    return [{ op: 'text', x: 24, y: 40, color: PALETTE.muted, text: 'Invalid event payload.' }];
  }
  const p = event.payload && typeof event.payload === 'object' ? event.payload : {};
  const commands = [
    { op: 'clear', color: PALETTE.bg, width: w, height: h },
    { op: 'rect', x: 16, y: h - 180, width: w - 32, height: 164, stroke: PALETTE.muted, fill: '#0A0A0A' },
  ];
  switch (event.type) {
    case 'scene_change':
      commands.push({ op: 'rect', x: 0, y: 0, width: w, height: h, stroke: PALETTE.accent, fill: 'none' });
      commands.push({ op: 'text', x: 32, y: 48, color: PALETTE.accent, text: String(p.location_name ?? p.to_scene_id ?? '') });
      break;
    case 'dialogue':
      commands.push({ op: 'text', x: 36, y: h - 144, color: PALETTE.accent, text: String(p.speaker_name ?? p.speaker_id ?? '') });
      commands.push({ op: 'text', x: 36, y: h - 108, color: PALETTE.fg, text: String(p.text ?? '') });
      break;
    case 'narration':
      commands.push({ op: 'text', x: 36, y: h - 124, color: PALETTE.fg, text: String(p.text ?? '') });
      break;
    case 'emotion_shift':
      commands.push({ op: 'pulse_node', x: Math.round(w / 2), y: Math.round(h / 2) - 40, radius: 28 + Math.round((Number(p.intensity ?? 0)) * 24), color: PALETTE.accent });
      commands.push({ op: 'text', x: 36, y: h - 124, color: PALETTE.muted, text: \`\${p.entity_name ?? p.entity_id ?? 'entity'}: \${p.to_emotion ?? 'neutral'}\` });
      break;
    case 'world_delta':
    case 'micro_checkpoint':
    case 'episode_closed':
      commands.push({ op: 'badge', x: 32, y: 32, color: PALETTE.accent, label: event.type });
      commands.push({ op: 'text', x: 36, y: h - 124, color: PALETTE.muted, text: String(p.summary ?? p.target_path ?? event.type) });
      break;
    default:
      commands.push({ op: 'text', x: 36, y: h - 124, color: PALETTE.muted, text: event.type });
  }
  return commands;
}

export function getFallbackPalette() {
  return PALETTE;
}
`;
}
