'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const core = require('../lib/core');
const { createSource } = require('../lib/sources');
const { createServer } = require('../lib/server');

const SECRET = 'ABCDEFGHJKLM';
const TOKEN = 'T'.repeat(40);

function fakeSource(state, hours) {
  return {
    token: async () =>
      state === 'present' ? { state, token: TOKEN } : { state },
    remainHours: async () => (hours === undefined ? 980.2 : hours),
    webos: async () => '6.1.0'
  };
}

function ctxFor(state, hours, clock) {
  return core.createContext({
    secret: SECRET,
    source: fakeSource(state, hours),
    now: clock || Date.now,
    rss: () => 4096
  });
}

function listen(ctx) {
  return new Promise((resolve) => {
    const server = createServer(ctx);
    server.listen(0, '127.0.0.1', () =>
      resolve({ server, port: server.address().port })
    );
  });
}

function request(port, path, headers, method) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        port,
        host: '127.0.0.1',
        path,
        method: method || 'GET',
        headers: headers || {},
        agent: false
      },
      (res) => {
        let body = '';
        res.on('data', (d) => {
          body += d;
        });
        res.on('end', () => resolve({ status: res.statusCode, body }));
      }
    );
    req.on('error', reject);
    req.end();
  });
}

test('secrets use the alphabet and compare in full', () => {
  const s = core.newSecret();
  assert.ok(core.isValidSecret(s));
  assert.ok(!core.isValidSecret('ABCDEFGHJKLO'));
  assert.strictEqual(core.display(SECRET), 'ABCD-EFGH-JKLM');
  assert.ok(core.ctEq('abc', 'abc'));
  assert.ok(!core.ctEq('abc', 'abx'));
  assert.ok(!core.ctEq('abc', 'abcd'));
  assert.ok(core.ctEq('', ''));
});

test('parses session times like the other backends', () => {
  assert.strictEqual(core.parseSessionText('980h:12m', 0), 980.2);
  assert.strictEqual(core.parseSessionText('5h:60m', 0), null);
  assert.strictEqual(core.parseSessionText('garbage', 0), null);
  assert.ok(
    Math.abs(core.parseSessionText('1700036000', 1700000000) - 10) < 0.01
  );
  assert.ok(
    Math.abs(core.parseSessionText('1700036000000', 1700000000) - 10) < 0.01
  );
  assert.strictEqual(core.parseSessionText('12345', 0), null);
  assert.strictEqual(
    core.parseRemainSession({ remainSession: '7h:30m' }, 0),
    7.5
  );
  assert.strictEqual(core.parseRemainSession({ returnValue: false }, 0), null);
});

test('stats never carry the token', async () => {
  const r = await core.respond(ctxFor('present'), {
    path: '/v1/stats',
    bearer: null
  });
  assert.strictEqual(r.status, 200);
  const body = JSON.parse(r.body);
  assert.deepStrictEqual(
    [
      body.v,
      body.mode,
      body.webos,
      body.devmode,
      body.remain_hours,
      body.token_present,
      body.rss_kb,
      body.last_error
    ],
    [1, 'js', '6.1.0', true, 980.2, true, 4096, null]
  );
  assert.ok(!r.body.includes(TOKEN));
});

test('token needs the secret and maps states', async () => {
  const ok = await core.respond(ctxFor('present'), {
    path: '/v1/token',
    bearer: SECRET
  });
  assert.deepStrictEqual([ok.status, JSON.parse(ok.body).token], [200, TOKEN]);
  assert.strictEqual(
    (await core.respond(ctxFor('present'), { path: '/v1/token', bearer: null }))
      .status,
    401
  );
  assert.strictEqual(
    (
      await core.respond(ctxFor('present'), {
        path: '/v1/token',
        bearer: 'WRONG'
      })
    ).status,
    401
  );
  const off = await core.respond(ctxFor('absent'), {
    path: '/v1/token',
    bearer: SECRET
  });
  assert.deepStrictEqual(
    [off.status, JSON.parse(off.body).error],
    [404, 'no_token']
  );
  const blind = await core.respond(ctxFor('unreadable'), {
    path: '/v1/token',
    bearer: SECRET
  });
  assert.deepStrictEqual(
    [blind.status, JSON.parse(blind.body).error],
    [404, 'token_unavailable']
  );
  const stats = JSON.parse(
    (
      await core.respond(ctxFor('unreadable', null), {
        path: '/v1/stats',
        bearer: null
      })
    ).body
  );
  assert.deepStrictEqual(
    [stats.devmode, stats.token_present, stats.remain_hours, stats.last_error],
    [null, false, null, 'token unreadable']
  );
});

test('five wrong secrets lock for a minute, then release', async () => {
  let t = 1000000;
  const ctx = ctxFor('present', 1, () => t);
  for (let i = 0; i < 5; i++)
    assert.strictEqual(
      (await core.respond(ctx, { path: '/v1/token', bearer: 'WRONG' })).status,
      401
    );
  assert.strictEqual(
    (await core.respond(ctx, { path: '/v1/token', bearer: SECRET })).status,
    429
  );
  t += 59000;
  assert.strictEqual(
    (await core.respond(ctx, { path: '/v1/token', bearer: SECRET })).status,
    429
  );
  t += 2000;
  assert.strictEqual(
    (await core.respond(ctx, { path: '/v1/token', bearer: SECRET })).status,
    200
  );
});

test('stats count the token reads, never the token', async () => {
  let t = 5000000;
  const ctx = ctxFor('present', 1, () => t);
  let s = JSON.parse(
    (await core.respond(ctx, { path: '/v1/stats', bearer: null })).body
  );
  assert.deepStrictEqual([s.token_reads, s.last_token_read_s], [0, null]);
  await core.respond(ctx, { path: '/v1/token', bearer: 'WRONG' });
  await core.respond(ctx, { path: '/v1/token', bearer: SECRET });
  t += 7000;
  s = JSON.parse(
    (await core.respond(ctx, { path: '/v1/stats', bearer: null })).body
  );
  assert.deepStrictEqual([s.token_reads, s.last_token_read_s], [1, 7]);
  const off = ctxFor('absent');
  await core.respond(off, { path: '/v1/token', bearer: SECRET });
  assert.strictEqual(
    JSON.parse(
      (await core.respond(off, { path: '/v1/stats', bearer: null })).body
    ).token_reads,
    0
  );
});

test('ping needs the secret, reads no token and marks the contact', async () => {
  let t = 9000000;
  let pairedCalls = 0;
  const ctx = core.createContext({
    secret: SECRET,
    source: fakeSource('present'),
    now: () => t,
    rss: () => 1,
    onPaired: () => {
      pairedCalls++;
    }
  });
  const bad = await core.respond(ctx, {
    path: '/v1/ping',
    bearer: 'WRONG',
    ip: '::ffff:10.0.0.9'
  });
  assert.strictEqual(bad.status, 401);
  assert.deepStrictEqual(
    [ctx.refused, ctx.lastRefusedIp, ctx.paired],
    [1, '10.0.0.9', false]
  );
  const ok = await core.respond(ctx, {
    path: '/v1/ping',
    bearer: SECRET,
    ip: '::ffff:172.16.10.45'
  });
  assert.deepStrictEqual([ok.status, ok.body], [200, '{"ok":true}']);
  await core.respond(ctx, {
    path: '/v1/ping',
    bearer: SECRET,
    ip: '172.16.10.45'
  });
  assert.deepStrictEqual(
    [ctx.tokenReads, ctx.paired, pairedCalls, ctx.lastAuthIp],
    [0, true, 1, '172.16.10.45']
  );
  const s = JSON.parse(
    (await core.respond(ctx, { path: '/v1/stats', bearer: null })).body
  );
  assert.strictEqual(s.paired_contact_s, 0);
  assert.ok(
    !JSON.stringify(s).includes('172.16.10.45'),
    'no client address in stats'
  );
});

test('ping failures lock like token failures', async () => {
  const ctx = ctxFor('present');
  for (let i = 0; i < 5; i++)
    await core.respond(ctx, {
      path: '/v1/ping',
      bearer: 'WRONG',
      ip: '1.2.3.4'
    });
  assert.strictEqual(
    (
      await core.respond(ctx, {
        path: '/v1/ping',
        bearer: SECRET,
        ip: '1.2.3.4'
      })
    ).status,
    429
  );
  assert.strictEqual(
    (
      await core.respond(ctx, {
        path: '/v1/token',
        bearer: SECRET,
        ip: '1.2.3.4'
      })
    ).status,
    429
  );
});

test('the status view walks waiting -> connected -> paired_idle', async () => {
  let t = 20000000;
  const ctx = core.createContext({
    secret: SECRET,
    source: fakeSource('present'),
    now: () => t,
    rss: () => 2048,
    port: 9981,
    addresses: () => ['172.16.10.15']
  });
  let v = await core.statusView(ctx);
  assert.deepStrictEqual(
    [v.ha.state, v.paired, v.service.state, v.url, v.devmode],
    ['waiting', false, 'starting', 'http://172.16.10.15:9981', 'on']
  );
  ctx.listening.state = 'listening';
  await core.respond(ctx, {
    path: '/v1/ping',
    bearer: SECRET,
    ip: '::ffff:172.16.10.45',
    localIp: '::ffff:172.16.10.15'
  });
  t += 10000;
  v = await core.statusView(ctx);
  assert.deepStrictEqual(
    [v.ha.state, v.ha.last_seen_s, v.ha.last_ip, v.paired, v.service.state],
    ['connected', 10, '172.16.10.45', true, 'listening']
  );
  assert.deepStrictEqual(
    v.addresses,
    ['172.16.10.15'],
    'the local address is not listed twice'
  );
  t += core.CONNECTED_WINDOW_S * 1000;
  v = await core.statusView(ctx);
  assert.deepStrictEqual(
    [v.ha.state, v.ha.last_seen_s > core.CONNECTED_WINDOW_S],
    ['paired_idle', true]
  );
});

test('the status view falls back to the address the TV was reached on, and shows refused attempts', async () => {
  const ctx = core.createContext({
    secret: SECRET,
    source: fakeSource('unreadable', null),
    rss: () => 1,
    port: 9981,
    addresses: () => []
  });
  assert.strictEqual((await core.statusView(ctx)).url, null);
  await core.respond(ctx, {
    path: '/v1/token',
    bearer: 'WRONG',
    ip: '9.9.9.9',
    localIp: '::ffff:172.16.10.15'
  });
  const v = await core.statusView(ctx);
  assert.deepStrictEqual(
    [
      v.url,
      v.devmode,
      v.remain_hours,
      v.activity.refused,
      v.activity.last_refused_ip
    ],
    ['http://172.16.10.15:9981', 'unreadable', null, 1, '9.9.9.9']
  );
});

test('a missing secret is not counted as a guess', async () => {
  const ctx = ctxFor('present');
  for (let i = 0; i < 10; i++)
    await core.respond(ctx, { path: '/v1/token', bearer: null });
  assert.strictEqual(
    (await core.respond(ctx, { path: '/v1/token', bearer: SECRET })).status,
    200
  );
});

test('sources read files and luna, with a cache', async () => {
  let reads = 0;
  let lunaCalls = 0;
  const files = {
    '/t': TOKEN + '\n',
    '/s': '7h:30m',
    '/o': '{"webos_release":"6.2.1"}'
  };
  const readFile = (f, enc, cb) => {
    reads++;
    if (f in files) cb(null, files[f]);
    else cb(Object.assign(new Error('x'), { code: 'ENOENT' }));
  };
  let clock = 0;
  const src = createSource({
    readFile,
    tokenFile: '/t',
    sessionFile: '/s',
    osInfoFile: '/o',
    now: () => clock,
    callLuna: async () => {
      lunaCalls++;
      return { remainSession: '980h:12m' };
    }
  });
  assert.deepStrictEqual(await src.token(), { state: 'present', token: TOKEN });
  assert.strictEqual(await src.remainHours(), 980.2);
  assert.strictEqual(await src.remainHours(), 980.2);
  assert.strictEqual(lunaCalls, 1, 'second call is cached');
  clock += 11000;
  assert.strictEqual(await src.remainHours(), 980.2);
  assert.strictEqual(lunaCalls, 2);
  assert.strictEqual(await src.webos(), '6.2.1');
  const none = createSource({
    readFile,
    tokenFile: '/nope',
    sessionFile: '/nope',
    osInfoFile: '/nope'
  });
  assert.deepStrictEqual(await none.token(), { state: 'unreadable' });
  assert.strictEqual(await none.remainHours(), null);
  assert.strictEqual(await none.webos(), null);
  files['/t'] = '  ';
  assert.deepStrictEqual(await src.token(), { state: 'absent' });
  files['/t'] = 'not a token!';
  assert.deepStrictEqual(await src.token(), { state: 'unreadable' });
  const fallback = createSource({
    readFile,
    sessionFile: '/s',
    callLuna: async () => null
  });
  assert.strictEqual(await fallback.remainHours(), 7.5);
});

test('LG server answer: HHH:MM:SS, fallback only, cached, failures are null', async () => {
  assert.strictEqual(core.parseSessionText('999:30:00', 0), 999.5);
  assert.strictEqual(core.parseSessionText('999:60:00', 0), null);
  const files = { '/t': TOKEN };
  const readFile = (f, enc, cb) =>
    f in files
      ? cb(null, files[f])
      : cb(Object.assign(new Error('x'), { code: 'ENOENT' }));
  let calls = 0;
  let clock = 0;
  let answer = '{"result":"success","errorCode":"200","errorMsg":"999:34:51"}';
  const src = createSource({
    readFile,
    tokenFile: '/t',
    sessionFile: '/nope',
    now: () => clock,
    callLuna: async () => null,
    fetchLg: async (token) => {
      calls++;
      assert.strictEqual(token, TOKEN);
      return answer;
    }
  });
  assert.strictEqual(Math.round((await src.remainHours()) * 100) / 100, 999.58);
  assert.strictEqual(src.remainSource(), 'lg-server');
  clock += 11000;
  await src.remainHours();
  assert.strictEqual(calls, 1, 'LG is asked at most every 10 minutes');
  clock += 600000;
  answer =
    '{"result":"fail","errorCode":"ERR_005","errorMsg":"Check user session"}';
  assert.strictEqual(await src.remainHours(), null);
  clock += 700000;
  answer = 'not json';
  assert.strictEqual(await src.remainHours(), null);
  const noToken = createSource({
    readFile,
    tokenFile: '/nope',
    sessionFile: '/nope',
    fetchLg: async () => {
      throw new Error('must not be called without a token');
    }
  });
  assert.strictEqual(await noToken.remainHours(), null);
});

test('the http shell enforces the limits', async () => {
  const { server, port } = await listen(ctxFor('present'));
  try {
    assert.strictEqual((await request(port, '/v1/health')).status, 200);
    assert.strictEqual(
      (
        await request(port, '/v1/token?x=1', {
          Authorization: 'Bearer ' + SECRET
        })
      ).status,
      200
    );
    assert.strictEqual(
      (await request(port, '/v1/stats', {}, 'POST')).status,
      405
    );
    assert.strictEqual(
      (await request(port, '/v1/stats', { 'Content-Length': '4' })).status,
      400
    );
    assert.strictEqual(
      (await request(port, '/v1/stats', { 'X-Pad': 'a'.repeat(5000) })).status,
      431
    );
    assert.strictEqual((await request(port, '/nope')).status, 404);
  } finally {
    server.close();
  }
});

function refreshCtx(refresh, hours, clock) {
  const src = fakeSource('present', hours);
  src.refresh = refresh;
  return core.createContext({
    secret: SECRET,
    source: src,
    now: clock || (() => 5000),
    rss: () => 4096
  });
}

test('refresh: source calls LG reset, parses the answer, clears the caches', async () => {
  assert.deepStrictEqual(
    core.parseSessionText('999:00:00', 0) === 999 &&
      require('../lib/sources').parseResetAnswer(
        '{"result":"success","errorMsg":"999:00:00"}'
      ),
    { ok: true, hours: 999 }
  );
  const { parseResetAnswer } = require('../lib/sources');
  assert.strictEqual(parseResetAnswer('{"result":"fail"}').ok, false);
  assert.strictEqual(parseResetAnswer('nope').ok, false);
  assert.strictEqual(parseResetAnswer(null).ok, false);

  const readFile = (f, enc, cb) =>
    f === '/t' ? cb(null, TOKEN) : cb(new Error('x'));
  let answer = '{"result":"success","errorMsg":"999:00:00"}';
  const seen = [];
  const src = createSource({
    readFile,
    tokenFile: '/t',
    resetLg: async (t) => {
      seen.push(t);
      return answer;
    }
  });
  assert.deepStrictEqual(await src.refresh(), {
    ok: true,
    error: null,
    hours: 999
  });
  assert.deepStrictEqual(seen, [TOKEN]);
  answer = '{"result":"fail"}';
  assert.strictEqual((await src.refresh()).error, 'lg_refused');
  const none = createSource({
    readFile,
    tokenFile: '/nope',
    resetLg: async () => {
      throw new Error('no token, no call');
    }
  });
  assert.strictEqual((await none.refresh()).ok, false);
});

test('refresh: throttled, serialised, recorded; no token in any answer', async () => {
  let clock = 1000;
  let calls = 0;
  const ctx = refreshCtx(
    async () => {
      calls++;
      return { ok: true, error: null, hours: 999 };
    },
    899.9,
    () => clock
  );
  assert.strictEqual((await core.doRefresh(ctx)).ok, true);
  assert.strictEqual((await core.doRefresh(ctx)).error, 'too_soon');
  clock += core.REFRESH_MIN_MS;
  assert.strictEqual((await core.doRefresh(ctx)).ok, true);
  assert.strictEqual(calls, 2);
  assert.strictEqual(ctx.refresh.ok, true);

  const view = JSON.stringify(await core.statusView(ctx));
  const stat = JSON.stringify(
    JSON.parse((await core.respond(ctx, { path: '/v1/stats' })).body)
  );
  assert.ok(!view.includes(TOKEN) && !stat.includes(TOKEN));
  assert.ok(stat.includes('"last_refresh_ok":true'));

  const slow = refreshCtx(
    () => new Promise((r) => setTimeout(() => r({ ok: true, hours: 1 }), 20)),
    899.9
  );
  const [a, b] = await Promise.all([
    core.doRefresh(slow),
    core.doRefresh(slow)
  ]);
  assert.deepStrictEqual([a.ok, b.error], [true, 'busy']);

  const failing = refreshCtx(
    async () => ({ ok: false, error: 'lg_refused' }),
    5
  );
  await core.doRefresh(failing);
  assert.strictEqual(failing.refresh.error, 'lg_refused');
  assert.strictEqual(
    (await core.statusView(failing)).refresh.error,
    'lg_refused'
  );
});

test('refresh: auto renews only with a known time and only when on', async () => {
  let calls = 0;
  const f = async () => {
    calls++;
    return { ok: true, error: null, hours: 999 };
  };
  const unknown = refreshCtx(f, null);
  await core.autoTick(unknown);
  assert.strictEqual(calls, 0);
  assert.deepStrictEqual(
    [unknown.refresh.lastAt, unknown.refresh.ok, unknown.refresh.error],
    [0, null, null]
  );
  const low = refreshCtx(f, 10);
  assert.strictEqual((await core.autoTick(low)).ok, true);
  const off = refreshCtx(f, 10);
  let saved = null;
  off.refresh.onAuto = (v) => {
    saved = v;
  };
  core.setAuto(off, false);
  assert.strictEqual(saved, false);
  assert.strictEqual(await core.autoTick(off), null);
  assert.strictEqual(calls, 1);
});

const RENEW_PATHS = {
  autoTick: (ctx) => core.autoTick(ctx),
  doRefresh: (ctx) => core.doRefresh(ctx),
  route: (ctx) => core.respond(ctx, { path: '/v1/refresh', bearer: SECRET })
};

test('refresh: every path renews below 900 h and never at 900 h or more', async () => {
  for (const name of Object.keys(RENEW_PATHS)) {
    for (const [hours, expected] of [
      [899.9, 1],
      [900, 0],
      [985, 0]
    ]) {
      let calls = 0;
      const ctx = refreshCtx(async () => {
        calls++;
        return { ok: true, error: null, hours: 999 };
      }, hours);
      // An earlier failed attempt, long enough ago not to throttle.
      const before = { lastAt: 1000, ok: false, error: 'lg_refused' };
      Object.assign(ctx.refresh, before);
      ctx.now = () => 1000 + core.REFRESH_MIN_MS;
      const out = await RENEW_PATHS[name](ctx);
      const label = name + ' at ' + hours;
      assert.strictEqual(calls, expected, label);
      assert.strictEqual(ctx.refresh.busy, false, label);
      if (expected) {
        assert.strictEqual(ctx.refresh.ok, true, label);
        continue;
      }
      const { lastAt, ok, error } = ctx.refresh;
      assert.deepStrictEqual({ lastAt, ok, error }, before, label);
      if (name === 'route') {
        assert.strictEqual(out.status, 409);
        assert.deepStrictEqual(JSON.parse(out.body), {
          error: 'not_needed',
          remain_hours: hours
        });
      } else {
        assert.deepStrictEqual(out, { ok: false, error: 'not_needed', hours });
      }
    }
  }
});

test('refresh: a manual renewal is allowed while the hours are unknown', async () => {
  const f = async () => ({ ok: true, error: null, hours: 999 });
  assert.strictEqual((await core.doRefresh(refreshCtx(f, null))).ok, true);
  assert.strictEqual(
    (await RENEW_PATHS.route(refreshCtx(f, null))).status,
    200
  );
});

test('refresh: busy covers reading the hours and is cleared when that throws', async () => {
  let calls = 0;
  const ctx = refreshCtx(async () => {
    calls++;
    return { ok: true, error: null, hours: 999 };
  }, 5);
  const remainHours = ctx.source.remainHours;
  let fail;
  ctx.source.remainHours = () =>
    new Promise((resolve, reject) => {
      fail = reject;
    });
  const first = core.doRefresh(ctx);
  assert.strictEqual((await core.doRefresh(ctx)).error, 'busy');
  fail(new Error('x'));
  await assert.rejects(first);
  assert.deepStrictEqual([calls, ctx.refresh.busy], [0, false]);
  ctx.source.remainHours = remainHours;
  assert.strictEqual((await core.doRefresh(ctx)).ok, true);
});

test('POST /v1/refresh: needs the secret, locks out, maps errors, GET refused', async () => {
  const ctx = refreshCtx(
    async () => ({ ok: true, error: null, hours: 999 }),
    5
  );
  const { server, port } = await listen(ctx);
  try {
    const auth = { Authorization: 'Bearer ' + SECRET };
    assert.strictEqual(
      (await request(port, '/v1/refresh', {}, 'POST')).status,
      401
    );
    assert.strictEqual((await request(port, '/v1/refresh', auth)).status, 405);
    const ok = await request(port, '/v1/refresh', auth, 'POST');
    assert.strictEqual(ok.status, 200);
    assert.deepStrictEqual(JSON.parse(ok.body), {
      ok: true,
      remain_hours: 999
    });
    assert.ok(!ok.body.includes(TOKEN));
    assert.strictEqual(
      (await request(port, '/v1/refresh', auth, 'POST')).status,
      429
    );
    assert.strictEqual(
      (await request(port, '/v1/stats', auth, 'POST')).status,
      405
    );
    for (let i = 0; i < core.MAX_FAILURES; i++) {
      await request(
        port,
        '/v1/refresh',
        { Authorization: 'Bearer WRONG' },
        'POST'
      );
    }
    assert.strictEqual(
      (await request(port, '/v1/refresh', auth, 'POST')).status,
      429
    );
  } finally {
    server.close();
  }
});
