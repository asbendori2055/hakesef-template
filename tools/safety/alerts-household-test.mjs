// Acceptance test of package 5 (household alerts), on invented data only: builds small fake sheets with a "חיובים מתוכננים" tab
// and column P of תנועות, runs alerts.mjs on them offline (fake-sheets), and checks the alerts it prints.
// Dates are relative to today, so the test works on any day. A real (not dry) run is used where a second night matters:
// the state it writes goes to the fake sheet (SAFETY_PERSIST), and the second run starts from that copy.
//   node tools/safety/alerts-household-test.mjs        prints one line per check; exit code 1 if any failed
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PLANNED_TAB, PLANNED_HEAD } from "../../lib/planned.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "mm-alerts-hh-"));
const HOOK = new URL("./fake-sheets-hook.mjs", import.meta.url).href;
const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" });
const add = (iso, n) => new Date(Date.parse(iso) + n * 86400000).toISOString().slice(0, 10);
const profile = { displayName: "דמו", root: dir, accounts: [{ id: "b", kind: "bank", source: 'עו"ש לדוגמה' }], features: { household: true }, privateCategories: ["פרטי לדוגמה"] };
writeFileSync(join(dir, "profile.json"), JSON.stringify(profile));

let n = 0;
// a תנועות row (A-P): date, month, source, desc, amount, type, cat, fixed, note, id, tags, parent, bill, inst, buy, planned
const tx = (date, amt, desc, cat, planned = "", source = "ישראכרט") => {
  const id = `t${++n}`;
  return [date, date.slice(0, 7), source, desc, amt, amt < 0 ? "הוצאה" : "הכנסה", cat, "כן", "", id, "", "", date, "", "", planned];
};
// a plan row (A-R)
const plan = (name, cat, cadence, amount, next, kind = "הוצאה", tol = 15) =>
  [name, "", cat, cadence, amount, tol, +next.slice(8, 10), "", "", name, "כן", "", kind, add(next, -30), next, 6, "ידני", today];
const tab = (rows) => ({ values: rows, formulas: rows, formatted: rows });

/** one night: old rows are already seen, fresh ones are new. Returns { lines, persisted } */
function night({ old = [], fresh = [], plans = null, settings = {}, from = null, real = false }) {
  const file = join(dir, `s${++n}.json`), persist = join(dir, `p${n}.json`);
  if (!from) {
    const names = ["תנועות", "יעדים", "נכסים", "הגדרות", "_מצב", ...(plans ? [PLANNED_TAB] : [])];
    const state = [["מפתח", "ערך", "עודכן"], ["alerts.seen", JSON.stringify(old.map((r) => r[9])), ""], ["alerts.sent", "{}", ""]];
    const sheet = {
      meta: { sheets: names.map((title, i) => ({ properties: { sheetId: i, title, index: i } })) },
      tabs: { "תנועות": tab([["תאריך"], ...old, ...fresh]), "יעדים": tab([["סוג"]]), "נכסים": tab([["תאריך"]]),
        "הגדרות": tab([["מפתח", "ערך"], ...Object.entries(settings)]), "_מצב": tab(state) },
    };
    if (plans) sheet.tabs[PLANNED_TAB] = tab([PLANNED_HEAD, ...plans]);
    writeFileSync(file, JSON.stringify(sheet));
  }
  const r = spawnSync(process.execPath, ["--import", HOOK, join(root, "alerts.mjs"), ...(real ? [] : ["--dry-run"])], {
    cwd: root, encoding: "utf-8",
    env: { ...process.env, MONEYMAN_PROFILE: join(dir, "profile.json"), MONEYMAN_SECRETS: join(dir, "secrets"), SAFETY_BACKUP: from || file,
      ...(real ? { SAFETY_PERSIST: persist } : {}), HTTPS_PROXY: "http://127.0.0.1:9" },
  });
  const out = String(r.stdout).split("\n");
  if (r.status !== 0 || !out.some((l) => l.startsWith("ALERTS_OK"))) return { lines: [`RUN FAILED ${r.status}: ${String(r.stderr).split("\n").find((l) => /Error/.test(l)) ?? ""}`], persisted: null };
  return { lines: out.filter((l) => l.startsWith("ALERT ")).map((l) => l.slice(6).trim()), persisted: real && existsSync(persist) ? persist : null };
}

let failed = 0, count = 0;
const check = (name, ok, got) => { count++; if (!ok) failed++; console.log(`${ok ? "pass" : "FAIL"}  ${name}${ok ? "" : `  (got: ${JSON.stringify(got)})`}`); };
const miss = (ls) => ls.filter((l) => l.startsWith("⏰")), chg = (ls) => ls.filter((l) => l.startsWith("📊")), unusual = (ls) => ls.filter((l) => l.startsWith("🔎"));

const late = add(today, -10); // expected 10 days ago: late with the default 7 grace days
const arnona = () => ({ old: [tx(add(late, -31), -450, "עיריית דוגמה ארנונה", "ארנונה", "ארנונה")], plans: [plan("ארנונה", "ארנונה", "חודשי", 450, late)] });

// (a) a monthly plan whose charge did not come: one alert, and none on the next night
{
  const a1 = night({ ...arnona(), real: true });
  check("(a) a monthly charge that did not arrive: exactly one alert", a1.lines.length === 1 && miss(a1.lines).length === 1 && a1.lines[0].includes("ארנונה") && a1.lines[0].includes("לא ירד"), a1.lines);
  check("…it says when it was expected, and the amount (amounts on by default)", a1.lines[0]?.includes(`${late.slice(8, 10)}/${late.slice(5, 7)}`) && a1.lines[0]?.includes("450 ₪"), a1.lines);
  const a2 = a1.persisted ? night({ from: a1.persisted, real: true }) : { lines: ["no persisted state"] };
  check("…a second night (with the state the first one saved): no alert", a2.lines.length === 0, a2.lines);
}
// (b) the same bill arrived on another card (other source, same P): no "did not arrive"
{
  const b = arnona(); b.old.push(tx(add(late, -1), -450, "ארנונה דוגמה הוראת קבע", "ארנונה", "ארנונה", "מקס"));
  const r = night(b);
  check("(b) the bill arrived on another card (same plan in column P): no 'did not arrive'", miss(r.lines).length === 0 && r.lines.length === 0, r.lines);
}
// (c) a charge 60% above the plan: one "changed" alert, none on the next night
const water = (amt) => ({ old: [tx(add(today, -40), -200, "תאגיד מים לדוגמה", "מים", "מים")], fresh: [tx(add(today, -1), amt, "תאגיד מים לדוגמה", "מים", "מים")],
  plans: [plan("מים", "מים", "חודשי", 200, add(today, 20))] });
{
  const c1 = night({ ...water(-320), real: true });
  check("(c) a charge 60% above the plan: exactly one 'changed' alert", c1.lines.length === 1 && chg(c1.lines).length === 1 && c1.lines[0].includes("מים") && c1.lines[0].includes("+60%"), c1.lines);
  check("…with both amounts", c1.lines[0]?.includes("320 ₪") && c1.lines[0]?.includes("200 ₪"), c1.lines);
  const c2 = c1.persisted ? night({ from: c1.persisted, real: true }) : { lines: ["no persisted state"] };
  check("…a second night: no alert", c2.lines.length === 0, c2.lines);
  const low = night(water(-120));
  check("…a charge 40% below: one alert that says so", chg(low.lines).length === 1 && low.lines[0].includes("-40%"), low.lines);
}
// (d) within the tolerance
{
  const d = night(water(-215));
  check("(d) a charge within the plan's tolerance (+7.5% of 15%): no alert", d.lines.length === 0, d.lines);
}
// (e) a yearly known charge with P set, large: never "unusual" / "new merchant"
{
  const ins = (p) => ({ fresh: [tx(add(today, -1), -3200, "ביטוח רכב לדוגמה", "ביטוח רכב", p)], plans: [plan("ביטוח רכב", "ביטוח רכב", "שנתי", 3200, add(today, 364))] });
  const e = night(ins("ביטוח רכב"));
  check("(e) a known yearly charge (column P set), 3,200 ₪ from a 'new merchant': no 'unusual' alert", unusual(e.lines).length === 0 && e.lines.length === 0, e.lines);
  const ctl = night(ins(""));
  check("…the same row without a plan does get the 'new merchant' alert (the test is real)", unusual(ctl.lines).length === 1, ctl.lines);
}
// (f) switches off
{
  const both = { old: [...arnona().old, ...water(-320).old], fresh: water(-320).fresh, plans: [...arnona().plans, ...water(-320).plans] };
  const on = night(both);
  check("(f) control: with the switches on, both alerts", miss(on.lines).length === 1 && chg(on.lines).length === 1, on.lines);
  const off = night({ ...both, settings: { alert_on_planned_missing: false, alert_on_planned_change: false } });
  check("…with alert_on_planned_missing and alert_on_planned_change off: none", off.lines.length === 0, off.lines);
}
// (g) grace days
{
  const soon = add(today, -3), g = { old: [tx(add(soon, -31), -450, "עיריית דוגמה ארנונה", "ארנונה", "ארנונה")], plans: [plan("ארנונה", "ארנונה", "חודשי", 450, soon)] };
  check("(g) expected 3 days ago, 7 grace days: not late yet, no alert", night(g).lines.length === 0, night(g).lines);
  const g2 = night({ ...g, settings: { alert_planned_grace_days: 2 } });
  check("…with alert_planned_grace_days = 2: one alert", miss(g2.lines).length === 1, g2.lines);
  const g3 = night({ ...arnona(), settings: { alert_planned_grace_days: 10 } });
  check("…10 days late with 10 grace days (today must be after next + grace): no alert", g3.lines.length === 0, g3.lines);
  const g4 = night({ ...arnona(), settings: { alert_planned_grace_days: 99 } });
  check("…a grace value out of range (99) falls back to 7: one alert", miss(g4.lines).length === 1, g4.lines);
}
// (h) an income plan (salary) late
{
  const h = night({ old: [tx(add(late, -31), 9000, "משכורת חברה לדוגמה", "משכורת", "משכורת", 'עו"ש לדוגמה')], plans: [plan("משכורת", "משכורת", "חודשי", 9000, late, "הכנסה")] });
  check("(h) a salary that did not come in: one alert, in income wording", h.lines.length === 1 && h.lines[0].includes('ההכנסה "משכורת" לא התקבלה') && !h.lines[0].includes("ירד"), h.lines);
  const h2 = night({ old: [tx(add(late, -31), 9000, "משכורת חברה לדוגמה", "משכורת", "משכורת", 'עו"ש לדוגמה'), tx(add(late, 1), 9000, "משכורת חברה לדוגמה", "משכורת", "משכורת", 'עו"ש בנק אחר לדוגמה')],
    plans: [plan("משכורת", "משכורת", "חודשי", 9000, late, "הכנסה")] });
  check("…the salary that moved to another bank (same plan): no alert", h2.lines.length === 0, h2.lines);
  const h3 = night({ old: [tx(add(today, -35), 9000, "משכורת חברה לדוגמה", "משכורת", "משכורת", 'עו"ש לדוגמה')], fresh: [tx(add(today, -2), 7000, "משכורת חברה לדוגמה", "משכורת", "משכורת", 'עו"ש לדוגמה')],
    plans: [plan("משכורת", "משכורת", "חודשי", 9000, add(today, 28), "הכנסה")], real: true });
  check("…a salary that came in 22% lower: one 'changed' alert", h3.lines.length === 1 && chg(h3.lines).length === 1 && h3.lines[0].includes("-22%"), h3.lines);
  const h4 = h3.persisted ? night({ from: h3.persisted, real: true }) : { lines: ["no persisted state"] };
  check("…and not again on the next night", h4.lines.length === 0, h4.lines);
}
// (i) amounts hidden
{
  const hide = { alerts_show_amounts: false };
  const i1 = night({ ...arnona(), settings: hide }), i2 = night({ ...water(-320), settings: hide });
  check("(i) alerts_show_amounts = false: the 'did not arrive' alert has no amount", miss(i1.lines).length === 1 && !/₪|450/.test(i1.lines[0]), i1.lines);
  check("…and the 'changed' alert says only the percentage", chg(i2.lines).length === 1 && !/₪|320|200/.test(i2.lines[0]) && i2.lines[0].includes("גבוה ב-60%"), i2.lines);
}
// (j) private categories are never named
{
  const p = { old: [tx(add(late, -31), -450, "משהו פרטי", "פרטי לדוגמה", "פרטי")], fresh: [tx(add(today, -1), -900, "משהו פרטי", "פרטי לדוגמה", "פרטי")],
    plans: [plan("פרטי", "פרטי לדוגמה", "חודשי", 450, late)] };
  check("(j) a plan in a private category: neither 'did not arrive' nor 'changed'", night(p).lines.length === 0, night(p).lines);
}
// (k) without the tab, P empty: the old alerts as before
{
  const k = night({ old: [tx(add(today, -40), -100, "חנות לדוגמה", "קניות")], fresh: [tx(add(today, -1), -900, "חנות לדוגמה", "קניות")] });
  check("(k) no planned tab: the 'unusual charge' alert as before, nothing else", k.lines.length === 1 && unusual(k.lines).length === 1, k.lines);
}

rmSync(dir, { recursive: true, force: true });
console.log(failed ? `\n${failed} of ${count} check(s) FAILED` : `\nall ${count} checks passed`);
process.exit(failed ? 1 : 0);
