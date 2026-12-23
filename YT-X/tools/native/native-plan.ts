// Pure decisions and helpers for tools/native/native.ts, split out so
// `node --test` can cover them without a TV.

/** What the TV reported about the installed app. */
export interface InstalledState {
  /** The native package (with the injected scripts) is installed. */
  native: boolean;
  /** Its appinfo has YT-X's exit lifecycle. */
  lifecyclePatched: boolean;
  /** Its binary reports real platform strings instead of the stock placeholders. */
  stringsPatched: boolean;
}

export interface DeployDecision {
  action: 'setup' | 'update';
  reason: string;
}

/**
 * `deploy` keeps the stored session (`update`) unless only a reinstall
 * (`setup`) can bring the TV up to date. `wantStrings` is false under
 * `--no-device-strings`: then unpatched strings are what was asked for, and
 * reinstalling for them would sign the app out on every deploy.
 */
export function chooseDeployAction(
  state: InstalledState,
  wantStrings: boolean
): DeployDecision {
  if (!state.native) {
    return {
      action: 'setup',
      reason: 'the native app is not installed; running a full setup'
    };
  }
  if (!state.lifecyclePatched) {
    return {
      action: 'setup',
      reason:
        'the installed appinfo lacks the exit lifecycle; running a full setup (this signs the app out)'
    };
  }
  if (wantStrings && !state.stringsPatched) {
    return {
      action: 'setup',
      reason:
        'the installed binary still reports the stock platform strings; running a full setup (this signs the app out)'
    };
  }
  return {
    action: 'update',
    reason: 'the native app is installed; updating its scripts'
  };
}

/** The registered device called exactly `name`, as ares matches it; never another TV. */
export function findDevice<T extends { name: string }>(
  devices: readonly T[],
  name: string
): T {
  const found = devices.find((device) => device.name === name);
  if (found) return found;
  const known = devices.map((device) => device.name).join(', ') || 'none';
  throw new Error(`no ares device named ${name} (registered: ${known})`);
}

/** Quotes `value` as one POSIX shell word. */
export function shq(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

/** Whether a built appinfo.json's UA is the Cobalt one (`--env ua=cobalt`). */
export function isCobaltBuildAppInfo(source: string): boolean {
  try {
    const info = JSON.parse(source) as {
      vendorExtension?: { userAgent?: unknown };
    };
    const ua = info.vendorExtension?.userAgent;
    return typeof ua === 'string' && /\bCobalt\//.test(ua);
  } catch {
    return false;
  }
}
