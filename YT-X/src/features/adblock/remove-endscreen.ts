// Drops the end-screen cards (the tiles over a video's last seconds).

import { claimHook } from '../../core/hook-once';
import { configRead } from '../../config/config';
import { registerParseProcessor } from '../../youtube/hooks/json-parse';
import { getByPath, isRecord } from '../../youtube/json';

if (claimHook('remove-endscreen-parse')) {
  registerParseProcessor((res) => {
    if (!configRead('removeEndscreen') || !isRecord(res)) return;
    if (getByPath(res, ['endscreen', 'endscreenRenderer']) !== undefined) {
      delete res['endscreen'];
    }
  });
}
