// Build, package, install and launch in one go. Defaults to the 1920x1080
// canvas; `--resolution` takes `fhd`/`hd` or the pixel values.
//
//   node tools/device/deploy.ts [--resolution fhd|hd] [--ua cobalt|webos]
//        [-d|--device <name>] [--dry-run]
//
// `-d`/`--device` (or YTX_DEVICE) picks the ares device and is forwarded to
// `ares-device -i`, `ares-install` and `ares-launch`. `--dry-run` stops after
// packaging and prints the commands it would run.
//
// Every path is resolved against the app directory, so the tool works from any
// cwd (`node YT-X/tools/device/deploy.ts` from the repo root included). The
// package step is tools/build/package.ts, not raw ares-package: it rewrites the
// host's file modes and must pass check-ipk, so deploy installs the same
// artifact CI publishes.

import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import appinfo from '../../assets/appinfo.json' with { type: 'json' };
import { resolveAppResolution } from '../build/app-resolution.ts';
import { resolveUaMode } from '../build/app-ua.ts';
import { builtWebIpk } from '../build/version.ts';
import { aresEntry, deviceFlags, readDeviceIdentity } from '../lib/ares.ts';
import { deviceArg, hasFlag, optionValue } from '../lib/args.ts';
import { APP_DIR } from '../lib/paths.ts';

const WEBPACK = join(APP_DIR, 'node_modules/webpack/bin/webpack.js');
const PACKAGE = join(APP_DIR, 'tools/build/package.ts');

interface Options {
  resolution: string;
  ua: string;
  device: string | undefined;
  dryRun: boolean;
}

function parse(): Options {
  const argv = process.argv.slice(2);
  try {
    return {
      resolution: resolveAppResolution(
        optionValue(argv, ['--resolution']) ?? process.env['YTX_RESOLUTION']
      ),
      ua: resolveUaMode(optionValue(argv, ['--ua']) ?? process.env['YTX_UA']),
      device: deviceArg(argv),
      dryRun: hasFlag(argv, '--dry-run')
    };
  } catch (error) {
    console.error(`deploy: ${(error as Error).message}`);
    process.exit(1);
  }
}

/** Run a script (absolute path) under node, with the app directory as cwd. */
function run(step: string, script: string, args: readonly string[]): void {
  console.log(`\n[deploy] ${step}`);
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd: APP_DIR,
    stdio: 'inherit'
  });

  if (result.error) {
    console.error(`[deploy] ${step} failed: ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`[deploy] ${step} exited with status ${result.status}`);
    process.exit(result.status ?? 1);
  }
}

/**
 * The TV's model and firmware as webpack `--env` flags. A sideloaded app's UA
 * variables come back generic ("webOS.TV", firmware 00.00.01), so the Cobalt UA
 * gets the real values baked in at build time (allowlisted by
 * tools/lib/ares.ts: they go into the UA header webOS sends).
 */
function identityEnv(device: string | undefined): string[] {
  const { identity, output } = readDeviceIdentity(device);
  if (!identity.modelFull || !identity.firmware) {
    console.warn(
      `[deploy] device info unavailable or malformed; the UA keeps its variables\n${output.trim()}`
    );
    return [];
  }
  return [
    '--env',
    `model=${identity.modelFull}`,
    '--env',
    `firmware=${identity.firmware}`
  ];
}

const { resolution, ua, device, dryRun } = parse();

run('build', WEBPACK, [
  '--mode=production',
  '--env',
  `resolution=${resolution}`,
  '--env',
  `ua=${ua}`,
  ...(ua === 'cobalt' ? identityEnv(device) : [])
]);
run('package', PACKAGE, []);
const ipk = builtWebIpk().file;

if (dryRun) {
  console.log('\n[deploy] dry run; would run:');
  console.log(`  ares-install ${[...deviceFlags(device), ipk].join(' ')}`);
  console.log(
    `  ares-launch ${[...deviceFlags(device), appinfo.id].join(' ')}`
  );
  process.exit(0);
}

run('install', aresEntry('ares-install'), [...deviceFlags(device), ipk]);
run('launch', aresEntry('ares-launch'), [...deviceFlags(device), appinfo.id]);
