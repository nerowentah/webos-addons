// Tests for the deploy decision, device lookup and shell quoting (tools/native/native-plan.ts).

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

import {
  chooseDeployAction,
  findDevice,
  isCobaltBuildAppInfo,
  shq
} from './native-plan.ts';
import { COBALT_UA } from '../build/app-ua.ts';

const ready = { native: true, lifecyclePatched: true, stringsPatched: true };

test('deploy updates a native app that needs nothing reinstalled', () => {
  assert.equal(chooseDeployAction(ready, true).action, 'update');
});

test('deploy sets up when the app, the lifecycle or the strings are missing', () => {
  assert.equal(
    chooseDeployAction({ ...ready, native: false }, true).action,
    'setup'
  );
  assert.equal(
    chooseDeployAction({ ...ready, lifecyclePatched: false }, true).action,
    'setup'
  );
  assert.equal(
    chooseDeployAction({ ...ready, stringsPatched: false }, true).action,
    'setup'
  );
});

test('the named device is used wherever it is listed', () => {
  const devices = [{ name: 'bedroom' }, { name: 'tv' }];
  assert.equal(findDevice(devices, 'tv'), devices[1]);
  assert.equal(findDevice(devices, 'bedroom'), devices[0]);
});

test('an unregistered device is refused, not replaced by another one', () => {
  assert.throws(
    () => findDevice([{ name: 'bedroom' }], 'tv'),
    /no ares device named tv \(registered: bedroom\)/
  );
  assert.throws(() => findDevice([], 'tv'), /registered: none/);
});

test('--no-device-strings does not reinstall (and sign out) on every deploy', () => {
  const decision = chooseDeployAction(
    { ...ready, stringsPatched: false },
    false
  );
  assert.equal(decision.action, 'update');
  // The lifecycle still forces a setup: only a reinstall applies appinfo.
  assert.equal(
    chooseDeployAction({ ...ready, lifecyclePatched: false }, false).action,
    'setup'
  );
});

test('shq makes one literal shell word', () => {
  assert.equal(shq('/media/a b'), "'/media/a b'");
  assert.equal(shq("it's"), "'it'\\''s'");
  const sh = spawnSync(
    'sh',
    ['-c', `printf %s ${shq('a\'b; echo $HOME "x"')}`],
    {
      encoding: 'utf8'
    }
  );
  if (sh.error === undefined && sh.status === 0) {
    assert.equal(sh.stdout, 'a\'b; echo $HOME "x"');
  }
});

test('isCobaltBuildAppInfo tells the Cobalt-UA build from the webOS one', () => {
  const info = (userAgent: string) =>
    JSON.stringify({ vendorExtension: { userAgent } });
  assert.equal(isCobaltBuildAppInfo(info(COBALT_UA)), true);
  assert.equal(
    isCobaltBuildAppInfo(
      info('$browserName$/$browserVersion$ ($platformName$)')
    ),
    false
  );
  assert.equal(isCobaltBuildAppInfo('{'), false);
  assert.equal(isCobaltBuildAppInfo('{}'), false);
});
