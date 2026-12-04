// Tests for the shared `ares-device -i` reader (tools/lib/ares.ts).

import test from 'node:test';
import assert from 'node:assert/strict';

import { aresEntry, deviceFlags, parseDeviceIdentity } from './ares.ts';

const OUTPUT = [
  'modelName : 65QNED86ASA.ATSFLJD',
  'sdkVersion : 10.2.0',
  'firmwareVersion : 33.31.75',
  'boardType : K25LP_DVB'
].join('\n');

test('reads the SKU and firmware from ares-device -i', () => {
  assert.deepEqual(parseDeviceIdentity(OUTPUT), {
    modelFull: '65QNED86ASA.ATSFLJD',
    firmware: '33.31.75',
    malformed: false
  });
});

test('drops values outside the allowlist and says so', () => {
  const identity = parseDeviceIdentity(
    'modelName : QNED86)\nfirmwareVersion : 33.31.75'
  );
  assert.equal(identity.modelFull, undefined);
  assert.equal(identity.firmware, '33.31.75');
  assert.equal(identity.malformed, true);
});

test('missing fields are not malformed', () => {
  assert.deepEqual(parseDeviceIdentity('Error: no device'), {
    modelFull: undefined,
    firmware: undefined,
    malformed: false
  });
});

test('tool paths and device flags', () => {
  assert.match(
    aresEntry('ares-install'),
    /node_modules[\\/]@webos-tools[\\/]cli[\\/]bin[\\/]ares-install\.js$/
  );
  assert.deepEqual(deviceFlags(undefined), []);
  assert.deepEqual(deviceFlags('tv'), ['-d', 'tv']);
});
