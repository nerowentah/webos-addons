/**
 * Pulls YT-X's logs from the running app into a folder:
 *
 *   npm run logs -- [-d <device>]              web builds, via ares-inspect
 *   npm run logs -- --native [--port 19222]    native, via the forwarded debug port
 *                   [--out <dir>] [--clear]
 *
 * Writes logs/<device>/<YYYYMMDD-HHMMSS>/ (or --out):
 *   log.txt         the persistent log (localStorage `ytx-log`, src/core/diag.ts),
 *                   one line per entry, a rule between launches
 *   log.jsonl       the same entries, raw
 *   state.json      the other stored keys, the live debug lists and diagnostics
 *   console.txt     console output and exceptions seen while connected
 *   screenshot.png  when the engine can take one
 * --clear empties `ytx-log` after a successful write, so the next pull holds
 * only new launches. The log on the TV is already scrubbed of query strings and
 * video IDs; the page path collected here is scrubbed the same way.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deviceArg, hasFlag, optionValue } from '../lib/args.ts';
import { appPath } from '../lib/paths.ts';
import {
  connect,
  connectToPort,
  diagnostics,
  HarnessError,
  NATIVE_DEBUG_PORT,
  runCli,
  type Session
} from './inspect.ts';

export interface LogEntry {
  t: number;
  s: number;
  k: string;
  m: string;
}

/** Everything read from the page in one evaluation. */
const COLLECT = `(() => {
  const read = (key) => { try { return localStorage.getItem(key); } catch (e) { return null; } };
  const w = window;
  return JSON.stringify({
    stored: {
      'ytx-log': read('ytx-log'),
      'ytx-log-seq': read('ytx-log-seq'),
      'ytx-err': read('ytx-err'),
      'ytx-modules': read('ytx-modules'),
      'ytx-preload-probe': read('ytx-preload-probe'),
      'ytx-skip': read('ytx-skip')
    },
    live: {
      native: w.__ytxNative === true,
      errs: w.__ytxErrs, fails: w.__ytxFails, modules: w.__ytxModules,
      exit: w.__ytxExit, leave: w.__ytxLeave, lounge: w.__ytxLounge,
      specs: w.__ytxSpecs
    },
    userAgent: navigator.userAgent,
    path: location.pathname + (location.hash.split('?')[0] || '')
  });
})()`;

const CLEAR =
  '(() => { try { localStorage.removeItem("ytx-log"); localStorage.removeItem("ytx-log-seq"); if (window.__ytxLogState) window.__ytxLogState.entries.length = 0; return true; } catch (e) { return false; } })()';

/** Parses the stored log; anything malformed yields no entries rather than a failed pull. */
export function parseLog(raw: string | null): LogEntry[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter(
          (e): e is LogEntry =>
            e !== null &&
            typeof e === 'object' &&
            typeof (e as LogEntry).t === 'number'
        )
      : [];
  } catch {
    return [];
  }
}

/** `log.txt`: one line per entry, with a rule where a new launch starts. */
export function formatLog(entries: readonly LogEntry[]): string {
  const lines: string[] = [];
  let session: number | undefined;
  for (const entry of entries) {
    if (entry.s !== session) {
      if (session !== undefined) lines.push('');
      lines.push(`---- launch #${entry.s} ----`);
      session = entry.s;
    }
    lines.push(
      `${new Date(entry.t).toISOString()}  ${entry.k.padEnd(8)}  ${entry.m}`
    );
  }
  return lines.length > 0 ? `${lines.join('\n')}\n` : '(the log is empty)\n';
}

/** `YYYYMMDD-HHMMSS` in local time. */
export function stamp(date: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
}

/** A device name safe as one folder name. */
export function folderName(name: string): string {
  return name.replace(/[^\w-]/g, '_').slice(0, 40) || 'device';
}

async function screenshot(session: Session, file: string): Promise<string> {
  try {
    const { data } = (await session.send('Page.captureScreenshot', {
      format: 'png'
    })) as { data: string };
    writeFileSync(file, Buffer.from(data, 'base64'));
    return 'screenshot.png';
  } catch {
    return 'no screenshot (the engine refused)';
  }
}

if (import.meta.main) {
  runCli(async () => {
    const argv = process.argv.slice(2);
    const native = hasFlag(argv, '--native');
    const device = deviceArg(argv);
    const session = native
      ? await connectToPort(
          Number(optionValue(argv, ['--port']) ?? NATIVE_DEBUG_PORT)
        )
      : await connect({ device });
    try {
      const raw = await session.evaluate(COLLECT);
      if (typeof raw !== 'string') {
        throw new HarnessError('the page returned no log data');
      }
      const data = JSON.parse(raw) as {
        stored: Record<string, string | null>;
        [key: string]: unknown;
      };
      const entries = parseLog(data.stored['ytx-log'] ?? null);

      const dir =
        optionValue(argv, ['--out']) ??
        appPath(
          'logs',
          folderName(native ? 'native' : (device ?? 'default')),
          stamp(new Date())
        );
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'log.txt'), formatLog(entries));
      writeFileSync(
        join(dir, 'log.jsonl'),
        entries.map((e) => JSON.stringify(e)).join('\n') +
          (entries.length > 0 ? '\n' : '')
      );
      let state: unknown;
      try {
        state = await diagnostics(session);
      } catch (error) {
        state = { error: (error as Error).message };
      }
      writeFileSync(
        join(dir, 'state.json'),
        `${JSON.stringify({ ...data, diagnostics: state }, null, 2)}\n`
      );
      const shot = await screenshot(session, join(dir, 'screenshot.png'));
      writeFileSync(join(dir, 'console.txt'), `${session.log.join('\n')}\n`);

      if (hasFlag(argv, '--clear')) {
        const cleared = await session.evaluate(CLEAR);
        console.log(
          cleared === true ? 'cleared ytx-log' : 'could not clear ytx-log'
        );
      }
      console.log(`logs: ${entries.length} entries, ${shot}\nwrote ${dir}`);
    } finally {
      session.close();
    }
  });
}
