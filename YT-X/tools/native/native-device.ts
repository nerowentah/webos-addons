// The in-place platform-string patch applied to the stock Cobalt binary: pure
// buffer work, split from native.ts so a test can run it without the CLI.

import { patchBytes, patchCString } from './native-ipk.ts';

export interface DeviceStrings {
  /** Fits in 9 characters (the stock "ModelName"); QNED/OLED in it drives Panel Care Mode's Auto. */
  model: string;
  /** Fits in 15 characters (the stock "FirmwareVersion"). */
  firmware: string;
  /** The four-digit model year (the stock "2022"). */
  year: string;
}

/**
 * The platform tokens a Cobalt UA carries on an LG TV. The native build patches
 * them into the stock binary (deviceStringPatches) and the Cobalt-UA web build
 * writes them into its UA template (tools/build/app-ua.ts COBALT_UA), so both
 * builds identify the same way.
 */
export const NATIVE_UA_TOKENS = {
  /** The OS slot (stock "X11; Linux x86_64"). */
  os: 'Web0S; Linux',
  /** The network-operator slot leading the device tail (stock "SystemIntegratorName"). */
  operator: 'SmartTV',
  /** The chipset slot (stock "ChipsetModelNumber"). */
  chipset: 'O18',
  /** The brand (stock "BrandName"). */
  brand: 'LG'
} as const;

/** Defaults baked into the stock binary and what they should read instead on a webOS TV. */
export function deviceStringPatches(
  strings: DeviceStrings
): ReadonlyArray<readonly [string, string]> {
  return [
    ['DESKTOP', 'TV'],
    // The network-operator slot leads the device tail ("<operator>_TV_..."); "SmartTV" there puts the token Google's parser files LG sets under without touching the OS or model fields, which the Security page needs to name the device ("Web0S; SmartTV" in the OS slot lost the model name on the TV).
    ['SystemIntegratorName', NATIVE_UA_TOKENS.operator],
    ['X11; Linux x86_64', NATIVE_UA_TOKENS.os],
    ['ChipsetModelNumber', NATIVE_UA_TOKENS.chipset],
    ['BrandName', NATIVE_UA_TOKENS.brand],
    ['ModelName', strings.model],
    ['FirmwareVersion', strings.firmware]
  ];
}

/**
 * The full model in the binary's 9-character `ModelName` slot: the size digits
 * and the region suffix do not fit, but the family and panel code do, which is
 * what the UA tail and Panel Care Mode's Auto need. "65QNED86ASA.ATSFLJD" ->
 * "QNED86ASA".
 */
export function elfModelName(fullModel: string, fallback = 'webOS TV'): string {
  const base = fullModel.split('.')[0] ?? fullModel;
  return base.replace(/^\d+/, '').slice(0, 9) || fallback;
}

export function patchDeviceStrings(
  binary: Buffer,
  strings: DeviceStrings
): Buffer {
  if (!/^\d{4}$/.test(strings.year)) {
    throw new Error(`--year must be four digits, got ${strings.year}`);
  }
  // The year sits right before the network-operator default, with a non-NUL byte in front, so it is pinned by what follows it.
  const dated = patchBytes(
    binary,
    Buffer.from('2022\0SystemIntegratorName\0', 'latin1'),
    Buffer.from(`${strings.year}\0SystemIntegratorName\0`, 'latin1')
  );
  return deviceStringPatches(strings).reduce(
    (current, [from, to]) => patchCString(current, from, to),
    dated
  );
}

/**
 * RF1705 runtime versions the injection and the string patches were verified
 * against (2.0.6 = Cobalt 23.lts.6, Starboard 13, the legacy engine). YT-X ships
 * no Cobalt of its own: a newer engine (Cobalt 27 LTS, Starboard 18) would have to
 * arrive through a new RF1705 runtime, and has to be re-verified before it is listed.
 */
export const TESTED_RUNTIMES: readonly string[] = ['2.0.6'];

/** A warning for a runtime the tooling was not verified against; undefined when it is listed. */
export function untestedRuntimeNote(
  version: string | undefined
): string | undefined {
  if (version !== undefined && TESTED_RUNTIMES.includes(version)) {
    return undefined;
  }
  return `runtime ${version ?? 'of unknown version'} is not one of the tested versions (${TESTED_RUNTIMES.join(', ')}): the injection points and the device-string patches are only verified on those`;
}
