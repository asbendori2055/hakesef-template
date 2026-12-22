// Finds the Telegram chat id of the bot's owner and stores it encrypted, without showing it or the bot token.
// She sends her bot any message (pressing "Start" is enough); this tool reads the bot's waiting messages (getUpdates)
// with the token from the encrypted store (tools/set-secret.mjs --only token), and writes the chat id to
// secrets/telegram-chat.txt.dpapi (Windows DPAPI, this Windows user), checked by decrypting it again.
// lib/telegram.mjs and tg-send.ps1 read the encrypted copy first.
//
//   node tools/telegram-chat-id.mjs                 waits up to 120 seconds for her message, then saves
//   node tools/telegram-chat-id.mjs --wait 300      waits longer (seconds, 0-600; 0 = look once)
//   node tools/telegram-chat-id.mjs --replace       a different chat id is already stored: replace it
//   node tools/telegram-chat-id.mjs --copy          also put the number on the clipboard (for OWNER_ID in the Apps Script, step 9.2)
//   add --delete-plain to remove an old plain telegram-chat.txt once the encrypted copy was written and checked
//
// Only private chats count. If more than one person wrote to the bot, nothing is saved (someone else found the bot).
// Sends no message and does not mark the messages as read. Prints neither the token nor the chat id.
// The last line is TG_CHAT_OK ... or TG_CHAT_ERR <reason>.
import { execFileSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { CHAT_DPAPI, CHAT_PLAIN, dpapiWriteText, readSecretText, readTelegramToken } from "../lib/config.mjs";

const out = (s) => console.log(s);
const fail = (why) => { out(`TG_CHAT_ERR ${why}`); process.exit(1); };
if (process.platform !== "win32") fail("windows_only");

const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const WAIT = process.argv.includes("--wait") ? Number(arg("--wait")) : 120;
if (!Number.isInteger(WAIT) || WAIT < 0 || WAIT > 600) fail("bad_wait (seconds, 0 to 600)");
const REPLACE = process.argv.includes("--replace");
const COPY = process.argv.includes("--copy");
const DELETE_PLAIN = process.argv.includes("--delete-plain");
// the automatic test points this at a local stand-in; nothing else sets it
const API = (process.env.MONEYMAN_TELEGRAM_API || "https://api.telegram.org").replace(/\/+$/, "");

let token;
try { token = readTelegramToken(); } catch { fail("no_token (save it first: tools\\set-secret.mjs --only token)"); }

// one getUpdates call. Long polling: Telegram holds the answer up to `timeout` seconds until a message arrives.
// Errors are reported by kind only: the address holds the token, so no error text is ever printed.
async function getUpdates(timeout) {
  let r, j;
  try {
    r = await fetch(`${API}/bot${token}/getUpdates?timeout=${timeout}`, { signal: AbortSignal.timeout((timeout + 15) * 1000) });
    j = await r.json();
  } catch { fail("network (no answer from Telegram; check the internet connection)"); }
  if (!j?.ok) {
    const code = Number(j?.error_code ?? r?.status);
    if (code === 401 || code === 404) fail("bad_token (Telegram does not know this token; save it again: tools\\set-secret.mjs --only token)");
    if (code === 409) fail("webhook_set (the bot already sends its messages to a server, so they cannot be read here; ask before changing anything)");
    fail(`api_error ${Number.isFinite(code) ? code : "unknown"}`);
  }
  return Array.isArray(j.result) ? j.result : [];
}
// the private chats in a list of updates (a message, an edited message, or "Start"/"Stop" of the bot)
const privateChats = (updates) => new Set(updates
  .map((u) => (u.message ?? u.edited_message ?? u.my_chat_member)?.chat)
  .filter((c) => c && c.type === "private" && /^\d+$/.test(String(c.id)))
  .map((c) => String(c.id)));

out(WAIT ? `שלחי עכשיו הודעה כלשהי לבוט שלך בטלגרם (מספיק ללחוץ "Start"). אני מחכה עד ${WAIT} שניות.` : "בודק אם הגיעה הודעה לבוט.");
let chats = new Set();
for (const until = Date.now() + WAIT * 1000; ;) {
  const left = Math.ceil((until - Date.now()) / 1000);
  chats = privateChats(await getUpdates(Math.max(0, Math.min(25, left))));
  if (chats.size || left <= 0) break;
}
if (!chats.size) fail("no_message_yet (send the bot a message, then run this again)");
if (chats.size > 1) {
  out(`הבוט קיבל הודעות מ-${chats.size} אנשים שונים, ולכן לא נשמר כלום: אי אפשר לדעת מי מהם את. אם מישהו אחר מצא את הבוט, כדאי להחליף את הטוקן ב-BotFather.`);
  fail(`several_chats n=${chats.size} (nothing saved)`);
}
const chat = [...chats][0];

// what is stored now
let before = null;
try { before = readSecretText(CHAT_PLAIN, CHAT_DPAPI)?.trim() || null; } catch { fail("stored_chat_unreadable (nothing changed)"); }
let state;
if (before === chat && existsSync(CHAT_DPAPI)) state = "unchanged";
else {
  if (before && before !== chat && !REPLACE) {
    out("כבר שמור מזהה שיחה אחר. אם זה בכוונה (בוט חדש או חשבון טלגרם אחר), הריצי שוב עם --replace.");
    fail("different_chat_stored (nothing changed)");
  }
  try { dpapiWriteText(chat, CHAT_DPAPI); } catch { fail("encrypt_failed (nothing changed)"); }
  state = before && before !== chat ? "replaced" : "saved";
}

let copied = "";
if (COPY) {
  try {
    execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", "Set-Clipboard -Value ([Console]::In.ReadToEnd().Trim())"],
      { input: chat, stdio: ["pipe", "ignore", "ignore"] });
    copied = " copied=yes";
    out("המספר הועתק ללוח. אפשר להדביק אותו (Ctrl+V) בשדה OWNER_ID.");
  } catch { copied = " copied=no"; }
}

let removed = "";
if (existsSync(CHAT_PLAIN) && existsSync(CHAT_DPAPI)) {
  if (DELETE_PLAIN) { rmSync(CHAT_PLAIN); removed = " plain_removed=telegram-chat.txt"; }
  else out("שימי לב: הקובץ הגלוי הישן telegram-chat.txt עדיין קיים. הוא כבר לא בשימוש (המוצפן נקרא קודם). למחיקה: הוסיפי --delete-plain.");
}
out(`TG_CHAT_OK ${state} checked=yes${copied}${removed}`);
