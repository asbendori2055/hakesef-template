// Package 4 (household): the recurring-charge detection and the "חיובים מתוכננים" tab, on invented data. Offline, no sheet.
//   node tools/safety/household-test.mjs
// One check per detection case of the plan (section 5 and row B6 of section 14), plus matching and the tab merge.
import { detect, matchPlan, mergeTab, readPlanned, keyOf, PLANNED_HEAD, monthly, upcoming, CHEQUE_KEY } from "../../lib/planned.mjs";

let pass = 0, fail = 0;
const check = (name, ok, extra = "") => { if (ok) pass++; else fail++; console.log(`${ok ? "PASS" : "FAIL"} ${name}${!ok && extra ? ` :: ${extra}` : ""}`); };

const FIXED = new Set(["שכירות", "ארנונה", "חשמל", "מים", "גז", "ועד בית", "אינטרנט וטלוויזיה", "ביטוח דירה", "ביטוח רכב", "טסט ורישוי", "ביטוח ורישוי חיות מחמד", "מנויים ודיגיטל", "סלולר", "משכורת"]);
const GROUP = { "שכירות": "דיור", "ארנונה": "דיור", "חשמל": "דיור", "מים": "דיור", "ביטוח רכב": "רכב", "טסט ורישוי": "רכב", "ביטוח ורישוי חיות מחמד": "חיות מחמד", "משכורת": "הכנסות", "סופר": "שוטף", "מנויים ודיגיטל": "שוטף" };
const opts = { today: "2026-12-21", fixedCat: (c) => FIXED.has(c), groupOf: (c) => GROUP[c] || "" };
let n = 0;
const row = (iso, desc, amount, cat, source, extra = {}) => ({ d: { iso, month: iso.slice(0, 7) }, desc, amount, cat, source, type: amount < 0 ? "הוצאה" : "הכנסה", inst: "", id: `t${++n}`, ...extra });
const months = (from, count, step = 1) => { const out = []; let y = +from.slice(0, 4), m = +from.slice(5, 7) - 1; for (let i = 0; i < count; i++) { out.push(`${y}-${String(m + 1).padStart(2, "0")}`); m += step; y += Math.floor(m / 12); m %= 12; } return out; };

const R = [];
// 1. a bill that moved from one card to another: same description, 4 months on Isracard, then 4 on Max
months("2026-05", 4).forEach((m) => R.push(row(`${m}-05`, "פרטנר תקשורת", -119.9, "אינטרנט וטלוויזיה", "ישראכרט")));
months("2026-09", 4).forEach((m) => R.push(row(`${m}-07`, "פרטנר תקשורת", -119.9, "אינטרנט וטלוויזיה", "מקס")));
// 2. electricity: bi-monthly from the bank (standing order), then the same bill on a card with another description
months("2026-01", 3, 2).forEach((m, i) => R.push(row(`${m}-14`, "חברת החשמל הוראת קבע", -(410 + i * 60), "חשמל", 'עו"ש')));
months("2026-07", 3, 2).forEach((m, i) => R.push(row(`${m}-16`, "חשמל לישראל 0423", -(380 + i * 90), "חשמל", "מקס")));
// 3. salary that moved from one bank to another, with another description
months("2025-12", 6).forEach((m) => R.push(row(`${m}-09`, "משכורת אקמה", 11850, "משכורת", 'עו"ש One Zero')));
months("2026-06", 7).forEach((m) => R.push(row(`${m}-10`, "מ.ע. אקמה בעמ", 12100, "משכורת", 'עו"ש בנק נוסף')));
// 4. rent by cheques (no name), next to cheques of other amounts
months("2026-01", 12).forEach((m, i) => R.push(row(`${m}-01`, `שיק ${1001 + i}`, -4600, "לא מסווג", 'עו"ש בנק נוסף')));
R.push(row("2026-03-12", "שיק 2001", -850, "לא מסווג", 'עו"ש בנק נוסף'), row("2026-08-20", "שיק 2002", -1300, "לא מסווג", 'עו"ש בנק נוסף'));
// 5. arnona, bi-monthly, almost the same amount
months("2026-01", 6, 2).forEach((m, i) => R.push(row(`${m}-10`, "עיריית תל אביב יפו ארנונה", -(620 + (i % 2) * 8), "ארנונה", 'עו"ש')));
// 6. car insurance, yearly (two years, in March)
R.push(row("2025-03-03", "הראל ביטוח רכב", -3400, "ביטוח רכב", "ישראכרט"), row("2026-03-04", "הראל ביטוח רכב", -3550, "ביטוח רכב", "ישראכרט"));
// 7. water, bi-monthly, amount varies by 30%: still a planned charge, with a wide tolerance
months("2026-02", 6, 2).forEach((m, i) => R.push(row(`${m}-20`, "מי אביבים", -[180, 240, 150, 210, 260, 190][i], "מים", 'עו"ש')));
// 8. supermarket several times a month: a habit, not a planned charge
months("2026-01", 12).forEach((m) => [3, 11, 19, 26].forEach((d) => R.push(row(`${m}-${String(d).padStart(2, "0")}`, "שופרסל דיל", -(300 + d), "סופר", "מקס"))));
// 9. a purchase in installments: never a planned charge
months("2026-01", 10).forEach((m, i) => R.push(row(`${m}-15`, "מחשבים בעמ", -400, "קניות כלליות ואונליין", "מקס", { inst: `${i + 1}/10` })));
// 10. a subscription that ended half a year ago
months("2025-10", 5).forEach((m) => R.push(row(`${m}-02`, "NETFLIX.COM", -49.9, "מנויים ודיגיטל", "ישראכרט")));
// 11. an internal card charge in the bank: never
months("2026-01", 12).forEach((m) => R.push({ ...row(`${m}-10`, "ישראכרט חיוב", -3000, "חיוב כרטיס אשראי", 'עו"ש'), type: "כרטיס" }));

const D = detect(R, opts);
const by = (pred) => D.filter(pred);
const one = (name, pred) => { const f = by(pred); check(name, f.length === 1, JSON.stringify(f.map((d) => [d.name, d.every, d.count, d.amount]))); return f[0]; };

check("keyOf: digits and standing-order words do not change the key", keyOf("חברת החשמל הוראת קבע 0423") === keyOf("חברת החשמל"));
check("keyOf: every cheque has one key", keyOf("שיק 1001") === CHEQUE_KEY && keyOf("צ'ק 77") === CHEQUE_KEY && keyOf("שיקמה") !== CHEQUE_KEY);
const p1 = one("1 bill moved from card to card: ONE monthly charge", (d) => d.patterns.includes(keyOf("פרטנר תקשורת")));
check("1 ... counted on both cards (8 months), method = the card it is on now", p1?.every === 1 && p1.count === 8 && p1.method === "מקס");
const p2 = one("2 bill moved from the bank to a card (other description): ONE bi-monthly charge", (d) => d.cat === "חשמל");
check("2 ... bi-monthly, 6 bills, both descriptions in the pattern, wide tolerance", p2?.every === 2 && p2.count === 6 && p2.patterns.length === 2 && p2.tol === 40, JSON.stringify(p2));
const p3 = one("3 salary moved from one bank to another: ONE monthly income", (d) => d.kind === "income");
check("3 ... 13 months, named by its category, source = the new bank", p3?.every === 1 && p3.count === 13 && p3.name === "משכורת" && p3.method === 'עו"ש בנק נוסף', JSON.stringify(p3));
const p4 = one("4 rent by cheques: one monthly series of the same amount", (d) => d.patterns.includes(CHEQUE_KEY));
check("4 ... named rent, group housing, amount 4600; the other cheques are not a series", p4?.name === "שכירות (שיקים)" && p4.cat === "שכירות" && p4.amount === 4600 && p4.every === 1 && p4.count === 12, JSON.stringify(p4));
const p5 = one("5 arnona bi-monthly", (d) => d.cat === "ארנונה");
check("5 ... every 2 months, 6 times, ~620, next in 2027-01", p5?.every === 2 && p5.count === 6 && Math.abs(p5.amount - 624) < 10 && p5.next.startsWith("2027-01"), JSON.stringify(p5));
const p6 = one("6 yearly car insurance", (d) => d.cat === "ביטוח רכב");
check("6 ... yearly, month 3, next 2027-03", p6?.every === 12 && p6.month === 3 && p6.next.startsWith("2027-03"), JSON.stringify(p6));
const p7 = one("7 water with amounts that vary 30%: detected with the wide tolerance", (d) => d.cat === "מים");
check("7 ... bi-monthly, tolerance 40", p7?.every === 2 && p7.tol === 40);
check("8 supermarket several times a month: not a planned charge", by((d) => d.cat === "סופר").length === 0);
check("9 installments: not a planned charge", by((d) => d.cat === "קניות כלליות ואונליין").length === 0);
check("10 a subscription that ended: not suggested", by((d) => d.cat === "מנויים ודיגיטל").length === 0);
check("11 internal card charge: not a planned charge", by((d) => d.cat === "חיוב כרטיס אשראי").length === 0);
check("nothing else detected (7 series)", D.length === 7, D.map((d) => d.name).join(", "));

// ---------- the tab ----------
const tab = mergeTab([], D, R, { today: opts.today, stamp: "2026-12-21 22:00" });
check("new tab: one row per detected series, all 'זוהה', 18 columns", tab.length === D.length && tab.every((r) => r.length === PLANNED_HEAD.length && r[10] === "זוהה"));
const plans = readPlanned(tab);
// matching: a new electricity bill on a third card, a new cheque of the rent, a cheque of another amount
const nE = row("2027-01-15", "חברת החשמל לישראל", -455, "חשמל", "ישראכרט");
const nC = row("2027-01-01", "שיק 1013", -4600, "לא מסווג", 'עו"ש בנק נוסף'), oC = row("2027-01-05", "שיק 3001", -700, "לא מסווג", 'עו"ש בנק נוסף');
const nS = row("2027-01-10", "מ.ע. אקמה בעמ", 12100, "משכורת", 'עו"ש בנק נוסף');
check("match: the electricity bill on a third card belongs to the same plan", matchPlan(nE, plans)?.cat === "חשמל");
check("match: next rent cheque -> rent; a cheque of another amount -> nothing", matchPlan(nC, plans)?.name === "שכירות (שיקים)" && matchPlan(oC, plans) === null);
check("match: salary in the new bank -> the salary plan; an expense never matches an income plan", matchPlan(nS, plans)?.kind === "income" && matchPlan({ ...nS, amount: -12100, type: "הוצאה" }, plans) === null);
check("match: an installment payment never matches", matchPlan({ ...nE, inst: "2/3" }, plans) === null);

// her edits survive: she confirmed arnona and renamed it, refused the water, and wrote rent by hand before any detection
const edited = tab.map((r) => r.slice());
const iA = edited.findIndex((r) => r[2] === "ארנונה"), iW = edited.findIndex((r) => r[2] === "מים");
edited[iA][0] = "ארנונה דירה"; edited[iA][10] = "כן"; edited[iA][4] = 650;
edited[iW][10] = "לא";
const again = mergeTab(readPlanned(edited), D, R.map((x) => ({ ...x, planned: matchPlan(x, readPlanned(edited).filter((p) => p.active))?.name || "" })), { today: opts.today, stamp: "x" });
check("re-run: same number of rows (no duplicate of a row she edited)", again.length === tab.length, `${again.length} vs ${tab.length}`);
const a2 = again.find((r) => r[2] === "ארנונה");
check("re-run: her name, status and amount stay; last/next are refreshed", a2[0] === "ארנונה דירה" && a2[10] === "כן" && a2[4] === 650 && a2[13] && a2[14] > opts.today, JSON.stringify(a2));
check("re-run: the refused one stays refused", again.find((r) => r[2] === "מים")[10] === "לא");
const manual = [["שכירות", "דיור", "שכירות", "חודשי", 4600, 3, 1, "", "שיק", "שיק", "כן", "2027-08-31"]];
const withManual = mergeTab(readPlanned(manual), D, R, { today: opts.today });
check("a rent plan she wrote by hand (pattern שיק) absorbs the detected cheques: no second rent row", withManual.filter((r) => r[2] === "שכירות").length === 1 && withManual[0][0] === "שכירות");
// a detected charge that stopped
const stale = [["Spotify", "", "מנויים ודיגיטל", "חודשי", 20, 15, 3, "", "ישראכרט", "spotify", "זוהה", "", "הוצאה", "2026-05-03", "2026-06-03", 6, "זוהה", ""]];
check("a detected charge more than a cycle late becomes 'הסתיים'", mergeTab(readPlanned(stale), [], [], { today: opts.today })[0][10] === "הסתיים");
// numbers for the dashboard
check("monthly equivalent: yearly / 12, bi-monthly / 2", Math.abs(monthly(readPlanned([["x", "", "", "שנתי", 1200]])[0]) - 100) < 1e-9 && monthly(readPlanned([["x", "", "", "דו-חודשי", 600]])[0]) === 300);
check("upcoming 30 days: by date, only active", upcoming(plans, "2026-12-21").every((p, i, a) => p.active && (!i || a[i - 1].next <= p.next)) && upcoming(plans, "2026-12-21").length >= 2);

// rent by cheques that went up after a year: one series, at the new amount
{
  const rr = months("2025-11", 14).map((m, i) => row(`${m}-01`, `שיק ${3001 + i}`, i < 10 ? -4300 : -4450, "לא מסווג", 'עו"ש'));
  const f = detect(rr, opts);
  check("rent cheques raised by 3.5%: ONE monthly series at 4450, all 14 cheques in it", f.length === 1 && f[0].amount === 4450 && f[0].count === 14 && f[0].ids.length === 14, JSON.stringify(f.map((d) => [d.name, d.amount, d.count])));
}

// the dashboard's demo sets (empty, sparse, full): no crash; nothing on an empty sheet
{
  const { readFileSync } = await import("node:fs"), vm = await import("node:vm");
  for (const ds of ["empty", "sparse", "full"]) {
    const w = { location: { search: `?data=${ds}` }, console: { log() {}, warn() {} }, setTimeout }; w.window = w; vm.createContext(w);
    for (const f of ["datasets.js", "mock.js"]) vm.runInContext(readFileSync(new URL(`../../dashboard/preview/${f}`, import.meta.url), "utf-8"), w);
    const d = JSON.parse(JSON.stringify(w.__PREVIEW_MOCK__.getData()));
    const rows = d.rows.map((r) => ({ d: { iso: r[0], month: r[1] }, source: r[2], desc: r[3], amount: r[4], type: r[5], cat: r[6], id: r[9], parent: r[11], inst: r[13] || "" }));
    let found; try { found = detect(rows, opts); } catch (e) { found = e; }
    check(`demo set ${ds}: detection runs (${Array.isArray(found) ? found.length : "error"} series on ${rows.length} rows)`, Array.isArray(found) && (ds !== "empty" || found.length === 0), String(found));
    if (process.argv.includes("--show") && Array.isArray(found)) for (const p of found) console.log(`   ${ds}: ${p.name} | ${p.cat} | every ${p.every} | x${p.count} | ${p.method}`);
  }
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
