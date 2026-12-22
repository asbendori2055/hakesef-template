// A block on a card company (or bank) after repeated failed logins, so the nightly run does not lock her out of the site.
// Every failed login counts; a successful pull that tried the company sets its count back to 0. When the count reaches
// "blockAfter" (default 2, at most 3) in a row, the company is blocked: the nightly run leaves it out of the pull and says so once.
// The block is removed by tools/set-secret.mjs: on its own when that company's login is saved again (--only max.password),
// or by hand with --unblock <company>. The number is changed with --block-after <1-3>.
//
// Kept in secrets/login-guard.json: { blockAfter, fails: { <companyId>: n }, blocked: { <companyId>: { since, fails } } }.
// No secret and no amount is in it, only company ids, counts and dates.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { SECRETS } from "./paths.mjs";

export const GUARD_FILE = join(SECRETS, "login-guard.json");
export const BLOCK_AFTER_DEFAULT = 2;
export const BLOCK_AFTER_MAX = 3;

const clean = (g) => {
  const n = Number(g?.blockAfter);
  return {
    blockAfter: Number.isInteger(n) && n >= 1 && n <= BLOCK_AFTER_MAX ? n : BLOCK_AFTER_DEFAULT,
    fails: g?.fails && typeof g.fails === "object" ? { ...g.fails } : {},
    blocked: g?.blocked && typeof g.blocked === "object" ? { ...g.blocked } : {},
  };
};

export function loadGuard(file = GUARD_FILE) {
  try { return existsSync(file) ? clean(JSON.parse(readFileSync(file, "utf-8"))) : clean({}); } catch { return clean({}); }
}
// written next to the file first and then moved over it, so a failure leaves the old file as it was
export function saveGuard(guard, file = GUARD_FILE) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file + ".new", JSON.stringify(clean(guard), null, 2));
  renameSync(file + ".new", file);
}

export const blockedIds = (guard) => Object.keys(guard.blocked);

// One pull: ended = moneyman reached its end ("Scraping ended"); failedIds = the companies whose login failed.
// Returns the companies this pull blocked, and the count of each failed one. Changes guard in place.
export function recordPull(guard, { ended, failedIds = [] }) {
  const newlyBlocked = [], counts = {};
  for (const id of new Set(failedIds)) {
    if (guard.blocked[id]) continue;
    const n = (Number(guard.fails[id]) || 0) + 1;
    guard.fails[id] = counts[id] = n;
    if (n >= guard.blockAfter) {
      guard.blocked[id] = { since: new Date().toISOString(), fails: n };
      delete guard.fails[id];
      newlyBlocked.push(id);
    }
  }
  // a pull that ended without a failed login for a company means its login worked: its count starts again
  if (ended) for (const id of Object.keys(guard.fails)) if (!failedIds.includes(id)) delete guard.fails[id];
  return { newlyBlocked, counts };
}

export function unblock(guard, id) {
  const was = !!guard.blocked[id] || !!guard.fails[id];
  delete guard.blocked[id];
  delete guard.fails[id];
  return was;
}

// The moneyman settings without the blocked companies (in memory, for this run only).
// nothingLeft: no account would be pulled (every account blocked, or accountsToScrape names only blocked ones).
export function withoutBlocked(config, ids) {
  const skip = new Set(ids);
  const before = (config.accounts ?? []).length;
  config.accounts = (config.accounts ?? []).filter((a) => !skip.has(a.companyId));
  const pick = config.options?.scraping?.accountsToScrape;
  const left = !pick?.length ? config.accounts : config.accounts.filter((a) => pick.includes(a.scrapeId) || pick.includes(a.companyId));
  return { removed: before - config.accounts.length, nothingLeft: left.length === 0 };
}
