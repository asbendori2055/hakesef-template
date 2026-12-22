// "Before and after" for the תנועות tab: replays build-tnuot.mjs on a fixed local backup of the sheet (no network, no writes),
// keeps the rows it built, and compares them row by row with an earlier replay on the same backup.
//
//   node tools/safety/tnuot-compare.mjs                    latest backup in secrets/backups/; first run saves the baseline, later runs compare
//   node tools/safety/tnuot-compare.mjs --input <file>     a specific backup
//   node tools/safety/tnuot-compare.mjs --rebaseline       replace the saved baseline with this run (only after a change that is meant to change rows)
//
// Prints counts only (never an amount or a description). Exit code 0 = identical, 1 = differences, 2 = the replay failed.
// Baselines and runs are kept in secrets/tnuot-snapshots/ (ignored by git: they hold real data).
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const backups = join(root, "secrets", "backups"), snaps = join(root, "secrets", "tnuot-snapshots");
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };

let input = arg("--input");
if (!input) {
  const list = existsSync(backups) ? readdirSync(backups).filter((f) => /^sheet-.*\.json$/.test(f)).sort() : [];
  if (!list.length) { console.log("no backup found: run tools/safety/backup-sheet.mjs first"); process.exit(2); }
  input = join(backups, list.at(-1));
}
mkdirSync(snaps, { recursive: true });
const name = basename(input, ".json");
const runFile = join(snaps, `${name}.last-run.json`), baseFile = join(snaps, `${name}.baseline.json`);

// replay, with every guard on: fake sheets module, real one blocked, and a dead proxy for any HTTP that slips through
const out = spawnSync(process.execPath, ["--import", new URL("./fake-sheets-hook.mjs", import.meta.url).href, join(root, "build-tnuot.mjs")], {
  cwd: root, encoding: "utf-8",
  env: { ...process.env, SAFETY_BACKUP: input, SAFETY_OUT: runFile, HTTPS_PROXY: "http://127.0.0.1:9", HTTP_PROXY: "http://127.0.0.1:9", NO_PROXY: "" },
});
const written = existsSync(runFile) ? JSON.parse(readFileSync(runFile, "utf-8")) : null;
const rows = written?.["תנועות"];
if (out.status !== 0 || !rows) {
  const err = String(out.stderr || "").split("\n").find((l) => /Error|error:/.test(l)) || "";
  console.log(`replay failed (exit ${out.status}) ${err.trim().slice(0, 200)}`);
  process.exit(2);
}
writeFileSync(runFile, JSON.stringify(rows));

if (!existsSync(baseFile) || process.argv.includes("--rebaseline")) {
  writeFileSync(baseFile, JSON.stringify(rows));
  console.log(`baseline saved: ${rows.length - 1} rows from ${name}`);
  process.exit(0);
}

const base = JSON.parse(readFileSync(baseFile, "utf-8"));
// Columns added to the right of the baseline's own columns are new data, not a change: the comparison covers the baseline's columns,
// and the extra ones are only counted. A column that moved or disappeared still shows as a changed header or changed rows.
const W = base[0].length, extra = Math.max(0, rows[0].length - W), cut = (r) => r.slice(0, W);
const sameHeader = JSON.stringify(base[0]) === JSON.stringify(cut(rows[0]));
const ID = 9, key = (r, i) => String(r[ID] || `#${i}`);
const A = new Map(base.slice(1).map((r, i) => [key(r, i), r])), B = new Map(rows.slice(1).map((r, i) => [key(r, i), r]));
let same = 0, diff = 0, added = 0, removed = 0;
const diffCols = new Array(W).fill(0);
for (const [k, r] of B) {
  const a = A.get(k);
  if (!a) { added++; continue; }
  if (JSON.stringify(cut(a).map((c) => c ?? "")) === JSON.stringify(Array.from({ length: W }, (_, c) => r[c] ?? ""))) { same++; continue; }
  diff++;
  for (let c = 0; c < diffCols.length; c++) if (JSON.stringify(a[c] ?? "") !== JSON.stringify(r[c] ?? "")) diffCols[c]++;
}
for (const k of A.keys()) if (!B.has(k)) removed++;
const order = JSON.stringify(base.slice(1).map(key)) === JSON.stringify(rows.slice(1).map(key));
const cols = diffCols.map((n, c) => n ? `${String.fromCharCode(65 + c)}:${n}` : "").filter(Boolean).join(" ");
console.log(`tnuot compare (${name}): ${same} identical, ${diff} different${cols ? ` [columns ${cols}]` : ""}, ${added} added, ${removed} removed` +
  `${order ? "" : ", order changed"}${sameHeader ? "" : ", header changed"}${extra ? ` (+${extra} new columns to the right, not compared)` : ""}`);
process.exit(diff || added || removed || !order || !sameHeader ? 1 : 0);
