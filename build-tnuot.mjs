// Rebuilds the unified "תנועות" tab from "_moneyman" (cards, via moneyman) and "בנק" (One Zero: manual export until 12/2026, then onezero-sync.mjs),
// keeps the "עדכניות" (freshness) tab current, and prints one status line. Runs after moneyman in run.ps1.
// Writes only through the service account. Prints no amounts, no descriptions and no secrets.
//
// Usage: node build-tnuot.mjs [--scrape-ok=1|0]
//   --scrape-ok=1  moneyman finished without errors now: the cards' "last successful update" becomes now.
// Exit code 0 = built. Prints "STALE_CARDS <days>" when the cards were not updated successfully for more than 3 days.
//
// Idempotent: every run clears and rewrites the whole tab from the raw tabs, so there are no duplicates.
// Manual categories: the "comment" column of "_moneyman", the rules in "קטגוריות", or (v4) per transaction in "עקיפות" from the dashboard.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SECRETS } from "./lib/paths.mjs";
import { api, getValues, enc } from "./lib/sheets.mjs";
import { readState, writeState } from "./lib/state.mjs";
import { profile, BANK_SOURCE, CARD_SOURCE, cardCompany, cardSource, billingDate, bankSourceOf, DEFAULT_BANK, isBank } from "./lib/profile.mjs";
import { parseInstallment, purchaseId, pairTransfers } from "./lib/model.mjs";
import { makeEngine, UNCLASSIFIED } from "./lib/categories.mjs";

const TAB = "תנועות";
const FRESH = "עדכניות";
const STALE_DAYS = 3;
const scrapeOk = process.argv.includes("--scrape-ok=1");

// ---------- helpers ----------
const tzToday = () => {
  const s = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" }); // yyyy-mm-dd
  return s;
};
const nowStamp = () => new Date().toLocaleString("sv-SE", { timeZone: "Asia/Jerusalem" }).slice(0, 16); // yyyy-mm-dd hh:mm
// dd/mm/yyyy -> { iso, serial, month }
function parseDmy(s) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(s).trim());
  if (!m) return null;
  const [d, mo, y] = [+m[1], +m[2], +m[3]];
  const utc = Date.UTC(y, mo - 1, d);
  return { iso: `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`, serial: utc / 86400000 + 25569, month: `${y}-${String(mo).padStart(2, "0")}` };
}
const daysBetween = (isoA, isoB) => Math.round((Date.parse(isoB) - Date.parse(isoA)) / 86400000);
const norm = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
// short stable id (FNV-1a) for rows that have no identifier
function fnv(s) {
  let h = 0x811c9dc5;
  for (const ch of s) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
}

// ---------- read ----------
const meta = await api("?fields=sheets.properties");
const tabs = Object.fromEntries(meta.sheets.map((s) => [s.properties.title, s.properties]));
const opt = (range) => getValues(range).catch(() => []); // v4 tabs: missing tab = no rows
const [cards, bank, rules, overrides, manual] = await Promise.all([
  getValues("'_moneyman'!A2:L"),
  getValues("'בנק'!A2:H"), // H: the account id (empty = the first bank account in the profile)
  getValues("'קטגוריות'!A2:B"),
  opt("'עקיפות'!A2:F"),
  opt("'תנועות ידניות'!A2:G"),
]);
// Categories: the definitions (kind, counted, fixed, group, colour) and the starter rules come from lib/categories.mjs (profile.json "categories");
// the owner's own rules ("קטגוריות" tab) win over every starter rule. The type follows the category (same rule in the dashboard).
const C = makeEngine(profile.categories, rules);
const typeFor = (cat, type, amt) => C.typeFor(cat, type, amt);

// v4: per-transaction category and tags, written by the dashboard ("עקיפות"). Wins over every other source.
const ovr = new Map(overrides.filter((r) => r[0]).map((r) => [String(r[0]).trim(), { cat: norm(r[1]), tags: norm(r[2]), split: norm(r[5]) }]));
// v5: "קטגוריה: 300; קטגוריה: 100" -> [[cat, 300], [cat, 100]]
const parseSplit = (spec) => String(spec || "").split(";").map((p) => { const i = p.lastIndexOf(":"); return i < 0 ? null : [norm(p.slice(0, i)), Math.abs(Number(p.slice(i + 1))) || 0]; })
  .filter((x) => x && x[0] && x[1] > 0);
// v5: never a fixed expense, even when it repeats around a fixed event (his decision 14.12)
const NOFIX = { has: (c) => C.noFix(c) }; // from the definitions ("nofix")

const SOURCE = CARD_SOURCE; // company id -> the source name shown, from profile.json
const rows = [];
const seen = new Set();
let dupSkipped = 0, badDate = 0;

// cards: date = purchase date (his decision 13.12). Category: comment, else the owner's rule for the merchant, else a starter rule, else "לא מסווג".
for (const r of cards) {
  const [date, amount, desc, memo, , account, hash, comment, , , identifier] = r;
  if (!date) continue;
  const d = parseDmy(date);
  if (!d) { badDate++; continue; }
  const company = cardCompany(hash, account);
  const id = identifier ? `${company}-${account}-${identifier}` : `${company}-${account}-${fnv(String(hash))}`;
  if (seen.has(id)) { dupSkipped++; continue; }
  seen.add(id);
  const merchant = norm(desc);
  const cat = norm(comment) || C.personal(merchant) || C.starter(merchant, { amount: Number(amount), bank: false }) || UNCLASSIFIED;
  const notes = [norm(memo)];
  if (norm(comment)) notes.push("סווג ידנית");
  // data model v2: when the card is billed (the purchase date itself for a card that is charged at once), and the installment, if it is one
  const inst = parseInstallment(memo);
  rows.push({ d, source: cardSource(company, account) ?? SOURCE[company] ?? company, desc: merchant, amount: Number(amount), type: "הוצאה", cat,
    fixed: /הוראת קבע/.test(memo ?? ""), note: notes.filter(Boolean).join(" · "), id,
    bill: billingDate(company, account, d.iso), inst: inst ? `${inst.n}/${inst.of}` : "", buy: inst ? purchaseId(company, account, merchant, d.iso, inst) : "" });
}

// bank: type and category from the import (classify_bank.py). Card charges = "כרטיס", own transfers = "פנימי": not counted.
for (const r of bank) {
  const [date, amount, desc, type, cat, balance, , acct] = r;
  if (!date) continue;
  const d = parseDmy(date);
  if (!d) { badDate++; continue; }
  // rows of the first bank account keep the id they always had; another account adds its own id, so equal rows in two banks stay apart
  const account = norm(acct) || DEFAULT_BANK, other = account !== DEFAULT_BANK ? `${account}|` : "";
  const id = `bank-${fnv(`${other}${d.iso}|${amount}|${norm(desc)}|${balance}`)}`;
  if (seen.has(id)) { dupSkipped++; continue; }
  seen.add(id);
  // a rule in "קטגוריות" for the exact bank description wins over the import category (e.g. a transfer that is really a service)
  // then the import's own category when it is one of the definitions, then a starter rule, then the import's category as it is
  const bc = norm(cat), mine = C.personal(desc), known = bc && bc !== UNCLASSIFIED && C.byName.has(bc) ? bc : "";
  const starter = mine || known ? "" : C.starter(desc, { amount: Number(amount), bank: true });
  const bcat = mine || known || starter || bc || UNCLASSIFIED;
  rows.push({ d, account, bill: d.iso, source: bankSourceOf(account), desc: norm(desc), amount: Number(amount), type: starter ? typeFor(bcat, norm(type) || "הוצאה", Number(amount)) : norm(type) || UNCLASSIFIED, cat: bcat,
    fixed: C.isFixed(bc), // the import's category, as before: a fixed category in the definitions
    note: type === "כרטיס" ? "חיוב כרטיס, לא נספר (העסקאות כבר מהכרטיס)" : type === "פנימי" ? "העברה פנימית, לא נספרת" : "", id });
}

// ---------- history import (B3): rows of the "ייבוא" tab, before the fixed-expense detection ----------
// lib/import-merge.mjs keeps, for every source, only the history before its first live transaction. No tab = no rows, nothing changes.
{
  const { mergeImported } = await import("./lib/import-merge.mjs");
  const imported = await opt("'ייבוא'!A2:Q");
  if (imported.length) {
    const { rows: imp, stats } = mergeImported(imported, rows, { ruleMap: { get: C.personal }, starter: C.starter, typeFor, accountOf: (src) => profile.banks.find((b) => String(b.source) === src)?.id });
    for (const x of imp) { if (seen.has(x.id)) { dupSkipped++; continue; } seen.add(x.id); rows.push(x); }
    console.log(`IMPORT_MERGE import=${stats.import} import_overlap=${stats.import_overlap} import_boundary=${stats.import_boundary} boundary_missing=${stats.boundary_missing} bad=${stats.bad}`);
  }
}
// ---------- end of history import ----------

// fixed (recurring) expense: also a merchant that appears in at least 3 different months with a similar amount (±10%) in at least 3 months. A rough first pass; phase 3 does real detection.
const byMerchant = new Map();
for (const x of rows) if (x.type === "הוצאה" && x.amount < 0 && !x.inst) { // a purchase paid in installments is not a fixed charge
  const k = `${x.source}|${x.desc}`;
  if (!byMerchant.has(k)) byMerchant.set(k, []);
  byMerchant.get(k).push(x);
}
for (const list of byMerchant.values()) {
  if (new Set(list.map((x) => x.d.month)).size < 3) continue;
  const amts = list.map((x) => -x.amount).sort((a, b) => a - b);
  const med = amts[Math.floor(amts.length / 2)];
  const close = list.filter((x) => Math.abs(-x.amount - med) <= med * 0.1);
  if (new Set(close.map((x) => x.d.month)).size < 3) continue;
  for (const x of close) x.fixed = true;
}

// v4: manual transactions (cash, another account), added from the dashboard or in the sheet
for (const r of manual) {
  const [date, amount, desc, cat, source, note, mid] = r;
  const iso = typeof date === "number" ? new Date((date - 25569) * 86400000).toISOString().slice(0, 10) : String(date);
  const d = parseDmy(date) || (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? parseDmy(iso.split("-").reverse().join("/")) : null) || (/^\d{4}-\d{2}-\d{2}$/.test(String(date)) ? parseDmy(String(date).split("-").reverse().join("/")) : null);
  if (!d || amount === "" || amount == null) { if (date) badDate++; continue; }
  const id = norm(mid) || `manual-${fnv(`${d.iso}|${amount}|${norm(desc)}`)}`;
  if (seen.has(id)) { dupSkipped++; continue; }
  seen.add(id);
  const amt = Number(amount);
  rows.push({ d, source: norm(source) || "ידני", desc: norm(desc), amount: amt, type: typeFor(norm(cat) || "לא מסווג", amt >= 0 ? "הכנסה" : "הוצאה", amt), cat: norm(cat) || "לא מסווג", fixed: false,
    note: ["נוסף ידנית", norm(note)].filter(Boolean).join(" · "), id });
}
for (const x of rows) {
  const o = ovr.get(x.id);
  x.tags = o?.tags || "";
  if (o?.cat && o.cat !== x.cat) { x.cat = o.cat; x.note = [x.note, "סווג בדשבורד"].filter(Boolean).join(" · "); }
  if (o?.cat) x.type = typeFor(x.cat, x.type, x.amount);
  if (NOFIX.has(x.cat)) x.fixed = false;
}
// installments: the category he set on one payment of a purchase holds for the others (the earliest payment that has one wins); a payment he set himself keeps its own.
const setByBuy = new Map();
for (const x of rows.filter((x) => x.buy && ovr.get(x.id)?.cat).sort((a, b) => (a.d.iso < b.d.iso ? -1 : 1))) if (!setByBuy.has(x.buy)) setByBuy.set(x.buy, x.cat);
let inherited = 0;
for (const x of rows) {
  const cat = x.buy && !ovr.get(x.id)?.cat ? setByBuy.get(x.buy) : null;
  if (!cat || cat === x.cat) continue;
  x.cat = cat; x.type = typeFor(cat, x.type, x.amount); inherited++;
  if (NOFIX.has(cat)) x.fixed = false;
}
// data model v2: a transfer between two of his own bank accounts (same amount, opposite directions, up to three days apart) is internal: not counted.
// Only with two bank accounts or more in the profile. A row whose category he set himself is left alone.
const paired = profile.banks.length > 1 ? pairTransfers(rows.filter((x) => x.account && !ovr.get(x.id)?.cat)) : 0;
// ---------- planned charges (package 4): only when profile.json turns the household on; otherwise nothing here runs ----------
// lib/planned.mjs finds the recurring charges and income (by description and amount, across every account, never by payment method),
// keeps the "חיובים מתוכננים" tab (her own rows win over the detection) and gives each transaction the name of its plan (column P).
let planned = null;
if (profile.features.household) {
  const P = await import("./lib/planned.mjs");
  const existing = P.readPlanned(await opt(`'${P.PLANNED_TAB}'!A2:R`));
  const today = tzToday();
  // the rows of a plan she confirmed or refused stay out of the detection, so it never suggests them again
  const decided = existing.filter((p) => p.status === "כן" || p.status === "לא");
  const detected = P.detect(rows.filter((x) => !P.matchPlan(x, decided)), { today, fixedCat: (c) => C.isFixed(c), groupOf: (c) => C.groupOf(c) });
  const assign = new Map(); // the transactions each detected series is made of
  const plans = P.readPlanned(P.mergeTab(existing, detected, [], { today, assign })).filter((p) => p.active);
  for (const x of rows) {
    const p = P.matchPlan(x, plans);
    x.planned = assign.get(x.id) || (p ? p.name : "");
    if (x.planned && x.amount < 0 && !NOFIX.has(x.cat)) x.fixed = true; // a planned charge is a fixed expense
  }
  planned = { P, values: P.mergeTab(existing, detected, rows, { today, stamp: nowStamp() }), before: existing.length };
}
// v5: a split transaction becomes one row per category (id#1, id#2…, column L = the original id). The last part takes the remainder.
for (let i = rows.length - 1; i >= 0; i--) {
  const x = rows[i], spec = parseSplit(ovr.get(x.id)?.split);
  if (spec.length < 2) continue;
  const sign = x.amount < 0 ? -1 : 1;
  let left = Math.abs(x.amount);
  const parts = spec.map(([cat, a], k) => {
    const amt = k === spec.length - 1 ? left : Math.min(a, left);
    left = Math.round((left - amt) * 100) / 100;
    return { ...x, cat, amount: sign * amt, id: `${x.id}#${k + 1}`, parent: x.id, fixed: x.fixed && !NOFIX.has(cat), note: [x.note, "פוצל"].filter(Boolean).join(" · ") };
  });
  rows.splice(i, 1, ...parts);
}

rows.sort((a, b) => b.d.serial - a.d.serial || a.source.localeCompare(b.source) || a.id.localeCompare(b.id));

// ---------- write תנועות ----------
// A-L as always. M-Q are data model v2: billing date, installment "n/of", purchase id (shared by the installments of one purchase),
// the planned charge the row belongs to (package 4; empty while the household is off) and the category group.
const HEADER = ["תאריך", "חודש", "מקור", "תיאור", "סכום", "סוג", "קטגוריה", "קבועה", "הערה", "מזהה", "תגיות", "פוצל מתוך", "תאריך חיוב", "תשלום", "מזהה קנייה", "חיוב מתוכנן", "קבוצה"];
const COLS = HEADER.length, LAST = String.fromCharCode(64 + COLS);
const values = [HEADER, ...rows.map((x) => [x.d.serial, x.d.month, x.source, x.desc, x.amount, x.type, x.cat, x.fixed ? "כן" : "לא", x.note, x.id, x.tags || "", x.parent || "", x.bill || x.d.iso, x.inst || "", x.buy || "", x.planned || "", C.groupOf(x.cat)])];

const addReq = [];
if (!tabs[TAB]) addReq.push({ addSheet: { properties: { title: TAB, rightToLeft: true, gridProperties: { rowCount: Math.max(1000, values.length + 200), columnCount: COLS, frozenRowCount: 1 } } } });
if (!tabs[FRESH]) addReq.push({ addSheet: { properties: { title: FRESH, rightToLeft: true, gridProperties: { rowCount: 20, columnCount: 8, frozenRowCount: 1 } } } });
if (addReq.length) {
  const res = await api(":batchUpdate", "POST", { requests: addReq });
  for (const rep of res.replies) if (rep.addSheet) tabs[rep.addSheet.properties.title] = rep.addSheet.properties;
}
const tnId = tabs[TAB].sheetId;
// grow the grid if needed
const needRows = values.length + 50;
const fmtReq = [];
if ((tabs[TAB].gridProperties?.rowCount ?? 1000) < needRows)
  fmtReq.push({ updateSheetProperties: { properties: { sheetId: tnId, gridProperties: { rowCount: needRows } }, fields: "gridProperties.rowCount" } });
fmtReq.push(
  { repeatCell: { range: { sheetId: tnId, startColumnIndex: 0, endColumnIndex: 1, startRowIndex: 1 }, cell: { userEnteredFormat: { numberFormat: { type: "DATE", pattern: "dd/mm/yyyy" } } }, fields: "userEnteredFormat.numberFormat" } },
  { repeatCell: { range: { sheetId: tnId, startColumnIndex: 4, endColumnIndex: 5, startRowIndex: 1 }, cell: { userEnteredFormat: { numberFormat: { type: "NUMBER", pattern: "#,##0.00" } } }, fields: "userEnteredFormat.numberFormat" } },
  { repeatCell: { range: { sheetId: tnId, startRowIndex: 0, endRowIndex: 1 }, cell: { userEnteredFormat: { textFormat: { bold: true } } }, fields: "userEnteredFormat.textFormat.bold" } },
);
await api(":batchUpdate", "POST", { requests: fmtReq });
if ((tabs[TAB].gridProperties?.columnCount ?? 10) < COLS)
  await api(":batchUpdate", "POST", { requests: [{ updateSheetProperties: { properties: { sheetId: tnId, gridProperties: { columnCount: COLS } }, fields: "gridProperties.columnCount" } }] });
await api(`/values/${enc(`'${TAB}'!A1:${LAST}`)}:clear`, "POST", {});
await api(`/values/${enc(`'${TAB}'!A1`)}?valueInputOption=RAW`, "PUT", { values });

// ---------- the planned charges tab (package 4) ----------
if (planned) {
  const { P, values: pv } = planned;
  if (!tabs[P.PLANNED_TAB]) {
    const res = await api(":batchUpdate", "POST", { requests: [{ addSheet: { properties: { title: P.PLANNED_TAB, rightToLeft: true, gridProperties: { rowCount: 200, columnCount: P.PLANNED_HEAD.length, frozenRowCount: 1 } } } }] });
    const sid = res.replies[0].addSheet.properties.sheetId;
    await api(":batchUpdate", "POST", { requests: [11, 13, 14, 17].map((c) => ({ repeatCell: { range: { sheetId: sid, startRowIndex: 1, startColumnIndex: c, endColumnIndex: c + 1 },
      cell: { userEnteredFormat: { numberFormat: { type: "TEXT", pattern: "@" } } }, fields: "userEnteredFormat.numberFormat" } })) });
  }
  await api(`/values/${enc(`'${P.PLANNED_TAB}'!A2:R`)}:clear`, "POST", {});
  await api(`/values/${enc(`'${P.PLANNED_TAB}'!A1`)}?valueInputOption=RAW`, "PUT", { values: [P.PLANNED_HEAD, ...pv] });
}

// ---------- freshness ----------
// keep the previous "last successful card update" (column E of the cards row) unless this run succeeded.
const prev = await getValues(`'${FRESH}'!A1:F10`, "FORMATTED_VALUE");
const prevOk = (prev.find((r) => r[0] === "כרטיסים (מקס וישראכרט)") ?? [])[4];
let lastCardOk = scrapeOk ? nowStamp() : prevOk;
if (!lastCardOk) {
  // first run ever: fall back to the last "scraped at" date in _moneyman
  const sc = cards.map((r) => String(r[8] ?? "")).filter((s) => /^\d{4}-\d{2}-\d{2}/.test(s)).sort().at(-1);
  lastCardOk = sc ? `${sc.slice(0, 10)} 21:00` : "";
}
const today = tzToday();
const lastIso = (src) => rows.filter((x) => src.includes(x.source)).map((x) => x.d.iso).sort().at(-1) ?? "";
const cardDays = lastCardOk ? daysBetween(lastCardOk.slice(0, 10), today) : 999;
const bankLast = lastIso(profile.banks.length ? profile.banks.map((b) => String(b.source)) : [BANK_SOURCE]);
const bankDays = bankLast ? daysBetween(bankLast, today) : 999;
// when onezero-sync.mjs last checked the bank (also when it found nothing new); before the first sync: the last transaction
let bankOk = bankLast;
// the sync leaves its time in the sheet ("_מצב"); the local file is still read while older code may be the one that writes it. The later of the two counts.
const isStamp = (s) => /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(s);
let syncAt = "";
try { const s = String((await readState())["onezero.lastSync"] ?? "").trim(); if (isStamp(s)) syncAt = s; } catch {}
try { const s = readFileSync(join(SECRETS, "onezero", "last-sync.txt"), "utf-8").trim(); if (isStamp(s) && s > syncAt) syncAt = s; } catch {}
if (syncAt) bankOk = syncAt;
// stale like the cards: the sync has not run for more than STALE_DAYS days (the days shown are then days since the sync), or no transaction for 35 days
const syncDays = bankOk.length > 10 ? daysBetween(bankOk.slice(0, 10), today) : null;
const bankStale = bankDays > 35 || (syncDays != null && syncDays > STALE_DAYS);
const bankShown = bankDays > 35 || syncDays == null ? bankDays : syncDays;
const freshRows = [
  ["מקור", "תנועה אחרונה", "ימים מאז", "סטטוס", "עודכן בהצלחה לאחרונה", "פירוט"],
  ["כרטיסים (מקס וישראכרט)", lastIso(Object.values(CARD_SOURCE)), cardDays, cardDays > STALE_DAYS ? "⚠️ ישן" : "✓ עדכני", lastCardOk,
    `moneyman כל ערב ב-21:00. ישן אם לא עודכן יותר מ-${STALE_DAYS} ימים`],
  ['עו"ש One Zero', bankLast, bankShown, bankStale ? "⚠️ ישן" : "✓ עדכני", bankOk,
    `סנכרון יומי דרך החיבור ל-ONE ZERO (משימת Claude). ישן אם הסנכרון לא רץ יותר מ-${STALE_DAYS} ימים, או אם עברו יותר מ-35 יום מהתנועה האחרונה`],
  ["הטבלה המאוחדת", rows.map((x) => x.d.iso).sort().at(-1) ?? "", 0, "✓ עדכני", nowStamp(), `${rows.length} תנועות. נבנתה מחדש בהרצה האחרונה`],
];
await api(`/values/${enc(`'${FRESH}'!A1:F10`)}:clear`, "POST", {});
await api(`/values/${enc(`'${FRESH}'!A1`)}?valueInputOption=RAW`, "PUT", { values: freshRows });

// the dashboard runs in Apps Script and cannot read profile.json: the accounts (names, billing day, paying account; no secrets) are left for it in the sheet
try {
  const acc = JSON.stringify(profile.accounts.map(({ id, kind, source, company, last4, billing, billingDay, closingDay, paidFrom }) => ({ id, kind, source, company, last4, billing, billingDay, closingDay, paidFrom })));
  const me = JSON.stringify({ names: profile.ownNames, fixes: profile.nameFixes, note: profile.budgetNote, allowance: profile.features.allowance,
    ...(profile.features.household ? { household: { on: true, ...profile.household } } : {}), // only when it is on: unchanged for the owner
    ...(profile.display ? { display: profile.display } : {}) }); // her own display names, links and fees (dashboard useDisplay); only when set
  const st = await readState(), put = {};
  if (st["profile.accounts"] !== acc) put["profile.accounts"] = acc;
  if (st["profile.me"] !== me) put["profile.me"] = me;
  // the dashboard's icon (Code.gs iconUrl_): written only when the profile has one, so a sheet without it stays as it is
  const icon = profile.dashboardIcon ? JSON.stringify(profile.dashboardIcon) : null;
  if (icon && st["profile.icon"] !== icon) put["profile.icon"] = icon;
  // the features as this build ran them (profile.json with the settings screen's choices over it), for the dashboard's settings screen
  const F = profile.features, feats = JSON.stringify({ household: F.household, allowance: F.allowance, holdings: F.holdings, creditOffers: F.creditOffers,
    oneZeroConnector: F.oneZeroConnector, moneyMarketFund: !!F.moneyMarketFund, home: profile.household });
  if (st["profile.features"] !== feats) put["profile.features"] = feats;
  // the category definitions, for the dashboard (kinds, colours, icons, groups): [name, group, kind, counted, fixed, nofix, colour, icon, role]
  const cats = JSON.stringify(C.forPage());
  if (st["categories"] !== cats) put["categories"] = cats;
  if (Object.keys(put).length) await writeState(put);
} catch (e) { console.log(`ACCOUNTS_STATE_ERROR ${String(e?.message ?? e).slice(0, 80)}`); }

// ---------- status (no amounts) ----------
const unclassified = rows.filter((x) => x.cat === "לא מסווג" || x.type === "לא מסווג").length;
console.log(`TNUOT_OK rows=${rows.length} cards=${rows.filter((x) => !isBank(x.source)).length} bank=${rows.filter((x) => isBank(x.source)).length} dup_skipped=${dupSkipped} bad_date=${badDate} unclassified=${unclassified}${paired ? ` own_transfers=${paired}` : ""}${inherited ? ` cat_from_purchase=${inherited}` : ""}${planned ? ` planned=${planned.values.filter((r) => r[10] === "כן" || r[10] === "זוהה").length} planned_new=${planned.values.length - planned.before} planned_rows=${rows.filter((x) => x.planned).length}` : ""}`);
if (cardDays > STALE_DAYS) console.log(`STALE_CARDS ${cardDays}`);
