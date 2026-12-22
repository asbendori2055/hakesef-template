/**
 * "הכסף שלי", the API behind the static page that opens inside Telegram (package 6).
 * One entry point, doPost. Every request passes, in this order:
 *   1. the signature of Telegram's initData (HMAC with the bot's token)   2. the user is the owner
 *   3. freshness: up to 24 hours                                          4. a device key (the server keeps only its hash)
 * Any failure up to there answers exactly {"ok":false}, and the sheet is not opened before all four passed.
 * A device is connected by the owner herself, signed in to Google, on the approval page (doGet of a second deployment, access "only me"):
 * a code sent by the bot would not do, because whoever holds the bot's token can read the bot's own messages (gate test of 18.12.2026).
 * The reading and writing of the sheet is in Data.gs, generated from dashboard/Code.gs by tools/build-api.mjs: do not edit it by hand.
 * Spec: "מפרט אבטחה ושרת לטלגרם". Nothing here logs a request body, initData, a key or the token.
 */
var API_VER = 1, MIN_PAGE = 1;
var FAIL_ = '{"ok":false}';
var MAX_BODY_ = 20000, DAY_S_ = 86400, PENDING_MS_ = 10 * 60000, MAX_DEVICES_ = 5;
// op -> [needs a device key, writes]
var OPS_ = { getData: [1, 0], saveTx: [1, 1], saveName: [1, 1], saveSub: [1, 1], addManual: [1, 1], saveSettings: [1, 1], saveGoal: [1, 1], deleteGoal: [1, 1],
  listDevices: [1, 0], revokeDevice: [1, 1], revokeAll: [1, 1], enrollStart: [0, 0], enrollCheck: [0, 0] };
// the settings the page may change: key -> [kind, min, max, default]
var SETTINGS_ = { alert_charge_min: ['n', 0, 100000, 400], alert_charge_ratio: ['n', 1, 20, 2.5], alert_new_merchant_min: ['n', 0, 100000, 300], alerts_show_amounts: ['b', 0, 0, true],
  alert_on_charge: ['b', 0, 0, true], alert_on_double: ['b', 0, 0, true], alert_on_target: ['b', 0, 0, true], alert_on_monthly: ['b', 0, 0, true],
  alert_on_sync: ['b', 0, 0, true], alert_on_standing: ['b', 0, 0, true],
  alert_on_planned_missing: ['b', 0, 0, true], alert_planned_grace_days: ['n', 1, 30, 7], alert_on_planned_change: ['b', 0, 0, true] };

// ---------- small helpers ----------
function bytes_(s) { return Utilities.newBlob(s).getBytes(); } // UTF-8
function hex_(b) { return b.map(function (x) { return ('0' + (x & 0xff).toString(16)).slice(-2); }).join(''); } // Apps Script bytes are signed
function sha_(s) { return hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes_(s))); }
function sameHex_(a, b) { // constant time, two hex strings of 64
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== 64 || b.length !== 64) return false;
  var d = 0; for (var i = 0; i < 64; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
function props_() { return PropertiesService.getScriptProperties(); }
function json_(s, dflt) { try { var v = JSON.parse(s); return v == null ? dflt : v; } catch (e) { return dflt; } }
function out_(s) { return ContentService.createTextOutput(s).setMimeType(ContentService.MimeType.JSON); }
function isStr_(v, max) { return typeof v === 'string' && v.length <= max; }
/** A string a sheet could read as a formula is written as text. */
function safe_(v) { return typeof v === 'string' && /^[=+\-@\t\r\n]/.test(v) ? "'" + v : v; }
function ss_() { var id = props_().getProperty('SHEET_ID'); return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet(); }
var LOCKED_ = false;
/** One script lock per request; the writes of Data.gs run inside the lock the request already holds. */
function locked_(fn) {
  if (LOCKED_) return fn();
  var lock = LockService.getScriptLock();
  try { lock.waitLock(20000); } catch (e) { var busy = new Error('busy'); busy.api = 'busy'; throw busy; }
  LOCKED_ = true;
  try { return fn(); } finally { LOCKED_ = false; lock.releaseLock(); }
}
function upsert_(sh, key, values) {
  var v = sh.getDataRange().getValues(), w = values.map(safe_);
  for (var i = 1; i < v.length; i++) if (String(v[i][0]) === key) { sh.getRange(i + 1, 1, 1, w.length).setValues([w]); return; }
  sh.appendRow(w);
}
function append_(sh, values) { sh.appendRow(values.map(safe_)); }
/** A permission the code uses but the owner has not approved yet (a scope added in a new version).
 * Apps Script then fails at run time, without any warning at deployment. The page shows err 'reauth'. */
var REAUTH_ = false;
function authErr_(e) { return /Required permissions|Authorization is required|do not have permission to call/i.test(String(e && e.message || e)); }
function reauth_() { var r = new Error('reauth'); r.api = 'reauth'; return r; }
/** A message from the bot to the owner. The address holds the token, so an error is never logged with it. */
function tg_(P, text) {
  try {
    var r = UrlFetchApp.fetch('https://api.telegram.org/bot' + P.BOT_TOKEN + '/sendMessage', { method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      payload: JSON.stringify({ chat_id: P.OWNER_ID, text: text, protect_content: true, link_preview_options: { is_disabled: true } }) });
    return r.getResponseCode() === 200;
  } catch (e) { if (authErr_(e)) { REAUTH_ = true; console.log('tg send needs reauth'); } else console.log('tg send failed'); return false; }
}
function deviceLog_(kind, id, label) {
  try {
    var ss = ss_(), sh = ss.getSheetByName('_מכשירים');
    if (!sh) { sh = ss.insertSheet('_מכשירים'); sh.appendRow(['זמן', 'אירוע', 'מכשיר', 'תיאור']); sh.hideSheet(); }
    sh.appendRow([now_(), kind, id || '', safe_(String(label || ''))]);
  } catch (e) { console.log('device log failed'); }
}

// ---------- 1-3: Telegram's initData ----------
/** True only for initData signed with this bot's token, of this owner, not older than 24 hours. Never throws. */
function verifyInitData_(initData, botToken, ownerId, nowSec) {
  try {
    if (typeof initData !== 'string' || !initData || initData.length > 4096 || !botToken || !ownerId) return false;
    var f = {}, parts = initData.split('&');
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i], eq = p.indexOf('='), k = eq < 0 ? p : p.slice(0, eq);
      if (!k || Object.prototype.hasOwnProperty.call(f, k)) return false; // a field twice
      f[k] = decodeURIComponent((eq < 0 ? '' : p.slice(eq + 1)).replace(/\+/g, ' '));
    }
    var hash = String(f.hash || '').toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(hash)) return false;
    delete f.hash;
    var dcs = Object.keys(f).sort().map(function (k) { return k + '=' + f[k]; }).join('\n');
    var secret = Utilities.computeHmacSha256Signature(bytes_(botToken), bytes_('WebAppData')); // (value, key)
    if (!sameHex_(hex_(Utilities.computeHmacSha256Signature(bytes_(dcs), secret)), hash)) return false;
    // only now is anything inside it looked at
    var user = JSON.parse(f.user);
    if (!user || user.id == null || String(user.id) !== String(ownerId)) return false;
    if (!/^\d+$/.test(String(f.auth_date))) return false;
    var at = Number(f.auth_date);
    return at > 0 && nowSec - at <= DAY_S_ && at <= nowSec + 300;
  } catch (e) { return false; }
}

// ---------- 4: device keys ----------
function devices_(P) { var d = json_(P.DEVICES, []); return d instanceof Array ? d : []; }
/** The device this key belongs to, or null. Compares against every device, without stopping at a match. */
function deviceOf_(P, key) {
  if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(key)) return null;
  var h = sha_(key), found = null;
  devices_(P).forEach(function (d) { if (sameHex_(String(d.h), h)) found = d; });
  return found;
}
function touch_(P, dev) { // "seen": one write a day per device
  var today = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  if (dev.seen === today) return;
  var all = devices_(P); all.forEach(function (d) { if (d.id === dev.id) d.seen = today; });
  props_().setProperty('DEVICES', JSON.stringify(all));
}
function noteBadAuth_(P) { // a counter for an alert only, never for a decision
  try {
    var c = CacheService.getScriptCache(), k = 'bad:' + Utilities.formatDate(new Date(), 'UTC', 'yyyyMMddHH'), n = (Number(c.get(k)) || 0) + 1;
    c.put(k, String(n), 7200);
    if (n === 200 && P.BOT_TOKEN && P.OWNER_ID && Date.now() - (Number(P.ALERT_BAD_AT) || 0) > DAY_S_ * 1000) {
      props_().setProperty('ALERT_BAD_AT', String(Date.now()));
      tg_(P, 'מישהו שולח בקשות לא מזוהות לשרת של האפליקציה. הנתונים מוגנים, ואין מה לעשות. אם האפליקציה איטית, ראי "החלפת כתובת" במדריך.');
    }
  } catch (e) {}
}
function noteBadKey_(P) {
  if (Date.now() - (Number(P.ALERT_KEY_AT) || 0) < 3600000) return;
  props_().setProperty('ALERT_KEY_AT', String(Date.now()));
  deviceLog_('bad_key', '', '');
  tg_(P, 'מישהו פתח את האפליקציה ממכשיר שלא מחובר. אם זו את, חברי את המכשיר מחדש. אם לא, ייתכן שהטוקן של הבוט דלף: ראי "החלפת טוקן" במדריך.');
}

// ---------- the entry points ----------
function doPost(e) {
  REAUTH_ = false;
  var t0 = Date.now(), op = '?', res = 'auth';
  try {
    var body = e && e.postData && e.postData.contents;
    if (typeof body !== 'string' || !body || body.length > MAX_BODY_) return out_(FAIL_);
    var q = json_(body, null);
    if (!q || typeof q !== 'object' || q.v !== 1 || typeof q.op !== 'string' || !Object.prototype.hasOwnProperty.call(OPS_, q.op)) return out_(FAIL_);
    op = q.op;
    var P = props_().getProperties();
    if (!verifyInitData_(q.initData, P.BOT_TOKEN, P.OWNER_ID, Math.floor(Date.now() / 1000))) { noteBadAuth_(P); return out_(FAIL_); }
    var spec = OPS_[op], dev = null;
    if (spec[0]) {
      dev = deviceOf_(P, q.key);
      if (!dev) { if (typeof q.key === 'string' && q.key) noteBadKey_(P); return out_(FAIL_); }
      touch_(P, dev);
    }
    var a = q.args;
    if (!a || typeof a !== 'object' || a instanceof Array) { res = 'bad_request'; return out_('{"ok":false,"err":"bad_request"}'); }
    if (spec[1] && !(typeof q.rid === 'string' && /^[0-9a-f-]{36}$/.test(q.rid))) { res = 'bad_request'; return out_('{"ok":false,"err":"bad_request"}'); }
    var answer;
    try {
      answer = spec[1] ? locked_(function () {
        var c = CacheService.getScriptCache(), kept = c.get('rid:' + q.rid);
        if (kept) return kept; // the same write sent twice: the first answer, nothing written again
        var s = JSON.stringify({ ok: true, v: 1, data: run_(op, a, P, dev, q) });
        c.put('rid:' + q.rid, s, 21600);
        return s;
      }) : JSON.stringify({ ok: true, v: 1, data: run_(op, a, P, dev, q) });
      res = 'ok';
    } catch (x) {
      var code = x && x.api ? x.api : authErr_(x) ? 'reauth' : 'server';
      res = code;
      if (code === 'server') console.log('error ' + (x && x.name) + ' at ' + String(x && x.stack).split('\n')[1]);
      answer = JSON.stringify({ ok: false, err: code });
    }
    return out_(answer);
  } catch (x) { return out_(FAIL_); }
  finally { console.log(op + ' ' + res + ' ' + (Date.now() - t0) + 'ms'); }
}
function bad_(why) { var e = new Error('bad_request'); e.api = 'bad_request'; return e; }
function missing_() { var e = new Error('not_found'); e.api = 'not_found'; return e; }
function need_(ok) { if (!ok) throw bad_(); }
function num_(v, allowNull) { if (v == null && allowNull) return true; return typeof v === 'number' && isFinite(v) && Math.abs(v) <= 10000000; }
function date_(s) { if (!isStr_(s, 10) || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false; var d = new Date(s + 'T00:00:00Z'); return !isNaN(d) && d.toISOString().slice(0, 10) === s; }
function opt_(v, max) { return v == null || isStr_(v, max); }

function run_(op, a, P, dev, q) {
  switch (op) {
    case 'getData': {
      var d = getData_(), ss = ss_(), st = settings_(ss);
      d.settings = st.page; d.owner = { name: st.all.owner_name || '' }; d.api = { ver: API_VER, minPage: MIN_PAGE };
      return d;
    }
    case 'saveTx':
      need_(isStr_(a.id, 120) && a.id && opt_(a.cat, 60) && opt_(a.tags, 300) && opt_(a.desc, 300) && opt_(a.split, 300) && (a.rule == null || typeof a.rule === 'boolean'));
      return saveTx_({ id: a.id, cat: a.cat || '', tags: a.tags || '', desc: a.desc || '', split: a.split || '', rule: !!a.rule });
    case 'saveName':
      need_(isStr_(a.raw, 300) && a.raw && opt_(a.name, 300));
      return saveName_(a.raw, a.name || '');
    case 'saveSub':
      need_(isStr_(a.name, 300) && a.name && ['פעיל', 'לא מנוי', 'בוטל', ''].indexOf(a.status) >= 0 && num_(a.amount, true));
      return saveSub_(a.name, a.status, a.amount);
    case 'addManual':
      need_(date_(a.date) && num_(a.amount) && isStr_(a.desc, 300) && opt_(a.cat, 60) && opt_(a.source, 300) && opt_(a.note, 300));
      return { id: addManual_({ date: a.date, amount: a.amount, desc: a.desc, cat: a.cat || 'לא מסווג', source: a.source || '', note: a.note || '' }) };
    case 'saveSettings': return saveSettings_(a);
    case 'saveGoal': return saveGoal_(a);
    case 'deleteGoal': return deleteGoal_(a);
    case 'listDevices':
      return devices_(P).map(function (d) { return { id: d.id, label: d.label, created: d.created, seen: d.seen, current: d.id === dev.id }; });
    case 'revokeDevice': {
      need_(isStr_(a.id, 8) && /^[0-9a-f]{8}$/.test(a.id));
      var all = devices_(P), gone = all.filter(function (d) { return d.id === a.id; })[0];
      if (!gone) throw missing_();
      props_().setProperty('DEVICES', JSON.stringify(all.filter(function (d) { return d.id !== a.id; })));
      deviceLog_('revoke', gone.id, gone.label); tg_(P, 'מכשיר נותק: ' + gone.label + '.');
      return 'ok';
    }
    case 'revokeAll': {
      need_(typeof a.keepCurrent === 'boolean');
      var left = a.keepCurrent ? devices_(P).filter(function (d) { return d.id === dev.id; }) : [];
      props_().setProperty('DEVICES', JSON.stringify(left)); props_().deleteProperty('PENDING');
      deviceLog_('revoke_all', dev.id, dev.label);
      return { left: left.length };
    }
    case 'enrollStart': return enrollStart_(a, P);
    case 'enrollCheck': {
      // the page asks whether its own key was approved yet. Says nothing about any other key.
      if (typeof q.key !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(q.key)) throw bad_();
      if (deviceOf_(P, q.key)) return { state: 'approved' };
      var pend = json_(P.PENDING, null);
      return { state: pend && pend.exp > Date.now() && sameHex_(String(pend.h), sha_(q.key)) ? 'pending' : 'none' };
    }
  }
  throw bad_();
}

// ---------- connecting a device ----------
/** The page asks to connect: the hash of the key it made, and what the device is. Always answers the same, sent or not. */
function enrollStart_(a, P) {
  need_(isStr_(a.h, 64) && /^[0-9a-f]{64}$/.test(a.h) && opt_(a.label, 40));
  return locked_(function () {
    var p = props_(), now = Date.now(), log = json_(p.getProperty('ENROLL_LOG'), []).filter(function (t) { return now - t < DAY_S_ * 1000; });
    if (now < (Number(p.getProperty('ENROLL_LOCK_UNTIL')) || 0)) return null;
    if (log.length && now - log[log.length - 1] < 60000) return null;                              // one a minute
    if (log.filter(function (t) { return now - t < 3600000; }).length >= 3) return null;           // three an hour
    log.push(now); p.setProperty('ENROLL_LOG', JSON.stringify(log));
    if (log.length > 6) {                                                                          // six a day, then closed for a day
      p.setProperty('ENROLL_LOCK_UNTIL', String(now + DAY_S_ * 1000)); p.deleteProperty('PENDING');
      deviceLog_('enroll_locked', '', '');
      tg_(P, 'בקשות החיבור נחסמו ל-24 שעות, אחרי יותר מדי ניסיונות. אם זו לא את, ראי "החלפת טוקן" במדריך.');
      return null;
    }
    var id = sha_(Utilities.getUuid() + now).slice(0, 8);
    p.setProperty('PENDING', JSON.stringify({ id: id, h: a.h, label: String(a.label || '').slice(0, 40), at: now, exp: now + PENDING_MS_ }));
    tg_(P, 'התקבלה בקשה לחבר מכשיר חדש ל"הכסף שלי". אם זו את, אשרי כאן:\n' + (P.APPROVE_URL || '(כתובת עמוד האישור לא הוגדרה)') +
      '\nהעמוד נפתח רק כשאת מחוברת לחשבון הגוגל שלך. אם לא ביקשת, אל תאשרי.');
    if (REAUTH_) throw reauth_(); // the message did not go out: the owner must approve the new permission first
    return null;
  });
}

/** True only for the owner of the script, signed in to Google: the page served by the "only me" deployment, or the script editor. */
function owner_() {
  try { var a = Session.getActiveUser().getEmail(), b = Session.getEffectiveUser().getEmail(); return !!a && a === b; } catch (e) { return false; }
}
/** The open deployment answers nothing here. The "only me" deployment shows the owner the approval page. */
function doGet() {
  if (!owner_()) return ContentService.createTextOutput('');
  return HtmlService.createHtmlOutput(approvalHtml_()).setTitle('הכסף שלי · מכשירים').addMetaTag('viewport', 'width=device-width, initial-scale=1');
}
function esc_(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function approvalHtml_() {
  var P = props_().getProperties(), pend = json_(P.PENDING, null), dv = devices_(P), now = Date.now();
  var btn = function (act, id, text, cls) { return '<button class="' + (cls || '') + '" onclick="go(\'' + act + '\',\'' + id + '\')">' + text + '</button>'; };
  var h = '<style>body{font-family:system-ui,sans-serif;direction:rtl;max-width:520px;margin:24px auto;padding:0 16px;line-height:1.5}button{font-size:16px;padding:10px 16px;margin:6px 0 6px 8px;border-radius:10px;border:1px solid #888;background:#fff}' +
    '.ok{background:#0a7d5a;color:#fff;border-color:#0a7d5a}.card{border:1px solid #ccc;border-radius:12px;padding:12px 14px;margin:12px 0}small{color:#555}</style><h2>חיבור מכשירים ל"הכסף שלי"</h2>';
  if (pend && pend.exp > now) h += '<div class="card"><b>בקשה לחבר מכשיר חדש</b><br>' + esc_(pend.label || 'מכשיר') + '<br><small>התקבלה ב-' + esc_(Utilities.formatDate(new Date(pend.at), TZ, 'dd/MM HH:mm')) +
    ', תקפה ל-10 דקות.</small><br>' + btn('approve', esc_(pend.id), 'אשרי', 'ok') + btn('deny', esc_(pend.id), 'זו לא אני') + '</div>';
  else h += '<div class="card">אין בקשת חיבור שממתינה.</div>';
  h += '<h3>מכשירים מחוברים</h3>' + (dv.length ? dv.map(function (d) { return '<div class="card">' + esc_(d.label || 'מכשיר') + '<br><small>חובר ב-' + esc_(String(d.created).slice(0, 10)) +
    ', שימוש אחרון ' + esc_(d.seen || '') + '</small><br>' + btn('revoke', esc_(d.id), 'נתקי') + '</div>'; }).join('') + btn('revokeAll', '', 'נתקי את כולם') : '<div class="card">אין מכשירים מחוברים.</div>');
  return h + '<p id="msg"></p><script>function go(a,i){document.getElementById("msg").textContent="רגע…";google.script.run.withSuccessHandler(function(t){document.getElementById("msg").textContent=t;setTimeout(function(){location.reload()},1500)})' +
    '.withFailureHandler(function(){document.getElementById("msg").textContent="לא הצליח. נסי שוב."}).approvalAction(a,i)}</script>';
}
/** Called from the approval page only (google.script.run). Refuses anyone who is not the owner, signed in. */
function approvalAction(act, id) {
  if (!owner_()) return 'אין הרשאה.';
  return locked_(function () {
    var p = props_(), P = p.getProperties(), all = devices_(P), pend = json_(P.PENDING, null), now = Date.now();
    if (act === 'approve' || act === 'deny') {
      if (!pend || pend.id !== id || pend.exp <= now) return 'הבקשה כבר לא בתוקף. בקשי חיבור מחדש מהאפליקציה.';
      p.deleteProperty('PENDING');
      if (act === 'deny') { deviceLog_('enroll_denied', pend.id, pend.label); return 'הבקשה נמחקה. אם לא את ביקשת אותה, החליפי את הטוקן של הבוט ב-BotFather (ראי "החלפת טוקן" במדריך).'; }
      while (all.length >= MAX_DEVICES_) { var old = all.slice().sort(function (x, y) { return String(x.seen) < String(y.seen) ? -1 : 1; })[0]; all = all.filter(function (d) { return d !== old; }); }
      var today = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
      all.push({ id: pend.id, h: pend.h, label: pend.label, created: new Date(now).toISOString(), seen: today });
      p.setProperty('DEVICES', JSON.stringify(all));
      deviceLog_('enroll', pend.id, pend.label);
      tg_(P, 'מכשיר חדש חובר ל"הכסף שלי": ' + pend.label + ', ' + now_() + '. אם זו לא את, פתחי את עמוד המכשירים ונתקי את כולם.');
      return 'המכשיר חובר. אפשר לחזור לאפליקציה.';
    }
    if (act === 'revoke') {
      var gone = all.filter(function (d) { return d.id === id; })[0]; if (!gone) return 'המכשיר כבר לא ברשימה.';
      p.setProperty('DEVICES', JSON.stringify(all.filter(function (d) { return d.id !== id; }))); deviceLog_('revoke', gone.id, gone.label);
      return 'המכשיר נותק.';
    }
    if (act === 'revokeAll') { p.setProperty('DEVICES', '[]'); p.deleteProperty('PENDING'); deviceLog_('revoke_all', '', ''); return 'כל המכשירים נותקו.'; }
    return 'פעולה לא מוכרת.';
  });
}

// ---------- settings and goals ----------
/** The "הגדרות" tab: key, value, updated. page: the keys the page may change, with defaults; all: every key in the tab. */
function settings_(ss) {
  var all = {}, page = {};
  raw_(ss, 'הגדרות').slice(1).forEach(function (r) { if (r[0]) all[String(r[0])] = r[1]; });
  Object.keys(SETTINGS_).forEach(function (k) {
    var s = SETTINGS_[k], v = all[k];
    page[k] = s[0] === 'b' ? (v === '' || v == null ? s[3] : v === true || String(v).toLowerCase() === 'true') : (v === '' || v == null || isNaN(Number(v)) ? s[3] : Number(v));
  });
  return { all: all, page: page };
}
function saveSettings_(a) {
  var ch = a.changes; need_(ch && typeof ch === 'object' && !(ch instanceof Array));
  var keys = Object.keys(ch); need_(keys.length > 0 && keys.length <= 30);
  keys.forEach(function (k) { // all of them are checked before anything is written
    var s = Object.prototype.hasOwnProperty.call(SETTINGS_, k) ? SETTINGS_[k] : null, v = ch[k];
    need_(s && (s[0] === 'b' ? typeof v === 'boolean' : typeof v === 'number' && isFinite(v) && v >= s[1] && v <= s[2]));
  });
  var sh = sheet_('הגדרות', ['מפתח', 'ערך', 'עודכן']);
  keys.forEach(function (k) { upsert_(sh, k, [k, ch[k], now_()]); });
  return { settings: settings_(ss_()).page };
}
var GOAL_TYPES_ = ['קטגוריה', 'אירוע', 'תרחיש', 'חיסכון', 'יעד'];
function goalRow_(v, type, name) { for (var i = 1; i < v.length; i++) if (String(v[i][0]) === type && (type === 'חיסכון' || String(v[i][1]) === name)) return i; return -1; }
/** The "יעדים" tab: type, name, month, amount, note, learned target, mode, updated. Column 6 belongs to learn.mjs and is never touched. */
function saveGoal_(a) {
  need_(GOAL_TYPES_.indexOf(a.type) >= 0 && isStr_(a.name, 300) && (a.type === 'חיסכון' || a.name) && (a.month == null || a.month === '' || (isStr_(a.month, 7) && /^\d{4}-\d{2}$/.test(a.month))) &&
    num_(a.amount, true) && opt_(a.note, 300) && opt_(a.mode, 30));
  var sh = sheet_('יעדים', ['סוג', 'שם', 'חודש', 'סכום', 'הערה', 'יעד נלמד', 'מצב', 'עודכן']), v = sh.getDataRange().getValues(), i = goalRow_(v, a.type, a.name);
  var first = [a.type, a.name, a.month || '', a.amount == null ? '' : a.amount, a.note || ''].map(safe_);
  if (i < 0) { sh.appendRow(first.concat(['', a.mode == null ? '' : safe_(a.mode), now_()])); return 'ok'; }
  sh.getRange(i + 1, 1, 1, 5).setValues([first]);
  if (a.mode != null) sh.getRange(i + 1, 7).setValue(safe_(a.mode));
  sh.getRange(i + 1, 8).setValue(now_());
  return 'ok';
}
function deleteGoal_(a) {
  need_(GOAL_TYPES_.indexOf(a.type) >= 0 && isStr_(a.name, 300));
  var sh = ss_().getSheetByName('יעדים'), i = sh ? goalRow_(sh.getDataRange().getValues(), a.type, a.name) : -1;
  if (i < 0) throw missing_();
  sh.deleteRow(i + 1);
  return 'ok';
}

// ---------- run by hand from the script editor, by the owner ----------
function adminInit() {
  if (!owner_()) return;
  var p = props_(), P = p.getProperties(), miss = [];
  if (!/^\d{6,12}:[A-Za-z0-9_-]{30,}$/.test(String(P.BOT_TOKEN || ''))) miss.push('BOT_TOKEN');
  if (!/^\d{3,15}$/.test(String(P.OWNER_ID || ''))) miss.push('OWNER_ID');
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(String(P.APPROVE_URL || ''))) miss.push('APPROVE_URL');
  if (!P.DEVICES) p.setProperty('DEVICES', '[]');
  console.log(miss.length ? 'חסר או לא תקין: ' + miss.join(', ') : 'תקין');
}
function adminStatus() {
  if (!owner_()) return;
  var P = props_().getProperties(), pend = json_(P.PENDING, null);
  console.log(devices_(P).length + ' מכשירים: ' + devices_(P).map(function (d) { return d.label + ' (' + d.seen + ')'; }).join(', '));
  console.log('בקשה ממתינה: ' + (pend && pend.exp > Date.now() ? 'כן' : 'לא') + ' · חיבור נעול: ' + (Date.now() < (Number(P.ENROLL_LOCK_UNTIL) || 0) ? 'כן' : 'לא'));
}
function adminRevokeAll() { if (!owner_()) return; var p = props_(); p.setProperty('DEVICES', '[]'); p.deleteProperty('PENDING'); deviceLog_('revoke_all', '', 'admin'); console.log('כל המכשירים נותקו'); }
function adminUnlockEnroll() { if (!owner_()) return; var p = props_(); p.deleteProperty('ENROLL_LOCK_UNTIL'); p.deleteProperty('ENROLL_LOG'); console.log('החיבור שוחרר'); }
/** Checks the verifier inside Apps Script itself (the only place that exercises Utilities for real): a fixed vector with an invented token. */
function adminSelfTest() {
  var T = selfTest_();
  T.forEach(function (t) { console.log((t[1] ? 'עובר' : 'נכשל') + '  ' + t[0]); });
  return T;
}
function selfTest_() {
  var tok = '1234567890:TEST-FAKE-TOKEN-not-a-real-bot-000000', at = 1797638400;
  var d = 'auth_date=1797638400&query_id=AAHdF6IQAAAAAN0XohDhrOrc&signature=c2lnbmF0dXJlLXBsYWNlaG9sZGVyLW5vdC1yZWFs&user=%7B%22id%22%3A111222333%2C%22first_name%22%3A%22%D7%93%D7%A0%D7%94%22%2C%22last_name%22%3A%22%22%2C%22username%22%3A%22test_user%22%2C%22language_code%22%3A%22he%22%2C%22allows_write_to_pm%22%3Atrue%7D&hash=be182ce8766e39fe1d773c7372871444e40898f6e8e2b9986a2691c51835912c';
  return [
    ['a valid initData with a Hebrew name', verifyInitData_(d, tok, '111222333', at + 60) === true],
    ['one character of the hash changed', verifyInitData_(d.slice(0, -1) + '8', tok, '111222333', at + 60) === false],
    ['another token', verifyInitData_(d, tok + 'x', '111222333', at + 60) === false],
    ['another owner', verifyInitData_(d, tok, '999', at + 60) === false],
    ['older than a day', verifyInitData_(d, tok, '111222333', at + 86401) === false],
    ['sha-256 of a device key', sha_('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA') === '0f007385b6f9d4b7eeb2748605afe1a984a0a3bfa3f014d09e2a784ce9e5cd1a'],
    ['a string that looks like a formula is written as text', safe_('=1+1') === "'=1+1" && safe_('+972 טלפון') === "'+972 טלפון" && safe_('רגיל') === 'רגיל']
  ];
}
