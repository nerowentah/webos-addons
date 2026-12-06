// The app directory (YT-X/), resolved from this file rather than the cwd, so
// every tool works whether it is run from YT-X/ or from the repository root.

import { isAbsolute, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const APP_DIR = fileURLToPath(new URL('../..', import.meta.url));

/** A path under the app directory, e.g. `appPath('dist', 'appinfo.json')`. */
export const appPath = (...parts: string[]): string => join(APP_DIR, ...parts);

/**
 * `requested` resolved inside the cwd, or an error naming `tool`: an output
 * path a caller supplies must not write outside the working tree.
 */
export function insideCwd(tool: string, requested: string): string {
  if (isAbsolute(requested)) {
    throw new Error(`${tool}: ${requested} must be a relative path`);
  }
  const root = resolve(process.cwd());
  const file = resolve(root, requested);
  if (!file.startsWith(`${root}${sep}`)) {
    throw new Error(`${tool}: ${requested} must stay within ${root}`);
  }
  return file;
}
