// Backup of the whole Google Sheet to a local JSON file, through the service account (lib/sheets.mjs).
// Run: node tools/safety/backup-sheet.mjs
// Writes secrets/backups/sheet-YYYY-MM-DD_HHMM.json (secrets/ is ignored by git) and prints ONE status line, no data.
// For every tab it keeps three views of the same cells:
//   values    - UNFORMATTED_VALUE + dates as FORMATTED_STRING (exactly what getValues() returns, so tnuot-compare can replay build-tnuot on it)
//   formulas  - FORMULA (formulas as written, plain values for the rest)
//   formatted - FORMATTED_VALUE (what the sheet shows)
// Read only: it never writes to the sheet.
import { mkdirSync, writeFileSync } from "node:fs";
import { api, enc, SHEET_ID } from "../../lib/sheets.mjs";

const OUT = new URL("../../secrets/backups/", import.meta.url);

const meta = await api("?fields=properties.title,sheets.properties");
const titles = meta.sheets.map((s) => s.properties.title);

async function batch(render) {
  const q = titles.map((t) => "ranges=" + enc(`'${t.replace(/'/g, "''")}'`)).join("&");
  const d = await api(`/values:batchGet?${q}&valueRenderOption=${render}&dateTimeRenderOption=FORMATTED_STRING&majorDimension=ROWS`);
  return d.valueRanges.map((v) => v.values ?? []);
}

const [values, formulas, formatted] = [await batch("UNFORMATTED_VALUE"), await batch("FORMULA"), await batch("FORMATTED_VALUE")];
const tabs = {};
let cells = 0, formulaCells = 0;
titles.forEach((t, i) => {
  tabs[t] = { values: values[i], formulas: formulas[i], formatted: formatted[i] };
  for (const r of values[i]) cells += r.length;
  for (const r of formulas[i]) for (const c of r) if (typeof c === "string" && c.startsWith("=")) formulaCells++;
});

const now = new Date().toLocaleString("sv-SE", { timeZone: "Asia/Jerusalem" }).slice(0, 16).replace(" ", "_").replace(":", "");
const file = new URL(`sheet-${now}.json`, OUT);
mkdirSync(OUT, { recursive: true });
writeFileSync(file, JSON.stringify({ sheetId: SHEET_ID, takenAt: new Date().toISOString(), meta, tabs }));
console.log(`backup ok: ${titles.length} tabs, ${cells} cells, ${formulaCells} formulas -> secrets/backups/sheet-${now}.json`);
