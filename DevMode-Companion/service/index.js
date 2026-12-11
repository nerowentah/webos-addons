'use strict';
// webOS service entry (unrooted backend). Needs the TV's `webos-service`
// module, so it only runs on a TV; the logic lives in lib/ and is tested on a PC.

const fs = require('fs');
const path = require('path');
const Service = require('webos-service');
const core = require('./lib/core');
const { createSource } = require('./lib/sources');
const { createServer } = require('./lib/server');

const ID = 'org.webosbrew.devmodecompanion.service';
const PORT = 9981;
// Where the secret may be kept, best first. Which of these a dev-mode service can write differs per
// release (see the diagnostics in the pairing answer), so each is tried in turn.
const DATA_DIRS = [
  process.env.DEVMODE_COMPANION_DATA,
  path.join(__dirname, 'data'), // the only one a dev-mode service could write on webOS 11.2.0; kept across reinstalls
  '/media/developer/temp/devmode-companion', // not writable by the service there
  '/tmp/devmode-companion'
].filter(Boolean);

const storage = { dir: null, errors: [] };

function loadSecret() {
  for (let i = 0; i < DATA_DIRS.length; i++) {
    try {
      const saved = fs
        .readFileSync(path.join(DATA_DIRS[i], 'secret'), 'utf8')
        .trim();
      if (core.isValidSecret(saved)) {
        storage.dir = DATA_DIRS[i];
        return saved;
      }
    } catch (e) {
      /* none here */
    }
  }
  const secret = core.newSecret();
  for (let i = 0; i < DATA_DIRS.length; i++) {
    try {
      fs.mkdirSync(DATA_DIRS[i], { recursive: true });
      fs.writeFileSync(path.join(DATA_DIRS[i], 'secret'), secret, {
        mode: 0o600
      });
      storage.dir = DATA_DIRS[i];
      return secret;
    } catch (e) {
      storage.errors.push(DATA_DIRS[i] + ': ' + e.code);
    }
  }
  return secret; // kept in memory: pair again after a restart
}

const service = new Service(ID);

function callLuna(uri, params) {
  return new Promise(function (resolve) {
    try {
      service.call(uri, params, function (message) {
        resolve(message.payload || null);
      });
    } catch (e) {
      resolve(null);
    }
  });
}

const secret = loadSecret();
const PAIRED_FILE = storage.dir ? path.join(storage.dir, 'paired') : null;

function wasPaired() {
  try {
    return !!PAIRED_FILE && fs.existsSync(PAIRED_FILE);
  } catch (e) {
    return false;
  }
}

function rememberPaired() {
  try {
    if (PAIRED_FILE) fs.writeFileSync(PAIRED_FILE, '1', { mode: 0o600 });
  } catch (e) {
    /* shown as unpaired after a restart */
  }
}

// Auto-renew is on unless the user turned it off; the flag survives restarts.
const AUTO_FILE = storage.dir ? path.join(storage.dir, 'autorefresh') : null;
const AUTO_TICK_MS = 30 * 60 * 1000;

function autoWasOff() {
  try {
    return !!AUTO_FILE && fs.readFileSync(AUTO_FILE, 'utf8').trim() === '0';
  } catch (e) {
    return false;
  }
}

function rememberAuto(on) {
  try {
    if (AUTO_FILE) fs.writeFileSync(AUTO_FILE, on ? '1' : '0', { mode: 0o600 });
  } catch (e) {
    /* back to the default after a restart */
  }
}

const ctx = core.createContext({
  secret: secret,
  autoRefresh: !autoWasOff(),
  onAuto: rememberAuto,
  source: createSource({ callLuna: callLuna }),
  port: PORT,
  paired: wasPaired(),
  onPaired: rememberPaired
});
const server = createServer(ctx);
server.on('listening', function () {
  ctx.listening.state = 'listening';
});
server.on('error', function (err) {
  ctx.listening.state =
    err && err.code === 'EADDRINUSE' ? 'port_in_use' : 'error'; // the pairing call still answers
});
server.listen(PORT, '0.0.0.0');

// Keep the service alive while the app is installed and was opened once.
try {
  service.activityManager.create('keepAlive', function () {});
} catch (e) {
  /* older release */
}

setInterval(function () {
  core.autoTick(ctx).catch(function () {});
}, AUTO_TICK_MS).unref();

service.register('refresh', function (message) {
  core.doRefresh(ctx).then(
    function (out) {
      message.respond({
        returnValue: out.ok,
        error: out.error,
        remain_hours: out.hours
      });
    },
    function () {
      message.respond({ returnValue: false, error: 'failed' });
    }
  );
});

service.register('auto', function (message) {
  const p = message.payload || {};
  core.setAuto(
    ctx,
    typeof p.enabled === 'boolean' ? p.enabled : !ctx.refresh.auto
  );
  message.respond({ returnValue: true, auto: ctx.refresh.auto });
});

service.register('status', function (message) {
  core.statusView(ctx).then(
    function (view) {
      view.returnValue = true;
      message.respond(view);
    },
    function () {
      message.respond({ returnValue: false });
    }
  );
});

service.register('pairing', function (message) {
  message.respond({
    returnValue: true,
    secret: core.display(secret),
    port: PORT,
    storedIn: storage.dir,
    storeErrors: storage.errors
  });
});
