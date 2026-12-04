// Tests for the build-time UA mode (tools/build/app-ua.ts).

import test from 'node:test';
import assert from 'node:assert/strict';

import { COBALT_UA, applyUserAgent, resolveUaMode } from './app-ua.ts';

const TEMPLATE = '$browserName$/$browserVersion$ (webos template)';

const appInfo = () => ({ vendorExtension: { userAgent: TEMPLATE } });

test('resolveUaMode defaults to webos and rejects unknown modes', () => {
  assert.equal(resolveUaMode(undefined), 'webos');
  assert.equal(resolveUaMode('webos'), 'webos');
  assert.throws(() => resolveUaMode('ps4'), /--ua must be one of/);
});

test('webos mode leaves the appinfo template alone', () => {
  const info = appInfo();
  applyUserAgent(info, 'webos');
  assert.equal(info.vendorExtension.userAgent, TEMPLATE);
});

test('cobalt mode swaps in a Cobalt UA that keeps the TV variables', () => {
  const info = appInfo();
  applyUserAgent(info, 'cobalt');
  const ua = info.vendorExtension.userAgent;
  assert.match(ua, /Cobalt\//);
  assert.doesNotMatch(ua, /PS4/);
  for (const v of ['$firmwareVersion$', '$modelName$', '$networkMode$']) {
    assert.ok(ua.includes(v), v);
  }
});

test('cobalt mode bakes in the TV identity when given', () => {
  const info = appInfo();
  applyUserAgent(info, 'cobalt', {
    modelName: '65QNED86ASA.ATSFLJD',
    firmwareVersion: '33.31.75'
  });
  const ua = info.vendorExtension.userAgent;
  assert.match(ua, /_TV_O18\/33\.31\.75 \(LG, 65QNED86ASA\.ATSFLJD, /);
  assert.ok(ua.includes('$networkMode$'));
});

test('cobalt mode needs a vendorExtension object', () => {
  assert.throws(() => applyUserAgent({}, 'cobalt'), /vendorExtension/);
});

test('a baked identity is allowlisted and inserted literally', () => {
  assert.throws(
    () =>
      applyUserAgent(appInfo(), 'cobalt', {
        modelName: 'QNED86\r\nX-Evil: 1',
        firmwareVersion: '33.31.75'
      }),
    /modelFull/
  );
  assert.throws(
    () =>
      applyUserAgent(appInfo(), 'cobalt', {
        modelName: 'QNED86',
        firmwareVersion: "$'"
      }),
    /firmware/
  );
});

test('the Cobalt UA is unchanged by building it from the shared tokens', () => {
  assert.equal(
    COBALT_UA,
    'Mozilla/5.0 (Web0S; Linux) Cobalt/24.lts.13.1032728-gold v8/8.8.278.8-jit gles Starboard/14, SmartTV_TV_O18/$firmwareVersion$ (LG, $modelName$, $networkMode$)'
  );
});
