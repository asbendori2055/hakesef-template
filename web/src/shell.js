/* Telegram around the running dashboard: colours, heights and the keyboard, the back button, and the settings button
 * that opens "connected devices". Runs only after tg.js let the dashboard start (HK.shell()).
 * The devices list reuses the dashboard's own sheet (#sheet, #scrim, #sh-x), so it looks and closes like every other sheet. */
(function () {
  var HK = window.HK;
  HK.shell = function () {
    var W = window.Telegram && Telegram.WebApp, T = window.HK_TXT.dev, root = document.documentElement;
    if (!W) return;
    function has(v) { try { return W.isVersionAtLeast && W.isVersionAtLeast(v); } catch (e) { return false; } }

    // ---------- colours: Telegram's header and bars in the dashboard's background ----------
    try { if (has('6.1')) { W.setHeaderColor('#08090d'); W.setBackgroundColor('#08090d'); } if (has('7.10') && W.setBottomBarColor) W.setBottomBarColor('#08090d'); } catch (e) {}

    // ---------- heights and the keyboard ----------
    // Telegram's viewport can be shorter than the window (its own header, the keyboard). The stable height drives the layout;
    // while a field has the focus the tab bar steps aside, so it never sits on top of the keyboard.
    // On iOS the keyboard does not shrink Telegram's viewport: visualViewport tells how much of the window it covers,
    // and the open sheet is lifted by that much (--hk-kb-off), so the buttons at its bottom stay reachable.
    var VV = window.visualViewport;
    function sizes() {
      var stable = W.viewportStableHeight || window.innerHeight, now = W.viewportHeight || window.innerHeight;
      var off = VV ? Math.max(0, window.innerHeight - VV.height - VV.offsetTop) : 0;
      root.style.setProperty('--hk-vh', stable + 'px'); root.style.setProperty('--hk-vh-now', Math.max(200, now - off) + 'px');
      root.style.setProperty('--hk-kb-off', off + 'px');
      root.classList.toggle('hk-kb', now < stable - 120 || off > 120);
    }
    sizes(); try { W.onEvent('viewportChanged', sizes); } catch (e) {}
    if (VV) { VV.addEventListener('resize', sizes); VV.addEventListener('scroll', sizes); }
    document.addEventListener('focusin', function (e) { if (e.target.matches('input, textarea, select, [contenteditable]')) root.classList.add('hk-typing'); });
    document.addEventListener('focusout', function () { setTimeout(function () { if (!document.activeElement || !document.activeElement.matches('input, textarea, select, [contenteditable]')) root.classList.remove('hk-typing'); }, 60); });

    // ---------- back button: shown while a sheet is open, closes it ----------
    var sheet = document.getElementById('sheet');
    function sheetOpen() { return sheet && sheet.classList.contains('on'); }
    function closeSheet() { var x = document.getElementById('sh-x'); if (x) x.click(); }
    if (has('6.1') && W.BackButton && sheet) {
      W.BackButton.onClick(closeSheet);
      new MutationObserver(function () { if (sheetOpen()) W.BackButton.show(); else W.BackButton.hide(); }).observe(sheet, { attributes: true, attributeFilter: ['class'] });
    }
    // the page behind an open sheet does not scroll
    if (sheet) new MutationObserver(function () { root.classList.toggle('hk-lock', sheetOpen()); }).observe(sheet, { attributes: true, attributeFilter: ['class'] });

    // ---------- links out: through Telegram, not a new tab inside the mini app ----------
    if (W.openLink) document.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('a[target="_blank"]'); if (!a || !/^https:\/\//.test(a.href)) return;
      e.preventDefault(); try { W.openLink(a.href); } catch (x) { window.open(a.href, '_blank', 'noopener'); }
    }, true);

    // ---------- connected devices ----------
    function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
    function day(s) { var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || ''); return m ? m[3] + '/' + m[2] + '/' + m[1] : '—'; }
    function errText(e) { var E = window.HK_TXT.err; return E[e.code] || window.HK_TXT[e.code] || E.server; }
    // Telegram 8.0+: an icon on the home screen that opens the app straight away (instead of the dashboard's Safari tip)
    var canHome = has('8.0') && typeof W.addToHomeScreen === 'function';
    function body(html) { document.getElementById('sh-b').innerHTML = html; }
    // ---------- the alerts the bot sends (the "הגדרות" tab; alerts.mjs reads it at night) ----------
    var A = window.HK_TXT.alerts || [];
    function alertsHtml() {
      var s = HK.settings; if (!s) return '';
      return '<div class="hk-head">' + esc(T.alertsHead) + '</div><p class="hk-dim hk-intro">' + esc(T.alertsIntro) + '</p><div class="card hk-dev hk-set">' +
        A.map(function (x) {
          var k = x[0], v = s[k];
          return x[2] === 'n' ? '<label class="hk-srow hk-sub"><span>' + esc(x[1]) + '</span><input class="inp" type="number" inputmode="decimal" step="any" data-hkset="' + k + '" value="' + esc(v) + '"></label>'
            : '<label class="hk-srow"><span>' + esc(x[1]) + '</span><input type="checkbox" data-hkset="' + k + '"' + (v ? ' checked' : '') + '></label>';
        }).join('') + '<button type="button" class="hk-btn" data-hksave="1">' + esc(T.save) + '</button></div><div class="hk-head">' + esc(T.devicesHead) + '</div>';
    }
    function saveAlerts(b) {
      var ch = {}, bad = false;
      [].forEach.call(document.querySelectorAll('#sh-b [data-hkset]'), function (el) {
        var k = el.getAttribute('data-hkset'), v = el.type === 'checkbox' ? el.checked : parseFloat(el.value);
        if (el.type !== 'checkbox' && !isFinite(v)) bad = true;
        if (v !== HK.settings[k]) ch[k] = v;
      });
      if (bad) { b.textContent = T.badNum; return; }
      if (!Object.keys(ch).length) { b.textContent = T.saved; return; }
      b.disabled = true; b.textContent = T.saving;
      HK.call('saveSettings', { changes: ch }).then(function (r) { if (r && r.settings) HK.settings = r.settings; b.disabled = false; b.textContent = T.saved; },
        function (e) { if (e.code === 'auth') return HK.onAuthLost(); b.disabled = false; b.textContent = e.code === 'bad_request' ? T.badNum : errText(e); });
    }
    function openDevices() {
      document.getElementById('sh-t').textContent = T.settings;
      body('<div class="card hk-dev"><p class="hk-dim">' + esc(T.loading) + '</p></div>');
      sheet.classList.add('on'); document.getElementById('scrim').classList.add('on');
      load();
    }
    function load() {
      HK.call('listDevices', {}).then(function (list) {
        if (!sheetOpen()) return;
        list = list || [];
        var others = list.filter(function (d) { return !d.current; }).length;
        body(alertsHtml() + '<p class="hk-dim hk-intro">' + esc(T.intro) + '</p>' + list.map(function (d) {
          return '<div class="card hk-dev"><div class="hk-row"><b>' + esc(d.label || T.unnamed) + '</b>' + (d.current ? '<span class="hk-tag">' + esc(T.thisOne) + '</span>' : '') + '</div>' +
            '<p class="hk-dim">' + esc(T.since) + day(d.created) + ' · ' + esc(T.seen) + ' ' + day(d.seen) + '</p>' +
            '<button type="button" class="hk-btn" data-hkrev="' + esc(d.id) + '"' + (d.current ? ' data-hkself="1"' : '') + '>' + esc(d.current ? T.revokeSelf : T.revoke) + '</button></div>';
        }).join('') + (others ? '<button type="button" class="hk-btn hk-all" data-hkall="1">' + esc(T.revokeOthers) + '</button>' : '') +
          (canHome ? '<p class="hk-dim hk-intro hk-home-t">' + esc(T.homeNote) + '</p><button type="button" class="hk-btn" data-hkhome="1">' + esc(T.home) + '</button>' : ''));
      }, function (e) { if (e.code === 'auth') return HK.onAuthLost(); if (sheetOpen()) body('<div class="card hk-dev"><p>' + esc(errText(e)) + '</p></div>'); });
    }
    // every revoke asks twice on the same button: the first tap arms it, the second within 4 seconds acts
    document.getElementById('sh-b').addEventListener('click', function (e) {
      if (e.target.closest('[data-hkhome]')) { try { W.addToHomeScreen(); } catch (x) {} return; }
      var sv = e.target.closest('[data-hksave]'); if (sv) { if (!sv.disabled) saveAlerts(sv); return; }
      var b = e.target.closest('[data-hkrev],[data-hkall]'); if (!b || b.disabled) return;
      if (!b.hasAttribute('data-armed')) {
        b.setAttribute('data-armed', '1'); b.dataset.was = b.textContent; b.textContent = T.sure; b.classList.add('hk-armed');
        setTimeout(function () { if (b.isConnected && b.hasAttribute('data-armed') && !b.disabled) { b.removeAttribute('data-armed'); b.textContent = b.dataset.was; b.classList.remove('hk-armed'); } }, 4000);
        return;
      }
      b.disabled = true; b.textContent = T.working;
      var self = b.hasAttribute('data-hkself'), all = b.hasAttribute('data-hkall');
      var job = all ? HK.call('revokeAll', { keepCurrent: true }) : HK.call('revokeDevice', { id: b.getAttribute('data-hkrev') });
      job.then(function () {
        if (self) return HK.onAuthLost(); // this device is gone: the page forgets its key and data and reloads
        load();
      }, function (e) { if (e.code === 'auth') return HK.onAuthLost(); b.disabled = false; b.removeAttribute('data-armed'); b.classList.remove('hk-armed'); b.textContent = errText(e); });
    });
    HK.openDevices = openDevices;
    if (has('7.0') && W.SettingsButton) { W.SettingsButton.onClick(openDevices); W.SettingsButton.show(); }
  };
})();
