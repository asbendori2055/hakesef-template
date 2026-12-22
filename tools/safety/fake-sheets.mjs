// Stand-in for lib/sheets.mjs, used by the safety tools and by every dry run: answers reads from a local backup JSON
// (secrets/backups/…, made by backup-sheet.mjs) and applies writes to its own copy in memory instead of sending them.
// Nothing here touches the network or the real sheet.
//   SAFETY_BACKUP   the backup file to read (required)
//   SAFETY_OUT      optional: the last full write to every tab is saved here ({ tab: values })
//   SAFETY_PERSIST  optional: after every write the whole changed copy is saved here, so a later run can start from it
import { readFileSync, writeFileSync } from "node:fs";

const backupPath = process.env.SAFETY_BACKUP, outPath = process.env.SAFETY_OUT, persistPath = process.env.SAFETY_PERSIST;
if (!backupPath) throw new Error("fake-sheets: SAFETY_BACKUP must be set");
const backup = JSON.parse(readFileSync(backupPath, "utf-8"));
globalThis.__SAFETY_FAKE_SHEETS__ = true;

export const SHEET_ID = "fake-sheet";
export const enc = (s) => encodeURIComponent(s);

const colNum = (c) => [...c].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
function parseRange(range) {
  // 'Tab'!A2:L   'Tab'!A1:F10   'Tab'!A1   'Tab'!A:B   'Tab'   Tab!A2:L
  const m = /^(?:'((?:[^']|'')+)'|([^'!]+))(?:!([A-Z]+)(\d+)?(?::([A-Z]+)(\d+)?)?)?$/.exec(range);
  if (!m) throw new Error("fake-sheets: unsupported range");
  const [, q, bare, ca, ra, cb, rb] = m;
  return { tab: (q ?? bare).replace(/''/g, "'"), c0: ca ? colNum(ca) - 1 : 0, r0: ra ? +ra - 1 : 0,
    c1: cb ? colNum(cb) : ca && ra ? colNum(ca) : Infinity, r1: rb ? +rb : cb || !ca || !ra ? Infinity : +ra };
}
const empty = (c) => c === "" || c == null;
const VIEWS = ["values", "formulas", "formatted"];

export async function getValues(range, render = "UNFORMATTED_VALUE") {
  const { tab, c0, r0, c1, r1 } = parseRange(range);
  const t = backup.tabs[tab];
  if (!t) throw new Error("fake-sheets: unable to parse range (missing tab)"); // the real API answers 400 too
  const grid = render === "FORMATTED_VALUE" ? t.formatted : render === "FORMULA" ? t.formulas : t.values;
  const out = grid.slice(r0, r1).map((r) => { const x = r.slice(c0, c1); while (x.length && empty(x.at(-1))) x.pop(); return x; });
  while (out.length && !out.at(-1).length) out.pop(); // like the API: no trailing empty rows
  return out;
}

// ---------- writes, applied to the copy in memory ----------
const writes = {};
function tabOf(name) { const t = backup.tabs[name]; if (!t) throw new Error("fake-sheets: write to a missing tab"); return t; }
function put(range, values) {
  const { tab, c0, r0 } = parseRange(range), t = tabOf(tab);
  for (const v of VIEWS) values.forEach((row, i) => {
    const g = t[v]; while (g.length <= r0 + i) g.push([]);
    const line = g[r0 + i]; while (line.length < c0) line.push("");
    row.forEach((cell, j) => { line[c0 + j] = cell; });
  });
  if (r0 === 0 && c0 === 0) writes[tab] = values;
}
function clear(range) {
  const { tab, c0, r0, c1, r1 } = parseRange(range), t = tabOf(tab);
  for (const v of VIEWS) t[v].forEach((line, i) => { if (i >= r0 && i < r1) for (let j = c0; j < Math.min(c1, line.length); j++) line[j] = ""; });
}
function append(range, values) {
  const { tab } = parseRange(range), t = tabOf(tab);
  let last = t.values.length; while (last > 0 && !(t.values[last - 1] ?? []).some((c) => !empty(c))) last--;
  put(`'${tab.replace(/'/g, "''")}'!A${last + 1}`, values);
}
function save() {
  if (outPath) writeFileSync(outPath, JSON.stringify(writes));
  if (persistPath) writeFileSync(persistPath, JSON.stringify(backup));
}
let nextId = 900001;

export async function api(path, method = "GET", data) {
  if (method === "GET" && path.startsWith("?")) return JSON.parse(JSON.stringify(backup.meta));
  if (method === "POST" && path === ":batchUpdate") {
    const replies = (data?.requests ?? []).map((q) => {
      if (!q.addSheet) return {};
      const properties = { sheetId: nextId++, index: backup.meta.sheets.length, ...q.addSheet.properties };
      if (backup.tabs[properties.title]) throw new Error("fake-sheets: a tab with this name already exists");
      backup.meta.sheets.push({ properties });
      backup.tabs[properties.title] = { values: [], formulas: [], formatted: [] };
      return { addSheet: { properties } };
    });
    save();
    return { replies };
  }
  if (method === "POST" && path === "/values:batchUpdate") { for (const d of data.data) put(d.range, d.values); save(); return {}; }
  const v = /^\/values\/([^?:]+)(:clear|:append)?(?:\?.*)?$/.exec(path);
  if (v) {
    const range = decodeURIComponent(v[1]);
    if (method === "GET") return { values: await getValues(range) };
    if (method === "POST" && v[2] === ":clear") { clear(range); save(); return {}; }
    if (method === "POST" && v[2] === ":append") { append(range, data.values); save(); return {}; }
    if (method === "PUT") { put(range, data.values); save(); return { updatedRows: data.values.length }; }
  }
  throw new Error(`fake-sheets: unhandled call ${method}`);
}
