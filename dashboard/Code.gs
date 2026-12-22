/**
 * @OnlyCurrentDoc
 * "הכסף שלי": a phone dashboard over the sheet's own tabs.
 * Deployed as a web app: Execute as me, access only myself.
 * v2: also reads the manual tabs יעדים, נכסים, ביטוחים (he edits them in Sheets).
 * v4: writes only to its own tabs, by his approval (14.12.2026): עקיפות (category and tags per transaction),
 *     קטגוריות (a rule for a merchant, only when he ticks "all from this merchant"), שמות תצוגה, מנויים, תנועות ידניות.
 *     It never edits תנועות, _moneyman or בנק: the nightly build applies the overrides.
 * v7 (21.12.2026, by his request): the settings screen writes the "הגדרות" tab (the alerts, and the feature switches the nightly scripts read).
 */
function doGet() {
  var out = HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('הכסף שלי')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover')
    .addMetaTag('apple-mobile-web-app-capable', 'yes')
    .addMetaTag('mobile-web-app-capable', 'yes')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
  var icon = iconUrl_();
  return icon ? out.setFaviconUrl(icon) : out;
}

// v6: the app icon, icon-192.png in the owner's own Drive, shared by link (the logo only, no data).
// v8 (21.12.2026): its file id is "dashboardIcon" in profile.json, left in "_מצב" (profile.icon) by the nightly build. None = no icon of its own.
function iconUrl_() {
  var id = state_(SpreadsheetApp.getActiveSpreadsheet(), 'profile.icon');
  return typeof id === 'string' && /^[\w-]{10,100}$/.test(id) ? 'https://drive.google.com/thumbnail?id=' + id + '&sz=w192&f=icon.png' : '';
}
var TZ = 'Asia/Jerusalem';
function iso_(v) { return v instanceof Date ? Utilities.formatDate(v, TZ, 'yyyy-MM-dd') : String(v == null ? '' : v); }
/** Every cell of a tab, header included. A tab that does not exist gives an empty list, never an error (a new sheet may lack tabs). */
function raw_(ss, name) {
  var sh = ss.getSheetByName(name);
  return sh ? sh.getDataRange().getValues() : [];
}
/** The month key "yyyy-MM" of a row. The cell is normally text; a cell Sheets turned into a date, or an empty one, is rebuilt (from the row's date). */
function month_(v, date) {
  if (v instanceof Date) return Utilities.formatDate(v, TZ, 'yyyy-MM');
  var s = String(v == null ? '' : v);
  if (/^\d{4}-\d{2}$/.test(s)) return s;
  if (/^\d{4}-\d{2}-/.test(s)) return s.slice(0, 7);
  var d = iso_(date);
  return /^\d{4}-\d{2}/.test(d) ? d.slice(0, 7) : s;
}
/** The accounts of the profile (banks, and cards with their billing day and paying account), left in the hidden "_מצב" tab by the nightly build. [] before it ran. */
// "_מצב" is read once per request (four keys are asked for on every load); the cache lives only as long as this one execution.
var STATE_ROWS_ = null;
function state_(ss, key) {
  var v = STATE_ROWS_ || (STATE_ROWS_ = raw_(ss, '_מצב')), s = '';
  for (var k = 1; k < v.length; k++) if (String(v[k][0]) === key) s = String(v[k][1] || '');
  try { return JSON.parse(s); } catch (e) { return null; }
}
function accounts_(ss) { var a = state_(ss, 'profile.accounts'); return a instanceof Array ? a : []; }
// cardsDue (in getData): the next charge of every card as the One Zero connector reports it ({ at, cards: [{ last4, source, provider, amount, date }] },
// amount null = unknown), left in "_מצב" (onezero.cards) by onezero-sync.mjs. null before the first sync.
/** The owner's own names in bank transfer texts, fixes for cut or joined names, and her own line for the budget tab (profile.json, left by the nightly build). */
function me_(ss) {
  var m = state_(ss, 'profile.me') || {}, str = function (x) { return typeof x === 'string' && x.length <= 60; };
  // v7: a choice made on the settings screen shows at once, before the nightly build writes it into "_מצב"
  var t = settingsRows_(ss), al = bool_(t.feature_allowance), hh = bool_(t.feature_household);
  if (al !== null) m.allowance = al;
  if (hh === false) m.household = null;
  else if (hh === true || (m.household && typeof m.household === 'object')) {
    var h0 = m.household && typeof m.household === 'object' ? m.household : {};
    m.household = { on: hh === true || h0.on === true, car: h0.car, dog: h0.dog, housing: h0.housing };
    Object.keys(HOUSEHOLD_KEYS_).forEach(function (k) { var v = bool_(t[k]); if (v !== null) m.household[HOUSEHOLD_KEYS_[k]] = v; });
  }
  return { names: (m.names instanceof Array ? m.names : []).filter(str).slice(0, 10),
    fixes: (m.fixes instanceof Array ? m.fixes : []).filter(function (f) { return f instanceof Array && f.length === 2 && str(f[0]) && str(f[1]) && f[0]; }).slice(0, 30),
    note: typeof m.note === 'string' && m.note.length <= 400 ? m.note : '',
    // ui-polish (ב14): the profile's features.allowance, so the page shows the expected allowance only to whoever has one; null = not written yet
    allowance: typeof m.allowance === 'boolean' ? m.allowance : null,
    // package 4 (household): present only when the profile turns the household feature on; null for everyone else
    household: m.household && typeof m.household === 'object' ? { on: m.household.on === true, car: hb_(m.household.car), dog: hb_(m.household.dog),
      housing: hb_(m.household.housing) } : null,
    display: display_(m.display) };
}
function hb_(v) { return typeof v === 'boolean' ? v : null; }
// v8 (21.12.2026): the owner's own display names, links and fees ("display" in profile.json; Index.html useDisplay). Absent = {}.
function display_(x) {
  if (!x || typeof x !== 'object' || x instanceof Array) return {};
  var str = function (v, n) { return typeof v === 'string' && v.length > 0 && v.length <= n; };
  var pairs = function (l, n) { return (l instanceof Array ? l : []).filter(function (p) { return p instanceof Array && str(p[0], 200) && str(p[1], n); }).slice(0, 100); };
  var map = function (o, ok) { var r = {}; if (o && typeof o === 'object' && !(o instanceof Array)) Object.keys(o).slice(0, 300).forEach(function (k) { if (k.length <= 200 && ok(o[k])) r[k] = o[k]; }); return r; };
  return { names: map(x.names, function (v) { return str(v, 60); }), auto: pairs(x.auto, 60), brands: pairs(x.brands, 60), links: pairs(x.links, 400),
    etfFee: map(x.etfFee, function (v) { return typeof v === 'number' && isFinite(v) && v >= 0 && v < 10; }), broker: str(x.broker, 60) ? x.broker : '' };
}

// ---------- v7: the settings screen (the "הגדרות" tab: key, value, updated) ----------
// The alerts: the same keys, ranges and defaults as SETTINGS_ in dashboard-api/Api.gs and lib/settings-defaults.mjs (alerts.mjs reads them at night).
// key -> [kind, min, max, default]
var SETTINGS_ = { alert_charge_min: ['n', 0, 100000, 400], alert_charge_ratio: ['n', 1, 20, 2.5], alert_new_merchant_min: ['n', 0, 100000, 300], alerts_show_amounts: ['b', 0, 0, true],
  alert_on_charge: ['b', 0, 0, true], alert_on_double: ['b', 0, 0, true], alert_on_target: ['b', 0, 0, true], alert_on_monthly: ['b', 0, 0, true],
  alert_on_sync: ['b', 0, 0, true], alert_on_standing: ['b', 0, 0, true],
  alert_on_planned_missing: ['b', 0, 0, true], alert_planned_grace_days: ['n', 1, 30, 7], alert_on_planned_change: ['b', 0, 0, true] };
// The feature switches (lib/settings-defaults.mjs FEATURE_KEYS, HOUSEHOLD_KEYS): lib/profile.mjs reads them over profile.json when a nightly script starts.
// Empty = what profile.json says. Features that need a connection or a secret stay in profile.json and are only shown.
var FEATURE_KEYS_ = { feature_household: 'household', feature_allowance: 'allowance', feature_holdings: 'holdings', feature_creditOffers: 'creditOffers' };
var HOUSEHOLD_KEYS_ = { household_housing: 'housing', household_car: 'car', household_dog: 'dog' };
var SETTINGS_TAB_ = 'הגדרות', SETTINGS_HEAD_ = ['מפתח', 'ערך', 'עודכן'];
function bool_(v) { var s = String(v).toLowerCase(); return v === true || s === 'true' ? true : v === false || s === 'false' ? false : null; }
// the tab as { key: value }, read once per request
var SET_ROWS_ = null;
function settingsRows_(ss) {
  if (SET_ROWS_) return SET_ROWS_;
  SET_ROWS_ = {}; raw_(ss, SETTINGS_TAB_).slice(1).forEach(function (r) { if (r[0]) SET_ROWS_[String(r[0])] = r[1]; });
  return SET_ROWS_;
}
/** What the screen shows: the alerts (value or default), each feature (the tab's choice, else what the last nightly build ran with, else off),
 *  the household's housing / car / dog (true, false or null = by the data), and the features kept in profile.json (null before a build wrote them). */
function settingsView_(ss) {
  var t = settingsRows_(ss), built = state_(ss, 'profile.features'), b = built && typeof built === 'object' ? built : null, alerts = {}, features = {}, home = {};
  Object.keys(SETTINGS_).forEach(function (k) {
    var s = SETTINGS_[k], v = t[k], n = Number(v);
    alerts[k] = s[0] === 'b' ? (v === '' || v == null ? s[3] : bool_(v) === true) : (v === '' || v == null || !isFinite(n) || n < s[1] || n > s[2] ? s[3] : n);
  });
  Object.keys(FEATURE_KEYS_).forEach(function (k) { var f = FEATURE_KEYS_[k], v = bool_(t[k]); features[f] = v !== null ? v : !!(b && b[f] === true); });
  if (bool_(t.feature_allowance) === null && !b) { var m = state_(ss, 'profile.me'); if (m && typeof m.allowance === 'boolean') features.allowance = m.allowance; }
  var bh = b && b.home && typeof b.home === 'object' ? b.home : {};
  Object.keys(HOUSEHOLD_KEYS_).forEach(function (k) { var f = HOUSEHOLD_KEYS_[k], v = bool_(t[k]); home[f] = v !== null ? v : hb_(bh[f]); });
  return { alerts: alerts, features: features, home: home, built: !!b,
    fixed: b ? { oneZeroConnector: b.oneZeroConnector === true, moneyMarketFund: b.moneyMarketFund === true } : null };
}
/** Saves the screen's changes ({ key: value }). Every value is checked before anything is written. Returns the screen's new view. */
function saveSettings(ch) {
  if (!ch || typeof ch !== 'object' || ch instanceof Array) throw new Error('אין שינויים לשמור');
  var keys = Object.keys(ch);
  if (!keys.length || keys.length > 30) throw new Error('אין שינויים לשמור');
  keys.forEach(function (k) {
    var v = ch[k], s = Object.prototype.hasOwnProperty.call(SETTINGS_, k) ? SETTINGS_[k] : null;
    var ok = s ? (s[0] === 'b' ? typeof v === 'boolean' : typeof v === 'number' && isFinite(v) && v >= s[1] && v <= s[2])
      : Object.prototype.hasOwnProperty.call(FEATURE_KEYS_, k) ? typeof v === 'boolean'
      : Object.prototype.hasOwnProperty.call(HOUSEHOLD_KEYS_, k) ? typeof v === 'boolean' || v === null : false;
    if (!ok) throw new Error('ערך לא תקין: ' + String(k).slice(0, 40));
  });
  return locked_(function () {
    var sh = sheet_(SETTINGS_TAB_, SETTINGS_HEAD_);
    keys.forEach(function (k) { upsert_(sh, k, [k, ch[k] === null ? '' : ch[k], now_()]); });
    SET_ROWS_ = null;
    return settingsView_(SpreadsheetApp.getActiveSpreadsheet());
  });
}
function tab_(ss, name) {
  var v = raw_(ss, name), out = [];
  for (var k = 1; k < v.length; k++) { if (!v[k].join('')) continue; out.push(v[k].map(iso_)); }
  return out;
}

function getData() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var cats = cats_(ss);
  var t = raw_(ss, 'תנועות');
  // overrides written since the last nightly build are applied here too, so a change shows at once
  var ovr = {};
  tab_(ss, 'עקיפות').forEach(function (r) { if (r[0]) ovr[String(r[0])] = { cat: String(r[1] || ''), tags: String(r[2] || ''), split: String(r[5] || '') }; });
  var rows = [], ids = {};
  for (var i = 1; i < t.length; i++) {
    var r = t[i];
    if (!r[0]) continue;
    var id = String(r[9] || ''), par = String(r[11] || ''), o = ovr[par || id];
    ids[par || id] = 1;
    // [date, month, source, desc, amount, type, category, fixed, note, id, tags, parent id (a split part), then the v2 columns below]
    var oc = o && o.cat && !par ? o.cat : '', cat = oc || String(r[6]);
    rows.push([iso_(r[0]), month_(r[1], r[0]), String(r[2]), String(r[3]), Number(r[4]) || 0,
      oc ? typeFor_(cat, String(r[5]), Number(r[4]) || 0) : String(r[5]), cat, String(r[7]), String(r[8] || ''), id, o ? o.tags : String(r[10] || ''), par,
      // data model v2 (empty on a tab built before it): billing date, installment "n/of", purchase id, planned charge, group
      iso_(r[12]) || iso_(r[0]), String(r[13] || ''), String(r[14] || ''), String(r[15] || ''), String(r[16] || '')]);
  }
  // manual transactions not yet in the nightly build
  tab_(ss, 'תנועות ידניות').forEach(function (m) {
    var mid = String(m[6] || ''); if (!mid || ids[mid] || m[1] === '') return;
    var d = String(m[0]).slice(0, 10), amt = Number(m[1]) || 0, o = ovr[mid], mc = o && o.cat ? o.cat : String(m[3] || 'לא מסווג');
    rows.push([d, d.slice(0, 7), String(m[4] || 'ידני'), String(m[2] || ''), amt, typeFor_(mc, amt >= 0 ? 'הכנסה' : 'הוצאה', amt),
      mc, 'לא', 'נוסף ידנית', mid, o ? o.tags : '', '', d, '', '', '', '']);
  });
  rows = applySplits_(rows, ovr);
  var f = raw_(ss, 'עדכניות');
  var fresh = [];
  for (var j = 1; j < f.length; j++) {
    if (!f[j][0]) continue;
    fresh.push({ source: String(f[j][0]), last: iso_(f[j][1]), days: Number(f[j][2]) || 0,
      status: String(f[j][3]), ok: iso_(f[j][4]) || String(f[j][4] || ''), detail: String(f[j][5] || '') });
  }
  var rules = raw_(ss, 'קטגוריות').slice(1).map(function (r) { return String(r[1] || ''); });
  return { rows: rows, fresh: fresh, goals: tab_(ss, 'יעדים'), assets: tab_(ss, 'נכסים'), ins: tab_(ss, 'ביטוחים'), insights: tab_(ss, 'תובנות'),
    names: tab_(ss, 'שמות תצוגה'), subs: tab_(ss, 'מנויים'), hold: tab_(ss, 'אחזקות'), fund: tab_(ss, 'קרן כספית'), credit: tab_(ss, 'הצעות אשראי'),
    accounts: accounts_(ss), me: me_(ss), cats: cats, cardsDue: state_(ss, 'onezero.cards'), ruleCats: rules, planned: tab_(ss, 'חיובים מתוכננים'), settings: settingsView_(ss), stamp: Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm'),
    today: Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd') };
}

// The category definitions, left in "_מצב" by the nightly build (lib/categories.mjs): [name, group, kind, counted, fixed, nofix, colour, icon, role].
// null before the first build that writes them; the dashboard then keeps its own built-in list. The internal ones are read here once per request.
var INTERNAL_CATS_ = { 'כבר בגיליון מהכרטיס': 'card-charge', 'בין החשבונות שלי': 'transfer', 'חיסכון ופיקדונות': 'savings', 'קרן כספית / ני"ע': 'investments' };
function cats_(ss) {
  var c = state_(ss, 'categories'), str = function (x) { return typeof x === 'string' && x.length <= 60; };
  if (!(c instanceof Array)) return null;
  c = c.filter(function (x) { return x instanceof Array && str(x[0]) && x[0]; }).slice(0, 200)
    .map(function (x) { return [x[0], str(x[1]) ? x[1] : '', /^(expense|income|internal)$/.test(x[2]) ? x[2] : 'expense', x[3] ? 1 : 0, x[4] ? 1 : 0, x[5] ? 1 : 0,
      /^#[0-9a-fA-F]{6}$/.test(x[6] || '') ? x[6] : '', /^[a-z]{1,12}$/.test(x[7] || '') ? x[7] : 'dot', str(x[8]) ? x[8] : '']; });
  if (!c.length) return null;
  INTERNAL_CATS_ = {}; c.forEach(function (x) { if (x[2] === 'internal') INTERNAL_CATS_[x[0]] = x[8] || 'internal'; });
  return c;
}
// The type follows the category (same rule in Index.html and lib/categories.mjs): an internal category is never counted
// ("כרטיס" for a card charge, "פנימי" for the rest), and leaving one returns the type by the amount's sign. Applied where the dashboard changed the category.
function typeFor_(cat, type, amt) {
  if (INTERNAL_CATS_[cat]) return INTERNAL_CATS_[cat] === 'card-charge' ? 'כרטיס' : 'פנימי';
  if (type === 'פנימי' || type === 'כרטיס') return amt >= 0 ? 'הכנסה' : 'הוצאה';
  return type;
}

/** "קטגוריה: 300; קטגוריה: 100" -> [[cat, 300], [cat, 100]] */
function parseSplit_(spec) {
  return String(spec || '').split(';').map(function (p) { var i = p.lastIndexOf(':'); return i < 0 ? null : [p.slice(0, i).trim(), Math.abs(Number(p.slice(i + 1))) || 0]; })
    .filter(function (x) { return x && x[0] && x[1] > 0; });
}
/** v5: a split transaction becomes one row per category (id#1, id#2…); the last part takes the remainder, so the parts always add up. */
function applySplits_(rows, ovr) {
  var groups = {}, order = [];
  rows.forEach(function (r) { var k = r[11] || r[9]; if (!groups[k]) { groups[k] = []; order.push(k); } groups[k].push(r); });
  var out = [];
  order.forEach(function (k) {
    var g = groups[k], o = ovr[k], built = !!g[0][11];
    if (!o && !built) { out.push(g[0]); return; }
    var spec = o ? parseSplit_(o.split) : null;
    if (!o) { g.forEach(function (r) { out.push(r); }); return; }
    var tot = Math.round(g.reduce(function (a, r) { return a + r[4]; }, 0) * 100) / 100, p = g[0];
    if (!spec.length) {
      if (!built) { out.push(g[0]); return; }
      out.push([p[0], p[1], p[2], p[3], tot, p[5], o.cat || g[g.length - 1][6], p[7], String(p[8]).replace(/ · פוצל$/, ''), k, o.tags, ''].concat(p.slice(12)));
      return;
    }
    var sign = tot < 0 ? -1 : 1, left = Math.abs(tot);
    spec.forEach(function (x, i) {
      var a = i === spec.length - 1 ? left : Math.min(x[1], left); left = Math.round((left - a) * 100) / 100;
      var note = String(p[8]).replace(/ · פוצל$/, '');
      out.push([p[0], p[1], p[2], p[3], sign * a, p[5], x[0], p[7], (note ? note + ' · ' : '') + 'פוצל', k + '#' + (i + 1), o.tags, k].concat(p.slice(12)));
    });
  });
  return out;
}

// ---------- writes (v4) ----------
function sheet_(name, head) {
  var ss = SpreadsheetApp.getActiveSpreadsheet(), sh = ss.getSheetByName(name);
  if (!sh) { sh = ss.insertSheet(name); sh.setRightToLeft(true); sh.appendRow(head); sh.setFrozenRows(1); }
  return sh;
}
function upsert_(sh, key, values) {
  var v = sh.getDataRange().getValues();
  for (var i = 1; i < v.length; i++) if (String(v[i][0]) === key) { sh.getRange(i + 1, 1, 1, values.length).setValues([values]); return; }
  sh.appendRow(values);
}
function locked_(fn) {
  var lock = LockService.getScriptLock(); lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}
function now_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm'); }

/** Category (and tags) of one transaction; optionally a rule for every transaction from the same merchant. */
function saveTx(p) {
  return locked_(function () {
    var sh = sheet_('עקיפות', ['מזהה תנועה', 'קטגוריה', 'תגיות', 'עודכן', 'תיאור (לזיהוי)', 'פיצול']);
    if (!p || !p.id) throw new Error('חסר מזהה תנועה');
    if (!sh.getRange(1, 6).getValue()) sh.getRange(1, 6).setValue('פיצול');
    upsert_(sh, String(p.id), [String(p.id), String(p.cat || ''), String(p.tags || ''), now_(), String(p.desc || ''), String(p.split || '')]);
    if (p.rule && p.desc && p.cat) {
      var r = sheet_('קטגוריות', ['בית עסק', 'קטגוריה']);
      upsert_(r, String(p.desc), [String(p.desc), String(p.cat)]);
    }
    return 'ok';
  });
}
/** Display name for a raw description (empty name = back to the automatic name). */
function saveName(raw, name) {
  return locked_(function () {
    var sh = sheet_('שמות תצוגה', ['תיאור מקורי', 'שם תצוגה']);
    upsert_(sh, String(raw), [String(raw), String(name || '')]);
    return 'ok';
  });
}
/** Subscription decision: פעיל / לא מנוי / בוטל. */
function saveSub(name, status, amount) {
  return locked_(function () {
    var sh = sheet_('מנויים', ['בית עסק', 'סטטוס', 'סכום חודשי', 'עודכן']);
    upsert_(sh, String(name), [String(name), String(status), Number(amount) || '', now_()]);
    return 'ok';
  });
}
/** A manual transaction (cash, another bank account). Amount: negative = expense. */
function addManual(p) {
  return locked_(function () {
    var sh = sheet_('תנועות ידניות', ['תאריך', 'סכום', 'תיאור', 'קטגוריה', 'מקור', 'הערה', 'מזהה']);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(p.date)) || isNaN(Number(p.amount))) throw new Error('תאריך או סכום לא תקינים');
    var id = 'manual-' + Utilities.getUuid().slice(0, 8);
    sh.appendRow(['', Number(p.amount), String(p.desc || ''), String(p.cat || 'לא מסווג'), String(p.source || 'ידני'), String(p.note || ''), id]);
    sh.getRange(sh.getLastRow(), 1).setNumberFormat('@').setValue(String(p.date));
    return id;
  });
}
