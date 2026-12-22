// Acceptance test of the history import (B3, "מפרט ייבוא CSV.md" section 11), on the invented demo files in tools/safety/import-demo/.
// Everything runs offline: import-history.mjs and build-tnuot.mjs run with fake-sheets-hook.mjs on a fake sheet in a temp folder,
// and HTTP is pointed at a dead proxy. Nothing reaches the real sheet.
//   node tools/safety/import-test.mjs        one line per check; exit code 1 if any failed
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { analyze, parseCsv, sha1 } from "../../lib/import-csv.mjs";
import { mergeImported } from "../../lib/import-merge.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const demo = fileURLToPath(new URL("./import-demo/", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "mm-import-"));
const HOOK = new URL("./fake-sheets-hook.mjs", import.meta.url).href;
const DEMO = join(demo, "cashflow-demo.csv"), BAD = join(demo, "cashflow-malformed.csv"), MAP = join(demo, "import-map-demo.json");
const demoMap = JSON.parse(readFileSync(MAP, "utf-8"));

let failed = 0;
const check = (name, ok, detail = "") => { if (!ok) failed++; console.log(`${ok ? "pass" : "FAIL"}  ${name}${!ok && detail ? `  (${detail})` : ""}`); };

// ---------- the fake sheet and profile (invented: the demo's sources as live sources) ----------
const OZ = 'עו"ש One Zero', OT = 'עו"ש בנק נוסף';
const profile = {
  displayName: "דמו", root: dir,
  accounts: [
    { id: "oz", kind: "bank", source: OZ, institution: "oneZero" },
    { id: "bank2", kind: "bank", source: OT, institution: "otherBank" },
    { id: "isra1", kind: "card", company: "isracard", source: "ישראכרט 4821", last4: "4821", billing: "monthly", billingDay: 2, paidFrom: "oz" },
    { id: "isra2", kind: "card", company: "isracard", source: "ישראכרט 7350", last4: "7350", billing: "monthly", billingDay: 15, paidFrom: "bank2" },
    { id: "max", kind: "card", company: "max", source: "מקס 1596", last4: "1596", billing: "monthly", billingDay: 10, paidFrom: "oz" },
  ],
  features: {}, privateCategories: [],
};
let n = 0;
const card = (date, amt, co, acct) => [date, amt, "תנועה חיה לדוגמה", "", "", acct, `2026_${co}_${acct}_${++n}`, "", "", "", `t${n}`, "ILS"];
const dmy = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
// one live row per source, on the demo's live_start, with an amount no imported row has (so no boundary double)
function sheetWith(starts, extraTabs = {}) {
  const cards = [card(dmy(starts["ישראכרט 4821"]), -0.37, "isracard", 4821), card(dmy(starts["ישראכרט 7350"]), -0.37, "isracard", 7350), card(dmy(starts["מקס 1596"]), -0.37, "max", 1596)];
  const bank = [[dmy(starts[OZ]), -0.37, "תנועה חיה לדוגמה", "הוצאה", "עמלות בנק", 100, starts[OZ].slice(0, 7), "oz"],
    [dmy(starts[OT]), -0.37, "תנועה חיה לדוגמה", "הוצאה", "עמלות בנק", 100, starts[OT].slice(0, 7), "bank2"]];
  const tab = (rows) => ({ values: rows, formulas: rows, formatted: rows });
  const tabs = { _moneyman: tab([["date"], ...cards]), "בנק": tab([["תאריך"], ...bank]), "קטגוריות": tab([["בית עסק", "קטגוריה"]]), "תנועות": tab([]), "עדכניות": tab([]), "עקיפות": tab([["מזהה", "קטגוריה"]]), ...extraTabs };
  return { meta: { sheets: Object.keys(tabs).map((title, i) => ({ properties: { sheetId: i, title, index: i, gridProperties: { rowCount: 1000, columnCount: 26 } } })) }, tabs };
}
const PROFILE = join(dir, "profile.json");
writeFileSync(PROFILE, JSON.stringify(profile));
const env = (backup, extra = {}) => ({ ...process.env, MONEYMAN_PROFILE: PROFILE, SAFETY_BACKUP: backup, HTTPS_PROXY: "http://127.0.0.1:9", HTTP_PROXY: "http://127.0.0.1:9", NO_PROXY: "", ...extra });
const node = (script, args, e) => spawnSync(process.execPath, ["--import", HOOK, join(root, script), ...args], { cwd: root, encoding: "utf-8", env: e });

const fresh = join(dir, "sheet.json");
writeFileSync(fresh, JSON.stringify(sheetWith(demoMap.live_start_override)));
const imp = (args, backup = fresh, extra) => node("import-history.mjs", args, env(backup, extra));

// ---------- 1. the dry run on the demo: exactly section 10 ----------
const EXPECTED = `IMPORT_DRY file_rows=409 valid=409 malformed=0 zero_amount=1 skipped_source=0 to_write=408
WARNINGS empty_merchant=0 billing_before_payment=0 ignored_filled=0 no_bom=0
RANGE first=2025-06 last=2026-11 months=18
MONTH 2025-06 19
MONTH 2025-07 24
MONTH 2025-08 24
MONTH 2025-09 22
MONTH 2025-10 23
MONTH 2025-11 22
MONTH 2025-12 25
MONTH 2026-01 23
MONTH 2026-02 23
MONTH 2026-03 23
MONTH 2026-04 27
MONTH 2026-05 21
MONTH 2026-06 22
MONTH 2026-07 22
MONTH 2026-08 21
MONTH 2026-09 23
MONTH 2026-10 24
MONTH 2026-11 20
FLAG_VALUE "false" rows=336
FLAG_VALUE "true" rows=72
KIND_VALUE "checkingAccount" rows=135
KIND_VALUE "creditCard" rows=273
SOURCE "ישראכרט 4821" kind=card rows=129 live_start=2026-09-02 overlap=21 kept=108 gap_days=0
SOURCE "ישראכרט 7350" kind=card rows=64 live_start=2026-09-02 overlap=15 kept=49 gap_days=0
SOURCE "מקס 1596" kind=card rows=63 live_start=2026-10-15 overlap=4 kept=59 gap_days=0
SOURCE "עו"ש One Zero" kind=bank rows=80 live_start=2026-01-01 overlap=56 kept=24 gap_days=0
SOURCE "עו"ש בנק נוסף" kind=bank rows=55 live_start=2025-12-01 overlap=29 kept=26 gap_days=0
UNMAPPED_SOURCE "כאל 3307" kind=card rows=17
UNMAPPED_CATEGORY "תרומות" rows=3
TYPE הוצאה=312 הכנסה=22 פנימי=18 כרטיס=56
EXCLUDED rows=72 to_excluded_category=2
CARD_CHARGE rows=58 excluded=54 matched_date=56 matched_sum=56 unmatched=2 card_bank_twins=0
INSTALLMENTS rows=30 purchases=7 started_before_file=1 open_at_end=1 date_mode=shifted
BILLING same_day=135 later_same_month=57 next_month=216 before_payment=0 after_file_end=10
FLOW_MONTH eq_payment=390 eq_billing=0 other=18
ORIGINAL_AMOUNT differs_installment=30 differs_other=8
NOTES rows=3
IDENTICAL extra=3
OVERLAP dropped=125 effective=283
BLOCKERS unmapped_sources=1 unmapped_categories=1 malformed=0 date_mode_mixed=0
IMPORT_DRY_END status=blocked`;
const dry = imp(["--file", DEMO, "--map", MAP]);
const dryOut = dry.stdout.trim().replace(/\r/g, "");
check("dry run on the demo = section 10, line by line", dryOut === EXPECTED,
  dryOut.split("\n").find((l, i) => l !== EXPECTED.split("\n")[i]) ?? "fewer lines");
check("dry run with the demo mapping: exit code 2 (blocked)", dry.status === 2, `exit ${dry.status}`);

// ---------- 2. the malformed file ----------
const EXPECTED_BAD = `IMPORT_DRY file_rows=14 valid=3 malformed=11 zero_amount=0 skipped_source=0 to_write=3
MALFORMED bad_date rows=2 records=2,3
MALFORMED bad_billing_date rows=1 records=4
MALFORMED bad_amount rows=2 records=5,6
MALFORMED bad_installment rows=2 records=7,8
MALFORMED bad_flag rows=1 records=9
MALFORMED bad_source_kind rows=1 records=10
MALFORMED bad_flow_month rows=1 records=11
MALFORMED bad_column_count rows=1 records=12
WARNINGS empty_merchant=1 billing_before_payment=1 ignored_filled=0 no_bom=0`;
const bad = imp(["--file", BAD, "--map", MAP, "--write"]);
const badOut = bad.stdout.trim().replace(/\r/g, "");
check("malformed file = section 10 (its first 10 lines)", badOut.split("\n").slice(0, 10).join("\n") === EXPECTED_BAD);
check("malformed file: IDENTICAL extra=1", /^IDENTICAL extra=1$/m.test(badOut));
check("malformed file with --write: exit 2, blocked, nothing written", bad.status === 2 && /status=blocked/.test(badOut) && !/IMPORT_OK/.test(badOut) &&
  !JSON.parse(readFileSync(fresh, "utf-8")).tabs["ייבוא"]);
const blockedWrite = imp(["--file", DEMO, "--map", MAP, "--write"]);
check("--write with the demo mapping: exit 2, nothing written", blockedWrite.status === 2 && !/IMPORT_OK/.test(blockedWrite.stdout));

// ---------- 3. no amount and no merchant name in the output ----------
const recs = parseCsv(readFileSync(DEMO, "utf-8").slice(1)).slice(1).filter((r) => r.length === 17);
const merchants = new Set(recs.map((r) => r[1].replace(/\s+/g, " ").trim()).filter((s) => s.length >= 3));
const amounts = new Set(recs.flatMap((r) => [r[8], r[16]]).filter((s) => s && s !== "0"));
// every amount with agorot (a decimal point) or of 4 digits and more must be absent as a token; and every token of the output
// must be a key, a count, a month, a date or a status: then no amount can hide in it (small counts may equal a small amount by chance)
const both = `${dryOut}\n${badOut}`;
const tokens = new Set(both.split(/[\s="]+/));
const leakM = [...merchants].filter((m) => both.includes(m));
const leakA = [...amounts].filter((a) => (a.includes(".") || a.replace(/^-/, "").length >= 4) && (tokens.has(a) || tokens.has(a.replace(/^-/, ""))));
const VALUE = /^(\d+|[\d,]+|-|\d{4}-\d{2}(-\d{2})?|ready|blocked|shifted|fixed|mixed|card|bank)$/;
const odd = both.split("\n").flatMap((l) => l.replace(/".*"/, "").trim().split(/\s+/).slice(1)
  .filter((t) => !(/^[^=]+=/.test(t) ? VALUE.test(t.slice(t.indexOf("=") + 1)) : /^(\d+|\d{4}-\d{2}|[a-z_]+)$/.test(t))));
check("no merchant name in the output", leakM.length === 0, `${leakM.length} found`);
check("no amount in the output: none with agorot or 4+ digits, and every value is a count, month, date or status", leakA.length === 0 && odd.length === 0, `${leakA.length} amounts, ${odd.length} odd tokens`);

// ---------- 4. the completed mapping: ready, and --write ----------
const full = { ...demoMap, sources: [...demoMap.sources, { method: "כאל", ident: "3307", target: "כאל 3307 (סגור)", historical: true }],
  categories: { ...demoMap.categories, "תרומות": "מתנות" } };
const FULL = join(dir, "map-full.json");
writeFileSync(FULL, JSON.stringify(full));
const ready = imp(["--file", DEMO, "--map", FULL]);
const readyOut = ready.stdout.trim().replace(/\r/g, "");
const expectReady = EXPECTED.split("\n").filter((l) => !/^UNMAPPED_/.test(l))
  .map((l) => l.startsWith("BLOCKERS") ? "BLOCKERS unmapped_sources=0 unmapped_categories=0 malformed=0 date_mode_mixed=0" : l.startsWith("IMPORT_DRY_END") ? "IMPORT_DRY_END status=ready" : l);
expectReady.splice(expectReady.findIndex((l) => l.startsWith('SOURCE "עו"ש בנק נוסף')) + 1, 0, 'SOURCE "כאל 3307 (סגור)" kind=card rows=17 live_start=- overlap=0 kept=17');
check("completed mapping: ready, one more SOURCE line, every other number the same", ready.status === 0 && readyOut === expectReady.join("\n"),
  readyOut.split("\n").find((l, i) => l !== expectReady[i]));

const sheet1 = join(dir, "after-write-1.json"), sheet2 = join(dir, "after-write-2.json");
const w1 = imp(["--file", DEMO, "--map", FULL, "--write"], fresh, { SAFETY_PERSIST: sheet1 });
check("--write with the completed mapping: IMPORT_OK rows=408", w1.status === 0 && /^IMPORT_OK rows=408$/m.test(w1.stdout), w1.stdout.split("\n").at(-2));
const w2 = imp(["--file", DEMO, "--map", FULL, "--write"], sheet1, { SAFETY_PERSIST: sheet2 });
const tab1 = JSON.parse(readFileSync(sheet1, "utf-8")).tabs["ייבוא"]?.values ?? [], tab2 = JSON.parse(readFileSync(sheet2, "utf-8")).tabs["ייבוא"]?.values ?? [];
check("a second --write: the same 408 rows, byte for byte", w2.status === 0 && tab1.length === 409 && JSON.stringify(tab1) === JSON.stringify(tab2));
const ids = tab1.slice(1).map((r) => r[12]);
check("all 408 ids are unique", new Set(ids).size === 408);
check("the example id of 4.4", sha1("מקס|1596|2026-04-09|-14.00|קפה השכונה||").slice(0, 12) === "fb958ced0d3f" && ids.includes("imp-fb958ced0d3f") && ids.includes("imp-fb958ced0d3f-2"));
check("the tab's columns: dates and months as text, amount as a number", tab1.slice(1).every((r) => /^\d{2}\/\d{2}\/\d{4}$/.test(r[0]) && /^\d{2}\/\d{2}\/\d{4}$/.test(r[1]) && /^\d{4}-\d{2}$/.test(r[2]) && typeof r[5] === "number"));

// ---------- 5. installments (from the tab) ----------
const inst = tab1.slice(1).filter((r) => r[8] !== "");
const byBuy = new Map();
for (const r of inst) { if (!byBuy.has(r[10])) byBuy.set(r[10], []); byBuy.get(r[10]).push(r); }
const ten = [...byBuy.values()].filter((l) => l[0][9] === 10);
const months = (l) => l.map((r) => r[0].slice(6) + "-" + r[0].slice(3, 5)).sort();
const consecutive = (ms) => ms.every((m, i) => !i || (+m.slice(0, 4) * 12 + +m.slice(5)) - (+ms[i - 1].slice(0, 4) * 12 + +ms[i - 1].slice(5)) === 1);
check("a purchase in 10 payments: 10 rows, one purchase id, 10 months in a row", ten.length === 1 && ten[0].length === 10 && consecutive(months(ten[0])));
const nov = [...byBuy.values()].find((l) => l.some((r) => r[0] === "31/12/2025"));
check("the purchase from 31/12: three rows, one purchase id, the third on 28/02", !!nov && nov.length === 3 && nov.map((r) => r[0]).sort().join() === ["28/02/2026", "31/01/2026", "31/12/2025"].sort().join());
const twins = [...byBuy.entries()].filter(([, l]) => l[0][9] === 2);
check("the two identical purchases: two purchase ids, two rows each", twins.length === 2 && twins.every(([, l]) => l.length === 2) && twins.some(([k]) => k.endsWith("-2")));
check("7 purchases in all", byBuy.size === 7);

// ---------- 6. every card cycle in the demo equals its charge in the bank ----------
const chargeLine = dryOut.split("\n").find((l) => l.startsWith("CARD_CHARGE")) ?? "";
check("card cycles: 56 of 56 charges equal the sum of their cycle", /matched_date=56 matched_sum=56/.test(chargeLine));

// ---------- 7. fixed mode: the original purchase date on every payment gives the same dates and purchase ids ----------
{
  const text = readFileSync(DEMO, "utf-8").slice(1);
  const all = parseCsv(text);
  const back = (dmyS, k) => { const [d, m, y] = dmyS.split("/").map(Number); const t = y * 12 + m - 1 - k; const yy = Math.floor(t / 12), mm = t % 12 + 1;
    const last = new Date(Date.UTC(yy, mm, 0)).getUTCDate(); return `${String(Math.min(d, last)).padStart(2, "0")}/${String(mm).padStart(2, "0")}/${yy}`; };
  // the purchase date is the date of payment 1: take it from the first payment's day (payment 1 of a purchase that began before the file: its day of month)
  const firstDay = new Map();
  for (const r of all.slice(1)) if (r[10] !== "") { const k = `${r[2]}|${r[3]}|${r[1]}|${r[11]}`; const d = +r[4].slice(0, 2); firstDay.set(k, Math.max(firstDay.get(k) ?? 0, d)); }
  const fixedRecs = all.map((r, i) => {
    if (!i || r[10] === "") return r;
    const orig = back(r[4], +r[10] - 1), day = firstDay.get(`${r[2]}|${r[3]}|${r[1]}|${r[11]}`);
    return [...r.slice(0, 4), `${String(day).padStart(2, "0")}${orig.slice(2)}`, ...r.slice(5)];
  });
  const q = (s) => (/[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const fixedText = "﻿" + fixedRecs.map((r) => r.map(q).join(",")).join("\r\n") + "\r\n";
  const a = analyze("﻿" + text, demoMap, demoMap.live_start_override), b = analyze(fixedText, demoMap, demoMap.live_start_override);
  const sig = (res) => res.rows.filter((r) => r.N !== "").map((r) => `${r.date.iso}|${r.buy}`).sort().join();
  check("fixed mode: detected as fixed", b.lines.some((l) => /date_mode=fixed$/.test(l)));
  check("fixed mode: the same dates and purchase ids as the original demo", sig(a) === sig(b));
}

// ---------- 8. build-tnuot on the written tab ----------
const build = (backup, persist) => node("build-tnuot.mjs", [], env(backup, { SAFETY_PERSIST: persist }));
const built1 = join(dir, "built-1.json"), built2 = join(dir, "built-2.json");
const b1 = build(sheet1, built1);
const tn1 = b1.status === 0 ? JSON.parse(readFileSync(built1, "utf-8")).tabs["תנועות"].values : [];
const impRows = tn1.slice(1).filter((r) => String(r[9]).startsWith("imp-"));
check("build-tnuot: 283 imported rows in תנועות", impRows.length === 283, `${impRows.length} (exit ${b1.status}) ${String(b1.stderr).split("\n").find((l) => /Error/.test(l)) ?? ""}`);
const types = {}; for (const r of impRows) types[r[5]] = (types[r[5]] ?? 0) + 1;
check("build-tnuot: types of the imported rows הוצאה 248, הכנסה 7, פנימי 6, כרטיס 22",
  types["הוצאה"] === 248 && types["הכנסה"] === 7 && types["פנימי"] === 6 && types["כרטיס"] === 22, JSON.stringify(types));
check("build-tnuot: IMPORT_MERGE line with the overlap", /^IMPORT_MERGE import=283 import_overlap=125 import_boundary=0 /m.test(b1.stdout), b1.stdout.split("\n").find((l) => l.startsWith("IMPORT_MERGE")));
check("build-tnuot: imported rows carry billing date, installment and purchase id", impRows.filter((r) => r[13]).length > 0 && impRows.every((r) => /^\d{4}-\d{2}-\d{2}$/.test(r[12])) &&
  impRows.filter((r) => r[13]).every((r) => /^\d+\/\d+$/.test(r[13]) && String(r[14]).startsWith("imp-p-")));
// the dry run against the sheet (no live_start_override): the first live dates come from "תנועות", and OVERLAP_CHECK is printed
{
  const { live_start_override, ...noOverride } = full;
  const NOO = join(dir, "map-sheet.json");
  writeFileSync(NOO, JSON.stringify(noOverride));
  const r = imp(["--file", DEMO, "--map", NOO], built1);
  const o = r.stdout.replace(/\r/g, "");
  const sameSources = expectReady.filter((l) => l.startsWith("SOURCE")).every((l) => o.includes(l));
  check("dry run against the sheet: the same live_start per source, OVERLAP_CHECK per live source, closed card flagged nowhere",
    r.status === 0 && sameSources && (o.match(/^OVERLAP_CHECK /gm) ?? []).length === 5 && !/TARGET_NOT_LIVE/.test(o), o.split("\n").find((l) => /OVERLAP_CHECK|TARGET_NOT_LIVE|IMPORT_ERR/.test(l)));
}
const b2 = build(built1, built2);
const tn2 = b2.status === 0 ? JSON.parse(readFileSync(built2, "utf-8")).tabs["תנועות"].values : [];
check("build-tnuot twice: the same rows, dup_skipped=0", b2.status === 0 && JSON.stringify(tn1) === JSON.stringify(tn2) && /dup_skipped=0/.test(b2.stdout) && /dup_skipped=0/.test(b1.stdout));

// income and expense of every month do not change when the "פנימי" and "כרטיס" rows are taken out
{
  const sum = (rows) => { const m = {}; for (const r of rows) if (r[5] === "הוצאה" || r[5] === "הכנסה") m[`${r[1]}|${r[5]}`] = Math.round(((m[`${r[1]}|${r[5]}`] ?? 0) + r[4]) * 100) / 100; return JSON.stringify(m); };
  check("income and expense per month ignore the פנימי and כרטיס rows", sum(impRows) === sum(impRows.filter((r) => r[5] !== "פנימי" && r[5] !== "כרטיס")));
}

// an earlier live_start for one source, without importing again: fewer imported rows
{
  const s = JSON.parse(readFileSync(sheet1, "utf-8"));
  s.tabs._moneyman.values.push(card("02/06/2026", -0.37, "isracard", 4821));
  const moved = join(dir, "moved.json"), movedOut = join(dir, "moved-out.json");
  writeFileSync(moved, JSON.stringify(s));
  const b = build(moved, movedOut);
  const rows = b.status === 0 ? JSON.parse(readFileSync(movedOut, "utf-8")).tabs["תנועות"].values.slice(1).filter((r) => String(r[9]).startsWith("imp-")) : [];
  const lost = analyze(readFileSync(DEMO, "utf-8"), full, { ...demoMap.live_start_override, "ישראכרט 4821": "2026-06-02" });
  const want = Number(/effective=(\d+)/.exec(lost.lines.find((l) => l.startsWith("OVERLAP")))[1]);
  check("an earlier live_start (no new import): the imported rows go down accordingly", rows.length === want && rows.length < 283, `${rows.length} vs ${want}`);
}

// an override for an imported row survives a new import and build; one that takes a row out of "מוחרג מהתזרים" counts it again
{
  const s = JSON.parse(readFileSync(sheet2, "utf-8"));
  const imported = s.tabs["ייבוא"].values.slice(1);
  const plain = imported.find((r) => r[6] === "הוצאה" && r[3] === "מקס 1596" && r[0].endsWith("2026") && +r[0].slice(3, 5) < 10);
  const excl = imported.find((r) => r[7] === "מוחרג מהתזרים" && r[3] !== OZ && r[3] !== OT) ?? imported.find((r) => r[7] === "מוחרג מהתזרים");
  s.tabs["עקיפות"].values.push([plain[12], "פנאי"], [excl[12], "פנאי"]);
  const o = join(dir, "ovr.json"), o2 = join(dir, "ovr-2.json"), o3 = join(dir, "ovr-3.json");
  writeFileSync(o, JSON.stringify(s));
  imp(["--file", DEMO, "--map", FULL, "--write"], o, { SAFETY_PERSIST: o2 }); // import again on the sheet that has the overrides
  const b = build(o2, o3);
  const rows = b.status === 0 ? JSON.parse(readFileSync(o3, "utf-8")).tabs["תנועות"].values : [];
  const p = rows.find((r) => r[9] === plain[12]), e = rows.find((r) => r[9] === excl[12]);
  check("an override on an imported row survives a new import and build", p?.[6] === "פנאי");
  check("an override out of 'מוחרג מהתזרים' counts the row again (type by sign)", !!e && e[6] === "פנאי" && e[5] === (e[4] >= 0 ? "הכנסה" : "הוצאה"), e ? `${e[5]}` : "row missing (overlap?)");
}

// ---------- 9. the merge rule on its own ----------
{
  const row = (date, src, amt, id, type = "הוצאה", cat = "סופר", desc = "עסק") => [date, date, "", src, desc, amt, type, cat, "", "", "", "יובא מהיסטוריה", id];
  const live = [{ d: { iso: "2026-03-10" }, source: "כרטיס א", amount: -50 }, { d: { iso: "2026-03-12" }, source: "כרטיס א", amount: -70 }];
  const values = [
    row("09/03/2026", "כרטיס א", -50, "imp-a"),   // a boundary double of the live -50 on 10/03
    row("08/03/2026", "כרטיס א", -60, "imp-b"),   // near the boundary, no live twin: kept
    row("10/03/2026", "כרטיס א", -99, "imp-c"),   // on live_start: dropped, and no live -99 within 3 days: boundary_missing
    row("12/03/2026", "כרטיס א", -70, "imp-d"),   // after live_start, its live twin exists: dropped, not missing
    row("01/01/2020", "כרטיס סגור", -10, "imp-e"), // no live data for the source: kept
    row("01/01/2026", "כרטיס א", -20, "imp-f", "פנימי", "בין החשבונות שלי", "עסק עם חוק"), // a rule never applies to פנימי
    row("02/01/2026", "כרטיס א", -20, "imp-g", "הוצאה", "סופר", "עסק עם חוק"),           // a rule wins over the imported category
  ];
  const { rows, stats } = mergeImported(values, live, { ruleMap: new Map([["עסק עם חוק", "פנאי"]]), typeFor: (c, t) => t });
  const got = rows.map((r) => r.id).sort().join();
  check("merge: kept rows", got === "imp-b,imp-e,imp-f,imp-g", got);
  check("merge: overlap 2, boundary 1, boundary_missing 1", stats.import_overlap === 2 && stats.import_boundary === 1 && stats.boundary_missing === 1, JSON.stringify(stats));
  check("merge: a rule wins over the imported category, never on a פנימי row", rows.find((r) => r.id === "imp-g").cat === "פנאי" && rows.find((r) => r.id === "imp-f").cat === "בין החשבונות שלי");
  check("merge: no live rows at all = every row kept", mergeImported(values, []).rows.length === values.length);
  // the categories engine's starter rule: only for a "לא מסווג" row, after the owner's rule, and never one that makes the row internal
  const st = [
    row("01/01/2020", "בנק", -30, "imp-s1", "הוצאה", "לא מסווג", "רשת סופר"),
    row("01/01/2020", "בנק", -900, "imp-s2", "הוצאה", "לא מסווג", "חיוב כרטיס"),
    row("01/01/2020", "בנק", -40, "imp-s3", "הוצאה", "פנאי", "רשת סופר"),
    row("01/01/2020", "בנק", -50, "imp-s4", "הוצאה", "לא מסווג", "עסק עם חוק"),
  ];
  const starter = (d) => (d === "רשת סופר" ? "סופר" : d === "חיוב כרטיס" ? "חיוב כרטיס אשראי" : "");
  const typeFor = (c, t) => (c === "חיוב כרטיס אשראי" ? "כרטיס" : t);
  const sr = mergeImported(st, [], { ruleMap: new Map([["עסק עם חוק", "פנאי"]]), starter, typeFor }).rows, by = (id) => sr.find((r) => r.id === id);
  check("merge: a starter rule classifies a 'לא מסווג' row, never a categorised one, after the owner's rule",
    by("imp-s1").cat === "סופר" && by("imp-s3").cat === "פנאי" && by("imp-s4").cat === "פנאי");
  check("merge: a starter rule never makes an imported row internal (an unmatched card charge stays counted)",
    by("imp-s2").cat === "לא מסווג" && by("imp-s2").type === "הוצאה");
}

rmSync(dir, { recursive: true, force: true });
console.log(failed ? `${failed} FAILED` : "all passed");
process.exit(failed ? 1 : 0);
