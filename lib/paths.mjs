// Where things are, relative to the code itself: nothing in the project names a user's folder.
// ROOT is the folder that holds the code, unless profile.json gives another one ("root").
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const CODE = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const PROFILE_PATH = process.env.MONEYMAN_PROFILE || join(CODE, "profile.json");

let rootFromProfile = "";
try { if (existsSync(PROFILE_PATH)) rootFromProfile = String(JSON.parse(readFileSync(PROFILE_PATH, "utf-8")).root || "").trim(); } catch {}
export const ROOT = rootFromProfile ? resolve(rootFromProfile) : CODE;
// MONEYMAN_SECRETS points somewhere else (used by the automatic tests, so they never touch the real secrets)
export const SECRETS = process.env.MONEYMAN_SECRETS ? resolve(process.env.MONEYMAN_SECRETS) : join(ROOT, "secrets");
export const LOGS = join(SECRETS, "logs");
export const APP = join(ROOT, "app");
export const NODE_DIR = join(ROOT, "node");
// packages installed with moneyman itself (google-auth-library, israeli-bank-scrapers, puppeteer)
export const requireApp = createRequire(join(APP, "package.json"));
