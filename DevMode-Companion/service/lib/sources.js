'use strict';
// What an unrooted TV lets this service read. Whether each source works on a
// given webOS release is unverified: every reader answers "unknown", never throws.

const fs = require('fs');
const https = require('https');
const core = require('./core');

const TOKEN_FILE = '/var/luna/preferences/devmode_enabled';
const SESSION_FILE = '/var/luna/preferences/devSessionTime';
const SESSION_URI = 'luna://com.palmdts.devmode.service/devSessionTimeStatus';
const OS_INFO_FILE = '/var/run/nyx/os_info.json';
const PREFS_DIR = '/var/luna/preferences';
const PROBE_URIS = [
  SESSION_URI,
  'luna://com.webos.service.devmode/getDevMode',
  'luna://com.palmdts.devmode.service/getDevStatus'
];
const CACHE_MS = 10000;
const LG_CACHE_MS = 600000;
const LG_HOST = 'developer.lge.com';
const LG_PATH = '/secure/CheckDevModeSession.dev?sessionToken=';
const LG_RESET_PATH = '/secure/ResetDevModeSession.dev?sessionToken=';
const LG_TIMEOUT_MS = 8000;
const MAX_READ = 4096;

function readSmall(file, readFile) {
  return new Promise(function (resolve, reject) {
    readFile(file, 'utf8', function (err, text) {
      if (err) reject(err);
      else resolve(String(text).slice(0, MAX_READ));
    });
  });
}

// The same check LG's own Developer Mode app makes: the token goes to LG over
// HTTPS and the answer is {"result":"success","errorMsg":"999:34:51"} (remaining
// HHH:MM:SS). Resolves to the text or null; never throws, body capped.
function fetchLgSession(token, path) {
  return new Promise(function (resolve) {
    let done = false;
    function finish(v) {
      if (!done) {
        done = true;
        resolve(v);
      }
    }
    try {
      const req = https.get(
        {
          host: LG_HOST,
          path: (path || LG_PATH) + encodeURIComponent(token),
          timeout: LG_TIMEOUT_MS
        },
        function (res) {
          if (res.statusCode !== 200) {
            res.resume();
            finish(null);
            return;
          }
          let body = '';
          res.setEncoding('utf8');
          res.on('data', function (c) {
            body += c;
            if (body.length > MAX_READ) {
              req.destroy();
              finish(null);
            }
          });
          res.on('end', function () {
            finish(body);
          });
          res.on('error', function () {
            finish(null);
          });
        }
      );
      req.on('timeout', function () {
        req.destroy();
        finish(null);
      });
      req.on('error', function () {
        finish(null);
      });
    } catch (e) {
      finish(null);
    }
  });
}

// "..."errorMsg":"999:34:51"..." -> hours, or null.
function parseLgAnswer(text) {
  let j;
  try {
    j = JSON.parse(text);
  } catch (e) {
    return null;
  }
  if (!j || j.result !== 'success' || typeof j.errorMsg !== 'string') {
    return null;
  }
  return core.parseSessionText(j.errorMsg, 0);
}

// The call LG's own Developer Mode app makes to extend the session. Same
// transport and answer shape as the check (the new remaining time is reported
// the same way); an answer that is not {"result":"success"} counts as a failure.
function resetLgSession(token) {
  return fetchLgSession(token, LG_RESET_PATH);
}

// -> {ok, hours}: ok only on LG's {"result":"success"}; hours when it reports them.
function parseResetAnswer(text) {
  let j;
  try {
    j = JSON.parse(text);
  } catch (e) {
    return { ok: false, hours: null };
  }
  if (!j || j.result !== 'success') return { ok: false, hours: null };
  return {
    ok: true,
    hours:
      typeof j.errorMsg === 'string'
        ? core.parseSessionText(j.errorMsg, 0)
        : null
  };
}

// `callLuna(uri, params)` resolves to the answer object or null. Injected so
// tests need no TV; index.js supplies the webos-service one.
function createSource(options) {
  const readFile = options.readFile || fs.readFile;
  const callLuna =
    options.callLuna ||
    function () {
      return Promise.resolve(null);
    };
  const now = options.now || Date.now;
  const fetchLg = options.fetchLg || fetchLgSession;
  const resetLg = options.resetLg || resetLgSession;
  let cached = null;
  let lgCached = null;
  let source = null;

  async function readFromLg() {
    if (lgCached && now() - lgCached.at < LG_CACHE_MS) return lgCached.value;
    const t = await tokenState();
    let value = null;
    if (t.state === 'present') {
      try {
        value = parseLgAnswer(await fetchLg(t.token));
      } catch (e) {
        value = null;
      }
    }
    lgCached = { at: now(), value: value };
    return value;
  }

  async function readHours() {
    source = 'tv';
    const nowSeconds = now() / 1000;
    let answer = null;
    try {
      answer = await callLuna(SESSION_URI, {});
    } catch (e) {
      answer = null;
    }
    const viaLuna = core.parseRemainSession(answer, nowSeconds);
    if (viaLuna !== null) return viaLuna;
    try {
      const viaFile = core.parseSessionText(
        await readSmall(options.sessionFile || SESSION_FILE, readFile),
        nowSeconds
      );
      if (viaFile !== null) return viaFile;
    } catch (e) {
      /* fall through to LG's server */
    }
    const viaLg = await readFromLg();
    if (viaLg !== null) source = 'lg-server';
    return viaLg;
  }

  // Diagnostic: what each candidate source answers on this TV. Keys and short
  // error text only, never values (except the session string), so it is safe in /v1/stats.
  async function probe() {
    const out = [];
    for (let i = 0; i < PROBE_URIS.length; i++) {
      let r;
      try {
        r = await callLuna(PROBE_URIS[i], {});
      } catch (e) {
        r = null;
      }
      if (r === null || typeof r !== 'object') {
        out.push({ uri: PROBE_URIS[i], answer: null });
      } else {
        const entry = { uri: PROBE_URIS[i], keys: Object.keys(r).slice(0, 12) };
        if (typeof r.errorText === 'string') {
          entry.error = r.errorText.slice(0, 80);
        }
        if (typeof r.remainSession === 'string') {
          entry.remainSession = r.remainSession.slice(0, 16);
        }
        out.push(entry);
      }
    }
    const files = await new Promise(function (resolve) {
      fs.readdir(PREFS_DIR, function (err, names) {
        resolve(
          err
            ? 'unreadable: ' + err.code
            : names.filter((n) => /sess|dev/i.test(n)).slice(0, 20)
        );
      });
    });
    return { luna: out, prefs_files: files };
  }

  async function tokenState() {
    let text;
    try {
      text = await readSmall(options.tokenFile || TOKEN_FILE, readFile);
    } catch (e) {
      return { state: 'unreadable' };
    }
    const t = text.trim();
    if (t === '') return { state: 'absent' };
    return core.validToken(t)
      ? { state: 'present', token: t }
      : { state: 'unreadable' };
  }

  return {
    probe,
    // A missing or forbidden file cannot be told apart from inside the app's
    // jail, so only an empty file means "Developer Mode is off".
    token: tokenState,
    remainSource() {
      return source;
    },
    // Extends the session with LG. -> {ok, error, hours}; never throws.
    async refresh() {
      const t = await tokenState();
      if (t.state !== 'present') {
        return {
          ok: false,
          error: t.state === 'absent' ? 'no_token' : 'token_unavailable',
          hours: null
        };
      }
      let r;
      try {
        r = parseResetAnswer(await resetLg(t.token));
      } catch (e) {
        r = { ok: false, hours: null };
      }
      cached = null; // the countdown must be read again
      lgCached = null;
      return r.ok
        ? { ok: true, error: null, hours: r.hours }
        : { ok: false, error: 'lg_refused', hours: null };
    },
    async remainHours() {
      if (cached && now() - cached.at < CACHE_MS) return cached.value;
      const value = await readHours();
      cached = { at: now(), value: value };
      return value;
    },
    async webos() {
      try {
        const info = JSON.parse(
          await readSmall(options.osInfoFile || OS_INFO_FILE, readFile)
        );
        return typeof info.webos_release === 'string'
          ? info.webos_release
          : null;
      } catch (e) {
        return null;
      }
    }
  };
}

module.exports = {
  createSource,
  parseResetAnswer,
  TOKEN_FILE,
  SESSION_FILE,
  SESSION_URI,
  OS_INFO_FILE
};
