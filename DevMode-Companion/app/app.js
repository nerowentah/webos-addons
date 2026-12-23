// The status screen: polls the companion service over luna and shows what it reports.
// Press OK to show the pairing code for 30 seconds (it stays hidden once Home Assistant is paired).
// Green renews the Developer Mode session if less than 900 h is left; Yellow turns the automatic renewal on or off.
(function () {
  'use strict';
  var BASE = 'luna://org.webosbrew.devmodecompanion.service/';
  var REVEAL_MS = 30000;
  var NOTE_MS = 10000;
  var grid = document.getElementById('grid');
  var sub = document.getElementById('sub');
  var code = null; // {text, until}
  var renewNote = null; // {text, until}: the answer to the Green key
  var last = null;
  var pending = [];

  // done(answer, raw): answer is null unless the call succeeded; raw also carries a refusal.
  function call(method, done) {
    if (typeof window.PalmServiceBridge !== 'function') {
      done(null);
      return;
    }
    var bridge = new window.PalmServiceBridge();
    pending.push(bridge); // keep it referenced until it answers
    var finish = function (answer) {
      var i = pending.indexOf(bridge);
      if (i !== -1) pending.splice(i, 1);
      done(answer && answer.returnValue ? answer : null, answer);
    };
    var timer = setTimeout(function () {
      finish(null);
    }, 4000);
    bridge.onservicecallback = function (message) {
      clearTimeout(timer);
      var answer = null;
      try {
        answer = JSON.parse(message);
      } catch (e) {
        /* not JSON */
      }
      finish(answer);
    };
    try {
      bridge.call(BASE + method, '{}');
    } catch (e) {
      clearTimeout(timer);
      finish(null);
    }
  }

  function span(text, cls) {
    var s = document.createElement('span');
    s.className = cls || '';
    s.textContent = text;
    return s;
  }

  function row(card, key, value, pill) {
    var r = document.createElement('div');
    r.className = 'row';
    r.appendChild(span(key, 'k'));
    r.appendChild(pill ? span(value, 'pill ' + pill) : span(value));
    card.appendChild(r);
  }

  function card(title, wide) {
    var c = document.createElement('div');
    c.className = 'card' + (wide ? ' wide' : '');
    var h = document.createElement('h2');
    h.textContent = title;
    c.appendChild(h);
    grid.appendChild(c);
    return c;
  }

  function ago(seconds) {
    if (seconds === null || seconds === undefined) return 'never';
    if (seconds < 60) return seconds + ' s ago';
    if (seconds < 3600) return Math.floor(seconds / 60) + ' min ago';
    if (seconds < 86400) return Math.floor(seconds / 3600) + ' h ago';
    return Math.floor(seconds / 86400) + ' d ago';
  }

  var SERVICE = {
    listening: ['Running', 'ok'],
    starting: ['Starting', 'warn'],
    port_in_use: ['Port in use', 'bad'],
    error: ['Error', 'bad']
  };
  var DEVMODE = {
    on: ['On', 'ok'],
    off: ['Off', 'bad'],
    unreadable: ['Cannot read', 'warn']
  };
  var HA = {
    connected: ['Connected', 'ok'],
    paired_idle: ['Paired, not connected', 'warn'],
    waiting: ['Waiting for Home Assistant', 'idle']
  };

  function render(v) {
    grid.textContent = '';
    if (v === null) {
      sub.textContent =
        'The service is not answering. Close this app and open it again.';
      var c0 = card('Service', true);
      row(c0, 'State', 'Stopped', 'bad');
      return;
    }
    sub.textContent = v.url
      ? 'Home Assistant connects to ' + v.url
      : "Waiting for the first connection to learn this TV's address";

    var s = card('Service');
    var sv = SERVICE[v.service.state] || ['Unknown', 'warn'];
    row(s, 'State', sv[0], sv[1]);
    row(s, 'Port', String(v.service.port));
    row(s, 'Running for', Math.floor(v.service.uptime_s / 60) + ' min');
    row(
      s,
      'Memory',
      v.service.rss_kb === null
        ? 'unknown'
        : Math.round(v.service.rss_kb / 1024) + ' MB'
    );

    var a = card('This TV');
    row(
      a,
      'Address',
      v.addresses.length ? v.addresses.join(', ') : 'not known yet'
    );
    var dm = DEVMODE[v.devmode] || ['Unknown', 'warn'];
    row(a, 'Developer Mode', dm[0], dm[1]);
    row(
      a,
      'Time left',
      v.remain_hours === null
        ? 'not available on this TV'
        : v.remain_hours +
            ' h' +
            (v.remain_source === 'lg-server' ? ' (LG server)' : '')
    );
    if (v.refresh) {
      var rf = v.refresh;
      var note = renewNote && renewNote.until > Date.now() ? renewNote : null;
      row(
        a,
        'Auto-renew',
        rf.auto ? 'On (Yellow key)' : 'Off (Yellow key)',
        rf.auto ? 'ok' : 'idle'
      );
      row(
        a,
        'Last renew',
        busy
          ? 'working...'
          : note
            ? note.text
            : rf.last_s === null
              ? 'never (Green key renews below 900 h)'
              : ago(rf.last_s) +
                (rf.ok === false ? ' - failed: ' + rf.error : ''),
        rf.ok === false && !note ? 'bad' : undefined
      );
    }

    var h = card('Home Assistant');
    var st = HA[v.ha.state] || ['Unknown', 'warn'];
    row(h, 'State', st[0], st[1]);
    row(h, 'Server address', v.ha.last_ip || 'none yet');
    row(h, 'Last contact', ago(v.ha.last_seen_s));

    var act = card('Activity');
    row(act, 'Token reads', String(v.activity.token_reads));
    row(act, 'Last token read', ago(v.activity.last_token_read_s));
    row(
      act,
      'Refused attempts',
      v.activity.refused
        ? v.activity.refused + ' (last from ' + v.activity.last_refused_ip + ')'
        : 'none',
      v.activity.refused ? 'warn' : ''
    );

    var p = card('Pairing code', true);
    if (code && code.until > Date.now()) {
      var big = document.createElement('div');
      big.className = 'code';
      big.textContent = code.text;
      p.appendChild(big);
      p.appendChild(
        span(
          'Enter it without the dashes as app_secret in the LG DevMode add-on. Hidden again in ' +
            Math.ceil((code.until - Date.now()) / 1000) +
            ' s.',
          'note'
        )
      );
    } else if (v.paired) {
      p.appendChild(
        span('Paired. Press OK to show the code for 30 seconds.', 'note')
      );
    } else {
      p.appendChild(
        span(
          'Press OK to show the code, then enter it as app_secret in the LG DevMode add-on.',
          'note'
        )
      );
    }
  }

  var busy = false;

  function act(method) {
    if (busy) return;
    busy = true;
    call(method, function (answer, raw) {
      busy = false;
      if (method === 'refresh') {
        renewNote =
          raw && raw.error === 'not_needed'
            ? {
                text:
                  'Not needed, ' +
                  Math.round(raw.remain_hours * 10) / 10 +
                  ' h left',
                until: Date.now() + NOTE_MS
              }
            : null;
      }
      refresh();
    });
  }

  function refresh() {
    call('status', function (v) {
      last = v;
      render(v);
    });
  }

  // Back (461 on the remote, Escape in a browser) leaves the app; the service keeps running.
  function exitApp() {
    try {
      window.close();
    } catch (e) {
      /* fall through */
    }
    if (window.webOS && typeof window.webOS.platformBack === 'function') {
      window.webOS.platformBack();
    }
  }

  document.addEventListener('keydown', function (e) {
    if (e.keyCode === 461 || e.keyCode === 27) {
      e.preventDefault();
      exitApp();
      return;
    }
    if (e.keyCode === 404) return act('refresh'); // Green: renew the session if it is below 900 h
    if (e.keyCode === 405) return act('auto'); // Yellow: auto-renew on / off
    if (e.keyCode !== 13) return;
    call('pairing', function (answer) {
      if (answer && answer.secret) {
        code = { text: answer.secret, until: Date.now() + REVEAL_MS };
        render(last);
      }
    });
  });

  refresh();
  setInterval(refresh, 2000);
})();
