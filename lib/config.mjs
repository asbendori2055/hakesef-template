// Reads the moneyman settings (bank and card logins) and the Telegram bot token from secrets, in memory only. Never prints them.
// Each secret may exist in two forms:
//   <name>.dpapi   a copy encrypted with Windows DPAPI for the current Windows user (useless on another computer or under another user)
//   <name>         the plain file, as before
// The encrypted copy is read first; when it is missing the plain file is read, so an installation without one keeps working as it did.
// Write the encrypted copies with: node tools/set-secret.mjs  (hidden typing, no plain file on disk)
// or encrypt an existing plain settings file with: node tools/encrypt-config.mjs
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { SECRETS } from "./paths.mjs";

export const CONFIG_PLAIN = join(SECRETS, "config.jsonc");
export const CONFIG_DPAPI = join(SECRETS, "config.jsonc.dpapi");
export const TOKEN_PLAIN = join(SECRETS, "telegram-token.txt");
export const TOKEN_DPAPI = join(SECRETS, "telegram-token.txt.dpapi");
export const CHAT_PLAIN = join(SECRETS, "telegram-chat.txt");
export const CHAT_DPAPI = join(SECRETS, "telegram-chat.txt.dpapi"); // written by tools/telegram-chat-id.mjs

const PS = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command"];
const HEAD = "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Security; ";
function ps(script, env, input) {
  return execFileSync("powershell.exe", [...PS, HEAD + script], {
    env: { ...process.env, ...env }, encoding: "utf-8", maxBuffer: 64 * 1024 * 1024,
    input: input ?? "", stdio: ["pipe", "pipe", "ignore"],
  }).trim();
}

// file -> text, decrypted in memory (passes through a pipe as base64, never through a file or the screen)
export function dpapiRead(file) {
  const b64 = ps("$b=[IO.File]::ReadAllBytes($env:MM_IN); $p=[Security.Cryptography.ProtectedData]::Unprotect($b,$null,'CurrentUser'); [Console]::Out.Write([Convert]::ToBase64String($p))", { MM_IN: file });
  return Buffer.from(b64, "base64").toString("utf-8");
}
// plain file -> encrypted file. The content never leaves PowerShell's memory.
export function dpapiWrite(plainFile, encryptedFile) {
  ps("$b=[IO.File]::ReadAllBytes($env:MM_IN); $c=[Security.Cryptography.ProtectedData]::Protect($b,$null,'CurrentUser'); [IO.File]::WriteAllBytes($env:MM_OUT,$c)", { MM_IN: plainFile, MM_OUT: encryptedFile });
}
// text in memory -> encrypted file. The text goes to PowerShell through a pipe (as base64), never through a plain file.
// Written next to the target first and then moved over it, so a failure leaves the old file as it was.
// Checked by decrypting it again; throws if anything does not match (and then nothing is changed).
export function dpapiWriteText(text, encryptedFile) {
  const tmp = encryptedFile + ".new";
  try {
    ps("$b=[Convert]::FromBase64String([Console]::In.ReadToEnd().Trim()); $c=[Security.Cryptography.ProtectedData]::Protect($b,$null,'CurrentUser'); [IO.File]::WriteAllBytes($env:MM_OUT,$c)",
      { MM_OUT: tmp }, Buffer.from(String(text), "utf-8").toString("base64"));
    if (dpapiRead(tmp) !== String(text)) throw new Error("check_failed");
    renameSync(tmp, encryptedFile);
  } finally { rmSync(tmp, { force: true }); }
}

// the encrypted copy if there is one, else the plain file. null when neither exists.
export function readSecretText(plainFile, encryptedFile = plainFile + ".dpapi") {
  if (existsSync(encryptedFile)) return dpapiRead(encryptedFile);
  if (existsSync(plainFile)) return readFileSync(plainFile, "utf-8");
  return null;
}

export function readConfigText() {
  if (existsSync(CONFIG_DPAPI)) return dpapiRead(CONFIG_DPAPI);
  return readFileSync(CONFIG_PLAIN, "utf-8");
}
export const configIsEncrypted = () => existsSync(CONFIG_DPAPI);

// the Telegram bot token (trimmed), or throws when there is none
export function readTelegramToken() {
  const t = readSecretText(TOKEN_PLAIN, TOKEN_DPAPI);
  if (t == null) throw new Error("no_telegram_token");
  return t.trim();
}

// the Telegram chat id (trimmed): telegram-chat.txt.dpapi (encrypted) first, else the plain telegram-chat.txt. Throws when there is none.
export function readTelegramChat() {
  const t = readSecretText(CHAT_PLAIN, CHAT_DPAPI);
  if (t == null || !t.trim()) throw new Error("no_telegram_chat");
  return t.trim();
}
