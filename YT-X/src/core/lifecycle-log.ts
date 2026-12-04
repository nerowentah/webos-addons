// Lifecycle entries for the persistent log (core/diag.ts, localStorage
// `ytx-log`): launch, the detected TV, visibility, relaunches, plus a trap for
// script errors. Started once per page by the first YT-X code to run: the web
// bundle (userScript.ts) or the native preload (native/preload-probe.ts).
import { claimHook } from './hook-once';
import {
  describeErrorEvent,
  describeRejection,
  flushLog,
  logEvent,
  pushError
} from './diag';
import { isCobaltUa, isNativeBuild } from '../platform/is-native';

export type BuildKind = 'native' | 'cobalt' | 'webos';

export function buildKind(): BuildKind {
  if (isNativeBuild()) return 'native';
  return isCobaltUa() ? 'cobalt' : 'webos';
}

/** The engine tokens of a user agent ("Cobalt/24.lts.13 Starboard/14 ..."), without the device fields. */
export function shortUserAgent(userAgent: string): string {
  const tokens = userAgent.match(
    /\b(?:Cobalt|Chrome|Starboard|Web0S|WebAppManager|v8)\/[\w.-]+/g
  );
  return tokens ? tokens.join(' ') : userAgent.slice(0, 80);
}

/** The page's path and hash route, never its query. */
export function pagePath(
  loc: { pathname: string; hash: string } = location
): string {
  return `${loc.pathname}${loc.hash.split('?')[0] ?? ''}`;
}

/** The launch parameter names of a relaunch, never their values. */
export function paramNames(detail: unknown): string {
  return detail !== null && typeof detail === 'object'
    ? Object.keys(detail).sort().join(',')
    : typeof detail;
}

const SPEC_FIELDS = [
  'model',
  'firmware',
  'internalVersion',
  'panelClass',
  'panelOled',
  'graphicsHeight',
  'playbackHeight',
  'lunaAvailable'
] as const;

/** One line from window.__ytxSpecs (platform/tv-specs.ts). */
export function specsLine(specs: unknown): string | undefined {
  if (specs === null || typeof specs !== 'object') return undefined;
  const record = specs as Record<string, unknown>;
  return SPEC_FIELDS.filter((key) => record[key] !== undefined)
    .map((key) => `${key}=${String(record[key])}`)
    .join(' ');
}

/**
 * Traps uncaught errors and rejections. `intoErrorLog` (native) also puts them
 * in the error log `ytx-err`, as the preload always did. The web builds log
 * them to `ytx-log` only: there the trap also sees YouTube's own errors, and
 * verify-ytx reads an empty `ytx-err` as a healthy launch.
 */
export function installErrorTrap(intoErrorLog: boolean): void {
  const record = (line: string): void => {
    if (intoErrorLog) pushError(line);
    else logEvent('err', line);
  };
  window.addEventListener(
    'error',
    (event) => {
      record(describeErrorEvent(event));
    },
    true
  );
  window.addEventListener('unhandledrejection', (event) => {
    record(describeRejection(event.reason));
  });
}

function logSpecs(): void {
  const line = specsLine((window as { __ytxSpecs?: unknown }).__ytxSpecs);
  if (line) logEvent('specs', line);
}

/** Starts the lifecycle entries once per page; the native build's second bundle finds them started. */
export function startLifecycleLog(): void {
  if (!claimHook('lifecycle-log')) return;
  const kind = buildKind();
  logEvent(
    'launch',
    [
      kind,
      `v${__YTX_VERSION__}`,
      __YTX_GITSHA__,
      pagePath(),
      shortUserAgent(navigator.userAgent)
    ]
      .filter(Boolean)
      .join(' ')
  );
  installErrorTrap(kind === 'native');

  // tv-specs.ts fills __ytxSpecs once the feature modules run.
  if (document.readyState === 'complete') setTimeout(logSpecs, 0);
  else window.addEventListener('load', logSpecs, { once: true });

  document.addEventListener('visibilitychange', () => {
    logEvent('vis', document.visibilityState);
    if (document.visibilityState === 'hidden') flushLog();
  });
  window.addEventListener('pagehide', flushLog);
  document.addEventListener(
    'webOSRelaunch',
    (evt) => {
      logEvent('relaunch', paramNames(evt.detail));
    },
    true
  );
}
