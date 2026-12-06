// Tests for the TV identity allowlists (tools/native/identity-values.ts).

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  checkIdentity,
  identityOrUndefined,
  isValidIdentity
} from './identity-values.ts';

test('real models, SKUs, firmware and years pass', () => {
  for (const model of [
    'QNED86',
    'OLED65C3PUA',
    '65QNED86ASA.ATSFLJD',
    'webOS.TV'
  ]) {
    assert.ok(isValidIdentity('modelFull', model), model);
  }
  for (const firmware of ['33.31.75', '03.20.01', '1.0', '00.00.01']) {
    assert.ok(isValidIdentity('firmware', firmware), firmware);
  }
  assert.ok(isValidIdentity('year', '2025'));
});

test('anything that could break a UA, a C string or a script is refused', () => {
  const bad = [
    '',
    'QNED86, x',
    'QNED86)',
    'a b',
    'x\r\nX-Injected: 1',
    '$&',
    'QNED\u000086',
    'ÖLED',
    '"quoted"',
    '-rf',
    'x'.repeat(41)
  ];
  for (const value of bad) {
    assert.equal(
      isValidIdentity('modelFull', value),
      false,
      JSON.stringify(value)
    );
  }
  for (const value of ['33.31', '1', '33.31.75.1.2', '33.x.75', '1.0\n']) {
    if (value === '33.31') continue; // two parts are fine
    assert.equal(
      isValidIdentity('firmware', value),
      false,
      JSON.stringify(value)
    );
  }
  assert.equal(isValidIdentity('year', '25'), false);
});

test('checkIdentity throws naming the field; identityOrUndefined drops', () => {
  assert.equal(checkIdentity('model', 'QNED86'), 'QNED86');
  assert.throws(() => checkIdentity('firmware', '1.0;rm'), /firmware/);
  assert.equal(identityOrUndefined('modelFull', 'bad model'), undefined);
  assert.equal(identityOrUndefined('modelFull', undefined), undefined);
  assert.equal(identityOrUndefined('firmware', '33.31.75'), '33.31.75');
});

test('the runtime check in src accepts exactly what the tools allow', async () => {
  const { loadSrc } = await import('../lib/load-src.ts');
  const { isSafeFullModel } = await loadSrc<{
    isSafeFullModel(value: unknown): boolean;
  }>('native/device-model.ts');
  const samples = [
    'QNED86',
    '65QNED86ASA.ATSFLJD',
    'OLED65C3PUA',
    'webOS.TV',
    'a_b-c',
    '',
    'a b',
    '-x',
    '.x',
    'x\n',
    'ÖLED',
    'x'.repeat(40),
    'x'.repeat(41)
  ];
  for (const sample of samples) {
    assert.equal(
      isSafeFullModel(sample),
      isValidIdentity('modelFull', sample),
      JSON.stringify(sample)
    );
  }
});
