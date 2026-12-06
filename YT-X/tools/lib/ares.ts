// The webOS CLI (ares-*) as the on-TV tools use it: deploy.ts, inspect.ts and
// native/native.ts. Each tool is run as `node <its bin .js>`, which avoids the
// Windows .cmd shims, with paths resolved against the app directory so the
// tools work from any cwd.

import { spawnSync } from 'node:child_process';
import { identityOrUndefined } from '../native/identity-values.ts';
import { appPath } from './paths.ts';

/** The entry script of an ares tool, e.g. `aresEntry('ares-install')`. */
export const aresEntry = (tool: string): string =>
  appPath('node_modules', '@webos-tools', 'cli', 'bin', `${tool}.js`);

/** `-d <device>`, or nothing for the device ares marks as default. */
export const deviceFlags = (device: string | undefined): string[] =>
  device === undefined ? [] : ['-d', device];

/**
 * Runs an ares tool and returns its stdout and stderr; throws with that output
 * when it fails. `quiet` keeps the output off the console.
 */
export function runAres(
  tool: string,
  args: readonly string[],
  { quiet = false }: { quiet?: boolean } = {}
): string {
  const result = spawnSync(process.execPath, [aresEntry(tool), ...args], {
    encoding: 'utf8'
  });
  const out = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  if (!quiet) process.stdout.write(out);
  if (result.error) throw new Error(`${tool} failed: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`${tool} failed:\n${out}`);
  return out;
}

export interface DeviceIdentity {
  /** The full SKU (`modelName`), e.g. "65QNED86ASA.ATSFLJD". */
  modelFull: string | undefined;
  /** `firmwareVersion`, e.g. "33.31.75". */
  firmware: string | undefined;
  /** Whether a value was present but refused by the allowlist. */
  malformed: boolean;
}

/** The TV identity in `ares-device -i` output, allowlisted (identity-values.ts). */
export function parseDeviceIdentity(output: string): DeviceIdentity {
  const field = (name: string): string | undefined =>
    new RegExp(`^${name}\\s*:\\s*(\\S+)`, 'm').exec(output)?.[1];
  const rawModel = field('modelName');
  const rawFirmware = field('firmwareVersion');
  const modelFull = identityOrUndefined('modelFull', rawModel);
  const firmware = identityOrUndefined('firmware', rawFirmware);
  return {
    modelFull,
    firmware,
    malformed: rawModel !== modelFull || rawFirmware !== firmware
  };
}

/** The selected TV's identity; empty (not thrown) when `ares-device -i` fails. */
export function readDeviceIdentity(device: string | undefined): {
  identity: DeviceIdentity;
  output: string;
} {
  try {
    const output = runAres('ares-device', ['-i', ...deviceFlags(device)], {
      quiet: true
    });
    return { identity: parseDeviceIdentity(output), output };
  } catch (error) {
    return {
      identity: { modelFull: undefined, firmware: undefined, malformed: false },
      output: (error as Error).message
    };
  }
}
