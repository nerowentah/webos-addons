import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { appPath, insideCwd } from './paths.ts';

test('appPath is anchored at the app directory', () => {
  assert.ok(existsSync(appPath('package.json')));
  assert.ok(existsSync(appPath('src', 'modules.ts')));
});

test('insideCwd keeps caller-supplied output paths in the working tree', () => {
  assert.equal(insideCwd('t', 'repo.json'), join(process.cwd(), 'repo.json'));
  assert.equal(
    insideCwd('t', '..x.json'),
    join(process.cwd(), '..x.json'),
    'a name starting with dots is not an escape'
  );
  assert.throws(() => insideCwd('t', '../x.json'), /stay within/);
  assert.throws(() => insideCwd('t', join(process.cwd(), 'x')), /relative/);
});
