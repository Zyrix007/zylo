#!/usr/bin/env node
import * as fs from 'node:fs/promises';
import {
  exportWorldSnapshot,
  inspectWorldDir,
  rollbackByIndex,
  rollbackByReceipt,
  runDryRunScenario,
} from './harness.js';

const KNOWN_FLAGS = new Set(['--mode', '--dir', '--out', '--receipt', '--up-to-index']);

function parseFlags(args: string[]): Map<string, string> {
  const flags = new Map<string, string>();
  for (let i = 0; i < args.length; i++) {
    const token = args[i]!;
    if (!KNOWN_FLAGS.has(token)) {
      throw new Error(`Unknown flag "${token}". Allowed: ${[...KNOWN_FLAGS].join(', ')}`);
    }
    if (flags.has(token)) {
      throw new Error(`Duplicate flag "${token}"`);
    }
    const next = args[i + 1];
    if (next === undefined || next.startsWith('--')) {
      throw new Error(`Missing value for flag "${token}"`);
    }
    flags.set(token, next);
    i += 1;
  }
  return flags;
}

async function main(): Promise<void> {
  const flags = parseFlags(process.argv.slice(2));
  const mode = flags.get('--mode') ?? 'dry-run';
  const dir = flags.get('--dir');
  const out = flags.get('--out');

  if (!dir) {
    throw new Error('Missing required --dir <path> argument');
  }

  let output: unknown;
  switch (mode) {
    case 'dry-run': {
      output = await runDryRunScenario(dir);
      break;
    }
    case 'inspect': {
      output = await inspectWorldDir(dir);
      break;
    }
    case 'rollback': {
      const receipt = flags.get('--receipt');
      const indexRaw = flags.get('--up-to-index');
      if (receipt && indexRaw !== undefined) {
        throw new Error('Specify either --receipt or --up-to-index, not both');
      }
      if (receipt) {
        output = await rollbackByReceipt(dir, receipt);
      } else if (indexRaw !== undefined) {
        if (!/^-?\d+$/.test(indexRaw)) {
          throw new Error('--up-to-index must be an integer >= -1');
        }
        const idx = Number(indexRaw);
        if (!Number.isSafeInteger(idx) || idx < -1) {
          throw new Error('--up-to-index must be an integer >= -1');
        }
        output = await rollbackByIndex(dir, idx);
      } else {
        throw new Error('rollback mode requires --receipt <id> or --up-to-index <n>');
      }
      break;
    }
    case 'export': {
      output = await exportWorldSnapshot(dir);
      break;
    }
    default: {
      throw new Error(`Unknown --mode "${mode}". Expected: dry-run | inspect | rollback | export`);
    }
  }

  const json = `${JSON.stringify(output, null, 2)}\n`;
  if (out) {
    await fs.writeFile(out, json, 'utf8');
    process.stdout.write(`${JSON.stringify({ ok: true, wrote: out, mode })}\n`);
  } else {
    process.stdout.write(json);
  }
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`${JSON.stringify({ ok: false, error: message })}\n`);
  process.exit(1);
});
