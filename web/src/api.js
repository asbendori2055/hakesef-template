/* The data layer of the Telegram page: one POST (text/plain, so no preflight) to the Apps Script web app.
 * HK.call(op, args) -> Promise of data. Errors carry .code: 'auth' (the uniform {"ok":false}), a server code
 * (busy, bad_request, not_found, server, reauth), 'timeout' or 'offline'.
 * It also stands in for google.script.run, so dashboard/Index.html runs here unchanged. */
(function () {
  var C = window.HK_CONFIG || {}, HK = window.HK = window.HK || {};
  var KEY = 'hk_dk', TIMEOUT = C.TIMEOUT || 20000; // TIMEOUT in config only for the tests
  var WRITES = { saveTx: 1, saveName: 1, saveSub: 1, addManual: 1, saveSettings: 1, saveGoal: 1, deleteGoal: 1, revokeDevice: 1, revokeAll: 1 };

  HK.key = function () { try { return localStorage.getItem(KEY) || ''; } catch (e) { return ''; } };
  HK.setKey = function (k) { try { localStorage.setItem(KEY, k); } catch (e) {} };
  /** Everything this page keeps on the device: the key and the last data. Used when the server no longer knows the device. */
  HK.forget = function () { try { localStorage.removeItem(KEY); localStorage.removeItem('hk_data'); } catch (e) {} };
  HK.uuid = function () {
    if (crypto.randomUUID) return crypto.randomUUID();
    var b = crypto.getRandomValues(new Uint8Array(16)); b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
    var h = Array.prototype.map.call(b, function (x) { return (x + 256).toString(16).slice(1); }).join('');
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
  };
  function fail(code) { var e = new Error(code); e.code = code; return e; }

  function post(body) {
    var ctl = window.AbortController ? new AbortController() : null, timer = setTimeout(function () { if (ctl) ctl.abort(); }, TIMEOUT);
    return fetch(C.API_URL, { method: 'POST', body: body, redirect: 'follow', cache: 'no-store', signal: ctl ? ctl.signal : undefined })
      .then(function (r) { return r.text(); }, function (e) { throw fail(e && e.name === 'AbortError' ? 'timeout' : navigator.onLine === false ? 'offline' : 'offline'); })
      .then(function (t) { clearTimeout(timer); var j = null; try { j = JSON.parse(t); } catch (e) {} if (!j || typeof j !== 'object') throw fail('server'); return j; },
            function (e) { clearTimeout(timer); throw e; });
  }

  HK.call = function (op, args) {
    var q = { v: 1, op: op, initData: (window.Telegram && Telegram.WebApp && Telegram.WebApp.initData) || '', key: HK.key(), args: args || {} };
    if (WRITES[op]) q.rid = HK.uuid(); // the same rid on the retry: the server writes once and answers the first answer again
    var body = JSON.stringify(q), tries = WRITES[op] ? 2 : 1;
    var go = function () {
      return post(body).then(function (j) {
        if (j.ok === true) return j.data;
        if (!j.err) throw fail('auth');
        throw fail(j.err);
      }, function (e) {
        if (--tries > 0 && (e.code === 'timeout' || e.code === 'offline')) return go();
        throw e;
      });
    };
    return go();
  };

  // ---------- google.script.run, for dashboard/Index.html ----------
  // the dashboard's calls and their arguments, mapped to the API's named arguments
  var MAP = {
    getData: function () { return {}; },
    saveTx: function (o) { return o; },
    saveName: function (raw, name) { return { raw: raw, name: name }; },
    saveSub: function (name, status, amount) { return { name: name, status: status, amount: amount }; },
    addManual: function (p) { return p; },
    saveGoal: function (o) { return o; }
  };
  var UNWRAP = { addManual: function (d) { return d && d.id; } }; // the API answers {id}, Code.gs answered the bare id
  function runner(ok, bad) {
    var r = {
      withSuccessHandler: function (f) { return runner(f, bad); },
      withFailureHandler: function (f) { return runner(ok, f); }
    };
    Object.keys(MAP).forEach(function (op) {
      r[op] = function () {
        var args = MAP[op].apply(null, arguments);
        HK.call(op, args).then(function (d) {
          if (op === 'getData') HK.onData && HK.onData(d);
          if (ok) ok(UNWRAP[op] ? UNWRAP[op](d) : d);
        }, function (e) {
          if (e.code === 'auth') { HK.onAuthLost && HK.onAuthLost(); return; } // the screen changes; the dashboard is not told
          var T = window.HK_TXT || { err: {} }, msg = T.err[e.code] || T[e.code] || T.err.server;
          if (bad) bad({ message: msg, code: e.code });
        });
      };
    });
    return r;
  }
  HK.installRun = function () { window.google = window.google || {}; google.script = { run: runner(null, null) }; };
})();
