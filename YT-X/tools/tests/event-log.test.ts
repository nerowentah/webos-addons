// The persistent log (src/core/diag.ts, localStorage `ytx-log`) and the
// lifecycle entries that feed it (src/core/lifecycle-log.ts).

import test from 'node:test';
import assert from 'node:assert/strict';

import { loadSrc } from '../lib/load-src.ts';

interface LogEntry {
  t: number;
  s: number;
  k: string;
  m: string;
}

interface DiagModule {
  logEvent(kind: string, text: string): void;
  flushLog(): void;
  scrubText(text: string): string;
  pushError(entry: string): void;
  recordFailure(where: string, error: unknown): void;
}

interface LifecycleModule {
  shortUserAgent(userAgent: string): string;
  pagePath(loc: { pathname: string; hash: string }): string;
  paramNames(detail: unknown): string;
  specsLine(specs: unknown): string | undefined;
  installErrorTrap(intoErrorLog: boolean): void;
}

interface ModuleLoader {
  moduleSummary(status: Record<string, string>): string;
}

type Host = Record<string, unknown>;
const host = globalThis as unknown as Host;

/** A fake localStorage and a fresh log state; returns the saved values. */
function freshPage(
  stored: Record<string, string> = {}
): Record<string, string> {
  const saved = { ...stored };
  host['localStorage'] = {
    getItem: (k: string) => saved[k] ?? null,
    setItem: (k: string, v: string) => {
      saved[k] = v;
    },
    removeItem: (k: string) => {
      delete saved[k];
    }
  };
  for (const key of [
    '__ytxLogState',
    '__ytxLog',
    '__ytxErrs',
    '__ytxFails',
    '__ytxHooks'
  ]) {
    delete host[key];
  }
  return saved;
}

const diag = await loadSrc<DiagModule>('core/diag.ts');
const saved = (store: Record<string, string>): LogEntry[] =>
  JSON.parse(store['ytx-log'] ?? '[]') as LogEntry[];

test('entries are scrubbed, capped and saved under a launch number', () => {
  const store = freshPage({
    'ytx-log-seq': '4',
    'ytx-log': JSON.stringify([{ t: 1, s: 4, k: 'launch', m: 'old' }])
  });
  diag.logEvent('exit', 'back #/watch?v=dQw4w9WgXcQ&t=10');
  diag.logEvent('err', 'x'.repeat(1000));
  diag.flushLog();
  const entries = saved(store);
  assert.equal(store['ytx-log-seq'], '5');
  assert.deepEqual(
    entries.map((e) => [e.s, e.k]),
    [
      [4, 'launch'],
      [5, 'exit'],
      [5, 'err']
    ]
  );
  assert.equal(entries[1]?.m, 'back #/watch?…');
  assert.equal(entries[2]?.m.length, 300);
});

test('the log keeps the newest entries within both caps', () => {
  const store = freshPage();
  for (let i = 0; i < 400; i++) diag.logEvent('vis', `${i} ${'y'.repeat(150)}`);
  diag.flushLog();
  const entries = saved(store);
  assert.ok(entries.length < 300, `${entries.length} entries`);
  assert.ok((store['ytx-log'] ?? '').length <= 48_000);
  assert.match(entries.at(-1)?.m ?? '', /^399 /);
});

test('a storage refusal keeps the window copy', () => {
  freshPage();
  host['localStorage'] = {
    getItem: () => null,
    setItem: () => {
      throw new Error('quota');
    },
    removeItem: () => {}
  };
  diag.logEvent('launch', 'x');
  diag.flushLog();
  assert.equal((host['__ytxLog'] as LogEntry[]).length, 1);
});

test('scrubText removes query values and video ids', () => {
  assert.equal(
    diag.scrubText('https://www.youtube.com/tv?launch=voice&vq=cats#/'),
    'https://www.youtube.com/tv?…#/'
  );
  assert.equal(diag.scrubText('a /shorts/dQw4w9WgXcQ b'), 'a /shorts/… b');
  assert.equal(diag.scrubText('{"videoId":"dQw4w9WgXcQ"}'), '{"videoId":"…"}');
  assert.equal(diag.scrubText('x;list=abc y'), 'x;list=… y');
  assert.equal(diag.scrubText('plain message'), 'plain message');
});

test('errors reach both logs; swallowed failures reach ytx-log 20 times a launch', () => {
  const store = freshPage();
  diag.pushError('M a boom');
  for (let i = 0; i < 30; i++) diag.recordFailure('f', new Error(`e${i}`));
  diag.flushLog();
  assert.deepEqual(JSON.parse(store['ytx-err'] ?? '[]'), ['M a boom']);
  const kinds = saved(store).map((e) => e.k);
  assert.equal(kinds.filter((k) => k === 'err').length, 1);
  assert.equal(kinds.filter((k) => k === 'fail').length, 20);
});

test('lifecycle helpers never keep query values', async () => {
  const life = await loadSrc<LifecycleModule>('core/lifecycle-log.ts');
  assert.equal(
    life.pagePath({ pathname: '/tv', hash: '#/watch?v=dQw4w9WgXcQ' }),
    '/tv#/watch'
  );
  assert.equal(
    life.paramNames({ contentTarget: 'v=x', query: 'q' }),
    'contentTarget,query'
  );
  assert.equal(life.paramNames(undefined), 'undefined');
  assert.equal(
    life.shortUserAgent(
      'Mozilla/5.0 (Linux armeabi-v7a; Android 13) Cobalt/24.lts.13.1032728-gold v8/8.8.278.8-jit gles Starboard/14, LGE_TV_x/33.31.75 (LG, 65QNED, WIRED)'
    ),
    'Cobalt/24.lts.13.1032728-gold v8/8.8.278.8-jit Starboard/14'
  );
  assert.equal(
    life.specsLine({ model: 'QNED86', panelOled: false, other: 1 }),
    'model=QNED86 panelOled=false'
  );
  assert.equal(life.specsLine(undefined), undefined);
});

test('the web trap logs to ytx-log only; the native trap also fills ytx-err', async () => {
  const life = await loadSrc<LifecycleModule>('core/lifecycle-log.ts');
  for (const native of [false, true]) {
    const store = freshPage();
    const listeners: Record<string, (event: unknown) => void> = {};
    host['window'] = {
      addEventListener: (type: string, fn: (event: unknown) => void) => {
        listeners[type] = fn;
      }
    };
    try {
      life.installErrorTrap(native);
      listeners['error']?.({
        message: 'boom',
        filename: 'base.js',
        lineno: 1,
        colno: 2
      });
      listeners['unhandledrejection']?.({ reason: new Error('nope') });
      diag.flushLog();
      assert.equal(saved(store).filter((e) => e.k === 'err').length, 2);
      assert.equal(
        (host['__ytxErrs'] as string[] | undefined)?.length ?? 0,
        native ? 2 : 0,
        native ? 'native' : 'web'
      );
    } finally {
      delete host['window'];
    }
  }
});

test('one module line sums up the run', async () => {
  const { moduleSummary } = await loadSrc<ModuleLoader>(
    'core/module-loader.ts'
  );
  assert.equal(
    moduleSummary({ a: 'ok', b: 'ok', c: 'skipped', d: 'error: boom' }),
    '2 ok, skipped: c, failed: d (boom)'
  );
  assert.equal(moduleSummary({ a: 'ok' }), '1 ok');
});
