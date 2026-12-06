// Writes the Homebrew Channel single-app manifest for the built IPK.
// Usage: node tools/build/gen-manifest.ts <outfile> [--ipk-url <absolute-url>]
// (after a package step; the IPK is the one dist/appinfo.json names).
import fs from 'node:fs';
import appinfo from '../../assets/appinfo.json' with { type: 'json' };
import { optionValue, positionals } from '../lib/args.ts';
import { insideCwd } from '../lib/paths.ts';
import { buildPackage, ipkMeta } from './feed.ts';
import { builtWebIpk, getRepository } from './version.ts';

const argv = process.argv.slice(2);
const [requested] = positionals(argv, ['--ipk-url']);
if (!requested)
  throw new Error('Usage: gen-manifest <outfile> [--ipk-url URL]');
const outfile = insideCwd('gen-manifest', requested);

const ipk = builtWebIpk();
const ipkUrl = optionValue(argv, ['--ipk-url']) ?? ipk.name;
if (ipkUrl !== ipk.name && !ipkUrl.startsWith('https://')) {
  throw new Error('gen-manifest: --ipk-url must be an absolute https URL');
}

// Derive owner/repo from package.json repository (track forks).
const repository = getRepository();
if (!repository) {
  throw new Error('gen-manifest: package.json repository not parseable');
}

fs.writeFileSync(
  outfile,
  JSON.stringify(
    buildPackage({
      appinfo,
      version: ipk.version,
      ipkUrl,
      meta: ipkMeta(ipk.file),
      owner: repository.owner,
      repo: repository.repo
    })
  )
);
