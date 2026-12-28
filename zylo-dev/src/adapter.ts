import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { ZYLO_EVENT_TYPES, type ZyloEventType } from 'zylo-core';
import {
  buildCanvas2dFallbackTranslatorSource,
  buildTextFallbackTranslatorSource,
  probeGraphicsCapabilities,
  type GraphicsCapabilityReport,
  type GraphicsProbeInput,
} from './graphics.js';
import {
  IPC_DEFAULT_HEARTBEAT_MS,
  IPC_DEFAULT_MAX_MISSED_HEARTBEATS,
  assertValidLoopbackHost,
  assertValidPort,
} from './ipc.js';
import { ZyloDevError } from './init.js';
import { createNodeFsAdapter, createReadOnlyFsAdapter, isEnoent } from './node-fs.js';
import {
  RENDERER_SCHEMA_VERSION,
  RENDERER_TRANSPORT_MODES,
  RENDERER_TYPES,
  validateRendererConfig,
  type RendererAllowedHost,
  type RendererConfig,
  type RendererTransportMode,
  type RendererType,
} from './renderer.js';

export interface InitAdapterOptions {
  readonly dir: string;
  readonly type: RendererType;
  readonly name?: string;
  readonly transport?: RendererTransportMode;
  readonly host?: RendererAllowedHost;
  readonly port?: number;
  readonly events?: readonly ZyloEventType[];
  readonly fallbackToText?: boolean;
  readonly force?: boolean;
  readonly heartbeatIntervalMs?: number;
  readonly maxMissedHeartbeats?: number;
  readonly graphicsProbe?: GraphicsProbeInput;
}

export interface InitAdapterResult {
  readonly ok: true;
  readonly root_dir: string;
  readonly type: RendererType;
  readonly transport: RendererTransportMode;
  readonly renderer_path: 'renderer.json';
  readonly entry: string;
  readonly created_files: readonly string[];
  readonly fallback_translators: readonly string[];
  readonly graphics: GraphicsCapabilityReport;
  readonly heartbeat: {
    readonly required: true;
    readonly interval_ms: number;
    readonly max_missed: number;
    readonly ping_kind: 'ping';
    readonly pong_kind: 'pong';
  };
  readonly read_only_subscriber: true;
  readonly forced_overwrite: boolean;
}

const DEFAULT_PORTS: Record<RendererTransportMode, number> = {
  ndjson_stdio: 0,
  http_sse: 17321,
  websocket: 17322,
};

function buildListenerTemplate(
  type: RendererType,
  transport: RendererTransportMode,
  host: RendererAllowedHost,
  port: number,
  bundledFallbacks: readonly string[],
): string {
  const hasCanvas2d = bundledFallbacks.includes('adapters/fallback-canvas2d.mjs');
  const textFallbackImport = bundledFallbacks.includes('adapters/fallback-text.mjs')
    ? `import { translateEventToText } from './fallback-text.mjs';`
    : `const translateEventToText = (ev) => \`[t\${ev?.turn ?? 0} \${ev?.type ?? 'unknown'}]\`;`;
  const canvasImport = hasCanvas2d
    ? `import { translateEventToCanvas2dCommands } from './fallback-canvas2d.mjs';`
    : '';

  return `// Zylo Renderer Adapter Listener — ${type} (${transport})
// Read-only Event Stream subscriber. Never writes to base_map.json or current_report/.
${textFallbackImport}
${canvasImport}

const ADAPTER_TYPE = ${JSON.stringify(type)};
const TRANSPORT_MODE = ${JSON.stringify(transport)};
const ENDPOINT_HOST = ${JSON.stringify(host)};
const ENDPOINT_PORT = ${port};

let fallbackActive = false;

export function setTextFallback(enabled) {
  fallbackActive = Boolean(enabled);
}

/**
 * Pure read-only handler for locked ac_1 Event Stream records.
 * Throws no errors on malformed input and never mutates the incoming event.
 */
export function handleEvent(rawEvent) {
  if (fallbackActive || ADAPTER_TYPE === 'text') {
    return { mode: 'text', output: translateEventToText(rawEvent) };
  }
${
  hasCanvas2d
    ? `  if (typeof globalThis.WebGL2RenderingContext === 'undefined') {
    return { mode: 'canvas2d_fallback', commands: translateEventToCanvas2dCommands(rawEvent) };
  }`
    : ''
}
  return {
    mode: ADAPTER_TYPE,
    type: rawEvent?.type ?? 'unknown',
    text: translateEventToText(rawEvent),
  };
}

/**
 * Responds to mandatory harness heartbeat frames so the Tauri / Rust shell
 * confirms this listener remains alive.
 */
export function handleFrame(frame) {
  if (!frame || typeof frame !== 'object') return null;
  if (frame.kind === 'ping') {
    const seq = Number.isSafeInteger(frame.seq) ? frame.seq : 0;
    return { kind: 'pong', seq, ts: new Date().toISOString(), status: 'alive' };
  }
  if (frame.kind === 'event' && frame.event) {
    return handleEvent(frame.event);
  }
  return null;
}

export function getConnectionDescriptor() {
  if (TRANSPORT_MODE === 'ndjson_stdio') {
    return { mode: TRANSPORT_MODE, url: null };
  }
  const scheme = TRANSPORT_MODE === 'websocket' ? 'ws' : 'http';
  const suffix = TRANSPORT_MODE === 'http_sse' ? '/events' : '';
  return { mode: TRANSPORT_MODE, url: \`\${scheme}://\${ENDPOINT_HOST}:\${ENDPOINT_PORT}\${suffix}\` };
}

// Direct CLI execution: reads NDJSON frames from stdin and replies on stdout.
if (import.meta.url === \`file://\${process.argv[1]}\`) {
  let buf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    buf += chunk;
    let nl = buf.indexOf('\\n');
    while (nl !== -1) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (line.length > 0) {
        try {
          const parsed = JSON.parse(line);
          const reply = handleFrame(parsed);
          if (reply !== null) {
            process.stdout.write(\`\${JSON.stringify(reply)}\\n\`);
          }
        } catch {
          // Ignore malformed frames silently.
        }
      }
      nl = buf.indexOf('\\n');
    }
  });
}
`;
}

async function ensureExistingRegularWorldDir(rootDir: string): Promise<string> {
  const resolved = path.resolve(rootDir);
  let stat;
  try {
    stat = await fs.lstat(resolved);
  } catch (err) {
    if (isEnoent(err)) {
      throw new ZyloDevError('WORLD_NOT_FOUND', `World directory does not exist: "${rootDir}"`);
    }
    throw err;
  }
  if (stat.isSymbolicLink()) {
    throw new ZyloDevError('SYMLINK_REJECTED', `Symlink world directory rejected: "${rootDir}"`);
  }
  if (!stat.isDirectory()) {
    throw new ZyloDevError('INVALID_DIR', `Target path is not a directory: "${rootDir}"`);
  }
  return resolved;
}

/**
 * Scaffolds a validated `renderer.json` manifest, read-only `adapters/listener.mjs`
 * template, GPU capability metadata, and fallback translators when needed.
 * Never mutates `manifest.json`, `base_map.json`, `current_report/`, `memories/`,
 * `episodes/`, or `receipts.jsonl`.
 */
export async function initAdapter(options: InitAdapterOptions): Promise<InitAdapterResult> {
  if (!RENDERER_TYPES.includes(options.type)) {
    throw new ZyloDevError(
      'INVALID_ADAPTER_TYPE',
      `Invalid adapter type "${String(options.type)}". Expected one of: ${RENDERER_TYPES.join(', ')}`,
    );
  }

  const transport = options.transport ?? 'ndjson_stdio';
  if (!RENDERER_TRANSPORT_MODES.includes(transport)) {
    throw new ZyloDevError(
      'INVALID_TRANSPORT',
      `Invalid transport "${String(transport)}". Expected one of: ${RENDERER_TRANSPORT_MODES.join(', ')}`,
    );
  }

  const host = assertValidLoopbackHost(options.host);
  const effectivePort =
    transport === 'ndjson_stdio'
      ? 0
      : assertValidPort(options.port ?? DEFAULT_PORTS[transport], false);
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? IPC_DEFAULT_HEARTBEAT_MS;
  const maxMissedHeartbeats = options.maxMissedHeartbeats ?? IPC_DEFAULT_MAX_MISSED_HEARTBEATS;
  const fallbackToText = options.fallbackToText ?? true;
  const force = options.force === true;

  if (!Number.isSafeInteger(heartbeatIntervalMs) || heartbeatIntervalMs < 25 || heartbeatIntervalMs > 60_000) {
    throw new ZyloDevError('INVALID_HEARTBEAT', 'Heartbeat interval must be 25..60000 ms');
  }
  if (!Number.isSafeInteger(maxMissedHeartbeats) || maxMissedHeartbeats < 1 || maxMissedHeartbeats > 100) {
    throw new ZyloDevError('INVALID_HEARTBEAT', 'maxMissedHeartbeats must be 1..100');
  }

  const events: readonly ZyloEventType[] = options.events ?? ZYLO_EVENT_TYPES;
  if (!Array.isArray(events) || events.length === 0) {
    throw new ZyloDevError('INVALID_EVENTS', 'Adapter events list must be non-empty');
  }

  const resolvedRoot = await ensureExistingRegularWorldDir(options.dir);

  // Confirm world files exist strictly via read-only adapter (guarantees zero core mutations).
  const rawFs = createNodeFsAdapter(resolvedRoot);
  const readOnlyFs = createReadOnlyFsAdapter(rawFs);
  const manifestRaw = await readOnlyFs.readFileUtf8('manifest.json');
  const baseMapRaw = await readOnlyFs.readFileUtf8('base_map.json');
  if (manifestRaw === null || baseMapRaw === null) {
    throw new ZyloDevError(
      'INVALID_WORLD',
      'Target directory must contain manifest.json and base_map.json before initializing an adapter',
    );
  }

  // Probe GPU capabilities and decide fallback translators to bundle.
  const graphics = await probeGraphicsCapabilities(options.type, options.graphicsProbe);
  const bundledFallbacks: string[] = [];
  if (fallbackToText || graphics.tier === 'headless_text' || options.type !== 'text') {
    bundledFallbacks.push('adapters/fallback-text.mjs');
  }
  if (
    options.type !== 'text' &&
    (graphics.needs_fallback_bundle || graphics.fallback_chain.includes('canvas2d'))
  ) {
    bundledFallbacks.push('adapters/fallback-canvas2d.mjs');
  }

  // Build and validate renderer.json strictly against existing RendererConfig schema.
  const entry = 'adapters/listener.mjs';
  const rendererConfig: RendererConfig = {
    schema_version: RENDERER_SCHEMA_VERSION,
    type: options.type,
    name: options.name ?? `zylo-${options.type}-adapter`,
    entry,
    events: [...events],
    fallback_to_text: fallbackToText,
    transport:
      transport === 'ndjson_stdio'
        ? { mode: transport }
        : { mode: transport, host, port: effectivePort },
    options: {
      read_only_subscriber: true,
      heartbeat: {
        required: true,
        interval_ms: heartbeatIntervalMs,
        max_missed: maxMissedHeartbeats,
        ping_kind: 'ping',
        pong_kind: 'pong',
      },
      graphics: {
        tier: graphics.tier,
        supports_webgl2: graphics.supports_webgl2,
        supports_webgpu: graphics.supports_webgpu,
        supports_canvas2d: graphics.supports_canvas2d,
        fallback_chain: [...graphics.fallback_chain],
        recommended_fallback: graphics.recommended_fallback,
        needs_fallback_bundle: graphics.needs_fallback_bundle,
      },
      fallback_translators: [...bundledFallbacks],
    },
  };

  const validation = validateRendererConfig(rendererConfig);
  if (!validation.ok) {
    const first = validation.issues[0];
    throw new ZyloDevError(
      'INVALID_RENDERER_CONFIG',
      `Generated renderer.json failed validation at "${first?.path ?? ''}": ${first?.message ?? 'invalid'}`,
    );
  }

  // Check overwrite guard without touching core files.
  const filesToWrite: Array<{ readonly relPath: string; readonly content: string }> = [
    { relPath: 'renderer.json', content: `${JSON.stringify(validation.value, null, 2)}\n` },
    {
      relPath: entry,
      content: buildListenerTemplate(options.type, transport, host, effectivePort, bundledFallbacks),
    },
  ];
  if (bundledFallbacks.includes('adapters/fallback-text.mjs')) {
    filesToWrite.push({
      relPath: 'adapters/fallback-text.mjs',
      content: buildTextFallbackTranslatorSource(),
    });
  }
  if (bundledFallbacks.includes('adapters/fallback-canvas2d.mjs')) {
    filesToWrite.push({
      relPath: 'adapters/fallback-canvas2d.mjs',
      content: buildCanvas2dFallbackTranslatorSource(),
    });
  }

  let forcedOverwrite = false;
  for (const file of filesToWrite) {
    const existing = await rawFs.readFileUtf8(file.relPath);
    if (existing !== null) {
      if (!force) {
        throw new ZyloDevError(
          'ADAPTER_EXISTS',
          `Adapter file "${file.relPath}" already exists. Pass --force to overwrite adapter files only.`,
        );
      }
      forcedOverwrite = true;
    }
  }

  // Write adapter artifacts atomically via symlink-safe Node FsAdapter.
  await rawFs.ensureDir('adapters');
  const createdFiles: string[] = [];
  for (const file of filesToWrite) {
    await rawFs.writeFileAtomicUtf8(file.relPath, file.content);
    createdFiles.push(file.relPath);
  }

  return {
    ok: true,
    root_dir: resolvedRoot,
    type: options.type,
    transport,
    renderer_path: 'renderer.json',
    entry,
    created_files: createdFiles,
    fallback_translators: bundledFallbacks,
    graphics,
    heartbeat: {
      required: true,
      interval_ms: heartbeatIntervalMs,
      max_missed: maxMissedHeartbeats,
      ping_kind: 'ping',
      pong_kind: 'pong',
    },
    read_only_subscriber: true,
    forced_overwrite: forcedOverwrite,
  };
}
