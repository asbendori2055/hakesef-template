// Brings the bank accounts that the ONE ZERO connector sees (One Zero itself, and other banks connected to it through open banking)
// into the sheet, from JSON files that hold the connector's raw answers. The connector is only reachable from a Claude session,
// so Claude saves its answers to files and this script does the rest.
//
//   node onezero-sync.mjs --from                     prints the date to ask the connector for transactions and orders from
//   node onezero-sync.mjs --windows                  the same, as one window per calendar month ("WINDOW from to" lines), for one call per month
//   node onezero-sync.mjs [file …] [--write]         the sync. Default file: secrets/onezero/latest.json
//   node onezero-sync.mjs --expired [--write]        the connector asked for a new sign-in: one Telegram message, once, until a sync passes again
//
// A file holds one object, or an array of objects, of this shape (every key may be missing):
//   { "assets": <get_assets_balance>, "portfolio": <get_securities_portfolio>, "transactions": <get_checking_transactions> or [ one per month ],
//     "orders": <get_securities_orders> or [ … ], "enriched": <get_enriched_data>, "cards": <get_cards> }
// Several files, and several answers in one file, are read together: the transactions of all of them count once each, so windows that
// overlap do not double a row. For assets, portfolio and cards the last answer given is used.
// Without --write nothing is changed and nothing is sent: it only says what it would do.
//
// Accounts: every bank account of the profile (accounts[] with kind "bank") whose "institution" is the connector's own name for that bank,
// the "source" field of its answers (ONE_ZERO, OTHER_BANK …; "oneZero" also matches ONE_ZERO), and that does not say "via": "moneyman".
// No bank name is filtered or written in this code: an answer's rows go to the account whose institution matches their source.
// Sources that match no account are counted and named in the status line (unmapped=…), and nothing of them is written.
//
// What it writes, through the service account only:
//   "בנק"    appends checking transactions (and, for One Zero, settled securities orders, which its checking list leaves out) that are not in the
//            tab yet, in the tab's own format (date, amount, description, type, category, balance, month, and the account id in column H when the
//            profile has more than one bank account). The date is the value date, as in the bank's own export.
//   "נכסים"  a snapshot row for today for each account's עובר ושב (a new row when the account has none yet), and for One Zero's
//            קרן כספית, קרן פנסיה מקיפה and קופת גמל להשקעה (only those already in the tab), only when something changed.
//   "_מצב"   onezero.lastSync / onezero.lastStatus as before, onezero.acct.<id> (one line per account), onezero.cards (get_cards, see below),
//            and onezero.expired while the connector waits for a new sign-in.
// It never removes a row of "בנק" and never touches "תנועות" (build-tnuot.mjs rebuilds that). The one edit it makes to an existing row:
// a row it wrote before the bank had sent the details (unclassified, or held as a card charge) gets its description, type and category
// once the bank sends them. Date, amount and balance are never changed.
//
// Safety net, for each account on its own: the balance after the account's last row of "בנק" plus its new rows must equal the balance the bank
// reports for it. If it does not, nothing is written for that account and the run does not count as a sync. The connector's data_status flag
// is not trusted (open banking marks complete data "unavailable"); this check is what says the data is whole.
//   - no balance reported for an open-banking account: the check is skipped and marked (check=none). One Zero always reports one: without it,
//     nothing is written for it (ONEZERO_NO_BALANCE), as before.
//   - an account with no rows yet (the first load): there is nothing to check against, so the reported balance anchors the first rows (check=first).
//
// get_cards: for every card, the next charge and its date are kept in "_מצב" (onezero.cards, JSON). A next charge of 0 is "unknown" (null),
// never a zero: open banking returns 0 for a card whose real charge it does not know. The dashboard compares it with what has built up.
//
// Prints no amounts, no descriptions and no secrets: one status line and counts.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SECRETS } from "./lib/paths.mjs";
import { readState, writeState } from "./lib/state.mjs";
import { profile, DEFAULT_BANK } from "./lib/profile.mjs";
import { api, getValues, enc } from "./lib/sheets.mjs";
import { tgSend } from "./lib/telegram.mjs";
import { norm, classify, classifyOrder, PROVISIONAL, ownMatcher, ROLE_OF } from "./lib/onezero-classify.mjs";
import { makeEngine } from "./lib/categories.mjs";

const args = process.argv.slice(2);
const WRITE = args.includes("--write");
const SECRET = (name) => join(SECRETS, "onezero", name);
const r2 = (n) => Math.round(n * 100) / 100;
const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" }); // yyyy-mm-dd
const stamp = () => new Date().toLocaleString("sv-SE", { timeZone: "Asia/Jerusalem" }).slice(0, 16);
const dmy = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const isoOf = (s) => { const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(s).trim()); return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : null; };
const addDays = (iso, n) => new Date(Date.parse(iso + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
const ils = (n) => Math.round(n).toLocaleString("en-US");
const monthStart = (iso, back = 0) => { const d = new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1 - back, 1)); return d.toISOString().slice(0, 10); };
const monthEnd = (iso) => new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7), 0)).toISOString().slice(0, 10);

// ---------- the accounts ----------
// the connector's own name for its bank: its rows have no data_status, and it is the one that always reports a balance and has securities
const HOME = "ONE_ZERO";
const key = (s) => String(s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, ""); // "oneZero" and "ONE_ZERO" are the same institution
const MANY = profile.banks.length > 1;
const ACCOUNTS = (profile.features.oneZeroConnector || profile.banks.some((b) => key(b.institution) === key(HOME)) ? profile.banks : [])
  .filter((b) => b.institution && String(b.via ?? "connector") !== "moneyman")
  .map((b) => ({ id: String(b.id), inst: key(b.institution), home: key(b.institution) === key(HOME), acc: b }));
// a row of "בנק" belongs to an account by column H; an empty H is the first bank account's (the tab before data model v2)
const ownerOf = (r) => String(r[7] ?? "").trim() || DEFAULT_BANK;

const bank = await getValues("'בנק'!A2:H");
const allRows = bank.map((r, i) => Object.assign(r, { n: i + 2 })).filter((r) => r[0] && isoOf(r[0])); // n: the row's number in the tab
const rowsOf = (id) => allRows.filter((r) => ownerOf(r) === id);
const lastIsoOf = (rows) => rows.map((r) => isoOf(r[0])).sort().pop() || "0000-00-00";

// ---------- --from / --windows ----------
// a week before the account's last checked sync (or its last row, whichever is earlier), so late and back-dated entries are seen again.
// An account with no rows yet: the first load, twelve calendar months (this one and the eleven before it). One date for all: the earliest.
if (args.includes("--from") || args.includes("--last") || args.includes("--windows")) {
  let st = {};
  try { st = await readState(); } catch {}
  let from = null, lastRowAll = "0000-00-00";
  for (const a of ACCOUNTS.length ? ACCOUNTS : [{ id: DEFAULT_BANK }]) {
    const rows = rowsOf(a.id), lastIso = lastIsoOf(rows);
    if (lastIso > lastRowAll) lastRowAll = lastIso;
    let last = lastIso;
    const fromState = String(st[`onezero.acct.${a.id}`] ?? "").match(/sync=(\d{4}-\d{2}-\d{2})/)?.[1];
    let file = "";
    if (a.id === DEFAULT_BANK) try { file = readFileSync(SECRET("last-sync.txt"), "utf-8").trim().slice(0, 10); } catch {}
    for (const s of [fromState, file]) if (s && /^\d{4}-\d{2}-\d{2}$/.test(s) && s < last) last = s;
    const f = last === "0000-00-00" ? monthStart(today, 11) : addDays(last, -7);
    if (!from || f < from) from = f;
  }
  if (args.includes("--windows")) {
    for (let a = from; a <= today; a = addDays(monthEnd(a), 1)) console.log(`WINDOW ${a} ${monthEnd(a) < today ? monthEnd(a) : today}`);
  } else console.log(`FROM ${from} LAST_ROW ${lastRowAll}`);
  process.exit(0);
}

// ---------- the connector asked for a new sign-in ----------
const EXPIRED_TEXT = "🔌 החיבור ל-One Zero פג. לחידוש: לפתוח את Claude ולאשר את הקוד.";
if (args.includes("--expired")) {
  let st = {};
  try { st = await readState(); } catch {}
  const now = stamp();
  if (st["onezero.expired"]) { console.log(`ONEZERO_EXPIRED already_told=${String(st["onezero.expired"]).slice(0, 16)} sent=no`); process.exit(0); }
  const sent = await tgSend(EXPIRED_TEXT, { dry: !WRITE });
  if (WRITE) {
    writeFileSync(SECRET("last-status.txt"), `${now} ONEZERO_EXPIRED`);
    // a message that did not go out is not remembered, so the next run tries again
    try { await writeState({ "onezero.lastStatus": `${now} ONEZERO_EXPIRED`, ...(sent === "SENT" ? { "onezero.expired": now } : {}) }); }
    catch { console.log("ONEZERO_STATE_NOT_SAVED"); }
  }
  console.log(`ONEZERO_EXPIRED mode=${WRITE ? "write" : "dry"} sent=${sent}`);
  process.exit(0);
}

// ---------- the input: several files, each an answer or an array of answers ----------
const files = args.filter((a) => !a.startsWith("--"));
const answers = (files.length ? files : [SECRET("latest.json")]).flatMap((f) => { const j = JSON.parse(readFileSync(f, "utf-8")); return Array.isArray(j) ? j : [j]; });
const lastOf = (k) => answers.map((a) => a?.[k]).filter((x) => x != null).pop() ?? null;
const listOf = (k, inner) => answers.flatMap((a) => (a?.[k] == null ? [] : Array.isArray(a[k]) ? a[k] : [a[k]])).map((x) => x?.[inner] ?? []);
// the items of several answers, each counted once: an item that two answers both hold (overlapping windows) counts as often as the answer
// that holds it most often, so two equal payments on one day stay two. Each answer lists newest first; the result is oldest first.
function merged(lists) {
  const want = new Map(), have = new Map(), out = [];
  const id = (x) => { const { data_freshness_at, ...rest } = x ?? {}; return JSON.stringify(rest); };
  for (const l of lists) { const c = new Map(); for (const x of l) c.set(id(x), (c.get(id(x)) ?? 0) + 1); for (const [k, n] of c) want.set(k, Math.max(want.get(k) ?? 0, n)); }
  for (const l of lists) for (const x of l.slice().reverse()) { const k = id(x), n = have.get(k) ?? 0; if (n < want.get(k)) { have.set(k, n + 1); out.push(x); } }
  return out;
}
const input = { assets: lastOf("assets"), portfolio: lastOf("portfolio"), cards: lastOf("cards"),
  tx: merged(listOf("transactions", "transactions")), orders: merged(listOf("orders", "orders")) };

// open banking may give an amount without a sign and say which way it went in "direction"
const signed = (t) => { const a = Number(t.charged_amount.amount), d = String(t.direction ?? "").toLowerCase(); return d === "debit" ? -Math.abs(a) : d === "credit" ? Math.abs(a) : a; };
// One Zero says BOOKED; what open banking calls a booked row is not known yet, so there only a pending one waits
const booked = (t, home) => (home ? t.status === "BOOKED" : !/PEND/i.test(String(t.status ?? "")));
const checking = (input.assets?.checking?.accounts ?? []).filter((a) => a.currency === "ILS");
const seenSources = new Set([...input.tx.map((t) => t.source), ...checking.map((a) => a.source)].filter(Boolean).map(String));
const unmapped = [...seenSources].filter((s) => !ACCOUNTS.some((a) => a.inst === key(s)));

// The profile's categories (lib/categories.mjs) and own names: classify() speaks in roles' default names, the row gets the profile's name for the role.
const CATS = makeEngine(profile.categories), OWN = ownMatcher(profile.ownNames);
const asCat = (c) => (ROLE_OF[c] && CATS.catByRole(ROLE_OF[c])) || c;
// ---------- one account ----------
async function syncAccount(A) {
  const rows = rowsOf(A.id), lastIso = lastIsoOf(rows);
  const lastBal = rows.length ? Number(rows[rows.length - 1][5]) : 0;
  const mineTx = input.tx.filter((t) => key(t.source) === A.inst && (!t.type || t.type === "CHECKING") && t.charged_amount?.currency === "ILS");
  const pending = mineTx.filter((t) => !booked(t, A.home)).length;
  const ordIn = input.orders.filter((o) => key(o.source) === A.inst && o.funds_currency === "ILS" && o.execution_date && Number(o.funds_settled_amount) > 0);

  // candidates, oldest first (the sort is stable, so a day keeps the bank's own order)
  const cand = [];
  for (const t of mineTx.filter((t) => booked(t, A.home))) {
    const amt = r2(signed(t)), [type, cat, desc] = classify({ ...t, charged_amount: { ...t.charged_amount, amount: amt } }, OWN, profile.debitRules);
    cand.push({ date: t.value_date || t.book_date, amt, type, cat: asCat(cat), desc, firm: true, lo: 0, hi: 0 });
  }
  for (const o of ordIn) {
    const [type, c0, desc] = classifyOrder(o), cat = asCat(c0);
    // the money moves a day after the order runs; an older row of the same amount up to five days later is the same order
    cand.push({ date: addDays(o.execution_date, 1), amt: r2((o.operation_type === "BUY" ? -1 : 1) * o.funds_settled_amount), type, cat, desc, firm: o.status === "SETTLED", lo: -1, hi: 4 });
  }
  cand.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  // what the tab already holds around these dates: each row can answer for one candidate
  const floor = cand.length ? addDays(cand[0].date, -10) : today;
  const pool = rows.map((r) => ({ iso: isoOf(r[0]), amt: r2(Number(r[1])), desc: norm(r[2]), type: norm(r[3]), cat: norm(r[4]), n: r.n, used: false })).filter((p) => p.iso >= floor);
  let skipped = 0;
  const fresh = [], fixes = [];
  for (const c of cand) {
    const hit = pool.find((p) => !p.used && p.amt === c.amt && p.iso >= addDays(c.date, c.lo) && p.iso <= addDays(c.date, c.hi));
    if (!hit) { fresh.push(c); continue; }
    hit.used = true; skipped++;
    // the bank has now sent the details of a row written without them
    if ((hit.cat === "לא מסווג" || hit.desc === PROVISIONAL) && c.cat !== "לא מסווג" && c.desc !== PROVISIONAL && (c.desc !== hit.desc || c.cat !== hit.cat || c.type !== hit.type)) fixes.push({ n: hit.n, c });
    else if (hit.cat === "לא מסווג" && c.desc === PROVISIONAL && hit.desc !== PROVISIONAL && /^debit to$/i.test(hit.desc)) fixes.push({ n: hit.n, c });
  }
  let fixed = 0;
  if (fixes.length && WRITE) {
    await api(`/values:batchUpdate`, "POST", { valueInputOption: "RAW", data: fixes.map((f) => ({ range: `'בנק'!C${f.n}:E${f.n}`, values: [[f.c.desc, f.c.type, f.c.cat]] })) });
    fixed = fixes.length;
  }

  // the balance must add up. First with everything new; if not, without what is not final yet (dated after today, or an order not settled)
  const acct = checking.find((a) => key(a.source) === A.inst);
  const reported = acct ? r2(acct.current_balance) : null;
  const settledOnly = fresh.filter((c) => c.firm && c.date <= today);
  const sum = (list, from) => r2(list.reduce((s, c) => s + c.amt, from));
  let take = null, start = lastBal, check;
  if (reported != null && !rows.length) { check = "first"; take = settledOnly; start = r2(reported - sum(take, 0)); } // nothing to check against yet
  else if (reported != null) { check = "off"; for (const list of [fresh, settledOnly]) if (Math.abs(reported - sum(list, lastBal)) < 0.011) { take = list; check = "ok"; break; } }
  else if (A.home) check = "missing"; // One Zero always reports its balance: without it, nothing is written
  else { check = "none"; take = settledOnly; } // open banking without a balance: written unchecked, and marked
  const held = take ? fresh.length - take.length : 0;
  let bal = start, unclassified = 0, txWritten = 0;
  const add = (take ?? []).map((c) => { if (c.cat === "לא מסווג") unclassified++; bal = r2(bal + c.amt); return [dmy(c.date), c.amt, c.desc, c.type, c.cat, bal, c.date.slice(0, 7), ...(MANY ? [A.id] : [])]; });
  if (add.length && WRITE) {
    await api(`/values/${enc(MANY ? "'בנק'!A:H" : "'בנק'!A:G")}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, "POST", { values: add });
    txWritten = add.length;
  }
  return { A, acct, check, ok: check !== "off" && check !== "missing", fresh: fresh.length, txWritten, skipped, fixes: fixes.length, fixed, held, pending, unclassified, lastIso, add };
}

const results = [];
for (const A of ACCOUNTS) results.push(await syncAccount(A));

// ---------- assets ----------
const A = await getValues("'נכסים'!A1:I");
const latest = (name, company) => A.slice(1).filter((r) => norm(r[1]) === name && norm(r[3]) === company).sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1)).pop();
const want = []; // [name, company, value, note or null to keep his own, true to add a row when there is none]
for (const r of results) {
  if (!r.acct) continue;
  const b = r.A.acc, plain = String(b.source ?? "").replace(/^עו"ש\s*/, "").trim();
  // the company the dashboard matches with the account's source name ("One Zero" in 'עו"ש One Zero')
  const company = String(b.assetCompany ?? "").trim() || (r.A.home ? "One Zero" : plain || String(r.acct.source));
  const blocked = Number(r.acct.blocked_amount) || 0, exp = Number(r.acct.expected_balance);
  want.push(["עובר ושב", company, r2(r.acct.current_balance), blocked >= 1 && Number.isFinite(exp) ? `יתרה צפויה ${ils(exp)} ₪ אחרי ${ils(blocked)} ₪ חיובים ממתינים` : "", true]);
}
const homeOn = ACCOUNTS.some((a) => a.home);
const holdings = homeOn ? input.portfolio?.one_zero?.holdings ?? [] : [];
const fund = holdings.filter((h) => /כספית/.test(h.symbol) && /^IL[XS]$/.test(h.current_value?.currency));
if (fund.length) want.push(["קרן כספית", "One Zero", r2(fund.reduce((s, h) => s + h.current_value.amount * h.quantity / (h.current_value.currency === "ILX" ? 100 : 1), 0)), null, false]);
// the profile's frozenHoldings stay as she recorded them: frozen, not counted
const otherHoldings = holdings.filter((h) => !fund.includes(h) && !profile.frozenHoldings.includes(String(h.symbol ?? "").trim())).length;
// pension and provident funds, by product type: the row she already keeps in the tab for that kind, whose company is named in the
// connector's manufacturer, gets the balance (its name and company stay hers). None: the kind's own name and the manufacturer (counted as not in the tab).
const KIND = { PENSION_FUND: "קרן פנסיה", INVESTMENT_PROVIDENT_FUND: "קופת גמל להשקעה" };
for (const p of homeOn ? input.assets?.pension?.products ?? [] : []) {
  const kind = KIND[p.product_type];
  if (p.current_balance?.currency !== "ILS" || !kind) continue;
  const maker = norm(p.manufacturer);
  const mine = A.slice(1).filter((r) => norm(r[1]).startsWith(kind) && norm(r[3]) && maker.includes(norm(r[3])))
    .sort((a, b) => (String(a[0]) < String(b[0]) ? -1 : 1)).pop();
  want.push([mine ? norm(mine[1]) : kind, mine ? norm(mine[3]) : maker, r2(p.current_balance.amount), null, false]);
}
const newAssets = [], assetNames = [];
let assetsMissing = 0;
for (const [name, company, v, note, create] of want) {
  const prev = latest(name, company);
  if (!prev && !create) { assetsMissing++; continue; } // only products he already keeps in the tab; a bank account's balance always
  const base = prev ?? [today, name, "נזיל", company, 0, "כן", "", "", ""];
  const prevNote = prev ? String(prev[8] ?? "") : "", nextNote = note == null ? prevNote : note;
  // unchanged (he records whole shekels): the old date stays, so the dashboard does not claim a fresher figure than the source gave
  if (prev && Math.abs(Number(prev[4]) - v) < 1 && nextNote === prevNote) continue;
  newAssets.push([today, name, base[2], company, v, base[5], base[6] ?? "", base[7] ?? "", nextNote]);
  assetNames.push(name === "עובר ושב" && results.length > 1 ? `${name} ${company}` : name);
}
let assetsWritten = 0;
if (newAssets.length && WRITE) {
  // today's earlier rows for the same products are replaced, so running twice a day leaves one snapshot per day
  const keep = A.slice(1).filter((r) => !(String(r[0]) === today && newAssets.some((n) => n[1] === norm(r[1]) && n[3] === norm(r[3]))));
  await api(`/values/${enc("'נכסים'!A1:I")}:clear`, "POST", {});
  await api(`/values/${enc("'נכסים'!A1")}?valueInputOption=RAW`, "PUT", { values: [A[0] ?? ["תאריך", "מוצר", "קבוצה", "חברה", "שווי", "נספר בשווי הנקי", "דמי ניהול", "תשואה מתחילת השנה", "הערה"], ...keep, ...newAssets] });
  assetsWritten = newAssets.length;
}

// ---------- get_cards: the next charge of every card ----------
// 0 (or nothing) is "unknown", not a zero charge. Kept: the card's last four digits, the connector's source and provider, the charge and its date.
const money = (x) => { const n = Number(typeof x === "object" && x ? x.amount : x); return Number.isFinite(n) && n !== 0 ? r2(Math.abs(n)) : null; };
const cardList = input.cards ? [
  ...(input.cards.one_zero?.cards ?? []).map((c) => ({ last4: String(c.last_four_digits ?? ""), source: String(c.source ?? HOME), provider: String(c.provider ?? ""),
    amount: money(c.next_billing_total), date: /^\d{4}-\d{2}-\d{2}/.test(c.next_billing_date ?? "") ? c.next_billing_date.slice(0, 10) : null })),
  ...(input.cards.open_banking?.cards ?? []).map((c) => ({ last4: String(c.last_four_digits ?? ""), source: String(c.source ?? ""), provider: "",
    amount: money(c.next_payment_amount), date: /^\d{4}-\d{2}-\d{2}/.test(c.next_billing_date ?? "") ? c.next_billing_date.slice(0, 10) : null })),
].filter((c) => c.last4) : null;

// ---------- status ----------
const anyOff = results.some((r) => r.check === "off"), anyMissing = results.some((r) => r.check === "missing");
const status = !results.length ? "ONEZERO_NO_ACCOUNT" : anyOff ? "ONEZERO_BALANCE_MISMATCH" : anyMissing ? "ONEZERO_NO_BALANCE" : "ONEZERO_OK";
if (WRITE) {
  // a checked sync, also one that found nothing new, leaves its time for the "עדכניות" row that build-tnuot.mjs writes; alerts.mjs reads the status.
  // Kept in the sheet ("_מצב"); the local files stay as a readable copy. The connector answered, so a sign-in it asked for before is behind us.
  const now = stamp(), st = { "onezero.lastStatus": `${now} ${status}`, "onezero.expired": null };
  if (status === "ONEZERO_OK") { st["onezero.lastSync"] = now; writeFileSync(SECRET("last-sync.txt"), now); }
  let prev = {};
  try { prev = await readState(); } catch {}
  for (const r of results) {
    const lastSync = r.ok ? now.slice(0, 10) : String(prev[`onezero.acct.${r.A.id}`] ?? "").match(/sync=(\S+)/)?.[1] ?? "";
    st[`onezero.acct.${r.A.id}`] = `${now} check=${r.check} written=${r.txWritten} sync=${lastSync || "-"}`;
  }
  if (cardList) st["onezero.cards"] = JSON.stringify({ at: now, cards: cardList });
  writeFileSync(SECRET("last-status.txt"), `${now} ${status}`);
  try { await writeState(st); } catch { console.log("ONEZERO_STATE_NOT_SAVED"); }
}
const tot = (k) => results.reduce((s, r) => s + r[k], 0);
const one = results.length === 1 ? results[0] : null;
const allAdd = results.flatMap((r) => r.add);
console.log(`${status} mode=${WRITE ? "write" : "dry"} tx_new=${tot("fresh")} tx_written=${tot("txWritten")} tx_already=${tot("skipped")} details_filled=${tot("fixes")} details_written=${tot("fixed")} held_for_later=${tot("held")} pending=${tot("pending")} unclassified=${tot("unclassified")}` +
  ` balance_check=${one ? { ok: "ok", off: "off", missing: "none", none: "skipped", first: "first" }[one.check] : results.map((r) => `${r.A.id}:${r.check}`).join(",") || "none"}` +
  ` last_row=${one ? one.lastIso : results.map((r) => `${r.A.id}:${r.lastIso}`).join(",") || "-"} assets_changed=${newAssets.length} assets_written=${assetsWritten}` +
  ` assets_not_in_tab=${assetsMissing} other_holdings=${otherHoldings}` + (assetNames.length ? ` [${assetNames.join(", ")}]` : "") +
  (allAdd.length ? ` types=${[...new Set(allAdd.map((r) => r[3] + "/" + r[4]))].join(";")}` : "") +
  (results.length > 1 ? ` accounts=${results.map((r) => `${r.A.id}:new=${r.fresh}/written=${r.txWritten}`).join(",")}` : "") +
  (cardList ? ` cards=${cardList.length} cards_charge_unknown=${cardList.filter((c) => c.amount == null).length}` : "") +
  (unmapped.length ? ` unmapped=${unmapped.join(",")}` : ""));
process.exit(status === "ONEZERO_OK" ? 0 : 2);
