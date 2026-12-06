// Launch-parameter handling. Only the last three functions touch window, and only
// when called, so the module loads under `node --test`.

/** Voice launch (Google Assistant / ThinQ): `intent` is e.g. PlayContent or SearchContent. */
export interface VoiceLaunchTarget {
  intent: string;
  intentParam: string;
}

/** A DIAL/cast query string, a same-origin YouTube URL, or a voice intent. */
export type ContentTarget = string | VoiceLaunchTarget;

/**
 * Parameters webOS launches (or relaunches) the app with. `target` is a custom alias for `contentTarget`, because launches with `contentTarget` do not respect the `handlesRelaunch` appinfo option.
 */
export interface LaunchParams {
  contentTarget?: ContentTarget;
  target?: ContentTarget;
  [key: string]: unknown;
}

// Also the bare-launch fallback, so a launch without a target keeps the env flags.
export const BASE_LAUNCH_URL =
  'https://www.youtube.com/tv?env_forceFullAnimation=1&env_enableWebSpeech=1&env_enableVoice=1#/';

const MAX_LAUNCH_PARAMS_LENGTH = 8192;
const MAX_TARGET_LENGTH = 2048;
const MAX_INTENT_LENGTH = 64;
const MAX_VOICE_QUERY_LENGTH = 512;

// Seen so far: PlayContent, SearchContent.
const URL_SCHEME_REGEX = /^[a-z][\d+.a-z-]*:/i;
const VOICE_INTENT_REGEX = /^([A-Za-z]+)Content$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Parses the platform-injected `window.launchParams` JSON; anything unusable yields `{}`. */
export function parseLaunchParams(raw: unknown): LaunchParams {
  if (typeof raw !== 'string' || raw.length > MAX_LAUNCH_PARAMS_LENGTH) {
    return {};
  }

  try {
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed) ? parsed : {};
  } catch {
    // Platform-launched params are not guaranteed to be valid JSON; ignore them.
    return {};
  }
}

/** The launch params' `contentTarget`, falling back to the custom `target`. */
export function contentTargetOf(params: unknown): unknown {
  if (!isRecord(params)) return undefined;
  return params['contentTarget'] ?? params['target'];
}

// Query strings are handled as text: legacy Cobalt's URL has no searchParams.
const BASE_ORIGIN = 'https://www.youtube.com';
const [BASE_PATH = '', BASE_QUERY = ''] = (
  BASE_LAUNCH_URL.split('#')[0] ?? ''
).split('?');

export type QueryPairs = Array<[name: string, value: string]>;

function formDecode(text: string): string {
  const spaced = text.replace(/\+/g, ' ');
  try {
    return decodeURIComponent(spaced);
  } catch {
    // Leave malformed escapes as they are, like URLSearchParams.
    return spaced.replace(/(?:%[\da-f]{2})+/gi, (run) => {
      try {
        return decodeURIComponent(run);
      } catch {
        return run;
      }
    });
  }
}

/** application/x-www-form-urlencoded, as URLSearchParams writes it. */
function formEncode(text: string): string {
  return encodeURIComponent(text)
    .replace(
      /[!'()~]/g,
      (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
    )
    .replace(/%20/g, '+');
}

/** `a=1&b=2` (no leading `?`) as name/value pairs, as URLSearchParams reads it. */
export function parseQuery(query: string): QueryPairs {
  const pairs: QueryPairs = [];
  for (const part of query.split('&')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    pairs.push(
      eq === -1
        ? [formDecode(part), '']
        : [formDecode(part.slice(0, eq)), formDecode(part.slice(eq + 1))]
    );
  }
  return pairs;
}

/** The inverse of parseQuery. */
export function buildQuery(pairs: QueryPairs): string {
  return pairs
    .map(([name, value]) => `${formEncode(name)}=${formEncode(value)}`)
    .join('&');
}

/** Sets `name` in place (first match, later duplicates dropped), else appends it. */
export function setQueryValue(
  pairs: QueryPairs,
  name: string,
  value: string
): void {
  const at = pairs.findIndex(([key]) => key === name);
  if (at === -1) {
    pairs.push([name, value]);
    return;
  }
  pairs[at] = [name, value];
  for (let i = pairs.length - 1; i > at; i--) {
    if (pairs[i]?.[0] === name) pairs.splice(i, 1);
  }
}

function launchUrl(pairs: QueryPairs): string {
  return `${BASE_PATH}?${buildQuery(pairs)}#/`;
}

function urlForQuery(query: string): string | null {
  // Out of app dial launch with second screen on home: { contentTarget: 'pairingCode=<UUID>&theme=cl&dialLaunch=watch' }
  const normalized = query.startsWith('v=v=') ? query.slice(2) : query;
  const extra = parseQuery(normalized);
  if (extra.length === 0) return null;
  return launchUrl([...parseQuery(BASE_QUERY), ...extra]);
}

function urlForVoice(target: Record<string, unknown>): string | null {
  const { intent, intentParam } = target;
  if (typeof intent !== 'string' || typeof intentParam !== 'string') {
    return null;
  }
  if (intent.length > MAX_INTENT_LENGTH) return null;

  const query = intentParam.slice(0, MAX_VOICE_QUERY_LENGTH);
  if (query.trim() === '') return null;

  // Ctrl+F tvhtml5LaunchUrlComponentChanged & REQUEST_ORIGIN_GOOGLE_ASSISTANT in base.js for info
  const voiceContentIntent =
    VOICE_INTENT_REGEX.exec(intent)?.[1]?.toLowerCase();

  const search = parseQuery(BASE_QUERY);
  setQueryValue(search, 'inApp', 'true');
  setQueryValue(search, 'vs', '9'); // Voice System is VOICE_SYSTEM_LG_THINKQ
  if (voiceContentIntent) setQueryValue(search, 'va', voiceContentIntent);

  // order is important
  search.push(['launch', 'voice']);
  if (voiceContentIntent === 'search') search.push(['launch', 'search']);

  setQueryValue(search, 'vq', query);
  return launchUrl(search);
}

/**
 * The YouTube URL a launch with `params` should open, or `null` when the params carry no usable content target (absent, empty, over-long, malformed, or a URL outside youtube.com).
 */
export function buildLaunchUrl(params: unknown): string | null {
  const contentTarget = contentTargetOf(params);

  if (typeof contentTarget === 'string') {
    if (
      contentTarget.length === 0 ||
      contentTarget.length > MAX_TARGET_LENGTH
    ) {
      return null;
    }

    // Protocol-relative URLs are never a query string.
    if (contentTarget.startsWith('//')) return null;

    // Anything with a scheme (javascript:, data:, mailto:, ...) is a URL and must stay on youtube.com; the rest is a query string.
    if (URL_SCHEME_REGEX.test(contentTarget)) {
      try {
        const direct = new URL(contentTarget);
        return direct.protocol === 'https:' && direct.origin === BASE_ORIGIN
          ? direct.toString()
          : null;
      } catch {
        return null;
      }
    }
    return urlForQuery(contentTarget);
  }

  if (isRecord(contentTarget)) return urlForVoice(contentTarget);

  return null;
}

/** The launch parameters webOS put on the page. */
export function extractLaunchParams(): LaunchParams {
  return parseLaunchParams(window.launchParams);
}

/** Initial launch: opens the content target, or plain YouTube when there is none. */
export function handleLaunch(params: unknown): void {
  window.location.replace(buildLaunchUrl(params) ?? BASE_LAUNCH_URL);
}

/** Relaunch of the running app: only navigates when the params carry a usable content target, so a bare relaunch does not reload the page. */
export function handleRelaunch(params: unknown): void {
  const url = buildLaunchUrl(params);
  if (url) window.location.replace(url);
}
