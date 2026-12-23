// GitHub does not load a workflow file over 512 KiB: every push then shows a
// failed run with no jobs ("workflow file issue"), and nothing else reports it.
//   node .githooks/check-workflow-size.mjs <file>...
import { statSync } from 'node:fs';
import process from 'node:process';

const LIMIT = 512 * 1024;

for (const file of process.argv.slice(2)) {
  const { size } = statSync(file);
  if (size <= LIMIT) continue;
  console.error(
    `${file}: ${size} bytes, over GitHub's ${LIMIT}-byte limit for a workflow file`
  );
  process.exitCode = 1;
}
