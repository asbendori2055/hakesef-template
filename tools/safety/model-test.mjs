// Acceptance test of data model v2, on invented data only: builds a small fake sheet for a user with two bank accounts and
// cards that are billed once a month, runs build-tnuot.mjs on it offline (fake-sheets), and checks the rows it built.
//   node tools/safety/model-test.mjs        prints one line per check; exit code 1 if any failed
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "mm-model-"));
const OZ = 'עו"ש One Zero', OT = 'עו"ש בנק נוסף';

const profile = {
  displayName: "דמו", root: dir,
  accounts: [
    { id: "oz", kind: "bank", source: OZ, institution: "oneZero" },
    { id: "bank2", kind: "bank", source: OT, institution: "otherBank" },
    { id: "isra-oz", kind: "card", company: "isracard", source: "ישראכרט", last4: "1111", billing: "monthly", billingDay: 10, paidFrom: "oz" },
    { id: "isra-bank2", kind: "card", company: "isracard", source: "ישראכרט בנק נוסף", last4: "3333", billing: "monthly", billingDay: 15, paidFrom: "bank2" },
    { id: "max", kind: "card", company: "max", source: "מקס", last4: "2222", billing: "monthly", billingDay: 2, closingDay: 25, paidFrom: "bank2" },
    { id: "debit", kind: "card", company: "visaCal", source: "כאל", last4: "4444", billing: "immediate", paidFrom: "oz" },
  ],
  features: {}, privateCategories: [],
};
let n = 0;
// _moneyman: date, amount, description, memo, category, account, hash, comment, scraped at, scraped by, identifier, chargedCurrency
const card = (date, amt, desc, memo, co, acct) => [date, amt, desc, memo, "", acct, `2026_${co}_${acct}_${++n}`, "", "", "", `t${n}`, "ILS"];
const cards = [
  card("05/10/2026", -400.02, "חנות רהיטים לדוגמה", "תשלום 1 מתוך 3", "isracard", 1111),
  card("05/11/2026", -400, "חנות רהיטים לדוגמה", "תשלום 2 מתוך 3", "isracard", 1111),
  card("05/12/2026", -400, "חנות רהיטים לדוגמה", "תשלום 3 מתוך 3", "isracard", 1111),
  card("07/12/2026", -90, "מוצרי חשמל לדוגמה", "תשלום 7 מתוך 12", "max", 2222), // a purchase that began before the first pull
  card("03/12/2026", -150, "סופר לדוגמה", "", "isracard", 1111),   // before the 10th -> charged on the 10th
  card("10/12/2026", -60, "קפה לדוגמה", "", "isracard", 1111),     // on the billing day itself -> next month
  card("20/12/2026", -200, "דלק לדוגמה", "", "max", 2222),         // closes on the 25th -> charged 2 January
  card("27/12/2026", -80, "פארם לדוגמה", "", "max", 2222),         // after the 25th -> closes 25 January -> charged 2 February
  card("31/01/2027", -70, "חניון לדוגמה", "", "isracard", 3333),   // the other Isracard: its own name, charged 15 February
  card("12/12/2026", -45, "מכולת לדוגמה", "", "visaCal", 4444),    // charged at once: billing date = purchase date
  card("14/12/2026", -30, "לא ידוע לדוגמה", "", "amex", 9999),     // a card the profile does not know
  card("08/12/2026", -50, "שני תשלומים לדוגמה", "תשלום 1 מתוך 2", "visaCal", 4444), // two payments of one purchase on one day, same amount: not a double charge
  card("08/12/2026", -50, "שני תשלומים לדוגמה", "תשלום 2 מתוך 2", "visaCal", 4444),
  card("09/12/2026", -20, "חיוב כפול לדוגמה", "", "visaCal", 4444),              // a real double charge
  card("09/12/2026", -20, "חיוב כפול לדוגמה", "", "visaCal", 4444),
];
// בנק: date, amount, description, type, category, balance, month, account
const bank = [
  ["01/12/2026", 13000, "משכורת לדוגמה", "הכנסה", "משכורת", 20000, "2026-12", "oz"],
  ["02/12/2026", -5200, "שכר דירה לדוגמה", "הוצאה", "שכירות", 14800, "2026-12", "oz"],
  ["12/12/2026", -1000, "העברה לבנק נוסף", "הוצאה", "העברות לאחרים", 13800, "2026-12", "oz"],
  ["13/12/2026", 1000, "העברה מ-One Zero", "הכנסה", "העברות מאחרים", 3000, "2026-12", "bank2"],
  ["14/12/2026", -1000, "שיק לדוגמה", "הוצאה", "לא מסווג", 2000, "2026-12", "bank2"],   // same amount, but out of the same account that received: not a pair
  ["01/11/2026", 1000, "העברה מחבר לדוגמה", "הכנסה", "העברות מאחרים", 8000, "2026-11", "oz"], // same amount, far away in time: not a pair
  ["15/12/2026", -9.9, "עמלה לדוגמה", "הוצאה", "עמלות בנק", 100, "2026-12", "oz"],
  ["15/12/2026", -9.9, "עמלה לדוגמה", "הוצאה", "עמלות בנק", 100, "2026-12", "bank2"],    // the same row in the other bank: must stay a second row
  ["16/12/2026", -20, "עמלה ישנה לדוגמה", "הוצאה", "עמלות בנק", 80, "2026-12"],          // no account: the first bank
  ["10/12/2026", -150, "חיוב מ-ישראכרט", "כרטיס", "כבר בגיליון מהכרטיס", 13650, "2026-12", "oz"],
];
const tab = (rows) => ({ values: rows, formulas: rows, formatted: rows });
const names = ["_moneyman", "בנק", "קטגוריות", "תנועות", "עדכניות", "עקיפות", "יעדים", "נכסים"];
const sheet = {
  meta: { sheets: names.map((title, i) => ({ properties: { sheetId: i, title, index: i, gridProperties: { rowCount: 1000, columnCount: 26 } } })) },
  tabs: { _moneyman: tab([["date"], ...cards]), "בנק": tab([["תאריך"], ...bank]), "קטגוריות": tab([["בית עסק", "קטגוריה"], ["סופר לדוגמה", "סופר ומכולת"]]), "תנועות": tab([]), "עדכניות": tab([]), "יעדים": tab([]), "נכסים": tab([]),
    // he set the category of the first furniture payment in the dashboard (the id of card row 1)
    "עקיפות": tab([["מזהה", "קטגוריה"], ["isracard-1111-t1", "ריהוט"]]) },
};
writeFileSync(join(dir, "profile.json"), JSON.stringify(profile));
writeFileSync(join(dir, "sheet.json"), JSON.stringify(sheet));

const run = spawnSync(process.execPath, ["--import", new URL("./fake-sheets-hook.mjs", import.meta.url).href, join(root, "build-tnuot.mjs"), "--scrape-ok=1"], {
  cwd: root, encoding: "utf-8",
  env: { ...process.env, MONEYMAN_PROFILE: join(dir, "profile.json"), SAFETY_BACKUP: join(dir, "sheet.json"), SAFETY_OUT: join(dir, "out.json"), SAFETY_PERSIST: join(dir, "after.json"), HTTPS_PROXY: "http://127.0.0.1:9" },
});
// second run, the alerts: on the sheet the build left, with a state that has seen everything except the three furniture payments and the two pairs of 8-9 December
let alerts = [], state = [];
try {
  const after = JSON.parse(readFileSync(join(dir, "after.json"), "utf-8")), built = after.tabs["תנועות"].values;
  state = after.tabs["_מצב"]?.values ?? [];
  const fresh = new Set(["חנות רהיטים לדוגמה", "שני תשלומים לדוגמה", "חיוב כפול לדוגמה"]);
  const seenIds = built.slice(1).filter((r) => !fresh.has(r[3])).map((r) => r[9]);
  const rowsState = [...state, ["alerts.seen", JSON.stringify(seenIds), ""], ["alerts.sent", "{}", ""]];
  after.tabs["_מצב"] = tab(rowsState);
  writeFileSync(join(dir, "after.json"), JSON.stringify(after));
  const a = spawnSync(process.execPath, ["--import", new URL("./fake-sheets-hook.mjs", import.meta.url).href, join(root, "alerts.mjs"), "--dry-run"], {
    cwd: root, encoding: "utf-8", env: { ...process.env, MONEYMAN_PROFILE: join(dir, "profile.json"), SAFETY_BACKUP: join(dir, "after.json"), HTTPS_PROXY: "http://127.0.0.1:9" } });
  alerts = String(a.stdout).split("\n").filter((l) => /^ALERT /.test(l));
  if (a.status !== 0) alerts = [`alerts run failed: ${String(a.stderr).split("\n").find((l) => /Error/.test(l)) ?? a.status}`];
} catch (e) { alerts = [`alerts run failed: ${e.message}`]; }
let rows = [];
try { rows = JSON.parse(readFileSync(join(dir, "out.json"), "utf-8"))["תנועות"]; } catch {}
rmSync(dir, { recursive: true, force: true });
if (run.status !== 0 || !rows.length) { console.log(`FAIL build did not run (exit ${run.status}) ${String(run.stderr).split("\n").find((l) => /Error/.test(l)) ?? ""}`); process.exit(1); }

// ---------- checks ----------
const H = rows[0], col = (name) => H.indexOf(name), R = rows.slice(1).map((r) => Object.fromEntries(H.map((h, i) => [h, r[i] ?? ""])));
const by = (desc) => R.filter((r) => r["תיאור"] === desc);
let failed = 0;
const check = (name, ok, got) => { if (!ok) failed++; console.log(`${ok ? "pass" : "FAIL"}  ${name}${ok ? "" : `  (got: ${JSON.stringify(got)})`}`); };

check("17 columns, the first 12 as before", H.length === 17 && col("פוצל מתוך") === 11 && col("תאריך חיוב") === 12 && col("תשלום") === 13 && col("מזהה קנייה") === 14, H);
const inst = by("חנות רהיטים לדוגמה");
check("a purchase in 3 installments: 3 rows in 3 months", inst.length === 3 && new Set(inst.map((r) => r["חודש"])).size === 3, inst.map((r) => r["חודש"]));
check("…one purchase id for all three", new Set(inst.map((r) => r["מזהה קנייה"])).size === 1 && inst[0]["מזהה קנייה"].startsWith("buy-"), inst.map((r) => r["מזהה קנייה"]));
check("…numbered 1/3, 2/3, 3/3", inst.map((r) => r["תשלום"]).sort().join() === "1/3,2/3,3/3", inst.map((r) => r["תשלום"]));
const left = (r) => { const [k, of] = r["תשלום"].split("/").map(Number); return (of - k) * 400; };
check("…what is left to pay after each month: 800, 400, 0", inst.sort((a, b) => (a["חודש"] < b["חודש"] ? -1 : 1)).map(left).join() === "800,400,0", inst.map(left));
const mid = by("מוצרי חשמל לדוגמה")[0];
check("a purchase seen from the middle (7 of 12) has its own id", mid?.["תשלום"] === "7/12" && mid["מזהה קנייה"] && mid["מזהה קנייה"] !== inst[0]["מזהה קנייה"], mid);
check("a row that is not an installment has no installment and no purchase id", by("סופר לדוגמה")[0]["תשלום"] === "" && by("סופר לדוגמה")[0]["מזהה קנייה"] === "", by("סופר לדוגמה")[0]);
const bill = (desc) => by(desc)[0]?.["תאריך חיוב"];
check("monthly card, bought before the billing day: charged on it (10/12)", bill("סופר לדוגמה") === "2026-12-10", bill("סופר לדוגמה"));
check("…bought on the billing day: charged next month (10/01)", bill("קפה לדוגמה") === "2027-01-10", bill("קפה לדוגמה"));
check("card with a closing day, bought before it: charged 02/01", bill("דלק לדוגמה") === "2027-01-02", bill("דלק לדוגמה"));
check("…bought after the closing day: charged 02/02", bill("פארם לדוגמה") === "2027-02-02", bill("פארם לדוגמה"));
check("card billed at once: billing date = purchase date", bill("מכולת לדוגמה") === "2026-12-12", bill("מכולת לדוגמה"));
check("a card the profile does not know: billing date = purchase date", bill("לא ידוע לדוגמה") === "2026-12-14", bill("לא ידוע לדוגמה"));
check("bank rows: billing date = their own date", bill("משכורת לדוגמה") === "2026-12-01", bill("משכורת לדוגמה"));
check("two cards of one company carry their own names", by("חניון לדוגמה")[0]["מקור"] === "ישראכרט בנק נוסף" && by("סופר לדוגמה")[0]["מקור"] === "ישראכרט" && bill("חניון לדוגמה") === "2027-02-15", [by("חניון לדוגמה")[0]["מקור"], bill("חניון לדוגמה")]);
check("each bank account has its own source name", by("משכורת לדוגמה")[0]["מקור"] === OZ && by("העברה מ-One Zero")[0]["מקור"] === OT, [by("משכורת לדוגמה")[0]["מקור"], by("העברה מ-One Zero")[0]["מקור"]]);
check("a bank row with no account belongs to the first bank", by("עמלה ישנה לדוגמה")[0]["מקור"] === OZ, by("עמלה ישנה לדוגמה")[0]["מקור"]);
check("the same row in two banks stays two rows", by("עמלה לדוגמה").length === 2 && new Set(by("עמלה לדוגמה").map((r) => r["מזהה"])).size === 2, by("עמלה לדוגמה").length);
const tr = [...by("העברה לבנק נוסף"), ...by("העברה מ-One Zero")];
check("a 1,000 ₪ transfer between his two banks: two internal rows", tr.length === 2 && tr.every((r) => r["סוג"] === "פנימי" && r["קטגוריה"] === "בין החשבונות שלי"), tr.map((r) => r["סוג"]));
const sum = (type) => Math.round(R.filter((r) => r["סוג"] === type).reduce((s, r) => s + Number(r["סכום"]), 0) * 100) / 100;
check("…no effect on income (13,000 + 1,000 from a friend)", sum("הכנסה") === 14000, sum("הכנסה"));
check("…and none on expenses", sum("הוצאה") === -(5200 + 1000 + 9.9 + 9.9 + 20 + 400.02 + 400 + 400 + 90 + 150 + 60 + 200 + 80 + 70 + 45 + 30 + 50 + 50 + 20 + 20), sum("הוצאה"));
check("same amount but not a transfer (same account / far in time) stays counted", by("שיק לדוגמה")[0]["סוג"] === "הוצאה" && by("העברה מחבר לדוגמה")[0]["סוג"] === "הכנסה", [by("שיק לדוגמה")[0]["סוג"], by("העברה מחבר לדוגמה")[0]["סוג"]]);
check("a card's monthly bank debit stays 'כרטיס'", by("חיוב מ-ישראכרט")[0]["סוג"] === "כרטיס", by("חיוב מ-ישראכרט")[0]["סוג"]);
// ---------- package 3: the rules around installments ----------
check("the category set on the first payment holds for all three", inst.every((r) => r["קטגוריה"] === "ריהוט"), inst.map((r) => r["קטגוריה"]));
check("a purchase in installments is not marked as a fixed charge", inst.every((r) => r["קבועה"] === "לא"), inst.map((r) => r["קבועה"]));
const acc = (() => { try { return JSON.parse(state.find((r) => r[0] === "profile.accounts")?.[1] ?? "null"); } catch { return null; } })();
check("the accounts are left in the sheet for the dashboard, with each card's billing", Array.isArray(acc) && acc.length === 6 && acc.some((a) => a.kind === "card" && a.billing === "monthly" && a.billingDay === 10 && a.paidFrom === "oz"), acc?.length);
check("…and nothing but names and billing goes there", !!acc && acc.every((a) => Object.keys(a).every((k) => ["id", "kind", "source", "company", "last4", "billing", "billingDay", "closingDay", "paidFrom"].includes(k))), acc);
const about = (w) => alerts.filter((l) => l.includes(w));
check("three new payments of one purchase: one 'new merchant' alert, not three", about("חנות רהיטים לדוגמה").length === 1, alerts.length);
check("two equal payments of one purchase on one day: no double-charge alert", about("שני תשלומים לדוגמה").length === 0, about("שני תשלומים לדוגמה").length);
check("a real double charge is still reported", about("חיוב כפול לדוגמה").some((l) => l.includes("כפול")), alerts);
console.log(failed ? `\n${failed} check(s) FAILED` : "\nall checks passed");
process.exit(failed ? 1 : 0);
