// v4 alerts, run nightly from run.ps1 after build-tnuot. Prints "ALERT <text>" lines; run.ps1 sends them to his Telegram bot.
//   1. unusual charge: a new expense of at least 400 ₪ and 2.5× the merchant's usual, or a new merchant from 300 ₪
//   2. possible double charge: same card, merchant, amount, date and installment number, two different transactions
//   3. a category passed its monthly target (once per category per month)
//   4. on the 1st of the month: reminder to send the Excellence export, and which manual assets are older than 14 days
//   5. the One Zero sync (a Claude scheduled task, so it only runs while the Claude app is open) has not passed its check for more than 3 days:
//      once when it happens, then again every 7 days while it lasts
//   6. the bank reports a standing order on a card that is not in the "מנויים" tab (once per name)
//   7. planned charges (package 5, the "חיובים מתוכננים" tab of lib/planned.mjs, and column P of תנועות = the plan a row belongs to):
//      a. an expected charge or income that did not arrive some days after its date (once per expected date)
//      b. a new charge of a plan whose amount moved beyond the plan's tolerance (once per transaction)
//      A row that belongs to a plan is never "unusual" or "a new merchant" in alert 1. Without the tab nothing here runs.
// The categories in profile.json "privateCategories" are never mentioned. Alerts 4-6 depend on the features in the profile.
// The "הגדרות" tab (written by the settings sheet of the Telegram page) turns each alert on or off, sets the thresholds of 1,
// and can hide the amounts. A missing tab or value keeps the defaults below, which are the behaviour before the tab existed.
// State (seen ids, sent flags) is kept in the sheet, in the hidden tab "_מצב" (keys alerts.seen, alerts.sent), so it moves with the sheet.
// A sheet with no state yet takes over the old local file secrets/logs/alerts-state.json once (no alert is repeated);
// with neither, it is a first run: no alerts. --dry-run: prints the alerts, saves nothing.
import { getValues } from "./lib/sheets.mjs";
import { readState, writeState } from "./lib/state.mjs";
import { profile } from "./lib/profile.mjs";
import { LOGS, SECRETS } from "./lib/paths.mjs";
import { join } from "node:path";
import fs from "node:fs";
import { PLANNED_TAB, readPlanned, addDays } from "./lib/planned.mjs";
const DRY = process.argv.includes("--dry-run");
const STATE = join(LOGS, "alerts-state.json");
const SKIP = new Set(profile.privateCategories);
const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" }), cur = today.slice(0, 7);
let st = null, stateFrom = "none";
const kept = await readState();
if (kept["alerts.sent"] != null) { st = { seen: JSON.parse(kept["alerts.seen"] || "[]"), sent: JSON.parse(kept["alerts.sent"] || "{}") }; stateFrom = "sheet"; }
else if (fs.existsSync(STATE)) { st = JSON.parse(fs.readFileSync(STATE, "utf8")); stateFrom = "local_file"; }
const readSync = (name, key) => { // One Zero sync time and status: the later of the sheet and the local file
  let a = String(kept[key] ?? "").trim(), b = ""; try { b = fs.readFileSync(join(SECRETS, "onezero", name), "utf8").trim(); } catch {}
  return b > a ? b : a; };
const f = (n) => Math.round(n).toLocaleString("en-US");
const dmyToIso = (s) => { const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(String(s)); return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : String(s).slice(0, 10); };
const clean = (d) => String(d).replace(/^[\d\s\-\/\.\*#]+/, "").replace(/\s{2,}/g, " ").trim() || String(d);
const serialIso = (v) => typeof v === "number" ? new Date((v - 25569) * 86400000).toISOString().slice(0, 10) : dmyToIso(v);
const [tx, goals, assets, setRows, planRows] = await Promise.all([getValues("'תנועות'!A2:P"), getValues("'יעדים'!A2:D"), getValues("'נכסים'!A2:F"), getValues("'הגדרות'!A2:B").catch(() => []),
  getValues(`'${PLANNED_TAB}'!A2:R`).catch(() => [])]);
// the same keys, ranges and defaults as SETTINGS_ in dashboard-api/Api.gs
const SET_DEF = { alert_charge_min: [0, 100000, 400], alert_charge_ratio: [1, 20, 2.5], alert_new_merchant_min: [0, 100000, 300], alerts_show_amounts: true,
  alert_on_charge: true, alert_on_double: true, alert_on_target: true, alert_on_monthly: true, alert_on_sync: true, alert_on_standing: true,
  alert_on_planned_missing: true, alert_planned_grace_days: [1, 30, 7], alert_on_planned_change: true };
const setRaw = Object.fromEntries(setRows.filter((r) => r[0]).map((r) => [String(r[0]), r[1]]));
const SET = Object.fromEntries(Object.entries(SET_DEF).map(([k, d]) => {
  const v = setRaw[k];
  if (Array.isArray(d)) { const n = Number(v); return [k, v === "" || v == null || !isFinite(n) || n < d[0] || n > d[1] ? d[2] : n]; }
  return [k, v === "" || v == null ? d : v === true || String(v).toLowerCase() === "true"];
}));
const money = (n) => SET.alerts_show_amounts ? `${f(n)} ₪` : null;
const R = tx.filter((r) => r[0]).map((r) => ({ date: serialIso(r[0]), month: String(r[1]), source: String(r[2]), desc: String(r[3]), amt: Number(r[4]) || 0, type: String(r[5]), cat: String(r[6]), fixed: r[7] === "כן", id: String(r[9] ?? ""), inst: String(r[13] ?? ""), planned: String(r[15] ?? "").trim() }));
const E = R.filter((r) => r.type === "הוצאה" && r.amt < 0);
const out = [];
const state = st || { seen: [], sent: {} };
const seen = new Set(state.seen);
if (st) {
  const fresh = E.filter((r) => r.id && !seen.has(r.id) && !SKIP.has(r.cat));
  for (const r of fresh) {
    const prev = E.filter((x) => x.desc === r.desc && x.id !== r.id && seen.has(x.id)).map((x) => -x.amt).sort((a, b) => a - b);
    const med = prev.length ? prev[Math.floor(prev.length / 2)] : null, a = -r.amt;
    // a later payment of a purchase in installments is not news: only the first one can be "new" or "unusual"
    const later = /^\d+\/\d+$/.test(r.inst) && +r.inst.split("/")[0] > 1;
    // a charge she has as a planned one (a yearly insurance, the rent) is known, so never "unusual" (plan 5.3.7)
    if (SET.alert_on_charge && !later && !r.planned && ((med != null && a >= SET.alert_charge_min && a >= med * SET.alert_charge_ratio) || (med == null && a >= SET.alert_new_merchant_min)))
      out.push(`🔎 חיוב ${med == null ? "מבית עסק חדש" : "גבוה מהרגיל"}: ${clean(r.desc)}${money(a) ? `, ${money(a)}` : ""} (${r.source}, ${r.date.slice(8, 10)}/${r.date.slice(5, 7)})${med != null && money(med) ? `. בדרך כלל ${money(med)}` : ""}.`);
    const twin = E.find((x) => x.id !== r.id && x.desc === r.desc && x.amt === r.amt && x.date === r.date && x.source === r.source && x.inst === r.inst);
    if (SET.alert_on_double && twin && !state.sent[`dup|${[r.id, twin.id].sort().join("|")}`]) {
      state.sent[`dup|${[r.id, twin.id].sort().join("|")}`] = today;
      out.push(`⚠️ ייתכן חיוב כפול: ${clean(r.desc)}, ${money(a) ? money(a) + " " : ""}פעמיים ב-${r.date.slice(8, 10)}/${r.date.slice(5, 7)} (${r.source}). כדאי לבדוק מול חברת האשראי.`);
    }
  }
  // ---------- 7. planned charges ----------
  const plans = readPlanned(planRows), planBy = new Map();
  for (const p of plans) if (!planBy.has(p.name) || (p.active && !planBy.get(p.name).active)) planBy.set(p.name, p);
  const dm = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
  // b. the amount moved: a new expense (the "seen" mechanism of alert 1), or an income from the last 45 days (incomes are not in "seen")
  if (SET.alert_on_planned_change) {
    const newInc = R.filter((r) => r.type === "הכנסה" && r.amt > 0 && r.planned && r.id && !seen.has(r.id) && !SKIP.has(r.cat) && r.date >= addDays(today, -45));
    const done = new Set();
    for (const r of [...fresh, ...newInc]) {
      const p = planBy.get(r.planned), k = `planchg|${r.id}`;
      if (!r.planned || !p || !(p.amount > 0) || SKIP.has(p.cat) || state.sent[k] || done.has(`${p.name}|${r.month}`)) continue;
      // a bill paid in two parts is one bill: the month's total of the plan's rows of the same direction
      const a = Math.abs(R.filter((x) => x.planned === r.planned && x.month === r.month && x.type === r.type).reduce((s, x) => s + x.amt, 0));
      if (Math.abs(a - p.amount) <= p.amount * p.tol / 100 + 0.5) continue;
      state.sent[k] = today; done.add(`${p.name}|${r.month}`);
      const pct = Math.round((a - p.amount) / p.amount * 100);
      out.push(`📊 ${p.name} השתנה: ${money(a) ? `${money(a)} במקום בערך ${money(p.amount)} (${pct > 0 ? "+" : ""}${pct}%)` : `${pct > 0 ? "גבוה" : "נמוך"} ב-${Math.abs(pct)}% מהרגיל`}.`);
    }
  }
  // a. did not arrive: grace days after the expected date, with no row of the plan from a little before that date
  //    (the match is by description and amount on every account, so a bill that moved to another card still counts as arrived).
  //    Up to 120 days after the date: older is a plan that stopped, and the 120-day memory of state.sent cannot repeat it.
  if (SET.alert_on_planned_missing) {
    const early = { 1: 10, 2: 15, 3: 20, 12: 45 };
    for (const p of plans.filter((p) => p.active && p.next && !SKIP.has(p.cat))) {
      const k = `planmiss|${p.name}|${p.next}`;
      if (state.sent[k] || today <= addDays(p.next, SET.alert_planned_grace_days) || today > addDays(p.next, 120)) continue;
      const from = addDays(p.next, -(early[p.every] ?? 10 * p.every));
      if (R.some((r) => r.planned === p.name && r.date >= from)) continue;
      state.sent[k] = today;
      const amt = p.amount > 0 && money(p.amount) ? `, בערך ${money(p.amount)}` : "";
      out.push(p.kind === "income"
        ? `⏰ ההכנסה "${p.name}" לא התקבלה (הייתה צפויה ב-${dm(p.next)}${amt}). אולי היא עברה לחשבון אחר שעוד לא נקלט, או שכדאי לבדוק מול המשלם.`
        : `⏰ ${p.name} לא ירד החודש (היה צפוי ב-${dm(p.next)}${amt}). אולי הוראת הקבע בוטלה או שהחיוב עבר לאמצעי תשלום אחר שעוד לא נקלט?`);
    }
  }
  const spent = {}; for (const r of E.filter((r) => r.month === cur)) spent[r.cat] = (spent[r.cat] || 0) - r.amt;
  for (const g of goals.filter((g) => SET.alert_on_target && g[0] === "קטגוריה" && Number(g[3]) > 0 && !SKIP.has(g[1]))) {
    const k = `over|${cur}|${g[1]}`, t = Number(g[3]);
    if ((spent[g[1]] || 0) > t && !state.sent[k]) { state.sent[k] = today; out.push(`📈 ${g[1]} עבר את היעד החודשי${money(t) ? `: ${money(spent[g[1]])} מתוך ${money(t)}` : ""}.`); }
  }
  if (SET.alert_on_monthly && profile.features.holdings && today.slice(8, 10) === "01" && !state.sent[`month|${cur}`]) {
    state.sent[`month|${cur}`] = today;
    const latest = {}; for (const a of assets.filter((a) => a[0] && a[1])) { const k = `${a[1]}|${a[3]}`, d = serialIso(a[0]); if (!latest[k] || d > latest[k].d) latest[k] = { d, name: a[1], counted: a[5] !== "לא" }; }
    const old = Object.values(latest).filter((a) => a.counted && (Date.parse(today) - Date.parse(a.d)) / 86400000 > 14).map((a) => a.name);
    out.push(`🗓️ עדכון חודשי לדשבורד: לייצא מבית ההשקעות את "יתרות מקוונות" (Excel) ולשלוח ל-Claude.${old.length ? ` לא עודכנו מעל שבועיים: ${old.join(", ")}.` : ""}`);
  }
}
if (st && profile.features.oneZeroConnector) {
  const read = (n) => { try { return fs.readFileSync(join(SECRETS, "onezero", n), "utf8").trim(); } catch { return ""; } };
  const last = readSync("last-sync.txt", "onezero.lastSync").slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(last)) {
    const days = Math.round((Date.parse(today) - Date.parse(last)) / 86400000), k = `ozstale|${last}|${Math.floor((days - 4) / 7)}`;
    if (SET.alert_on_sync && days > 3 && !state.sent[k]) {
      state.sent[k] = today;
      const why = readSync("last-status.txt", "onezero.lastStatus"), recent = why.slice(0, 10) > last;
      const bad = /MISMATCH|NO_BALANCE/.test(why) && recent, expired = /EXPIRED/.test(why) && recent; // EXPIRED: onezero-sync.mjs --expired
      out.push(`🏦 העו"ש מ-One Zero לא סונכרן כבר ${days} ימים (הפעם האחרונה: ${last.slice(8, 10)}/${last.slice(5, 7)}). ` +
        (expired ? "החיבור ל-One Zero פג: לפתוח את Claude ולאשר את הקוד." :
          bad ? "הניסיון האחרון נעצר כי היתרה לא התאימה לתנועות. כדאי לבקש מ-Claude לבדוק." : 'המשימה "סנכרון ONE ZERO לדשבורד" רצה רק כשאפליקציית Claude פתוחה: לפתוח אותה, או להריץ את המשימה ידנית.'));
    }
  }
  try {
    const lowc = (x) => String(x).toLowerCase().replace(/\s+/g, " ").trim();
    const ins = JSON.parse(read("latest.json") || "{}").enriched?.insights?.customer?.insights ?? [];
    const names = [...new Set(ins.flatMap((i) => Object.keys(i.parameters?.amount_per_mandate_name ?? {})))];
    if (SET.alert_on_standing && names.length) {
      const known = (await getValues("'מנויים'!A2:A")).map((r) => lowc(r[0])).filter(Boolean);
      for (const n of names) {
        const k = `mandate|${lowc(n)}`;
        if (state.sent[k] || known.some((x) => lowc(n).includes(x) || x.includes(lowc(n)))) continue;
        state.sent[k] = today;
        out.push(`🔁 הבנק מזהה הוראת קבע בכרטיס שלא מופיעה במנויים בדשבורד: ${n}. אפשר לסמן אותה בכרטיס "מנויים" בלשונית תקציב.`);
      }
    }
  } catch {}
}
state.seen = E.map((r) => r.id).filter(Boolean);
for (const k of Object.keys(state.sent)) if (!k.startsWith("mandate|") && (Date.parse(today) - Date.parse(state.sent[k])) / 86400000 > 120) delete state.sent[k];
if (!DRY) {
  await writeState({ "alerts.seen": JSON.stringify(state.seen), "alerts.sent": JSON.stringify(state.sent) });
  try { fs.writeFileSync(STATE, JSON.stringify(state)); } catch {} // a readable local copy; the sheet is the one that counts
}
for (const line of out) console.log(`ALERT ${line}`);
console.log(`ALERTS_OK sent=${out.length} first_run=${st ? "no" : "yes"} state=${stateFrom}${DRY ? " dry_run" : ""}`);
