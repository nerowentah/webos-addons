// Packages dist/ into the web-app .ipk and fixes what ares-package gets wrong.
// dist/native/ (the native Cobalt build's scripts) is left out of the archive.
//
// ares-package copies the build host's modes: on Windows every entry comes out
// 0777/0666, on Linux it follows the umask. The modes are rewritten inside the
// archive (directories 0755, files 0644) so every host publishes the same
// bytes of metadata, then tools/build/check-ipk.ts must pass. Ownership is left
// alone on purpose: a web app writes nothing into its own directory (its state
// is localStorage), so the gid 5000 the Cobalt runtime needs buys nothing here.
//
// Usage: node tools/build/package.ts
//
// Paths resolve against the app directory, so the tool works from any cwd and
// the .ipk always lands beside package.json (deploy looks for it there).

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkIpk, NATIVE_DIR } from './check-ipk.ts';
import {
  readAr,
  readTarGz,
  writeAr,
  writeTarGz
} from '../native/native-ipk.ts';
import { aresEntry } from '../lib/ares.ts';
import { APP_DIR, appPath } from '../lib/paths.ts';
import { builtWebIpk } from './version.ts';

/**
 * The archive with directories 0755, everything else 0644, and without the
 * native Cobalt scripts webpack emits into dist/native/ on every build (only
 * tools/native/native.ts uses them; the web app never loads them).
 */
export function normalizeModes(ipk: Buffer): Buffer {
  const members = readAr(ipk).map((member) => {
    if (!member.name.startsWith('data.tar')) return member;
    const entries = readTarGz(member.data)
      .filter((e) => !NATIVE_DIR.test(e.name))
      .map((e) => ({
        ...e,
        mode: e.type === '5' ? 0o755 : 0o644
      }));
    return { name: member.name, data: writeTarGz(entries) };
  });
  return writeAr(members);
}

if (import.meta.main) {
  const dist = appPath('dist');
  if (!existsSync(join(dist, 'appinfo.json'))) {
    console.error('package: dist/appinfo.json is missing; run a build first');
    process.exit(1);
  }
  const result = spawnSync(
    process.execPath,
    [aresEntry('ares-package'), '-n', dist, '--outdir', APP_DIR],
    { stdio: 'inherit' }
  );
  if (result.status !== 0) process.exit(result.status ?? 1);

  const { file } = builtWebIpk();
  const normalized = normalizeModes(readFileSync(file));
  writeFileSync(file, normalized);
  const problems = checkIpk(normalized, file);
  for (const p of problems) console.error(`package: ${file}: ${p}`);
  if (problems.length > 0) process.exit(1);
  console.log(`package: ${file} ok`);
}
