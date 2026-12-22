// Types the card logins and the Telegram bot token in hidden input, and writes them straight to files encrypted with
// Windows DPAPI (current Windows user). No plain file is written, not before the encryption and not after:
// the values exist only in this program's memory and in the pipe to PowerShell, which encrypts them.
//
//   node tools/set-secret.mjs                         every card company in profile.json, then the bot token
//   node tools/set-secret.mjs --only token            only the bot token
//   node tools/set-secret.mjs --only max              only one company's login (all its fields)
//   node tools/set-secret.mjs --only isracard.password    only one field
//   node tools/set-secret.mjs --list                  what is stored: field names and set / missing, never the values
//   add --delete-plain to remove an old plain file (config.jsonc / telegram-token.txt) once its encrypted copy was written and checked
//
// Settings that are not secret but live in the same encrypted file (no typing, nothing else changes):
//   node tools/set-secret.mjs --accounts max          pull only these companies (comma-separated companyIds); --accounts all = every company again
//   node tools/set-secret.mjs --days-back 30          how many days back each pull reaches (1-365); --days-back default = moneyman's 10
// The block after repeated failed logins (lib/login-guard.mjs, secrets/login-guard.json):
//   node tools/set-secret.mjs --unblock max           let the nightly run try that company again (saving its login again does this too)
//   node tools/set-secret.mjs --block-after 2         block a company after this many failed logins in a row (1-3, default 2)
//
// Writes:  secrets/config.jsonc.dpapi        the moneyman settings: { accounts: [{ companyId, <login fields> }], ... }
//          secrets/telegram-token.txt.dpapi  the bot token
// Updating one value keeps everything else: the current settings are decrypted in memory (or read from the old plain
// file, when there is no encrypted copy yet), changed, and encrypted again. Readers take the encrypted copy first (lib/config.mjs).
// Prints no secret. The last line is SET_SECRET_OK ... or SET_SECRET_ERR <reason>.
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { APP, requireApp } from "../lib/paths.mjs";
import { profile } from "../lib/profile.mjs";
import { CHAT_DPAPI, CHAT_PLAIN, CONFIG_DPAPI, CONFIG_PLAIN, TOKEN_DPAPI, TOKEN_PLAIN, dpapiWriteText, readSecretText } from "../lib/config.mjs";
import { BLOCK_AFTER_DEFAULT, BLOCK_AFTER_MAX, loadGuard, saveGuard, unblock } from "../lib/login-guard.mjs";
import { askHidden, Cancelled } from "./../lib/hidden-input.mjs";

const out = (s) => console.log(s);
const fail = (why) => { out(`SET_SECRET_ERR ${why}`); process.exit(1); };
if (process.platform !== "win32") fail("windows_only");

const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const ONLY = arg("--only");
const LIST = process.argv.includes("--list");
const DELETE_PLAIN = process.argv.includes("--delete-plain");
const ACCOUNTS = arg("--accounts"), DAYS_BACK = arg("--days-back"), UNBLOCK = arg("--unblock"), BLOCK_AFTER = arg("--block-after");
const SETTINGS_ONLY = [ACCOUNTS, DAYS_BACK, UNBLOCK, BLOCK_AFTER].some((v) => v != null);
if (SETTINGS_ONLY && (ONLY || LIST)) fail("separate_runs (--accounts / --days-back / --unblock / --block-after run on their own, not with --only or --list) (nothing changed)");
for (const [k, v] of [["--accounts", ACCOUNTS], ["--days-back", DAYS_BACK], ["--unblock", UNBLOCK], ["--block-after", BLOCK_AFTER], ["--only", ONLY]])
  if (process.argv.includes(k) && (v == null || v.startsWith("--"))) fail(`missing_value ${k}`);

// ---------- which fields each company asks for ----------
// israeli-bank-scrapers (inside moneyman) says which login fields each company needs; a short list stands in if it cannot be loaded.
const FALLBACK = { max: ["username", "password"], visaCal: ["username", "password"], isracard: ["id", "card6Digits", "password"], amex: ["id", "card6Digits", "password"] };
let definitions = {};
try { definitions = requireApp("israeli-bank-scrapers/lib/definitions.js").SCRAPERS ?? {}; } catch {}
const NOT_TYPED = new Set(["otpCodeRetriever", "otpLongTermToken"]); // filled by code, not by a person
const fieldsOf = (company) => (definitions[company]?.loginFields ?? FALLBACK[company] ?? []).filter((f) => typeof f === "string" && !NOT_TYPED.has(f));
const LABEL = {
  username: "שם משתמש", userCode: "קוד משתמש", password: "סיסמה", id: "מספר תעודת זהות", nationalID: "מספר תעודת זהות",
  card6Digits: "6 הספרות האחרונות של הכרטיס", num: "קוד מזהה", email: "אימייל", phoneNumber: "מספר טלפון",
};
const label = (f) => LABEL[f] ?? f;
const companyName = (c) => profile.cards.find((x) => x.company === c)?.source || definitions[c]?.name || c;
const SECRET_FIELDS = new Set(["password"]); // typed twice, to catch a typo nobody can see

// ---------- the current settings, in memory ----------
async function loadConfig() {
  const text = readSecretText(CONFIG_PLAIN, CONFIG_DPAPI);
  if (text == null) return { config: { accounts: [], storage: {} }, from: "new" };
  let parse = JSON.parse;
  try { parse = (await import(pathToFileURL(join(APP, "dst/utils/jsonc.js")).href)).parseJsonc; } catch {}
  try {
    const config = parse(text);
    if (!config || typeof config !== "object") throw new Error();
    config.accounts = Array.isArray(config.accounts) ? config.accounts : [];
    return { config, from: existsSync(CONFIG_DPAPI) ? "encrypted" : "plain" };
  } catch { fail("current_settings_unreadable (nothing changed)"); }
}

// ---------- --list ----------
if (LIST) {
  const { config, from } = await loadConfig();
  out(`הגדרות הכרטיסים: ${from === "new" ? "עדיין לא נשמרו" : from === "encrypted" ? "מוצפנות" : "בקובץ גלוי (לא מוצפן)"}`);
  const companies = [...new Set([...profile.cards.map((c) => c.company), ...config.accounts.map((a) => a.companyId)])].filter(Boolean);
  for (const c of companies) {
    const acc = config.accounts.find((a) => a.companyId === c);
    const parts = fieldsOf(c).map((f) => `${label(f)}: ${acc && String(acc[f] ?? "") !== "" ? "יש" : "חסר"}`);
    out(`  ${companyName(c)} (${c}): ${acc ? parts.join(", ") : "לא נשמר"}`);
  }
  const sc = config.options?.scraping ?? {};
  out(`טווח המשיכה: ${sc.daysBack ? `${sc.daysBack} ימים אחורה` : "10 ימים אחורה (ברירת המחדל)"}`);
  out(`חברות למשיכה: ${sc.accountsToScrape?.length ? sc.accountsToScrape.join(", ") : "כולן"}`);
  out(`טוקן הבוט: ${existsSync(TOKEN_DPAPI) ? "מוצפן" : existsSync(TOKEN_PLAIN) ? "בקובץ גלוי (לא מוצפן)" : "עדיין לא נשמר"}`);
  out(`מזהה השיחה בטלגרם: ${existsSync(CHAT_DPAPI) ? "מוצפן" : existsSync(CHAT_PLAIN) ? "בקובץ גלוי (לא מוצפן)" : "עדיין לא נשמר"}`);
  const guard = loadGuard(), blockedNow = Object.entries(guard.blocked);
  out(`חסימה אחרי ${guard.blockAfter} כישלונות התחברות ברצף. חסומות עכשיו: ${blockedNow.length ? blockedNow.map(([c, b]) => `${companyName(c)} (${c}, מ-${String(b.since ?? "").slice(0, 10)})`).join(", ") : "אין"}`);
  out("SET_SECRET_OK listed");
  process.exit(0);
}

// ---------- settings that need no typing: --accounts, --days-back, --unblock, --block-after ----------
// Checked first, all of them, so a mistake changes nothing. Then written: the settings file (encrypted, checked) and the guard file.
const settingsDone = [];
async function applySettings() {
  let daysBack, accounts, blockAfter;
  if (DAYS_BACK != null) {
    if (DAYS_BACK === "default") daysBack = null;
    else if (/^\d+$/.test(DAYS_BACK) && +DAYS_BACK >= 1 && +DAYS_BACK <= 365) daysBack = +DAYS_BACK;
    else fail("bad_days_back (a whole number from 1 to 365, or default) (nothing changed)");
  }
  if (BLOCK_AFTER != null) {
    if (/^\d+$/.test(BLOCK_AFTER) && +BLOCK_AFTER >= 1 && +BLOCK_AFTER <= BLOCK_AFTER_MAX) blockAfter = +BLOCK_AFTER;
    else fail(`bad_block_after (1 to ${BLOCK_AFTER_MAX}; default ${BLOCK_AFTER_DEFAULT}) (nothing changed)`);
  }
  let loaded = null;
  if (ACCOUNTS != null || DAYS_BACK != null) loaded = await loadConfig();
  if (ACCOUNTS != null) {
    if (ACCOUNTS === "all") accounts = null;
    else {
      accounts = [...new Set(ACCOUNTS.split(",").map((s) => s.trim()).filter(Boolean))];
      const known = new Set([...profile.cards.map((c) => c.company), ...loaded.config.accounts.map((a) => a.companyId)].filter(Boolean));
      const unknown = accounts.filter((a) => !known.has(a));
      if (!accounts.length || unknown.length) fail(`unknown_company ${unknown.join(",") || "(none given)"} (known: ${[...known].join(", ") || "none"}) (nothing changed)`);
    }
  }
  if (UNBLOCK != null && !/^[A-Za-z0-9_-]+$/.test(UNBLOCK)) fail("bad_company (nothing changed)");
  if (loaded) {
    const { config } = loaded;
    config.options = config.options && typeof config.options === "object" ? config.options : {};
    config.options.scraping = config.options.scraping && typeof config.options.scraping === "object" ? config.options.scraping : {};
    const sc = config.options.scraping;
    if (daysBack !== undefined) { if (daysBack == null) delete sc.daysBack; else sc.daysBack = daysBack; settingsDone.push(`daysBack=${daysBack ?? "default"}`); }
    if (accounts !== undefined) {
      if (accounts == null) delete sc.accountsToScrape;
      else {
        // moneyman picks accounts by their scrapeId label (a bare companyId still works but is "legacy" there): give each account its companyId as label
        for (const a of config.accounts) if (!a.scrapeId && a.companyId) a.scrapeId = a.companyId;
        sc.accountsToScrape = accounts;
      }
      settingsDone.push(`accounts=${accounts ? accounts.join(",") : "all"}`);
    }
    if (!Object.keys(sc).length) delete config.options.scraping;
    if (!Object.keys(config.options).length) delete config.options;
    try { dpapiWriteText(JSON.stringify(config, null, 2), CONFIG_DPAPI); } catch { fail("encrypt_failed settings (nothing changed)"); }
  }
  if (UNBLOCK != null || blockAfter !== undefined) {
    const guard = loadGuard();
    if (blockAfter !== undefined) { guard.blockAfter = blockAfter; settingsDone.push(`block_after=${blockAfter}`); }
    if (UNBLOCK != null) { const was = unblock(guard, UNBLOCK); settingsDone.push(`unblocked=${UNBLOCK}${was ? "" : "(was_not_blocked)"}`); }
    try { saveGuard(guard); } catch { fail(`guard_write_failed${loaded ? " (the settings were saved)" : " (nothing changed)"}`); }
  }
}
if (SETTINGS_ONLY) {
  await applySettings();
  out(`SET_SECRET_OK ${settingsDone.join(" ")}${settingsDone.some((d) => /^(daysBack|accounts)=/.test(d)) ? " checked=yes" : ""}`);
  process.exit(0);
}

// ---------- what to ask ----------
const cardCompanies = [...new Set(profile.cards.map((c) => String(c.company ?? "")).filter(Boolean))];
let wantToken = true, jobs = cardCompanies.map((c) => ({ company: c, fields: fieldsOf(c) }));
if (ONLY) {
  if (ONLY === "token") { jobs = []; }
  else {
    wantToken = false;
    const [company, field] = ONLY.split(".");
    if (!fieldsOf(company).length) fail(`unknown_company ${company} (known: ${cardCompanies.join(", ") || "none in profile.json"})`);
    if (field && !fieldsOf(company).includes(field)) fail(`unknown_field ${field} (fields of ${company}: ${fieldsOf(company).join(", ")})`);
    jobs = [{ company, fields: field ? [field] : fieldsOf(company) }];
  }
}
if (!jobs.length && !wantToken) fail("nothing_to_ask");
for (const j of jobs) if (!j.fields.length) fail(`no_login_fields ${j.company}`);

async function askValue(question, { twice = false, check = null, hint = "" } = {}) {
  for (let tries = 0; tries < 3; tries++) {
    const v = (await askHidden(`${question}: `)).trim();
    if (!v) { out("  לא הוקלד כלום. נסי שוב."); continue; }
    if (check && !check(v)) { out(`  ${hint} נסי שוב.`); continue; }
    if (twice && (await askHidden("  שוב, לאימות: ")).trim() !== v) { out("  שתי ההקלדות לא זהות. נסי שוב."); continue; }
    out("  התקבל.");
    return v;
  }
  fail("too_many_tries (nothing changed)");
}

out("ההקלדה מוסתרת: מה שתקלידי או תדביקי (לחיצה ימנית או Ctrl+V) לא יופיע על המסך. Enter מסיים, Ctrl+C מבטל בלי לשמור.");
const typed = [];
let token = null;
try {
  for (const j of jobs) {
    out(`\n${companyName(j.company)}:`);
    const values = {};
    for (const f of j.fields) {
      values[f] = await askValue(`  ${label(f)}`, {
        twice: SECRET_FIELDS.has(f),
        check: f === "card6Digits" ? (v) => /^\d{6}$/.test(v) : (f === "id" || f === "nationalID") ? (v) => /^\d{5,9}$/.test(v) : null,
        hint: f === "card6Digits" ? "צריך בדיוק 6 ספרות." : "צריך רק ספרות.",
      });
    }
    typed.push({ company: j.company, values });
  }
  if (wantToken) {
    out("\nטוקן הבוט מ-BotFather:");
    token = await askValue("  טוקן", { twice: true, check: (v) => /^\d{5,}:[A-Za-z0-9_-]{30,}$/.test(v), hint: "זה לא נראה כמו טוקן של בוט (מספר, נקודתיים, ואחריהם רצף אותיות)." });
  }
} catch (e) {
  if (e instanceof Cancelled) { out(""); fail("cancelled (nothing changed)"); }
  throw e;
}

// ---------- write: settings, then token. Each is checked by decrypting it again ----------
const done = [];
if (typed.length) {
  const { config } = await loadConfig();
  for (const t of typed) {
    let acc = config.accounts.find((a) => a.companyId === t.company);
    if (!acc) { acc = { companyId: t.company }; config.accounts.push(acc); }
    Object.assign(acc, t.values);
  }
  try { dpapiWriteText(JSON.stringify(config, null, 2), CONFIG_DPAPI); } catch { fail("encrypt_failed settings (nothing changed)"); }
  done.push(`settings=${typed.map((t) => t.company + (ONLY?.includes(".") ? "." + Object.keys(t.values)[0] : "")).join(",")}`);
}
// a company whose login was just saved again may be tried again: its block after failed logins is removed
if (typed.length) {
  const guard = loadGuard();
  const freed = typed.map((t) => t.company).filter((c) => unblock(guard, c));
  if (freed.length) {
    try { saveGuard(guard); done.push(`unblocked=${freed.join(",")}`); out(`החסימה אחרי כישלונות התחברות הוסרה: ${freed.map(companyName).join(", ")}. ההרצה הבאה תנסה להתחבר שוב.`); }
    catch { out("שימי לב: לא הצלחתי להסיר את החסימה. אפשר להריץ: --unblock " + freed.join(",")); }
  }
}
if (token) {
  try { dpapiWriteText(token, TOKEN_DPAPI); } catch { fail(`encrypt_failed token${done.length ? " (the settings were saved)" : " (nothing changed)"}`); }
  done.push("token");
}

// ---------- old plain files ----------
const plains = [[typed.length, CONFIG_PLAIN, CONFIG_DPAPI], [token, TOKEN_PLAIN, TOKEN_DPAPI]].filter(([w, p, e]) => w && existsSync(p) && existsSync(e));
let removed = [];
for (const [, p] of plains) {
  if (DELETE_PLAIN) { rmSync(p); removed.push(p.split(/[\\/]/).pop()); }
  else out(`שימי לב: הקובץ הגלוי הישן ${p.split(/[\\/]/).pop()} עדיין קיים. הוא כבר לא בשימוש (המוצפן נקרא קודם). למחיקה: הוסיפי --delete-plain.`);
}
out(`SET_SECRET_OK ${done.join(" ")} checked=yes${removed.length ? ` plain_removed=${removed.join(",")}` : ""}`);
