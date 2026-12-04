// Writes the Homebrew Channel repository feed for the release IPK.
// Usage: node tools/build/gen-repo.ts [--base-url <release-download-url>] [--out repo.json]
// Run after a package step; the IPK is the one dist/appinfo.json names. The
// base URL defaults to the latest release of the repository in package.json.
// A beta entry would share the app id and so replace stable on the TV unless it
// gets its own id (and manifest.type/id must match the app: never publish a native
// package under the web app's entry).

import fs from 'node:fs';
import appinfo from '../../assets/appinfo.json' with { type: 'json' };
import { optionValue } from '../lib/args.ts';
import { insideCwd } from '../lib/paths.ts';
import { buildPackage, ipkMeta, releaseIpkUrl } from './feed.ts';
import { builtWebIpk, getRepository } from './version.ts';

const argv = process.argv.slice(2);
const repository = getRepository();
if (!repository) throw new Error('gen-repo: repository not parseable');

const baseUrl =
  optionValue(argv, ['--base-url']) ??
  `https://github.com/${repository.owner}/${repository.repo}/releases/latest/download`;
const out = insideCwd('gen-repo', optionValue(argv, ['--out']) ?? 'repo.json');

const ipk = builtWebIpk();
if (!fs.existsSync(ipk.file)) {
  throw new Error(`gen-repo: ${ipk.name} not found (run the package step)`);
}

const feed = {
  packages: [
    buildPackage({
      appinfo,
      version: ipk.version,
      ipkUrl: releaseIpkUrl(baseUrl, ipk.name),
      meta: ipkMeta(ipk.file),
      owner: repository.owner,
      repo: repository.repo
    })
  ]
};
fs.writeFileSync(out, `${JSON.stringify(feed, null, 2)}\n`);
console.log(`gen-repo: wrote ${out} for ${ipk.name}`);
