'use strict';
// Routes, pairing secret and lockout: the same behaviour as the native backend
// (PROTOCOL.md). No dependencies, and syntax kept to what Node 12 on webOS 6 runs.

const crypto = require('crypto');

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 symbols: a byte maps with no bias
const SECRET_LEN = 12;
const MAX_FAILURES = 5;
const LOCKOUT_MS = 60000;
const CONNECTED_WINDOW_S = 150; // the add-on pings about once a minute
const REFRESH_MIN_MS = 60000; // never ask LG more often than this
const RENEW_BELOW_HOURS = 900; // never renew, by hand or automatically, with this much left

function secretFromBytes(bytes) {
  if (bytes.length < SECRET_LEN) return null;
  let out = '';
  for (let i = 0; i < SECRET_LEN; i++) out += ALPHABET[bytes[i] & 31];
  return out;
}

function isValidSecret(text) {
  if (typeof text !== 'string' || text.length !== SECRET_LEN) return false;
  for (let i = 0; i < text.length; i++)
    if (ALPHABET.indexOf(text[i]) === -1) return false;
  return true;
}

function newSecret() {
  return secretFromBytes(crypto.randomBytes(SECRET_LEN));
}

function display(secret) {
  return secret.match(/.{1,4}/g).join('-');
}

function ctEq(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  const size = Math.max(x.length, y.length, 1);
  const px = Buffer.alloc(size);
  const py = Buffer.alloc(size);
  x.copy(px);
  y.copy(py);
  return crypto.timingSafeEqual(px, py) && x.length === y.length;
}

function validToken(text) {
  return typeof text === 'string' && /^[0-9A-Za-z_-]{32,128}$/.test(text);
}

// "980h:12m" -> 980.2; also an expiry epoch in seconds or milliseconds.
function parseSessionText(text, nowSeconds) {
  const value = String(text).trim();
  const m = /^(\d{1,4})h:([0-5]\d)m$/.exec(value);
  if (m) return parseInt(m[1], 10) + parseInt(m[2], 10) / 60;
  const hms = /^(\d{1,4}):([0-5]\d):([0-5]\d)$/.exec(value); // LG server: "999:34:51"
  if (hms) {
    return (
      parseInt(hms[1], 10) +
      parseInt(hms[2], 10) / 60 +
      parseInt(hms[3], 10) / 3600
    );
  }
  if (!/^\d+$/.test(value)) return null;
  let n = Number(value);
  if (n >= 1e12) n /= 1000;
  if (n < 1e9) return null;
  return Math.max(0, (n - nowSeconds) / 3600);
}

function parseRemainSession(payload, nowSeconds) {
  if (!payload || typeof payload.remainSession !== 'string') return null;
  return parseSessionText(payload.remainSession, nowSeconds);
}

function errorBody(status, code) {
  return {
    status: status,
    type: 'application/json',
    body: JSON.stringify({ error: code })
  };
}

function createContext(options) {
  return {
    secret: options.secret,
    mode: 'js',
    source: options.source, // promises: token() -> {state, token}, remainHours(), webos()
    started: options.now ? options.now() : Date.now(),
    now: options.now || Date.now,
    rss:
      options.rss ||
      function () {
        return Math.round(process.memoryUsage().rss / 1024);
      },
    failures: 0,
    lockedUntil: 0,
    tokenReads: 0,
    lastTokenRead: 0,
    lastAuthAt: 0,
    lastAuthIp: null,
    refused: 0,
    lastRefusedIp: null,
    lastLocalIp: null,
    refresh: {
      busy: false,
      lastAt: 0,
      ok: null,
      error: null,
      auto: options.autoRefresh !== false,
      onAuto: options.onAuto || function () {}
    },
    paired: !!options.paired,
    onPaired: options.onPaired || function () {},
    listening: { state: 'starting', port: options.port || null },
    addresses: options.addresses || localAddresses
  };
}

function localAddresses() {
  const out = [];
  try {
    const nets = require('os').networkInterfaces();
    Object.keys(nets).forEach(function (name) {
      nets[name].forEach(function (n) {
        if (n.family === 'IPv4' && !n.internal) out.push(n.address);
      });
    });
  } catch (e) {
    /* not visible from the service's sandbox */
  }
  return out;
}

function cleanIp(ip) {
  return typeof ip === 'string' ? ip.replace(/^::ffff:/, '') : null;
}

async function stats(ctx) {
  const t = await ctx.source.token();
  const hours = await ctx.source.remainHours();
  let lastError = null;
  if (t.state === 'unreadable') lastError = 'token unreadable';
  else if (hours === null) lastError = 'session time unavailable';
  return {
    v: 1,
    mode: ctx.mode,
    webos: await ctx.source.webos(),
    devmode: t.state === 'present' ? true : t.state === 'absent' ? false : null,
    remain_hours: hours === null ? null : Math.round(hours * 10) / 10,
    remain_source:
      hours === null
        ? null
        : typeof ctx.source.remainSource === 'function'
          ? ctx.source.remainSource()
          : 'tv',
    token_present: t.state === 'present',
    uptime_s: Math.floor((ctx.now() - ctx.started) / 1000),
    rss_kb: ctx.rss(),
    token_reads: ctx.tokenReads,
    last_token_read_s: ctx.lastTokenRead
      ? Math.floor((ctx.now() - ctx.lastTokenRead) / 1000)
      : null,
    paired_contact_s: ctx.lastAuthAt
      ? Math.floor((ctx.now() - ctx.lastAuthAt) / 1000)
      : null,
    last_error: lastError,
    last_refresh_s: ctx.refresh.lastAt
      ? Math.floor((ctx.now() - ctx.refresh.lastAt) / 1000)
      : null,
    last_refresh_ok: ctx.refresh.ok,
    auto_refresh: ctx.refresh.auto,
    // Only while the time is unknown: what each source answers, to find a route.
    session_probe:
      hours === null && typeof ctx.source.probe === 'function'
        ? await ctx.source.probe()
        : undefined
  };
}

// Checks the secret for /v1/token and /v1/ping: null when it is right, else the error answer.
function authenticate(ctx, bearer, ip) {
  const now = ctx.now();
  if (ctx.lockedUntil) {
    if (now < ctx.lockedUntil) return errorBody(429, 'locked');
    ctx.lockedUntil = 0;
    ctx.failures = 0;
  }
  if (bearer === null || bearer === undefined)
    return errorBody(401, 'unauthorized'); // no guess: not counted
  if (!ctEq(bearer, ctx.secret)) {
    ctx.failures += 1;
    ctx.refused += 1;
    ctx.lastRefusedIp = ip;
    if (ctx.failures >= MAX_FAILURES) ctx.lockedUntil = now + LOCKOUT_MS;
    return errorBody(401, 'unauthorized');
  }
  ctx.failures = 0;
  ctx.lastAuthAt = now;
  ctx.lastAuthIp = ip;
  if (!ctx.paired) {
    ctx.paired = true;
    ctx.onPaired();
  }
  return null;
}

async function token(ctx, bearer, ip) {
  const refused = authenticate(ctx, bearer, ip);
  if (refused) return refused;
  const t = await ctx.source.token();
  if (t.state === 'present') {
    ctx.tokenReads += 1;
    ctx.lastTokenRead = ctx.now();
    return {
      status: 200,
      type: 'application/json',
      body: JSON.stringify({ token: t.token })
    };
  }
  return errorBody(
    404,
    t.state === 'absent' ? 'no_token' : 'token_unavailable'
  );
}

// Extends the Developer Mode session with LG, only when less than RENEW_BELOW_HOURS
// is left. Every renewal goes through here: the HTTP route, the TV app and the auto
// timer. With the time left unknown, a manual renewal is allowed and an automatic one
// is not. -> {ok, error, hours}; error is a short code, never the token.
async function doRefresh(ctx, automatic) {
  const r = ctx.refresh;
  if (typeof ctx.source.refresh !== 'function')
    return { ok: false, error: 'unsupported', hours: null };
  if (r.busy) return { ok: false, error: 'busy', hours: null };
  r.busy = true; // before the first await, so calls cannot overlap
  try {
    const hours = await ctx.source.remainHours();
    if (hours === null && automatic)
      return { ok: false, error: 'hours_unknown', hours: null };
    if (hours !== null && hours >= RENEW_BELOW_HOURS)
      return { ok: false, error: 'not_needed', hours: hours };
    const now = ctx.now();
    if (r.lastAt && now - r.lastAt < REFRESH_MIN_MS)
      return { ok: false, error: 'too_soon', hours: null };
    r.lastAt = now;
    let out;
    try {
      out = await ctx.source.refresh();
    } catch (e) {
      out = { ok: false, error: 'failed', hours: null };
    }
    r.ok = out.ok;
    r.error = out.ok ? null : out.error;
    return out;
  } finally {
    r.busy = false;
  }
}

// One tick of the auto timer; doRefresh decides whether a renewal is due.
async function autoTick(ctx) {
  return ctx.refresh.auto ? doRefresh(ctx, true) : null;
}

function setAuto(ctx, on) {
  ctx.refresh.auto = !!on;
  ctx.refresh.onAuto(ctx.refresh.auto);
}

const REFRESH_STATUS = {
  no_token: 404,
  token_unavailable: 404,
  not_needed: 409,
  too_soon: 429,
  busy: 429,
  unsupported: 501,
  lg_refused: 502
};

async function refreshRoute(ctx, bearer, ip) {
  const refused = authenticate(ctx, bearer, ip);
  if (refused) return refused;
  const out = await doRefresh(ctx);
  if (out.error === 'not_needed') {
    return {
      status: REFRESH_STATUS.not_needed,
      type: 'application/json',
      body: JSON.stringify({
        error: out.error,
        remain_hours: Math.round(out.hours * 10) / 10
      })
    };
  }
  if (!out.ok) return errorBody(REFRESH_STATUS[out.error] || 500, out.error);
  return {
    status: 200,
    type: 'application/json',
    body: JSON.stringify({
      ok: true,
      remain_hours: out.hours === null ? null : Math.round(out.hours * 10) / 10
    })
  };
}

// `req` is {path, bearer, ip, localIp}; the answer is {status, type, body}.
async function respond(ctx, req) {
  const ip = cleanIp(req.ip);
  const localIp = cleanIp(req.localIp);
  if (localIp) ctx.lastLocalIp = localIp;
  if (req.path === '/v1/health')
    return { status: 200, type: 'text/plain', body: 'ok' };
  if (req.path === '/v1/stats') {
    return {
      status: 200,
      type: 'application/json',
      body: JSON.stringify(await stats(ctx))
    };
  }
  if (req.path === '/v1/token') return token(ctx, req.bearer, ip);
  if (req.path === '/v1/refresh') return refreshRoute(ctx, req.bearer, ip);
  if (req.path === '/v1/ping') {
    return (
      authenticate(ctx, req.bearer, ip) || {
        status: 200,
        type: 'application/json',
        body: '{"ok":true}'
      }
    );
  }
  return errorBody(404, 'not_found');
}

// What the TV screen shows; see app/app.js. Only the app asks for it (a luna call, not the network).
async function statusView(ctx) {
  const now = ctx.now();
  const t = await ctx.source.token();
  const hours = await ctx.source.remainHours();
  const ago = function (at) {
    return at ? Math.floor((now - at) / 1000) : null;
  };
  const seen = ago(ctx.lastAuthAt);
  let ha = 'waiting';
  if (seen !== null && seen <= CONNECTED_WINDOW_S) ha = 'connected';
  else if (ctx.paired) ha = 'paired_idle';
  const addresses = ctx.addresses().slice();
  if (ctx.lastLocalIp && addresses.indexOf(ctx.lastLocalIp) === -1)
    addresses.push(ctx.lastLocalIp);
  const port = ctx.listening.port;
  return {
    service: {
      state: ctx.listening.state,
      port: port,
      uptime_s: Math.floor((now - ctx.started) / 1000),
      rss_kb: ctx.rss()
    },
    addresses: addresses,
    url:
      addresses.length && port ? 'http://' + addresses[0] + ':' + port : null,
    devmode:
      t.state === 'present'
        ? 'on'
        : t.state === 'absent'
          ? 'off'
          : 'unreadable',
    remain_hours: hours === null ? null : Math.round(hours * 10) / 10,
    remain_source:
      hours === null
        ? null
        : typeof ctx.source.remainSource === 'function'
          ? ctx.source.remainSource()
          : 'tv',
    refresh: {
      auto: ctx.refresh.auto,
      last_s: ago(ctx.refresh.lastAt),
      ok: ctx.refresh.ok,
      error: ctx.refresh.error
    },
    ha: { state: ha, last_seen_s: seen, last_ip: ctx.lastAuthIp },
    activity: {
      token_reads: ctx.tokenReads,
      last_token_read_s: ago(ctx.lastTokenRead),
      refused: ctx.refused,
      last_refused_ip: ctx.lastRefusedIp
    },
    paired: ctx.paired
  };
}

module.exports = {
  ALPHABET,
  SECRET_LEN,
  MAX_FAILURES,
  LOCKOUT_MS,
  secretFromBytes,
  isValidSecret,
  newSecret,
  display,
  ctEq,
  validToken,
  parseSessionText,
  parseRemainSession,
  errorBody,
  createContext,
  respond,
  doRefresh,
  autoTick,
  setAuto,
  REFRESH_MIN_MS,
  RENEW_BELOW_HOURS,
  statusView,
  cleanIp,
  CONNECTED_WINDOW_S
};
