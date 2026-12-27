#!/usr/bin/env node
import * as fs from 'node:fs/promises';
import {
  MAX_BLIND_WARNING_GATES,
  MIN_BLIND_WARNING_GATES,
  parseDifficultyTier,
  type ZyloDifficultyTier,
} from '../src/index.js';
import {
  acknowledgeBlindGateCli,
  exportWorldSnapshot,
  getBlindGateAuditCli,
  inspectWorldDirForCli,
  rollbackByIndex,
  rollbackByReceipt,
  runDryRunScenario,
} from './harness.js';

const VALUE_FLAGS = new Set([
  '--mode',
  '--dir',
  '--out',
  '--receipt',
  '--up-to-index',
  '--difficulty',
  '--immersion',
  '--blind-title',
  '--blurb',
  '--blind-gates',
  '--gate-id',
  '--step',
]);

const BOOLEAN_FLAGS = new Set([
  '--blind',
  '--spoiler-free',
  '--unlock-blind',
]);

interface ParsedCliFlags {
  readonly values: Map<string, string>;
  readonly booleans: Set<string>;
}

function parseFlags(args: string[]): ParsedCliFlags {
  const values = new Map<string, string>();
  const booleans = new Set<string>();
  for (let i = 0; i < args.length; i++) {
    const token = args[i]!;
    if (BOOLEAN_FLAGS.has(token)) {
      if (booleans.has(token)) {
        throw new Error(`Duplicate flag "${token}"`);
      }
      booleans.add(token);
      continue;
    }
    if (!VALUE_FLAGS.has(token)) {
      throw new Error(
        `Unknown flag "${token}". Allowed: ${[...VALUE_FLAGS, ...BOOLEAN_FLAGS].join(', ')}`,
      );
    }
    if (values.has(token)) {
      throw new Error(`Duplicate flag "${token}"`);
    }
    const next = args[i + 1];
    if (next === undefined || next.startsWith('--')) {
      throw new Error(`Missing value for flag "${token}"`);
    }
    values.set(token, next);
    i += 1;
  }
  return { values, booleans };
}

function resolveRequestedTier(values: Map<string, string>): ZyloDifficultyTier | undefined {
  const rawDifficulty = values.get('--difficulty');
  const rawImmersion = values.get('--immersion');
  if (rawDifficulty !== undefined && rawImmersion !== undefined) {
    const dTier = parseDifficultyTier(rawDifficulty);
    const iTier = parseDifficultyTier(rawImmersion);
    if (dTier !== iTier) {
      throw new Error(
        `Conflicting --difficulty "${rawDifficulty}" (${dTier}) and --immersion "${rawImmersion}" (${iTier})`,
      );
    }
    return dTier;
  }
  if (rawDifficulty !== undefined) return parseDifficultyTier(rawDifficulty);
  if (rawImmersion !== undefined) return parseDifficultyTier(rawImmersion);
  return undefined;
}

function parsePositiveBoundedInt(raw: string, flagName: string, min: number, max: number): number {
  if (!/^\d+$/.test(raw)) {
    throw new Error(`${flagName} must be an integer between ${min} and ${max}`);
  }
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < min || n > max) {
    throw new Error(`${flagName} must be an integer between ${min} and ${max}`);
  }
  return n;
}

async function main(): Promise<void> {
  const { values, booleans } = parseFlags(process.argv.slice(2));
  const mode = values.get('--mode') ?? 'dry-run';
  const dir = values.get('--dir');
  const out = values.get('--out');
  const requestedTier = resolveRequestedTier(values);
  const blindFlag = booleans.has('--blind') || booleans.has('--spoiler-free');
  const unlockBlind = booleans.has('--unlock-blind');
  const blindTitle = values.get('--blind-title');
  const blindBlurb = values.get('--blurb');
  const blindGatesRaw = values.get('--blind-gates');

  if (!dir) {
    throw new Error('Missing required --dir <path> argument');
  }
  if (blindFlag && unlockBlind) {
    throw new Error('Specify either --blind/--spoiler-free or --unlock-blind, not both');
  }
  if ((blindTitle !== undefined || blindBlurb !== undefined) && !blindFlag && mode !== 'inspect') {
    throw new Error('--blind-title and --blurb require --blind or --spoiler-free');
  }
  if (blindGatesRaw !== undefined && (!blindFlag || mode !== 'dry-run')) {
    throw new Error('--blind-gates requires --mode dry-run with --blind or --spoiler-free');
  }

  let output: unknown;
  switch (mode) {
    case 'dry-run': {
      if (unlockBlind) {
        throw new Error('--unlock-blind is only valid with --mode export');
      }
      const blindGates =
        blindGatesRaw !== undefined
          ? parsePositiveBoundedInt(
              blindGatesRaw,
              '--blind-gates',
              MIN_BLIND_WARNING_GATES,
              MAX_BLIND_WARNING_GATES,
            )
          : undefined;
      output = await runDryRunScenario(dir, {
        ...(requestedTier !== undefined ? { difficultyTier: requestedTier } : {}),
        ...(blindFlag ? { blind: true } : {}),
        ...(blindTitle !== undefined ? { blindTitle } : {}),
        ...(blindBlurb !== undefined ? { blindBlurb } : {}),
        ...(blindGates !== undefined ? { blindGates } : {}),
      });
      break;
    }
    case 'inspect': {
      if (unlockBlind) {
        throw new Error('--unlock-blind is only valid with --mode export');
      }
      output = await inspectWorldDirForCli(dir, {
        ...(blindFlag ? { playerBlindOptIn: true } : {}),
        ...(blindTitle !== undefined ? { blindTitle } : {}),
        ...(blindBlurb !== undefined ? { blindBlurb } : {}),
      });
      break;
    }
    case 'ack-gate': {
      if (blindFlag || unlockBlind) {
        throw new Error('Blind flags are not supported with --mode ack-gate');
      }
      const gateId = values.get('--gate-id');
      const stepRaw = values.get('--step');
      if (!gateId || stepRaw === undefined) {
        throw new Error('ack-gate mode requires --gate-id <id> and --step <1-6>');
      }
      const step = parsePositiveBoundedInt(
        stepRaw,
        '--step',
        MIN_BLIND_WARNING_GATES,
        MAX_BLIND_WARNING_GATES,
      );
      output = await acknowledgeBlindGateCli(dir, gateId, step);
      break;
    }
    case 'gate-audit': {
      if (blindFlag || unlockBlind) {
        throw new Error('Blind flags are not supported with --mode gate-audit');
      }
      output = await getBlindGateAuditCli(dir);
      break;
    }
    case 'rollback': {
      if (blindFlag || unlockBlind) {
        throw new Error('Blind flags are not supported with --mode rollback');
      }
      const receipt = values.get('--receipt');
      const indexRaw = values.get('--up-to-index');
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
      output = await exportWorldSnapshot(dir, {
        ...(unlockBlind ? { creatorUnlock: true } : {}),
        ...(blindFlag ? { playerOptIn: true } : {}),
      });
      break;
    }
    default: {
      throw new Error(
        `Unknown --mode "${mode}". Expected: dry-run | inspect | ack-gate | gate-audit | rollback | export`,
      );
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
