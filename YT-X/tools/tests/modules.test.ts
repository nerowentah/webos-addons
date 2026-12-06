// The module manifest (src/modules.ts) and the two bundles that use it.
// src/ is DOM code and cannot be imported here, so the sources are read.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (name: string): string =>
  readFileSync(new URL(`../../src/${name}`, import.meta.url), 'utf8');

/** `{ name: './x', load: () => import(... './x') }` pairs, in order. */
function entries(source: string): Array<{ name: string; path: string }> {
  return [
    ...source.matchAll(
      /name:\s*'(\.\/[^']+)',\s*load:\s*\(\)\s*=>\s*import\(\s*\/\*[^*]*\*\/\s*'(\.\/[^']+)'\s*\)/g
    )
  ].map((m) => ({ name: m[1] ?? '', path: m[2] ?? '' }));
}

const shared = entries(read('modules.ts'));
const web = entries(read('userScript.ts'));
const native = entries(read('native-main.ts'));

test('every entry is named after the module it loads, once', () => {
  assert.ok(shared.length >= 20, 'the manifest parsed');
  for (const { name, path } of [...shared, ...web, ...native]) {
    assert.equal(name, path);
  }
  for (const list of [
    [...shared, ...web],
    [...shared, ...native]
  ]) {
    const names = list.map((e) => e.name);
    assert.equal(new Set(names).size, names.length, 'duplicate module');
  }
});

test('each build adds only its own platform modules', () => {
  assert.deepEqual(
    web.map((e) => e.name),
    [
      './styles/inline-preview-fix.css',
      './features/playback/previews',
      './features/sponsorblock/sponsorblock'
    ]
  );
  assert.deepEqual(
    native.map((e) => e.name),
    ['./features/playback/native-previews']
  );
  for (const { name } of shared) {
    assert.doesNotMatch(name, /previews|sponsorblock/, name);
  }
});

test('SponsorBlock is behind the build-time flag and never native', () => {
  assert.match(read('userScript.ts'), /extras:\s*__YTX_SPONSORBLOCK__\s*\?/);
  assert.doesNotMatch(read('native-main.ts'), /sponsorblock/);
});

test('both bundles start through the shared loader', () => {
  for (const file of ['userScript.ts', 'native-main.ts']) {
    const source = read(file);
    assert.match(source, /^import '\.\/platform\/cobalt-polyfills';/m, file);
    assert.match(source, /listenForRelaunch\(\);/, file);
    assert.match(source, /loadModules\(\s*featureModules\(/, file);
  }
});

test('every hook module in native-early claims its hooks once', () => {
  // native-early.ts and native-main.ts both run these modules on the same
  // page; claimHook() is what keeps the second run from wrapping twice.
  const exempt = new Set([
    './native/preload-probe',
    './platform/cobalt-polyfills'
  ]);
  const imports = [
    ...read('native-early.ts').matchAll(/^import '(\.\/[^']+)';/gm)
  ].map((m) => m[1] ?? '');
  assert.equal(imports[0], './native/preload-probe', 'the probe goes first');
  const hooks = imports.filter((name) => !exempt.has(name));
  assert.ok(hooks.length > 0);
  for (const name of hooks) {
    assert.match(
      read(`${name.slice(2)}.ts`),
      /claimHook\(/,
      `${name} must use claimHook()`
    );
  }
});
