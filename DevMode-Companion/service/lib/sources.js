'use strict';
// What an unrooted TV lets this service read. Whether each source works on a
// given webOS release is unverified: every reader answers "unknown", never throws.

const fs = require('fs');
const core = require('./core');

const TOKEN_FILE = '/var/luna/preferences/devmode_enabled';
const SESSION_FILE = '/var/luna/preferences/devSessionTime';
const SESSION_URI = 'luna://com.palmdts.devmode.service/devSessionTimeStatus';
const OS_INFO_FILE = '/var/run/nyx/os_info.json';
const CACHE_MS = 10000;
const MAX_READ = 4096;

function readSmall(file, readFile) {
  return new Promise(function (resolve, reject) {
    readFile(file, 'utf8', function (err, text) {
      if (err) reject(err);
      else resolve(String(text).slice(0, MAX_READ));
    });
  });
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
  let cached = null;

  async function readHours() {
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
      return core.parseSessionText(
        await readSmall(options.sessionFile || SESSION_FILE, readFile),
        nowSeconds
      );
    } catch (e) {
      return null;
    }
  }

  return {
    // A missing or forbidden file cannot be told apart from inside the app's
    // jail, so only an empty file means "Developer Mode is off".
    async token() {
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
  TOKEN_FILE,
  SESSION_FILE,
  SESSION_URI,
  OS_INFO_FILE
};
