// Automatic test of the setup tools, with made-up values only, in a temporary folder (never the real secrets):
//   tools/telegram-chat-id.mjs      against a local stand-in for Telegram (nothing goes to the internet, no message is sent)
//   tools/set-secret.mjs            --accounts, --days-back, --block-after, --unblock, and the unblock when a login is saved again
//   lib/login-guard.mjs             the count of failed logins, the block, and the settings without the blocked companies
//   nightly.mjs --dry-run           a blocked company is named and left out, a second failure blocks, the messages say so
//   node tools/safety/setup-tools-test.mjs
// Prints PASS / FAIL lines and SETUP_TOOLS_TEST_OK or SETUP_TOOLS_TEST_FAIL <n>. Exit code 0 only when all passed.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const CODE = resolve(fileURLToPath(import.meta.url), "../../..");
let failed = 0;
const ok = (cond, what) => { console.log(`${cond ? "PASS" : "FAIL"} ${what}`); if (!cond) failed++; };

// ---------- made-up values (none of them is real) ----------
const FAKE = {
  token: "123456789:AAFAKEfaketokenFAKEfaketoken000000x",
  chat: "555000111", chat2: "555000222", group: "-100999000",
  maxUser: "fake-user-7731", maxPass: "Fake-Pass-ש1!xq", isrId: "000000018", isrCard6: "654321", isrPass: "FakeIsra#2026zz", isrPass2: "FakeIsra#Changed99",
};

// ---------- a temporary installation: profile (root = the temp folder) + secrets ----------
const TMP = mkdtempSync(join(tmpdir(), "setup-tools-test-"));
const SECRETS = join(TMP, "secrets");
mkdirSync(join(SECRETS, "backups"), { recursive: true });
writeFileSync(join(SECRETS, "backups", "sheet-2026-01-01_0000.json"), JSON.stringify({ tabs: {} })); // an empty sheet, for the dry run
const PROFILE = join(TMP, "profile.json");
writeFileSync(PROFILE, JSON.stringify({
  displayName: "בדיקה", root: TMP, accounts: [
    { id: "card-1", kind: "card", company: "max", source: "מקס", last4: "0000" },
    { id: "card-2", kind: "card", company: "isracard", source: "ישראכרט", last4: "1111" },
  ], features: {},
}));
process.env.MONEYMAN_PROFILE = PROFILE; process.env.MONEYMAN_SECRETS = SECRETS; // for the modules imported below

// ---------- the stand-in for Telegram ----------
let answer = () => ({ ok: true, result: [] }); // what getUpdates returns now
const calls = [];
const server = createServer((req, res) => {
  calls.push(req.url);
  const [body, status] = (() => { const a = answer(req.url); return [a, a.ok ? 200 : a.error_code ?? 400]; })();
  res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const API = `http://127.0.0.1:${server.address().port}`;
const ENV = { ...process.env, MONEYMAN_PROFILE: PROFILE, MONEYMAN_SECRETS: SECRETS, MONEYMAN_TELEGRAM_API: API };

const cfg = await import("../../lib/config.mjs");
const lg = await import("../../lib/login-guard.mjs");

// ---------- helpers ----------
const sha = (b) => createHash("sha256").update(b).digest("hex");
function scan(dir) { const m = new Map(); for (const e of readdirSync(dir, { withFileTypes: true })) { const p = join(dir, e.name); if (e.isDirectory()) for (const [k, v] of scan(p)) m.set(k, v); else m.set(p, sha(readFileSync(p))); } return m; }
const sameScan = (a, b) => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);
const secretValues = [FAKE.token, FAKE.chat, FAKE.chat2, FAKE.maxPass, FAKE.isrPass, FAKE.isrPass2, FAKE.maxUser, FAKE.isrId];
const printsSecret = (text) => secretValues.some((v) => text.includes(v));
const holdsSecret = (buf) => secretValues.some((v) => buf.includes(Buffer.from(v, "utf-8")) || buf.includes(Buffer.from(v, "utf16le")));
// async, so the stand-in server above keeps answering while the tool runs
function run(script, args, lines = []) {
  return new Promise((done) => {
    const p = spawn(process.execPath, [join(CODE, script), ...args], { env: ENV, cwd: CODE, stdio: ["pipe", "pipe", "pipe"] });
    let text = ""; p.stdout.on("data", (b) => { text += b; }); p.stderr.on("data", (b) => { text += b; });
    p.stdin.end(lines.length ? lines.join("\n") + "\n" : "");
    p.on("close", (code) => done({ code, text }));
  });
}
const chatTool = (args = []) => run("tools/telegram-chat-id.mjs", ["--wait", "0", ...args]);
const setSecret = (args, lines) => run("tools/set-secret.mjs", args, lines);
const msg = (id, type = "private") => ({ update_id: Math.floor(Math.random() * 1e6), message: { message_id: 1, chat: { id: Number(id), type }, text: "/start" } });
const readChat = () => cfg.dpapiRead(cfg.CHAT_DPAPI);
const conf = () => JSON.parse(cfg.dpapiRead(cfg.CONFIG_DPAPI));

try {
  // ================= 1. the chat id tool =================
  {
    const r = await chatTool();
    ok(r.code === 1 && /TG_CHAT_ERR no_token/.test(r.text) && calls.length === 0, "chat id: no token saved yet: stops before asking Telegram");
  }
  cfg.dpapiWriteText(FAKE.token, cfg.TOKEN_DPAPI);
  {
    const before = scan(TMP);
    const r = await chatTool();
    ok(r.code === 1 && /TG_CHAT_ERR no_message_yet/.test(r.text), "chat id: no message to the bot yet: says so");
    ok(sameScan(before, scan(TMP)), "chat id: nothing written when there is no message");
    ok(calls.at(-1)?.startsWith(`/bot${FAKE.token}/getUpdates`), "chat id: asks getUpdates with the stored (encrypted) token");
  }
  {
    // her /start, and a message in a group the bot is in: only the private chat counts
    answer = () => ({ ok: true, result: [msg(FAKE.group, "supergroup"), msg(FAKE.chat)] });
    const before = scan(TMP);
    const r = await chatTool();
    ok(r.code === 0 && /TG_CHAT_OK saved checked=yes/.test(r.text), "chat id: one private chat: saved");
    ok(readChat() === FAKE.chat, "chat id: the encrypted file decrypts to her chat id");
    const added = [...scan(TMP).keys()].filter((k) => !before.has(k)).map((k) => k.slice(SECRETS.length + 1));
    ok(JSON.stringify(added) === JSON.stringify(["telegram-chat.txt.dpapi"]), `chat id: only the encrypted file was added (${added.join(", ")})`);
    ok([...scan(TMP).keys()].every((k) => !holdsSecret(readFileSync(k))), "chat id: no file holds the chat id or the token in plain text");
    ok(!printsSecret(r.text), "chat id: printed neither the token nor the chat id");
    ok(cfg.readTelegramChat() === FAKE.chat, "readers: readTelegramChat takes the encrypted copy");
    ok(calls.every((u) => !/sendMessage|getUpdates\?.*offset/.test(u)), "chat id: sent no message and marked nothing as read");
  }
  {
    const r = await chatTool();
    ok(r.code === 0 && /TG_CHAT_OK unchanged/.test(r.text), "chat id: run again with the same chat: unchanged");
  }
  {
    answer = () => ({ ok: true, result: [msg(FAKE.chat2)] });
    const before = scan(TMP);
    const r = await chatTool();
    ok(r.code === 1 && /different_chat_stored/.test(r.text) && sameScan(before, scan(TMP)), "chat id: a different chat is not saved over the stored one");
    const r2 = await chatTool(["--replace"]);
    ok(r2.code === 0 && /TG_CHAT_OK replaced/.test(r2.text) && readChat() === FAKE.chat2, "chat id: --replace replaces it");
    ok(!printsSecret(r.text + r2.text), "chat id: printed no chat id when refusing or replacing");
  }
  {
    answer = () => ({ ok: true, result: [msg(FAKE.chat), msg(FAKE.chat2)] });
    const before = scan(TMP);
    const r = await chatTool(["--replace"]);
    ok(r.code === 1 && /several_chats n=2/.test(r.text) && sameScan(before, scan(TMP)), "chat id: two people wrote to the bot: nothing saved, even with --replace");
    ok(!printsSecret(r.text), "chat id: printed none of the two chat ids");
  }
  for (const [code, word] of [[409, "webhook_set"], [401, "bad_token"], [500, "api_error 500"]]) {
    answer = () => ({ ok: false, error_code: code, description: `fake ${code} for ${FAKE.token}` });
    const r = await chatTool();
    ok(r.code === 1 && r.text.includes(`TG_CHAT_ERR ${word}`) && !printsSecret(r.text), `chat id: Telegram answers ${code}: ${word}, nothing of the answer printed`);
  }
  {
    // waiting: no message on the first ask, her message on the second
    let n = 0;
    answer = () => (++n < 2 ? { ok: true, result: [] } : { ok: true, result: [msg(FAKE.chat)] });
    const r = await run("tools/telegram-chat-id.mjs", ["--wait", "5", "--replace"]);
    ok(r.code === 0 && /TG_CHAT_OK replaced/.test(r.text) && n >= 2 && readChat() === FAKE.chat, "chat id: --wait keeps asking until her message arrives");
  }
  {
    // an old plain file: still read when there is no encrypted copy, kept unless --delete-plain
    rmSync(cfg.CHAT_DPAPI);
    writeFileSync(cfg.CHAT_PLAIN, FAKE.chat + "\n");
    ok(cfg.readTelegramChat() === FAKE.chat, "readers: the plain telegram-chat.txt still works without an encrypted copy");
    answer = () => ({ ok: true, result: [msg(FAKE.chat)] });
    const r = await chatTool();
    ok(r.code === 0 && /TG_CHAT_OK saved/.test(r.text) && existsSync(cfg.CHAT_PLAIN), "chat id: the same chat as the plain file: encrypted, the plain file kept");
    const r2 = await chatTool(["--delete-plain"]);
    ok(r2.code === 0 && /plain_removed=telegram-chat.txt/.test(r2.text) && !existsSync(cfg.CHAT_PLAIN) && readChat() === FAKE.chat, "chat id: --delete-plain removes the plain file after the encrypted one is there");
  }
  {
    const r = await run("tools/telegram-chat-id.mjs", ["--wait", "9999"]);
    ok(r.code === 1 && /bad_wait/.test(r.text), "chat id: a wait over 600 seconds is refused");
  }

  // ================= 2. set-secret: settings with no typing =================
  const START = { accounts: [
    { companyId: "max", username: FAKE.maxUser, password: FAKE.maxPass },
    { companyId: "isracard", id: FAKE.isrId, card6Digits: FAKE.isrCard6, password: FAKE.isrPass },
  ], storage: {} };
  cfg.dpapiWriteText(JSON.stringify(START, null, 2), cfg.CONFIG_DPAPI);
  const logins = (c) => JSON.stringify(c.accounts.map(({ scrapeId, ...a }) => a));
  {
    const r = await setSecret(["--days-back", "30"]);
    const c = conf();
    ok(r.code === 0 && /SET_SECRET_OK daysBack=30 checked=yes/.test(r.text) && c.options?.scraping?.daysBack === 30, "--days-back 30: written to options.scraping.daysBack");
    ok(logins(c) === logins(START) && !printsSecret(r.text), "--days-back: the logins stay exactly as they were, nothing printed");
  }
  for (const bad of ["0", "366", "abc", "12.5"]) {
    const before = scan(TMP);
    const r = await setSecret(["--days-back", bad]);
    ok(r.code === 1 && /bad_days_back/.test(r.text) && sameScan(before, scan(TMP)), `--days-back ${bad}: refused, nothing changed`);
  }
  {
    const r = await setSecret(["--days-back", "365"]);
    ok(r.code === 0 && conf().options.scraping.daysBack === 365, "--days-back 365 (the maximum) is accepted");
    const r2 = await setSecret(["--days-back", "default"]);
    ok(r2.code === 0 && conf().options === undefined, "--days-back default: removed, so moneyman's 10 days apply again");
  }
  {
    const r = await setSecret(["--accounts", "max"]);
    const c = conf();
    ok(r.code === 0 && /SET_SECRET_OK accounts=max checked=yes/.test(r.text) && JSON.stringify(c.options?.scraping?.accountsToScrape) === '["max"]', "--accounts max: only max is pulled");
    ok(c.accounts.every((a) => a.scrapeId === a.companyId) && logins(c) === logins(START), "--accounts: each account gets its companyId as label (scrapeId), the logins unchanged");
    const list = await setSecret(["--list"]);
    ok(/חברות למשיכה: max/.test(list.text) && /טווח המשיכה: 10 ימים/.test(list.text) && /מזהה השיחה בטלגרם: מוצפן/.test(list.text) && !printsSecret(list.text), "--list shows the companies, the range and the chat id state, no values");
    const before = scan(TMP);
    const r2 = await setSecret(["--accounts", "max,leumi"]);
    ok(r2.code === 1 && /unknown_company leumi/.test(r2.text) && sameScan(before, scan(TMP)), "--accounts with an unknown company: refused, nothing changed");
    const r3 = await setSecret(["--accounts", "all"]);
    ok(r3.code === 0 && conf().options === undefined, "--accounts all: every company again");
  }
  {
    const before = scan(TMP);
    const r = await setSecret(["--only", "max", "--days-back", "5"]);
    ok(r.code === 1 && /separate_runs/.test(r.text) && sameScan(before, scan(TMP)), "--days-back together with --only: refused before any typing");
    const r2 = await setSecret(["--days-back"]);
    ok(r2.code === 1 && /missing_value --days-back/.test(r2.text), "--days-back with no number: refused");
  }

  // ================= 3. the block after failed logins =================
  {
    const g = lg.loadGuard(join(TMP, "none.json"));
    ok(g.blockAfter === 2, "guard: blocks after 2 failures in a row by default");
    let res = lg.recordPull(g, { ended: true, failedIds: ["max"] });
    ok(res.newlyBlocked.length === 0 && g.fails.max === 1, "guard: one failure is counted, not blocked");
    lg.recordPull(g, { ended: false, failedIds: [] });
    ok(g.fails.max === 1, "guard: a pull that did not end (network) does not reset the count");
    lg.recordPull(g, { ended: true, failedIds: [] });
    ok(!g.fails.max, "guard: a pull that ended without max failing resets its count");
    lg.recordPull(g, { ended: true, failedIds: ["max"] });
    res = lg.recordPull(g, { ended: true, failedIds: ["max", "isracard"] });
    ok(JSON.stringify(res.newlyBlocked) === '["max"]' && g.blocked.max?.fails === 2 && g.fails.isracard === 1, "guard: a second failure in a row blocks max; isracard counts 1");
    res = lg.recordPull(g, { ended: true, failedIds: ["max"] });
    ok(res.newlyBlocked.length === 0 && g.blocked.max.fails === 2, "guard: a blocked company is not counted again or blocked twice");
    const g1 = { ...lg.loadGuard(join(TMP, "none.json")), blockAfter: 1 };
    ok(JSON.stringify(lg.recordPull(g1, { ended: true, failedIds: ["max"] }).newlyBlocked) === '["max"]', "guard: --block-after 1 blocks at the first failure (rule 11)");
    ok(lg.unblock(g, "max") && !g.blocked.max, "guard: unblock removes the block");
    const c1 = structuredClone(START);
    ok(JSON.stringify(lg.withoutBlocked(c1, ["max"])) === '{"removed":1,"nothingLeft":false}' && c1.accounts.length === 1 && c1.accounts[0].companyId === "isracard", "guard: the settings without max keep isracard");
    const c2 = structuredClone(START);
    ok(lg.withoutBlocked(c2, ["max", "isracard"]).nothingLeft, "guard: every company blocked: nothing left to pull");
    const c3 = { ...structuredClone(START), options: { scraping: { accountsToScrape: ["max"] } } };
    ok(lg.withoutBlocked(c3, ["max"]).nothingLeft, "guard: accountsToScrape names only the blocked one: nothing left (not 'all')");
  }
  {
    const before = scan(TMP);
    const r = await setSecret(["--block-after", "4"]);
    ok(r.code === 1 && /bad_block_after/.test(r.text) && sameScan(before, scan(TMP)), "--block-after 4: refused (at most 3)");
    const r2 = await setSecret(["--block-after", "1"]);
    ok(r2.code === 0 && /block_after=1/.test(r2.text) && lg.loadGuard().blockAfter === 1, "--block-after 1: written to login-guard.json");
    await setSecret(["--block-after", "2"]);
  }
  {
    lg.saveGuard({ blockAfter: 2, fails: {}, blocked: { max: { since: "2026-01-01T00:00:00Z", fails: 2 } } });
    const list = await setSecret(["--list"]);
    ok(/חסומות עכשיו: מקס \(max/.test(list.text), "--list names the blocked company");
    const r = await setSecret(["--unblock", "max"]);
    ok(r.code === 0 && /unblocked=max/.test(r.text) && !lg.loadGuard().blocked.max, "--unblock max removes the block");
  }
  {
    lg.saveGuard({ blockAfter: 2, fails: {}, blocked: { isracard: { since: "2026-01-01T00:00:00Z", fails: 2 } } });
    const r = await setSecret(["--only", "isracard.password"], [FAKE.isrPass2, FAKE.isrPass2]);
    ok(r.code === 0 && /unblocked=isracard/.test(r.text) && !lg.loadGuard().blocked.isracard, "saving isracard's password again removes its block on its own");
    ok(conf().accounts[1].password === FAKE.isrPass2 && !printsSecret(r.text), "...and the new password is saved, nothing printed");
  }

  // ================= 4. the nightly run (dry: nothing sent, nothing saved) =================
  const nightly = (sim) => run("nightly.mjs", ["--dry-run", `--simulate=${sim}`]);
  {
    lg.saveGuard({ blockAfter: 2, fails: { isracard: 1 }, blocked: { max: { since: "2026-01-01T00:00:00Z", fails: 2 } } });
    const guardBefore = readFileSync(lg.GUARD_FILE, "utf-8");
    const r = await nightly("login:isracard");
    ok(/NIGHTLY_BLOCKED max/.test(r.text), "nightly: names the blocked company and leaves it out");
    ok(/WOULD_BLOCK isracard/.test(r.text) && /WOULD_SEND 🔒 ההתחברות ל-ישראכרט נכשלה 2 פעמים ברצף/.test(r.text), "nightly: a second failure in a row blocks, with one message that says so");
    ok(!/WOULD_SEND 🚨 ההתחברות/.test(r.text), "nightly: no second 'login failed' message for the company just blocked");
    ok(readFileSync(lg.GUARD_FILE, "utf-8") === guardBefore, "nightly --dry-run: login-guard.json is not changed");
  }
  {
    lg.saveGuard({ blockAfter: 2, fails: {}, blocked: {} });
    const r = await nightly("login:max");
    ok(/WOULD_SEND 🚨 ההתחברות ל-מקס נכשלה בהרצה היומית.*אם גם ההרצה הבאה תיכשל/.test(r.text) && !/WOULD_BLOCK/.test(r.text), "nightly: a first failure: the usual message, and that the next one will block");
    const r2 = await nightly("all-blocked");
    ok(/NIGHTLY_ALL_BLOCKED/.test(r2.text) && !/WOULD_SEND 🚨 moneyman נכשל/.test(r2.text), "nightly: everything blocked: no pull, no new failure message");
    const r3 = await nightly("ok");
    ok(!/WOULD_SEND 🚨|WOULD_SEND 🔒|NIGHTLY_BLOCKED/.test(r3.text), "nightly: a normal night says nothing about blocks");
  }
  ok(calls.every((u) => !/sendMessage/.test(u)), "no message was sent to the Telegram stand-in at any point");
} finally {
  server.close();
  rmSync(TMP, { recursive: true, force: true });
}
console.log(failed ? `SETUP_TOOLS_TEST_FAIL ${failed}` : "SETUP_TOOLS_TEST_OK");
process.exit(failed ? 1 : 0);
