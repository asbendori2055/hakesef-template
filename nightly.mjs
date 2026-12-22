// The nightly run, in Node (run.ps1 is now a thin wrapper that calls this, so the Windows scheduled task stays as it is).
// Same steps, same order and same Telegram messages as the old run.ps1:
//   1. moneyman pulls the cards (run-with-sheets.mjs)         -> on failure: one alert, no amounts
//   2. build-tnuot.mjs rebuilds "תנועות" and "עדכניות"         -> alert if it failed, alert if the cards are stale
//   3. learn.mjs (targets, the two-weekly insights report)    -> message when a report is ready
//   4. alerts.mjs                                             -> its ALERT lines, as one message
//   5. fund-mor.mjs (money-market fund, once a month, only if the profile has one)
// New here:
//   - waits for the network before the pull (up to 5 minutes). With no network it ends quietly, with no alert.
//   - a failure that looks like a network problem alerts only after a full day without a successful pull.
//   - a failed login names the institution and says the password may have been changed.
//   - after repeated failed logins in a row (default 2, lib/login-guard.mjs) the company is blocked: left out of the pull,
//     one message says so, until its password is saved again with tools/set-secret.mjs (or --unblock).
//
//   node nightly.mjs                               the real run
//   node nightly.mjs --dry-run [--simulate=…]      no pull from the banks, nothing sent to Telegram, nothing written to the sheet or to the logs:
//       the other steps run against the latest local backup (tools/safety/fake-sheets), and every message is printed as "WOULD_SEND …".
//       --simulate=ok (default) | fail | login:<company id> | network | network-old | offline | all-blocked   what the pull "returned"
// All output is UTF-8. Prints no amounts.
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { lookup } from "node:dns/promises";
import { delimiter, join } from "node:path";
import { CODE, ROOT, SECRETS, LOGS, APP, NODE_DIR } from "./lib/paths.mjs";
import { profile, CARD_SOURCE } from "./lib/profile.mjs";
import { tgSend } from "./lib/telegram.mjs";
import { blockedIds, loadGuard, recordPull, saveGuard } from "./lib/login-guard.mjs";

const DRY = process.argv.includes("--dry-run");
const SIM = DRY ? (process.argv.find((a) => a.startsWith("--simulate=")) || "--simulate=ok").slice(11) : "";
const say = (s) => console.log(s);
const send = (text) => tgSend(text, { dry: DRY });
const stamp = () => new Date().toLocaleString("sv-SE", { timeZone: "Asia/Jerusalem" }).slice(0, 16);
const LOGREF = "secrets\\logs\\"; // as shown in the messages

// ---------- running a step ----------
const env = { ...process.env, PATH: NODE_DIR + delimiter + process.env.PATH, TZ: "Asia/Jerusalem",
  MONEYMAN_CONFIG_PATH: join(SECRETS, "config.jsonc"), MONEYMAN_UNSAFE_STDOUT: "false", MONEYMAN_LOG_FILE_PATH: join(LOGS, "moneyman.log") };
let dryEnv = null;
if (DRY) {
  const dir = join(SECRETS, "backups"), list = existsSync(dir) ? readdirSync(dir).filter((f) => /^sheet-.*\.json$/.test(f)).sort() : [];
  if (!list.length) { say("DRY_RUN_ERR no backup: run tools/safety/backup-sheet.mjs first"); process.exit(2); }
  dryEnv = { SAFETY_BACKUP: join(dir, list.at(-1)), HTTPS_PROXY: "http://127.0.0.1:9", HTTP_PROXY: "http://127.0.0.1:9" };
  say(`DRY_RUN simulate=${SIM} backup=${list.at(-1)}`);
}
// runs a script of this project and returns { code, text }. echo: also pass its output through (the scheduled task keeps it in last-run.log)
function run(script, args = [], { cwd = ROOT, echo = false } = {}) {
  const hook = DRY ? ["--import", new URL("./tools/safety/fake-sheets-hook.mjs", import.meta.url).href] : [];
  return new Promise((done) => {
    const p = spawn(process.execPath, [...hook, join(CODE, script), ...args], { cwd, env: { ...env, ...(dryEnv ?? {}) }, stdio: ["ignore", "pipe", "pipe"] });
    let text = "";
    const on = (b) => { const s = b.toString("utf-8"); text += s; if (echo) process.stdout.write(s); };
    p.stdout.on("data", on); p.stderr.on("data", on);
    p.on("error", (e) => done({ code: 1, text: text + String(e.message) }));
    p.on("close", (code) => done({ code, text }));
  });
}
function log(file, text) {
  if (DRY) return;
  try { mkdirSync(LOGS, { recursive: true }); appendFileSync(join(LOGS, file), `${stamp()} ${text.trim()}\n`, "utf-8"); } catch {}
}

// ---------- what the run remembers between nights (local: it is about this computer's runs) ----------
const MEMO = join(LOGS, "nightly-state.json");
const memo = (() => { try { return JSON.parse(readFileSync(MEMO, "utf-8")); } catch { return {}; } })();
const saveMemo = () => { if (!DRY) try { mkdirSync(LOGS, { recursive: true }); writeFileSync(MEMO, JSON.stringify(memo)); } catch {} };
const hoursSince = (iso) => (iso ? (Date.now() - Date.parse(iso)) / 3600000 : null);

// ---------- network ----------
async function online() {
  try { await lookup("sheets.googleapis.com"); } catch { return false; }
  try { await fetch("https://www.google.com/generate_204", { method: "HEAD", signal: AbortSignal.timeout(6000) }); return true; } catch { return false; }
}
async function waitForNetwork(minutes = 5) {
  if (DRY) return SIM !== "offline";
  for (const until = Date.now() + minutes * 60000; ;) {
    if (await online()) return true;
    if (Date.now() > until) return false;
    await new Promise((r) => setTimeout(r, 15000));
  }
}
const NET_ERR = /ENOTFOUND|EAI_AGAIN|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENETUNREACH|ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ERR_NETWORK_CHANGED|ERR_CONNECTION_|ERR_TIMED_OUT/;

// ---------- 1. the pull ----------
if (!(await waitForNetwork())) {
  // nothing can be pulled, built or sent without a network: end quietly. The stale-cards alert covers a long gap once the network is back.
  if (!memo.firstNetFail) memo.firstNetFail = new Date().toISOString();
  saveMemo();
  say("NIGHTLY_NO_NETWORK ended without running");
  process.exit(0);
}
// companies blocked after repeated failed logins are left out (run-with-sheets.mjs reads this list)
const guard = loadGuard();
const nameOf = (id) => CARD_SOURCE[id] ?? profile.accounts.find((a) => a.institution === id || a.company === id)?.source ?? id;
const blocked = blockedIds(guard);
if (blocked.length) { env.MONEYMAN_SKIP_COMPANIES = blocked.join(","); say(`NIGHTLY_BLOCKED ${blocked.join(",")} (not tried: unblock with tools/set-secret.mjs)`); }
let pull;
if (DRY && SIM === "all-blocked") pull = { code: 0, text: "ALL_ACCOUNTS_BLOCKED nothing to pull\n" };
else if (DRY) {
  const fake = { ok: "{ failed: false, failedLogins: [] }", fail: "{ failed: true, failedLogins: [] }", network: "Error: getaddrinfo ENOTFOUND example\n{ failed: true, failedLogins: [] }",
    "network-old": "Error: getaddrinfo ENOTFOUND example\n{ failed: true, failedLogins: [] }" };
  const login = /^login:(.+)$/.exec(SIM);
  pull = { code: 0, text: "Scraping ended\n" + (login ? `{ failed: true, failedLogins: [ { companyId: '${login[1]}', scrapeId: 'demo' } ] }` : fake[SIM] ?? fake.ok) };
  if (SIM === "network-old") memo.lastOk = new Date(Date.now() - 30 * 3600000).toISOString();
  else if (SIM === "network") memo.lastOk = new Date(Date.now() - 2 * 3600000).toISOString();
} else pull = await run("run-with-sheets.mjs", [], { cwd: APP, echo: true });

const ok = pull.code === 0 && /Scraping ended/.test(pull.text) && /failed: false/.test(pull.text) && /failedLogins: \[\]/.test(pull.text);
// which logins failed, if moneyman named them: "failedLogins: [ { companyId: 'max', … } ]"
const failBlock = (/failedLogins: \[([\s\S]*?)\]\s*\}/.exec(pull.text) ?? [])[1] ?? "";
const ids = [...new Set([...failBlock.matchAll(/companyId: '([^']+)'/g)].map((m) => m[1]))];
const { newlyBlocked, counts } = recordPull(guard, { ended: /Scraping ended/.test(pull.text), failedIds: ids });
if (DRY) { if (newlyBlocked.length) say(`WOULD_BLOCK ${newlyBlocked.join(",")}`); } else try { saveGuard(guard); } catch {}
const allBlocked = /ALL_ACCOUNTS_BLOCKED/.test(pull.text);
if (ok) { memo.lastOk = new Date().toISOString(); delete memo.firstNetFail; }
else if (allBlocked) say("NIGHTLY_ALL_BLOCKED nothing pulled (every company is blocked after failed logins; already alerted)");
else {
  const failedNow = ids.filter((id) => !guard.blocked[id]); // (a company blocked now or before is told once, when it is blocked)
  for (const id of newlyBlocked)
    await send(`🔒 ההתחברות ל-${nameOf(id)} נכשלה ${guard.blocked[id].fails} פעמים ברצף, ולכן ${nameOf(id)} נחסם: ההרצה היומית לא תנסה להתחבר אליו, כדי שהחשבון לא יינעל. ` +
      `קודם בודקים שאפשר להתחבר לאתר מהדפדפן, ואז מעדכנים את הסיסמה (tools\\set-secret.mjs --only ${id}.password), וזה מסיר את החסימה. הלוג: ${LOGREF}last-run.log`);
  for (const id of failedNow) {
    const left = guard.blockAfter - (counts[id] ?? 0);
    await send(`🚨 ההתחברות ל-${nameOf(id)} נכשלה בהרצה היומית. ייתכן שהסיסמה הוחלפה. ` +
      (left === 1 ? "אם גם ההרצה הבאה תיכשל, הניסיונות להתחבר ייחסמו. " : left > 1 ? `אחרי עוד ${left} כישלונות ברצף הניסיונות להתחבר ייחסמו. ` : "") +
      `הלוג: ${LOGREF}last-run.log`);
  }
  if (ids.length) {} // told above, per company
  else if (NET_ERR.test(pull.text)) {
    // a passing network problem is not worth a message; a full day without a successful pull is
    if (!memo.firstNetFail) memo.firstNetFail = new Date().toISOString();
    const since = hoursSince(memo.lastOk ?? memo.firstNetFail);
    if (since != null && since >= 24) await send(`🚨 moneyman נכשל בהרצה היומית. הלוג: ${LOGREF}last-run.log`);
    else say("NIGHTLY_NETWORK_FAILURE no alert yet (less than a day without a successful pull)");
  }
  else await send(`🚨 moneyman נכשל בהרצה היומית. הלוג: ${LOGREF}last-run.log`);
}
saveMemo();

// ---------- 2. the unified tab (also after a failed pull, so the freshness check works) ----------
const build = await run("build-tnuot.mjs", [`--scrape-ok=${ok ? 1 : 0}`]);
log("build-tnuot.log", build.text);
if (!/TNUOT_OK/.test(build.text)) await send(`⚠️ בניית לשונית התנועות נכשלה. הלוג: ${LOGREF}build-tnuot.log`);
const stale = /STALE_CARDS (\d+)/.exec(build.text);
if (stale) await send(`⏳ נתוני הכרטיסים לא עודכנו בהצלחה כבר ${stale[1]} ימים. כדאי לבדוק את moneyman.`);

// ---------- 3. the learning system ----------
const learn = await run("learn.mjs");
log("learn.log", learn.text);
if (/report=yes/.test(learn.text)) await send("📊 דוח התובנות הדו-שבועי מוכן בדשבורד 'הכסף שלי', לשונית תקציב.");
say(`הסתיים. התוצאות ב-${join(SECRETS, "output")} והלוג ב-${LOGS}`);

// ---------- 4. alerts ----------
const alerts = await run("alerts.mjs", DRY ? ["--dry-run"] : []);
const lines = alerts.text.split(/\r?\n/).filter((l) => l.startsWith("ALERT ")).map((l) => l.slice(6));
// the alert lines carry merchants and amounts: a dry run prints only how many there are and the kind of each (its first character)
if (lines.length) { if (DRY) say(`WOULD_SEND (alerts message, ${lines.length} lines: ${lines.map((l) => [...l][0]).join(" ")})`); else await send(lines.join("\n")); }

// ---------- 5. the money-market fund, once a month ----------
const fund = profile.features.moneyMarketFund ? await run("fund-mor.mjs") : { text: "FUND_OK skipped=not_in_profile" };

if (DRY) {
  const status = (t, re) => (re.exec(t) ?? ["(no status line)"])[0].slice(0, 160);
  say(`STEP build-tnuot: ${status(build.text, /TNUOT_OK[^\n]*|[^\n]*Error[^\n]*/)}`);
  say(`STEP learn: ${status(learn.text, /LEARN_OK[^\n]*|[^\n]*Error[^\n]*/)}`);
  say(`STEP alerts: ${status(alerts.text, /ALERTS_OK[^\n]*|[^\n]*Error[^\n]*/)} (alert lines: ${lines.length})`);
  say(`STEP fund: ${status(fund.text, /FUND_\w+[^\n]*|[^\n]*Error[^\n]*/)}`);
}
