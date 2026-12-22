// One setup script for the Google Sheet: creates every tab the system needs, with its header row, formulas and cell formats.
// Safe to run again: a tab that already exists is never touched (not its content, not its format).
// It holds no personal values. Tabs that belong to a feature are created only when profile.json turns the feature on.
//
//   node setup-sheet.mjs                  create what is missing
//   node setup-sheet.mjs --seed <file>    also fill the tabs created now with starting rows from a JSON file:
//                                         { "<tab name>": [[row], [row]…], … }   (rows without the header; personal, so the file lives in secrets/)
// Prints one status line, no data.
// (Replaces seed-v2-tabs.mjs, seed-v4-tabs.mjs and setup-display.mjs.)
import { readFileSync } from "node:fs";
import { api, enc } from "./lib/sheets.mjs";
import { profile } from "./lib/profile.mjs";
import { STATE_TAB } from "./lib/state.mjs";
import { IMPORT_TAB, IMPORT_HEAD } from "./lib/import-csv.mjs";
import { PLANNED_TAB, PLANNED_HEAD } from "./lib/planned.mjs";
import { SETTINGS_TAB, SETTINGS_HEAD, settingsRows } from "./lib/settings-defaults.mjs";

// ---------- the formula tabs ("לוח": one row of this month's numbers; "קטגוריות החודש": this month's expenses by category) ----------
const T = "'תנועות'!";
const bank = `"עו""ש*"`; // every bank account: their source names start with עו"ש (a wildcard inside MINIFS / MAXIFS)
const prevStart = "EDATE(EOMONTH(TODAY(),-1)+1,-6)"; // first day, 6 months ago
const prevEnd = "EOMONTH(TODAY(),-1)";               // last day of last month
const firstOfMonth = "(EOMONTH(TODAY(),-1)+1)";
const exp6 = `-SUMPRODUCT((${T}F2:F="הוצאה")*(${T}A2:A>=${prevStart})*(${T}A2:A<=${prevEnd}),${T}E2:E)`;
// income average only over full months that the bank data covers
const incStart = `MAX(${prevStart},IF(DAY(MINIFS(${T}A2:A,${T}C2:C,${bank}))=1,MINIFS(${T}A2:A,${T}C2:C,${bank}),EOMONTH(MINIFS(${T}A2:A,${T}C2:C,${bank}),0)+1))`;
const boardRow = [
  `=TEXT(TODAY(),"yyyy-mm")`,
  `=SUMIFS(${T}E2:E,${T}B2:B,A2,${T}F2:F,"הכנסה")`,
  `=-SUMIFS(${T}E2:E,${T}B2:B,A2,${T}F2:F,"הוצאה")`,
  `=B2-C2`,
  `=ROUND(${exp6}/6,0)`,
  `=IF(G2<=0,"",ROUND(SUMPRODUCT((${T}F2:F="הכנסה")*(${T}A2:A>=${incStart})*(${T}A2:A<=${prevEnd}),${T}E2:E)/G2,0))`,
  `=MAX(0,DATEDIF(${incStart},${firstOfMonth},"m"))`,
  `=C2`,
  `=ROUND(-SUMPRODUCT((${T}F2:F="הוצאה")*(${T}A2:A>=${prevStart})*(${T}A2:A<=${prevEnd})*(DAY(${T}A2:A)<=DAY(TODAY())),${T}E2:E)/6,0)`,
  `=-SUMIFS(${T}E2:E,${T}B2:B,A2,${T}F2:F,"הוצאה",${T}H2:H,"כן")`,
  `=C2-J2`,
  `=MAXIFS(${T}A2:A,${T}C2:C,${bank})`,
  `='עדכניות'!E2`,
  `=IF(L2<TODAY()-3,"ההכנסות החודש חלקיות: העו""ש עודכן עד "&TEXT(L2,"dd/mm"),"")`,
];
const catFormula = `=QUERY(${T}A2:J,"select G, -1*sum(E) where B = '"&TEXT(TODAY(),"yyyy-mm")&"' and F = 'הוצאה' group by G order by -1*sum(E) desc label G 'קטגוריה', -1*sum(E) 'הוצאה'",0)`;

// ---------- the tabs ----------
// head: the header row. text / date / num: 0-based columns to format (text keeps a month like 2027-01 from turning into a date).
// rows: formula rows under the header (entered as formulas). ltr: moneyman's own tab is left-to-right. when: only with this feature.
const F = profile.features;
const TABS = [
  { name: "_moneyman", ltr: true, head: ["date", "amount", "description", "memo", "category", "account", "hash", "comment", "scraped at", "scraped by", "identifier", "chargedCurrency"] },
  { name: "בנק", head: ["תאריך", "סכום", "תיאור", "סוג", "קטגוריה", "יתרה", "חודש", "חשבון"], text: [6, 7], num: [1, 5] },
  { name: "קטגוריות", head: ["בית עסק", "קטגוריה"] },
  { name: "תנועות", head: ["תאריך", "חודש", "מקור", "תיאור", "סכום", "סוג", "קטגוריה", "קבועה", "הערה", "מזהה", "תגיות", "פוצל מתוך", "תאריך חיוב", "תשלום", "מזהה קנייה", "חיוב מתוכנן", "קבוצה"], text: [1, 12, 13], date: [0], num: [4] },
  { name: "עדכניות", head: ["מקור", "תנועה אחרונה", "ימים מאז", "סטטוס", "עודכן בהצלחה לאחרונה", "פירוט"] },
  { name: "לוח", head: ["חודש", "הכנסות", "הוצאות", "נטו", "ממוצע הוצאות (6 חודשים)", "ממוצע הכנסות", "חודשים בממוצע ההכנסות", "הוצאות עד היום", "בחודש ממוצע עד היום", "קבועות", "משתנות", "עו\"ש עד", "כרטיסים עודכנו", "הערה"],
    rows: [boardRow], num: [1, 2, 3, 4, 5, 7, 8, 9, 10], date: [11] },
  { name: "קטגוריות החודש", rows: [[catFormula]], rowsAt: "A1", num: [1] },
  { name: "יעדים", head: ["סוג", "שם", "חודש", "סכום", "הערה", "יעד נלמד", "מצב", "עודכן"], text: [2] },
  { name: "נכסים", head: ["תאריך", "מוצר", "קבוצה", "חברה", "שווי", "נספר בשווי הנקי", "דמי ניהול", "תשואה מתחילת השנה", "הערה"], text: [0] },
  { name: "ביטוחים", head: ["כיסוי", "חברה", "קטגוריה", "סכום כיסוי", "עלות חודשית", "התחלה", "סיום", "סטטוס", "הערה"], text: [5, 6] },
  { name: "תובנות", head: ["תאריך דוח", "סוג", "כותרת", "פירוט", "מזהה תנועה", "תשובה שלך"], text: [0] },
  { name: "עקיפות", head: ["מזהה תנועה", "קטגוריה", "תגיות", "עודכן", "תיאור (לזיהוי)", "פיצול"], text: [0, 3] },
  // the history import (import-history.mjs rebuilds it; build-tnuot.mjs reads it). Dates and months stay text, as the import writes them
  { name: IMPORT_TAB, head: IMPORT_HEAD, text: [0, 1, 2, 10, 12, 16], num: [5, 14] },
  // package 4 (household): her planned charges, and what the nightly detection found (build-tnuot.mjs keeps it). Dates stay text
  { name: PLANNED_TAB, when: F.household, head: PLANNED_HEAD, text: [11, 13, 14, 17], num: [4] },
  { name: "תנועות ידניות", head: ["תאריך", "סכום", "תיאור", "קטגוריה", "מקור", "הערה", "מזהה"], text: [0] },
  { name: "שמות תצוגה", head: ["תיאור מקורי", "שם תצוגה"] },
  { name: "מנויים", head: ["בית עסק", "סטטוס", "סכום חודשי", "עודכן"] },
  { name: "אחזקות", when: F.holdings, head: ["תאריך", "נייר", "מספר נייר", "כמות", "שער אחרון", "שווי ₪", "שווי במטבע", "שינוי יומי %", "שער עלות", "שינוי מעלות %", "רווח מעלות ₪", "נתח מהתיק %", "מוקפא"] },
  { name: "קרן כספית", when: !!F.moneyMarketFund, head: ["סוג", "מפתח", "ערך", "תשואה %"] },
  { name: "הצעות אשראי", when: F.creditOffers, head: ["נבדק", "כרטיס", "מנפיק", "מה מציע", "עלות", "התאמה להוצאות שלך", "חיסכון משוער בשנה", "תנאים והסתייגויות", "מקור"] },
  // the settings of the alerts (the Telegram page's settings sheet changes them), with the defaults alerts.mjs uses when a value is missing
  { name: SETTINGS_TAB, head: SETTINGS_HEAD, rows: settingsRows() },
  { name: STATE_TAB, hidden: true, head: ["מפתח", "ערך", "עודכן"] },
].filter((t) => t.when !== false);

const seedArg = process.argv.indexOf("--seed");
const seed = seedArg > 0 ? JSON.parse(readFileSync(process.argv[seedArg + 1], "utf-8")) : {};

const meta = await api("?fields=sheets.properties");
const have = new Set(meta.sheets.map((s) => s.properties.title));
const todo = TABS.filter((t) => !have.has(t.name));
let seeded = 0;
if (todo.length) {
  const res = await api(":batchUpdate", "POST", { requests: todo.map((t) => ({ addSheet: { properties: { title: t.name, rightToLeft: !t.ltr, hidden: !!t.hidden,
    gridProperties: { rowCount: t.rows && !t.head ? 60 : 1000, columnCount: Math.max(t.head?.length ?? 2, 2), frozenRowCount: 1 } } } })) });
  const id = Object.fromEntries(res.replies.map((r) => [r.addSheet.properties.title, r.addSheet.properties.sheetId]));

  // formats first, so the values land in cells that already have them
  const fmt = [];
  const col = (sheetId, c, numberFormat) => fmt.push({ repeatCell: { range: { sheetId, startRowIndex: 1, startColumnIndex: c, endColumnIndex: c + 1 },
    cell: { userEnteredFormat: { numberFormat } }, fields: "userEnteredFormat.numberFormat" } });
  for (const t of todo) {
    for (const c of t.text ?? []) col(id[t.name], c, { type: "TEXT", pattern: "@" });
    for (const c of t.date ?? []) col(id[t.name], c, { type: "DATE", pattern: "dd/mm/yyyy" });
    for (const c of t.num ?? []) col(id[t.name], c, { type: "NUMBER", pattern: t.name === "תנועות" || t.name === "בנק" || t.name === IMPORT_TAB ? "#,##0.00" : "#,##0" });
    if (t.head) fmt.push({ repeatCell: { range: { sheetId: id[t.name], startRowIndex: 0, endRowIndex: 1 }, cell: { userEnteredFormat: { textFormat: { bold: true } } }, fields: "userEnteredFormat.textFormat.bold" } });
  }
  if (fmt.length) await api(":batchUpdate", "POST", { requests: fmt });

  for (const t of todo) {
    const q = (cell) => enc(`'${t.name}'!${cell}`);
    if (t.head) await api(`/values/${q("A1")}?valueInputOption=RAW`, "PUT", { values: [t.head] });
    if (t.rows) await api(`/values/${q(t.rowsAt ?? "A2")}?valueInputOption=USER_ENTERED`, "PUT", { values: t.rows });
    const extra = Array.isArray(seed[t.name]) ? seed[t.name] : [];
    if (extra.length && t.head && !t.rows) { await api(`/values/${q("A2")}?valueInputOption=RAW`, "PUT", { values: extra }); seeded += extra.length; }
  }
}
console.log(`SETUP_OK created=${todo.length} already_there=${TABS.length - todo.length} seeded_rows=${seeded}` + (todo.length ? ` [${todo.map((t) => t.name).join(", ")}]` : ""));
