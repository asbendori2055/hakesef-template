/*
 * Local preview only. Stubs google.script.run with FAKE data in the shape Code.gs returns.
 * Nothing here comes from the real sheet: every amount, merchant and product is invented,
 * generated from a fixed seed so the page looks the same on every reload.
 * The only real-world strings are the identifiers Index.html itself keys on
 * (source names, category names, row types).
 */
(function () {
  'use strict';

  // ---------- deterministic random ----------
  var seed = 20261215;
  function rnd() { seed |= 0; seed = seed + 0x6D2B79F5 | 0; var t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }
  function between(a, b) { return a + rnd() * (b - a); }
  function pick(a) { return a[Math.floor(rnd() * a.length)]; }
  function r2(n) { return Math.round(n * 100) / 100; }

  // ---------- dates ----------
  function pad(n) { return String(n).padStart(2, '0'); }
  function isoOf(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  var NOW = new Date(), TODAY = isoOf(NOW), CUR = TODAY.slice(0, 7), TODAY_DAY = NOW.getDate();
  function addM(m, k) { var y = +m.slice(0, 4), mo = +m.slice(5, 7) - 1 + k; y += Math.floor(mo / 12); mo = ((mo % 12) + 12) % 12; return y + '-' + pad(mo + 1); }
  function addDays(iso, k) { var d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + k); return isoOf(d); }
  function dim(m) { return new Date(+m.slice(0, 4), +m.slice(5, 7), 0).getDate(); }

  var BANK = 'עו"ש One Zero', ISRA = 'ישראכרט', MAX = 'מקס';

  // ---------- transactions ----------
  // [date, month, source, desc, amount, type, category, fixed, note, id, tags, parent id]
  var rows = [], n = 0;
  function tx(m, day, source, desc, amt, type, cat, fixed, note, tags) {
    day = Math.min(day, dim(m));
    if (m === CUR && day > TODAY_DAY) return null;
    n++;
    var id = source === ISRA ? 'isracard-1234-' + n : source === MAX ? 'max-5678-' + n : source === BANK ? 'onezero-' + n : 'manual-' + n;
    var r = [m + '-' + pad(day), m, source, desc, r2(amt), type, cat, fixed ? 'כן' : 'לא', note || '', id, tags || '', ''];
    rows.push(r);
    return r;
  }

  var VARIABLE = [
    // [category, merchants, min, max, times per month]
    ['סופר ומכולת', ['סופר השכונה', 'מרכול הדקל', 'ירקות השדה'], 40, 320, 7],
    ['מסעדות ובתי קפה', ['קפה הפינה', 'פיצה נפוליטנה', 'חומוס הגינה', 'סושי קו'], 28, 190, 6],
    ['קניות אונליין', ['WEBSHOP ONLINE', 'MEGA MARKETPLACE', 'חנות הרשת'], 35, 420, 3],
    ['בריאות ופארם', ['בית מרקחת הלב', 'פארם סנטר'], 25, 180, 2],
    ['תחבורה וחניה', ['חניון העיר', 'רכבת קלה', 'מונית מהירה'], 9, 75, 5],
    ['ביגוד והנעלה', ['בגדי אופנה פלוס', 'נעלי הדרך'], 90, 480, 1],
    ['טיפול אישי', ['קליניקה לדוגמה'], 300, 380, 2],
    ['טיפוח', ['מספרת הקצה'], 70, 110, 1],
    ['לימודים וספרים', ['ספרים ועוד'], 45, 160, 1],
    ['מתנות', ['חנות המתנות'], 80, 250, 1],
    ['אלקטרוניקה', ['גאדג\'טים בע"מ'], 120, 900, 0.3]
  ];
  var SUBS = [['STREAMFLIX COM', 49.9], ['MUSICBOX PREMIUM', 23.9], ['CLOUDSPACE STORAGE', 11.9], ['NEWSREADER APP', 34]];

  // ?data=full (datasets.js): 18 months instead of 14, plus yearly charges below. The default stays exactly as it was.
  var DS = window.__PREVIEW_DATASETS__ || null, FULL = !!(DS && DS.full), SPAN = FULL ? 17 : 13;
  var FIRST = addM(CUR, -SPAN);
  for (var k = 0; k <= SPAN; k++) {
    var m = addM(FIRST, k), season = 1 + 0.18 * Math.sin(k / 2.1);
    // income
    tx(m, 9, BANK, 'משכורת חברה לדוגמה בע"מ', 13400 + Math.round(between(-250, 450)), 'הכנסה', 'משכורת', false);
    tx(m, 28, BANK, 'ביטוח לאומי קצבה', 1850, 'הכנסה', 'ביטוח לאומי', false);
    if (k % 3 === 1) tx(m, 17, BANK, 'העברה מ- דנה לדוגמה', Math.round(between(80, 400)), 'הכנסה', 'העברות מאחרים', false);
    if (k % 4 === 2) tx(m, 21, BANK, 'ריבית זכות', r2(between(6, 31)), 'הכנסה', 'ריבית', false);
    // fixed costs
    tx(m, 1, BANK, 'שכר דירה - הוראת קבע', -4200, 'הוצאה', 'בית', true);
    tx(m, 5, BANK, 'ועד בית', -180, 'הוצאה', 'בית', true);
    if (k % 2 === 0) { tx(m, 12, ISRA, 'חשמל', -Math.round(between(260, 520)), 'הוצאה', 'בית', true); tx(m, 14, ISRA, 'ארנונה', -640, 'הוצאה', 'בית', true); }
    else tx(m, 13, ISRA, 'תאגיד מים', -Math.round(between(90, 160)), 'הוצאה', 'בית', true);
    tx(m, 3, MAX, 'מועדון כושר אנרגיה', -219, 'הוצאה', 'ספורט ופנאי', true);
    tx(m, 6, ISRA, 'סלולר ישיר', -45, 'הוצאה', 'מנויים ודיגיטל', true);
    tx(m, 15, BANK, 'דמי מנוי חשבון', -15, 'הוצאה', 'עמלות בנק', true);
    SUBS.forEach(function (s, i) { if (i < 3 || k >= 9) tx(m, 4 + i * 5, MAX, s[0], -s[1], 'הוצאה', 'מנויים ודיגיטל', true); });
    // variable spending
    VARIABLE.forEach(function (v) {
      var times = v[4] < 1 ? (rnd() < v[4] ? 1 : 0) : Math.max(1, Math.round(v[4] * season * between(0.7, 1.3)));
      for (var i = 0; i < times; i++) tx(m, 1 + Math.floor(rnd() * dim(m)), rnd() < 0.55 ? ISRA : MAX, pick(v[1]), -between(v[2], v[3]), 'הוצאה', v[0], false);
    });
    if (k % 5 === 3) tx(m, 19, BANK, 'העברה ל- יואב לדוגמה', -Math.round(between(100, 350)), 'הוצאה', 'העברות לאחרים', false);
    // internal moves (not income, not expense)
    tx(m, 2, BANK, 'חיוב מ-ישראכרט', -Math.round(between(2100, 3400)), 'פנימי', 'כבר בגיליון מהכרטיס', false);
    tx(m, 10, BANK, 'חיוב מ-מקס', -Math.round(between(900, 1700)), 'פנימי', 'כבר בגיליון מהכרטיס', false);
    tx(m, 11, BANK, 'הוראתקבע לחיסכון', -1000, 'פנימי', 'חיסכון ופיקדונות', false);
    if (k % 2 === 1) tx(m, 16, BANK, 'כספית ני קניה/מור', -1500, 'פנימי', 'קרן כספית / ני"ע', false);
  }
  if (FULL) {
    // yearly charges, each seen twice in 18 months (fixed amounts: they draw nothing from the random sequence)
    [-16, -4].forEach(function (b) { tx(addM(CUR, b), 7, ISRA, 'ביטוח רכב מקיף - חידוש שנתי', -3480, 'הוצאה', 'רכב', false); });
    [-14, -2].forEach(function (b) { tx(addM(CUR, b), 22, MAX, 'מכון רישוי - טסט שנתי', -1260, 'הוצאה', 'רכב', false); });
    [-12, 0].forEach(function (b) { tx(addM(CUR, b), 1, BANK, 'אגרת רישוי רכב', -1530, 'הוצאה', 'רכב', false); });
  }
  // a few special rows in the current month: unclassified, tagged, split, manual
  tx(CUR, 2, ISRA, 'TXN 4471 UNKNOWN SHOP', -86.4, 'הוצאה', 'לא מסווג', false);
  tx(CUR, 4, MAX, 'עסק לא מזוהה 20', -132, 'הוצאה', 'לא מסווג', false);
  tx(CUR, 3, ISRA, 'מלון הים התיכון', -780, 'הוצאה', 'תחביבים ופנאי', false, '', 'חופשה');
  var sp = tx(CUR, 5, ISRA, 'היפר הכל בו', -400, 'הוצאה', 'סופר ומכולת', false, 'פוצל');
  if (sp) {
    var base = sp[9]; sp[4] = -300; sp[9] = base + '#1'; sp[11] = base;
    rows.push([sp[0], sp[1], sp[2], sp[3], -100, 'הוצאה', 'בית', 'לא', 'פוצל', base + '#2', '', base]);
  }
  tx(CUR, 6, 'מזומן', 'שוק האיכרים', -60, 'הוצאה', 'סופר ומכולת', false, 'נוסף ידנית');
  rows.sort(function (a, b) { return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0; });

  // ---------- freshness ----------
  var yesterday = addDays(TODAY, -1);
  var fresh = [
    { source: 'כרטיסים (מקס וישראכרט)', last: yesterday, days: 1, status: '✓ מעודכן', ok: TODAY, detail: '' },
    { source: BANK, last: yesterday, days: 1, status: '✓ מעודכן', ok: TODAY, detail: '' },
    { source: 'הטבלה המאוחדת', last: TODAY, days: 0, status: '✓ מעודכן', ok: TODAY + ' 03:10', detail: '' },
    { source: 'אחזקות (קובץ ידני)', last: addDays(TODAY, -41), days: 41, status: '⚠ ישן', ok: addDays(TODAY, -41), detail: 'צריך לייבא קובץ חדש.' }
  ];

  // ---------- goals: [type, name, month, amount, note, learned, mode] ----------
  var goals = [
    ['קטגוריה', 'סופר ומכולת', '', 1300, 'לפי ממוצע', 1260, ''],
    ['קטגוריה', 'מסעדות ובתי קפה', '', 550, 'יעד להורדה', 640, 'ידני'],
    ['קטגוריה', 'קניות אונליין', '', 500, '', 610, ''],
    ['קטגוריה', 'בריאות ופארם', '', 200, '', 190, ''],
    ['קטגוריה', 'תחבורה וחניה', '', 220, '', 205, ''],
    ['קטגוריה', 'ביגוד והנעלה', '', 250, '', 280, ''],
    ['קטגוריה', 'טיפול אישי', '', 700, 'קבוע', 690, 'ידני'],
    ['קטגוריה', 'מנויים ודיגיטל', '', 170, '', 165, ''],
    ['קטגוריה', 'בית', '', 5200, 'שכירות וחשבונות', 5150, ''],
    ['קטגוריה', 'ספורט ופנאי', '', 220, '', 219, ''],
    ['אירוע', 'חופשה קצרה', CUR, 1200, 'סוף שבוע'],
    ['אירוע', 'מתנה לחתונה', addM(CUR, 1), 500, ''],
    ['אירוע', 'ביטוח רכב שנתי', addM(CUR, 3), 2400, 'תשלום אחד'],
    ['תרחיש', 'שכר דירה גבוה יותר', '', 800, 'הערכה'],
    ['תרחיש', 'חשבונות בית', '', 350, 'הערכה'],
    ['חיסכון', '', '', 2500, 'יעד חיסכון חודשי'],
    ['יעד', 'קרן חירום', addM(CUR, 8), 40000, 'קרן כספית'],
    ['יעד', 'מקדמה לדירה', addM(CUR, 40), 250000, '']
  ];

  // ---------- assets: [date, product, group, company, value, counted, fee, ytd, note] ----------
  var assets = [];
  [[-150, 0.93], [-60, 0.97], [-1, 1]].forEach(function (s) {
    var d = addDays(TODAY, s[0]), f = s[1];
    assets.push([d, 'עובר ושב', 'נזיל', 'One Zero', Math.round(8200 * (2 - f)), 'כן', '15 ₪ לחודש', '', s[0] === -1 ? 'יתרה צפויה 7,880 ₪ אחרי 320 ₪ חיובים ממתינים' : '']);
    assets.push([d, 'קרן כספית', 'נזיל', 'One Zero', Math.round(31500 * f), 'כן', '', '', 'קרן חירום']);
    assets.push([d, 'פיקדון חיסכון', 'חיסכון', 'One Zero', Math.round(12000 * f), 'כן', '', '', '']);
    assets.push([d, 'תיק השקעות', 'השקעות', 'בית השקעות', Math.round(46800 * f), 'כן', '0.1% מצבירה', 0.064, '']);
    assets.push([d, 'קרן השתלמות', 'טווח בינוני', 'בית השקעות לדוגמה', Math.round(58300 * f), 'כן', '0.6% מצבירה', 0.071, 'נזילה בעוד 3 שנים']);
    assets.push([d, 'קופת גמל להשקעה', 'טווח בינוני', 'בית השקעות לדוגמה', Math.round(21400 * f), 'כן', '0.55% מצבירה', 0.058, '']);
    assets.push([d, 'קרן פנסיה', 'פנסיוני', 'חברת ביטוח לדוגמה', Math.round(142000 * f), 'לא', '0.22% מצבירה + 1.5% מהפקדה', 0.082, 'לא נספר בנזיל']);
  });

  // ---------- insurance: [cover, company, category, amount, monthly cost, start, end, status, note] ----------
  var ins = [
    ['ביטוח בריאות משלים', 'קופת חולים לדוגמה', 'בריאות', 'שב"ן', 42, addM(CUR, -30) + '-01', '', 'פעיל', ''],
    ['ביטוח דירה (תכולה)', 'חברת ביטוח לדוגמה', 'רכוש', '120,000 ₪', 38, addM(CUR, -11) + '-01', addDays(TODAY, 18), 'פעיל', 'מתחדש בקרוב'],
    ['ביטוח חיים (ריסק)', 'חברת ביטוח לדוגמה', 'חיים', '500,000 ₪', 29, addM(CUR, -20) + '-01', addM(CUR, 100) + '-01', 'פעיל', ''],
    ['ביטוח נסיעות לחו"ל', 'מבטח ישיר לדוגמה', 'נסיעות', '', 0, '', '', 'לבדוק', 'רק לפני טיסה'],
    ['אובדן כושר עבודה', '', 'הכנסה', '', 0, '', '', 'אין', 'לשקול'],
    ['ביטוח סיעודי פרטי', '', 'בריאות', '', 0, '', '', 'אין', '']
  ];

  // ---------- insights: [date, type, title, detail, tx id, his answer] ----------
  var rep = addDays(TODAY, -2), rep0 = addDays(TODAY, -16);
  var insights = [
    [rep, 'סיכום', 'שבועיים רגועים', 'ההוצאות היו 4% מתחת לממוצע של חצי שנה.', '', ''],
    [rep, 'חריגה', 'מסעדות מעל היעד', 'מסעדות ובתי קפה: 18% מעל היעד החודשי.', '', ''],
    [rep, 'מנויים', 'מנוי חדש זוהה', 'NEWSREADER APP יורד כבר ארבעה חודשים ברצף.', '', ''],
    [rep, 'שאלה', 'מה זה TXN 4471?', 'תנועה של 86 ₪ בלי קטגוריה. לאיזו קטגוריה לשייך?', '', ''],
    [rep, 'חיסכון', 'קצב חיסכון', 'נחסכו 2,500 ₪ בחודש בממוצע, לפי היעד.', '', ''],
    [rep0, 'סיכום', 'חודש יקר מהרגיל', 'חשבונות דו-חודשיים ירדו יחד.', '', ''],
    [rep0, 'שאלה', 'האם מועדון הכושר עדיין בשימוש?', '219 ₪ בחודש.', '', 'כן, פעמיים בשבוע'],
    [rep0, 'מחיר', 'עליית מחיר', 'STREAMFLIX עלה מ-44.9 ל-49.9 ₪.', '', ''],
    [rep0, 'יעד', 'קרן חירום', '79% מהיעד.', '', '']
  ];

  var names = [['סופר השכונה', 'סופר השכונה (ליד הבית)'], ['STREAMFLIX COM', 'Streamflix'], ['MUSICBOX PREMIUM', 'MusicBox']];
  // [merchant key, status, monthly amount, updated]
  var subs = [['STREAMFLIX COM', 'פעיל', 49.9, yesterday + ' 21:14'], ['MUSICBOX PREMIUM', 'פעיל', 23.9, yesterday + ' 21:14'], ['מועדון כושר', 'לא מנוי', '', yesterday + ' 21:15']];

  // ---------- holdings: [date, name, no, qty, price, value, value (currency), day %, cost, change %, p/l, share %, frozen] ----------
  var hd = addDays(TODAY, -6), hold = [
    [hd, 'קרן מחקה מדד עולמי', '5100001', 120, 182.5, 21900, 21900, 0.4, 19200, 14.1, 2700, 46.8, 'לא'],
    [hd, 'קרן מחקה מדד מקומי', '5100002', 310, 48.2, 14942, 14942, -0.2, 13800, 8.3, 1142, 31.9, 'לא'],
    [hd, 'אג"ח ממשלתי קצר', '5100003', 85, 104.1, 8848, 8848, 0.0, 8700, 1.7, 148, 18.9, 'לא'],
    [hd, 'מניה מושעית לדוגמה', '5100004', 40, 27.8, 1110, 1110, 0, 1900, -41.6, -790, 2.4, 'כן']
  ];

  // ---------- money-market fund: ['פרט', key, value] / ['חודש', yyyy-mm, price, return %] / ['מחיר', date, price] ----------
  var fund = [
    ['פרט', 'שם', 'קרן כספית לדוגמה (שקלית)'], ['פרט', 'סיווג', 'כספית שקלית'], ['פרט', 'דמי ניהול %', '0.15'], ['פרט', 'דמי נאמנות %', '0.02'],
    ['פרט', 'דמי הוספה %', '0'], ['פרט', 'מתחילת השנה %', '4.12'], ['פרט', 'מתחילת החודש %', '0.17'], ['פרט', '12 חודשים %', '4.31'],
    ['פרט', '24 חודשים %', '8.9'], ['פרט', 'מח"מ (שנים)', '0.21'], ['פרט', 'גודל הקרן (מיליון ₪)', '3250'], ['פרט', 'מקור', 'נתוני דוגמה'],
    ['פרט', 'עודכן', yesterday], ['פרט', 'נכון ל', addDays(TODAY, -2)]
  ];
  var px = 100;
  for (var q = 13; q >= 1; q--) { var ret = r2(between(0.29, 0.41)); px = r2(px * (1 + ret / 100)); fund.push(['חודש', addM(CUR, -q), px, ret]); }
  for (var w = 20; w >= 2; w -= 2) { px = r2(px * 1.0002); fund.push(['מחיר', addDays(TODAY, -w), px]); }
  fund.push(['פרט', 'מחיר', String(px)]);

  // ---------- credit offers: [checked, card, issuer, offer, cost, fit, saving per year, terms, source] ----------
  var credit = [
    [addDays(TODAY, -9), 'כרטיס קאשבק לדוגמה', 'מנפיק א׳', '1% החזר על כל קנייה, 3% בסופרים', 'ללא דמי כרטיס בשנה הראשונה', 'גבוהה: רוב ההוצאה בסופר ובאונליין', 'כ-620 ₪', 'מעל 3,000 ₪ בחודש', 'https://example.com/card-a'],
    [addDays(TODAY, -9), 'כרטיס נקודות לדוגמה', 'מנפיק ב׳', 'נקודות לטיסות, 1 על כל 30 ₪', '14.9 ₪ לחודש', 'בינונית', 'כ-280 ₪', 'פטור מדמי כרטיס מעל 5,000 ₪ בחודש', 'https://example.com/card-b'],
    [addDays(TODAY, -9), 'כרטיס בנקאי בסיסי', 'בנק לדוגמה', 'ללא הטבות, ללא עמלות המרה', 'חינם', 'נמוכה', '', '', '']
  ];

  var ruleCats = Array.from(new Set(VARIABLE.map(function (v) { return v[0]; }).concat(['בית', 'מנויים ודיגיטל', 'ספורט ופנאי', 'משכורת', 'עמלות בנק', 'לא מסווג'])));

  function getData() {
    var base = baseData();
    var d = DS ? DS.apply(base) : base;
    if (window.PREVIEW_DISPLAY) d.me = Object.assign({}, d.me, { display: window.PREVIEW_DISPLAY }); // serve.mjs PREVIEW_PROFILE
    return d;
  }
  function baseData() {
    return { rows: rows, fresh: fresh, goals: goals, assets: assets, ins: ins, insights: insights, names: names, subs: subs, hold: hold, fund: fund, credit: credit,
      me: { allowance: true }, // the demo owner gets the monthly allowance (features.allowance on)
      // v7: the settings screen (Code.gs settingsView_): the alerts at their defaults, the features as the demo owner has them
      settings: { alerts: { alert_charge_min: 400, alert_charge_ratio: 2.5, alert_new_merchant_min: 300, alerts_show_amounts: true, alert_on_charge: true, alert_on_double: true,
        alert_on_target: true, alert_on_monthly: true, alert_on_sync: true, alert_on_standing: true, alert_on_planned_missing: true, alert_planned_grace_days: 7, alert_on_planned_change: true },
        features: { household: false, allowance: true, holdings: true, creditOffers: true }, home: { housing: null, car: null, dog: null }, built: true,
        fixed: { oneZeroConnector: true, moneyMarketFund: true } },
      cats: window.PREVIEW_CATS || null, ruleCats: ruleCats, stamp: TODAY + ' ' + pad(NOW.getHours()) + ':' + pad(NOW.getMinutes()), today: TODAY };
  }

  // ---------- server functions (same names and return values as Code.gs) ----------
  var SERVER = {
    getData: getData,
    saveTx: function (p) { if (!p || !p.id) throw new Error('חסר מזהה תנועה'); return 'ok'; },
    saveName: function () { return 'ok'; },
    saveSettings: function (ch) { if (!ch || typeof ch !== 'object' || !Object.keys(ch).length) throw new Error('אין שינויים לשמור'); return 'ok'; },
    saveSub: function () { return 'ok'; },
    addManual: function (p) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(p && p.date)) || isNaN(Number(p.amount))) throw new Error('תאריך או סכום לא תקינים');
      return 'manual-' + Math.random().toString(16).slice(2, 10);
    }
  };

  // ---------- google.script.run: chainable, asynchronous, values pass through JSON like the real bridge ----------
  var SLOW = /[?&]slow(?:=(\d+))?\b/.exec(location.search), DELAY = SLOW ? +(SLOW[1] || 2500) : 200; // ?slow or ?slow=6000
  function runner(ok, fail, user) {
    return new Proxy({}, {
      get: function (_, name) {
        if (name === 'withSuccessHandler') return function (f) { return runner(f, fail, user); };
        if (name === 'withFailureHandler') return function (f) { return runner(ok, f, user); };
        if (name === 'withUserObject') return function (u) { return runner(ok, fail, u); };
        return function () {
          var args = JSON.parse(JSON.stringify(Array.prototype.slice.call(arguments)));
          console.log('[preview] google.script.run.' + String(name), args);
          setTimeout(function () {
            var res;
            try {
              if (/[?&]fail\b/.test(location.search)) throw new Error('שגיאת דוגמה (‎?fail)');
              if (!SERVER[name]) throw new Error('Script function not found: ' + String(name));
              res = SERVER[name].apply(null, args);
            } catch (e) { if (fail) fail(e, user); else console.warn('[preview] unhandled failure', e); return; }
            if (ok) ok(res === undefined ? null : JSON.parse(JSON.stringify(res)), user);
          }, DELAY);
        };
      }
    });
  }
  window.google = { script: {
    run: runner(null, null, undefined),
    host: { close: function () {}, setHeight: function () {}, setWidth: function () {}, editor: { focus: function () {} } },
    history: { push: function () {}, replace: function () {}, setChangeHandler: function () {} },
    url: { getLocation: function (cb) { cb({ hash: location.hash.slice(1), parameter: {}, parameters: {} }); } }
  } };
  window.__PREVIEW_MOCK__ = { getData: getData };
})();
