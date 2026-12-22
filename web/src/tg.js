/* The Telegram side of the page: decides whether the dashboard may start at all.
 * Order: inside Telegram? -> the opening is less than a day old? -> this device has a key? -> start the dashboard.
 * Nothing of the dashboard (and none of the data kept on the device) runs before these pass. */
(function () {
  var HK = window.HK, T = window.HK_TXT, C = window.HK_CONFIG || {};
  var W = window.Telegram && Telegram.WebApp;
  var app = document.getElementById('app');
  var DAY = 86400, POLL = 4000, POLL_FOR = 11 * 60000;
  // TEST_LIFE_MIN (config.js of a test page only): the opening counts as stale after that many minutes instead of a day,
  // so the expiry can be tested without waiting 24 hours. The server still allows the full day.
  var TEST = C.TEST_LIFE_MIN > 0 && C.TEST_LIFE_MIN < 1440, LIFE = TEST ? C.TEST_LIFE_MIN * 60 + 60 : DAY;

  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  /** One of the page's own screens: a title, a line, and at most one button. */
  function screen(s, onBtn, note) {
    document.documentElement.className = ''; // no entrance animation on these screens
    // the entrance element stays in place (hidden without the class): the dashboard's script looks for it later
    app.innerHTML = '<div class="gate" role="main"><h1>' + esc(s.t) + '</h1><p>' + esc(s.b) + '</p>' +
      (note ? '<p class="gnote">' + esc(note) + '</p>' : '') +
      (s.btn && onBtn ? '<button class="gbtn" type="button">' + esc(s.btn) + '</button>' : '') + '</div>';
    var b = app.querySelector('.gbtn'); if (b) b.addEventListener('click', function () { b.disabled = true; onBtn(b); });
  }
  function authDate() { var m = /(?:^|&)auth_date=(\d+)/.exec(W.initData); return m ? +m[1] : 0; }
  function stale() { return Date.now() / 1000 - authDate() > LIFE - 60; }

  // ---------- 1. inside Telegram, with signed data ----------
  if (!W || !W.initData || !C.API_URL) { screen(T.onlyTelegram); return; }
  try { W.ready(); W.expand(); if (W.disableVerticalSwipes) W.disableVerticalSwipes(); } catch (e) {}
  // full screen on phones only (Bot API 8.0; on a computer it would fill the whole screen): Telegram's title bar goes away, only its close and menu buttons float at the top.
  // gate.css keeps the page below them (--tg-content-safe-area-inset-top). The colours match the page, for older versions too.
  try { W.setHeaderColor('#08090d'); W.setBackgroundColor('#08090d'); if (W.setBottomBarColor) W.setBottomBarColor('#08090d'); } catch (e) {}
  try { if (/^(ios|android)$/.test(W.platform) && W.requestFullscreen && W.isVersionAtLeast && W.isVersionAtLeast('8.0') && !W.isFullscreen) W.requestFullscreen(); } catch (e) {}

  // ---------- 2. the opening is fresh (the server refuses after a day anyway; this says why) ----------
  function expired() {
    // once the dashboard ran, its data is in memory and its tab bar still works: only a reload clears them
    if (HK.started) { location.reload(); return; }
    HK.expired = true; screen(T.expired, function () { try { W.close(); } catch (e) {} },
      TEST ? 'בדיקה: auth_date ' + new Date(authDate() * 1000).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' }) + ', תוקף ' + C.TEST_LIFE_MIN + ' דקות' : '');
  }
  if (stale()) { expired(); return; }
  document.addEventListener('visibilitychange', function () { if (!document.hidden && stale() && !HK.expired) expired(); });

  // ---------- 3. the device key ----------
  function b64url(bytes) { var s = ''; for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  function sha256hex(text) {
    return crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)).then(function (h) {
      return Array.prototype.map.call(new Uint8Array(h), function (x) { return (x + 256).toString(16).slice(1); }).join('');
    });
  }
  // the device name in the bot's messages and the devices list. Telegram gives the platform and its own Bot API version
  // (not the phone's system version), so the number is labelled as Telegram's: "iPhone · טלגרם API 9.6"
  var PLATFORM = { ios: 'iPhone', android: 'Android', android_x: 'Android', macos: 'Mac', tdesktop: 'מחשב', web: 'דפדפן', weba: 'דפדפן', webk: 'דפדפן', unigram: 'Windows' };
  function label() { var p = W.platform || 'web'; return ((PLATFORM[p] || p) + (W.version ? ' · טלגרם API ' + W.version : '')).slice(0, 40); }

  var polling = null;
  function stopPoll() { if (polling) { clearTimeout(polling); polling = null; } }
  /** Asks for a new device: a fresh key, its hash to the server, then wait for the owner's approval. */
  function enroll() {
    stopPoll();
    var key = b64url(crypto.getRandomValues(new Uint8Array(32))); // 43 characters
    HK.setKey(key);
    sha256hex(key).then(function (h) { return HK.call('enrollStart', { h: h, label: label() }); })
      .then(function () { wait(Date.now()); }, function (e) { problem(e, ask); });
  }
  function wait(since) {
    screen(T.waiting, function () { check(since, true); });
    var tick = function () { polling = setTimeout(function () { check(since, false); }, POLL); };
    HK.tick = tick; tick();
  }
  function check(since, byHand) {
    stopPoll();
    HK.call('enrollCheck', {}).then(function (r) {
      var st = r && r.state;
      if (st === 'approved') return start();
      if (st === 'pending' && Date.now() - since < POLL_FOR) { if (byHand) wait(since); else HK.tick(); return; }
      screen(T.expiredReq, enroll);
    }, function (e) { if (e.code === 'auth') return expired(); if (byHand) problem(e, function () { wait(since); }); else HK.tick(); });
  }
  function problem(e, again) {
    var msg = e.code === 'auth' ? '' : (T.err[e.code] || T[e.code] || T.err.server);
    if (e.code === 'auth') return expired();
    screen({ t: T.enroll.t, b: msg, btn: 'נסי שוב' }, again);
  }
  function ask(revoked) { screen(revoked ? T.revoked : T.enroll, enroll); }

  // ---------- 4. the dashboard ----------
  HK.onAuthLost = function () {
    // the server answered the uniform refusal: the opening went stale, or the device key is no longer approved
    if (stale()) return expired();
    HK.forget();
    if (HK.started) { try { sessionStorage.setItem('hk_revoked', '1'); } catch (e) {} location.reload(); return; } // clears the data in memory
    ask(true);
  };
  HK.onData = function (d) {
    if (d && d.settings) HK.settings = d.settings; // for the settings sheet (shell.js)
    if (d && d.api && d.api.minPage > (C.PAGE_VER || 0)) { var t = document.createElement('div'); t.className = 'toast'; t.textContent = T.err.old_page; document.body.appendChild(t); }
  };
  function start() {
    stopPoll(); HK.started = true;
    HK.installRun(); if (HK.shell) HK.shell();
    var s = document.createElement('script'); s.src = 'app.js?v=' + encodeURIComponent(C.BUILD || C.PAGE_VER || 0); document.body.appendChild(s);
  }

  var wasRevoked = false; try { wasRevoked = sessionStorage.getItem('hk_revoked') === '1'; sessionStorage.removeItem('hk_revoked'); } catch (e) {}
  if (HK.key()) start(); else ask(wasRevoked);
})();
