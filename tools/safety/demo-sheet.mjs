// Fills a TEST sheet with the dashboard's "full" demo data set (dashboard/preview), for checks on a real phone.
// It refuses any sheet whose title is not exactly "hk-demo", so it can never write to a real sheet.
//   set MONEYMAN_PROFILE to a demo profile whose "root" holds secrets/sheets.json with the test sheet's id, then:
//   node tools/safety/demo-sheet.mjs
// Run setup-sheet.mjs (with the same MONEYMAN_PROFILE) first. Prints counts only.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { api, enc, SHEET_ID } from "../../lib/sheets.mjs";
import { profile } from "../../lib/profile.mjs";
import { writeState } from "../../lib/state.mjs";

const meta = await api("?fields=properties.title,sheets.properties.title");
if (meta.properties.title !== "hk-demo") { console.error(`DEMO_REFUSED: the sheet is not titled hk-demo`); process.exit(2); }
const have = new Set(meta.sheets.map((s) => s.properties.title));

// the demo data, exactly as the local preview builds it
const dir = new URL("../../dashboard/preview/", import.meta.url);
const w = { location: { search: "?data=full" }, console: { log() {}, warn() {} }, setTimeout };
w.window = w; vm.createContext(w);
for (const f of ["datasets.js", "mock.js"]) vm.runInContext(readFileSync(new URL(f, dir), "utf-8"), w);
const d = JSON.parse(JSON.stringify(w.__PREVIEW_MOCK__.getData()));

const HEAD = {
  "תנועות": ["תאריך", "חודש", "מקור", "תיאור", "סכום", "סוג", "קטגוריה", "קבועה", "הערה", "מזהה", "תגיות", "מזהה אב", "תאריך חיוב", "תשלום", "מזהה קנייה", "חיוב מתוכנן", "קבוצה"],
  "עדכניות": ["מקור", "אחרון", "ימים", "מצב", "עודכן", "פירוט"],
};
const tabs = {
  "תנועות": d.rows.map((r) => [...r, ...Array(17 - r.length).fill("")]),
  "עדכניות": d.fresh.map((f) => [f.source, f.last, f.days, f.status, f.ok, f.detail]),
  "יעדים": d.goals, "נכסים": d.assets, "ביטוחים": d.ins, "תובנות": d.insights, "שמות תצוגה": d.names, "מנויים": d.subs,
  "אחזקות": d.hold, "קרן כספית": d.fund, "הצעות אשראי": d.credit,
  "קטגוריות": d.ruleCats.map((c, i) => [`דמו ${i + 1}`, c]),
};
const add = Object.keys(tabs).filter((t) => !have.has(t));
if (add.length) await api(":batchUpdate", "POST", { requests: add.map((title) => ({ addSheet: { properties: { title } } })) });
for (const [t, rows] of Object.entries(tabs)) {
  const q = `'${t.replace(/'/g, "''")}'`;
  if (add.includes(t)) await api(`/values/${enc(`${q}!A1`)}?valueInputOption=RAW`, "PUT", { values: [HEAD[t] || ["דמו"]] });
  await api(`/values/${enc(`${q}!A2:Z`)}:clear`, "POST", {});
  if (rows.length) await api(`/values/${enc(`${q}!A2`)}?valueInputOption=RAW`, "PUT", { values: rows });
}
await writeState({ "profile.accounts": JSON.stringify(profile.accounts), "profile.me": JSON.stringify({ names: profile.ownNames, fixes: profile.nameFixes }) });
console.log(`demo-sheet ${SHEET_ID.slice(0, 6)}…: ${Object.entries(tabs).map(([t, r]) => `${t} ${r.length}`).join(", ")}; ${add.length} tab(s) added`);
