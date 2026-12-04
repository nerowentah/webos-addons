// Adapted from https://github.com/reisxd/TizenTube/blob/522f83cc012d5b1c75181b651e084a3afa280323/mods/resolveCommand.js

import {
  buildQuery,
  parseQuery,
  setQueryValue,
  type QueryPairs
} from '../../core/launch-url';
import {
  ResolveCommandRegistry,
  type ResolveCommandHook
} from '../app_api/index';

/** The PREF cookie's fields (it is a query string). */
function getPrefsCookie(): QueryPairs {
  const PREFIX = 'PREF=';
  const str = document.cookie.split('; ').find((x) => x.startsWith(PREFIX));
  return str ? parseQuery(str.slice(PREFIX.length)) : [];
}

const hook: ResolveCommandHook = function (resolveCommand, payload, extra) {
  const passthrough = () => resolveCommand(payload, extra);

  if (
    !payload['setClientSettingEndpoint'] ||
    typeof payload['setClientSettingEndpoint'] !== 'object'
  )
    return passthrough();

  const setClientSettingEndpoint = payload[
    'setClientSettingEndpoint'
  ] as Record<string, unknown>;

  if (!Array.isArray(setClientSettingEndpoint['settingDatas']))
    return passthrough();

  const settingDatas = setClientSettingEndpoint['settingDatas'] as {
    clientSettingEnum?: { item?: string };
    stringValue?: string;
  }[];
  const idx = settingDatas.findIndex(
    (setting) => setting.clientSettingEnum?.item === 'I18N_LANGUAGE'
  );

  if (idx === -1) return passthrough();

  // A missing stringValue becomes 'undefined', as URLSearchParams did.
  const lang = String(settingDatas[idx]?.stringValue);
  const date = new Date();
  date.setFullYear(date.getFullYear() + 10);

  const prefs = getPrefsCookie();
  setQueryValue(prefs, 'hl', lang);
  document.cookie = `PREF=${buildQuery(prefs)}; Domain=.youtube.com; expires=${date.toUTCString()};`;

  resolveCommand({
    signalAction: {
      signal: 'RELOAD_PAGE'
    }
  });

  return true;
};

const registry = await ResolveCommandRegistry.getInstance();
registry.setHook('setClientSettingEndpoint', hook);
