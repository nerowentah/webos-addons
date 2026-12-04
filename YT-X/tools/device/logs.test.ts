import test from 'node:test';
import assert from 'node:assert/strict';
import { folderName, formatLog, parseLog, stamp } from './logs.ts';

test('the log is split into launches, one line per entry', () => {
  const text = formatLog([
    { t: Date.UTC(2026, 0, 2, 3, 4, 5), s: 1, k: 'launch', m: 'webos v1' },
    { t: Date.UTC(2026, 0, 2, 3, 4, 6), s: 1, k: 'exit', m: 'back #/' },
    { t: Date.UTC(2026, 0, 2, 4, 0, 0), s: 2, k: 'launch', m: 'webos v1' }
  ]);
  assert.equal(
    text,
    [
      '---- launch #1 ----',
      '2026-01-02T03:04:05.000Z  launch    webos v1',
      '2026-01-02T03:04:06.000Z  exit      back #/',
      '',
      '---- launch #2 ----',
      '2026-01-02T04:00:00.000Z  launch    webos v1',
      ''
    ].join('\n')
  );
  assert.equal(formatLog([]), '(the log is empty)\n');
});

test('a missing or malformed stored log yields no entries', () => {
  assert.deepEqual(parseLog(null), []);
  assert.deepEqual(parseLog('{oops'), []);
  assert.deepEqual(parseLog('{"a":1}'), []);
  assert.deepEqual(parseLog('[null,{"t":1,"s":1,"k":"vis","m":"hidden"}]'), [
    { t: 1, s: 1, k: 'vis', m: 'hidden' }
  ]);
});

test('folder names are safe and sortable', () => {
  assert.equal(stamp(new Date(2026, 11, 5, 9, 8, 7)), '20261205-090807');
  assert.equal(folderName('tv'), 'tv');
  assert.equal(folderName('../x y'), '___x_y');
  assert.equal(folderName(''), 'device');
});
