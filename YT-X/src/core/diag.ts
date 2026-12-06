// Diagnostics for the debug port, kept apart on purpose:
// - `window.__ytxFails` (recordFailure): failures YT-X swallowed by design (a
//   response filter must never break YouTube's own JSON.parse). Memory only.
// - `window.__ytxErrs` (pushError), saved to localStorage `ytx-err`: uncaught
//   script errors and modules that failed to start. Empty means a healthy
//   launch, which is what tools/device/verify-ytx.ts checks.
// - `window.__ytxLog`, saved to localStorage `ytx-log` (logEvent): errors,
//   swallowed failures and lifecycle events across launches, so they can be
//   read after a restart (`npm run logs`, tools/device/logs.ts). Scrubbed of
//   query strings and video IDs.
// Plus the storage and ring-buffer helpers the debug lists share.
const MAX_FAILS = 40;

/** localStorage read; null when storage is unavailable (private mode, quota, a page without it). */
export function storageGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** localStorage write; false when storage refused it. */
export function storageSet(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function storageRemove(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // Nothing to clear.
  }
}

/** Appends `entry` to the debug list `window[name]`, keeping the last `cap`. */
export function pushRing<T>(name: string, entry: T, cap: number): void {
  const host = globalThis as unknown as Record<string, T[] | undefined>;
  const list = (host[name] ??= []);
  list.push(entry);
  if (list.length > cap) list.splice(0, list.length - cap);
}

/** Remembers a swallowed failure with where it happened; the first `MAX_FAILS` only. */
export function recordFailure(where: string, error: unknown): void {
  const holder = globalThis as typeof globalThis & { __ytxFails?: string[] };
  const log = (holder.__ytxFails ??= []);
  if (log.length >= MAX_FAILS) return;
  const text =
    error instanceof Error
      ? `${error.message} ${(error.stack ?? '').slice(0, 200)}`
      : String(error);
  log.push(`${where}: ${text}`.slice(0, 300));
  const state = logState();
  if (state.fails < MAX_LOGGED_FAILS) {
    state.fails++;
    logEvent('fail', `${where}: ${text}`);
  }
}

/*
 * The persistent log. Its state lives on the window, not in this module: the
 * native build loads two bundles, each with its own copy of this file, and both
 * must append to one list under one session number.
 */
const LOG_KEY = 'ytx-log';
const LOG_SEQ_KEY = 'ytx-log-seq';
const MAX_LOG_ENTRIES = 300;
/** Upper bound on the saved JSON, well inside every engine's storage quota. */
const MAX_LOG_CHARS = 48_000;
const MAX_LOG_TEXT = 300;
/** Swallowed failures logged per session; a filter failing on every response must not flood the log. */
const MAX_LOGGED_FAILS = 20;
const LOG_SAVE_DELAY_MS = 1000;

export type LogKind =
  | 'launch'
  | 'specs'
  | 'err'
  | 'fail'
  | 'module'
  | 'relaunch'
  | 'vis'
  | 'exit'
  | 'leave';

export interface LogEntry {
  /** Epoch milliseconds. */
  t: number;
  /** Launch number (ytx-log-seq). */
  s: number;
  k: LogKind;
  m: string;
}

interface LogState {
  entries: LogEntry[];
  session: number;
  fails: number;
  saveQueued: boolean;
}

/*
 * The engine's own JSON.parse, taken before YT-X's hook (youtube/hooks/json-parse.ts)
 * replaces it: the saved log must not go through the response filters, and a
 * filter failure logged while the log loads must not recurse into loading it.
 * Every bundle imports this file before it installs the hook.
 */
const parseJson = JSON.parse.bind(JSON);

function readStoredLog(): LogEntry[] {
  const raw = storageGet(LOG_KEY);
  if (raw === null) return [];
  try {
    const parsed: unknown = parseJson(raw);
    return Array.isArray(parsed) ? (parsed as LogEntry[]) : [];
  } catch {
    return [];
  }
}

/** This page's log state; the first call on a page loads the saved log and starts a session. */
function logState(): LogState {
  const host = globalThis as {
    __ytxLogState?: LogState;
    __ytxLog?: LogEntry[];
  };
  if (host.__ytxLogState) return host.__ytxLogState;
  const session = (Number(storageGet(LOG_SEQ_KEY)) || 0) + 1;
  storageSet(LOG_SEQ_KEY, String(session));
  // Published before the saved entries are read, so nothing can start a second session.
  const state: LogState = { entries: [], session, fails: 0, saveQueued: false };
  host.__ytxLogState = state;
  // The same array, for the debug port.
  host.__ytxLog = state.entries;
  state.entries.unshift(...readStoredLog());
  return state;
}

/**
 * Removes what could identify what was watched: query strings and their
 * values, and video IDs in paths or JSON.
 */
export function scrubText(text: string): string {
  return text
    .replace(/(videoId["']?\s*[:=]\s*["']?)[\w-]{11}/gi, '$1…')
    .replace(/(\/(?:watch|shorts|embed|live)\/)[\w-]{11}/g, '$1…')
    .replace(/\?[^\s#"'`)]*/g, '?…')
    .replace(/([&;]\w+=)[^\s&#"'`)]*/g, '$1…');
}

/** Keeps the newest entries that fit both caps. */
function trimLog(entries: LogEntry[]): void {
  if (entries.length > MAX_LOG_ENTRIES) {
    entries.splice(0, entries.length - MAX_LOG_ENTRIES);
  }
  let size = JSON.stringify(entries).length;
  while (size > MAX_LOG_CHARS && entries.length > 1) {
    const dropped = entries.shift();
    size -= JSON.stringify(dropped).length + 1;
  }
}

/** Writes the log now (before an exit, when the page is hidden). */
export function flushLog(): void {
  const state = logState();
  state.saveQueued = false;
  trimLog(state.entries);
  // window.__ytxLog keeps the entries if storage refuses.
  storageSet(LOG_KEY, JSON.stringify(state.entries));
}

/** Appends one scrubbed entry to the persistent log; saved within a second. */
export function logEvent(kind: LogKind, text: string): void {
  try {
    const state = logState();
    state.entries.push({
      t: Date.now(),
      s: state.session,
      k: kind,
      m: scrubText(text).slice(0, MAX_LOG_TEXT)
    });
    if (state.saveQueued) return;
    state.saveQueued = true;
    setTimeout(() => {
      if (state.saveQueued) flushLog();
    }, LOG_SAVE_DELAY_MS);
  } catch {
    // Logging must never break what it records.
  }
}

/*
 * Script errors and module failures, kept in `window.__ytxErrs` and saved to
 * localStorage `ytx-err` (first 8) so the debug port and tools/device/verify-ytx.ts
 * can read them after a restart. The native preload resets the log
 * (native/preload-probe.ts); every bundle appends through pushError().
 */
const ERROR_STORAGE_KEY = 'ytx-err';
const MAX_SAVED_ERRORS = 8;

interface ErrorHost {
  __ytxErrs?: string[];
}

const errorHost = (): ErrorHost => globalThis as ErrorHost;

/** Writes the first saved errors to localStorage; storage may be unavailable. */
export function saveErrors(): void {
  const errors = errorHost().__ytxErrs;
  // window.__ytxErrs keeps them if storage refuses.
  if (errors) {
    storageSet(
      ERROR_STORAGE_KEY,
      JSON.stringify(errors.slice(0, MAX_SAVED_ERRORS))
    );
  }
}

/** Appends one entry ("E ...", "R ...", "M ...", "T ...") and saves. */
export function pushError(entry: string): void {
  (errorHost().__ytxErrs ??= []).push(entry.slice(0, 400));
  saveErrors();
  logEvent('err', entry);
}

/** Starts a fresh log for this page load. */
export function resetErrors(): void {
  errorHost().__ytxErrs = [];
  storageRemove(ERROR_STORAGE_KEY);
}

/** The log line for a window `error` event: message, source tail, position, stack head. */
export function describeErrorEvent(event: {
  message?: unknown;
  filename?: unknown;
  lineno?: unknown;
  colno?: unknown;
  error?: unknown;
}): string {
  const stack = event.error instanceof Error ? (event.error.stack ?? '') : '';
  const file = typeof event.filename === 'string' ? event.filename : '';
  return `E ${String(event.message)} @${file.slice(-80)}:${String(event.lineno)}:${String(event.colno)} ${stack.slice(0, 300)}`;
}

/** The log line for an `unhandledrejection` reason. */
export function describeRejection(reason: unknown): string {
  return `R ${reason instanceof Error ? (reason.stack ?? reason.message) : String(reason)}`;
}
