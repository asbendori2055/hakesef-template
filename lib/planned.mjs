// Planned charges (package 4, "משק בית"): recurring charges and income found in the transactions, and the "חיובים מתוכננים" tab.
// Pure functions, no I/O: build-tnuot.mjs reads the tab, calls these, and writes the tab and column P of "תנועות"; alerts.mjs reads the tab.
//
// A recurring charge is recognised by its description and amount, across ALL accounts together, never by the payment method:
//   - a bill that moved from one card to another (or from the bank to a card) is the same charge: the key ignores the source,
//     and two pieces with different descriptions join when they share a fixed category, never overlap in time and have the same amount;
//   - salary that moved from one bank to another is the same income, by the same rule;
//   - rent paid by cheques ("שיק 1234", no name) is caught by the amount: cheques of the same amount every month are one series.
// Cadences: monthly, bi-monthly, quarterly, yearly.
//
// Statuses in the tab (column "פעיל"): כן = confirmed or entered by hand, זוהה = found by the detection (used, waiting for her OK),
// לא = she said it is not a planned charge (never suggested again), הסתיים = a detected charge that stopped (no longer used).

export const PLANNED_TAB = "חיובים מתוכננים";
// A-L: hers to edit (the model of section 5.2 of the plan). M-R: written by the nightly build.
export const PLANNED_HEAD = ["שם", "קבוצה", "קטגוריה", "קצב", "סכום צפוי", "סטיית סכום מותרת %", "יום צפוי", "חודש צפוי", "אמצעי תשלום", "תבנית זיהוי",
  "פעיל", "תאריך חידוש או סיום", "סוג", "חיוב אחרון", "הבא צפוי", "פעמים", "מקור", "עודכן"];
export const COL = Object.fromEntries(PLANNED_HEAD.map((h, i) => [h, i]));
export const CADENCE = { "חודשי": 1, "דו-חודשי": 2, "רבעוני": 3, "שנתי": 12 };
export const CADENCE_NAME = { 1: "חודשי", 2: "דו-חודשי", 3: "רבעוני", 12: "שנתי" };
export const ACTIVE = new Set(["כן", "זוהה"]);
export const CHEQUE_KEY = "שיק";

const UNCLASSIFIED = "לא מסווג";
const BASE_TOL = 15, WIDE_TOL = 40, CHEQUE_TOL = 3;

// ---------- description key ----------
// The words that differ between two charges of the same bill: digits (reference, month, cheque number), punctuation, and generic words.
const NOISE = /(הוראת קבע|הו"ק|הוק|הו״ק|תשלום|חיוב|זיכוי|בע"מ|בע״מ|בעמ|לישראל|ltd|inc|www|com|co\.il|הרשאה|חודשי|דו חודשי)/g;
const CHEQUE = /^(?:שיק|צ'ק|צ׳ק|צק|שק|המחאה|cheque|check)(?:\s|$|ים)/i;
export function keyOf(desc) {
  const s = String(desc ?? "").toLowerCase().replace(/\s+/g, " ").trim();
  if (!s) return "";
  if (CHEQUE.test(s.replace(/^[\d\s\-\/.#*]+/, ""))) return CHEQUE_KEY;
  return s.replace(/[\d]+/g, " ").replace(/["'״׳`.,:;!?()[\]{}\\/*#+_=|<>~-]+/g, " ").replace(NOISE, " ").replace(/\s+/g, " ").trim();
}
const isCheque = (k) => k === CHEQUE_KEY;

// ---------- small date helpers (ISO yyyy-mm-dd) ----------
const mIndex = (iso) => +iso.slice(0, 4) * 12 + (+iso.slice(5, 7) - 1);
const dayOf = (iso) => +iso.slice(8, 10);
export function isoAt(mi, day) {
  const y = Math.floor(mi / 12), m = mi % 12, last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return `${y}-${String(m + 1).padStart(2, "0")}-${String(Math.min(Math.max(1, day), last)).padStart(2, "0")}`;
}
export const addDays = (iso, n) => new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10);
const median = (a) => { const s = a.slice().sort((x, y) => x - y); return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : 0; };
const within = (a, ref, pct) => Math.abs(a - ref) <= ref * pct / 100 + 0.5;

// ---------- reading the tab ----------
const s = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
const num = (v) => { const n = Number(String(v ?? "").replace(/[,₪\s%]/g, "")); return isFinite(n) ? n : NaN; };
const isoCell = (v) => {
  if (typeof v === "number" && v > 20000) return new Date((v - 25569) * 86400000).toISOString().slice(0, 10);
  const t = s(v), m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t);
  return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : /^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : "";
};
// "קטגוריה:חשמל" matches by category; anything else is part of the description (several, separated by "|")
export function parsePatterns(text) {
  return s(text).split("|").map((p) => p.trim()).filter(Boolean).map((p) => {
    const m = /^קטגוריה\s*:\s*(.+)$/.exec(p);
    return m ? { cat: m[1].trim() } : { key: keyOf(p) || p.toLowerCase() };
  }).filter((p) => p.cat || p.key);
}
/** The tab's rows (without the header) -> plans. Rows without a name are dropped. */
export function readPlanned(values) {
  return (values || []).map((r, i) => {
    const name = s(r[0]);
    if (!name) return null;
    const every = CADENCE[s(r[3])] ?? 1, amount = Math.abs(num(r[4]));
    const status = s(r[10]) || "כן";
    const kind = s(r[12]) === "הכנסה" ? "income" : "expense";
    const tolIn = num(r[5]);
    return { row: i, name, group: s(r[1]), cat: s(r[2]), every, amount: isFinite(amount) ? amount : 0, tol: isFinite(tolIn) && tolIn > 0 ? tolIn : BASE_TOL,
      day: Math.min(31, Math.max(0, Math.round(num(r[6])) || 0)), month: Math.min(12, Math.max(0, Math.round(num(r[7])) || 0)), method: s(r[8]),
      patterns: parsePatterns(r[9]), patternText: s(r[9]), status, active: ACTIVE.has(status), renew: isoCell(r[11]), kind,
      last: isoCell(r[13]), next: isoCell(r[14]), count: Math.max(0, Math.round(num(r[15])) || 0), origin: s(r[16]) || "ידני", raw: r };
  }).filter(Boolean);
}

// ---------- matching one transaction to a plan ----------
const rowKind = (x) => (x.amount < 0 ? "expense" : "income");
function patternHit(p, key, x) {
  if (p.cat) return x.cat === p.cat;
  if (!p.key || !key) return false;
  if (key === p.key) return true;
  return p.key.length >= 4 && key.includes(p.key);
}
/** The plan this transaction belongs to, or null. Only plans in the given list (pass the active ones to assign, all of them to exclude). */
export function matchPlan(x, plans) {
  if (!counts(x)) return null;
  const key = keyOf(x.desc), kind = rowKind(x), a = Math.abs(x.amount);
  let best = null, bestGap = Infinity;
  for (const p of plans) {
    if (p.kind !== kind || !p.patterns.some((q) => patternHit(q, key, x))) continue;
    // a cheque (or any pattern as generic) says nothing about who was paid: the amount decides
    const generic = p.patterns.every((q) => q.key === CHEQUE_KEY);
    if ((generic || isCheque(key)) && p.amount > 0 && !within(a, p.amount, Math.max(p.tol, CHEQUE_TOL))) continue;
    const gap = p.amount > 0 ? Math.abs(a - p.amount) / p.amount : 1;
    if (gap < bestGap) { best = p; bestGap = gap; }
  }
  return best;
}
// a transaction that can be a planned charge: income or expense, counted, not one payment of a purchase in installments
const counts = (x) => (x.type === "הוצאה" || x.type === "הכנסה") && x.amount !== 0 && !x.inst && !x.parent;

// ---------- detection ----------
// rows: { d: { iso, month }, desc, amount, type, cat, source, inst, id } (the shape build-tnuot.mjs builds)
// opts.today (iso), opts.fixedCat(cat) -> bool (the definitions' "fixed"), opts.groupOf(cat), opts.wideCats: categories whose bills vary (40%)
// Returns detected series: { name, group, cat, every, amount, tol, day, month, method, patterns:[key], kind, last, next, count, ids:[...] }
export function detect(rows, opts = {}) {
  const today = opts.today || new Date().toISOString().slice(0, 10);
  const fixedCat = opts.fixedCat || (() => false), groupOf = opts.groupOf || (() => "");
  const wide = new Set(opts.wideCats || ["חשמל", "מים", "גז", "ארנונה"]);
  const list = rows.filter(counts).map((x) => ({ x, key: keyOf(x.desc), iso: x.d.iso, mi: mIndex(x.d.iso), a: Math.abs(x.amount), kind: rowKind(x) })).filter((o) => o.key);
  const lastData = list.reduce((m, o) => Math.max(m, o.mi), 0);

  // 1. fragments: one per (direction, description key); cheques are split by amount, since the key says nothing about the payee
  const byKey = new Map();
  for (const o of list) { const k = `${o.kind}|${o.key}`; if (!byKey.has(k)) byKey.set(k, []); byKey.get(k).push(o); }
  let frags = [];
  for (const [k, os] of byKey) {
    const clusters = [];
    if (isCheque(os[0].key)) {
      for (const o of os.slice().sort((p, q) => p.a - q.a)) {
        const c = clusters.find((c) => within(o.a, median(c.map((y) => y.a)), CHEQUE_TOL));
        if (c) c.push(o); else clusters.push([o]);
      }
    } else clusters.push(os);
    for (const c of clusters) frags.push(fragment(k, c));
  }
  // a merchant she visits several times a month is a habit, not a planned charge
  frags = frags.filter((f) => f.busy <= 0.25);

  // 2. join fragments with different descriptions: same direction and fixed category, no overlap in time, similar amount
  //    (a bill that moved from the bank to a card, salary that moved from one bank to another)
  frags.sort((p, q) => p.first - q.first || q.n - p.n);
  const chains = [];
  for (const f of frags) {
    const cheque = isCheque(f.keys[0]);
    const joinable = !cheque && f.cat && f.cat !== UNCLASSIFIED && fixedCat(f.cat);
    const c = joinable ? chains.find((c) => c.joinable && c.kind === f.kind && c.cat === f.cat && c.last < f.first && f.first - c.last <= 13 &&
      within(f.med, c.med, wide.has(f.cat) ? WIDE_TOL : 25))
      // rent by cheques that went up: the cheques of the old amount stop the month the new amount starts (up to 10% more)
      : cheque ? chains.find((c) => c.cheque && c.kind === f.kind && c.last < f.first && f.first - c.last <= 2 && within(f.med, c.lastMed, 10)) : null;
    if (c) { c.items.push(...f.items); c.keys.push(...f.keys); c.last = f.last; c.med = median(c.items.map((o) => o.a)); c.lastMed = f.med; }
    else chains.push({ ...f, items: f.items.slice(), keys: f.keys.slice(), joinable, cheque, lastMed: f.med });
  }

  // 3. cadence and amount
  const out = [];
  for (const c of chains) {
    // one value per month: the month's total (a bill paid in two parts is still one bill)
    const perMonth = new Map();
    for (const o of c.items) { const m = perMonth.get(o.mi) || { a: 0, days: [], items: [] }; m.a += o.a; m.days.push(dayOf(o.iso)); m.items.push(o); perMonth.set(o.mi, m); }
    const months = [...perMonth.keys()].sort((p, q) => p - q);
    if (months.length < 2) continue;
    const gaps = months.slice(1).map((m, i) => m - months[i]);
    const every = cadenceOf(gaps, months.length);
    if (!every) continue;
    const cheque = isCheque(c.keys[0]);
    // cheques: every piece is already one amount (3%); the expected amount is the latest one (rent that went up)
    const amts = months.map((m) => perMonth.get(m).a), recent = amts.slice(-6), med = cheque ? c.lastMed : median(recent);
    let tol = cheque ? CHEQUE_TOL : BASE_TOL;
    const fit = (pct) => recent.filter((a) => within(a, med, pct)).length / recent.length;
    if (!cheque && fit(tol) < 0.75) {
      if (!cheque && (wide.has(c.cat) || fixedCat(c.cat)) && fit(WIDE_TOL) >= 0.75) tol = WIDE_TOL;
      else continue;
    }
    const lastMi = months.at(-1);
    // still going: the last one is no more than one cycle late (a yearly one: up to 13 months)
    const late = Math.max(lastData, mIndex(today)) - lastMi;
    if (late > (every === 12 ? 13 : every * 2)) continue;
    const lastItems = perMonth.get(lastMi).items.sort((p, q) => (p.iso < q.iso ? -1 : 1));
    const lastIso = lastItems.at(-1).iso;
    const day = Math.round(median(months.slice(-6).map((m) => median(perMonth.get(m).days))));
    const all = c.items.slice().sort((p, q) => (p.iso < q.iso ? -1 : 1));
    const latest = all.at(-1).x;
    const cat = c.cat && c.cat !== UNCLASSIFIED ? c.cat : cheque && c.kind === "expense" && every === 1 ? "שכירות" : c.cat || UNCLASSIFIED;
    out.push({
      name: cheque ? (cat === "שכירות" ? "שכירות (שיקים)" : "שיקים") : "", desc: latest.desc,
      group: groupOf(cat) || "", cat, every, amount: Math.round(med * 100) / 100, tol, day, month: every === 12 ? (lastMi % 12) + 1 : 0,
      method: latest.source || "", patterns: [...new Set(c.keys)], kind: c.kind, last: lastIso, next: isoAt(lastMi + every, day),
      count: months.length, ids: all.map((o) => o.x.id).filter(Boolean),
    });
  }
  const perCat = new Map(); for (const d of out) perCat.set(d.cat, (perCat.get(d.cat) || 0) + 1);
  for (const d of out) { if (!d.name) d.name = nameFor(d.desc, d.cat, { ...opts, uniqueCat: (c) => perCat.get(c) === 1 }); delete d.desc; }
  // two series with the same name (two policies of one insurer): the amount tells them apart
  const seenName = new Map(); for (const d of out) { const n = seenName.get(d.name) || 0; seenName.set(d.name, n + 1); if (n) d.name = `${d.name} (${Math.round(d.amount)})`; }
  return out.sort((p, q) => (p.next < q.next ? -1 : p.next > q.next ? 1 : p.name.localeCompare(q.name)));
}
function fragment(k, items) {
  const months = new Map();
  for (const o of items) months.set(o.mi, (months.get(o.mi) || 0) + 1);
  const busy = [...months.values()].filter((n) => n > 1).length / months.size;
  const mis = [...months.keys()];
  // the category most of its rows carry
  const cats = new Map(); for (const o of items) cats.set(o.x.cat, (cats.get(o.x.cat) || 0) + 1);
  const cat = [...cats].sort((p, q) => q[1] - p[1])[0][0];
  return { kind: items[0].kind, keys: [items[0].key], items, cat, busy, first: Math.min(...mis), last: Math.max(...mis), n: items.length, med: median(items.map((o) => o.a)) };
}
// the cadence that most of the gaps between months follow; a gap of twice the cadence (one missing) is tolerated, anything else counts against
function cadenceOf(gaps, n) {
  let best = 0, bestScore = 0;
  for (const c of [1, 2, 3, 12]) {
    const hit = gaps.filter((g) => (c === 12 ? g >= 11 && g <= 13 : g === c)).length;
    const miss = gaps.filter((g) => (c === 12 ? g >= 23 && g <= 25 : g === 2 * c)).length;
    const bad = gaps.length - hit - miss;
    const need = c === 12 ? 2 : 3; // occurrences: a yearly charge twice, the others three times
    if (n < need || hit < (c === 12 ? 1 : 2) || bad / gaps.length > 0.25 || hit / gaps.length < 0.6) continue;
    const score = hit / gaps.length + (c === 1 ? 0.01 : 0); // ties: the shorter cadence
    if (score > bestScore) { best = c; bestScore = score; }
  }
  return best;
}
// a readable name: the category when it says what it is (ארנונה, חשמל, משכורת), else the description without digits
function nameFor(desc, cat, opts) {
  const specific = cat && cat !== UNCLASSIFIED && (opts.fixedCat?.(cat) ?? false) && !/^(מנויים|ביטוחים|הכנסות נוספות|העברות|מזומן|עמלות|סלולר)/.test(cat);
  if (specific && opts.uniqueCat?.(cat)) return cat;
  return String(desc ?? "").replace(/\d+/g, " ").replace(/\s+/g, " ").replace(/^[\s\-\/.#*]+|[\s\-\/.#*]+$/g, "").trim() || cat || "חיוב חוזר";
}

// ---------- the tab: detection merged with what she wrote ----------
/** existing: readPlanned(values). detected: detect(...). Returns the new tab rows (without the header), in the order: hers first, then new ones.
 *  - a row she confirmed (כן) keeps everything she wrote; the build updates only M-R (last, next, count, updated)
 *  - a detected row (זוהה) is refreshed from the detection; one that is no longer detected and is a full cycle late becomes "הסתיים"
 *  - a row she refused (לא) stays as it is, and its pattern keeps the detection away
 *  - a new detection whose pattern is not in any row is appended as זוהה
 *  opts.assign (a Map, optional) receives id -> plan name for every transaction a detected series is made of (also the old rent
 *  cheques of before a raise, which the plan's amount no longer matches) */
export function mergeTab(existing, detected, rows, opts = {}) {
  const today = opts.today || new Date().toISOString().slice(0, 10), stamp = opts.stamp || today;
  const used = new Set();
  const overlaps = (p, d) => d.patterns.some((k) => p.patterns.some((q) => q.key && (q.key === k || (q.key.length >= 4 && k.includes(q.key)) || (k.length >= 4 && q.key.includes(k)))) ||
    p.patterns.some((q) => q.cat && q.cat === d.cat)) && p.kind === d.kind && (d.patterns[0] !== CHEQUE_KEY || within(d.amount, p.amount || d.amount, Math.max(p.tol, 10)));
  const out = [];
  for (const p of existing) {
    const d = detected.find((d, i) => !used.has(i) && overlaps(p, d) && (used.add(i), true));
    const r = PLANNED_HEAD.map((_, i) => (p.raw[i] ?? ""));
    if (p.status === "זוהה" && d) {
      Object.assign(r, rowOf(d, "זוהה", stamp));
      r[COL["שם"]] = p.name; // a name she changed stays
      for (const id of d.ids) opts.assign?.set(id, p.name);
    } else if (p.status === "זוהה" && p.next && addDays(p.next, 31 * p.every) < today) {
      r[COL["פעיל"]] = "הסתיים";
    }
    if (p.status !== "לא" && !(p.status === "זוהה" && d)) {
      // M-R from the transactions that match this plan now
      const mine = rows.filter((x) => x.planned === p.name);
      const lastIso = mine.map((x) => x.d.iso).sort().at(-1) || (d?.last ?? p.last);
      if (lastIso) {
        r[COL["חיוב אחרון"]] = lastIso;
        const day = p.day || dayOf(lastIso);
        r[COL["הבא צפוי"]] = p.every === 12 && p.month ? nextYearly(lastIso, p.month, day) : isoAt(mIndex(lastIso) + p.every, day);
      } else if (p.status === "כן" && !r[COL["הבא צפוי"]] && (p.day || p.month)) {
        r[COL["הבא צפוי"]] = nextFromToday(today, p);
      }
      r[COL["פעמים"]] = mine.length ? new Set(mine.map((x) => x.d.month)).size : r[COL["פעמים"]] || "";
      r[COL["סוג"]] = p.kind === "income" ? "הכנסה" : "הוצאה";
      r[COL["מקור"]] = p.origin;
      r[COL["עודכן"]] = stamp;
    }
    out.push(r.map((v) => (v == null ? "" : v)));
  }
  detected.forEach((d, i) => { if (used.has(i)) return; out.push(rowOf(d, "זוהה", stamp)); for (const id of d.ids) opts.assign?.set(id, d.name); });
  return out;
}
function rowOf(d, status, stamp) {
  return [d.name, d.group, d.cat, CADENCE_NAME[d.every], d.amount, d.tol, d.day || "", d.month || "", d.method, d.patterns.join(" | "), status, "",
    d.kind === "income" ? "הכנסה" : "הוצאה", d.last, d.next, d.count, "זוהה", stamp];
}
function nextYearly(lastIso, month, day) {
  let y = +lastIso.slice(0, 4) + 1;
  return isoAt(y * 12 + month - 1, day);
}
// a plan she wrote by hand, with no transaction yet: the next date from today
function nextFromToday(today, p) {
  const t = mIndex(today), day = p.day || 1;
  if (p.every === 12 && p.month) { let mi = Math.floor(t / 12) * 12 + p.month - 1; if (isoAt(mi, day) < today) mi += 12; return isoAt(mi, day); }
  let mi = t; if (isoAt(mi, day) < today) mi += 1; return isoAt(mi, day);
}

// ---------- numbers for the dashboard and the alerts ----------
/** monthly equivalent of a plan: a bi-monthly charge counts half, a yearly one a twelfth */
export const monthly = (p) => (p.amount || 0) / (p.every || 1);
/** the plans due between today and today + days, by date */
export function upcoming(plans, today, days = 30) {
  const end = addDays(today, days);
  return plans.filter((p) => p.active && p.next && p.next >= today && p.next <= end).sort((a, b) => (a.next < b.next ? -1 : 1));
}
