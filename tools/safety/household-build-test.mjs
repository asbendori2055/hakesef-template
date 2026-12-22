// Package 4 end to end, offline: the invented cash-flow demo (import-demo/cashflow-demo.csv, 18 months) goes through the B3 importer,
// then build-tnuot.mjs runs with a profile that turns the household on, twice. Checks the "חיובים מתוכננים" tab and column P of תנועות.
// Also: the same sheet with the household OFF writes no tab and leaves column P empty.
//   node tools/safety/household-build-test.mjs [--show]      --show prints the detected plans (invented data)
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PLANNED_TAB, readPlanned } from "../../lib/planned.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const demo = fileURLToPath(new URL("./import-demo/", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "mm-household-"));
const HOOK = new URL("./fake-sheets-hook.mjs", import.meta.url).href;
const DEMO = join(demo, "cashflow-demo.csv");
const demoMap = JSON.parse(readFileSync(join(demo, "import-map-demo.json"), "utf-8"));
let failed = 0;
const check = (name, ok, detail = "") => { if (!ok) failed++; console.log(`${ok ? "pass" : "FAIL"}  ${name}${!ok && detail ? `  (${detail})` : ""}`); };

const OZ = 'עו"ש One Zero', OT = 'עו"ש בנק נוסף';
const accounts = [
  { id: "oz", kind: "bank", source: OZ, institution: "oneZero" },
  { id: "bank2", kind: "bank", source: OT, institution: "otherBank" },
  { id: "isra1", kind: "card", company: "isracard", source: "ישראכרט 4821", last4: "4821", billing: "monthly", billingDay: 2, paidFrom: "oz" },
  { id: "isra2", kind: "card", company: "isracard", source: "ישראכרט 7350", last4: "7350", billing: "monthly", billingDay: 15, paidFrom: "bank2" },
  { id: "max", kind: "card", company: "max", source: "מקס 1596", last4: "1596", billing: "monthly", billingDay: 10, paidFrom: "oz" },
];
const mkProfile = (household) => { const p = join(dir, `profile-${household ? "on" : "off"}.json`);
  writeFileSync(p, JSON.stringify({ displayName: "דמו", root: dir, accounts, features: { household }, household: { car: true, dog: true }, privateCategories: [] })); return p; };
const ON = mkProfile(true), OFF = mkProfile(false);

// the live sources start after the demo ends (12/2026), so the whole history is imported
const LIVE = "2026-12-15";
let n = 0;
const card = (co, acct) => [`15/12/2026`, -0.37, "תנועה חיה לדוגמה", "", "", acct, `2026_${co}_${acct}_${++n}`, "", "", "", `t${n}`, "ILS"];
const tab = (rows) => ({ values: rows, formulas: rows, formatted: rows });
const tabs = { _moneyman: tab([["date"], card("isracard", 4821), card("isracard", 7350), card("max", 1596)]),
  "בנק": tab([["תאריך"], ["15/12/2026", -0.37, "תנועה חיה לדוגמה", "הוצאה", "עמלות בנק", 100, "2026-12", "oz"], ["15/12/2026", -0.37, "תנועה חיה לדוגמה", "הוצאה", "עמלות בנק", 100, "2026-12", "bank2"]]),
  "קטגוריות": tab([["בית עסק", "קטגוריה"]]), "תנועות": tab([]), "עדכניות": tab([]), "עקיפות": tab([["מזהה", "קטגוריה"]]) };
const fresh = join(dir, "sheet.json");
writeFileSync(fresh, JSON.stringify({ meta: { sheets: Object.keys(tabs).map((title, i) => ({ properties: { sheetId: i, title, index: i, gridProperties: { rowCount: 1000, columnCount: 26 } } })) }, tabs }));
const env = (profile, backup, persist) => ({ ...process.env, MONEYMAN_PROFILE: profile, SAFETY_BACKUP: backup, SAFETY_PERSIST: persist, HTTPS_PROXY: "http://127.0.0.1:9", HTTP_PROXY: "http://127.0.0.1:9", NO_PROXY: "" });
const node = (script, args, e) => spawnSync(process.execPath, ["--import", HOOK, join(root, script), ...args], { cwd: root, encoding: "utf-8", env: e });

// the import, with the completed mapping of import-test (one more closed card, one more category)
const live = Object.fromEntries(Object.keys(demoMap.live_start_override).map((k) => [k, LIVE]));
const map = { ...demoMap, live_start_override: live, sources: [...demoMap.sources, { method: "כאל", ident: "3307", target: "כאל 3307 (סגור)", historical: true }],
  categories: { ...demoMap.categories, "תרומות": "מתנות" } };
const MAP = join(dir, "map.json"); writeFileSync(MAP, JSON.stringify(map));
const imported = join(dir, "imported.json");
const im = node("import-history.mjs", ["--file", DEMO, "--map", MAP, "--write"], env(ON, fresh, imported));
check("import --write on the demo", im.status === 0 && /IMPORT_OK/.test(im.stdout), (im.stdout + im.stderr).split("\n").slice(-3).join(" | "));

const built1 = join(dir, "built-1.json"), built2 = join(dir, "built-2.json"), builtOff = join(dir, "built-off.json");
const b1 = node("build-tnuot.mjs", [], env(ON, imported, built1));
const status1 = (b1.stdout.match(/^TNUOT_OK.*$/m) || [""])[0];
check("build-tnuot with the household on: TNUOT_OK with planned counts", b1.status === 0 && /planned=\d+ planned_new=\d+ planned_rows=\d+/.test(status1), (b1.stdout + b1.stderr).split("\n").filter(Boolean).slice(-3).join(" | "));
const S1 = JSON.parse(readFileSync(built1, "utf-8")).tabs;
const ptab = S1[PLANNED_TAB]?.values ?? [];
const plans = readPlanned(ptab.slice(1));
const tn = (S1["תנועות"]?.values ?? []).slice(1);
if (process.argv.includes("--show")) for (const p of plans) console.log(`   ${p.name} | ${p.cat} | ${p.group} | every ${p.every} | ${p.amount} ±${p.tol}% | x${p.count} | next ${p.next} | ${p.method} | ${p.patternText}`);
const find = (pred) => plans.filter(pred);
const only = (name, pred, more = () => true) => { const f = find(pred); check(name, f.length === 1 && more(f[0]), JSON.stringify(f.map((p) => [p.name, p.every, p.count, p.amount, p.tol]))); return f[0]; };
check("the tab exists with its header and rows, all detected (זוהה)", ptab.length > 1 && ptab[0][0] === "שם" && plans.every((p) => p.status === "זוהה"));
only("rent by cheques, raised after a year: ONE monthly plan at the new amount", (p) => p.patternText.includes("שיק"), (p) => p.every === 1 && p.amount === 4450 && p.cat === "שכירות" && p.group === "דיור" && p.count === 18);
only("salary that moved from one bank to another: ONE monthly income", (p) => p.kind === "income", (p) => p.every === 1 && p.count === 18 && p.method === OZ);
only("arnona that moved from one card to another: ONE bi-monthly plan", (p) => p.cat === "ארנונה", (p) => p.every === 2 && p.count === 9);
only("electricity, bi-monthly, amount varies: detected with the wide tolerance", (p) => p.cat === "חשמל", (p) => p.every === 2 && p.tol === 40);
only("water, bi-monthly standing order", (p) => p.cat === "מים", (p) => p.every === 2);
only("internet, monthly", (p) => p.patternText.includes("נט גל"), (p) => p.every === 1 && p.count === 18);
only("cellular, monthly (its price changed once)", (p) => p.cat === "סלולר", (p) => p.every === 1);
only("compulsory car insurance, yearly", (p) => p.patternText.includes("חובה"), (p) => p.every === 12 && p.month === 9);
only("contents insurance, yearly", (p) => p.patternText.includes("תכולה"), (p) => p.every === 12);
check("no plan from a purchase in installments", !plans.some((p) => /מקיף|מחסני חשמל/.test(p.patternText)));
check("no plan from the card charges in the bank", !plans.some((p) => p.cat === "חיוב כרטיס אשראי"));
const withP = tn.filter((r) => r[15]);
check("column P: every row of a plan carries its name; no internal or installment row does", withP.length > 50 && withP.every((r) => plans.some((p) => p.name === r[15]) && r[13] === "" && (r[5] === "הוצאה" || r[5] === "הכנסה")));
check("column P: all 18 rent cheques carry the rent plan", tn.filter((r) => /^שיק/.test(r[3]) && r[15] === plans.find((p) => p.patternText.includes("שיק"))?.name).length === 18);
check("a planned expense is marked fixed (column H)", withP.filter((r) => r[4] < 0).every((r) => r[7] === "כן"));
check("column Q: the group of the category", tn.filter((r) => r[6] === "שכירות").every((r) => r[16] === "דיור"));
const meCell = (S) => { const r = (S["_מצב"]?.values ?? []).find((r) => r[0] === "profile.me"); try { return JSON.parse(r[1]); } catch { return {}; } };
check("_מצב profile.me carries household (on, car, dog)", JSON.stringify(meCell(S1).household) === '{"on":true,"housing":null,"car":true,"dog":true}', JSON.stringify(meCell(S1)));

// a second night on its own output: nothing doubles, her edits stay
const edited = JSON.parse(readFileSync(built1, "utf-8"));
const pv = edited.tabs[PLANNED_TAB].values;
const iA = pv.findIndex((r) => r[2] === "ארנונה"), iW = pv.findIndex((r) => r[2] === "מים");
pv[iA][0] = "ארנונה גבעת אלונים"; pv[iA][10] = "כן"; pv[iW][10] = "לא";
edited.tabs[PLANNED_TAB] = tab(pv);
const e1 = join(dir, "edited.json"); writeFileSync(e1, JSON.stringify(edited));
const b2 = node("build-tnuot.mjs", [], env(ON, e1, built2));
const S2 = JSON.parse(readFileSync(built2, "utf-8")).tabs, pv2 = S2[PLANNED_TAB].values, tn2 = S2["תנועות"].values.slice(1);
check("second night: same number of plans (no duplicate)", b2.status === 0 && pv2.length === pv.length, `${pv2.length} vs ${pv.length}`);
check("second night: her name and 'כן' stay, and the rows carry her name", pv2.some((r) => r[0] === "ארנונה גבעת אלונים" && r[10] === "כן") && tn2.filter((r) => r[15] === "ארנונה גבעת אלונים").length === 9);
check("second night: the refused water plan stays refused and its rows carry no plan", pv2.some((r) => r[2] === "מים" && r[10] === "לא") && !tn2.some((r) => r[6] === "מים" && r[15]));
check("second night: תנועות has the same rows", tn2.length === tn.length);

// the same sheet with the household off: no tab, column P empty, status line without planned counts
const bo = node("build-tnuot.mjs", [], env(OFF, imported, builtOff));
const SO = JSON.parse(readFileSync(builtOff, "utf-8")).tabs;
check("household off: no planned tab, column P empty, no 'planned' in the status, profile.me without household",
  bo.status === 0 && !SO[PLANNED_TAB] && SO["תנועות"].values.slice(1).every((r) => r[15] === "") && !/planned=/.test(bo.stdout) && meCell(SO).names && !("household" in meCell(SO)));
check("household off: the same rows as on, apart from columns H and P", SO["תנועות"].values.length === S1["תנועות"].values.length);

console.log(`\n${failed ? `${failed} FAILED` : "all passed"} (${plans.length} plans detected on the demo)`);
process.exit(failed ? 1 : 0);
