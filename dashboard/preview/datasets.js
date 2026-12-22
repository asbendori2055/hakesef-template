/*
 * Local preview only. Fixed demo data sets, picked with ?data= in the preview URL:
 *   (none)        the default mock (mock.js, 14 months), unchanged
 *   ?data=empty   every tab empty: a new user's first day
 *   ?data=sparse  five weeks of a new user: two bank accounts, cards billed once a month, an installment purchase,
 *                 a transfer between her own accounts, rent, bi-monthly arnona, electricity, a very long English merchant;
 *                 no goals, no investments, no insurance
 *   ?data=full    18 months in the shape of the default mock, plus yearly charges (car test, car insurance) - built in mock.js
 *   ?data=household  package 4: eight months of a renter with a car and a dog, the household feature on (me.household), the category template's
 *                 groups (d.cats), and the "חיובים מתוכננים" tab (d.planned) with confirmed, detected (זוהה), refused and ended rows.
 *                 Add &goals=0 for the same user before she set any goal.
 * Every amount, name and merchant is invented. Nothing comes from data/ or secrets/. Keep it that way.
 * Loaded before mock.js (serve.mjs adds both tags); mock.js calls __PREVIEW_DATASETS__.apply() from getData().
 */
(function () {
  'use strict';
  var m = /[?&]data=(\w+)/.exec(location.search), name = m ? m[1] : '';
  var KNOWN = { empty: 1, sparse: 1, full: 1, household: 1 };
  if (name && !KNOWN[name]) { console.warn('[preview] unknown ?data=' + name + ', using the default mock'); name = ''; }

  // the dashboard keeps the last answer in localStorage (hk_data) and shows it first: switching data sets must not show the previous one
  try {
    var was = localStorage.getItem('hk_preview_data') || '';
    if (was !== name) {
      Object.keys(localStorage).forEach(function (k) { if (k.indexOf('hk_') === 0) localStorage.removeItem(k); });
      localStorage.setItem('hk_preview_data', name);
    }
  } catch (e) {}

  function pad(n) { return String(n).padStart(2, '0'); }
  function iso(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }

  function empty(base) {
    return { rows: [], fresh: [], goals: [], assets: [], ins: [], insights: [], names: [], subs: [], hold: [], fund: [], credit: [], ruleCats: [],
      stamp: base.stamp, today: base.today };
  }

  function sparse(base) {
    var d = empty(base), T = new Date(base.today + 'T12:00:00'), rows = [], n = 0;
    function day(k) { var x = new Date(T); x.setDate(x.getDate() - k); return iso(x); }
    // [date, month, source, desc, amount, type, category, fixed, note, id, tags, parent id] - same shape as Code.gs
    // data model v2: the demo user's accounts, as the nightly build leaves them for the dashboard, and the three columns it adds to every row
    var ACC = [{ id: 'oz', kind: 'bank', source: 'עו"ש One Zero' }, { id: 'bank2', kind: 'bank', source: 'עו"ש בנק נוסף' },
      { id: 'isra', kind: 'card', company: 'isracard', source: 'ישראכרט', last4: '1111', billing: 'monthly', billingDay: 10, paidFrom: 'oz' },
      { id: 'max', kind: 'card', company: 'max', source: 'מקס', last4: '2222', billing: 'monthly', billingDay: 2, paidFrom: 'bank2' }];
    function billOf(src, dt) { var c = ACC.filter(function (a) { return a.kind === 'card' && a.source === src; })[0]; if (!c) return dt;
      var x = new Date(dt + 'T12:00:00'); if (x.getDate() >= c.billingDay) x.setMonth(x.getMonth() + 1, 1); x.setDate(c.billingDay); return iso(x); }
    function add(k, src, desc, amt, type, cat, fixed, note) {
      var dt = day(k), c = ACC.filter(function (a) { return a.kind === 'card' && a.source === src; })[0], m = /תשלום (\d+) מתוך (\d+)/.exec(note || '');
      var first = new Date(dt + 'T12:00:00'); if (m) first.setMonth(first.getMonth() - (+m[1] - 1), 1);
      rows.push([dt, dt.slice(0, 7), src, desc, amt, type, cat, fixed || 'לא', note || '', (c ? c.company + '-' + c.last4 + '-' : '') + 'demo-' + (++n), '', '',
        billOf(src, dt), m ? m[1] + '/' + m[2] : '', m ? 'buy-' + desc + '-' + m[2] + '-' + iso(first).slice(0, 7) : '', '', '']);
    }
    var OZ = 'עו"ש One Zero', OT = 'עו"ש בנק נוסף', ISR = 'ישראכרט', MAX = 'מקס';
    // income and housing (bank)
    add(34, OZ, 'משכורת חברה לדוגמה', 13800, 'הכנסה', 'משכורת');
    add(4, OZ, 'משכורת חברה לדוגמה', 13800, 'הכנסה', 'משכורת');
    add(30, OZ, 'שכר דירה - הוראת קבע', -5200, 'הוצאה', 'שכירות', 'כן');
    add(1, OZ, 'שכר דירה - הוראת קבע', -5200, 'הוצאה', 'שכירות', 'כן');
    add(20, OZ, 'עיריית לדוגמה ארנונה דו-חודשי', -618, 'הוצאה', 'ארנונה');
    add(18, OZ, 'חברת החשמל', -342.7, 'הוצאה', 'חשמל');
    add(22, OT, 'ועד בית', -250, 'הוצאה', 'ועד בית');
    add(6, OT, 'עמלת פעולה', -9.9, 'הוצאה', 'עמלות בנק');
    // each card is billed once a month: one large bank debit per card, not counted (the purchases come from the card itself)
    add(16, OZ, 'חיוב מ-ישראכרט בע"מ', -3120.5, 'כרטיס', 'כבר בגיליון מהכרטיס', 'לא', 'חיוב כרטיס, לא נספר (העסקאות כבר מהכרטיס)');
    add(8, OT, 'חיוב מ-מקס איט פיננסים', -1410.2, 'כרטיס', 'כבר בגיליון מהכרטיס', 'לא', 'חיוב כרטיס, לא נספר (העסקאות כבר מהכרטיס)');
    // a transfer between her own two accounts: both legs, not counted
    add(12, OZ, 'העברה לבנק נוסף', -2000, 'פנימי', 'בין החשבונות שלי', 'לא', 'העברה פנימית, לא נספרת');
    add(12, OT, 'העברה מ-One Zero', 2000, 'פנימי', 'בין החשבונות שלי', 'לא', 'העברה פנימית, לא נספרת');
    // card purchases, dated by purchase day
    [['סופר השכונה', 'סופר ומכולת', 180], ['תחנת דלק', 'דלק', 230], ['קפה הפינה', 'מסעדות ובתי קפה', 21], ['חנות לחיות מחמד', 'חיות מחמד', 140],
     ['מסעדה לדוגמה', 'מסעדות ובתי קפה', 150], ['בית מרקחת', 'בריאות ופארם', 60], ['חניון העיר', 'חניה', 22]]
      .forEach(function (mm, i) { for (var k = 1 + i; k < 35; k += 4 + i) add(k, i % 2 ? MAX : ISR, mm[0], -(mm[2] + (k % 7) * 3.3), 'הוצאה', mm[1]); });
    // an installment purchase: two of its ten payments fall inside the five weeks
    add(25, ISR, 'חשמל ומוצרי בית בע"מ', -420, 'הוצאה', 'לא מסווג', 'לא', 'תשלום 3 מתוך 10');
    add(3, ISR, 'חשמל ומוצרי בית בע"מ', -420, 'הוצאה', 'לא מסווג', 'לא', 'תשלום 4 מתוך 10');
    add(9, MAX, 'ביטוח רכב מקיף', -283.4, 'הוצאה', 'ביטוח רכב', 'לא', 'תשלום 7 מתוך 12');
    add(14, MAX, 'מרפאה וטרינרית', -890, 'הוצאה', 'חיות מחמד');
    // an insurer that sells several kinds: the starter rules leave it in the placeholder, and "לבדיקה" suggests where it belongs
    add(5, OZ, 'הראל חברה לביטוח הוראת קבע', -186, 'הוצאה', 'ביטוחים (לשיוך)', 'כן');
    add(2, ISR, 'VERY LONG FOREIGN MERCHANT NAME INTERNATIONAL SUBSCRIPTION SERVICES LTD *4471', -64.99, 'הוצאה', 'לא מסווג');
    rows.sort(function (a, b) { return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0; });
    d.rows = rows;
    d.accounts = ACC;
    d.me = { allowance: false }; // her profile has no allowance (features.allowance off): no expected allowance anywhere
    // the connector's next charge per card (get_cards, as onezero-sync.mjs keeps it): Isracard off by more than 5% (shows the warning),
    // Max reported as 0 by open banking, which is kept as unknown (null) and never compared
    d.cardsDue = { at: base.today + ' 08:00', cards: [{ last4: '1111', source: 'ONE_ZERO', provider: 'ISRACARD', amount: 2400, date: billOf(ISR, base.today) },
      { last4: '2222', source: 'LEUMI_CARD_MAX', provider: '', amount: null, date: billOf(MAX, base.today) }] };
    d.fresh = [
      { source: 'כרטיסים (מקס וישראכרט)', last: day(1), days: 1, status: '✓ מעודכן', ok: base.today, detail: '' },
      { source: OZ, last: day(3), days: 3, status: '✓ מעודכן', ok: day(3), detail: '' },
      { source: OT, last: day(6), days: 6, status: '⚠ ישן', ok: day(6), detail: '' }
    ];
    // bank balances only: no investments, no insurance, no goals
    d.assets = [[day(3), 'עובר ושב', 'נזיל', 'One Zero', 6420.3, 'כן', '', '', ''], [day(6), 'עובר ושב', 'נזיל', 'בנק נוסף', 1850, 'כן', '', '', '']];
    d.ruleCats = ['סופר ומכולת', 'מסעדות ובתי קפה', 'דלק', 'חיות מחמד', 'שכירות', 'ארנונה', 'חשמל', 'ועד בית', 'חניה', 'ביטוח רכב', 'ביטוח דירה', 'ביטוחים (לשיוך)', 'בריאות ופארם', 'משכורת', 'עמלות בנק', 'לא מסווג'];
    return d;
  }

  // ---------- ?data=household (package 4) ----------
  // the category template's definitions as the nightly build leaves them for the page (lib/categories.mjs forPage): [name, group, kind, counted, fixed, nofix, colour, icon, role]
  var TEMPLATE_CATS = [["שכירות","דיור","expense",1,1,0,"#499fdf","home",""],["ארנונה","דיור","expense",1,1,0,"#9dc5fb","home",""],["חשמל","דיור","expense",1,1,0,"#7195ef","spark",""],["מים","דיור","expense",1,1,0,"#5f86f2","dot",""],["גז","דיור","expense",1,1,0,"#b4b4ff","spark",""],["ועד בית","דיור","expense",1,1,0,"#8b73f5","home",""],["אינטרנט וטלוויזיה","דיור","expense",1,1,0,"#a35ce6","screen",""],["ביטוח דירה","דיור","expense",1,1,0,"#c59dfb","shield",""],["תחזוקה וריהוט","דיור","expense",1,0,0,"#b971ef","home",""],["דלק","רכב","expense",1,0,0,"#e05252","car",""],["ביטוח רכב","רכב","expense",1,1,0,"#fbaa9d","shield",""],["טסט ורישוי","רכב","expense",1,1,0,"#ef9571","car",""],["טיפולים ותיקונים","רכב","expense",1,0,0,"#df8949","car",""],["חניה וכבישי אגרה","רכב","expense",1,0,0,"#fbd39d","car",""],["קנסות","רכב","expense",1,0,0,"#efcb71","tax",""],["אוכל וציוד לחיות מחמד","חיות מחמד","expense",1,0,0,"#b852e0","heart",""],["וטרינר ותרופות","חיות מחמד","expense",1,0,0,"#ee9dfb","cross",""],["ביטוח ורישוי חיות מחמד","חיות מחמד","expense",1,1,0,"#ef71ef","shield",""],["פנסיון ומטפלים","חיות מחמד","expense",1,0,0,"#df49c9","heart",""],["סופר","שוטף","expense",1,0,0,"#dfc949","basket",""],["מסעדות ובתי קפה","שוטף","expense",1,0,1,"#fbfb9d","cup",""],["תחבורה ציבורית ומוניות","שוטף","expense",1,0,0,"#ddef71","car",""],["בריאות ופארם","שוטף","expense",1,0,0,"#b4df49","cross",""],["ביגוד","שוטף","expense",1,0,0,"#d3fb9d","shirt",""],["פנאי","שוטף","expense",1,0,0,"#a7ef71","star",""],["מנויים ודיגיטל","שוטף","expense",1,1,0,"#74df49","screen",""],["מתנות","שוטף","expense",1,0,0,"#aafb9d","gift",""],["סלולר","שוטף","expense",1,1,0,"#71ef71","phone",""],["קניות כלליות ואונליין","שוטף","expense",1,0,0,"#49df5e","cart",""],["טיפוח","שוטף","expense",1,0,0,"#9dfbb8","spark",""],["חופשות ונסיעות","שוטף","expense",1,0,0,"#71efa7","star",""],["ביטוח בריאות וחיים","שוטף","expense",1,1,0,"#49df9f","shield",""],["משכורת","הכנסות","income",1,1,0,"#9dfbe0","salary","salary"],["החזרים וזיכויים","הכנסות","income",1,0,0,"#49dfdf","arrow","health-refund"],["ריבית ודיבידנד","הכנסות","income",1,0,0,"#9deefb","save","interest"],["הכנסות נוספות","הכנסות","income",1,0,0,"#71cbef","salary","transfer-in"],["חיוב כרטיס אשראי","פנימי","internal",0,1,0,"#9aa3b5","bank","card-charge"],["העברה בין חשבונות","פנימי","internal",0,0,0,"#b4bac6","arrow","transfer"],["חיסכון והשקעות","פנימי","internal",0,0,0,"#6f7fa8","save","savings"],["עמלות בנק","אחר","expense",1,1,0,"#fb9de0","bank","bank-fees"],["מזומן","אחר","expense",1,0,0,"#ef71b9","salary",""],["העברות בביט ופייבוקס","אחר","expense",1,0,0,"#df4989","arrow","transfer-out"],["ביטוחים (לשיוך)","אחר","expense",1,1,0,"#fb9db8","shield",""],["מיסים ואגרות","אחר","expense",1,0,0,"#ef7183","tax","tax"],["לא מסווג","אחר","expense",1,0,0,"#8c8f96","q",""]];
  function household(base) {
    var d = empty(base), TODAY = base.today, CUR = TODAY.slice(0, 7), rows = [], n = 0;
    function addMo(m, k) { var y = +m.slice(0, 4), mo = +m.slice(5, 7) - 1 + k; y += Math.floor(mo / 12); mo = ((mo % 12) + 12) % 12; return y + '-' + pad(mo + 1); }
    function dimOf(m) { return new Date(+m.slice(0, 4), +m.slice(5, 7), 0).getDate(); }
    function addDays(isoS, k) { var x = new Date(isoS + 'T12:00:00'); x.setDate(x.getDate() + k); return iso(x); }
    var OZ = 'עו"ש One Zero', ISR = 'ישראכרט';
    var ACC = [{ id: 'oz', kind: 'bank', source: OZ }, { id: 'isra', kind: 'card', company: 'isracard', source: ISR, last4: '3333', billing: 'monthly', billingDay: 10, paidFrom: 'oz' }];
    var GROUP = {}; TEMPLATE_CATS.forEach(function (c) { GROUP[c[0]] = c[1]; });
    // [date, month, source, desc, amount, type, category, fixed, note, id, tags, parent id, billing date, installment, purchase id, planned charge, group]
    function add(m, day, src, desc, amt, cat, plan, type) {
      var dt = m + '-' + pad(Math.min(day, dimOf(m))); if (dt > TODAY) return;
      var card = src === ISR, bill = dt;
      if (card) { var x = new Date(dt + 'T12:00:00'); if (x.getDate() >= 10) x.setMonth(x.getMonth() + 1, 1); x.setDate(10); bill = iso(x); }
      rows.push([dt, m, src, desc, amt, type || (amt < 0 ? 'הוצאה' : 'הכנסה'), cat, 'לא', '', (card ? 'isracard-3333-' : 'onezero-') + 'hh-' + (++n), '', '', bill, '', '', plan || '', GROUP[cat] || '']);
    }
    for (var k = 7; k >= 0; k--) {
      var m = addMo(CUR, -k), odd = k % 2 === 1, w = k % 3;
      add(m, 10, OZ, 'משכורת חברה לדוגמה', 11800 + w * 40, 'משכורת', 'משכורת');
      add(m, 1, OZ, 'שיק ' + (4810 + k), -4600, 'שכירות', 'שכירות (שיקים)');
      add(m, 5, OZ, 'ועד בית', -200, 'ועד בית');
      add(m, 3, ISR, 'ספקית אינטרנט לדוגמה', -99, 'אינטרנט וטלוויזיה', 'אינטרנט');
      add(m, 8, ISR, 'סלולר לדוגמה', -39, 'סלולר', 'סלולר');
      add(m, 5, ISR, 'ביטוח כלבים לדוגמה', -69, 'ביטוח ורישוי חיות מחמד', 'ביטוח חיית המחמד');
      if (odd) { add(m, 15, OZ, 'עיריית לדוגמה ארנונה', -620, 'ארנונה', 'ארנונה'); add(m, 18, ISR, 'תאגיד מים לדוגמה', -(128 + w * 9), 'מים', 'מים'); }
      else add(m, 12, ISR, 'חברת החשמל', -(300 + w * 70 + (k === 0 ? 190 : 0)), 'חשמל', 'חשמל');
      // variable spending
      [[2, 'סופר השכונה', 'סופר', 260], [9, 'סופר השכונה', 'סופר', 310], [16, 'מרכול הדקל', 'סופר', 190], [23, 'סופר השכונה', 'סופר', 280],
       [6, 'קפה הפינה', 'מסעדות ובתי קפה', 48], [19, 'מסעדה לדוגמה', 'מסעדות ובתי קפה', 160],
       [4, 'תחנת דלק לדוגמה', 'דלק', 240], [18, 'תחנת דלק לדוגמה', 'דלק', 225], [11, 'חניון העיר', 'חניה וכבישי אגרה', 24],
       [13, 'חנות חיות לדוגמה', 'אוכל וציוד לחיות מחמד', 185], [20, 'בית מרקחת', 'בריאות ופארם', 70]]
        .forEach(function (x) { add(m, x[0], ISR, x[1], -(x[3] + ((k * 7 + x[0]) % 5) * 6), x[2]); });
    }
    // one-off and yearly ones inside the eight months
    add(addMo(CUR, -5), 17, ISR, 'מרפאה וטרינרית לדוגמה', -450, 'וטרינר ותרופות');
    add(addMo(CUR, -1), 9, ISR, 'מרפאה וטרינרית לדוגמה', -320, 'וטרינר ותרופות');
    add(addMo(CUR, -3), 21, ISR, 'מוסך לדוגמה', -880, 'טיפולים ותיקונים');
    add(addMo(CUR, -4), 14, OZ, 'עירייה - רישיון כלב', -180, 'ביטוח ורישוי חיות מחמד', 'רישיון כלב');
    // income without a category (transfers from friends), and an expense without one
    add(addMo(CUR, -1), 22, OZ, 'העברה מ- נועה לדוגמה', 250, 'לא מסווג');
    add(CUR, 2, OZ, 'העברה מ- דני לדוגמה', 120, 'לא מסווג');
    add(CUR, 4, OZ, 'הפקדה במזומן', 400, 'לא מסווג');
    add(CUR, 6, ISR, 'TXN 9921 UNKNOWN', -58, 'לא מסווג');
    rows.sort(function (a, b) { return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0; });
    // the "חיובים מתוכננים" tab: last and next charge from the rows above, yearly ones she entered by hand
    var STAMP = TODAY;
    function lastOf(name) { var l = ''; rows.forEach(function (r) { if (r[15] === name && r[0] > l) l = r[0]; }); return l; }
    function countOf(name) { var o = {}; rows.forEach(function (r) { if (r[15] === name) o[r[1]] = 1; }); return Object.keys(o).length; }
    function plan(name, group, cat, cad, amount, tol, day, month, method, pattern, status, renew, kind, next, origin) {
      var every = { 'חודשי': 1, 'דו-חודשי': 2, 'רבעוני': 3, 'שנתי': 12 }[cad], last = lastOf(name);
      if (!next && last) next = addMo(last.slice(0, 7), every) + '-' + pad(Math.min(day || +last.slice(8, 10), dimOf(addMo(last.slice(0, 7), every))));
      return [name, group, cat, cad, amount, tol, day || '', month || '', method, pattern, status, renew || '', kind || 'הוצאה', last, next || '', countOf(name) || '', origin || 'ידני', STAMP];
    }
    var inMonths = function (k, day) { var mm = addMo(CUR, k); return mm + '-' + pad(Math.min(day, dimOf(mm))); };
    d.planned = [
      plan('שכירות (שיקים)', 'דיור', 'שכירות', 'חודשי', 4600, 3, 1, '', OZ, 'שיק', 'כן', inMonths(7, 1)),
      plan('ארנונה', 'דיור', 'ארנונה', 'דו-חודשי', 620, 15, 15, '', OZ, 'עיריית לדוגמה ארנונה', 'כן'),
      plan('חשמל', 'דיור', 'חשמל', 'דו-חודשי', 380, 40, 12, '', ISR, 'חברת החשמל', 'כן'),
      plan('מים', 'דיור', 'מים', 'דו-חודשי', 140, 40, 18, '', ISR, 'תאגיד מים לדוגמה', 'זוהה', '', '', '', 'זוהה'),
      plan('אינטרנט', 'דיור', 'אינטרנט וטלוויזיה', 'חודשי', 99, 15, 3, '', ISR, 'ספקית אינטרנט לדוגמה', 'זוהה', '', '', '', 'זוהה'),
      plan('ביטוח רכב', 'רכב', 'ביטוח רכב', 'שנתי', 3900, 15, 14, +addDays(TODAY, 20).slice(5, 7), ISR, 'ביטוח רכב', 'כן', addDays(TODAY, 20), '', addDays(TODAY, 20)),
      plan('טסט ורישוי', 'רכב', 'טסט ורישוי', 'שנתי', 1350, 15, 9, +inMonths(4, 9).slice(5, 7), OZ, 'משרד הרישוי', 'כן', inMonths(4, 9), '', inMonths(4, 9)),
      plan('רישיון כלב', 'חיות מחמד', 'ביטוח ורישוי חיות מחמד', 'שנתי', 180, 15, 14, +inMonths(8, 14).slice(5, 7), OZ, 'רישיון כלב', 'כן', '', '', inMonths(8, 14)),
      plan('ביטוח חיית המחמד', 'חיות מחמד', 'ביטוח ורישוי חיות מחמד', 'חודשי', 69, 15, 5, '', ISR, 'ביטוח כלבים לדוגמה', 'כן'),
      plan('סלולר', 'שוטף', 'סלולר', 'חודשי', 39, 15, 8, '', ISR, 'סלולר לדוגמה', 'זוהה', '', '', '', 'זוהה'),
      plan('משכורת', 'הכנסות', 'משכורת', 'חודשי', 11800, 15, 10, '', OZ, 'משכורת חברה לדוגמה', 'כן', '', 'הכנסה'),
      plan('מכון כושר ישן', 'שוטף', 'פנאי', 'חודשי', 189, 15, 2, '', ISR, 'מכון כושר', 'הסתיים', '', '', addMo(CUR, -2) + '-02', 'זוהה'),
      plan('העברה לאמא', 'אחר', 'העברות בביט ופייבוקס', 'חודשי', 300, 15, 25, '', OZ, 'העברה לאמא', 'לא', '', '', addDays(TODAY, 4), 'זוהה')
    ];
    d.rows = rows;
    d.accounts = ACC;
    d.cats = TEMPLATE_CATS;
    d.me = { allowance: false, household: { on: true, car: true, dog: true, housing: true } };
    d.fresh = [
      { source: 'כרטיסים (ישראכרט)', last: addDays(TODAY, -1), days: 1, status: '✓ מעודכן', ok: TODAY, detail: '' },
      { source: OZ, last: addDays(TODAY, -1), days: 1, status: '✓ מעודכן', ok: TODAY, detail: '' }
    ];
    d.assets = [[addDays(TODAY, -1), 'עובר ושב', 'נזיל', 'One Zero', 7340, 'כן', '', '', '']];
    if (!/[?&]goals=0\b/.test(location.search)) d.goals = [
      ['קטגוריה', 'סופר', '', 1100, '', '', ''], ['קטגוריה', 'מסעדות ובתי קפה', '', 250, '', '', ''], ['קטגוריה', 'דלק', '', 500, '', '', ''],
      ['קטגוריה', 'אוכל וציוד לחיות מחמד', '', 200, '', '', ''], ['אירוע', 'חופשה', addMo(CUR, 2), 3000, 'סוף שבוע בצפון']
    ];
    d.ruleCats = TEMPLATE_CATS.map(function (c) { return c[0]; });
    return d;
  }

  window.__PREVIEW_DATASETS__ = {
    name: name,
    full: name === 'full',
    apply: function (base) { return name === 'empty' ? empty(base) : name === 'sparse' ? sparse(base) : name === 'household' ? household(base) : base; }
  };
})();
