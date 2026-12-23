// Native Cobalt build: package, clean and install on a dev-mode TV.
//
//   node tools/native/native.ts package [--runtime <ipk>] [--out dir]
//        [--model-full 65QNED86ASA.ATSFLJD]  (sign-in device_model, via the preload)
//        [--device-strings [--model QNED86] [--firmware 33.31.75] [--year 2025]]
//   node tools/native/native.ts clean   [--device tv]       (-d / YTX_DEVICE too; default "tv")
//   node tools/native/native.ts setup   [--runtime <ipk>]           (clean, install, launch)
//   node tools/native/native.ts update  [--runtime <ipk> [--no-device-strings]]
//        (swap the two scripts in place; with --runtime also the binary)
//   node tools/native/native.ts deploy  (update when the native app is installed, else setup)
//   [--reset-host-key]  forget the TV's pinned SSH host key first (after a factory reset)
//        --model-full defaults to the selected device's `ares-device -i` modelName,
//        and on a device --model/--firmware default to that modelName (in the
//        9-character ELF slot) and firmwareVersion. `setup` and `deploy` patch the
//        platform strings unless `--no-device-strings` is passed: the stock binary
//        reports "BrandName, ModelName", which the phone shows as the cast name.
//
// The runtime IPK is the prebuilt Cobalt package and is never committed. Without
// --runtime (or YTX_NATIVE_RUNTIME) `package`, `setup` and `deploy` use the file
// pinned in runtime.lock.json, downloaded once and verified; see runtime.ts.
// Run `npm run build:fhd:cobalt` first: the scripts come from dist/, and a
// dist/ built for the webOS UA is refused.
//
// Rules this tool encodes (measured on the TV, and RF1705 issue #74):
// - `cobalt` stays the stock ELF. A shell wrapper loses the Luna (LS2)
//   permissions that webOS binds to that exact path, which breaks hardware
//   video and the settings screen.
// - Every setup first removes what earlier sessions left behind, so two
//   generations of the app never share a device.
// - `update` keeps the stored session; `setup` reinstalls and drops it.
// - The stock app id `youtube.leanback.v4` is required: another id plays until
//   Cobalt registers its media luna service, then aborts (LSRegisterPubPriv FAILED).
// - Close plus relaunch within seconds aborts Cobalt at startup; wait for a full
//   exit (about 25 s or more) before relaunching.
// - After a TV reboot the app directory is 775 root and Cobalt dies (SIGILL) when
//   its storage save fails; a fresh install (`ares-install -r`, then install)
//   recreates it writable. A reinstall also drops stored sessions.
// - The IPK needs `cobalt` at mode 755 inside the tar; chmod is not possible as
//   the ssh user, so the package writer sets it.
// - Device strings are patched in the stock ELF in place (same length, exactly
//   one match), never through a wrapper.
// - Native-only code: src/native-early.ts (hooks before the document, starting
//   with src/native/preload-probe.ts), src/native-main.ts (the shared module list,
//   src/modules.ts, with the native slots), src/native/ (identity). Everything
//   else is shared with the web builds. `window.__ytxNative` marks the build.
//
// Identity values (model, SKU, firmware, year) from flags or `ares-device -i`
// are allowlisted (identity-values.ts) before they reach the ELF or a script.
//
// Remote commands need an SSH key: `--key <file>`, YTX_SSH_KEY, or the key the
// ares device record already points at. ares stores the key's passphrase too, so
// an encrypted key is decrypted into a private temporary copy for the run: ssh
// cannot ask for the passphrase when it has no terminal, and the failure
// otherwise shows up as a bare exit 255. The copy is deleted as soon as the last
// ssh/scp call is done, and on exit, Ctrl+C or a crash. The passphrase is passed
// to `ssh-keygen -P`, so it is briefly visible in the local process list.
//
// The TV's host key is pinned on first use in ~/.ssh/ytx_known_hosts, so a
// different machine answering at the TV's address is refused. Remote commands
// also need `HostKeyAlgorithms=+ssh-rsa`: the TV's OpenSSH 6.1 offers only
// ssh-rsa host keys, which OpenSSH 9 disables by default.

import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import appinfo from '../../assets/appinfo.json' with { type: 'json' };
import { deviceArg, hasFlag, optionValue } from '../lib/args.ts';
import { appPath } from '../lib/paths.ts';
import {
  readDeviceIdentity,
  runAres,
  type DeviceIdentity
} from '../lib/ares.ts';
import { checkIdentity } from './identity-values.ts';
import {
  elfModelName,
  patchDeviceStrings,
  untestedRuntimeNote,
  type DeviceStrings
} from './native-device.ts';
import {
  chooseDeployAction,
  findDevice,
  isCobaltBuildAppInfo,
  shq
} from './native-plan.ts';
import { buildMain, buildPreload } from './native-preload.ts';
import {
  readAr,
  readTarGz,
  setFile,
  writeAr,
  writeTarGz,
  type ArMember
} from './native-ipk.ts';
import {
  checkRuntimeContract,
  ICON_FILES,
  nativeAppInfo,
  resolveRuntime
} from './runtime.ts';

/** The stock id (assets/appinfo.json): Cobalt's media service only registers under it. */
const APP_ID = appinfo.id;
const APP_DIR = `/media/developer/apps/usr/palm/applications/${APP_ID}`;
const SCRIPT_DIR = `${APP_DIR}/content/web/adblock`;
const DATA_ROOT = `usr/palm/applications/${APP_ID}`;
const STUB_CSS = '/* YT-X injects its own styles from adblockMain.js */\n';

/** Files and folders earlier sessions left on the device; removed on every setup. */
const STALE_REMOTE_PATHS = [
  `${APP_DIR}/start.sh`,
  `${APP_DIR}/content/adblock`,
  '/media/developer/temp/ytx-native',
  '/media/developer/temp/ytx-native-run',
  '/media/developer/temp/ytx-native.log',
  '/media/developer/temp/ytx-native.log.old',
  '/tmp/adblockPreload.js',
  '/tmp/adblockMain.js',
  '/tmp/start.sh'
];
/** Packages from earlier spikes; the stock id is the only supported one. */
const STALE_PACKAGES = ['com.ytx.native'];

/** Exit gap between closing the app and launching it again; shorter ones abort Cobalt at start. */
const RELAUNCH_GAP_MS = 25_000;

/** Where the TV's host key is pinned (trust on first use). */
const KNOWN_HOSTS = join(homedir(), '.ssh', 'ytx_known_hosts');

/** An ares tool, its output kept off the console unless `loud`. */
const ares = (tool: string, args: readonly string[], loud = false): string =>
  runAres(tool, args, { quiet: !loud });

interface Device {
  host: string;
  port: string;
  user: string;
  name: string;
  /** ares's key file name under ~/.ssh and its stored passphrase, when set. */
  privatekey: string | undefined;
  passphrase: string | undefined;
}

function resolveDevice(name: string): Device {
  // `-F` lists every registered device and ignores a name argument.
  const raw = ares('ares-setup-device', ['-F']);
  const list = JSON.parse(raw.slice(raw.indexOf('['))) as Array<{
    name: string;
    deviceinfo: { ip: string; port: string; user: string };
    details?: { privatekey?: string; passphrase?: string };
  }>;
  const found = findDevice(list, name);
  const { ip, port, user } = found.deviceinfo;
  // These become ssh/scp arguments; refuse anything that could read as an option.
  if (!/^[A-Z0-9.:[\]-]+$/i.test(ip) || ip.startsWith('-')) {
    throw new Error(`ares device ${name} has an unexpected host: ${ip}`);
  }
  if (!/^\d{1,5}$/.test(String(port))) {
    throw new Error(`ares device ${name} has an unexpected port: ${port}`);
  }
  if (!/^[\w.-]+$/.test(user) || user.startsWith('-')) {
    throw new Error(`ares device ${name} has an unexpected user: ${user}`);
  }
  return {
    name,
    host: ip,
    port: String(port),
    user,
    privatekey: found.details?.privatekey,
    passphrase: found.details?.passphrase
  };
}

/**
 * Decrypt the ares device key into a private temporary copy. ssh has no
 * terminal here, so an encrypted key fails as exit 255 with no message; the
 * passphrase that ares already stores makes the run non-interactive.
 */
function aresKey(
  device: Device
): { key: string; cleanup: () => void } | undefined {
  const { privatekey, passphrase } = device;
  if (!privatekey) return undefined;
  // ares stores a bare file name under ~/.ssh; anything else is not followed.
  if (basename(privatekey) !== privatekey || privatekey.startsWith('.')) {
    console.warn(
      `native: ignoring the ares key path ${privatekey}; pass --key <file>`
    );
    return undefined;
  }
  const source = join(homedir(), '.ssh', privatekey);
  if (!existsSync(source)) return undefined;
  if (!passphrase) return { key: source, cleanup: () => {} };

  const dir = mkdtempSync(join(tmpdir(), 'ytx-key-'));
  const cleanup = (): void => rmSync(dir, { recursive: true, force: true });
  const key = join(dir, privatekey);
  try {
    copyFileSync(source, key);
    chmodSync(key, 0o600);
  } catch (error) {
    cleanup();
    throw error;
  }
  const result = spawnSync(
    'ssh-keygen',
    ['-p', '-P', passphrase, '-N', '', '-f', key],
    { encoding: 'utf8' }
  );
  if (result.status !== 0) {
    cleanup();
    console.warn(
      `native: could not decrypt ${source}; pass --key <unencrypted key>\n` +
        `${result.stderr ?? result.stdout ?? ''}`.trimEnd()
    );
    return undefined;
  }
  return { key, cleanup };
}

/** Whether the installed app is the native package (it carries the injected scripts). */
function nativeInstalled(device: Device, key: string): boolean {
  const out = remote(
    device,
    key,
    `if [ -f ${shq(`${SCRIPT_DIR}/adblockPreload.js`)} ]; then echo NATIVE; else echo OTHER; fi`
  );
  return out.includes('NATIVE');
}

/**
 * Whether the installed appinfo carries YT-X's exit lifecycle. A package built
 * before it still freezes on webOS 6, and only a reinstall (`setup`) replaces
 * appinfo, so `deploy` must not settle for a script-only `update` there.
 */
function lifecyclePatched(device: Device, key: string): boolean {
  const info = remote(
    device,
    key,
    `cat ${shq(`${APP_DIR}/appinfo.json`)} 2>/dev/null`
  );
  return /"closeOnBackground"\s*:\s*true/.test(info);
}

/**
 * Whether the installed binary has the real platform strings. Unpatched, the
 * Cobalt UA reports "BrandName, ModelName" and phones list the TV under those
 * placeholders. The stock `ChipsetModelNumber` literal appears exactly once in
 * the ELF and every patch replaces it, so it is the marker; the binary is only
 * swapped by a reinstall, hence `deploy` cannot fix it with an update.
 */
function deviceStringsPatched(device: Device, key: string): boolean {
  const out = remote(
    device,
    key,
    `grep -a -c 'ChipsetModelNumber' ${shq(`${APP_DIR}/cobalt`)} 2>/dev/null || true`
  );
  return /^\s*0\s*$/.test(out.trim());
}

/** Options shared by ssh and scp: legacy host-key algorithms, a pinned host key. */
function sshOptions(): string[] {
  mkdirSync(join(homedir(), '.ssh'), { recursive: true });
  return [
    '-o',
    'HostKeyAlgorithms=+ssh-rsa',
    '-o',
    'PubkeyAcceptedAlgorithms=+ssh-rsa',
    '-o',
    'StrictHostKeyChecking=accept-new',
    '-o',
    // Quoted, with forward slashes: ssh tokenises -o values, so a profile
    // path with a space (C:\Users\A B) would otherwise split.
    `UserKnownHostsFile="${KNOWN_HOSTS.replace(/\\/g, '/')}"`,
    '-o',
    'ConnectTimeout=10'
  ];
}

/** Forgets the TV's pinned host key, e.g. after a factory reset gave it a new one. */
function resetHostKey(device: Device): void {
  if (!existsSync(KNOWN_HOSTS)) return;
  const entry =
    device.port === '22' ? device.host : `[${device.host}]:${device.port}`;
  spawnSync('ssh-keygen', ['-R', entry, '-f', KNOWN_HOSTS], {
    encoding: 'utf8'
  });
  console.log(`native: forgot the pinned host key of ${entry}`);
}

const hostKeyHint = (stderr: string): string =>
  /REMOTE HOST IDENTIFICATION HAS CHANGED|Host key verification failed/i.test(
    stderr
  )
    ? '\nThe TV answered with a different host key than the one pinned in ' +
      `${KNOWN_HOSTS}. If the TV was reset, rerun with --reset-host-key; ` +
      'otherwise something else is answering at its address.'
    : '';

function remote(device: Device, key: string, script: string): string {
  const result = spawnSync(
    'ssh',
    [
      '-q',
      '-i',
      key,
      '-p',
      device.port,
      ...sshOptions(),
      `${device.user}@${device.host}`,
      script
    ],
    { encoding: 'utf8' }
  );
  if (result.status !== 0) {
    throw new Error(
      `ssh failed (${result.status}): ${result.stderr}${hostKeyHint(result.stderr ?? '')}`
    );
  }
  return result.stdout;
}

function push(device: Device, key: string, local: string, to: string): void {
  // scp (SFTP mode since OpenSSH 9) does not shell-parse the remote path, so it
  // cannot be quoted; only plain absolute paths are accepted instead.
  if (!/^\/[\w./-]+$/.test(to) || to.split('/').includes('..')) {
    throw new Error(`refusing to copy to an unusual remote path: ${to}`);
  }
  // scp wants -P for the port.
  const result = spawnSync(
    'scp',
    [
      '-q',
      '-i',
      key,
      '-P',
      device.port,
      ...sshOptions(),
      local,
      `${device.user}@${device.host}:${to}`
    ],
    { encoding: 'utf8' }
  );
  if (result.status !== 0) {
    throw new Error(
      `scp failed: ${result.stderr}${hostKeyHint(result.stderr ?? '')}`
    );
  }
}

function isRunning(device: string): boolean {
  return ares('ares-launch', ['-d', device, '-r']).includes(APP_ID);
}

/** Closes the app and waits until it has really exited. */
async function closeApp(device: string): Promise<void> {
  if (!isRunning(device)) return;
  try {
    ares('ares-launch', ['-d', device, '-c', APP_ID]);
  } catch {
    // Already gone.
  }
  /* eslint-disable no-await-in-loop -- poll until the process is gone */
  for (let i = 0; i < 40 && isRunning(device); i++) await sleep(1500);
  /* eslint-enable no-await-in-loop */
}

/** The scripts the native package carries, from the current dist/ build (which must be a Cobalt-UA one). */
function nativeScripts(modelFull: string): { preload: string; main: string } {
  const appInfo = appPath('dist/appinfo.json');
  if (
    !existsSync(appInfo) ||
    !isCobaltBuildAppInfo(readFileSync(appInfo, 'utf8'))
  ) {
    throw new Error(
      'dist/ is not a Cobalt-UA build (its SponsorBlock and UA would be wrong natively); run `npm run build:fhd:cobalt` first'
    );
  }
  const early = readFileSync(appPath('dist/native/nativeEarly.js'), 'utf8');
  const full = readFileSync(appPath('dist/native/nativeMain.js'), 'utf8');
  return { preload: buildPreload(early, modelFull), main: buildMain(full) };
}

interface PackageOptions {
  runtime: string;
  out: string;
  /** Same-length replacements for the stock platform strings; see patchDeviceStrings(). */
  deviceStrings: DeviceStrings | undefined;
  /** Sign-in device_model; empty leaves the stock value. */
  modelFull: string;
}

/** A runtime IPK's members and its data files, checked against what YT-X injects into. */
function readRuntime(file: string) {
  const members = readAr(readFileSync(file));
  const data = members.find((m) => m.name === 'data.tar.gz');
  const control = members.find((m) => m.name === 'control.tar.gz');
  const marker = members.find((m) => m.name === 'debian-binary');
  if (!data || !control || !marker) {
    throw new Error('runtime IPK is missing ar members');
  }
  const entries = readTarGz(data.data);
  const { version } = checkRuntimeContract(entries, APP_ID);
  return { control, marker, entries, version };
}

function buildPackage(options: PackageOptions): string {
  const { control, marker, entries, version } = readRuntime(options.runtime);
  const info = entries.find((e) => e.name === `${DATA_ROOT}/appinfo.json`);
  const note = untestedRuntimeNote(version);
  if (note) console.warn(`native: warning: ${note}`);
  // SAM only re-reads appinfo on install, so this is what `setup` applies; a
  // script-only `update` cannot change it.
  if (info) {
    setFile(
      entries,
      `${DATA_ROOT}/appinfo.json`,
      Buffer.from(nativeAppInfo(info.data.toString('utf8')))
    );
    for (const icon of ICON_FILES) {
      setFile(
        entries,
        `${DATA_ROOT}/${icon}`,
        readFileSync(appPath('assets', icon)),
        info.name
      );
    }
  }
  const scripts = nativeScripts(options.modelFull);
  const adblock = `${DATA_ROOT}/content/web/adblock`;
  setFile(
    entries,
    `${adblock}/adblockPreload.js`,
    Buffer.from(scripts.preload)
  );
  setFile(entries, `${adblock}/adblockMain.js`, Buffer.from(scripts.main));
  setFile(entries, `${adblock}/adblockMain.css`, Buffer.from(STUB_CSS));

  if (options.deviceStrings !== undefined) {
    const elf = entries.find((e) => e.name === `${DATA_ROOT}/cobalt`);
    if (!elf) throw new Error('runtime IPK has no cobalt binary');
    elf.data = patchDeviceStrings(elf.data, options.deviceStrings);
  }

  const out: ArMember[] = [
    marker,
    control,
    { name: 'data.tar.gz', data: writeTarGz(entries) }
  ];
  mkdirSync(options.out, { recursive: true });
  const file = join(options.out, `${APP_ID}_native_arm.ipk`);
  writeFileSync(file, writeAr(out));
  console.log(`native: wrote ${file}`);
  return file;
}

async function clean(device: Device, key: string): Promise<void> {
  console.log('native: closing the running app');
  await closeApp(device.name);

  const installed = ares('ares-install', ['-d', device.name, '--list']);
  for (const pkg of STALE_PACKAGES) {
    if (!installed.includes(pkg)) continue;
    console.log(`native: removing stale package ${pkg}`);
    ares('ares-install', ['-d', device.name, '-r', pkg]);
  }

  console.log('native: removing launcher scripts and stale files');
  const rm = STALE_REMOTE_PATHS.map((p) => `rm -rf ${shq(p)}`).join('; ');
  const cobalt = shq(`${APP_DIR}/cobalt`);
  const real = shq(`${APP_DIR}/cobalt.real`);
  // A wrapper script at `cobalt` is replaced by the ELF it moved aside.
  const script = [
    `if [ -e ${real} ]; then mv -f ${real} ${cobalt}; fi`,
    rm,
    `rm -f ${shq(APP_DIR)}/core.* 2>/dev/null`,
    `if [ -e ${cobalt} ] && [ "$(head -c 4 ${cobalt} | od -An -c | tr -d ' ')" != '177ELF' ]; then echo NOT_ELF; fi`
  ].join('; ');
  const output = remote(device, key, script);
  if (output.includes('NOT_ELF')) {
    console.warn(
      'native: cobalt is not an ELF; reinstall the package (setup does)'
    );
  }
}

/** A private temporary folder, removed by the returned cleanup. */
function scratchDir(): { dir: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'ytx-native-update-'));
  return {
    dir,
    cleanup: () => rmSync(dir, { recursive: true, force: true })
  };
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  const deviceName = deviceArg(rest) ?? 'tv';
  const keyFlag = optionValue(rest, ['--key']) ?? process.env['YTX_SSH_KEY'];
  const modelFullFlag = optionValue(rest, ['--model-full']);
  if (modelFullFlag !== undefined) checkIdentity('modelFull', modelFullFlag);
  const modelFlag = optionValue(rest, ['--model']);
  if (modelFlag !== undefined) checkIdentity('model', modelFlag);
  const firmwareFlag = optionValue(rest, ['--firmware']);
  if (firmwareFlag !== undefined) checkIdentity('firmware', firmwareFlag);
  const yearFlag = optionValue(rest, ['--year']);
  if (yearFlag !== undefined) checkIdentity('year', yearFlag);
  const runtime =
    optionValue(rest, ['--runtime']) ?? process.env['YTX_NATIVE_RUNTIME'];
  const out = optionValue(rest, ['--out']) ?? appPath('dist-native');
  const noDeviceStrings = hasFlag(rest, '--no-device-strings');
  /**
   * The platform strings patched into the stock binary. On by default for the
   * device commands: unpatched, the Cobalt UA reports "BrandName, ModelName"
   * and phones list the TV under those placeholders. `package` stays opt-in so
   * a release artifact carries no TV identity, and `--no-device-strings` opts
   * out everywhere. Model and firmware come from `ares-device -i` on a device.
   */
  const deviceStrings = (
    info: DeviceIdentity | undefined,
    byDefault: boolean
  ): DeviceStrings | undefined =>
    (byDefault || hasFlag(rest, '--device-strings')) && !noDeviceStrings
      ? {
          model: modelFlag ?? elfModelName(info?.modelFull ?? ''),
          firmware: firmwareFlag ?? info?.firmware ?? '1.0',
          year: yearFlag ?? '2025'
        }
      : undefined;

  // The decrypted key copy (if any) must not outlive the run, whatever ends it.
  let key: string | undefined;
  let cleanupKey: (() => void) | undefined;
  const releaseKey = (): void => {
    const cleanup = cleanupKey;
    cleanupKey = undefined;
    key = undefined;
    cleanup?.();
  };
  process.on('exit', releaseKey);
  for (const [signal, code] of [
    ['SIGINT', 130],
    ['SIGTERM', 143],
    ['SIGHUP', 129]
  ] as const) {
    process.on(signal, () => {
      releaseKey();
      process.exit(code);
    });
  }

  /** `--runtime` / YTX_NATIVE_RUNTIME, else the file pinned in runtime.lock.json. */
  const needRuntime = (): Promise<string> => resolveRuntime(runtime);
  const needKey = (device: Device): string => {
    if (key !== undefined) return key;
    if (keyFlag !== undefined) {
      key = keyFlag;
      return key;
    }
    const derived = aresKey(device);
    if (!derived) {
      throw new Error(
        'no SSH key: pass --key <file>, set YTX_SSH_KEY, or store the passphrase on the ares device'
      );
    }
    cleanupKey = derived.cleanup;
    key = derived.key;
    return key;
  };
  let deviceInfo: DeviceIdentity | undefined;
  const readIdentity = (name: string): DeviceIdentity => {
    const { identity } = readDeviceIdentity(name);
    if (identity.malformed) {
      console.warn(
        'native: ignoring a malformed modelName/firmwareVersion from ares-device'
      );
    }
    return identity;
  };
  const infoOf = (device: Device): DeviceIdentity =>
    (deviceInfo ??= readIdentity(device.name));
  /** `--model-full`, else the selected TV's SKU; `''` when neither is available. */
  const modelFull = (device: Device): string =>
    modelFullFlag ?? infoOf(device).modelFull ?? '';

  // Resolved once: the device commands all need it, `package` does not.
  let resolved: Device | undefined;
  const device = (): Device => {
    if (resolved) return resolved;
    resolved = resolveDevice(deviceName);
    if (hasFlag(rest, '--reset-host-key')) resetHostKey(resolved);
    return resolved;
  };

  // `deploy` picks the step the TV needs: `update` keeps the session of an
  // installed native app whose appinfo already has the exit lifecycle and whose
  // binary has real platform strings (unless they were opted out of); anything
  // else has no session worth keeping and gets a full `setup` (SAM only re-reads
  // appinfo and only an install swaps the binary).
  let action = command;
  if (command === 'deploy') {
    const target = device();
    const sshKey = needKey(target);
    const native = nativeInstalled(target, sshKey);
    const decision = chooseDeployAction(
      {
        native,
        lifecyclePatched: native && lifecyclePatched(target, sshKey),
        stringsPatched: native && deviceStringsPatched(target, sshKey)
      },
      !noDeviceStrings
    );
    action = decision.action;
    console.log(`native: ${decision.reason}`);
  }

  switch (action) {
    case 'package':
      buildPackage({
        runtime: await needRuntime(),
        out,
        deviceStrings: deviceStrings(undefined, false),
        // A release package must not carry this machine's TV identity.
        modelFull: modelFullFlag ?? ''
      });
      return;
    case 'clean': {
      const target = device();
      await clean(target, needKey(target));
      releaseKey();
      return;
    }
    case 'setup': {
      const target = device();
      const file = buildPackage({
        runtime: await needRuntime(),
        out,
        deviceStrings: deviceStrings(infoOf(target), true),
        modelFull: modelFull(target)
      });
      await clean(target, needKey(target));
      // The rest goes through ares, which holds its own credentials.
      releaseKey();
      // The stock id is also the userscript app's id: reinstalling replaces it.
      try {
        ares('ares-install', ['-d', target.name, '-r', APP_ID]);
      } catch {
        // Not installed yet.
      }
      ares('ares-install', ['-d', target.name, file], true);
      console.log(`native: waiting ${RELAUNCH_GAP_MS / 1000}s before launch`);
      await sleep(RELAUNCH_GAP_MS);
      ares('ares-launch', ['-d', target.name, APP_ID], true);
      return;
    }
    case 'update': {
      const target = device();
      const sshKey = needKey(target);
      if (!lifecyclePatched(target, sshKey)) {
        console.warn(
          'native: the installed appinfo lacks the exit lifecycle; run setup once to apply it (it signs the app out)'
        );
      } else if (!noDeviceStrings && !deviceStringsPatched(target, sshKey)) {
        console.warn(
          'native: the installed binary still reports the stock platform strings; run setup once to patch it (it signs the app out)'
        );
      }
      const scripts = nativeScripts(modelFull(target));
      const scratch = scratchDir();
      try {
        if (runtime) {
          // A new patched binary goes in beside the old one and is renamed over it, so the stored session stays.
          const { entries } = readRuntime(await needRuntime());
          const elf = entries.find((e) => e.name === `${DATA_ROOT}/cobalt`);
          if (!elf) throw new Error('runtime IPK has no cobalt binary');
          const strings = deviceStrings(infoOf(target), true);
          const body = strings
            ? patchDeviceStrings(elf.data, strings)
            : elf.data;
          const local = join(scratch.dir, 'cobalt');
          writeFileSync(local, body);
          await closeApp(target.name);
          const staged = `${APP_DIR}/cobalt.new`;
          push(target, sshKey, local, staged);
          remote(
            target,
            sshKey,
            `chmod 755 ${shq(staged)} && mv -f ${shq(staged)} ${shq(`${APP_DIR}/cobalt`)}`
          );
        }
        await closeApp(target.name);
        for (const [name, body] of [
          ['adblockPreload.js', scripts.preload],
          ['adblockMain.js', scripts.main]
        ] as const) {
          const local = join(scratch.dir, name);
          writeFileSync(local, body);
          // The shipped files belong to root (644), but the folder is group-writable: write beside it and rename over it.
          const staged = `${SCRIPT_DIR}/${name}.new`;
          push(target, sshKey, local, staged);
          remote(
            target,
            sshKey,
            `mv -f ${shq(staged)} ${shq(`${SCRIPT_DIR}/${name}`)}`
          );
        }
      } finally {
        scratch.cleanup();
        releaseKey();
      }
      console.log(`native: waiting ${RELAUNCH_GAP_MS / 1000}s before launch`);
      await sleep(RELAUNCH_GAP_MS);
      ares('ares-launch', ['-d', target.name, APP_ID], true);
      return;
    }
    default:
      throw new Error(
        'usage: node tools/native/native.ts <package|clean|setup|update|deploy> [options]'
      );
  }
}

main().catch((error: unknown) => {
  console.error(`native: ${(error as Error).message}`);
  process.exit(1);
});
