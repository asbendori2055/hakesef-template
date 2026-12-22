// History import from the cash-flow app's CSV export into the raw tab "ייבוא" (spec: "מפרט ייבוא CSV.md").
// build-tnuot.mjs reads that tab on every build and decides which of its rows enter "תנועות" (the overlap rule, lib/import-merge.mjs).
//
//   node import-history.mjs --file <csv> --map <import-map.json>            dry run (the default): counts only, nothing written
//   node import-history.mjs --file <csv> --map <import-map.json> --write    rebuild the "ייבוא" tab, only when nothing blocks
//     --skip-malformed   malformed records are left out instead of blocking the write
//     --allow-unmapped   a category with no mapping is written as "לא מסווג" instead of blocking the write
//
// Prints counts, months, source names and category names only: never an amount, a merchant name, a note or a record's content.
// Exit code: 0 = ready (or written), 2 = blocked, 1 = error (file, header, mapping, sheet).
// The sheet is read only when the mapping file has no "live_start_override" (the first live date of every source, from "תנועות"),
// and written only with --write.
import { readFileSync } from "node:fs";
import { analyze, finish, ImportError, IMPORT_TAB, IMPORT_HEAD, daysBetween } from "./lib/import-csv.mjs";

const argv = process.argv.slice(2);
const arg = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
const write = argv.includes("--write");
const opts = { skipMalformed: argv.includes("--skip-malformed"), allowUnmapped: argv.includes("--allow-unmapped") };
const fail = (code) => { console.log(`IMPORT_ERR ${code}`); process.exit(1); };

const file = arg("--file"), mapFile = arg("--map");
if (!file || !mapFile) fail("usage");
let text, map;
try { text = readFileSync(file, "utf-8"); } catch { fail("file"); }
try { map = JSON.parse(readFileSync(mapFile, "utf-8")); } catch { fail("map"); }

let sheets = null;
const loadSheets = async () => (sheets ??= await import("./lib/sheets.mjs"));

// ---------- the first live date of every source ----------
// From "תנועות" as build-tnuot.mjs last wrote it: the live rows only (not rows of this import, not manual rows).
let live = {}, liveRows = null;
const override = map && typeof map.live_start_override === "object" && map.live_start_override !== null;
if (override) live = { ...map.live_start_override };
else {
  try {
    const { getValues } = await loadSheets();
    const tn = await getValues("'תנועות'!A2:J").catch(() => []);
    const iso = (v) => (typeof v === "number" ? new Date(Math.round((v - 25569) * 86400000)).toISOString().slice(0, 10)
      : /^(\d{2})\/(\d{2})\/(\d{4})$/.test(String(v)) ? String(v).replace(/^(\d{2})\/(\d{2})\/(\d{4})$/, "$3-$2-$1") : null);
    liveRows = tn.map((r) => ({ iso: iso(r[0]), source: String(r[2] ?? ""), amount: Number(r[4]), id: String(r[9] ?? ""), note: String(r[8] ?? "") }))
      .filter((x) => x.iso && x.source && !x.id.startsWith("imp-") && !x.id.startsWith("manual-") && !x.note.startsWith("נוסף ידנית"));
    for (const x of liveRows) if (!live[x.source] || x.iso < live[x.source]) live[x.source] = x.iso;
  } catch { fail("sheet"); }
}

let result;
try { result = analyze(text, map, live, opts); }
catch (e) { if (e instanceof ImportError) fail(e.code); throw e; }
const lines = [...result.lines];

// ---------- against the real sheet only: did the rows the overlap drops reach the live data? (8.2) ----------
if (liveRows) {
  const knownSources = new Set(liveRows.map((x) => x.source));
  for (const s of result.srcLines) {
    if (!s.live) continue;
    const dropped = result.rows.filter((r) => r.target === s.target && r.overlap);
    const pool = liveRows.filter((x) => x.source === s.target).map((x) => ({ ...x, c: Math.round(x.amount * 100) }));
    const used = new Set();
    let found = 0;
    for (const r of dropped) {
      const c = Math.round(Number(r.amount) * 100);
      const hit = pool.find((x) => !used.has(x) && x.c === c && Math.abs(daysBetween(x.iso, r.date.iso)) <= 3);
      if (hit) { used.add(hit); found++; }
    }
    lines.push(`OVERLAP_CHECK "${s.target}" dropped=${dropped.length} found_in_live=${found}`);
  }
  // a target with no live rows is fine for a closed card; it must then be marked historical in the mapping file
  for (const s of map.sources) if (s.target && !s.skip && !s.historical && !knownSources.has(s.target)) lines.push(`TARGET_NOT_LIVE "${s.target}"`);
}
lines.push(...finish(result));
console.log(lines.join("\n"));
if (result.blocked) process.exit(2);
if (!write) process.exit(0);

// ---------- --write: rebuild the whole "ייבוא" tab (clear A1:Q, then one write) ----------
try {
  const { api, enc } = await loadSheets();
  const meta = await api("?fields=sheets.properties");
  let tab = meta.sheets.map((s) => s.properties).find((p) => p.title === IMPORT_TAB);
  const values = [IMPORT_HEAD, ...result.values];
  if (!tab) {
    const res = await api(":batchUpdate", "POST", { requests: [{ addSheet: { properties: { title: IMPORT_TAB, rightToLeft: true,
      gridProperties: { rowCount: values.length + 200, columnCount: IMPORT_HEAD.length, frozenRowCount: 1 } } } }] });
    tab = res.replies[0].addSheet.properties;
  } else if ((tab.gridProperties?.rowCount ?? 1000) < values.length + 50) {
    await api(":batchUpdate", "POST", { requests: [{ updateSheetProperties: { properties: { sheetId: tab.sheetId, gridProperties: { rowCount: values.length + 200 } },
      fields: "gridProperties.rowCount" } }] });
  }
  await api(`/values/${enc(`'${IMPORT_TAB}'!A1:Q`)}:clear`, "POST", {});
  await api(`/values/${enc(`'${IMPORT_TAB}'!A1`)}?valueInputOption=RAW`, "PUT", { values });
  console.log(`IMPORT_OK rows=${result.values.length}`);
} catch (e) {
  console.log(`IMPORT_ERR sheet ${String(e?.message ?? e).replace(/\d{3,}/g, "#").slice(0, 80)}`);
  process.exit(1);
}
