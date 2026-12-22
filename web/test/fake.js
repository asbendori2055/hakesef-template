/* Local test only: a stand-in for Telegram and for the server, so web/dist runs in a desktop browser.
 * ?tg=0 no Telegram; ?old=1 an opening older than a day; ?revoke=1 the server forgets the device after the first load.
 * ?fail=<op>:<how>[,<op>:<how>] a failure for one operation (op * = every one): down (no answer at all), timeout (never answers; the page's
 * timeout is 0.6 s here), html (the server's HTML error page), auth (the uniform refusal: bad signature, unknown key), busy / server (an error code).
 * ?failn=N fails only the first N calls of that op (default: every call). */
(function () {
  var q = new URLSearchParams(location.search), now = Math.floor(Date.now() / 1000);
  if (q.get('tg') !== '0') window.Telegram = { WebApp: { initData: 'auth_date=' + (q.get('old') ? now - 90000 : now) + '&hash=test', platform: 'test', version: '8.0',
    ready: function () {}, expand: function () {}, close: function () { document.title = 'closed'; },
    isVersionAtLeast: function () { return true; }, setHeaderColor: function () {}, setBackgroundColor: function () {}, setBottomBarColor: function () {}, openLink: function (u) { window.__FAKE__.opened = u; }, addToHomeScreen: function () { window.__FAKE__.home = (window.__FAKE__.home || 0) + 1; },
    viewportHeight: innerHeight, viewportStableHeight: innerHeight, onEvent: function () {},
    BackButton: { visible: false, onClick: function (f) { this.f = f; }, show: function () { this.visible = true; }, hide: function () { this.visible = false; } },
    SettingsButton: { visible: false, onClick: function (f) { this.f = f; }, show: function () { this.visible = true; }, hide: function () { this.visible = false; } } } };
  window.HK_CONFIG = { API_URL: 'https://script.google.com/macros/s/TEST/exec', PAGE_VER: 1 };
  var FAIL = {}; (q.get('fail') || '').split(',').forEach(function (x) { var p = x.split(':'); if (p[1]) FAIL[p[0]] = { how: p[1], left: +q.get('failn') || Infinity }; });
  window.HK_CONFIG.TIMEOUT = 600; // the fake answers in 0.12 s; a 'timeout' failure must not keep a test waiting 20 s
  var S = window.__FAKE__ = { approvedHash: null, pending: null, checks: 0, calls: [], loads: 0, devices: [
    { id: 'cur00001', label: 'test 8.0', created: '2026-12-19T10:00:00.000Z', seen: '2026-12-19', current: true },
    { id: 'aaa00002', label: 'ios 8.0', created: '2026-12-01T10:00:00.000Z', seen: '2026-12-15', current: false },
    { id: 'bbb00003', label: 'android 7.10', created: '2026-11-20T10:00:00.000Z', seen: '2026-11-21', current: false }] };
  S.fail = FAIL; // a test can add a failure after the first load: __FAKE__.fail.saveTx = { how: 'timeout', left: 9 }
  function sha(t) { return crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)).then(function (h) { return Array.prototype.map.call(new Uint8Array(h), function (x) { return (x + 256).toString(16).slice(1); }).join(''); }); }
  var reply = function (o) { return new Response(JSON.stringify(o), { status: 200 }); };
  window.fetch = function (url, o) {
    var b = JSON.parse(o.body); S.calls.push(b.op + (b.rid ? ':rid' : ''));
    var F = FAIL[b.op] || FAIL['*'];
    if (F && F.left-- > 0) {
      if (F.how === 'down') return new Promise(function (r, no) { setTimeout(function () { no(new TypeError('Failed to fetch')); }, 60); });
      if (F.how === 'timeout') return new Promise(function (r, no) { if (o.signal) o.signal.addEventListener('abort', function () { var e = new Error('aborted'); e.name = 'AbortError'; no(e); }); });
      if (F.how === 'html') return Promise.resolve(new Response('<html><body>Service unavailable</body></html>', { status: 503 }));
      if (F.how === 'auth') return Promise.resolve(reply({ ok: false }));
      return Promise.resolve(reply({ ok: false, err: F.how }));
    }
    return new Promise(function (r) { setTimeout(r, 120); }).then(function () { return b.key ? sha(b.key) : null; }).then(function (h) {
      if (b.op === 'enrollStart') { S.pending = b.args.h; return reply({ ok: true, v: 1, data: null }); }
      if (b.op === 'enrollCheck') { if (h === S.pending && ++S.checks >= 2) { S.approvedHash = h; S.pending = null; } return reply({ ok: true, v: 1, data: { state: h === S.approvedHash ? 'approved' : h === S.pending ? 'pending' : 'none' } }); }
      if (h !== S.approvedHash && !q.get('known')) return reply({ ok: false });
      if (b.op === 'getData') { S.loads++; if (q.get('revoke') && S.loads > 1) return reply({ ok: false }); var d = window.__PREVIEW_MOCK__.getData(); d.api = { ver: 1, minPage: 1 }; return reply({ ok: true, v: 1, data: d }); }
      if (b.op === 'listDevices') return reply({ ok: true, v: 1, data: S.devices.map(function (d) { return Object.assign({}, d); }) });
      if (b.op === 'revokeDevice') { var had = S.devices.length; S.devices = S.devices.filter(function (d) { return d.id !== b.args.id; }); if (b.args.id === 'cur00001') S.approvedHash = 'gone'; return reply(had === S.devices.length ? { ok: false, err: 'not_found' } : { ok: true, v: 1, data: 'ok' }); }
      if (b.op === 'revokeAll') { S.devices = S.devices.filter(function (d) { return d.current; }); return reply({ ok: true, v: 1, data: { left: S.devices.length } }); }
      if (b.op === 'addManual') return reply({ ok: true, v: 1, data: { id: 'manual-1' } });
      return reply({ ok: true, v: 1, data: 'ok' });
    });
  };
})();
