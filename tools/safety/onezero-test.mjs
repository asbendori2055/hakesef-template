// Acceptance test of onezero-sync.mjs for several accounts (package 7), on invented data only: a user with One Zero and a second bank
// connected to it through open banking (OTHER_BANK), and three cards, one of which the connector reports with a next charge of 0.
// Runs the sync offline (fake sheets, a fake Telegram) in a temporary folder and checks what it wrote.
//   node tools/safety/onezero-test.mjs        prints one line per check; exit code 1 if any failed
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "mm-onezero-"));
mkdirSync(join(dir, "secrets", "onezero"), { recursive: true });
const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" });
const addDays = (iso, n) => new Date(Date.parse(iso + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
const dmy = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const d = (n) => addDays(today, -n); // n days ago

const profile = {
  displayName: "דמו", root: dir,
  accounts: [
    { id: "oz", kind: "bank", source: 'עו"ש One Zero', institution: "ONE_ZERO" },
    { id: "bank2", kind: "bank", source: 'עו"ש בנק נוסף', institution: "OTHER_BANK" },
    { id: "isra-oz", kind: "card", company: "isracard", source: "ישראכרט", last4: "1111", billing: "monthly", billingDay: 10, paidFrom: "oz" },
    { id: "isra-bank2", kind: "card", company: "isracard", source: "ישראכרט בנק נוסף", last4: "3333", billing: "monthly", billingDay: 15, paidFrom: "bank2" },
    { id: "max", kind: "card", company: "max", source: "מקס", last4: "2222", billing: "monthly", billingDay: 2, paidFrom: "bank2" },
  ],
  features: { oneZeroConnector: true }, privateCategories: [],
};
writeFileSync(join(dir, "profile.json"), JSON.stringify(profile));

// an empty sheet with the two tabs the sync reads
const grid = (rows) => ({ values: rows, formulas: rows, formatted: rows });
const sheet = (bank = [], assets = []) => ({ meta: { sheets: [{ properties: { sheetId: 1, title: "בנק" } }, { properties: { sheetId: 2, title: "נכסים" } }] },
  tabs: { "בנק": grid([["תאריך", "סכום", "תיאור", "סוג", "קטגוריה", "יתרה", "חודש", "חשבון"], ...bank]),
    "נכסים": grid([["תאריך", "מוצר", "קבוצה", "חברה", "שווי", "נספר בשווי הנקי", "דמי ניהול", "תשואה מתחילת השנה", "הערה"], ...assets]) } });
const SHEET = join(dir, "sheet.json");
writeFileSync(SHEET, JSON.stringify(sheet()));

// a stand-in for lib/telegram.mjs: records what would be sent
const TG = join(dir, "tg.log");
writeFileSync(join(dir, "fake-tg.mjs"), `import { appendFileSync } from "node:fs";
export async function tgSend(text, { dry = false } = {}) { if (dry) { console.log("WOULD_SEND"); return "DRY"; } appendFileSync(${JSON.stringify(TG)}, text + "\\n"); return "SENT"; }`);
writeFileSync(join(dir, "hook.mjs"), `import { registerHooks } from "node:module";
const FAKE = ${JSON.stringify(pathToFileURL(join(dir, "fake-tg.mjs")).href)};
registerHooks({ resolve(s, c, next) { const r = next(s, c); return /\\/lib\\/telegram\\.mjs$/i.test(r.url.replace(/\\\\/g, "/")) ? { url: FAKE, shortCircuit: true, format: "module" } : r; } });`);

function run(...args) {
  const r = spawnSync(process.execPath, ["--import", pathToFileURL(join(root, "tools/safety/fake-sheets-hook.mjs")).href, "--import", pathToFileURL(join(dir, "hook.mjs")).href,
    join(root, "onezero-sync.mjs"), ...args], { cwd: root, encoding: "utf-8",
    env: { ...process.env, MONEYMAN_PROFILE: join(dir, "profile.json"), SAFETY_BACKUP: SHEET, SAFETY_PERSIST: SHEET, HTTPS_PROXY: "http://127.0.0.1:9", HTTP_PROXY: "http://127.0.0.1:9" } });
  return { code: r.status, out: (r.stdout + r.stderr).trim() };
}
const tab = (t) => JSON.parse(readFileSync(SHEET, "utf-8")).tabs[t]?.values ?? [];
const state = () => Object.fromEntries(tab("_מצב").slice(1).map((r) => [r[0], r[1]]));
let failed = 0;
function check(name, ok, info = "") { console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : "  " + String(info).slice(0, 300)}`); if (!ok) failed++; }

// ---------- invented connector answers ----------
const oz = (date, amount, cp, tt = "PAYMENT", sub = "") => ({ type: "CHECKING", source: "ONE_ZERO", book_date: date, value_date: date, charged_amount: { amount, currency: "ILS" },
  original_amount: { amount, currency: "ILS" }, is_foreign_currency: false, fx_rate: null, direction: null, counter_party: cp, description: "", transaction_type: tt,
  status: "BOOKED", category_name: "", subcategory_name: sub, data_status: null, data_freshness_at: "x" });
// open banking: an amount without a sign, the way it went in "direction", and data_status "unavailable" although the data is complete
const ot = (date, amount, direction, cp) => ({ type: "CHECKING", source: "OTHER_BANK", book_date: date, value_date: date, charged_amount: { amount, currency: "ILS" },
  direction, counter_party: cp, description: "", transaction_type: "PAYMENT", status: "BOOKED", category_name: "", subcategory_name: "", data_status: "unavailable", data_freshness_at: "y" });
const tx = (...list) => ({ transactions: list.sort((a, b) => (a.book_date < b.book_date ? 1 : -1)) }); // the connector lists newest first
const assets = (ozBal, otBal) => ({ checking: { accounts: [{ source: "ONE_ZERO", current_balance: ozBal, expected_balance: ozBal, blocked_amount: 0, currency: "ILS" },
  ...(otBal == null ? [] : [{ source: "OTHER_BANK", current_balance: otBal, currency: "ILS" }])] } });
const cards = { one_zero: { cards: [{ source: "ONE_ZERO", last_four_digits: "1111", provider: "ISRACARD", next_billing_total: 812.5, next_billing_date: addDays(today, 9) }] },
  open_banking: { cards: [
    { source: "ISRACARD", title: "····3333", last_four_digits: "3333", next_payment_amount: { amount: 0, currency: "ILS" }, next_billing_date: addDays(today, 14) },
    { source: "LEUMI_CARD_MAX", title: "····2222", last_four_digits: "2222", next_payment_amount: { amount: 431.2, currency: "ILS" }, next_billing_date: addDays(today, 5) }] } };

// two monthly windows: last month and this one. One row (the PayBox) is in both answers: overlapping windows must not double it.
// Two equal payments on one day in one answer are two real payments.
const older = tx(oz(d(40), 9000, "מעסיק לדוגמה", "PAYMENT", "salary"), oz(d(35), -3200, "בעל הדירה לדוגמה"), ot(d(38), 500, "credit", "העברה לדוגמה"), ot(d(33), 120, "debit", "חשמל לדוגמה"), oz(d(30), -50, "PayBox"));
const newer = tx(oz(d(30), -50, "PayBox"), oz(d(10), -25, "מכולת לדוגמה"), oz(d(10), -25, "מכולת לדוגמה"), ot(d(8), 60, "debit", "מים לדוגמה"));
const ozSum = 9000 - 3200 - 50 - 25 - 25, otSum = 500 - 120 - 60;

// ---------- 1. windows for the first load ----------
let r = run("--windows");
const wins = r.out.split("\n").filter((l) => l.startsWith("WINDOW "));
const first = new Date(Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 12, 1)).toISOString().slice(0, 10);
check("first load: twelve monthly windows", wins.length === 12, r.out);
check("first load: starts on the first of the month eleven months back, ends today", wins[0]?.split(" ")[1] === first && wins.at(-1)?.split(" ")[2] === today, wins[0] + " … " + wins.at(-1));
check("windows do not overlap", wins.every((w, i) => i === 0 || addDays(wins[i - 1].split(" ")[2], 1) === w.split(" ")[1]), wins.join(" | "));

// ---------- 2. first load: two files, the second one an array of answers; open banking without a balance ----------
writeFileSync(join(dir, "a.json"), JSON.stringify({ transactions: older }));
writeFileSync(join(dir, "b.json"), JSON.stringify([{ transactions: newer }, { assets: assets(12000, null), cards }]));
r = run(join(dir, "a.json"), join(dir, "b.json"));
check("dry run writes nothing", tab("בנק").length === 1 && !tab("_מצב").length, r.out);
r = run(join(dir, "a.json"), join(dir, "b.json"), "--write");
let bank = tab("בנק").slice(1);
const ofAcc = (id) => bank.filter((x) => x[7] === id);
check("first load passes (one account anchored, the other unchecked and marked)", r.code === 0 && /^ONEZERO_OK/.test(r.out) && /balance_check=oz:first,bank2:none/.test(r.out), r.out);
check("One Zero rows: the overlapping row once, the two equal payments twice", ofAcc("oz").length === 5 && ofAcc("oz").filter((x) => x[1] === -50).length === 1 && ofAcc("oz").filter((x) => x[1] === -25).length === 2, JSON.stringify(ofAcc("oz").map((x) => x[1])));
check("One Zero: the first rows end on the reported balance", ofAcc("oz").at(-1)?.[5] === 12000, ofAcc("oz").at(-1)?.[5]);
check("open banking rows: signed by direction, in column H", JSON.stringify(ofAcc("bank2").map((x) => x[1])) === JSON.stringify([500, -120, -60]), JSON.stringify(ofAcc("bank2").map((x) => x[1])));
check("every row carries its account id", bank.every((x) => x[7] === "oz" || x[7] === "bank2"), "");
check("rows are oldest first within an account", ofAcc("oz").every((x, i, a) => i === 0 || x[6] >= a[i - 1][6]), "");
let st = state();
check("state: one line per account, marked", /check=first/.test(st["onezero.acct.oz"]) && /check=none/.test(st["onezero.acct.bank2"]), JSON.stringify([st["onezero.acct.oz"], st["onezero.acct.bank2"]]));
const cs = JSON.parse(st["onezero.cards"] ?? "null");
check("get_cards: three cards kept", cs?.cards?.length === 3, st["onezero.cards"]);
check("get_cards: a next charge of 0 is unknown (null), not zero", cs?.cards?.find((c) => c.last4 === "3333")?.amount === null, JSON.stringify(cs?.cards));
check("get_cards: known charges and dates kept", cs?.cards?.find((c) => c.last4 === "1111")?.amount === 812.5 && cs?.cards?.find((c) => c.last4 === "2222")?.date === addDays(today, 5), JSON.stringify(cs?.cards));
check("status line names the cards and the unknown charge", /cards=3 cards_charge_unknown=1/.test(r.out), r.out);
let assetRows = tab("נכסים").slice(1);
check("a new account's balance gets its own row in נכסים", assetRows.some((x) => x[1] === "עובר ושב" && x[3] === "One Zero" && x[4] === 12000), JSON.stringify(assetRows.map((x) => [x[1], x[3]])));
check("the status line prints no amounts", !/12000|9000|3200|812/.test(r.out), r.out);

// ---------- 3. the same answers again: nothing new ----------
writeFileSync(join(dir, "all.json"), JSON.stringify([{ transactions: older }, { transactions: newer }, { assets: assets(12000, ozSum * 0 + otSum), cards }]));
r = run(join(dir, "all.json"), "--write");
check("same answers again: nothing written, both balances check", tab("בנק").length === 1 + bank.length && /tx_written=0/.test(r.out) && /balance_check=oz:ok,bank2:ok/.test(r.out), r.out);
check("the second bank's balance gets a row named after it", tab("נכסים").slice(1).some((x) => x[1] === "עובר ושב" && x[3] === "בנק נוסף"), JSON.stringify(tab("נכסים").slice(1).map((x) => [x[1], x[3]])));

// ---------- 4. new rows: One Zero adds up, the other bank does not ----------
const later = tx(oz(d(2), -100, "מסעדה לדוגמה"), ot(d(2), 40, "debit", "גז לדוגמה"));
writeFileSync(join(dir, "c.json"), JSON.stringify({ transactions: later, assets: assets(11900, otSum - 40 + 1) }));
r = run(join(dir, "c.json"), "--write");
bank = tab("בנק").slice(1);
check("a mismatch in one account: that account writes nothing", ofAcc("bank2").length === 3, JSON.stringify(ofAcc("bank2").map((x) => x[1])));
check("…the other account is written", ofAcc("oz").length === 6 && ofAcc("oz").at(-1)[5] === 11900, JSON.stringify(ofAcc("oz").map((x) => x[1])));
check("…and the run does not pass", r.code === 2 && /^ONEZERO_BALANCE_MISMATCH/.test(r.out) && /oz:ok,bank2:off/.test(r.out), r.out);
st = state();
check("state: the failed account keeps its last good sync", /check=off/.test(st["onezero.acct.bank2"]) && !/sync=-/.test(st["onezero.acct.bank2"]), st["onezero.acct.bank2"]);
writeFileSync(join(dir, "c.json"), JSON.stringify({ transactions: later, assets: assets(11900, otSum - 40) }));
r = run(join(dir, "c.json"), "--write");
bank = tab("בנק").slice(1);
check("corrected balance: the held row is written, nothing doubled", r.code === 0 && ofAcc("bank2").length === 4 && ofAcc("oz").length === 6, r.out);

// ---------- 5. an answer from a bank the profile does not know ----------
const stray = tx({ ...ot(d(1), 10, "debit", "x"), source: "MIZRAHI" });
writeFileSync(join(dir, "d.json"), JSON.stringify({ transactions: stray, assets: assets(11900, otSum - 40) }));
r = run(join(dir, "d.json"), "--write");
check("an unknown bank is named and nothing of it is written", /unmapped=MIZRAHI/.test(r.out) && tab("בנק").length === 1 + bank.length, r.out);

// ---------- 6. One Zero without a balance: nothing written for it ----------
writeFileSync(join(dir, "e.json"), JSON.stringify({ transactions: tx(oz(d(1), -7, "קיוסק לדוגמה")), assets: { checking: { accounts: [] } } }));
r = run(join(dir, "e.json"), "--write");
check("One Zero without a balance: not written, ONEZERO_NO_BALANCE", r.code === 2 && /^ONEZERO_NO_BALANCE/.test(r.out) && tab("בנק").length === 1 + bank.length, r.out);

// ---------- 7. the connection expired: one message, once ----------
r = run("--expired");
check("expired, dry: nothing sent, nothing kept", /WOULD_SEND/.test(r.out) && !state()["onezero.expired"], r.out);
r = run("--expired", "--write");
const sentOnce = (() => { try { return readFileSync(TG, "utf-8").trim().split("\n"); } catch { return []; } })();
check("expired: one Telegram message", sentOnce.length === 1 && /One Zero/.test(sentOnce[0]) && /sent=SENT/.test(r.out), r.out);
r = run("--expired", "--write");
const sentTwice = readFileSync(TG, "utf-8").trim().split("\n");
check("expired again: no second message", sentTwice.length === 1 && /sent=no/.test(r.out), r.out);
check("expired: kept in _מצב", !!state()["onezero.expired"] && /ONEZERO_EXPIRED/.test(state()["onezero.lastStatus"]), JSON.stringify(state()));
r = run(join(dir, "c.json"), "--write");
check("a sync that reaches the connector clears it", !state()["onezero.expired"], JSON.stringify(state()));
r = run("--expired", "--write");
check("…so the next expiry is told again", readFileSync(TG, "utf-8").trim().split("\n").length === 2, r.out);

// ---------- 8. windows after the first load ----------
r = run("--windows");
const w2 = r.out.split("\n").filter((l) => l.startsWith("WINDOW "));
check("later runs: from a week before the last row, month by month", w2.length >= 1 && w2.length <= 2 && w2[0].split(" ")[1] === addDays(today, -9), r.out);

rmSync(dir, { recursive: true, force: true });
console.log(failed ? `ONEZERO_TEST_FAILED ${failed}` : "ONEZERO_TEST_OK");
process.exit(failed ? 1 : 0);
