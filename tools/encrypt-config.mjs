// Encrypts the moneyman settings file with Windows DPAPI (current Windows user), so the logins are not kept as plain text.
//   node tools/encrypt-config.mjs                     secrets/config.jsonc -> secrets/config.jsonc.dpapi
//   node tools/encrypt-config.mjs --delete-plain      the same, and then removes the plain file (only after the copy was checked)
//   node tools/encrypt-config.mjs --in <file> --out <file>
// It checks the result by decrypting it again and comparing fingerprints. It never prints the content. One status line.
// To edit the settings later: decrypt is not offered on purpose; keep the plain file somewhere safe, or write it again and re-run.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { CONFIG_DPAPI, CONFIG_PLAIN, dpapiRead, dpapiWrite } from "../lib/config.mjs";

const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const src = arg("--in") || CONFIG_PLAIN, dst = arg("--out") || CONFIG_DPAPI;
if (process.platform !== "win32") { console.log("ENCRYPT_ERR windows_only"); process.exit(1); }
if (!existsSync(src)) { console.log("ENCRYPT_ERR no_plain_file"); process.exit(1); }
const sha = (buf) => createHash("sha256").update(buf).digest("hex");
try {
  dpapiWrite(src, dst);
  const same = sha(readFileSync(src)) === sha(Buffer.from(dpapiRead(dst), "utf-8"));
  if (!same) { rmSync(dst, { force: true }); console.log("ENCRYPT_ERR check_failed (nothing changed)"); process.exit(1); }
} catch { console.log("ENCRYPT_ERR dpapi_failed"); process.exit(1); }
let removed = "no";
if (process.argv.includes("--delete-plain")) { rmSync(src); removed = "yes"; }
console.log(`ENCRYPT_OK checked=yes plain_removed=${removed}`);
