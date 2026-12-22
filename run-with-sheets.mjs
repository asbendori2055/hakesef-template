// Runs moneyman with Google Sheets added to its settings, so the service-account
// key never has to be pasted into config.jsonc by hand.
//
// Reads (never prints):
//   secrets/config.jsonc        - the bank/card settings (or config.jsonc.dpapi, the copy encrypted for this Windows user: lib/config.mjs)
//   secrets/sheets.json         - { "keyFile": "...json", "sheetId": "...", "worksheetName": "_moneyman" }
//   secrets/<keyFile>           - the service-account key downloaded from Google Cloud
// Passes the merged settings to moneyman in memory (MONEYMAN_CONFIG). Nothing is written to disk.
// If sheets.json is missing, moneyman runs exactly as before.
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { SECRETS as secrets, APP as app } from "./lib/paths.mjs";
import { readConfigText } from "./lib/config.mjs";
import { withoutBlocked } from "./lib/login-guard.mjs";

const { parseJsonc } = await import(pathToFileURL(join(app, "dst/utils/jsonc.js")).href);
const config = parseJsonc(readConfigText());

// companies blocked after repeated failed logins (lib/login-guard.mjs): the nightly run names them, and they are left out, in memory only
const skip = String(process.env.MONEYMAN_SKIP_COMPANIES ?? "").split(",").map((s) => s.trim()).filter(Boolean);
if (skip.length) {
  const { removed, nothingLeft } = withoutBlocked(config, skip);
  console.log(`Blocked after failed logins, not tried this run: ${skip.join(", ")} (${removed} account(s))`);
  if (nothingLeft) { console.log("ALL_ACCOUNTS_BLOCKED nothing to pull"); process.exit(0); }
}

const sheetsPath = join(secrets, "sheets.json");
if (existsSync(sheetsPath)) {
  const sheets = JSON.parse(readFileSync(sheetsPath, "utf-8"));
  const keyPath = join(secrets, sheets.keyFile);
  if (!existsSync(keyPath)) {
    console.error(`Google Sheets: key file not found in secrets (${sheets.keyFile}). Running without Sheets.`);
  } else {
    const key = JSON.parse(readFileSync(keyPath, "utf-8"));
    config.storage = config.storage ?? {};
    config.storage.googleSheets = {
      serviceAccountEmail: key.client_email,
      serviceAccountPrivateKey: key.private_key,
      sheetId: sheets.sheetId,
      worksheetName: sheets.worksheetName ?? "_moneyman",
    };
    console.log(`Google Sheets: on (worksheet ${config.storage.googleSheets.worksheetName})`);
  }
}

// One Zero: the long-term SMS token from onezero-token.mjs is added in memory,
// so it never has to be pasted into config.jsonc.
const tokenPath = join(secrets, "onezero-token.txt");
const oneZero = (config.accounts ?? []).filter((a) => a.companyId === "oneZero" && !a.otpLongTermToken);
if (oneZero.length) {
  if (existsSync(tokenPath)) {
    const token = readFileSync(tokenPath, "utf-8").trim();
    for (const a of oneZero) a.otpLongTermToken = token;
    console.log("One Zero: token loaded");
  } else {
    console.error("One Zero: no token yet (run onezero-token.mjs once).");
  }
}

process.env.MONEYMAN_CONFIG = JSON.stringify(config);
delete process.env.MONEYMAN_CONFIG_PATH;
process.chdir(app);
await import(pathToFileURL(join(app, "dst/index.js")).href);
