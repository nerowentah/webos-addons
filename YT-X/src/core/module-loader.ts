// Starts the feature modules of one build (modules.ts) one by one, for every
// build, so a module that throws (a missing API on Cobalt, an unexpected page
// object) costs only its own feature instead of every module after it.
//
// Each result is kept in `window.__ytxModules` (and localStorage `ytx-modules`)
// for the debug port; a failure also lands in the error log (core/diag.ts).
// Debugging: `localStorage['ytx-skip']` holds module names (comma-separated, as
// in modules.ts) to leave out, so a misbehaving module can be found by
// bisecting from the debug port without rebuilding. Empty by default.

import { logEvent, pushError, storageGet, storageSet } from './diag';
import { handleRelaunch } from './launch-url';
import type { ModuleEntry } from '../modules';

interface ModuleHost {
  __ytxModules?: Record<string, string>;
}

let saveQueued = false;

/** Saves the statuses once per tick, not once per module; window.__ytxModules always has them. */
function saveStatus(status: Record<string, string>): void {
  if (saveQueued) return;
  saveQueued = true;
  setTimeout(() => {
    saveQueued = false;
    storageSet('ytx-modules', JSON.stringify(status));
  }, 0);
}

function skippedModules(): string[] {
  return (storageGet('ytx-skip') ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
}

/** One log line for the whole run: "21 ok, skipped: a, failed: b (msg)". */
export function moduleSummary(status: Record<string, string>): string {
  const names = Object.keys(status);
  const ok = names.filter((name) => status[name] === 'ok').length;
  const skipped = names.filter((name) => status[name] === 'skipped');
  const failed = names
    .filter((name) => status[name]?.startsWith('error'))
    .map((name) => `${name} (${(status[name] ?? '').slice(7)})`);
  return [
    `${ok} ok`,
    skipped.length > 0 ? `skipped: ${skipped.join(', ')}` : '',
    failed.length > 0 ? `failed: ${failed.join(', ')}` : ''
  ]
    .filter(Boolean)
    .join(', ');
}

/**
 * Started in order but not awaited one by one: a module that waits for a
 * YouTube object (top-level await) must not hold the ones after it.
 */
export function loadModules(modules: readonly ModuleEntry[]): void {
  const host = window as unknown as ModuleHost;
  const status = (host.__ytxModules ??= {});
  const skipped = skippedModules();
  let pending = 0;
  const settled = (): void => {
    pending--;
    saveStatus(status);
    if (pending === 0) logEvent('module', moduleSummary(status));
  };
  for (const { name, load } of modules) {
    if (skipped.includes(name)) {
      status[name] = 'skipped';
      continue;
    }
    status[name] = 'loading';
    pending++;
    load().then(
      () => {
        status[name] = 'ok';
        settled();
      },
      (error: unknown) => {
        const text = error instanceof Error ? error.message : String(error);
        status[name] = `error: ${text}`.slice(0, 160);
        pushError(`M ${name} ${text}`.slice(0, 300));
        settled();
      }
    );
  }
}

/** A relaunch (home screen, deep link, cast) while the app runs: route it like a launch. */
export function listenForRelaunch(): void {
  document.addEventListener(
    'webOSRelaunch',
    (evt) => {
      handleRelaunch(evt.detail);
    },
    true
  );
}
