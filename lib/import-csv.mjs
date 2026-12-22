// History import from the cash-flow app's CSV export ("מפרט ייבוא CSV.md"): parsing, checks, mapping, and the dry-run report.
// Pure functions: no sheet, no files, no clock. import-history.mjs reads the files and the sheet and calls analyze().
// The report holds counts, months, source names and category names only: never an amount, a merchant name or a note.
import { createHash } from "node:crypto";

export const IMPORT_TAB = "ייבוא";
export const IMPORT_HEAD = ["תאריך", "תאריך חיוב", "חודש תזרים", "מקור", "תיאור", "סכום", "סוג", "קטגוריה", "מספר תשלום", "מתוך", "מזהה קנייה",
  "הערה", "מזהה", "קטגוריה במקור", "סכום מקורי", "מוחרג", "מקור בקובץ"];
export const CSV_HEAD = ["שייך לתזרים חודש", "שם העסק", "אמצעי התשלום", "אמצעי זיהוי התשלום", "תאריך התשלום", "חודש תאריך התשלום",
  "שנת תאריך התשלום", "תאריך החיוב בחשבון", "סכום", "מטבע חיוב", "מספר התשלום", "מספר תשלומים כולל", "קטגוריה בתזרים",
  "האם מוחרג מהתזרים?", "הערות", "סוג מקור", "סכום מקורי"];

export const CARD_CAT = "כבר בגיליון מהכרטיס";
export const EXCLUDED_CAT = "מוחרג מהתזרים";
export const UNCLASSIFIED = "לא מסווג";
const INTERNAL = new Set([CARD_CAT, "בין החשבונות שלי", "חיסכון ופיקדונות"]);

export class ImportError extends Error {
  constructor(code) { super(`IMPORT_ERR ${code}`); this.code = code; }
}

// ---------- RFC 4180, one character at a time (a line break inside quotes belongs to the field) ----------
export function parseCsv(text) {
  const records = [];
  let rec = [], field = "", q = false, i = 0, quotedField = false;
  const endField = () => { rec.push(field); field = ""; quotedField = false; };
  const endRec = () => { endField(); records.push(rec); rec = []; };
  while (i < text.length) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
        q = false; i++; continue;
      }
      field += c; i++; continue;
    }
    if (c === '"' && field === "" && !quotedField) { q = true; quotedField = true; i++; continue; }
    if (c === ",") { endField(); i++; continue; }
    if (c === "\r" && text[i + 1] === "\n") { endRec(); i += 2; continue; }
    if (c === "\n" || c === "\r") { endRec(); i++; continue; }
    field += c; i++;
  }
  if (q) throw new ImportError("parse");
  if (field !== "" || rec.length) endRec();
  return records;
}

// ---------- small helpers ----------
const pad = (n) => String(n).padStart(2, "0");
export const sha1 = (s) => createHash("sha1").update(s, "utf8").digest("hex");
export const normMerchant = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
// dd/mm/yyyy that exists in the calendar -> { y, m, d, iso } or null
export function parseDmy(s) {
  const x = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
  if (!x) return null;
  const d = +x[1], m = +x[2], y = +x[3];
  if (m < 1 || m > 12 || d < 1 || d > daysIn(y, m)) return null;
  return { y, m, d, iso: `${y}-${pad(m)}-${pad(d)}` };
}
const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
// k months later; a day the target month does not have becomes its last day (31/01 + 1 -> 28/02)
export function addMonthsClamp(dt, k) {
  const t = dt.y * 12 + dt.m - 1 + k, y = Math.floor(t / 12), m = (t % 12) + 1, d = Math.min(dt.d, daysIn(y, m));
  return { y, m, d, iso: `${y}-${pad(m)}-${pad(d)}` };
}
const ym = (dt) => dt.iso.slice(0, 7);
const ymMinus = (s, k) => { const t = +s.slice(0, 4) * 12 + +s.slice(5, 7) - 1 - k; return `${Math.floor(t / 12)}-${pad((t % 12) + 1)}`; };
export const isoToDmy = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
export const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const AMOUNT = /^-?\d+(\.\d{1,2})?$/;
const INT = /^\d+$/;
const cents = (s) => Math.round(Number(s) * 100);

// ---------- the mapping file ----------
export function checkMap(map) {
  const ok = map && typeof map === "object" && map.excluded_values && Array.isArray(map.excluded_values.true) && Array.isArray(map.excluded_values.false)
    && map.source_kinds && typeof map.source_kinds === "object" && Array.isArray(map.sources) && map.categories && typeof map.categories === "object"
    && Object.values(map.source_kinds).every((k) => k === "card" || k === "bank")
    && [undefined, "payment_date", "flow"].includes(map.month_from) && [undefined, "auto", "shifted", "fixed"].includes(map.installment_dates);
  if (!ok) throw new ImportError("map");
  return map;
}

// ---------- validation of one record (section 2.2). Returns { reason } or { row } ----------
function check(rec, map, flagTrue, flagFalse) {
  if (rec.length !== 17) return { reason: "bad_column_count" };
  const v = rec.map((x) => String(x).trim());
  const [flow, merchant, method, ident, pay, mon, yr, bill, amount, cur, n, m, cat, flag, note, kind, original] = v;
  const fm = /^(\d{4})-(\d{2})$/.exec(flow);
  if (!fm || +fm[2] < 1 || +fm[2] > 12) return { reason: "bad_flow_month" };
  if (!method || !ident) return { reason: "bad_source" };
  const pd = parseDmy(pay);
  if (!pd) return { reason: "bad_date" };
  const bd = parseDmy(bill);
  if (!bd) return { reason: "bad_billing_date" };
  if (!AMOUNT.test(amount)) return { reason: "bad_amount" };
  let N = "", M = "";
  if (n !== "" || m !== "") {
    if (!INT.test(n) || !INT.test(m) || +n < 1 || +n > +m || +m < 2) return { reason: "bad_installment" };
    N = +n; M = +m;
  }
  if (!cat) return { reason: "bad_category" };
  const fl = flag.toLowerCase();
  const excluded = flagTrue.has(fl) ? true : flagFalse.has(fl) ? false : null;
  if (excluded === null) return { reason: "bad_flag" };
  if (!Object.hasOwn(map.source_kinds, kind)) return { reason: "bad_source_kind" };
  if (!AMOUNT.test(original)) return { reason: "bad_amount" };
  return { row: { flow, merchant: normMerchant(merchant), method, ident, pd, bd, amount, N, M, cat, flagRaw: flag, excluded,
    note: note.replace(/\r\n|\r|\n/g, " "), kindRaw: kind, kind: map.source_kinds[kind], original, ignoredFilled: !!(mon || yr || cur) } };
}

// ---------- the whole run ----------
// text: the file's content (string, BOM included if it has one). map: the mapping file (parsed).
// live: { [target]: "yyyy-mm-dd" } the first live date of each source (from live_start_override or the sheet). Missing = no live data.
// opts: { skipMalformed, allowUnmapped }
export function analyze(text, map, live = {}, opts = {}) {
  checkMap(map);
  const noBom = !text.startsWith("﻿");
  if (!noBom) text = text.slice(1);
  const recs = parseCsv(text);
  if (!recs.length || recs[0].length !== CSV_HEAD.length || recs[0].some((h, i) => h !== CSV_HEAD[i])) throw new ImportError("header");

  const flagTrue = new Set(map.excluded_values.true.map((x) => String(x).toLowerCase()));
  const flagFalse = new Set(map.excluded_values.false.map((x) => String(x).toLowerCase()));
  const srcMap = new Map(map.sources.map((s) => [`${s.method}\u0000${s.ident}`, s]));
  const patterns = (map.card_charge_patterns ?? []).map((p) => new RegExp(p));

  // ---- read and check every record ----
  const malformed = new Map(); // reason -> [record numbers]
  const valid = [];
  let fileRows = 0;
  recs.slice(1).forEach((rec, i) => {
    if (rec.every((x) => String(x).trim() === "")) return; // an empty line (at the end of the file): not counted
    fileRows++;
    const r = check(rec, map, flagTrue, flagFalse);
    if (r.reason) { if (!malformed.has(r.reason)) malformed.set(r.reason, []); malformed.get(r.reason).push(fileRows); return; }
    r.row.rec = fileRows; r.row.order = i;
    valid.push(r.row);
  });
  const nMalformed = [...malformed.values()].reduce((a, l) => a + l.length, 0);
  const warn = { empty_merchant: 0, billing_before_payment: 0, ignored_filled: 0, no_bom: noBom ? 1 : 0 };
  for (const r of valid) {
    if (!r.merchant) warn.empty_merchant++;
    if (r.bd.iso < r.pd.iso) warn.billing_before_payment++;
    if (r.ignoredFilled) warn.ignored_filled++;
  }

  // ---- which rows are written ----
  let zero = 0, skipped = 0;
  const rows = [];
  for (const r of valid) {
    if (Number(r.amount) === 0) { zero++; continue; }
    const s = srcMap.get(`${r.method}\u0000${r.ident}`);
    if (s && s.skip) { skipped++; continue; }
    r.src = s ?? null;
    r.target = s ? s.target : null;
    rows.push(r);
  }

  // ---- installments: the date mode (5.1) ----
  const instRows = rows.filter((r) => r.N !== "");
  const groups = new Map();
  for (const r of instRows) { const k = `${r.method}|${r.ident}|${r.merchant}|${r.M}`; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
  let fixedG = 0, shiftedG = 0;
  for (const g of groups.values()) {
    if (new Set(g.map((r) => r.N)).size < 2) continue;
    if (new Set(g.map((r) => ym(r.pd))).size === 1) fixedG++; else shiftedG++;
  }
  const wanted = map.installment_dates ?? "auto";
  const detected = fixedG && shiftedG ? "mixed" : fixedG > shiftedG ? "fixed" : "shifted";
  const dateMode = wanted === "auto" ? detected : wanted;
  for (const r of rows) r.date = dateMode === "fixed" && r.N !== "" ? addMonthsClamp(r.pd, r.N - 1) : r.pd;

  // ---- the row id (4.4): only values from the file; identical rows get -2, -3 ----
  const keyCount = new Map();
  let identicalExtra = 0;
  for (const r of rows) {
    const key = [r.method, r.ident, r.pd.iso, (cents(r.amount) / 100).toFixed(2), r.merchant, r.N, r.M].join("|");
    const k = (keyCount.get(key) ?? 0) + 1;
    keyCount.set(key, k);
    r.id = `imp-${sha1(key).slice(0, 12)}${k > 1 ? `-${k}` : ""}`;
    if (k > 1) identicalExtra++;
  }

  // ---- the purchase id (5.2) ----
  const buyGroups = new Map();
  for (const r of instRows) {
    const key = [r.method, r.ident, r.merchant, r.M, ymMinus(ym(r.date), r.N - 1)].join("|");
    if (!buyGroups.has(key)) buyGroups.set(key, []);
    buyGroups.get(key).push(r);
  }
  const purchases = [];
  for (const [key, list] of buyGroups) {
    const base = `imp-p-${sha1(key).slice(0, 10)}`;
    const byN = new Map();
    for (const r of list) { if (!byN.has(r.N)) byN.set(r.N, []); byN.get(r.N).push(r); }
    const ids = new Map();
    for (const l of byN.values()) {
      l.sort((a, b) => (a.date.iso < b.date.iso ? -1 : a.date.iso > b.date.iso ? 1 : 0) || Math.abs(cents(a.amount)) - Math.abs(cents(b.amount)) || a.order - b.order);
      l.forEach((r, k) => { r.buy = k ? `${base}-${k + 1}` : base; if (!ids.has(r.buy)) ids.set(r.buy, []); ids.get(r.buy).push(r); });
    }
    for (const l of ids.values()) purchases.push(l);
  }

  // ---- card charges in the bank (8.3) ----
  const cycles = new Map(); // card|billing iso -> sum in cents
  for (const r of valid) if (r.kind === "card") { const k = `${r.method}|${r.ident}|${r.bd.iso}`; cycles.set(k, (cycles.get(k) ?? 0) + cents(r.amount)); }
  const cycleList = [...cycles].map(([k, sum]) => ({ iso: k.split("|")[2], sum }));
  const charge = { rows: 0, excluded: 0, matched_date: 0, matched_sum: 0, unmatched: 0, card_bank_twins: 0 };
  const cat = (r) => (Object.hasOwn(map.categories, r.cat) ? map.categories[r.cat] : null);
  for (const r of rows) {
    r.mapped = cat(r);
    r.isCharge = r.kind === "bank" && (r.mapped === CARD_CAT || patterns.some((p) => p.test(r.merchant)));
    if (!r.isCharge) continue;
    charge.rows++;
    if (r.excluded) charge.excluded++;
    const near = cycleList.filter((c) => Math.abs(daysBetween(c.iso, r.bd.iso)) <= 3);
    r.matched = near.length > 0;
    if (r.matched) charge.matched_date++; else charge.unmatched++;
    if (near.some((c) => Math.abs(c.sum - cents(r.amount)) <= 100)) charge.matched_sum++;
  }
  const cardKeys = new Set(rows.filter((r) => r.kind === "card" && !r.excluded).map((r) => `${r.date.iso}|${cents(r.amount)}`));
  charge.card_bank_twins = rows.filter((r) => r.kind === "bank" && !r.excluded && cardKeys.has(`${r.date.iso}|${cents(r.amount)}`)).length;

  // ---- type and category (section 6), the note (4.3) ----
  let toExcludedCat = 0;
  for (const r of rows) {
    const target = r.mapped ?? UNCLASSIFIED;
    const sign = cents(r.amount) >= 0 ? "הכנסה" : "הוצאה";
    let type, category, catNote = "", chargeNote = "";
    if (r.excluded && target === CARD_CAT) { type = "כרטיס"; category = target; }
    else if (r.excluded && INTERNAL.has(target)) { type = "פנימי"; category = target; }
    else if (r.excluded) { type = "פנימי"; category = EXCLUDED_CAT; toExcludedCat++; catNote = `קטגוריה במקור: ${r.mapped ?? r.cat}`; }
    else if (r.isCharge && r.matched) { type = "כרטיס"; category = CARD_CAT; }
    else if (r.isCharge) { type = sign; category = UNCLASSIFIED; chargeNote = "חיוב כרטיס בלי פירוט בקובץ"; }
    else if (INTERNAL.has(target)) { type = target === CARD_CAT ? "כרטיס" : "פנימי"; category = target; }
    else if (r.kind === "card") { type = "הוצאה"; category = target; }
    else { type = sign; category = target; }
    r.type = type; r.category = category;
    const differs = cents(r.original) !== cents(r.amount);
    r.noteOut = ["יובא מהיסטוריה", r.note,
      r.excluded ? ["מוחרג מהתזרים, לא נספר", catNote].filter(Boolean).join(" · ") : "",
      type === "כרטיס" ? "חיוב כרטיס, לא נספר (העסקאות כבר מהכרטיס)" : "",
      chargeNote,
      differs && r.N === "" ? `מטבע זר, סכום מקורי: ${Number(r.original)}` : ""].filter(Boolean).join(" · ");
    r.month = (map.month_from ?? "payment_date") === "flow" ? r.flow : ym(r.date);
  }

  // ---- the overlap with the live sources (8.1), as far as the dry run can tell ----
  const sources = map.sources.filter((s) => !s.skip && s.target);
  const srcLines = [];
  let dropped = 0;
  const seenTargets = new Set();
  for (const s of sources) {
    if (seenTargets.has(s.target)) continue; // two (method, ident) pairs that map to one source: one line
    seenTargets.add(s.target);
    const list = rows.filter((r) => r.target === s.target);
    if (!list.length) continue;
    const ls = live[s.target] ?? null;
    const over = ls ? list.filter((r) => r.date.iso >= ls).length : 0;
    dropped += over;
    const last = list.map((r) => r.date.iso).sort().at(-1);
    const gap = ls ? Math.max(0, daysBetween(last, ls) - 1) : null;
    srcLines.push({ target: s.target, kind: list[0].kind, rows: list.length, live: ls, overlap: over, kept: list.length - over, gap });
  }
  for (const r of rows) r.overlap = !!(r.target && live[r.target] && r.date.iso >= live[r.target]);

  // ---- unmapped ----
  const unmappedSrc = new Map();
  for (const r of rows) if (!r.src) {
    const k = `${r.method} ${r.ident}`;
    if (!unmappedSrc.has(k)) unmappedSrc.set(k, { kind: r.kind, rows: 0 });
    unmappedSrc.get(k).rows++;
  }
  const unmappedCat = new Map();
  for (const r of rows) if (r.mapped === null) unmappedCat.set(r.cat, (unmappedCat.get(r.cat) ?? 0) + 1);

  // ---- the report ----
  const out = [];
  out.push(`IMPORT_DRY file_rows=${fileRows} valid=${valid.length} malformed=${nMalformed} zero_amount=${zero} skipped_source=${skipped} to_write=${rows.length}`);
  for (const [reason, list] of [...malformed].sort((a, b) => a[1][0] - b[1][0]))
    out.push(`MALFORMED ${reason} rows=${list.length} records=${list.slice(0, 20).join(",")}`);
  out.push(`WARNINGS empty_merchant=${warn.empty_merchant} billing_before_payment=${warn.billing_before_payment} ignored_filled=${warn.ignored_filled} no_bom=${warn.no_bom}`);
  const months = new Map();
  for (const r of rows) months.set(r.month, (months.get(r.month) ?? 0) + 1);
  const mk = [...months.keys()].sort();
  out.push(`RANGE first=${mk[0] ?? "-"} last=${mk.at(-1) ?? "-"} months=${mk.length}`);
  for (const k of mk) out.push(`MONTH ${k} ${months.get(k)}`);
  const countBy = (f) => { const m = new Map(); for (const r of rows) m.set(f(r), (m.get(f(r)) ?? 0) + 1); return [...m].sort((a, b) => (a[0] < b[0] ? -1 : 1)); };
  for (const [v, n] of countBy((r) => r.flagRaw)) out.push(`FLAG_VALUE "${v}" rows=${n}`);
  for (const [v, n] of countBy((r) => r.kindRaw)) out.push(`KIND_VALUE "${v}" rows=${n}`);
  for (const s of srcLines)
    out.push(`SOURCE "${s.target}" kind=${s.kind} rows=${s.rows} live_start=${s.live ?? "-"} overlap=${s.overlap} kept=${s.kept}${s.gap === null ? "" : ` gap_days=${s.gap}`}`);
  for (const s of srcLines) if (s.gap > 7) out.push(`GAP_WARNING "${s.target}" gap_days=${s.gap}`);
  for (const [k, u] of unmappedSrc) out.push(`UNMAPPED_SOURCE "${k}" kind=${u.kind} rows=${u.rows}`);
  for (const [k, n] of unmappedCat) out.push(`UNMAPPED_CATEGORY "${k}" rows=${n}`);
  const types = { "הוצאה": 0, "הכנסה": 0, "פנימי": 0, "כרטיס": 0 };
  for (const r of rows) types[r.type]++;
  out.push(`TYPE ${Object.entries(types).map(([k, n]) => `${k}=${n}`).join(" ")}`);
  out.push(`EXCLUDED rows=${rows.filter((r) => r.excluded).length} to_excluded_category=${toExcludedCat}`);
  out.push(`CARD_CHARGE ${Object.entries(charge).map(([k, n]) => `${k}=${n}`).join(" ")}`);
  const lastPay = rows.map((r) => r.date.iso).sort().at(-1) ?? "";
  out.push(`INSTALLMENTS rows=${instRows.length} purchases=${purchases.length} started_before_file=${purchases.filter((l) => Math.min(...l.map((r) => r.N)) > 1).length}` +
    ` open_at_end=${purchases.filter((l) => Math.max(...l.map((r) => r.N)) < l[0].M).length} date_mode=${dateMode}`);
  const bill = { same_day: 0, later_same_month: 0, next_month: 0, before_payment: 0, after_file_end: 0 };
  for (const r of rows) {
    if (r.bd.iso < r.date.iso) bill.before_payment++;
    else if (r.bd.iso === r.date.iso) bill.same_day++;
    else if (ym(r.bd) === ym(r.date)) bill.later_same_month++;
    else bill.next_month++;
    if (r.bd.iso > lastPay) bill.after_file_end++;
  }
  out.push(`BILLING ${Object.entries(bill).map(([k, n]) => `${k}=${n}`).join(" ")}`);
  const flow = { eq_payment: 0, eq_billing: 0, other: 0 };
  for (const r of rows) { if (r.flow === ym(r.date)) flow.eq_payment++; else if (r.flow === ym(r.bd)) flow.eq_billing++; else flow.other++; }
  out.push(`FLOW_MONTH ${Object.entries(flow).map(([k, n]) => `${k}=${n}`).join(" ")}`);
  const differs = rows.filter((r) => cents(r.original) !== cents(r.amount));
  out.push(`ORIGINAL_AMOUNT differs_installment=${differs.filter((r) => r.N !== "").length} differs_other=${differs.filter((r) => r.N === "").length}`);
  out.push(`NOTES rows=${rows.filter((r) => r.note).length}`);
  out.push(`IDENTICAL extra=${identicalExtra}`);
  out.push(`OVERLAP dropped=${dropped} effective=${rows.length - dropped}`);
  const blockers = {
    unmapped_sources: unmappedSrc.size,
    unmapped_categories: opts.allowUnmapped ? 0 : unmappedCat.size,
    malformed: opts.skipMalformed ? 0 : nMalformed,
    date_mode_mixed: dateMode === "mixed" ? 1 : 0,
  };
  const blocked = Object.values(blockers).some((n) => n > 0);

  // ---- the tab's rows (7.2): newest first, then source, then id ----
  const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const sorted = [...rows].sort((a, b) => cmp(b.date.iso, a.date.iso) || cmp(a.target ?? "", b.target ?? "") || cmp(a.id, b.id));
  const values = sorted.map((r) => [isoToDmy(r.date.iso), isoToDmy(r.bd.iso), r.flow, r.target ?? `${r.method} ${r.ident}`, r.merchant || "(ללא שם)",
    Number(r.amount), r.type, r.category, r.N, r.M, r.buy ?? "", r.noteOut, r.id, r.cat, cents(r.original) !== cents(r.amount) ? Number(r.original) : "",
    r.excluded ? "כן" : "לא", `${r.method} ${r.ident}`]);

  return { lines: out, blockers, blocked, values, rows, srcLines };
}

// the lines after the analysis: blockers and the end line
export function finish(result) {
  const b = result.blockers;
  return [`BLOCKERS ${Object.entries(b).map(([k, n]) => `${k}=${n}`).join(" ")}`, `IMPORT_DRY_END status=${result.blocked ? "blocked" : "ready"}`];
}
