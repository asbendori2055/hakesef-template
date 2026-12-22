// "המערכת הלומדת": learns his spending habits from "תנועות", adjusts the targets in "יעדים" that are in automatic mode,
// and every 14 days writes a report of insights and questions to the "תובנות" tab (the dashboard shows it).
// Writes only through the service account. Prints no amounts, no descriptions and no secrets: one status line only.
//
// Usage: node learn.mjs [--force]      runs nightly from run.ps1; writes a report on every second Sunday from 13.12.2026.
//
// Learning, per category in automatic mode ("מצב" = "אוטומטי" in יעדים, column G):
//   baseline = the last 6 complete months, without months that have an "אירוע" (a planned special event)
//              and without transactions he marked "חד-פעמי" in the answer column of "תובנות".
//   one spike month is capped at 3x the mean of the other months (a one-off purchase does not set the habit).
//   learned  = 90% of that robust monthly mean, rounded to 10 (a tight target, by his request).
//   new target = halfway between the current target and the learned one, at most 30% change per report.
// Manual rows ("ידני") are never changed; the learned value is still written to column F for comparison.
import { api, getValues, enc } from "./lib/sheets.mjs";

const force = process.argv.includes("--force");
const noAdjust = process.argv.includes("--no-adjust"); // first run: report only, keep the targets he just got
const GOALS = "יעדים", INS = "תובנות";
const EVERY_DAYS = 14;
// v4: the report runs on fixed Sundays, every 14 days from Sunday 13.12.2026, and covers the 14 days before (Sunday to Saturday).
const ANCHOR = "2026-12-13";

const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" });
const ym = (iso) => iso.slice(0, 7);
const addM = (m, k) => { let y = +m.slice(0, 4), mo = +m.slice(5, 7) - 1 + k; y += Math.floor(mo / 12); mo = ((mo % 12) + 12) % 12; return `${y}-${String(mo + 1).padStart(2, "0")}`; };
const dmyToIso = (s) => { const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(String(s)); return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : String(s).slice(0, 10); };
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
const r10 = (x) => Math.round(x / 10) * 10;
const f = (n) => Math.round(n).toLocaleString("en-US");
const subName = (d) => String(d).replace(/[*\/]/g, " ").split(/\s+/).filter((w) => /^[A-Za-zא-ת]{2,}$/.test(w) && !/^(US|COM|IL|ANTHROPIC\.COM)$/i.test(w)).slice(0, 3).join(" ").toUpperCase() || String(d);
const clean = (d) => String(d).replace(/^[\d\s\-\/\.\*#]+/, "").replace(/\s{2,}/g, " ").trim() || String(d);

// ---------- read ----------
const meta = await api("?fields=sheets.properties(title)");
const have = new Set(meta.sheets.map((s) => s.properties.title));
if (!have.has(INS)) {
  await api(":batchUpdate", "POST", { requests: [{ addSheet: { properties: { title: INS, rightToLeft: true, gridProperties: { frozenRowCount: 1 } } } }] });
  await api(`/values/${enc(`'${INS}'!A1`)}?valueInputOption=RAW`, "PUT", { values: [["תאריך דוח", "סוג", "כותרת", "פירוט", "מזהה תנועה", "תשובה שלך"]] });
}
const [tx, goals, ins] = await Promise.all([getValues("'תנועות'!A2:P"), getValues(`'${GOALS}'!A1:H`), getValues(`'${INS}'!A2:F`)]);
const R = tx.filter((r) => r[0]).map((r) => ({ date: dmyToIso(r[0]), month: String(r[1]), source: String(r[2]), desc: String(r[3]), amt: Number(r[4]) || 0, type: String(r[5]), cat: String(r[6]), fixed: r[7] === "כן", id: String(r[9] ?? ""),
  later: /^\d+\/\d+$/.test(String(r[13] ?? "")) && +String(r[13]).split("/")[0] > 1, // a payment of an installment purchase that is not its first
  planned: String(r[15] ?? "") })); // package 4: the planned charge it belongs to (always empty while the household is off)
const E = R.filter((r) => r.type === "הוצאה");

const lastReport = ins.map((r) => dmyToIso(r[0])).filter(Boolean).sort().at(-1);
const sinceAnchor = days(ANCHOR, today);
const periodEnd = new Date(Date.parse(ANCHOR) + Math.floor(Math.max(0, sinceAnchor) / EVERY_DAYS) * EVERY_DAYS * 86400000).toISOString().slice(0, 10); // the last report Sunday
const nextReport = new Date(Date.parse(periodEnd) + EVERY_DAYS * 86400000).toISOString().slice(0, 10);
const due = force || !lastReport || (sinceAnchor >= 0 && lastReport < periodEnd);

// answers he gave to earlier questions
const answer = new Map(ins.filter((r) => r[4] && r[5]).map((r) => [String(r[4]), String(r[5]).trim()]));
const oneOff = new Set([...answer].filter(([, a]) => /חד.?פעמי/.test(a)).map(([id]) => id));
const notNeeded = [...answer].filter(([, a]) => /לא נחוץ|מיותר/.test(a)).map(([id]) => id);
const asked = new Set(ins.map((r) => String(r[4] ?? "")).filter(Boolean));

// goals: header + rows. Columns: A type, B name, C month, D amount, E note, F learned, G mode, H updated
const head = goals[0] ?? [];
const G = goals.slice(1).map((r, i) => ({ row: i + 2, type: r[0], name: r[1], month: String(r[2] ?? "").slice(0, 7), amt: r[3] === "" || r[3] == null ? null : Number(r[3]), note: r[4] ?? "", learned: r[5], mode: r[6] ?? "", updated: r[7] ?? "" }));
const eventMonths = new Set(G.filter((g) => g.type === "אירוע").map((g) => g.month));

// ---------- learn ----------
const cur = ym(today);
let base = [];
for (let k = 1; base.length < 6 && k <= 12; k++) { const m = addM(cur, -k); if (!eventMonths.has(m)) base.push(m); }
const firstMonth = E.map((r) => r.month).sort()[0];
base = base.filter((m) => m >= firstMonth);
const monthly = (cat) => base.map((m) => -E.filter((r) => r.month === m && r.cat === cat && !oneOff.has(r.id) && !r.planned).reduce((s, r) => s + r.amt, 0));
function robustMean(v) {
  if (!v.length) return 0;
  const s = [...v].sort((a, b) => b - a), rest = s.slice(1), mr = rest.reduce((a, b) => a + b, 0) / (rest.length || 1);
  if (mr > 0 && s[0] > 3 * mr) s[0] = 3 * mr;
  return s.reduce((a, b) => a + b, 0) / s.length;
}
const changes = [];
const writes = [];
for (const g of G.filter((g) => g.type === "קטגוריה")) {
  const mode = g.mode || (g.name === "טיפול אישי" || g.amt === 0 ? "ידני" : "אוטומטי");
  const mean = robustMean(monthly(g.name));
  const learned = mean > 0 ? Math.max(10, r10(0.9 * mean)) : 0;
  let target = g.amt;
  if (mode === "אוטומטי" && due && !noAdjust && target != null) {
    let next = r10((target + learned) / 2);
    next = Math.min(Math.max(next, r10(target * 0.7)), r10(target * 1.3));
    if (next !== target) { changes.push({ name: g.name, from: target, to: next, mean }); target = next; }
  }
  writes.push({ range: `'${GOALS}'!D${g.row}:H${g.row}`, values: [[target ?? "", g.note, learned, mode, due ? today : g.updated]] });
}
if (head.length < 8) writes.push({ range: `'${GOALS}'!F1:H1`, values: [["יעד נלמד", "מצב", "עודכן"]] });
await api("/values:batchUpdate", "POST", { valueInputOption: "RAW", data: writes });

if (!due) { console.log(`LEARN_OK report=no next=${nextReport}`); process.exit(0); }

// ---------- report ----------
const out = [];
const add = (type, title, text, id = "") => out.push([today, type, title, text, id, ""]);
// the period: the 14 days that ended on the report Sunday (Sunday to Saturday); with --force before the anchor, the last 14 days
const to = sinceAnchor >= 0 ? new Date(Date.parse(periodEnd) - 86400000).toISOString().slice(0, 10) : today;
const from = new Date(Date.parse(to) - 14 * 86400000).toISOString().slice(0, 10);
const SKIP = new Set(["טיפול אישי"]); // a planned fixed cost: no questions, and not part of the "usual" comparison
// package 4 (plan 5.3.8): a planned charge (rent, a bill, the yearly test) is not part of the "usual" either, so a month with the test does not move the habit
const recent = E.filter((r) => r.date > from && r.date <= to && !SKIP.has(r.cat) && !r.planned);
const dm = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const spent14 = -recent.reduce((s, r) => s + r.amt, 0);
const avgMonth = base.length ? -E.filter((r) => base.includes(r.month) && !SKIP.has(r.cat) && !r.planned).reduce((s, r) => s + r.amt, 0) / base.length : 0;
const typical14 = avgMonth * 14 / 30.4;
add("סיכום", `${dm(new Date(Date.parse(from) + 86400000).toISOString().slice(0, 10))}–${dm(to)}`, `הוצאת ${f(spent14)} ₪, לעומת ${f(typical14)} ₪ בשבועיים רגילים (לפי ממוצע ${base.length} חודשים, בלי טיפול אישי). ${spent14 > typical14 * 1.1 ? "יותר מהרגיל." : spent14 < typical14 * 0.9 ? "פחות מהרגיל." : "בערך כרגיל."}`);

// pace per category this month vs target
const day = +today.slice(8, 10), dim = new Date(+cur.slice(0, 4), +cur.slice(5, 7), 0).getDate();
const targets = Object.fromEntries(G.filter((g) => g.type === "קטגוריה").map((g) => [g.name, changes.find((c) => c.name === g.name)?.to ?? g.amt]));
const monthCat = {};
for (const r of E.filter((r) => r.month === cur)) monthCat[r.cat] = (monthCat[r.cat] || 0) - r.amt;
const over = Object.keys(monthCat).filter((c) => targets[c] != null && monthCat[c] > Math.max(targets[c], 1) * 1.0 && monthCat[c] > 30).sort((a, b) => (monthCat[b] - targets[b]) - (monthCat[a] - targets[a]));
for (const c of over.slice(0, 3)) add("חריגה", c, `כבר ${f(monthCat[c])} ₪ החודש, מעל היעד של ${f(targets[c])} ₪, ועוד ${dim - day} ימים לסוף החודש.`);

// learned targets
for (const c of changes) add("יעד", `היעד של ${c.name} עודכן`, `מ-${f(c.from)} ל-${f(c.to)} ₪. לפי ההרגלים שלך, הממוצע המייצג הוא ${f(c.mean)} ₪ בחודש. ${c.to < c.from ? "היעד ירד, כי אתה מוציא פחות ממנו." : "היעד עלה, כי הוא היה צפוף מדי מול ההוצאה בפועל."} כדי לנעול יעד: "ידני" בעמודת המצב בלשונית יעדים.`);

// questions: big or new expenses in the last 14 days
const seenBefore = new Set(E.filter((r) => r.date <= from).map((r) => r.desc));
const qs = recent.filter((r) => !r.fixed && !r.later && !asked.has(r.id) && r.id && (-r.amt >= 250 || (!seenBefore.has(r.desc) && -r.amt >= 100)))
  .sort((a, b) => a.amt - b.amt).slice(0, 5);
for (const r of qs) add("שאלה", `${clean(r.desc)}: ${f(-r.amt)} ₪`, `ב-${r.date.slice(8, 10)}/${r.date.slice(5, 7)}, ${r.cat}. ${seenBefore.has(r.desc) ? "הוצאה גדולה." : "בית עסק חדש."} מה זה היה? אפשר לענות "חד-פעמי" (לא ישפיע על היעדים), "לא נחוץ" (ייספר בחיסכון האפשרי) או כל דבר אחר.`, r.id);

// subscriptions: recurring digital charges, asked at most once every 60 days
const lastSubQ = ins.filter((r) => r[1] === "מנויים").map((r) => dmyToIso(r[0])).sort().at(-1);
if (!lastSubQ || days(lastSubQ, today) >= 60) {
  const subs = {};
  for (const r of E.filter((r) => r.cat === "מנויים ודיגיטל" && base.slice(0, 3).includes(r.month))) { const k = subName(r.desc); subs[k] = (subs[k] || 0) - r.amt; }
  const list = Object.entries(subs).filter(([, v]) => v > 1).sort((a, b) => b[1] - a[1]);
  if (list.length) add("מנויים", "מנויים פעילים", `ב-3 החודשים האחרונים: ${list.map(([k, v]) => `${k} (${f(v / 3)} בחודש)`).join(", ")}. בסך הכל כ-${f(list.reduce((s, [, v]) => s + v, 0) / 3 * 12)} ₪ בשנה. אתה עדיין משתמש בכולם?`);
}

// price rises in fixed charges
const fixedBy = {};
for (const r of E.filter((r) => r.fixed && r.amt < 0)) (fixedBy[r.desc] ||= []).push(r);
for (const [d, list] of Object.entries(fixedBy)) {
  list.sort((a, b) => (a.date < b.date ? 1 : -1));
  if (list.length < 2 || list[0].date <= from) continue;
  const a = -list[0].amt, b = -list[1].amt;
  if (a > b * 1.1 && a - b >= 5) add("מחיר", `${clean(d)} התייקר`, `מ-${f(b)} ל-${f(a)} ₪ (${Math.round((a / b - 1) * 100)}%). שווה לבדוק אם יש מסלול זול יותר.`);
}

// biggest saving lever + what he marked unnecessary
const lever = G.filter((g) => g.type === "קטגוריה" && g.amt > 0 && g.name !== "טיפול אישי").map((g) => ({ name: g.name, mean: robustMean(monthly(g.name)), t: targets[g.name] }))
  .filter((x) => x.mean > x.t).sort((a, b) => (b.mean - b.t) - (a.mean - a.t))[0];
if (lever) add("חיסכון", `המנוף הכי גדול: ${lever.name}`, `ממוצע ${f(lever.mean)} ₪ בחודש מול יעד ${f(lever.t)}. עמידה ביעד חוסכת כ-${f((lever.mean - lever.t) * 12)} ₪ בשנה.`);
const nn = E.filter((r) => notNeeded.includes(r.id));
if (nn.length) add("חיסכון", "הוצאות שסימנת כלא נחוצות", `${nn.length} הוצאות, ${f(-nn.reduce((s, r) => s + r.amt, 0))} ₪ בסך הכל. זה הכסף שהיה אפשר לחסוך.`);

await api(`/values/${enc(`'${INS}'!A:F`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, "POST", { values: out });
console.log(`LEARN_OK report=yes items=${out.length} questions=${qs.length} targets_changed=${changes.length}`);
