// Sends a message to the private Telegram bot. The token and the chat id are read from secrets and never printed.
// Answers 'SENT', 'NOT_SENT' or 'SEND_ERROR' (the same words tg-send.ps1 prints). With dry = true nothing is sent.
import { readTelegramChat, readTelegramToken } from "./config.mjs";

export async function tgSend(text, { dry = false } = {}) {
  if (dry) { console.log(`WOULD_SEND ${text}`); return "DRY"; }
  try {
    const tok = readTelegramToken(); // telegram-token.txt.dpapi (encrypted) first, else the plain telegram-token.txt
    const chat = readTelegramChat(); // telegram-chat.txt.dpapi (encrypted) first, else the plain telegram-chat.txt
    const r = await fetch(`https://api.telegram.org/bot${tok}/sendMessage`, {
      method: "POST", headers: { "content-type": "application/json; charset=utf-8" }, body: JSON.stringify({ chat_id: chat, text }),
      signal: AbortSignal.timeout(20000),
    });
    const j = await r.json().catch(() => ({}));
    return j.ok ? "SENT" : "NOT_SENT";
  } catch { return "SEND_ERROR"; }
}
