// Monthly: reads the public Funder page of the money-market fund (its number is in profile.json: features.moneyMarketFund.number) and writes
// fees, returns and month-end prices to the "קרן כספית" tab. Skips if it already ran this month (unless --force).
// Usage: node fund-mor.mjs [--force]      Prints one status line.
import { api, getValues, enc } from "./lib/sheets.mjs";
import { profile } from "./lib/profile.mjs";
const FUND = Number(profile.features.moneyMarketFund?.number) || 0;
if (!FUND) { console.log("FUND_OK skipped=not_in_profile"); process.exit(0); }
const TAB = "קרן כספית", force = process.argv.includes("--force");
const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" });
const meta = await api("?fields=sheets.properties(title)");
if (!meta.sheets.some((s) => s.properties.title === TAB))
  await api(":batchUpdate", "POST", { requests: [{ addSheet: { properties: { title: TAB, rightToLeft: true, gridProperties: { frozenRowCount: 1 } } } }] });
const cur = await getValues(`'${TAB}'!A1:D`);
const last = (cur.find((r) => r[0] === "פרט" && r[1] === "עודכן") || [])[2] || "";
if (!force && String(last).slice(0, 7) === today.slice(0, 7)) { console.log(`FUND_OK skipped=already_this_month`); process.exit(0); }
const res = await fetch(`https://www.funder.co.il/fund/${FUND}`, { headers: { "User-Agent": "Mozilla/5.0", "Accept-Language": "he" } });
if (!res.ok) { console.log(`FUND_ERR http=${res.status}`); process.exit(1); }
const s = await res.text();
const grab = (name) => { const i = s.indexOf(`var ${name} = `); if (i < 0) return null; const from = i + name.length + 7; let depth = 0, j = from;
  for (; j < s.length; j++) { const c = s[j]; if (c === "{" || c === "[") depth++; else if (c === "}" || c === "]") { depth--; if (!depth) break; } else if (c === '"') { j++; while (s[j] !== '"') { if (s[j] === "\\") j++; j++; } } }
  return JSON.parse(s.slice(from, j + 1)); };
const d = grab("fundData")?.x?.[0], g = grab("fundGraphData")?.x || [];
if (!d || d.fundNum !== FUND) { console.log("FUND_ERR parse"); process.exit(1); }
// month-end price = last price of each month; monthly return = change from the previous month-end
const ends = {}; for (const p of g) ends[p.c.slice(0, 7)] = p.p;
const months = Object.keys(ends).sort(), monthRows = [];
for (let i = 1; i < months.length; i++) monthRows.push(["חודש", months[i], ends[months[i]], +((ends[months[i]] / ends[months[i - 1]] - 1) * 100).toFixed(3)]);
const lastPx = g.at(-1) || {};
const info = [
  ["שם", d.fundName], ["מספר קרן", FUND], ["סיווג", d.kotertMishnitStr || d.kotertRashitStr || ""], ["דמי ניהול %", d.nihol], ["דמי הוספה %", d.hosafa], ["דמי נאמנות %", d.nemanut],
  ["מתחילת החודש %", d.monthBegin], ["מתחילת השנה %", d.yearBegin], ["12 חודשים %", d["1year"]], ["24 חודשים %", d["2year"]], ["מח\"מ (שנים)", d.bondsAvgLife],
  ["מחיר", d.sellPrice], ["נכון ל", String(d.lastUpdate || lastPx.c || "").slice(0, 10)], ["גודל הקרן (מיליון ₪)", d.rSize], ["מקור", `funder.co.il/fund/${FUND}`], ["עודכן", today],
].map(([k, v]) => ["פרט", k, v ?? "", ""]);
// daily prices too (for the dashboard's estimate of today's value from the last manual snapshot)
const daily = g.map((p) => ["מחיר", p.c, p.p, ""]);
await api(`/values/${enc(`'${TAB}'!A1:D`)}:clear`, "POST", {});
await api(`/values/${enc(`'${TAB}'!A1`)}?valueInputOption=RAW`, "PUT", { values: [["סוג", "מפתח", "ערך", "תשואה %"], ...info, ...monthRows.reverse(), ...daily] });
console.log(`FUND_OK months=${monthRows.length} prices=${daily.length}`);
