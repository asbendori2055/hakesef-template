// Quality gate 3, offline: every save the page can make goes all the way through and survives the nightly build.
// On invented data only. The path of each save:
//   1. a nightly build (build-tnuot.mjs on a fake sheet, offline through fake-sheets)
//   2. the save, through the API's own code (dashboard-api/Api.gs run_ + Data.gs) in a Node stand-in for Apps Script
//   3. "after refresh": getData on the same sheet shows it
//   4. a second nightly build on the sheet the saves left, then getData again: it is still there
// Saves covered: category (with and without a merchant rule), split, display name, subscription, manual transaction, goal (save, change, delete), setting.
// What this cannot check: Apps Script itself and the real hk-demo sheet (that part is the phone checklist of the gate).
//   node tools/safety/save-e2e-test.mjs        one line per check; exit code 1 if any failed
import vm from "node:vm";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "mm-save-e2e-"));
const OZ = 'עו"ש One Zero';
let pass = 0, fail = 0;
const ok = (name, cond, detail = "") => { cond ? pass++ : fail++; console.log(`${cond ? "ok  " : "FAIL"}  ${name}${cond || !detail ? "" : "  (" + detail + ")"}`); };

// ---------- the invented sheet ----------
const profile = {
  displayName: "דמו", root: dir,
  accounts: [
    { id: "oz", kind: "bank", source: OZ, institution: "oneZero" },
    { id: "isra", kind: "card", company: "isracard", source: "ישראכרט", last4: "1111", billing: "monthly", billingDay: 10, paidFrom: "oz" },
  ],
  features: {}, privateCategories: [],
};
let n = 0;
const card = (date, amt, desc) => [date, amt, desc, "", "", 1111, `2026_isracard_1111_${++n}`, "", "", "", `t${n}`, "ILS"];
const cards = [
  card("03/12/2026", -150, "סופר לדוגמה"),
  card("05/12/2026", -300, "חנות כלבו לדוגמה"),
  card("06/12/2026", -49.9, "STREAMING DEMO"),
  card("08/12/2026", -80, "בית קפה לדוגמה"),
];
const bank = [
  ["01/12/2026", 13000, "משכורת לדוגמה", "הכנסה", "משכורת", 20000, "2026-12", "oz"],
  ["02/12/2026", -5200, "שכר דירה לדוגמה", "הוצאה", "שכירות", 14800, "2026-12", "oz"],
];
const tab = (rows) => ({ values: rows, formulas: rows, formatted: rows });
const names = ["_moneyman", "בנק", "קטגוריות", "תנועות", "עדכניות", "עקיפות", "יעדים", "נכסים", "תנועות ידניות", "שמות תצוגה", "מנויים", "הגדרות"];
const sheet0 = {
  meta: { sheets: names.map((title, i) => ({ properties: { sheetId: i, title, index: i, gridProperties: { rowCount: 1000, columnCount: 26 } } })) },
  tabs: Object.fromEntries(names.map((t) => [t, tab([])])),
};
Object.assign(sheet0.tabs, {
  _moneyman: tab([["date"], ...cards]), "בנק": tab([["תאריך"], ...bank]), "קטגוריות": tab([["בית עסק", "קטגוריה"], ["סופר לדוגמה", "סופר ומכולת"]]),
  "יעדים": tab([["סוג", "שם", "חודש", "סכום", "הערה", "יעד נלמד", "מצב", "עודכן"]]),
  // the headers setup-sheet.mjs writes (a save goes under them)
  "תנועות ידניות": tab([["תאריך", "סכום", "תיאור", "קטגוריה", "מקור", "הערה", "מזהה"]]), "שמות תצוגה": tab([["תיאור מקורי", "שם תצוגה"]]),
  "מנויים": tab([["בית עסק", "סטטוס", "סכום חודשי", "עודכן"]]), "הגדרות": tab([["מפתח", "ערך", "עודכן"]]),
  "עקיפות": tab([["מזהה תנועה", "קטגוריה", "תגיות", "עודכן", "תיאור (לזיהוי)", "פיצול"]]),
});
writeFileSync(join(dir, "profile.json"), JSON.stringify(profile));

function build(input, output) {
  const r = spawnSync(process.execPath, ["--import", new URL("./fake-sheets-hook.mjs", import.meta.url).href, join(root, "build-tnuot.mjs"), "--scrape-ok=1"], {
    cwd: root, encoding: "utf-8",
    env: { ...process.env, MONEYMAN_PROFILE: join(dir, "profile.json"), SAFETY_BACKUP: input, SAFETY_PERSIST: output, HTTPS_PROXY: "http://127.0.0.1:9" },
  });
  return { ok: r.status === 0 && /TNUOT_OK/.test(r.stdout), out: (r.stdout + r.stderr).split("\n").filter(Boolean).slice(-2).join(" | ").slice(0, 200) };
}

// ---------- the API's code in a stand-in for Apps Script, over one sheet (backup format) ----------
const DMY = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;
const toCell = (v) => { const m = typeof v === "string" && DMY.exec(v); return m ? new Date(Date.UTC(+m[3], +m[2] - 1, +m[1], 12)) : v; }; // Apps Script gives a Date
const fromCell = (v) => (v instanceof Date ? `${String(v.getUTCDate()).padStart(2, "0")}/${String(v.getUTCMonth() + 1).padStart(2, "0")}/${v.getUTCFullYear()}` : v);
function api(backup) {
  const sheets = {};
  // the build writes the dates of תנועות as serial numbers into date-formatted columns: Apps Script reads them as Dates
  const serial = (v) => (typeof v === "number" && v > 30000 ? new Date(Math.round((v - 25569) * 86400000) + 12 * 3600000) : v);
  for (const [t, v] of Object.entries(backup.tabs)) sheets[t] = (v.values || []).map((r, i) => r.map((c, j) => (t === "תנועות" && i > 0 && (j === 0 || j === 12) ? serial(c) : toCell(c))));
  const sheet = (name) => {
    const rows = sheets[name];
    const range = (r, c, nr = 1, nc = 1) => ({
      getValues: () => rows.slice(r - 1, r - 1 + nr).map((x) => Array.from({ length: nc }, (_, i) => x[c - 1 + i] ?? "")),
      getValue: () => rows[r - 1]?.[c - 1] ?? "",
      setValues(v) { v.forEach((vr, i) => { rows[r - 1 + i] ??= []; vr.forEach((val, j) => { rows[r - 1 + i][c - 1 + j] = val; }); }); return this; },
      setValue(v) { return this.setValues([[v]]); }, setNumberFormat() { return this; },
    });
    return { getDataRange: () => ({ getValues: () => { const w = Math.max(0, ...rows.map((r) => r.length)); return rows.map((r) => Array.from({ length: w }, (_, i) => r[i] ?? "")); } }),
      getRange: range, getLastRow: () => rows.length, appendRow(v) { rows.push(v.slice()); return this; }, deleteRow(i) { rows.splice(i - 1, 1); },
      setRightToLeft() { return this; }, setFrozenRows() { return this; }, hideSheet() { return this; } };
  };
  const ss = { getSheetByName: (nm) => (sheets[nm] ? sheet(nm) : null), insertSheet: (nm) => { sheets[nm] = []; return sheet(nm); } };
  const fmt = (d, tz, f) => { const x = new Date(d.getTime() + 2 * 3600000).toISOString(); return f.replace("yyyy", x.slice(0, 4)).replace("MM", x.slice(5, 7)).replace("dd", x.slice(8, 10)).replace("HH", x.slice(11, 13)).replace("mm", x.slice(14, 16)); };
  const ctx = {
    Date, // the stand-in sheet hands out Dates of this realm, so instanceof Date must hold inside the vm too
    console: { log() {} },
    Utilities: { formatDate: fmt, getUuid: () => crypto.randomUUID(), DigestAlgorithm: {}, newBlob: () => ({ getBytes: () => [] }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => null, getProperties: () => ({}), setProperty() {}, deleteProperty() {} }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    SpreadsheetApp: { getActiveSpreadsheet: () => ss, openById: () => ss },
    ContentService: { createTextOutput: (s) => ({ setMimeType: () => s }), MimeType: {} },
    HtmlService: {}, Session: {}, UrlFetchApp: {}, CacheService: { getScriptCache: () => ({ get: () => null, put() {} }) },
  };
  vm.createContext(ctx);
  for (const f of ["dashboard-api/Api.gs", "dashboard-api/Data.gs"]) vm.runInContext(readFileSync(join(root, f), "utf-8"), ctx, { filename: f });
  // run_ is what doPost calls once the request passed the four checks (those are api-test's part)
  const call = (op, a = {}) => { vm.runInContext("STATE_ROWS_ = null", ctx); return JSON.parse(JSON.stringify(ctx.run_(op, a, {}, { id: "d1" }, {}))); };
  const dump = (file) => {
    const out = { meta: { sheets: Object.keys(sheets).map((title, i) => ({ properties: { sheetId: i, title, index: i, gridProperties: { rowCount: 1000, columnCount: 26 } } })) }, tabs: {} };
    for (const [t, rows] of Object.entries(sheets)) out.tabs[t] = tab(rows.map((r) => r.map(fromCell)));
    writeFileSync(file, JSON.stringify(out));
  };
  return { call, dump };
}

// what the page sees after a save, from one getData answer
const find = (d, pred) => d.rows.filter(pred);
const byDesc = (d, s) => find(d, (r) => r[3] === s && !r[11]);
function checks(d, when) {
  const cat = byDesc(d, "בית קפה לדוגמה")[0];
  ok(`${when}: category of one transaction`, cat && cat[6] === "תחביבים", cat ? "is " + cat[6] : "row missing");
  ok(`${when}: its date and tag`, cat && cat[0] === "2026-12-08" && cat[10] === "חופשה", cat ? cat[0] + " " + cat[10] : "");
  const rule = byDesc(d, "סופר לדוגמה")[0];
  ok(`${when}: category with a merchant rule`, rule && rule[6] === "מכולת שכונתית", rule ? "is " + rule[6] : "row missing");
  ok(`${when}: the merchant rule is in the rules list`, d.ruleCats.includes("מכולת שכונתית"));
  const parts = find(d, (r) => r[11] && r[3] === "חנות כלבו לדוגמה").sort((a, b) => a[9].localeCompare(b[9]));
  ok(`${when}: split into two parts`, parts.length === 2 && parts[0][6] === "ביגוד והנעלה" && parts[0][4] === -200 && parts[1][6] === "מתנות" && parts[1][4] === -100,
    parts.map((p) => p[6] + " " + p[4]).join(", ") || "no parts");
  ok(`${when}: display name`, d.names.some((r) => r[0] === "STREAMING DEMO" && r[1] === "סטרים"));
  ok(`${when}: subscription approved`, d.subs.some((r) => r[0] === "STREAMING DEMO" && r[1] === "פעיל" && Number(r[2]) === 49.9));
  const man = find(d, (r) => r[3] === "מזומן לשוק");
  ok(`${when}: manual transaction, once`, man.length === 1 && man[0][4] === -60 && man[0][6] === "סופר ומכולת" && man[0][0] === "2026-12-09",
    man.length + " rows" + (man[0] ? ", " + man[0][0] + " " + man[0][4] + " " + man[0][6] : ""));
  const g = d.goals.filter((r) => r[0] === "קטגוריה" && r[1] === "מסעדות ובתי קפה");
  ok(`${when}: goal saved and changed (one row, the new amount and mode)`, g.length === 1 && Number(g[0][3]) === 450 && g[0][6] === "להורדה", JSON.stringify(g.map((r) => [r[3], r[6]])));
  ok(`${when}: deleted goal stays deleted`, !d.goals.some((r) => r[1] === "ביגוד והנעלה"));
  ok(`${when}: setting`, d.settings.alert_charge_min === 750 && d.settings.alert_on_double === false, JSON.stringify([d.settings.alert_charge_min, d.settings.alert_on_double]));
}

// ---------- 1. the first nightly build ----------
const s0 = join(dir, "s0.json"), s1 = join(dir, "s1.json"), s2 = join(dir, "s2.json"), s3 = join(dir, "s3.json");
writeFileSync(s0, JSON.stringify(sheet0));
const b1 = build(s0, s1);
ok("first nightly build", b1.ok, b1.out);
if (!b1.ok) { console.log(`\n${pass} passed, ${fail} failed`); process.exit(1); }

// ---------- 2. the saves, as the page sends them ----------
const A = api(JSON.parse(readFileSync(s1, "utf-8")));
let d = A.call("getData");
ok("the built rows reach the page", d.rows.length === cards.length + bank.length, `${d.rows.length} rows`);
const idOf = (s) => (byDesc(d, s)[0] || [])[9];
const store = idOf("חנות כלבו לדוגמה");
const saves = [
  ["saveTx", { id: idOf("בית קפה לדוגמה"), cat: "תחביבים", tags: "חופשה", desc: "בית קפה לדוגמה", rule: false, split: "" }],
  ["saveTx", { id: idOf("סופר לדוגמה"), cat: "מכולת שכונתית", tags: "", desc: "סופר לדוגמה", rule: true, split: "" }],
  ["saveTx", { id: store, cat: "", tags: "", desc: "חנות כלבו לדוגמה", rule: false, split: "ביגוד והנעלה:200;מתנות:100" }],
  ["saveName", { raw: "STREAMING DEMO", name: "סטרים" }],
  ["saveSub", { name: "STREAMING DEMO", status: "פעיל", amount: 49.9 }],
  ["addManual", { date: "2026-12-09", amount: -60, desc: "מזומן לשוק", cat: "סופר ומכולת", source: "מזומן", note: "" }],
  ["saveGoal", { type: "קטגוריה", name: "מסעדות ובתי קפה", month: "", amount: 500, note: "", mode: "" }],
  ["saveGoal", { type: "קטגוריה", name: "מסעדות ובתי קפה", month: "", amount: 450, note: "", mode: "להורדה" }],
  ["saveGoal", { type: "קטגוריה", name: "ביגוד והנעלה", month: "", amount: 250, note: "", mode: "" }],
  ["deleteGoal", { type: "קטגוריה", name: "ביגוד והנעלה" }],
  ["saveSettings", { changes: { alert_charge_min: 750, alert_on_double: false } }],
];
for (const [op, a] of saves) {
  let res, err = "";
  try { res = A.call(op, a); } catch (e) { err = e.api || e.message; }
  ok(`save ${op}${op === "saveTx" ? " (" + (a.split ? "split" : a.rule ? "rule" : "category") + ")" : op === "saveGoal" ? " " + a.amount : ""}`, !err && res != null, err);
}

// ---------- 3. after a refresh ----------
d = A.call("getData");
checks(d, "after refresh");

// ---------- 4. the next nightly build, then a refresh ----------
A.dump(s2);
const b2 = build(s2, s3);
ok("second nightly build on the saved sheet", b2.ok, b2.out);
if (b2.ok) {
  const B = api(JSON.parse(readFileSync(s3, "utf-8")));
  d = B.call("getData");
  checks(d, "after the nightly build");
  ok("after the nightly build: no row lost or doubled", d.rows.length === cards.length + bank.length + 1 + 1, `${d.rows.length} rows`); // + manual + the second split part
}

rmSync(dir, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
