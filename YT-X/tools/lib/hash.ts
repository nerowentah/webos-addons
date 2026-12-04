// Content hashes, as the release feed and the runtime lock record them.

import { createHash } from 'node:crypto';

/** Lower-case hex SHA-256 of `data`. */
export const sha256 = (data: Buffer | Uint8Array | string): string =>
  createHash('sha256').update(data).digest('hex');
