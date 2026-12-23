// Checks the launcher icons assets/appinfo.json names, and the one the Homebrew
// Channel feed links to: each is a real PNG of the expected size.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import appinfo from '../../assets/appinfo.json' with { type: 'json' };
import { appPath } from '../lib/paths.ts';

const PNG_SIGNATURE = Buffer.from('89504e470d0a1a0a', 'hex');

/** Sizes from LG's appinfo.json reference; it documents no other icon file. */
const SIZES: Record<string, number> = { icon: 80, largeIcon: 130 };

function assertPng(file: string, size: number): void {
  const data = readFileSync(appPath('assets', file));
  assert.deepEqual(data.subarray(0, 8), PNG_SIGNATURE, `${file} is not a PNG`);
  // The first chunk is IHDR: width and height follow its length and type.
  assert.equal(data.toString('latin1', 12, 16), 'IHDR');
  assert.deepEqual(
    [data.readUInt32BE(16), data.readUInt32BE(20)],
    [size, size],
    `${file} is not ${size}x${size}`
  );
}

test('every icon entry in appinfo.json is a PNG of the documented size', () => {
  const icons = Object.entries(appinfo).filter(([key]) => /icon$/i.test(key));
  assert.deepEqual(icons.map(([key]) => key).sort(), Object.keys(SIZES).sort());
  for (const [key, file] of icons) {
    assert.ok(typeof file === 'string');
    assertPng(file, SIZES[key] ?? 0);
  }
});

test('the icon the Homebrew Channel feed links to is a 400x400 PNG', () => {
  assertPng('extraLargeIcon.png', 400);
});

test('iconColor is the background colour of the icon', () => {
  const svg = readFileSync(appPath('tools', 'icon', 'icon.svg'), 'utf8');
  const background = /<rect width="400" height="400" fill="([^"]+)"/.exec(svg);
  assert.equal(background?.[1], appinfo.iconColor);
});
