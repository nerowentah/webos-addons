// The shared error log (src/core/diag.ts) every bundle reports into.

import test from 'node:test';
import assert from 'node:assert/strict';

import { loadSrc } from '../lib/load-src.ts';

interface DiagModule {
  pushError(entry: string): void;
  resetErrors(): void;
  describeErrorEvent(event: Record<string, unknown>): string;
  describeRejection(reason: unknown): string;
}

const diag = await loadSrc<DiagModule>('core/diag.ts');
const host = globalThis as { __ytxErrs?: string[]; localStorage?: unknown };

test('pushError appends, caps each entry and saves the first eight', () => {
  const saved: Record<string, string> = {};
  host.localStorage = {
    setItem: (k: string, v: string) => (saved[k] = v),
    removeItem: (k: string) => delete saved[k]
  };
  try {
    diag.resetErrors();
    for (let i = 0; i < 10; i++) diag.pushError(`M ${i}`);
    diag.pushError('x'.repeat(1000));
    assert.equal(host.__ytxErrs?.length, 11);
    assert.equal(host.__ytxErrs?.[10]?.length, 400);
    assert.deepEqual(JSON.parse(saved['ytx-err'] ?? '[]'), [
      'M 0',
      'M 1',
      'M 2',
      'M 3',
      'M 4',
      'M 5',
      'M 6',
      'M 7'
    ]);
    diag.resetErrors();
    assert.deepEqual(host.__ytxErrs, []);
    assert.equal(saved['ytx-err'], undefined);
  } finally {
    delete host.localStorage;
    delete host.__ytxErrs;
  }
});

test('without storage the log still fills', () => {
  diag.resetErrors();
  diag.pushError('E x');
  assert.deepEqual(host.__ytxErrs, ['E x']);
  delete host.__ytxErrs;
});

test('error lines keep where the error came from', () => {
  const line = diag.describeErrorEvent({
    message: 'boom',
    filename: 'https://www.youtube.com/s/x/base.js',
    lineno: 12,
    colno: 3,
    error: new Error('boom')
  });
  assert.match(
    line,
    /^E boom @https:\/\/www\.youtube\.com\/s\/x\/base\.js:12:3 Error: boom/
  );
  assert.match(diag.describeRejection(new Error('nope')), /^R Error: nope/);
  assert.equal(diag.describeRejection('plain'), 'R plain');
});
