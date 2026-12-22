// v6: credit-card offers, checked once a month.
//   node credit-offers.mjs --profile   -> prints his card spending profile (6 full months, aggregates only)
//   node credit-offers.mjs             -> writes data/credit-offers.json to the tab "הצעות אשראי" (replaces it)
// General information for comparison, not a recommendation. Prints one status line.
import { readFileSync } from "node:fs";
import { api, enc, getValues } from "./lib/sheets.mjs";
import { isBank } from "./lib/profile.mjs";
const TAB = "הצעות אשראי";
const HEAD = ["נבדק", "כרטיס", "מנפיק", "מה מציע", "עלות", "התאמה להוצאות שלך", "חיסכון משוער בשנה", "תנאים והסתייגויות", "מקור"];

if (process.argv.includes("--profile")) {
  const v = await getValues("תנועות!A2:L");
  const now = new Date(), ms = [];
  for (let k = 6; k >= 1; k--) { const d = new Date(now.getFullYear(), now.getMonth() - k, 1); ms.push(d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0")); }
  const cat = {}, src = {}; let tot = 0, latin = 0;
  for (const r of v) {
    if (!ms.includes(r[1]) || r[5] !== "הוצאה") continue;
    const a = -Number(r[4]); tot += a; cat[r[6]] = (cat[r[6]] || 0) + a; src[r[2]] = (src[r[2]] || 0) + a;
    if (/[A-Za-z]{3,}/.test(String(r[3])) && !isBank(r[2])) latin += a;
  }
  const m = (x) => Math.round(x / 6);
  console.log(JSON.stringify({ months: ms, avgSpend: m(tot), cardsBySource: Object.fromEntries(Object.entries(src).map(([k, x]) => [k, m(x)])),
    approxOnlineOrForeign: m(latin), topCategories: Object.entries(cat).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k, x]) => [k, m(x)]) }));
  process.exit(0);
}

const offers = JSON.parse(readFileSync(new URL("./data/credit-offers.json", import.meta.url), "utf8"));
const rows = offers.map((o) => HEAD.map((h) => o[h] ?? ""));
const meta = await api("?fields=sheets.properties(title)");
if (!meta.sheets.some((s) => s.properties.title === TAB))
  await api(":batchUpdate", "POST", { requests: [{ addSheet: { properties: { title: TAB, rightToLeft: true, gridProperties: { frozenRowCount: 1 } } } }] });
await api(`/values/${enc(`'${TAB}'!A1:I200`)}:clear`, "POST", {});
await api(`/values/${enc(`'${TAB}'!A1`)}?valueInputOption=RAW`, "PUT", { values: [HEAD, ...rows] });
console.log(`CREDIT_OFFERS_OK rows=${rows.length}`);
